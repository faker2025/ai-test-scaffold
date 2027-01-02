# Security Boundary — 安全边界

---

## 1. 数据脱敏

**禁止**在以下场景出现真实用户数据：

- 测试用例 / 测试报告 / 缺陷报告
- Commit message / PR 描述 / 代码注释
- 文档 / 截图 / 录屏

化名约定：`13800001111` / `user@example.com` / `EduScore`

---

## 2. 密钥管理

**禁止**硬编码：

- 数据库连接字符串（`DB_URL=mysql://user:pwd@host:port/db`）
- API Key / Secret
- JWT Secret / Token

**必须**用环境变量：

```python
import os
db_url = os.getenv("DB_URL")
api_key = os.getenv("API_KEY")
```

---

## 3. 写操作限制

AI **禁止**执行：

- 生产环境的 `DELETE` / `UPDATE` / `INSERT`（唯一例外见 `AGENTS.md` §7）
- 删除本地文件（除非 dry-run 验证）
- Git push 到 main / master

测试环境的写操作必须先 dry-run，再执行。

---

## 4. 删除操作二次确认

任何删除操作（文件 / 数据库记录 / Git 分支）必须：

1. AI 先 dry-run 列出「将要删除什么」
2. 等待人工确认
3. 收到确认后执行

---

## 5. 密钥轮换

| 密钥类型 | 轮换周期 |
|----------|----------|
| 数据库密码 | 90 天 |
| API Key | 180 天 |
| JWT Secret | 365 天 |
| SSH Key | 365 天 |

到期前 7 天日历提醒，到期后强制更新。

---

## 6. 采集与执行工具

适用于 `docs/tool-integration.md` 登记的 apps 工具。

| 场景 | 要求 |
|------|------|
| `api-record` 录制产物（`raw{NN}.json`） | 含 Cookie / Token / Authorization，**禁止入库**；需要留存时先删除鉴权头与个人信息 |
| `api-record` 安装的 mitmproxy CA 证书 | 只在测试机安装；录制结束后从系统信任库移除；手机端同理 |
| `web-record` / `device-record` / 执行截图 | 可能含真实姓名、手机号、地址；只用测试账号录制，入库前人工检查 |
| `api-cli` 落盘结果（`huace-api-results/`） | 含完整响应，留在本机；作为证据入库前脱敏 |
| 工具 `.env`（`*_AI_API_KEY` 等） | **禁止入库**；只放工具运行目录或环境变量 |
| 请求 JSON / 脚本 / CLI 命令中的测试账号 | 只写化名或 `test-env.toml` 占位符（`{{accounts.<角色>.password}}`）；禁止明文密码 |
| `test-env.toml`（环境地址 + 测试账号） | **禁止入库**（已在 `.gitignore`）；只登记测试环境，生产环境必须标 `production = true` |
| `.playwright-mcp/`（登录态、截图、`secrets.env`） | 含登录 Cookie 与明文密码，**禁止入库**（已在 `.gitignore`）；只登记测试账号 |
| Playwright MCP 登录 | AI 只能通过 `python scripts/test-env.py show` 读配置，密码框填写密钥名；禁止 AI 直接打开 `test-env.toml` / `secrets.env`，禁止在对话中传递密码明文。例外（另见「后台登录状态」）：用户通过 `/qa 存账号` 在与机器人的**私聊**中登记 **UAT、SIT 测试账号**（生产测试会员见下方「生产账号」），AI 用 `save-account` 从标准输入写入本人账号文件，不复述、不写进别处，存完提醒删除原消息 |
| Figma MCP | 只调用读取工具（`get_*`）；禁止写入、上传、新建文件等改动设计稿的工具；设计截图可能含未发布内容，入库前确认可公开范围 |
| 交互原型走查（Playwright MCP） | 只做只读操作，不发表评论、不点编辑 / 下载 / 分享；原型平台登录与访问密码由测试人员输入，禁止 AI 填写或写入文件；原型截图可能含未发布内容，入库前确认可公开范围 |
| 场景录制 `scenarios/*/recordings/` | codegen 原样记录录制时输入的内容（含密码、验证码），**禁止入库**（已在 `.gitignore`）；整理后的 `scenario.md` / `scenario.spec.ts` 中不得出现明文密码、验证码、真实个人信息 |
| 场景回归脚本 | 账号、密码只读 `python scripts/test-env.py run` 注入的 `TESTENV_*` 环境变量；trace 记录输入框明文，默认关闭，开启后只在本机查看，禁止发给 AI 或入库 |
| 2FA 动态码（`test-env.py totp`） | `totp_secret` 与密码同等保管；AI 取到的动态码只在当步填写，不写进执行记录或任何文件 |
| 图形验证码（OCR） | 登录页图形验证码：只在**测试环境**用 `scripts/ocr-captcha.py` 本地识别（不联网、不调第三方打码平台），识别出的字符只在当步填写，**禁止**写进执行记录、`fail.md`、日志或截图（检查点在登录完成后再截）；**禁止**用于生产环境、他人站点、支付等其他环节；识别失败由人在窗口里输入，没人输入就停下，不做规避手段。团队机器（账号目录里有 `base.toml`）的 UAT、SIT 也由 `loginAdmin` / `check-admin-session` / `save-admin-session` 自动识别并保存共享登录态（`save-admin-session --manual` 才人工输入；`save-admin-cookie` 校验时不自动登录）。登录页滑块（GeeTest）：用 `scripts/ocr-slider.py` 本地匹配缺口并按页面显示宽度换算拖动，最多重试 3 次，缺口和拖动结果只在当步使用、不写进记录日志截图；出现「极验封禁 / Error code: 60500」立即停止，不继续重试；其他滑块不识别。注册页「请输入图案的值」：用 `scripts/ocr-register-captcha.py` 本地识别（同样不联网、不调第三方），答案只在当步填写，禁止写进记录、日志或截图，最多重试 3 次；其他注册 / 支付验证码与滑块仍不识别 |
| 后台登录状态（Cookie） | 与密码同等保管。只接受**测试环境**，只由本人登录后在与机器人的**私聊**里发送，AI 用 `save-admin-cookie` 从标准输入写入，不复述、不写进别处，存完提醒删除原消息。保存在账号目录的 `.sessions/`，仅本机用户可读，**禁止**上传、转发或打开查看。生产 Cookie 一律不收 |
| 注册时绑定 2FA 的临时密钥 | 只在本次会话 / 测试内的局部变量中使用；禁止写进场景定义、执行记录、`fail.md`、日志或截图（检查点图在绑定完成后再截）；不识别二维码图片，页面无明文密钥时交人工处理 |
| 执行目标 | 只允许测试环境；会写数据的用例禁止指向生产。例外：场景库的五个场景可以在生产用测试会员和测试资金运行，命令须写明 `--production` 或 `AI_TEST_PRODUCTION=<环境键>`，发起人在指令里写明「生产」即为授权，不用逐轮确认，不登录后台。娱乐场馆固定脚本不在内。注册绑定的银行卡和收款地址是编造的，生产提现单**不要审核通过** |
| 生产账号 | 会员只用专用测试会员和少量测试资金，密码不与其他账号相同。优先由本人或机器管理员直接写进执行机器的账号文件；也可以由本人在与机器人的**私聊**里写明「生产」发送，AI 用 `save-account` 从标准输入写入，不复述，存完提醒删除原消息。删除后机器人会话和 Slack 留存里仍可能有，停用或泄露时改密码并重新绑定令牌。生产**后台账号不通过 Slack 发送**，`save-account` 拒绝 |

---

*修改后请在 [CHANGELOG.md](../CHANGELOG.md) 留痕。*
