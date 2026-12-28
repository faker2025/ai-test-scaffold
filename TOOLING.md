# TOOLING.md — 团队 AI 测试工具栈

> 团队工具栈与密钥约定（L1 工具层）。  
> **模板默认值**：落地项目时按团队实情修改，并在 [CHANGELOG.md](CHANGELOG.md) 留痕。

---

## 1. 标准工具栈（示意）

| 层级 | 用途 | 推荐工具（可替换） | 备注 |
|------|------|-------------------|------|
| IDE / Agent | 日常 AI 协作 | Cursor / Claude Code / Trae | 统一读取本仓库 `AGENTS.md` |
| 大模型 | 推理与生成 | 团队已采购模型即可 | Key 只走环境变量，禁止入库 |
| 文档 | PRD / 接口文档 | Markdown / OpenAPI | 路径写进 Task Spec「输入」 |
| 版本管理 | 资产追溯 | Git + 远程仓（Gitee / GitHub 等） | 脚手架建议独立远程仓 |
| CI | 资产规范校验 | GitHub Actions / 等价流水线 | 见 `.github/workflows/validate-assets.yml` |
| Web 执行 | PC Web / H5 模拟执行用例 | Playwright MCP（仓库根目录 `.mcp.json` 已配置 `playwright-pc` / `playwright-h5`，需 Node.js） | 改过 `test-env.toml` 后运行 `python scripts/test-env.py mcp-refresh`（重新生成密钥并自动重启 MCP）；AI 用 `show` 读配置、密码框填密钥名；`.playwright-mcp/` 不入库 |
| 场景回归 | 录制业务链路，整理成场景，按场景执行或跑回归脚本 | Playwright codegen 录制 + `@playwright/test`（`package.json`，`npm install`） | 原始录制不入库；脚本用 `python scripts/test-env.py run` 注入账号，见 [scenarios/README.md](scenarios/README.md) |
| 图形验证码 | 识别登录页图片验证码（测试环境，含后台自动登录）和注册页「请输入图案的值」 | ddddocr（`pip install -r scripts/requirements-ocr.txt`）+ Playwright 截图；注册用 `scripts/ocr-register-captcha.py` | 本地识别、不联网、不调第三方；识别结果只在当步填写、不落盘，见 [rules/security-boundary.md](rules/security-boundary.md) §6 |
| 交互原型 | 操作原型，梳理页面跳转与交互逻辑 | Playwright MCP（与 Web 执行共用 `playwright-pc` / `playwright-h5`） | 原型登录或访问密码由测试人员输入；只读操作，见 [docs/tool-integration.md](docs/tool-integration.md) |
| 设计稿 | 读取 Figma 设计稿，对照 PRD | Figma MCP（`.mcp.json` 已登记官方远程服务 `figma`） | 首次使用在 AI 工具中登录授权；只用读取工具，见 [docs/tool-integration.md](docs/tool-integration.md) |
| 采集 / 执行 | 拿事实、接口与安卓真机执行 | apps：web-record · api-record · device-record · api-cli · android-cli · report-generate-html | 接入方式见 [docs/tool-integration.md](docs/tool-integration.md) |

---

## 2. 本机检查（新人）

进入脚手架根目录后确认：

- [ ] `AGENTS.md` / `README.md` 存在
- [ ] `skills/` · `task-specs/` · `rules/` · `agents/` · `examples/` · `docs/` 目录齐全
- [ ] AI 工具打开本仓库后能引用 `AGENTS.md`
- [ ] 已安装 Python 3.11+、Node.js 18+、Google Chrome 正式版；需要录制或跑场景脚本时在仓库根目录运行过 `npm install`（逐项说明见 [docs/提示词手册.md](docs/提示词手册.md)「第 0 步」；macOS 需让 `python` 命令指向 3.11+，见其中「macOS 补充」）
- [ ] 已复制 `test-env.example.toml` 为 `test-env.toml` 并填写（不入库）
- [ ] 需要采集 / 执行时：`bash scripts/check-tools.sh` 无 ✗ 项（Web / H5 只查 `bash scripts/check-tools.sh web`）
- [ ] 需要自动登录带图片验证码的后台时：`python scripts/ocr-captcha.py --check` 输出 `[OK] ddddocr 就绪`

---

## 3. 环境变量（示意）

| 变量 | 说明 | 是否入库 |
|------|------|----------|
| `AI_API_KEY` | 大模型 / Agent 访问密钥 | **禁止**；仅本机或 CI Secret |
| `AI_TEST_APPS_DIR` | apps 工具集根目录（本机路径） | 否，每台机器各自设置 |
| `API_AUTOMATION_AI_API_KEY` / `_BASE_URL` / `_MODEL` | api-cli 自然语言提取 / 断言 | **禁止**；工具运行目录的 `.env` 或环境变量 |
| `ANDROID_AI_API_KEY` / `_BASE_URL` / `_MODEL` | android-cli 视觉模型 | **禁止**；同上 |
| `DEVICE_VISION_AI_API_KEY` / `_BASE_URL` / `_MODEL` | device-record AI 界面描述（可选，视觉模型） | **禁止**；同上 |
| `AI_TEST_ENV` | 当前测试环境名（对应 `test-env.toml` 中的表名），不设则取文件 `default` | 否 |
| `AI_TEST_ENV_FILE` | `test-env.toml` 的路径（不设则读当前目录） | 否 |
| `AI_TEST_ACCOUNTS_DIR` | 多人共用机器时的账号目录，放 `base.toml` 和每人一份账号文件，供 `/qa` 使用 | **禁止**目录内文件入库 |

上述 `*_BASE_URL` 均为 OpenAI 兼容地址（`/chat/completions` 之前的部分），各厂商写法详见 [docs/tool-integration.md](docs/tool-integration.md) §3。

```bash
# macOS / Linux
export AI_API_KEY=<your-key>
```

```powershell
# Windows PowerShell
$env:AI_API_KEY = "<your-key>"
```

---

## 4. 配置标准（团队约定）

1. 打开本仓库时，AI 工具必须能加载根目录 `AGENTS.md`
2. 80% 以上任务从 `task-specs/` 选模板，禁止口头即兴工单
3. 产出前必须按 `AGENTS.md` §4 完成 GRR 自检（AI 会话内）；再进入 §5 三层人工审核
4. 工具升级（换 IDE / 换模型）须同步改本文件并通知全员

---

## 5. 获取仓库

- 替换下方 URL，并同步改 `README.md` / `docs/getting-started.md` / `docs/landing-flow.md`

```text
git clone <your-team-repo-url> ai-test-scaffold
```

---

*修改本文件后请同步 [CHANGELOG.md](CHANGELOG.md)。*
