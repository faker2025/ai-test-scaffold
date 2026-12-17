---
name: test-execution
description: 用 Playwright MCP（PC Web / H5 移动端模拟）、api-cli、android-cli 在测试环境真实执行已评审的用例，按工具输出记录 PASS/FAIL/BLOCKED/SKIP 与证据，产出执行记录供 05 分诊、06 报告使用（对应 task-specs/07-test-execution）。用于执行用例、跑回归、跑冒烟、接口/Web/H5 自动执行。不用于设计用例，不得伪造结果。
---

# test-execution

> 把已评审的用例交给执行工具真实跑一遍，产出可追溯的执行记录。对应 `task-specs/07-test-execution.md`。

---

## 触发场景

**当任务满足以下任一条件时加载本 Skill**：

- 用户要求「执行用例 / 跑回归 / 跑冒烟 / 跑一下这些用例」
- Task Spec 为 `07-test-execution`
- 输入是已评审的用例表，产出是执行结果

**不适用于**：

- 用例尚未评审或不存在（先走 02 / 03 / 04）
- 性能压测、安全扫描、多浏览器兼容、iOS 真机（工具不支持，见 `docs/tool-integration.md` §5）
- 生产环境（禁止）

---

## 前置依赖

- [ ] 已加载 `task-specs/07-test-execution.md`（如有）
- [ ] 用例已通过三层审核的第一、二层
- [ ] 已读取用例对应的 `context.md`（环境地址、测试账号化名）
- [ ] 目标环境是测试环境（staging / test），地址来自 context 或用户
- [ ] Web / H5 用例：当前会话能调用 `playwright-pc` / `playwright-h5`（仓库根目录 `.mcp.json` 已配置，见 `docs/tool-integration.md` §3），执行前由 AI 运行 `python scripts/test-env.py mcp-refresh`，确保 MCP 已加载最新密钥（必要时自动重新生成并重启）
- [ ] 接口 / 安卓真机用例：`bash scripts/check-tools.sh` 中所需工具无 ✗，并已读取工具 SOP（外部引用）：`$AI_TEST_APPS_DIR/<tool>/skill/<tool>/SKILL.md`

---

## 输入

| 项 | 格式 | 来源 |
|----|------|------|
| 用例表 | Markdown | 02 / 03 / 04 产出 |
| 执行范围 | 用例编号 / 套件名（如 LOGIN-P0） | 用户或回归影响面分析 |
| 环境与账号 | context.md | 00 产出 |
| 执行端 | PC / H5-模拟 / H5-Android / API | 用户指定 |

---

## 工具选择

| 用例类型 | 执行端 | 工具 | 优先用法 |
|----------|--------|------|----------|
| API | — | `api-cli` | `call <req.json> --field "$.x"`；断言优先 JSONPath |
| UI / FUNC | PC Web | Playwright MCP `playwright-pc`（1440×900） | `browser_navigate` → `browser_snapshot` → 按快照 ref `browser_click` / `browser_type` / `browser_fill_form` / `browser_select_option` → `browser_take_screenshot` |
| UI / FUNC | H5 · 移动端模拟 | Playwright MCP `playwright-h5`（iPhone 15 模拟） | 同上 |
| UI / FUNC | H5 · Android 真机（浏览器 / 微信） | `android-cli` | 在浏览器或微信中打开页面 → `batch` / `click` / `input` → `screenshot` |
| 任意 | H5 · iOS 真机 / 非 Chromium 浏览器 | — | 标 `SKIP`，原因「工具未覆盖」 |

**Playwright MCP 定位顺序**：

1. 先 `browser_snapshot`，用快照里的 ref 操作（确定性，首选）
2. 快照里看不到的元素（Canvas、游戏画面、自绘控件）→ `browser_take_screenshot` 后用 `browser_mouse_click_xy` / `browser_mouse_drag_xy` 按坐标操作，记为「视觉驱动」
3. 弹窗用 `browser_handle_dialog`；文件上传用 `browser_file_upload`

**多账号 / 多窗口**（多账号交互、不同权限对比、后台与前台联动）：

1. 每个账号开在自己的 isolatedContext 里：`browser_tabs` `action=new`、`isolatedContext=<账号键>`、`url=<该账号 site 的地址>`，账号键取自 `test-env.py show`（如 `admin`、`admin_ops`、`user`、`user_b`）。不同 isolatedContext 的 Cookie 和存储完全隔离；同一账号再开窗口用同一个账号键，共享登录态
2. 所有账号都放在 isolatedContext 里，不使用默认 context，避免分不清当前是谁
3. 切换窗口用 `browser_tabs` `action=select`；**每次操作前先 `browser_tabs` `action=list` 或看返回的 `[isolatedContext: …]` 标签，确认当前窗口属于用例这一步要求的账号**
4. 管理后台用 `playwright-pc`，前台 H5 用 `playwright-h5`，两个服务可同时开，用于「后台操作 → 前台查看」类用例。PC 与 H5 共用的会员账号（`site` 为列表）按用例的「端」选服务；同一账号可同时在 pc、h5 各开一个窗口（两个服务的浏览器互相独立，各自登录），用于「PC 下单 → H5 查看」类用例
5. isolatedContext 的登录态只在本次 MCP 进程内有效，MCP 重启后需重新登录（用密钥名自动登录即可）
6. 权限用例：同一操作分别用有权限、无权限的账号执行，按 `desc` 判断预期；无权限账号的预期结果必须来自用例或需求，`desc` 只用于选账号，不能当作预期
7. 用例步骤没写清用哪个账号时，不要猜，相关用例标 `BLOCKED` 并说明「用例未指定操作账号」

---

## 执行步骤

### 步骤 1：确认范围、环境与登录

**做什么**：锁定本轮要跑的用例、环境和登录方式。

**怎么做**：

1. 列出用例编号、执行端、工具；工具不支持的直接标 `SKIP`
2. 确认环境地址不是生产；无法确认则停止并询问
3. 运行 `python scripts/test-env.py show` 读取当前环境：地址、用户名原样显示，密码类字段只显示**密钥名**（如 `TESTENV_ACCOUNTS_USER_PASSWORD`）。**只用这个命令读配置，禁止直接打开 / cat `test-env.toml` 或 `.playwright-mcp/secrets.env`**
4. Web / H5 登录：用户名照 `show` 的输出填写；密码框用 `browser_type` / `browser_fill_form` **原样填写密钥名**，Playwright MCP 自动替换为真实值，响应中显示为 `<secret>密钥名</secret>`。登录态保存在 `.playwright-mcp/profile-pc` / `profile-h5`，之后复用。登录页有**图片验证码**时：截图验证码图片存成本机临时文件，运行 `python scripts/ocr-captcha.py <图片文件>` 得到字符后填入，提交；没通过就点一次图片换一张再识别，连续 3 次不通过标 `BLOCKED`，备注「验证码识别未通过」。**不要**按图片地址重新请求（会让页面上这张失效），识别结果不写进记录、`fail.md` 或截图
5. `show` 开头出现 `[WARN]`（secrets.env 不存在、比 `test-env.toml` 旧、缺少密钥名、密码为空）时：secrets.env 不存在、比 `test-env.toml` 旧、缺少密钥名 → AI 运行 `python scripts/test-env.py mcp-refresh` 后再继续；密码为空 → 停下把提示原样告诉用户，等补全 `test-env.toml` 后再执行登录步骤。`mcp-refresh` 会关闭 MCP 浏览器里已打开的页面，所以在登录、打开页面之前运行。Playwright MCP 在密钥名不存在时**不报错，会把密钥名原样输入**，带着警告登录只会产生错误密码尝试
6. 每次填写密码后检查工具响应，确认替换成功再点登录：
   - 成功：`browser_type` / `browser_fill_form` 响应里的代码是 `fill(process.env['TESTENV_…'])`
   - 失败：代码里是带引号的密钥名本身（如 `fill('TESTENV_ACCOUNTS_USER_PASSWORD')`）。此时**不要点登录**，清空密码框，相关用例标 `BLOCKED`，备注「密钥未替换」，按第 5 条提示用户
7. `show` 中没有对应密钥名（未配置或 secrets 未生成）时，不要猜、不要向用户索要密码：相关用例标 `BLOCKED`，先运行 `python scripts/test-env.py mcp-refresh` 重试一次，仍没有就请测试人员补全 `test-env.toml`，或在浏览器中手动登录
8. api-cli / android-cli 的地址与账号只用 `test-env.toml` 占位符（如 `{{api_base}}`、`{{accounts.user.password}}`），不写明文

**产出**：执行清单

---

### 步骤 2：逐条执行并留证

**做什么**：按用例步骤调用工具，每条用例都有证据。

**怎么做**：

1. Playwright MCP：工具调用返回错误即该步骤失败；成功以返回的页面快照 / URL 为准，不以「调用没报错」代替断言
2. api-cli / android-cli：只认工具的单行输出 `[OK]` / `[FAIL]` 与退出码
3. UI 用例关键步骤和结束时各截一张图：Playwright 用 `browser_take_screenshot`（文件写入 `.playwright-mcp/output/`，用例结束后移到证据目录）；android-cli 用 `--screenshot`
4. 多账号用例的证据文件名带账号键（如 `admin-after.png`、`user_b-after.png`），执行记录「账号」列写明每步用的账号
5. UI 用例 FAIL 时补充 `browser_console_messages`、`browser_network_requests` 中与失败相关的条目作为证据
6. API 用例记录 `result_file` 路径（api-cli 自动落盘）
7. 证据统一放 `<任务目录>/evidence/<用例编号>/`
8. 未通过的 UI 用例必须留失败截图和 `fail.md`，规则见下方「未通过用例的截图」

#### 未通过用例的截图（回归基线）

适用：结论为 `FAIL`、`BLOCKED` 或标「不稳定」的 PC Web / H5 / Android 用例。这些截图是后续回归判断「问题是否还在」的基线，缺一不可。

| 截图 | 文件名 | 时机与要求 |
|------|--------|------------|
| 失败现场 | `fail-<步骤号>.png` | 断言不成立或操作报错的那一步，**在刷新、重试、重新登录等任何恢复操作之前**立即截视口 |
| 整页 | `fail-<步骤号>-full.png` | 预期内容在首屏以外时加截，Playwright 用 `fullPage: true` |
| 断言元素 | `fail-<步骤号>-element.png` | 断言对象是某个元素时加截，Playwright 用 `target` 传快照 ref |
| 失败前一步 | `step-<步骤号-1>.png` | 失败前最后一个成功步骤的画面，用来确认失败是在哪一步出现的 |
| 每次重试 | `fail-<步骤号>-try<N>.png` | 重试时每次都截；「不稳定」用例须有两次结果不同的截图 |

要求：

1. Playwright 的 `browser_take_screenshot` 用 `filename` 直接写到证据目录（相对路径按仓库根目录解析，如 `<任务目录>/evidence/<用例编号>/fail-3.png`）；android-cli 用 `--screenshot` 后移入同一目录
2. 多账号用例在文件名前加账号键（如 `user_b-fail-3.png`），每个参与的账号窗口各截一张
3. `BLOCKED` 停在登录页、报错页、空白页时同样截图；还没打开页面就被阻塞（工具故障、环境不可达）的，在 `fail.md` 写明「无界面可截」及工具输出
4. 截图前确认画面中没有明文 Token、真实手机号等敏感信息；有则先记下，入库前打码（`rules/security-boundary.md` §6）
5. API 用例没有界面，不截图，以 `result_file` 和失败的断言值作为基线

同目录写 `fail.md`，作为回归时的对照说明：

```markdown
# <用例编号> 失败基线

- 结论：FAIL / BLOCKED / 不稳定
- 执行时间：YYYY-MM-DD HH:MM ｜ 环境：staging ｜ 应用版本：<如可见>
- 端 / 工具：PC Web · playwright-pc（1440×900） ｜ 账号：admin
- 页面 URL：<失败时的 URL，去掉 token 等参数>
- 失败步骤：第 3 步「点击提交」
- 预期：<用例中的预期结果，原样照抄>
- 实际：<页面实际表现、断言取到的值>
- 截图：fail-3.png、fail-3-element.png、step-2.png
- 补充证据：console.txt、network.txt（如有）
```

#### 回归时对照基线

执行范围中包含之前未通过的用例（缺陷复测、回归轮次）时：

1. 先读上一轮的 `fail.md` 和截图，确认失败步骤和失败现象
2. 用同一端、同一视口或设备、同一账号执行到同一步骤，截 `retest-<步骤号>.png`（同样适用上表中的整页、元素截图）
3. 结论仍按步骤 3 的断言判定，截图对照只用来说明「失败现象是否还在、是否换成了别的问题」，不能单独作为 PASS 依据
4. 执行记录「备注」写上一轮基线路径和对照结论：`已修复` / `现象未变` / `现象变化（写明变化）`
5. 回归仍失败的，本轮重新生成 `fail.md` 和失败截图，不覆盖上一轮

**产出**：原始执行日志 + 证据文件（未通过的 UI 用例含失败截图与 `fail.md`）

---

### 步骤 3：判定结果

**做什么**：按规则给每条用例一个结论，不靠感觉。

| 结论 | 判定规则 |
|------|----------|
| `PASS` | 所有步骤成功，且预期结果的断言成立 |
| `FAIL` | 步骤全部可执行，但断言不成立 |
| `BLOCKED` | 环境 / 前置数据 / 登录态 / 工具故障导致无法执行到断言 |
| `SKIP` | 工具未覆盖或本轮范围外 |

**补充规则**：

1. 按快照 ref 操作失败 → 重新 `browser_snapshot` 后重试 1 次；仍失败按实际情况判 `FAIL` 或 `BLOCKED`
2. 视觉驱动操作（Playwright 坐标操作、android-cli 的 `click` / `input` / `get` / `batch`）失败 → 重试 1 次；两次结果不同，结论记 `FAIL` 并标「不稳定」
3. 断言优先确定性方式：JSONPath、状态码、URL、标题、快照中元素的文本与状态、`browser_evaluate` 读取的 DOM 值；看截图判断、`api-cli assert`、android-cli `get` 等 AI 判断，标「AI 断言」，须人工复核
4. 禁止根据「页面看起来正常」判定 `PASS`
5. 预期标 `[待裁定 #N]` 的步骤没有确定预期：照常执行并记录实际表现（截图 + 文字），该条结论记 `BLOCKED`，备注「依据待裁定 #N，实际为…」，不进入待分诊、不按缺陷处理

**产出**：结论列

---

### 步骤 4：汇总与交接

**做什么**：输出执行记录；FAIL 交 05 分诊，汇总交 06 报告。

**怎么做**：

1. 统计数字必须由记录逐行计数得到
2. `FAIL` 与「不稳定」列入「待分诊」，交 `defect-reporting`，每条附失败截图与 `fail.md` 路径
3. 列出 `SKIP` 中「工具未覆盖」的项，供 06 写入遗留风险

---

### 步骤 5：GRR 自检

```bash
按 AGENTS.md §4 完成 GRR 六项自检
```

重点检查 ② Reality：每条结论都有对应工具输出与证据路径。未通过 → 回到步骤 2。

---

## 输出格式

```markdown
# [项目][模块] 执行记录

> **执行时间**：YYYY-MM-DD HH:MM ~ HH:MM
> **环境**：staging（来自 context.md）
> **范围**：<套件名 / 用例来源路径>
> **Skill**：test-execution ｜ **Task Spec**：task-specs/07-test-execution.md

## 一、汇总

| 端 | 总数 | PASS | FAIL | BLOCKED | SKIP |
|----|------|------|------|---------|------|
| API | … | … | … | … | … |
| PC Web | … | … | … | … | … |
| H5 · 模拟 | … | … | … | … | … |
| H5 · Android | … | … | … | … | … |

## 二、明细

| 用例编号 | 端 | 工具 | 账号 | 结论 | 断言方式 | 证据 | 备注 |
|----------|----|------|------|------|----------|------|------|
| LOGIN-API-001 | API | api-cli | user | PASS | JSONPath `$.code`=0 | evidence/LOGIN-API-001/result.json | — |
| LOGIN-FUNC-003 | PC Web | playwright-pc | admin | FAIL | URL 断言 | evidence/LOGIN-FUNC-003/fail-4.png、fail.md | 控制台报错见 console.txt |
| ORDER-PERM-002 | PC Web | playwright-pc | admin_ops | PASS | 快照中无「删除」按钮 | evidence/ORDER-PERM-002/ops.png | 对照 admin 截图 admin.png |

## 三、待分诊（交 05）

| 用例编号 | 结论 | 失败步骤 | 失败截图 | 基线说明 |
|----------|------|----------|----------|----------|
| LOGIN-FUNC-003 | FAIL | 第 4 步 | evidence/LOGIN-FUNC-003/fail-4.png | evidence/LOGIN-FUNC-003/fail.md |

## 四、未覆盖（交 06 遗留风险）
```

---

## 验收标准

- [ ] 每条用例都有结论，且结论有工具输出与证据支撑
- [ ] 汇总数字与明细逐行计数一致
- [ ] 「AI 断言」「不稳定」均已标注
- [ ] 每条未通过的 UI 用例都有失败现场截图和 `fail.md`；回归用例的备注写明基线路径与对照结论
- [ ] 证据中无 Token / 密码 / 真实个人信息
- [ ] GRR 自检通过

---

## 反例（不要这么做）

❌ 工具没跑或输出丢失，凭步骤描述写 `PASS`  
❌ 视觉点击失败一次就直接提缺陷  
❌ 多个账号开在同一个 context 里轮流登录，或操作前不确认当前窗口属于哪个账号  
❌ 直接打开 `test-env.toml` / `secrets.env`，或在对话里拿到密码明文再用 `browser_type` 输入（密码会进入模型上下文）；应填写密钥名  
❌ 把测试账号密码明文写进 api-cli / android-cli 的命令参数和执行记录（应使用 `{{accounts.<角色>.password}}` 占位符）  
❌ 把 `.playwright-mcp/`（含登录 Cookie）提交入库  
❌ 在生产环境跑会写数据的用例

---

*修改本 Skill 后请在 [CHANGELOG.md](../../CHANGELOG.md) 留痕。*
