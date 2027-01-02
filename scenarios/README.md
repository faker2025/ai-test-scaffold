# scenarios — 场景库

> 一个场景是一条跨页面、跨模块的完整业务链路，例如「注册到完善个人资料」「充值取款」。
> 对 AI 说「走一下 <场景名> 流程」，`scenario-run` Skill 按这里的场景定义执行。

---

## 怎么来的：录制 → 整理 → 执行

| 步骤 | 谁做 | 做什么 | 产出 |
|------|------|--------|------|
| ① 录制 | 测试人员 | 在测试环境手动走一遍，用 Playwright 录制器录下来；到关键结果时点工具栏的「Assert」标检查点。长流程可以分段录 | `scenarios/<场景名>/recordings/*.ts`（不入库） |
| ② 整理 | AI（`scenario-recording`） | 脱敏、参数化、按检查点切段，写成场景定义；按需生成回归脚本 | `scenario.md`、`scenario.spec.ts` |
| ③ 确认 | 测试人员 | 核对段落、检查点预期和待确认项，把状态改为「已确认」 | — |
| ④ 执行 | AI（`scenario-run`）或脚本 | AI 用 Playwright MCP 按段执行；或运行回归脚本 | `examples/场景-<场景名>/执行记录-<日期>.md` |

完整提示词见 [docs/提示词手册.md](../docs/提示词手册.md)「场景回归」。

## 目录

```
scenarios/
├── README.md              ← 本文件，含场景索引
├── _template.md           ← 场景定义模板
├── playwright.config.ts   ← 回归脚本配置（pc / h5 两个 project）
├── _lib/testenv.ts        ← 脚本公共函数：读 TESTENV_* 变量、唯一数据、2FA 动态码、检查点截图
├── _lib/captcha.ts        ← 图形验证码：截图当前图片 → OCR → 填写 → 失败换一张重试
├── _lib/admin-login.ts    ← 后台登录：账号密码 + 动态验证码 + 图片验证码，成功后保存登录态
├── _lib/captcha-selftest.spec.ts ← OCR 自检（默认跳过，见下）
├── _lib/popups.ts         ← 遮挡弹窗兜底（三层，见下）
├── _lib/popups-selftest.spec.ts ← 弹窗兜底离线自检（不访问环境）
└── <场景名>/
    ├── scenario.md        ← 场景定义（唯一事实源）
    ├── scenario.spec.ts   ← 回归脚本（由 scenario.md 生成，可选）
    └── recordings/        ← 原始录制（已在 .gitignore，不入库）
```

## 录制命令（测试人员在仓库根目录运行）

首次使用先安装依赖：`npm install`。录制器不会自动建目录，每个场景先建好录制目录（PowerShell：`New-Item -ItemType Directory -Force "scenarios/<场景名>/recordings"`，bash：`mkdir -p "scenarios/<场景名>/recordings"`），否则保存时报 `ENOENT`。

```bash
# PC，录到 scenarios/<场景名>/recordings/01-<段名>.ts
npx playwright codegen --channel=chrome --viewport-size=1440,900 -o "scenarios/<场景名>/recordings/01-<段名>.ts" <起始地址>

# H5（Chrome 内核手机模拟；--device 会覆盖浏览器类型，iPhone 设备强制用 WebKit，不能与 --channel=chrome 同用）
npx playwright codegen --channel=chrome --device="Pixel 7" -o "scenarios/<场景名>/recordings/01-<段名>.ts" <起始地址>

# 一定要按 iPhone 录：先安装一次 WebKit，且不加 --channel
npx playwright install webkit
npx playwright codegen --device="iPhone 15" -o "scenarios/<场景名>/recordings/01-<段名>.ts" <起始地址>

# 不想在录制中输入密码：先手动登录一次并保存登录态，之后录制时加载
npx playwright codegen --channel=chrome --save-storage=.playwright-mcp/storage/<账号键>.json <登录页地址>
npx playwright codegen --channel=chrome --load-storage=.playwright-mcp/storage/<账号键>.json -o "scenarios/<场景名>/recordings/02-<段名>.ts" <起始地址>
```

录制时注意：

- 只在测试环境、用测试账号录；充值取款只走支付沙箱
- 到每段的关键结果（成功提示、余额、状态）时点工具栏「Assert text / visibility / value」，AI 会把它们整理成检查点
- 录制文件会原样记下输入的内容，所以不要输入真实个人信息；输入过的密码由 AI 整理时替换成密钥名，原始录制不入库

## 运行回归脚本

第三、第四场景分别使用下方的专用命令。用 `/qa` 发起且没写模式时按真实投注处理，发开始通知后直接投。四个场景用 `/qa` 执行都不再确认。直接运行命令、不带参数时只做离线预演，直接调用本地 Playwright，跳过账号配置、密钥刷新和浏览器登录。在线步骤标为 SKIP，不能计为业务通过。

四个场景的在线模式都会先登记占用，包括只读查询，见[多人同时跑](#多人同时跑)。新建或续跑遇到未核流水时，先按提示的场景和原轮次执行 `--check`。查单不会提交订单，匹配成功后会在本机留存核实结果。

### 选择环境

五个场景都能在 `test-env.toml` 登记的任一测试环境运行，`production = true` 的环境默认拒绝，写明生产时可以运行，见下面「在生产运行」。

#### 在生产运行

只用生产测试会员和测试资金，发起人在指令里写明「生产」即为授权。**生产不登录后台，只核对前台**，SIT、UAT 不变。生产还没有实际跑过，第一次先跑「只注册」或「只登录」。

| 场景 | 命令 | 和测试环境的区别 |
|---|---|---|
| 注册到完善个人资料 | `AI_TEST_ENV=prod AI_TEST_PRODUCTION=prod` 加通用入口 | 不绑定邮箱，因为验证码要到后台查 |
| 存取款 | 同上 | 订单只按前台「交易记录」核对，没有后台核对步骤，不能查单。缺少已完成的银行卡提现时跳过互转，不等审核 |
| 娱乐场馆 AI 随机试玩 | `python scripts/venue-ai.py start --env prod --production` | 核对前台注单记录，见[场景说明](娱乐场馆游戏投注与资金对账/scenario.md#在生产运行)。固定脚本不支持生产 |
| 体育单关串关 | `python scripts/sports-replay.py --env prod --production --new <轮次>` | 按平台「注单」页核对单号、本金和时间，不核对对阵。复核把 `--new <轮次>` 换成 `--review`，不支持查单和续跑 |
| 常规页面遍历 | 同「注册到完善个人资料」 | 404 记 FAIL，不记阻塞。先关闭会员的「自动转账」，否则生产测试资金会在主账户和场馆之间转动 |

- 命令里的 `prod` 换成账号文件中标了 `production = true` 的环境键，配置见 [test-env.example.toml](../test-env.example.toml)
- 生产的 `h5_url` 可以填会自动跳转的入口（如 `https://www.…`）。脚本先等它跳到有「登录」「注册」按钮的首页，之后都用实际域名，日志里会写 `[入口] … 跳转到 …`
- 注册绑定的银行卡、虚拟币地址是编造的。**生产提现单不要审核通过**，否则可能真的出款，且追不回来
- 存款只生成订单，不付款。真实姓名提交后不能改
- 生产注册点「注册」后可能弹出图形验证码「请输入图案的值」。脚本会截当前页面交给本地 `scripts/ocr-register-captcha.py` 识别算式和答案，自动填写并点「提交」，最多 3 次；识别结果只在当步使用，不落盘、不打印

- 注册、存取款：设置 `AI_TEST_ENV=<环境键>`。没设置时，团队账号目录（同目录有 `base.toml`）里的文件固定用 `uat`，其他情况取文件顶层 `default`。
- 娱乐场馆、体育：命令后加 `--env <环境键>`，如 `npm run scenario:sports -- --review --env test`，不写为 `uat`。这两个场景不读取当前终端的 `AI_TEST_ENV`，避免误用环境。
- 投注场景还要求该环境写好 `venues`。非 `uat` 环境另须写 `sandbox = true`，由测试负责人确认用的是模拟额度后再加，缺少时在登录前停止。
- 流水按环境区分会员，`--check` 和 `--resume` 必须用原轮次的环境。各环境共用轮次编号，用过的不能再用。
- 投注场景目前只在 UAT 实测过。换到其他环境先跑 `--review`，再跑 `--new`。

### Java 转 Go 对比

Go 和 Java 共用账号、后台和流水，只有会员端网址不同。在该环境里加一行 `h5_url_go = "<Go 会员端网址>"`，然后用 `AI_TEST_BACKEND` 切换：

1. 设 `AI_TEST_BACKEND=java`，跑一遍场景（用 `h5_url`）
2. 设 `AI_TEST_BACKEND=go`，用同样的参数再跑一遍（用 `h5_url_go`）。两遍不能同时跑
3. 运行 `python scripts/compare-backends.py --env test`，生成 `.playwright-mcp/reports/差异报告-*.md`

- 报告里的环境写成 `SIT-Java`、`SIT-Go`。跑完后去掉 `AI_TEST_BACKEND`，没设置时和以前一样
- 存取款两边用同一个 `SCENARIO_SEED`，减少随机渠道带来的不同。娱乐场馆两边用同样的 `--only`，AI 选的游戏仍可能不同，只比较投注和核单结果
- 接口内容是加密的，只记会员端 `/api/` 的请求失败和状态码，不比较返回字段
- 差异报告取每个场景两边各自最近一次的结果，看报告里的时间确认是要比的那两轮
- 接口返回 404 按测试环境没有接入或没有开放处理，记「阻塞」，不算差异，开放后再测
- 「差异」先复核再登记缺陷。「两边都没通过」不算一致

### 使用受管浏览器

默认由脚本启动本机 Chrome。公司机器人的机器只允许用受管 Chrome，这时用宿主机 `caio-test-resources run` 包住场景命令，脚本读到它注入的 `CAIO_TEST_BROWSER_ENDPOINT` 后改为连接，不再自己启动。**娱乐场馆 AI 随机试玩**的 `start` 从 `QA_BROWSER_REF` 读取本轮分配信息并自行调用宿主，无需重复包装，详见 [/qa 步骤 6A](../skills/qa/SKILL.md)。连接实现在 [browser.ts](_lib/browser.ts)，新场景用 `page` / `browser` 夹具时从这里导入 `test`。

连接受管 Chrome 时，网络和代理由那台 Chrome 决定，投注场景后台原有的「不走代理」设置不生效。

### 固定流水目录

两场景靠本机流水防止重复投注，默认存在仓库内的 `.playwright-mcp/`。机器人每次新建工作区、或会清理旧工作区的机器，须把流水固定到仓库外，否则新工作区看不到旧单。

1. 在固定目录下准备 `venue-runs/` 和 `sports-runs/`，把原机 `.playwright-mcp/` 下这两个目录的全部内容原样复制过去。含未核轮次，不删减、不改写。
2. 在该机器 `test-env.toml` 的每个环境表（如 `[uat]`、`[test]`）中写同一个 `ledger_dir = "/绝对路径"`。`test-env.toml` 也放在仓库外，用 `AI_TEST_ENV_FILE` 指定。
3. 运行 `python scripts/test-env.py show`（`AI_TEST_ENV` 为要用的环境），确认输出里有 `ledger_dir`。

配置后，路径不是绝对路径或缺少任一目录时在登录前停止。脚本只能检查目录存在，不能判断流水是否复制完整。迁移后只在这一台机器上跑新轮次，两台机器之间没有防重。

### 多人同时跑

四个场景登录前都会登记占用，同一个会员、同一个后台账号或同一个工作目录，同一时间只能有一个在线任务。不满足时在登录前停止，提示「测试账号」或「当前工作目录」正在被使用。任务结束或异常退出后自动释放。登记只在本机有效，拦不住另一台机器。

[常规页面遍历](常规页面遍历/scenario.md)也登记占用，但不进后台，只占用会员和工作目录。

要同时跑，每个人需要：

- **自己的账号**：一个会员（`cash_user`）和一个后台账号（`admin`）。后台同账号重复登录会互相挤掉，所以不能几个人共用。「存取款」的互转收款方 `user` 可以共用，但不要填别人正在测试的会员。
- **自己的账号文件**：放在仓库外的同一个目录，一人一个，如 `owen.toml`，用 `AI_TEST_ENV_FILE` 指定。
- **自己的工作目录**：单独克隆或建 git worktree，并执行一次 `npm install`。

账号目录里先放一份 `base.toml`，按环境（UAT 为 `[uat]`，SIT 为 `[test]`）写好站点地址、`venues`、`ledger_dir`、`new_user` 和共用的 `user`，**不放**个人的 `cash_user` 和 `admin`。之后用命令存个人账号，第一次会自动从 `base.toml` 复制：

```bash
export AI_TEST_ENV=uat AI_TEST_ENV_FILE=<账号目录>/owen.toml
python scripts/test-env.py save-account cash_user < account.json   # 用完删除 account.json
python scripts/test-env.py playwright-secrets
```

`account.json` 为 `{"username": "…", "password": "…", "totp_secret": "…", "pay_password": "…"}`，`pay_password` 和 `totp_secret` 可省略。会员绑定过令牌的建议带上 `totp_secret`，登录要求身份验证时会用到。后台账号把 `cash_user` 换成 `admin`。也可以直接手动编辑自己的账号文件。`base.toml` 之后的改动不会同步到已有的个人文件。

执行前用 `python scripts/test-env.py check-accounts <场景名>` 检查账号是否配齐，缺少时会列出缺哪些、怎么配。

所有人的 `ledger_dir` 必须相同，轮次号共用，别人用过的编号会被拒绝。以往轮次没核清只提醒同一会员，不拦新轮次。

Playwright MCP 的 `mcp-refresh` 会停掉本机所有旧的 Playwright MCP 进程，多人共用机器时跑脚本改用 `playwright-secrets`。由 AI 操作浏览器执行用例时，仍须一个人跑完再换下一个。

### 娱乐场馆游戏投注与资金对账

- 已支持 OP 电竞与 EB 体育明确的自动接受赔率选项。EB 体育在提交前识别普通按钮或水平滑动控件，只执行一次。见识别规则与离线自测。新版手势仍待 UAT 验证，原钱包待核保持不变。

- [四场馆定位检查](娱乐场馆游戏投注与资金对账/scenario.md#只验证选场或选桌)使用 `--new` 配合 `--prepare`，会自动转账但不提交。只读检查仍用 `--review`。12 月 17 日复测保留 EB 体育钱包待核。

在仓库根目录执行 `npm run scenario:venues -- --review`，脚本打开前台和后台窗口。它会处理首页公告、登录验证和后台图片验证码，读取开关及余额，按场馆、投注时间、会员查单。只读模式不要求投注授权，不切换开关，不进入场馆。

- 想随机测场馆和游戏，用 [AI 随机试玩](娱乐场馆游戏投注与资金对账/scenario.md#ai-随机试玩)。AI 看画面操作，页面元素变了也能继续，`/qa 执行 娱乐场馆` 默认走这个。
- `npm run scenario:venues` 只预演本轮计划。
- `npm run scenario:venues -- --check 20261216-04` 用实际轮次编号复查本机已有订单，只打开后台。旧版已受理但缺少 S6 核单记录的轮次也用此命令。钱包已转回仍须核对注单。
- 离场后至少等待 6 秒，查到转回后再核实主账户实收。人工登记钱包复核须附 `--evidence-ref`。自动转账关闭时只读模式显示 WARN。待核订单先看[人工核单流程](娱乐场馆游戏投注与资金对账/scenario.md#如何处理一笔待核)，核单与钱包复核分两步完成。见五项修复自测。
- PP 电子按后台派彩和尾款核账，同会员相邻旋转至少间隔 125 秒。真人与 PP 按前后 60 秒查单，真人核对完整局号。见电子与真人自测。
- OP 体育、EB 体育、OP 电竞按[期初余额和进出账流水](娱乐场馆游戏投注与资金对账/scenario.md#s5-退出并核对转账记录)核对历史派彩，单列转入前的历史转回和离场后的尾款。见延迟派彩与查单自测。
- [后台核单](娱乐场馆游戏投注与资金对账/scenario.md#s6-后台逐笔核对)先立即查，未齐时每分钟复查一次，最多到末笔后 30 分钟。核齐即停。没有待匹配流水时只查一次。
- [进场时读取余额](娱乐场馆游戏投注与资金对账/scenario.md#s3-从娱乐进入并核验自动转入)会等体育、电竞和真人场馆加载。弹窗持续显示进场前两项余额时，仅关闭重开一次。仍不符就停，不点击转账或回收按钮。
- 需要新一轮自动进场和模拟投注时，按[场景说明](娱乐场馆游戏投注与资金对账/scenario.md#怎样运行)指定本轮编号和授权。不能用历史录制补投。
- 本地自检用 `npx playwright test --config scenarios/playwright.config.ts "scenarios/_lib/venues-selftest.spec.ts" --project=h5`，不登录站点。

### 体育单关串关与资金对账

从 H5 底部「体育」进入，按 OP 单关、OP 2 串 1、EB 单关、EB 2 串 1 的顺序验证。每张总额上限 10。两场串成一张，只扣一次本金。和从「娱乐」进入的场馆场景分别运行。

- `npm run scenario:sports` 仅预演计划，不登录。
- `npm run scenario:sports -- --review` 检查两端登录、四张草稿和后台筛选。试填后清除本次选择，不提交。
- `npm run scenario:sports -- --check YYYYMMDD-NN` 仅从本机原流水复查后台。替换为实际轮次号。空轮次返回非零退出码。跨 OP、EB 余额减少须人工核实，余额增加单列并注明来源未核。
- 仅在有本轮 UAT 模拟额度授权时按[体育场景说明](体育单关串关与资金对账/scenario.md)运行新轮次。中断后 `--check` 只读查单，`--resume` 会在原单及扣款核实后提交从未尝试的剩余票型，不能用于重投。

### 通用入口

```bash
python scripts/test-env.py run npx playwright test --config scenarios/playwright.config.ts "scenarios/<场景名>" --project=pc
```

`test-env.py run` 把 `test-env.toml` 当前环境注入为 `TESTENV_*` 环境变量（不打印值），生产环境默认拒绝（见[在生产运行](#在生产运行)）。失败截图和 `error-context.md` 在 `.playwright-mcp/scenario-results/`（不入库），其中的密钥值在运行结束时被替换为 `<secret 变量名>`。

每次运行结束都会输出 `[最终报告]`，并把 `最终报告.txt`（发消息用）、`最终报告-<场景名>.html`（完整报告，截图已放在里面，可单独转发）和本轮截图存进 `.playwright-mcp/reports/<场景名>-<时间>/`（不入库，不会被下一轮清掉）。AI 随机试玩的报告存在它自己的结果目录。报告由 `_lib/final-report.ts` 生成，新场景在开头用 `reportRow` 登记全部步骤和预期，每步做完再补结果。结论的含义：

| 结论 | 含义 |
|------|------|
| PASS | 计划的步骤全部通过，脚本没有改动 |
| 待复核 | 步骤都通过，但 `scenarios/`、`scripts/` 有改动或提交没进主分支，不能用来验收 |
| 仅复核，未提交 | 复核模式走完了，没有真实提交，不能当作投注或存取款通过 |
| 未核单 | 没有注单可以核对，只确认了后台能查询 |
| 部分完成 | 有步骤未确认、阻塞或没执行 |
| FAIL | 有检查点不符 |
| BLOCKED | 一步都没通过 |

trace 会记录输入框明文（含密码），默认关闭；排查时设 `SCENARIO_TRACE=1` 再运行，只在本机用 `npx playwright show-trace` 查看，不发给 AI、不入库。

## 登录页图形验证码（后台）

后台登录的图片验证码由 `scripts/ocr-captcha.py` 本地识别（ddddocr，不联网、不调第三方打码平台）。首次使用装依赖：

```bash
pip install -r scripts/requirements-ocr.txt   # ddddocr==1.6.1，模型随包分发
python scripts/ocr-captcha.py --check         # 输出 [OK] ddddocr 就绪 即可
```

- [loginAdmin](./_lib/admin-login.ts) 优先复用有效登录态。UAT（`uat`）、SIT（`test`，兼容 `sit`）的场景需要重新登录时，包含存取款只查单和 AI 试玩原轮次核单，一律先尝试本地 OCR。会忽略机器残留的 `ADMIN_MANUAL_CAPTCHA=1`。账号或密码错误、受限时停止重试。`save-admin-session` 默认也自动识别并保存，加 `--manual` 才由人输入。注册和存取款按环境及账号保存会话到本机，禁止入库。
- **团队机器也会自动登录。** 账号目录里有 `base.toml` 时，登录态按环境和后台账号存到账号目录的 `.sessions/` 共用；`check-admin-session`、`save-admin-session` 和场景里的 `loginAdmin` 在发现登录态失效时会自动用账号密码 + 本地 OCR 登录并保存，不再要求人工先更新。`save-admin-cookie` 仍可手动存 Cookie，校验时只检查、不自动登录。投注途中过期时，重新登录后用 `--check <轮次>` 补查。
- OCR 失败且有可操作窗口才转人工。无头模式不等待。受管 Chrome 默认视为不可接管，即使传了 `--headed`。只有本次操作人确认窗口可交互时，才在本次命令环境中设置 `ADMIN_MANUAL_WINDOW=1`，不写进长期配置。这只确认人工输入条件，不改变 OCR 的优先级。生产禁止自动识别。
- 登录过程看 `[后台登录]`、`[需要人工]` 和 `[阻塞]` 日志。依赖检查成功不能证明登录成功。涉及提交的任务按 [/qa 步骤 3](../skills/qa/SKILL.md) 先核对条件，避免提交后才发现无法查单。
- [离线回归](./_lib/admin-login-selftest.spec.ts) 只访问本机模拟表单。「预期阻塞」通过表示失败处理符合预期。设置 `ADMIN_OCR_OFFLINE_TEST=1` 后，才会运行 UAT、SIT 两组配置的合成图登录成功用例。用例核对子进程退出码、最终状态、模拟后台接受的一次提交、会话落盘及新进程复用。仅有启动日志、依赖检查或会话复用都不能证明首次登录成功。离线通过不代表真实后台已登录。
- 验证码必须识别**页面上当前显示**的那张：`_lib/captcha.ts` 对 `<img>` 截图后识别，**不要**改成按图片地址重新请求（会让这张立即失效）
- 单独识别一张图：`python scripts/ocr-captcha.py <图片文件>`，从标准输入读：`… | python scripts/ocr-captcha.py --stdin`
- 换了环境或升级识别库后复核：`CAPTCHA_SELFTEST=1 python scripts/test-env.py run npx playwright test --config scenarios/playwright.config.ts "scenarios/_lib/captcha-selftest.spec.ts" --project=pc`（会真实登录一次）
- 边界：只在测试环境、只用于登录；识别出的字符不写进执行记录、`fail.md` 或截图，见 [rules/security-boundary.md](../rules/security-boundary.md) §6
- 注册环节的图形验证码（生产注册的「请输入图案的值」）由 `scripts/ocr-register-captcha.py` 本地识别：按笔画粗细和颜色分离符号、数字用 ddddocr、运算符按几何形状判断并安全求值；`_lib/register-form.ts` 的 `handleRegisterCaptcha()` 负责截图、填写和提交，最多 3 次，失败就报错。不联网、不调第三方打码平台
- 会员登录的 GeeTest 滑块（「请拖动滑块完成拼图」）由 `_lib/slider-captcha.ts` 处理：读取 `.geetest_bg` / `.geetest_slice_bg` 图片，调用 `scripts/ocr-slider.py` 本地匹配缺口，再拖动 `.geetest_btn`；失败重试最多 3 次，结果不写进记录

## 遮挡弹窗兜底（`_lib/popups.ts`）

不定时弹窗（公告、引导、开启令牌提醒、活动）会挡住点击，让整条链路卡住。脚本统一用三层兜底：

| 层 | 何时生效 | 做什么 |
|----|----------|--------|
| 1 已登记弹窗 | `installPopupGuard(page)` 后，**每次点击 / 填写前**自动检查 | 按登记表 `KNOWN_POPUPS` 的方式关闭（如「开启微软令牌」点「下次再说」） |
| 2 未登记弹窗 | 页面入口 `dismissPopups(page)`；某步失败后 `recoverFromPopup(page)` | 找带半透明遮罩的浮层，**只点否定按钮**（关闭 / 跳过 / 取消 / 我知道了…），日志记「未登记弹窗『…』」 |
| 3 关不掉 | 失败时 `describeBlocker(page, err)` | 失败信息带上挡路弹窗的文字和原因，不空等超时 |

安全约束：永不点 确定 / 确认 / 前往 / 同意 / 提交 这类肯定按钮；含输入框的浮层、含「完成」的选择器、没有遮罩的全屏页面一律不动。第 2 层不在每步前自动运行，避免误关脚本自己打开的弹层。

首页有单独的会话保护。前台脚本先调用 `installPopupGuard(page)`，再通过 `openHomeAuth(page, base() + 'zh/', '登录')` 打开入口。注册场景把最后一个参数换成 `'注册'`。

- 仅在本站首页（`/`、`/zh`、`/zh/`）打开入口前处理一次「登录已过期」。只点提示框内的「关闭」，若与「重要提醒」叠加，按遮挡顺序点公告内的「我知道了」。关闭后写入执行注解。
- 非首页、含可见输入框或「完成」的弹层，以及进入表单后再次出现的过期提示都保留。不要点「重新登录」或「联系客服」，也不要因会话过期重跑已提交的步骤。

其他弹窗的重试规则如下。

- 「注册到完善个人资料」：段失败时若关掉了未登记弹窗，整段重试一次。
- 「存取款」：**不重试**（可能重复提交订单），只在失败信息里说明挡路弹窗。
- 跑完的测试注释里出现「未登记弹窗」时，把它补进 `KNOWN_POPUPS`（写明出处）。
- 改了 `popups.ts` 后跑离线自检：`npx playwright test --config scenarios/playwright.config.ts "scenarios/_lib/popups-selftest.spec.ts" --project=h5`
- 本机安全软件注入的浮层（如卡巴斯基「密码强度」）没有可点的关闭按钮，靠填完密码后让输入框失焦解决；也可以把测试域名加入安全软件的信任列表。

## 场景索引

> 实测截图、回放和执行记录不入库。文中提到但没有链接的报告和记录，由测试负责人在本机保管。

> `scenario-run` 按「触发说法」匹配场景；新增、修改场景后更新本表。

| 场景名 | 触发说法 | 端 | 段数 | 回归脚本 | 状态 |
|--------|----------|----|------|----------|------|
| [注册到完善个人资料](注册到完善个人资料/scenario.md) | 「走一下注册到完善个人资料流程」「跑一下注册流程」 | H5（后台查码用 PC） | 9 + 后台查码 | `scenario.spec.ts`（2026-12-11 实跑通过） | 已实跑 2026-12-09，待人工确认（后台登录验证码已解决：改用 OCR 自动登录） |
| [存取款](存取款/scenario.md) | 「走一下存取款流程」「跑存取款场景」「测一下存款取款」「测一下会员互转」「测一下虚拟币提现」「测一下数字人民币提现」「测一下数字币提现」 | H5（后台核对用 PC） | 存款 + 取款 + 后台核对 + 会员互转及核对 | `scenario.spec.ts` | 默认随机抽取 2～3 种提现方式。只测存款用 `SCENARIO_DEPOSIT_ONLY=1`。单测新方式用 `SCENARIO_WITHDRAW_ONLY=虚拟币,数字人民币`，预演加 `SCENARIO_DRY_RUN=1`。互转仍需已完成银行卡提现。2026-12-14 UAT 两种新增方式均已建单及查单，草稿待复核 |
| [娱乐场馆游戏投注与资金对账](娱乐场馆游戏投注与资金对账/scenario.md) | 「走一下娱乐场馆游戏投注与资金对账流程」「跑娱乐场馆游戏投注与资金对账场景」「测一下娱乐七场馆自动转入、扣款和后台查单」「娱乐场馆自动转账」 | H5 + PC 只读查单 | 6 段 | [scenario.spec.ts](娱乐场馆游戏投注与资金对账/scenario.spec.ts) | **12 月 17 日 BLOCKED**。08 轮 EB 体育转回 42,603.00 实收待核，暂停线上排查。12 月 16 日脚本验证只读复核已通过。此前 UAT 第二轮报告累计 6 个场馆完成核心验证，后台匹配 12 笔，双赢棋牌投注步骤暂不可执行。关键帧回放，草稿待人工确认 |
| [体育单关串关与资金对账](体育单关串关与资金对账/scenario.md) | 「跑体育单关和串关」「跑体育 Tab 的 OP 和 EB」 | H5 + PC 后台只读 | 5 段 | [scenario.spec.ts](体育单关串关与资金对账/scenario.spec.ts) | **12 月 17 日 BLOCKED**。OP 入口升级，提交 0/4 张。同会员新轮次还须先核清第三场景钱包。12 月 16 日预检 · 历史四单核对通过，未结算 |
| [常规页面遍历](常规页面遍历/scenario.md) | 「页面遍历」「遍历页面」「跑常规页面遍历」 | H5 | 登录 + 公共部分 + 49 页 | [scenario.spec.ts](常规页面遍历/scenario.spec.ts) | 2026-12-31 离线自测通过，未用会员账号实跑，页面清单待确认 |

---

*修改后请在 [CHANGELOG.md](../CHANGELOG.md) 留痕。*
