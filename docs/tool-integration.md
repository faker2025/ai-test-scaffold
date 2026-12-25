# 采集与执行工具接入说明

> 脚手架管**做什么、按什么标准、怎么审核**；执行与采集工具管**拿事实、真执行**。
> Web / H5 执行用 Playwright MCP（随仓库配置在 `.mcp.json`）；接口、安卓真机执行与采集用 apps——脚手架之外的独立工具集，本文件只登记接入方式，apps 的用法以各工具自带 SKILL.md 为准（外部引用）。

---

## 1. 三层分工

```
┌─────────────────────────────────────────────────────────────┐
│ 规范层（本仓库）  AGENTS.md · rules/ · task-specs/ · skills/      │
│   定义任务、SOP、验收、GRR、三层审核                              │
├─────────────────────────────────────────────────────────────┤
│ 采集层（apps）    web-record · api-record · device-record          │
│   为 00-context-preparation 提供页面 / 接口 / 真机事实              │
├─────────────────────────────────────────────────────────────┤
│ 执行层            Playwright MCP（PC / H5 模拟）                    │
│                   apps：api-cli · android-cli（真机）               │
│   为 07-test-execution 真实执行用例；report-generate-html 出报告    │
└─────────────────────────────────────────────────────────────┘
```

---

## 2. 定位 apps

只做 Web / H5 执行时不需要 apps。用到接口、安卓真机或采集工具时，每台机器用环境变量指向 apps 根目录（目录下应有 `api-cli/`、`android-cli/` 等子目录）：

```powershell
# Windows PowerShell（写入用户环境变量）
[Environment]::SetEnvironmentVariable("AI_TEST_APPS_DIR", "F:\path\to\apps", "User")
```

```bash
# macOS / Linux
export AI_TEST_APPS_DIR=/path/to/apps
```

工具 SOP 路径统一写作 `$AI_TEST_APPS_DIR/<tool>/skill/<tool>/SKILL.md`。本机自检：`bash scripts/check-tools.sh`。

---

## 3. 工具登记表

| 工具 | 层 | 能力 | 用在哪个 Spec | 平台 | AI 配置前缀 |
|------|----|------|---------------|------|-------------|
| `web-record` | 采集 | 人工点 SNAP，落盘视口截图 + outerHTML | 00 | PC Web（Chromium） | — |
| `api-record` | 采集 | mitmproxy 代理录制 HTTP/HTTPS 流量 | 00 · 03 | PC 浏览器 / 手机 H5 / APP / 桌面应用 | — |
| `device-record` | 采集 | 安卓真机截图 + 界面结构（可选 AI 描述） | 00 · 04 | Android | `DEVICE_VISION_AI_*`（可选） |
| Playwright MCP `playwright-pc` | 执行 · 原型走查 | 按页面快照 ref 点击 / 输入 / 选择；`--caps=vision` 支持坐标操作；控制台、网络请求、截图 | 00（操作交互原型）· 07 | PC Web（Chromium，1440×900） | 不需要（由 Claude Code / Cursor 自身模型驱动） |
| Playwright MCP `playwright-h5` | 执行 · 原型走查 | 同上，iPhone 15 设备模拟（视口、UA、触控） | 00（操作移动端原型）· 07 | H5 · 移动端模拟 | 不需要 |
| `api-cli` | 执行 | 发请求、JSONPath / 自然语言提取、自然语言断言，调用全量落盘 | 07 | 任意 HTTP | `API_AUTOMATION_AI_*` |
| `android-cli` | 执行 | adb + AI 视觉：点击 / 输入 / 滑动 / 缩放 / 按键 / 冷启动 | 07 | Android 真机 / 模拟器（含浏览器、微信内 H5） | `ANDROID_AI_*` |
| `report-generate-html` | 报告 | allure-results → 单文件 HTML | 06 | — | — |

### Web / H5 执行：Playwright MCP

仓库根目录 [`.mcp.json`](../.mcp.json)（Claude Code）和 `.cursor/mcp.json`（Cursor）已配置两个服务，打开本仓库时工具会提示启用：

| 服务 | 参数 | 用途 |
|------|------|------|
| `playwright-pc` | `--viewport-size=1440x900 --caps=vision` | PC Web |
| `playwright-h5` | `--device="iPhone 15" --caps=vision` | H5 移动端模拟 |

两者都用 `--user-data-dir=.playwright-mcp/profile-*` 保存登录态，`--output-dir=.playwright-mcp/output` 存截图，`--secrets=.playwright-mcp/secrets.env` 加载测试账号密码；`.playwright-mcp/` 已被 `.gitignore` 忽略（含 Cookie 与密码，**禁止入库**）。

- **依赖**：Node.js 18+（`npx` 可用）。首次启动自动下载 `@playwright/mcp`，缺浏览器时按提示执行 `npx playwright install chromium`
- **读取环境配置**：AI 运行 `python scripts/test-env.py show`，得到当前环境的地址、用户名，密码只显示密钥名（如 `TESTENV_ACCOUNTS_USER_PASSWORD`）
- **登录**：AI 在 `browser_type` / `browser_fill_form` 的密码框中填写密钥名，Playwright MCP 按 `--secrets` 文件替换为真实值，响应中真实值显示为 `<secret>密钥名</secret>`，密码不进入模型上下文。也可由测试人员手动登录，之后复用登录态
- **生成 secrets**：`python scripts/test-env.py playwright-secrets` 从 `test-env.toml` 当前环境生成 `.playwright-mcp/secrets.env`。**该文件不存在时 Playwright MCP 无法启动**；没有 `test-env.toml` 时脚本生成空文件。修改 `test-env.toml` 或切换 `AI_TEST_ENV` 后运行 `python scripts/test-env.py mcp-refresh` 一步生效：必要时重新生成 secrets.env，并停掉加载了旧密钥的 Playwright MCP 进程（客户端下次调用时自动重启并读取新文件）；`--dry-run` 只预览。停进程会关闭 MCP 浏览器窗口里的页面，需要时重新登录
- **密钥未替换**：Playwright MCP 只在启动时读取 secrets 文件；密钥名不在文件中或值为空时**不报错，直接把密钥名原样输入**。常见原因：改了 `test-env.toml` 没重新生成、重新生成后没重启 MCP、密码没填。`python scripts/test-env.py check`（`show` 和 `check-tools.sh` 也会调用）只列密钥名，检查文件是否存在、是否比 `test-env.toml` 新、是否缺少密钥名、密码是否为空。填写后也可看响应：成功时代码为 `process.env['TESTENV_…']`，失败时是带引号的密钥名
- **多账号同时在线**：`test-env.toml` 的 `[<环境>.accounts.<账号键>]` 可配置任意多个账号（可选 `site` 登录地址键、`desc` 权限说明）。执行时每个账号用 `browser_tabs` `new` + `isolatedContext=<账号键>` 打开独立窗口，Cookie 与存储互不影响；同一账号多开窗口用同一个账号键。后台用 `playwright-pc`、前台用 `playwright-h5`，可同时打开。isolatedContext 的登录态不落盘，MCP 重启后重新登录
- **版本**：`.mcp.json` 固定 `@playwright/mcp@0.0.86`（已验证 isolatedContext、secrets 与设备模拟；0.0.68 不支持 isolatedContext）。升级前先按上述三项验证，再改版本号
- **定位**：优先按 `browser_snapshot` 的 ref 操作；Canvas、游戏画面等快照里没有的元素，截图后用 `browser_mouse_click_xy` 按坐标操作
- **环境地址**：来自 `test-env.py show`、`context.md` 或用户，只能是测试环境
- **调试证据**：`browser_console_messages`、`browser_network_requests` 可作为 FAIL 的补充证据，入库前按 `rules/security-boundary.md` §6 脱敏
- **注意**：Playwright MCP 官方说明其本身不是安全边界，只对测试环境使用

### 交互原型走查：Playwright MCP

00 上下文准备时，AI 用同一套 Playwright MCP 操作产品的交互原型（Axure 发布地址、墨刀、蓝湖、Figma 原型模式等），把页面清单和「触发 → 结果」写进 `context.md`「页面与交互流转」表。步骤见 `skills/context-preparation/SKILL.md` 步骤 4。

- **独立窗口**：`browser_tabs` `new` + `isolatedContext=prototype`，不和测试环境账号窗口混用；PC 原型用 `playwright-pc`，移动端原型用 `playwright-h5`
- **登录与访问密码**：原型平台的登录、分享链接的访问密码由测试人员在浏览器窗口中自己输入，不写进 `test-env.toml` 或任何文件，AI 不填写
- **本地导出包**：Axure 等导出的 HTML 先在本机起静态服务（如在导出目录运行 `python -m http.server 8080`），再访问 `http://localhost:8080`
- **只读**：只点击、悬停、在输入框填测试数据；不发表评论，不点编辑、下载、分享等平台功能
- **Canvas 原型**：Figma 原型模式等由 Canvas 渲染，快照里没有元素，截图后按坐标操作，来源注明「视觉驱动」
- **截图**：只截关键状态，存 `examples/<需求名>/prototype/`；原型可能含未发布内容，入库前确认可公开范围

### 设计稿读取：Figma MCP

`.mcp.json` 与 `.cursor/mcp.json` 已登记 Figma 官方远程服务 `figma`（`https://mcp.figma.com/mcp`，HTTP）。用于 00 对照 PRD 与设计稿、04 写页面用例、05 分诊时核对设计依据。

- **授权**：无需密钥。首次使用时在 AI 工具中完成浏览器登录授权：Claude Code 运行 `/mcp` → 选 `figma` → Authenticate；Cursor 在 MCP 设置中点 Connect。账号须能打开目标设计文件
- **本地备选**：Figma 桌面应用打开设计文件 → Dev Mode（Shift+D）→ 右侧「Enable desktop MCP server」，地址 `http://127.0.0.1:3845/mcp`。需要付费计划的 Dev 或 Full 席位，官方推荐远程服务
- **只用读取工具**：`get_metadata`（图层结构与节点 ID）、`get_design_context`（文案、布局、组件）、`get_screenshot`（节点截图）、`get_variable_defs`（颜色、字号等变量）、`get_comments`（设计批注）。**禁止**调用 `use_figma`、`generate_figma_design`、`upload_assets`、`create_new_file` 等写入工具，不改动设计文件
- **调用额度**：Professional / Organization 的 Dev 或 Full 席位每天约 200 次，View / Collab 席位每月 20 次（以 Figma 官方为准）。按页面 Frame 读取，读到的结论写进 `context.md`，后续环节直接引用，不重复调用
- **未连接或无权限**：列出原因，改用工单里的截图、标注或页面说明继续，来源表注明「非 Figma 原稿」

### AI 模型配置要求

三组变量（`API_AUTOMATION_AI_*`、`ANDROID_AI_*`、`DEVICE_VISION_AI_*`）各含 `_API_KEY` / `_BASE_URL` / `_MODEL`，放在**工具运行目录**的 `.env` 或环境变量中，`.env` 不入库。

- **协议**：全部为 OpenAI 兼容协议（`POST <BASE_URL>/chat/completions`，`Authorization: Bearer`，截图以 `image_url` base64 传入）；不支持 Anthropic 原生 `/v1/messages`。使用 Claude 等非 OpenAI 协议模型时，经 LiteLLM / One-API 等网关转换，或使用厂商提供的 OpenAI 兼容端点
- **BASE_URL**：填厂商文档中 `/chat/completions` 之前的部分，末尾 `/` 可有可无。OpenAI、通义、多数网关以 `/v1` 结尾；DeepSeek 为 `https://api.deepseek.com`；豆包、智谱自带版本路径（如 `/api/v3`）。android-cli / device-record 直接拼 `/chat/completions`；api-cli 在地址不以 `/v1` 结尾时会自动补 `/v1`，因此对不以 `/v1` 结尾的厂商，api-cli 改填完整地址 `.../chat/completions`（以此结尾时不再拼接）
- **MODEL**：android-cli / device-record 必须是**视觉模型**；api-cli 仅自然语言提取 / 断言时调用，文本模型即可
- **可选**：`DEVICE_VISION_AI_*` 未配置时 device-record 照常采集，仅 AI 界面描述字段为 `null`；`DEVICE_VISION_AI_BASE_URL` 不填默认 `https://api.openai.com/v1`

### 测试环境与账号（test-env.toml）

各环境的地址与测试账号集中写在一个文件里，api-cli / android-cli 通过占位符读取，Playwright MCP 通过 `scripts/test-env.py` 生成的 secrets 文件读取，密码不出现在命令、输出和证据中。

| 项 | 说明 |
|----|------|
| 文件 | 复制 [`test-env.example.toml`](../test-env.example.toml) 为 `test-env.toml`，放在运行 CLI 的目录（建议脚手架根目录）；或用 `AI_TEST_ENV_FILE` 指定路径。`test-env.toml` 已被 `.gitignore` 忽略，**禁止入库** |
| 当前环境 | 环境变量 `AI_TEST_ENV`，未设置时取文件顶层 `default`；`test-env.py` 读团队账号目录（同目录有 `base.toml`）时固定用 `uat` |
| 占位符 | `{{路径}}`，相对当前环境：`{{pc_url}}`、`{{h5_url}}`、`{{api_base}}`、`{{accounts.user.username}}`、`{{accounts.user.password}}` |
| 多账号 | `[<环境>.accounts.<账号键>]` 可配置任意多个；可选 `site`（登录地址键，如 `admin_url`；PC 与 H5 共用的会员账号写成列表 `["pc_url", "h5_url"]`）、`desc`（权限说明）。`python scripts/test-env.py show` 按账号分组列出 |
| 生效范围 | android-cli：所有命令参数（含 `batch` 的各项）；api-cli：请求 JSON 中的所有字符串（url、headers、bodyParams 等） |
| 敏感值屏蔽 | 键名含 `password` / `pwd` / `secret` / `token` / `api_key` / `cookie` 的值，在 CLI 输出中显示为 `***`；api-cli 落盘结果同样屏蔽 |
| 生产保护 | 环境表中写 `production = true` 的环境，CLI 拒绝解析其占位符 |
| 出错 | 文件缺失、环境不存在、键不存在时，命令直接 `[FAIL]`，不会把 `{{...}}` 原样发出 |
| 场景回归脚本 | `python scripts/test-env.py run <命令…>` 把当前环境所有键注入为 `TESTENV_*` 环境变量（如 `TESTENV_PC_URL`、`TESTENV_ACCOUNTS_USER_PASSWORD`）后运行命令，只打印变量个数；生产环境默认拒绝，设了 `AI_TEST_PRODUCTION=<环境键>` 时只放行场景库的四个场景 |
| 2FA | 测试环境不强制 `totp_secret`（Base32，加引号），会员绑定过微软安全令牌的建议配置；`python scripts/test-env.py totp <账号键>` 只输出当前 6 位动态码，供 AI 执行场景时当步填写。注册时才绑定的 2FA，从绑定页读出明文密钥或 `otpauth://` 链接，用 `echo <密钥> \| python scripts/test-env.py totp --stdin` 取码（脚本用 `totpFromSecret()`），密钥不落盘 |

示例：

```bash
android-cli batch input "用户名::{{accounts.user.username}}" input "密码::{{accounts.user.password}}" click "登录按钮"
AI_TEST_ENV=test api-cli call login.json --field "$.data.token"
```

注意：

- 屏蔽只作用于文字输出。明文输入框中的内容会出现在截图里（密码框本身显示为圆点）
- android-cli 默认经手机剪贴板输入，输入后会清空剪贴板
- api-cli 落盘结果中的敏感值已屏蔽，因此不能再从结果文件里 `extract` 出密码原文
- 接口返回的 Token 不在 `test-env.toml` 中，不会被屏蔽；结果文件作为证据入库前仍须脱敏（`rules/security-boundary.md` §6）

### 场景录制与回归（scenarios/）

长链路（注册到完善资料、充值取款等）由测试人员用 Playwright 录制器录一遍，AI 用 `scenario-recording` 整理成 `scenarios/<场景名>/scenario.md`，之后说「走一下 <场景名> 流程」由 `scenario-run` 执行。目录、录制命令、运行命令见 [scenarios/README.md](../scenarios/README.md)。

- **依赖**：仓库根目录 `package.json` 固定 `@playwright/test@1.65.2`，首次运行 `npm install`；浏览器用本机 Chrome（`channel: 'chrome'`），不用另外下载
- **录制**：`npx playwright codegen --channel=chrome -o "scenarios/<场景名>/recordings/01-<段名>.ts" <地址>`；录到关键结果时点工具栏「Assert」标检查点；`recordings/` 已被 `.gitignore` 忽略
- **AI 执行**：用 Playwright MCP 按段执行，规则同 test-execution
- **回归脚本**：`python scripts/test-env.py run npx playwright test --config scenarios/playwright.config.ts "scenarios/<场景名>" --project=pc|h5`；脚本只读 `TESTENV_*` 变量
- **登录页图形验证码**：`scripts/ocr-captcha.py`（ddddocr，本地识别不联网）读页面上**当前显示**的验证码图片；脚本侧封装为 `scenarios/_lib/captcha.ts`（`readCaptcha` / `solveCaptcha`）和 `scenarios/_lib/admin-login.ts`（`loginAdmin`，含登录态保存到 `.playwright-mcp/storage/admin.json`）。首次使用安装 `pip install -r scripts/requirements-ocr.txt`；改了环境或升级识别库后按 `scenarios/_lib/captcha-selftest.spec.ts` 复核。边界见 `rules/security-boundary.md` §6
- **结果脱敏**：失败时 Playwright 写的 `error-context.md` 含页面快照，密码框的值会以明文出现；`scenarios/_lib/redact-reporter.ts` 在运行结束时把结果文本中的密钥值替换为 `<secret 变量名>`。trace 同样记录明文，默认关闭（`SCENARIO_TRACE=1` 开启），只在本机查看

---

## 4. 任务流转

```
00-context-preparation   web-record / api-record / device-record 采集 → context.md（人工确认）
        ↓
01 需求测试点 → 02 / 03 / 04 用例设计（字段只能来自 context.md）
        ↓
07-test-execution        Playwright MCP / api-cli / android-cli 执行 → 执行记录 + 证据
        ↓
05 缺陷报告（FAILED 分诊）  →  06 测试报告（数据只来自 07 执行记录）
```

---

## 5. PC + H5 覆盖矩阵（当前能力）

| 场景 | 采集 | 执行 | 状态 |
|------|------|------|------|
| PC Web · Chromium | web-record · api-record · Playwright 快照 | playwright-pc · api-cli | ✅ 可闭环 |
| PC Web · Firefox / Safari | — | — | ❌ 缺口（Playwright 支持 `--browser=firefox` / `webkit`，未配置） |
| H5 · 桌面浏览器移动端模拟 | Playwright 快照 | playwright-h5（iPhone 15 模拟） | ✅ 可闭环（模拟不等于真机，微信内能力需真机验证） |
| H5 · Android 真机（浏览器 / 微信） | api-record（手机代理）· device-record | android-cli | ✅ 可闭环（视觉驱动，较慢） |
| H5 · iOS 真机 | 仅 api-record（手机代理） | — | ❌ 缺口 |
| 接口 | api-record | api-cli | ✅ 可闭环 |
| 性能 / 安全扫描 / 视觉回归 / 可访问性 | — | — | ❌ 不在工具范围，需另配工具或人工 |

缺口项在任务中一律标注 `[未覆盖]`，并写入 06 测试报告的「遗留风险」。

---

## 6. 使用约束

1. **只在测试环境使用**：禁止对生产环境执行写操作，场景库的四个场景除外（见 `rules/security-boundary.md`）。
2. **结果只认工具输出**：执行结论只能来自工具返回（Playwright MCP 的快照 / 报错，apps 的 `[OK]` / `[FAIL]` 与退出码），禁止 AI 推断或补写。
3. **视觉驱动有随机性**：Playwright 坐标操作、android-cli 的 `click` / `input` / `get` 依赖视觉判断，失败先重试一次；两次结果不一致记为「不稳定」，不直接判缺陷。
4. **断言优先确定性**：优先 JSONPath、URL、标题、状态码；自然语言断言（`api-cli assert`）结果标「AI 断言」，须人工复核。
5. **录制产物含敏感数据**：录制流量含 Cookie / Token，截图可能含个人信息，处理方式见 `rules/security-boundary.md` §6。
6. **采集到的是现状，不是需求**：页面、流量、代码反映系统当前行为，不能直接当预期结果；与 PRD 冲突时标疑似缺陷或 `[待澄清]`。
7. **PRD、字段与规则、设计稿、原型各有分工**：相互不一致时不替任何一方做决定，记为「设计冲突」或「原型冲突」交产品裁定；未裁定的点不写确定预期，执行时不算缺陷（见 `skills/context-preparation/SKILL.md` 步骤 5）。原型里的示例数据不当作规则。

---

*修改后请在 [CHANGELOG.md](../CHANGELOG.md) 留痕。*
