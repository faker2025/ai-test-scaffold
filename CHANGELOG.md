# CHANGELOG.md — 资产变更记录

> 每次修改 `AGENTS.md` / `skills/` / `task-specs/` / `rules/` 下的资产，请追加一条记录。
> 格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

---

## [Unreleased]

### Added

- 2027-01-02 常规页面遍历可以在生产用测试会员运行（[AGENTS.md](AGENTS.md) §7、[安全边界](rules/security-boundary.md)、[/qa](skills/qa/SKILL.md)），须写明「生产」，不登录后台。生产的 404 记 FAIL，测试环境仍记阻塞
- 2026-12-31 `/qa` 支持「页面遍历」：新增场景[常规页面遍历](scenarios/常规页面遍历/scenario.md)，登录后逐个打开 49 个会员端 H5 页面并截图，记录打不开、白屏和报错，可做 Java、Go 对比。不进后台，不支持生产。会员的「自动转账」要先关闭
- 2026-12-30 存取款新增「只存款」：`SCENARIO_DEPOSIT_ONLY=1` 或 `/qa` 加「只存款」，只走登录、存款和后台核对存款，不取款、不互转，不需要收款会员
- 2026-12-30 新增 Java 转 Go 对比：`AI_TEST_BACKEND=java|go` 切换会员端网址（`h5_url`、`h5_url_go`），账号、后台和流水共用。记录会员端失败接口，`scripts/compare-backends.py` 生成差异报告。`/qa` 支持「SIT Java」「SIT Go」。没设置时行为不变

### Fixed

- 2026-12-31 Java、Go 差异报告把只有一边出现的接口 404 记为「阻塞，未接入或未开放」，一边阻塞的步骤记「一边阻塞，无法比较」，都不再算差异
- 2026-12-30 存款适配新版充值页（SIT）：认「人民币充值」标签，选中渠道后从金额框读限额，处理「充值前请确认」弹窗和新的下单接口。旧版页面流程不变
- 2026-12-30 存取款适配 SIT 页面：提现按页面限额判断，不含 200 时写明限额；银行卡「风险提示」等倒计时结束后继续一次，生产不继续；缺少的充值标签跳过并截图，其他标签照常测
- 2026-12-29 场馆 AI 试玩改由宿主跟踪整轮进程，启动前核对实例代次及空闲余量。显式直连只在实际页面操作成功后登记活动。断线保留原流水并停止后续场馆，报告区分中断、页面问题与业务校验失败。
- 2026-12-28 修复后台登录离线自测只检查启动提示、忽略子进程失败的问题。分开断言预期阻塞和首次登录成功，验证模拟后台收到的提交及跨进程复用。见[离线自测记录](examples/archived/后台登录自测-20261228.md)。
- 2026-12-28 `/qa` 的 `check-admin-session` 在没有会话、会话无效或过期时必须自动账号密码 + OCR 登录并保存。只有 `save-admin-cookie` 才只校验。无会话不得再报「未尝试登录」后停止预检。`/qa` 手册同步去掉「过期暂停就只校验」的写法。
- 2026-12-28 `/qa` 与场景文档改为：UAT、SIT 后台登录态失效时由 `check-admin-session` 自动账号密码 + 本地 OCR 登录并保存；`save-admin-cookie` 仍只校验。预检日志写明是否尝试登录。生产仍禁止 OCR。同步修正 `scenario-run`、场馆场景和存取款场景中「团队机器只校验、发起人自己登录」的旧说法。
- 2026-12-28 后台预检区分「登录预检」和「仅校验会话」。校验遇到本机会话缺失、HTTP 错误、未知页面或网络故障时不再笼统报告过期。同步更新 `/qa` 的脱敏报告规则，保留原有暂停条件。
- 2026-12-27 `admin-login.ts` 去掉 `onlyCheck` 抛「后台登录状态无效或已过期」的拦截，登录流程始终可自动 OCR 登录；`save-admin-cookie` 改用独立的 `verifyAdminSession()` 只校验已保存登录态
- 2026-12-27 `check-admin-session` 改为用独立模式 `SAVE_SESSION=check`，不再依赖 `ADMIN_CHECK_ONLY` 环境变量，确保走到自动 OCR 登录；`save-admin-cookie` 用 `check-cookie` 只校验；日志先输出「检查登录态，失效时自动 OCR 登录并保存」
- 2026-12-27 后台登录改为脚本自动登录：去掉 `ADMIN_SESSION_ONLY` 对 UAT/SIT 自动 OCR 的拦截；`check-admin-session` 登录态失效时自动用账号密码 + 本地 OCR 登录并保存，场景和 `save-admin-session` 同样自动（`--manual` 才人工）；`save-admin-cookie` 校验 Cookie 时仍只检查不自动登录
- 2026-12-28 生产注册兼容一页和两页表单：有「下一页」走两页，没有就按一页填；SIT、UAT 不变
- 2026-12-27 登录滑块：页面出现「极验封禁 / Error code: 60500」时立即报错停止重试，不再空等 120 秒或继续点击重试
- 2026-12-27 登录滑块：按优先级选择 `.geetest_slice_bg`（避免并集选择器先命中外层 `.geetest_slice` 空壳），并支持从子元素、伪元素、图片、画布读取背景图，修复「滑块图片地址为空」
- 2026-12-27 会员登录支持 GeeTest 滑块验证：新增 `scripts/ocr-slider.py`（本地匹配滑块缺口）和 `_lib/slider-captcha.ts`（读取背景/滑块图、按显示宽度换算距离、模拟鼠标拖动），`wallet.ts` 登录时自动处理，最多重试 3 次；失败写「登录滑块验证」原因，结果不落盘
- 2026-12-27 注册图形验证码：数字格不再先做问号判断，避免空心 `5` 被认成 `?`；等号按上下两段横条识别，问号按上宽下窄识别；运算符形状判断不出时仍由 ddddocr 兜底。失败样图 `5-9=?` → `-4`，`0+6=?`、`9-5=?`、`0-0=?` 均通过。

### Added

- 2026-12-26 注册图形验证码识别脚本按 `read_symbols.py` 重写：最大浅色题面等分五格，每格按主色取描边，等号/问号看内部笔画，运算符去细线后按宽高比和四角分布判断，数字用 ddddocr，只计算一位数字单步算式；实图 `0+6`、`9-5`、`0-0` 均通过
- 2026-12-26 注册图形验证码：修复 macOS 上 `spawnSync ... EPIPE`（先读完标准输入截图再加载 ddddocr 模型，默认模型改为按需加载）；扩大算式行带并按高度/宽高比过滤噪声，识别 `+` 等运算符 OCR 提示；新增实图 `0+6` → `6` 验证通过
- 2026-12-26 注册场景 CP1-2 入会天数兼容生产新文案「已加入大家庭 0 天」，修复注册成功后因旧文案「加入OP7 已 0 天」断言超时被判失败
- 2026-12-26 注册图形验证码：整页截图白色占比高时仍先裁出验证码画布；同色且相邻的碎笔画合并为一个符号，运算符改用符号自身最粗笔画（去掉同色噪声线）；实测失败截图 `9-5` 识别为 `4`
- 2026-12-26 注册图形验证码：增加双 OCR 模型兜底、识别 `X`/`x` 等运算符提示、过滤多色噪声交叉形成的伪符号，并去掉算式两端未知噪声符号后校验「数字 运算符 数字」结构，修复「无法识别运算符（算式第 1 个符号）」
- 2026-12-26 注册图形验证码运算符改为按粗笔画核心形状判断（不再用会沿同色噪声线延伸的颜色掩码），放宽横杠高度阈值并过滤过小的伪符号，修复「无法识别运算符」
- 2026-12-26 注册场景：去掉失败后「先查有没有会员，没有再重新执行」的下一步提示和 /qa 要求，直接提示处理后重新执行
- 2026-12-26 注册图形验证码：识别前先等弹层「加载中...」消失再截图；识别不可用时稍等再试，修复生产「只注册」连续 3 次报「注册图形验证码识别不可用」
- 2026-12-26 注册场景支持生产注册弹出的图形验证码「请输入图案的值」：新增 `scripts/ocr-register-captcha.py`（OpenCV 按笔画粗细/颜色分离符号，数字用 ddddocr，运算符按几何形状判断，AST 安全求值），`handleRegisterCaptcha()` 截图自动识别、填写并提交，最多 3 次；识别结果不落盘、不打印。离线自检覆盖自动提交和失败重试；`scenario.md`、安全边界、场景说明同步
- 2026-12-26 注册场景支持生产的两页表单，身份信息填测试资料，回显不对不提交；SIT、UAT 表单不变。没点过「注册」时，报告改写「没有提交注册，可以直接重新执行」（[/qa](skills/qa/SKILL.md)），点过后不再整段重试
- 2026-12-26 场景脚本在生产改用中文浏览器（`zh-CN`），避免首页按钮显示成 Login / Register；SIT、UAT 不变
- 2026-12-26 生产的 `h5_url` 可以填会自动跳转的入口：脚本等它跳到真正的首页后，用实际域名继续；SIT、UAT 不变
- 2026-12-26 四个场景都可以在生产用测试会员和测试资金运行（[AGENTS.md](AGENTS.md) §7、[安全边界](rules/security-boundary.md)、[/qa](skills/qa/SKILL.md)），须写明「生产」，只走前台、不登录后台，SIT、UAT 不变。注册跳过邮箱，存取款按前台「交易记录」核对，体育加 `--production` 并按平台「注单」页核对。`save-account` 可存生产的收款、备用和新注册会员，后台账号仍拒绝；`check-accounts` 支持生产。见[在生产运行](scenarios/README.md#在生产运行)
- 2026-12-26 [/qa](skills/qa/SKILL.md) 和[安全边界](rules/security-boundary.md)：允许本人在私聊里用 `/qa 存账号 生产 会员 …` 保存生产测试会员。只收默认会员，须写明「生产」并先配好地址；生产后台账号仍拒绝，SIT、UAT 不变
- 2026-12-25 娱乐场馆 AI 随机试玩：生产不登录后台，改为逐笔核对前台注单记录，SIT、UAT 不变。OP体育、EB体育由脚本读平台「注单」页，其他场馆读场馆自己的投注记录，画布游戏由 AI 用新动作 `record` 照截图填写。对不上列为待核，多出的列为待查
- 2026-12-25 团队机器的 UAT、SIT 后台改为用本人登录好的状态，不再自动识别验证码：新增 `test-env.py save-admin-cookie`（私聊 `/qa 存后台登录`，验证能用才保存）和 `check-admin-session`。四个场景和查单共用这份状态，提交前先检查，失效就停。去掉同日加的「验证码图发到 Slack」（`admin-login`、`admin-code`）
- 2026-12-25 娱乐场馆 AI 随机试玩：OP体育金额框被数字键盘挡住时也能读到最低额，投注按钮是灰的就不点；电子报「没有画面」前先要求打开截图看，只能横屏玩的游戏换一个
- 2026-12-25 体育、娱乐场馆（含 AI 随机试玩）和只登录：会员登录没完成时，报告写明卡在哪一步、页面提示，并附清空输入后的截图
- 2026-12-25 体育和娱乐场馆固定脚本：以往轮次没核清不再拦新轮次，只在报告末尾「提醒」；流水损坏或同一会员正在跑别的任务时仍停止。PP电子 待核单在后台唯一匹配时自动结案。一笔都没投出时，报告的「下一步」不再让人去查单
- 2026-12-25 [/qa](skills/qa/SKILL.md) 存取款、注册、补绑也改为直接执行：发开始通知后马上启动，不再要求回复「确认执行」。这三类仍只限测试环境。执行已评审的用例仍要确认
- 2026-12-24 [/qa](skills/qa/SKILL.md) 和[后台登录](scenarios/_lib/admin-login.ts)统一 UAT、SIT 图形验证码处理。执行和原单复核优先本地 OCR，受管窗口未确认可接管时不再空等。AI 试玩新增进场前依赖检查，生产保持人工验证。见[离线验证记录](examples/archived/后台登录验证码-20261224.md)。
- 2026-12-24 [/qa](skills/qa/SKILL.md) 步骤 3 的 `ocr-captcha.py --check` 跑不了时不再阻塞任务，验证码改由人工输入
- 2026-12-24 四个场景的 UAT、SIT 后台登录改为先自动识别验证码，没成功就转人工输入，并输出 `[需要人工]` 提醒；`ADMIN_MANUAL_CAPTCHA=1` 仍可直接走人工。AI 随机试玩等 15 分钟，其他场景等 5 分钟。查单必须实际运行脚本
- 2026-12-24 `/qa` 写明投注指令已包含「一键回收」该会员所有场馆的余额，不再为此停下来问
- 2026-12-24 娱乐场馆 AI 随机试玩增加 `[场馆进展]`：登录后报本轮范围，每测完一个场馆报投注结果和下一个场馆；同一场馆超过 3 分钟也要报一句
- 2026-12-24 娱乐场馆固定脚本开新轮次须加 `--fixed`，只在发起人说了「固定脚本」时使用；没加就停止，并提示改用 AI 随机试玩，避免 `/qa 场馆投注` 跑错脚本
- 2026-12-24 最终报告精简截图：体育、娱乐场馆每分钟核单的后台截图只留最后一次，跨日和翻页的各留一张
- 2026-12-24 `/qa` 把「被问进度后要接着等脚本、发出最终报告」提为所有场景的通用规则
- 2026-12-24 `/qa` 写明 UAT、SIT 后台验证码由脚本自动识别，不改用人工模式，不把验证码图发到 Slack
- 2026-12-24 修复后台失败截图露出会员列表（用户名、密码摘要）：四个场景的后台失败截图都遮住整张表格
- 2026-12-24 体育场景切换场馆前先等当前场馆的自动转入到账，避免只投 EB 时余额停在 0；一张都没投出时不再去后台核单，也不再提示查单
- 2026-12-24 `/qa` 投注改为直接执行：没写「复核」「预演」就真实投注，发开始通知后马上投，不再反问场景，也不再要求回复「确认执行」。生产同样取消逐轮确认，但指令里必须写明「生产」；`AGENTS.md` §7 和安全规则同步修改。存取款、注册、补绑仍要确认
- 2026-12-24 娱乐场馆 AI 随机试玩默认包含 EB体育，去掉 `--eb-reviewed`；固定脚本仍保留这个参数
- 2026-12-24 `/qa 场馆投注` 默认投全部已登记场馆，`/qa 原生体育` 投 OP、EB 体育；帮助里去掉「预演」
- 2026-12-24 体育场景新增 `--only OP|EB`，可以只投一家；范围写进流水，查单和续跑自动沿用

- 2026-12-23 没有注单可核对时，核单步骤写「未核单」，不再打勾；复核模式的结论写「仅复核，未提交」，不再写 PASS。体育场景失败时写明是盘口没出现、余额不够还是哪个页面元素点不到，同一个错误不再列两次

- 2026-12-23 最终报告改版：聊天里只发精简版，通过的步骤一行一条，没通过的才展开；另附一个网页版完整报告，每步的预期、实际和截图都在里面。/qa 要求原文转发、上传网页版，换行不能发成 `\n`
- 2026-12-23 四个场景统一出最终报告：写明环境、账号、时间、每步预期和实际、本轮截图、结论、待处理和下一步。超时、中途报错、还没开始就停下时也有报告；每轮存进单独的目录，不会互相覆盖

- 2026-12-23 报告区分「检查点不符」和「自动化没做成」：后者写「未确认」，不算业务失败，也不算通过。脚本有改动时结论写「待复核」，不能用来验收

- 2026-12-23 /qa：执行时不得修改或另写脚本，必须发出完整报告和本轮截图；注册没做完时，用同一个会员补绑，不重新注册

- 2026-12-23 账号检查：读到公共模板而不是发起人自己的文件时直接报错，不再误报「缺少账号」；存账号后从文件回读确认；没存过账号的人也能直接执行「只注册」

- 2026-12-22 /qa：没写环境时固定用 UAT。团队账号目录里的账号文件不再按 `default` 选环境，避免查账号、存账号、注册和存取款走到 SIT

- 2026-12-21 体育单关串关：逐张账变表里，切换场馆少不到 1 元写「小数尾款，属正常」，不再误标「需人工复核」

- 2026-12-21 体育单关串关：后台核单时输出 `[核单进展]`，有变化马上报，没变化每 5 分钟报一次，逐张写出注单号和没对上的线索；执行记录同样写出注单号，重复内容只记一次

- 2026-12-21 注册到完善个人资料：可以只注册（`/qa 执行 <环境> 只注册`）或只登录（`/qa 执行 <环境> 只登录 <用户名>`），都不需要后台账号；新会员注册成功后马上存进账号文件，不再等到绑定令牌

- 2026-12-21 娱乐场馆 AI 随机试玩：核单进展和最终报告逐笔写出注单号，后台多出的注单也写；前台截图不再遮住注单号

- 2026-12-21 娱乐场馆 AI 随机试玩：前台确认投出去了才查后台。彩票要在投注记录里读到本次注单号，体育、电竞要看到投注成功；都没有就不查后台，直接出报告。OP体育、EB体育投完后再到平台「注单」页按单号认一遍

- 2026-12-21 娱乐场馆 AI 随机试玩：修复 OP彩票出现「投注确认」面板但脚本没点的问题，改为按画面上能点到的按钮找，脚本没找到时 AI 可以补点一次

- 2026-12-21 娱乐场馆 AI 随机试玩：OP彩票弹出「投注确认」面板时，脚本核对单数、金额和期号后点一次「确认投注」，不再把打开面板记成一笔

- 2026-12-21 娱乐场馆 AI 随机试玩：OP彩票投注后由脚本点一次开奖动画的「开始」，并禁止再点造成多投；OP电竞投注后跳到「未结算」列表时，看到本次注单就算投注成功

- 2026-12-21 娱乐场馆：修复截图打码盖住数字键盘和赔率的问题；AI 随机试玩在 OP体育、OP电竞 没填金额或低于最低额时不点投注

- 2026-12-21 娱乐场馆 AI 随机试玩：体育、电竞点投注后要看到成功提示才继续，没看到就停止本场并截图；点到的不是投注按钮时不算投注

- 2026-12-20 娱乐场馆 AI 随机试玩：查后台期间有变化就报 `[核单进展]`，逐笔写明已查到和没查到的，不再等全部查完才反馈

- 2026-12-20 娱乐场馆 AI 随机试玩：说明弹窗由脚本点「知道了」关掉；重新进场后没抽过游戏就报问题的，再拦一次

- 2026-12-20 娱乐场馆 AI 随机试玩：电子抽中游戏后由脚本点「真钱游戏」进入，彩票说明页不再当成故障

- 2026-12-20 娱乐场馆 AI 随机试玩：修复电子场馆名称在页面重复出现、脚本按名称打不开的问题，改从「全部场馆」下拉菜单选；登记体育、电竞全部 8 个场馆的图片文件名

- 2026-12-20 娱乐场馆 AI 随机试玩：没登记的场馆也核对顶栏标题后才能抽和投；文字清单写出图片卡片的文件名和「维护」归属；没登记的场馆先由脚本按名称打开（电子从「全部场馆」进），只有图片的卡片在投出第一笔后自动记下入口

- 2026-12-20 娱乐场馆 AI 随机试玩：已登记的场馆改由脚本打开，顶栏标题不是本场馆时不许抽游戏和投注，第一次报问题先重新进场再试，避免把其他场馆的「维护」或报错算到本场馆

- 2026-12-20 `/qa`：娱乐场馆 AI 随机试玩不再反问金额上限，默认 20 元；含 EB体育 时在回显里确认历史未决单

- 2026-12-20 娱乐场馆 AI 随机试玩：单笔上限由 10 元放宽到 20 元，默认 20 元，仍按能投的最低额投。固定脚本不变

- 2026-12-20 娱乐场馆 AI 随机试玩：可按类型随机（`--types`，每个类型随机一个场馆和游戏），也可指定场馆（`--only`）和具体游戏（`--game`）。生产默认体育、电竞、彩票、真人、电子各一个，场馆以页面为准，不限已登记名单

- 2026-12-20 娱乐场馆 AI 随机试玩：查后台由最多 10 分钟改为 40 分钟，查到即停；到时没查到的列为待核，不算失败，并写明后台当天笔数和最新一笔，便于判断是注单没到还是没对上

- 2026-12-20 `/qa`：娱乐场馆 AI 随机试玩不再反问轮次和笔数，没写的用默认值

- 2026-12-20 娱乐场馆 AI 随机试玩支持所有环境：生产加 `--production`，使用生产测试会员和测试资金，每轮单独确认；`AGENTS.md` §7 和安全规则增加这一个例外，其他场景仍拒绝生产

- 2026-12-20 娱乐场馆：新增 AI 随机试玩（[venue-ai.py](scripts/venue-ai.py)），AI 看截图操作，脚本随机抽游戏、限额、记账和核单；游戏有问题时记录后继续下一个场馆，最后出报告并询问是否换游戏；`/qa 执行 娱乐场馆` 默认用它，原流程改为说「固定脚本」

- 2026-12-20 娱乐场馆：PP 电子增加 Mac 参考图，旋转按钮只比对箭头；OP 彩票大厅忽略隐藏的同名文字；场馆网址打不开时直接写明网络或 DNS 问题；`/qa` 答完进度后继续等脚本并主动发结果

- 2026-12-20 娱乐场馆：前台失败时截图保留游戏画面并记下页面文字，报错写明卡在哪个元素；`/qa` 由 AI 看失败截图说明原因，投注仍只由脚本执行

- 2026-12-20 娱乐场馆：投完先报一行 `[前台完成]`，不用等后台；后台改为各场馆轮流、每分钟查一次，最多仍到末笔后 30 分钟，体育场景同样改为每分钟查

- 2026-12-19 娱乐场馆：某场有待核单时先收回余额并继续后面的场馆，问题最后列出；体育、电竞单没拿到前台回执，后台唯一匹配且赔率一致也自动结案；输入金额时逐位确认，漏掉一位会补点；PP 电子不再固定排到最后

- 2026-12-19 娱乐场馆：所有场馆都不再投一笔查一单，改为全部投完后统一查后台，有问题最后列出；PP 电子排到最后，查到派彩后再核对钱包

- 2026-12-19 娱乐场馆：体育、电竞待核单补查到唯一匹配且赔率一致时自动结案，不再需要 `--resolve`；后台注单页没加载好时刷新重查，最多两次；投注预览不通过时写明是金额、可赢还是余额不符

- 2026-12-19 娱乐场馆、体育场景：新轮次先一键回收所有场馆余额再投注；钱包差异不再锁住会员，改为当场回收复核，差 1 元以上记告警并继续，未决投注和未核齐的注单仍会拦；多笔转入按总额核对

- 2026-12-19 娱乐场馆：`--check` 遇到钱包未核清时自动核对转账记录（隔天也可以，最长 90 天），金额相符即解除，不再需要截图、编号和指定人员；不符时仍走人工登记

- 2026-12-19 娱乐场馆：场馆卡片和关闭、返回、交易记录图标改按页面元素定位，不再比对截图，修复 Mac 上关不掉转账弹窗、无法离场；删除 9 张不再使用的参考图，只有 PP 电子画布仍比对图片

- 2026-12-19 体育场景：场馆上下分只转整数，切换 OP、EB 时少不到 1 元按小数尾款放行；减少更多时最多等 30 秒，仍未恢复才停止，并写明前后金额

- 2026-12-19 存取款：注意事项弹窗加载慢时一直等到它出现或下单请求发出，不再漏点确认

- 2026-12-19 存取款：等下单接口返回后再关支付窗口和离开充值页，避免打断下单；输出充值后的页面提示

- 2026-12-19 注册场景：虚拟币改填格式正确的随机 TRC20 地址，适配 UAT 新增的地址校验

- 2026-12-19 `/qa`：写明受管浏览器的申请顺序和 `run` 的参数，失败时要报出具体步骤和报错

- 2026-12-19 账号：测试环境（含 UAT）不再强制令牌密钥，去掉 `save-account --no-totp`

- 2026-12-19 存取款：会员接口失败时报出接口和原因，不再误判成没有订单或没有取款入口；交易记录接口一直失败时停止后续提交

- 2026-12-18 存取款：修复取款准备阶段 `affordable is not defined`；交易记录为空时如实提示，不再报加载超时；会员登录失效时停止后续提交；提交和失败实时输出

- 2026-12-18 存取款：不再要求先预演；某一项阻塞或出错时继续跑其余项，结束时列出原因；没有银行卡提现记录时必定包含银行卡

- 2026-12-18 存取款：银行卡提现能认出「提现银行 (N/10)」标题，不再误报「未确认已切换至目标收款区域」

- 2026-12-18 `/qa 补绑 <环境> <用户名>`：给任意已保存的会员补绑资料，可补支付密码和微软安全令牌，已绑定的自动跳过；要补的资料可直接用文字描述

- 2026-12-18 新增 `test-env.py check-accounts`：`/qa` 执行前检查账号，缺少时列出要哪些数据和配置方法；支持单独存收款会员、把已保存的会员设为付款会员

- 2026-12-18 存取款：可用 `SCENARIO_PAYER`、`SCENARIO_PAYEE` 每次指定付款和收款会员，缺收款会员时在登录前停止；`/qa` 支持「付款 … 收款 …」和「备用会员」

- 2026-12-18 注册到完善个人资料：S9 支持 SIT 的邮件写法「您的验证码为 XXXX」

- 2026-12-18 注册到完善个人资料：产品确认新用户不再绑定手机号，删除 S10 绑定安全手机号，场景改为 9 段

- 2026-12-18 注册到完善个人资料：待优化数量改为按页面未绑定项数核对；点「添加」提示超限时等待重试并记录；查不到验证码时写明原因；登记待确认 #21

- 2026-12-18 注册到完善个人资料：提交 2FA 绑定前把新账号（含令牌密钥）存进本人的账号文件，并支持用 `SCENARIO_ACCOUNT`、`SCENARIO_ONLY` 续做指定段，`/qa 续做` 可用

- 2026-12-18 注册到完善个人资料：安全中心计数不符时记失败但继续后续段，运行输出新账号用户名和各段结果；登记待确认 #20（SIT 安全中心没有「安全手机号」）

- 2026-12-17 四个场景支持连接受管 Chrome：有 `CAIO_TEST_BROWSER_ENDPOINT` 时通过 CDP 接入并使用隔离窗口，结束后不关闭；没有时照旧启动本机 Chrome（[browser.ts](scenarios/_lib/browser.ts)）

- 2026-12-17 [/qa Skill](skills/qa/SKILL.md) 存账号：按 Slack 会话 ID 判断私聊，私聊里的回复串也可保存；非 UAT 环境可不填令牌密钥

- 2026-12-17 四个场景支持任一测试环境：投注场景新增 `--env`（默认 `uat`），非 `uat` 环境须在配置写 `sandbox = true`，流水按环境区分会员；[/qa](skills/qa/SKILL.md) 可指定环境，如 `/qa 执行 SIT …`。生产仍拒绝

- 2026-12-17 [/qa Skill](skills/qa/SKILL.md) 的执行机器人由 Paseo-Bot 改为 Paseo-Bot2

- 2026-12-17 为公开仓库清理内容：删除全部实测截图、回放、执行记录和落地方案，只保留两个投注场景的 `context.md`。脚本比对用的参考图涂去无关内容后移到 `scenarios/娱乐场馆游戏投注与资金对账/refs/`，`examples/*/evidence/` 改为不入库

- 2026-12-17 新增 [/qa Skill 草稿](skills/qa/SKILL.md)，作为测试团队的统一入口，只做分流、机器检查和执行前确认。未在 Paseo-Bot 上试跑，人工结案人员名单待确认

- 2026-12-17 投注场景支持[固定流水目录](scenarios/README.md#固定流水目录)，在 `test-env.toml` 配置 `ledger_dir`。尚未在 Mac 上实测

- 2026-12-17 支持[多人分账号同时跑](scenarios/README.md#多人同时跑)。四个场景登录前都按会员、后台账号和工作目录登记占用，替代原来仅投注场景使用的钱包锁。新增 `test-env.py save-account`，把账号写入个人账号文件。后台登录态按账号分文件，升级后首次运行需重新登录一次。[安全边界](rules/security-boundary.md) §6 增加 `/qa 存账号` 的例外

- 2026-12-17 14:19 08 轮再次复核中心钱包仍为 0.00，14:20 两场馆查单均为空，保留待核。补充本次截图回放，未提交新注单。

- 2026-12-17 补充第三场景 08 轮复核和9 帧回放。14:11 中心钱包仍显示 0.00，EB 体育转回 42,603.00 实收未核清。14:12 两场馆原轮次查单均为空，未启动新投注。

- 2026-12-17 第三场景增加四场馆提交前定位检查，修复早盘导航、赛事卡片与 F08 选桌，增加余额为零的保护和场馆筛选稳定性检查。见复测报告与本地回放。08 轮 EB 体育转回实收待核，已暂停线上排查。

- 2026-12-17 第三、第四场景联合实测报告及脱敏截图回放。PP 电子一笔完成核单和钱包复核。体育 Tab 默认 OP 入口提示升级，预检可单独观察 EB 加载后的余额，提交仍保留四张顺序。

- 2026-12-17 根据 OP7 UAT 实测，调整[场馆余额读取](scenarios/娱乐场馆游戏投注与资金对账/wallet.ts)时机，旧值持续时仅重开一次弹窗。后台等目标选项、结果行或明确空结果加载，PP 电子待核单唯一命中后提供单号尾六位。补充离线回归及旧单复核依据。

- 2026-12-17 [娱乐场馆](scenarios/娱乐场馆游戏投注与资金对账/scenario.md)与[体育单关串关](scenarios/体育单关串关与资金对账/scenario.md)补齐跨馆余额检查、S6 核单留存、只读互斥、空轮次处理、只读额度、离线预演及按轮次查单提示。同步[场景执行规范](task-specs/10-scenario-run.md)与[执行技能](skills/scenario-run/SKILL.md)。见七项修复自测。

- 2026-12-17 [scenario-run](skills/scenario-run/SKILL.md) 规定：场景有「怎样运行」一节时只用该节命令，预演不算通过。娱乐场馆场景开新一轮前检查体育单关串关的未核流水，补 `--limit` 和 S6 顺序说明。体育场景允许两张注单之间有旧派彩到账，余额减少仍停止；探测脚本改名为 `probe.ts`，不再被通用命令选中。

- 2026-12-17 双赢棋牌「游戏账号创建错误」按测试人员说明改记为 UAT 环境限制，生产可正常使用，不计为产品缺陷。已更新场景定义、缺陷记录和两份测试报告。

- 2026-12-16 第四场景新增UAT 四单测试报告及脱敏回放。补充成功回执处理、同轮次逐单核实后续跑、FB 和 OB 串关标题及后台投注时间记录。四张模拟注单均已核实，未验证赛后结算。

- 2026-12-16 第三个场景「娱乐场馆自动转账」更名为[娱乐场馆游戏投注与资金对账](scenarios/娱乐场馆游戏投注与资金对账/scenario.md)，保留原命令及本机历史流水。新增[体育单关串关与资金对账](scenarios/体育单关串关与资金对账/scenario.md)与独立重跑命令 `npm run scenario:sports`，分别覆盖 OP、EB 的单关和 2 串 1。见提交前验证记录。

- 2026-12-16 为「娱乐场馆游戏投注与资金对账」新增 [Playwright 回归脚本](scenarios/娱乐场馆游戏投注与资金对账/scenario.spec.ts) 和 `npm run scenario:venues` 入口。拆分预演、只读复核、独立查单及授权新轮次。补齐登录步骤、会员筛选复核、逐笔防重和钱包跨轮保护。保留原 HTML。见脚本验证。
- 2026-12-16 「娱乐场馆游戏投注与资金对账」只读复核：S1、S2、S6 在 UAT 执行，未投注；据此改正场景的后台菜单路径，补会员筛选和后台登录态说明
- 2026-12-16 整理「娱乐场馆游戏投注与资金对账」场景定义：历史结果原样移到历史实测样例；场馆范围、笔数、单笔上限和例外改为每轮授权；补 OP体育、OP电竞、PP电子 的投注步骤（按首轮截图和操作索引整理，未重新执行）；双赢棋牌标「暂不可执行」；第二轮截图统一为 `cp-` / `fail-` 命名，原始编号对照；两轮只保留文档引用到的 130 张截图，回放同步精简
- 2026-12-16 补充 OP7 UAT 第二轮复测报告、逐笔记录和回放。累计 6 个场馆完成核心验证，后台匹配 12 笔，双赢棋牌本次跳过。记录非滚球查单、跨日查询、彩票分笔扣款与派奖、尾数核对。三层人工审核待完成。
- 2026-12-15 补充 OP7 UAT 七场馆测试报告与逐笔执行记录。本轮 4 个场馆完成验证，已核对 8 笔受理订单。回放含 24 章、91 帧，场景记录一次性最低额授权、跨日查单及未确认受理时的停止条件。三层人工审核待完成。
- 2026-12-14 新增 [娱乐场馆游戏投注与资金对账场景草稿](scenarios/娱乐场馆游戏投注与资金对账/scenario.md)，记录 OP7 UAT 七个场馆的进场、余额、投注及后台查单步骤，附本轮录制回放。待业务、技术、运行三层人工审核。

### Changed

- 存取款脚本修复（2026-12-14，未用真实提交验证）：提现、互转输入支付密码后等 120 秒；等待审核时每约 15 秒重新打开记录页；订单号生成后立即打印，互转订单号在读余额前写入报告。`scenario.md` R2 的等待时间改为 150 秒，与脚本一致

- 存取款新增虚拟币、数字币提现和 `SCENARIO_WITHDRAW_ONLY` 定向运行。按 2026-12-14 UAT 实测核对前后台方式，修正已有订单核对时将未知方式归为银行卡的问题。增加取款离线自检。首页登录入口兼容延迟加载的过期提示和多层弹窗。

- 存取款、注册共用首页登录过期处理。根据 2026-12-14 UAT 预演，`scenarios/_lib/popups.ts` 增加 `openHomeAuth`，仅在进入表单前处理一次过期提示，兼容与「重要提醒」叠加的两种顺序。会话过期不触发通用弹窗重试。同步场景说明和离线自检。

- 测试人员开工准备说明补全：`docs/提示词手册.md`「第 0 步」新增「首次使用」表（Python 3.11+、Node.js 18+、Google Chrome、`npm install`、`test-env.toml`），`TOOLING.md` §2 检查清单同步；`scripts/check-tools.sh web` 新增 Python 版本、Node 版本、Chrome 检查，密钥问题提示改为运行 `mcp-refresh`；新增 macOS 补充说明（Homebrew 安装、让 `python` 指向 3.11+）；`test-env.py mcp-refresh` 读进程启动时间改用 macOS 与 Linux 都支持的 `ps -o etime`
- 改密码后不再手动重启 Playwright MCP：`scripts/test-env.py` 新增 `mcp-refresh`——secrets.env 过期或缺密钥时重新生成，再按进程启动时间停掉加载了旧密钥的 Playwright MCP（只停本仓库 `profile-h5` / `profile-pc` 的 node 进程，客户端下次调用自动重启）；`--dry-run` 只预览，密码为空时报错不处理；test-execution、scenario-run 前置依赖改为执行前由 AI 运行（在打开页面、请人登录前），`docs/tool-integration.md`、`docs/提示词手册.md`、`TOOLING.md` 同步
- 需求输入增加「字段与规则说明」和「交互原型」：context-preparation 新增步骤 4「操作交互原型」——AI 用 Playwright MCP（独立 isolatedContext=prototype）逐页点击、悬停、输入，把「触发 → 结果」写进 `context.md` 新增的「页面与交互流转」表，关键状态截图存 `examples/<需求名>/prototype/`；原型登录或访问密码由测试人员输入，AI 只读操作，示例数据不当作规则，未实现的交互记「原型未实现」；字段约束和校验文案原样取自字段与规则说明；原对照步骤扩展为 PRD、字段与规则、设计稿、原型四方对照，新增待澄清类型「原型冲突」，依据裁定建议口径增加「页面跳转与操作流程以原型为准」；case-generation（状态迁移、场景法）与 web-testcase-generator 引用交互流转表；defect-reporting 依据核对涵盖原型冲突；00 Task Spec、`docs/提示词手册.md`（第 1 步资料与要求、新增第 1.2 步分模块走查）、`docs/tool-integration.md`（新增「交互原型走查」小节）、`TOOLING.md`、`rules/security-boundary.md` §6 同步
- PRD 与设计稿对照，减少误判缺陷：`.mcp.json` / `.cursor/mcp.json` 登记 Figma 官方远程 MCP（`figma`，只用读取工具）；context-preparation 新增「对照 PRD 与设计稿」步骤（字段、文案、状态、交互、校验、权限可见性六类），不一致记「设计冲突」交产品裁定，`context.md` 新增「依据裁定」表；case-generation / web-testcase-generator 按裁定写预期，未裁定标 `[待裁定 #N]`；test-execution 对待裁定步骤记 BLOCKED 不进分诊；defect-reporting 新增提单前「依据核对」，PRD 与设计稿不一致的列入「需求 / 设计不一致」交产品，不当作缺陷；00 / 02 / 04 / 05 Task Spec、`docs/tool-integration.md`、`TOOLING.md`、`rules/security-boundary.md` §6 同步
- case-generation 增加用例设计方法：按测试点特征选用等价类与边界值、判定表、状态迁移、权限与数据隔离、场景法、异常与健壮性、安全、错误推测，用例数量由方法决定；用例表增加「依据」「设计方法」列，产出附覆盖矩阵；新增五维度自审评分（参考 Obsidian 库 `SKILL/testcase_review.md`），低于 80 分返工；02 Task Spec 同步
- 未通过用例留截图作回归基线：test-execution Skill 规定 FAIL / BLOCKED / 不稳定的 UI 用例在恢复操作前截失败现场图（可加整页、元素、前一步、每次重试截图），同目录写 `fail.md`；回归时同端、同账号、同步骤截 `retest-*.png` 对照，结论仍以断言为准；执行记录「待分诊」列出失败截图与基线路径；07 Task Spec 与 defect-reporting 同步
- `test-env.toml` 账号的 `site` 支持列表（PC 与 H5 共用的会员账号写 `["pc_url", "h5_url"]`），`test-env.py show` 逐个列出；test-execution Skill 说明共用账号按用例的端选择 playwright-pc / playwright-h5，可两端同时登录
- 多账号 / 多窗口：`test-env.toml` 账号可配置任意多个并新增可选 `site`、`desc` 字段（示例增加 `admin_url`、`admin_ops`、`user_b`）；`test-env.py show` 按账号分组输出；test-execution Skill 规定每个账号用独立 isolatedContext（名称为账号键）、操作前确认当前窗口账号、权限用例按账号对比、执行记录增加「账号」列；`.mcp.json` 固定 `@playwright/mcp@0.0.86`（0.0.68 不支持 isolatedContext）
- Web / H5 执行读取 `test-env.toml`：新增 `scripts/test-env.py`——`show` 给 AI 输出当前环境地址与用户名，密码只显示密钥名；`playwright-secrets` 生成 `.playwright-mcp/secrets.env`，`.mcp.json` 以 `--secrets` 加载。AI 在密码框填写密钥名，由 Playwright MCP 替换为真实值并在响应中显示为 `<secret>密钥名</secret>`，密码不进入模型上下文；`check-tools.sh` 检查 secrets 文件是否存在、是否比 `test-env.toml` 新
- Web / H5 执行由 apps 的 web-cli 改为 Playwright MCP：仓库根目录 `.mcp.json`（Claude Code）与 `.cursor/mcp.json`（Cursor）配置 `playwright-pc`（1440×900）和 `playwright-h5`（iPhone 15 模拟），均开启 `--caps=vision` 坐标操作，登录态与截图存 `.playwright-mcp/`（已加入 `.gitignore`）。只做 Web / H5 执行时不再需要 apps
- `skills/test-execution` + `task-specs/07-test-execution.md`：PC / H5 用例按页面快照 ref 操作，快照外元素（Canvas 等）按坐标操作并标视觉驱动；FAIL 补充控制台与网络请求证据
- `docs/tool-integration.md`：新增 Playwright MCP 小节；移除 web-cli 与 `WEB_AUTOMATION_AI_*`；覆盖矩阵中「H5 · 桌面浏览器移动端模拟」由缺口改为可闭环
- `rules/security-boundary.md` §6：`.playwright-mcp/`（含 `secrets.env`）禁止入库；AI 只能经 `test-env.py show` 读配置，禁止直接打开 `test-env.toml` / `secrets.env`
- `scripts/check-tools.sh`：web 组改为检查 Node.js / npx / `.mcp.json`；未设置 `AI_TEST_APPS_DIR` 不再计为 ✗
- `TOOLING.md`、`README.md`、`test-env.example.toml`、`examples/ai-regression-workflow`：同步替换 web-cli 引用

### Added

- 场景「注册到完善个人资料」回归脚本 `scenario.spec.ts`：按 scenario.md 的 S1～S10 + 段 B 生成，参数每次唯一（用户名、卡号、地址、邮箱、手机号）；2FA 密钥与验证码只在内存；段失败按依赖关系记 BLOCKED 后继续；toast 未捕获记「不稳定」；2026-12-11 实跑 S1～S10 全部通过（执行记录 `examples/场景-注册到完善个人资料/执行记录-2026-12-11.md`），调试中补了支付密码预检、密码框失焦（本机安全软件浮层）、选择器重试、2FA 动态码不重复使用
- `loginAdmin` 打开后台网址超时（30 秒）自动重试，最多 3 次
- 注册回归脚本适配慢环境（2026-12-12）：提交后等接口返回（最多 60 秒）；选择器已有选中值时不再点占位文字；后台标签页打开后只等内容（最多 45 秒）不重点菜单；失败信息带等待的元素和页面提示。实跑 S1～S4、S6～S10 通过；S5 因选择器重开后把自己的「完成」当成旧按钮而失败，已修并离线复现验证，未再实跑
- 注册回归脚本新增 `SCENARIO_PAUSE_2FA=1`：停在 2FA 密钥页，由人自行保存密钥后继续（需 `--headed`）
- 遮挡弹窗兜底 `scenarios/_lib/popups.ts`（三层）：已登记弹窗每步前自动关闭；未登记弹窗在页面入口和失败后只点否定按钮关闭并记日志；关不掉时失败信息说明挡路弹窗。不碰肯定按钮、含输入框的浮层、选择器和无遮罩全屏页。「注册到完善个人资料」段失败且关掉弹窗后重试一次，「存取款」不重试。已登记弹窗的关闭按钮找不到时本页停用该条，不再卡住每一步。离线自检 `popups-selftest.spec.ts`（7 项通过）；实跑：注册 S1～S10 全部通过，存取款预演中第 2 层捕获并关闭未登记的「资产与资金管理」引导（已登记）
- 测试账号约定：`test-env.toml` 每个账号都要存 `totp_secret`（注册模板 `new_user` 除外），示例和文档同步
- 存取款脚本适配接口卡顿（2026-12-12 UAT 实测接口等 56～59 秒才返回）：页面未加载等 75 秒、刷新后再等 75 秒，登录等 120 秒，取款后读余额失败不中断后台核对。只读预演通过；UAT 真实运行因服务异常中途停止，未完成
- 场景脚本支持 UAT 环境（2026-12-12）：「注册到完善个人资料」在 UAT 实跑 S1～S10 通过；UAT 注册用户名以 `uat` 开头；登记 UAT 的「平台公告」「资金与资金管理」弹窗；后台登录态按环境分开保存
- 存取款脚本修复（2026-12-12 首次完整实跑，4 笔都已提交但脚本误报失败）：提交后刷新到新订单出现再读；提现提交通知没捕获到只记「不稳定」；充值方式只记录，由后台核对前后台一致；互转页等余额加载完再点「提交」；存款页骨架屏刷新重试；失败信息带上正在等待的元素；预演的互转走到支付密码弹层；余额检查改为软断言，不再盖住各笔失败原因、不中断后续段；后台查询没筛选时重查，最多 3 次。已离线模拟新订单延迟和查询不生效，互转修复后只读预演通过。新增 `SCENARIO_TRANSFER_ONLY=1` 只跑互转；登录遇到「非常用网络或设备」验证时，自动用 `cash_user` 的支付密码和微软安全令牌完成，各只试一次；真实提交互转和后台核对已通过，完整场景首次整条跑通（seed 1797073548）
- 场景「存取款」并入会员互转（S5、S6，由 2026-12-12 录制整理）：互转前检查近 90 天有没有已完成的银行卡提现，没有时等测试人员在后台通过本次的银行卡提现（最多 10 分钟），否则记 BLOCKED；提交后核对互转订单号、金额、收款账号。只读预演通过，后台「取款信息」页按订单号核对互转（S6，`SCENARIO_ORDERS` 支持 `T:订单号`）2026-12-12 实跑通过；互转提交步骤未用脚本实跑
- 存取款只核对模式支持手动订单：后台金额改为与前台订单比对（原写死 100 / 200）；前台「处理中」才要求后台「待审核」，其他状态只记录。2026-12-12 核对通过（`examples/场景-存取款/执行记录-2026-12-12.md`）
- 存取款：取款前检查收款账户是否已绑定，未绑定时直接报「测试账号未绑定支付宝 / 银行卡」
- 场景「存取款」：`scenarios/存取款/scenario.md` 与 `scenario.spec.ts`（由 2026-12-10 录制整理）。存款从三个标签页读出全部渠道、按限额过滤后每次随机 2～3 个，取款随机方式（当前 2 种）；每笔从交易记录详情读订单号，后台「存款信息」「取款信息」按订单号只读核对（列表只显示订单号后 9 位）；`SCENARIO_SEED` 复现随机组合；`SCENARIO_DRY_RUN=1` 只读预演（不提交）已通过；`SCENARIO_ORDERS` 按订单号只读核对后台，6 笔订单前后台一致（执行记录 `examples/场景-存取款/执行记录-2026-12-10.md`）；完整一遍待跑
- `loginAdmin` 新增 `manualCaptcha`（或 `ADMIN_MANUAL_CAPTCHA=1`）：自动填账号密码，图片验证码由人输入，验证码错误页面刷新后自动重填；`python scripts/test-env.py save-admin-session` 手动登录并保存后台登录态
- 场景配置支持 `SCENARIO_JSON=<文件>` 输出 JSON 结果且保留 redact-reporter（命令行 `--reporter` 会跳过脱敏，失败快照留下明文密码）
- 登录页图片验证码 OCR：新增 `scripts/ocr-captcha.py`（ddddocr 本地识别，`--stdin` 从标准输入读图不落盘、`--json` 带置信度、退出码区分缺依赖 / 识别不可用）与 `scripts/requirements-ocr.txt`（固定 `ddddocr==1.6.1`）；新增 `scenarios/_lib/captcha.ts`（对页面上**当前显示**的 `<img>` 截图后识别，失败换一张重试，置信度低不提交，默认 3 次）与 `scenarios/_lib/admin-login.ts`（`loginAdmin()`：账号密码 + 动态验证码 + 图片验证码，成功后存 `.playwright-mcp/storage/admin.json`；`isAdminLoggedIn()` 以后台元素判定，避免 502 错误页被误判为已登录）；`scenarios/_lib/captcha-selftest.spec.ts` 自检默认跳过，`CAPTCHA_SELFTEST=1` 运行，覆盖识别、登录、失败重试三条路径。原「AI 不识别、不绕过图形验证码」改为「只在测试环境、只用于登录页」：`rules/security-boundary.md` §6、scenario-recording、scenario-run、09 Task Spec、`examples/主流程回归/落地方案.md`、`docs/tool-integration.md`、`TOOLING.md`、`scripts/check-tools.sh`、`scenarios/README.md` 同步；「注册到完善个人资料」段 B 改为自动登录，新增待确认 #18。2026-12-09 实测：20 张后台验证码样本识别全对（置信度 0.97～0.999），自动登录 3.8 秒通过
- 场景录制与回归：新增场景库 `scenarios/`（`README.md` 场景索引与录制命令、`_template.md`、`playwright.config.ts`、`_lib/testenv.ts`、`_lib/redact-reporter.ts`）；新 Skill `scenario-recording`（把 Playwright codegen 录制整理成场景定义：脱敏、参数化、按检查点切段，按需生成回归脚本）与 `scenario-run`（「走一下 xx 流程」按段执行、检查点判定、失败停依赖段并留基线，或运行脚本后由 AI 复核失败段）；Task Spec `09-scenario-recording`、`10-scenario-run`；`scripts/test-env.py` 新增 `run`（注入 `TESTENV_*` 环境变量后运行命令，不打印值）与 `totp`（按 `totp_secret` 输出 2FA 动态码；`--stdin` 接受注册时绑定页上的临时密钥或 `otpauth://` 链接，脚本对应 `totpFromSecret()`，密钥只在会话内使用、不落盘）；根目录 `package.json` 固定 `@playwright/test@1.65.2`；回归脚本 trace 默认关闭，结果文本中的密钥值运行后自动替换为 `<secret 变量名>`；`.gitignore` 忽略 `scenarios/*/recordings/`、`node_modules/`；提示词手册、README、ARCHITECTURE、TOOLING、`docs/tool-integration.md`、`rules/security-boundary.md` §6、`test-env.example.toml`、`check-tools.sh` 同步
- `docs/提示词手册.md`：新增第 0.5 步「规划」（Planner）和「预审」（Reviewer）提示词，流程总览后说明三个 Agent 角色的位置和各阶段预审层次
- `docs/提示词手册.md`：测试新需求时从上下文准备（00）到归档复盘每一步的提示词，README 与 `landing-flow.md` 增加入口
- `skills/qa-test-planner` + `task-specs/08-qa-test-planner.md`：按需生成测试计划、回归套件、Figma 对照、缺陷报告和手工用例；手工用例按《世界杯专题测试用例》的层级 Markdown 单独交付，便于导入 XMind。
- `test-env.toml` 测试环境与账号配置：`test-env.example.toml` 示例（`test-env.toml` 已加入 `.gitignore`）；web-cli / android-cli / api-cli 通过 `{{路径}}` 占位符读取地址与账号，敏感值在输出与 api-cli 落盘结果中显示为 `***`，`production = true` 的环境拒绝使用（apps 侧改动见 `docs/tool-integration.md` §3）
- `scripts/validate-assets.sh`：敏感扫描覆盖 `*.toml`；`test-env.toml` / `.env` 被纳入版本库时报错
- `scripts/check-tools.sh`：检查 `test-env.toml` 是否存在、是否被 git 跟踪
- 接入采集 / 执行工具（apps）：`docs/tool-integration.md` 定义三层分工、工具登记表、任务流转、PC / H5 覆盖矩阵与使用约束；apps 通过 `AI_TEST_APPS_DIR` 定位（外部引用，不随仓库分发）
- `skills/context-preparation` + `task-specs/00-context-preparation.md`：从 PRD / 接口文档 / 代码 / web-record · api-record · device-record 素材起草 context.md，每条带来源，现状与需求冲突进入待澄清
- `skills/test-execution` + `task-specs/07-test-execution.md`：用 api-cli / web-cli / android-cli 执行用例，PASS / FAIL / BLOCKED / SKIP 判定规则、视觉驱动重试与「不稳定」标注、「AI 断言」人工复核、证据目录
- `scripts/check-tools.sh`：本机检查 apps 位置、各工具命令（含 apps/.venv）、安卓设备、AI 配置变量是否已设置（不输出变量值）
- `rules/security-boundary.md` §6：录制流量、CA 证书、截图、api-cli 落盘结果、工具 `.env` 的处理要求

- Skill frontmatter：`skills/*/SKILL.md`（含 `_template`）顶部加 `name` / `description`，供 AI 工具按描述自动选用
- Claude Code 接入：`CLAUDE.md`（`@AGENTS.md`）+ 自动生成的 `.claude/skills/<name>/SKILL.md`
- Cursor 接入：自动生成的 `.cursor/rules/agents.mdc`（alwaysApply）+ `.cursor/rules/skill-<name>.mdc`
- `scripts/sync-ai-tools.sh`：从 `skills/` 生成上述入口；`--check` 只校验是否同步
- `scripts/validate-assets.sh`：CI 与本地共用的校验，覆盖结构、Skill frontmatter、Spec→Skill 引用、task.yaml 引用、AI 工具入口同步、Markdown 相对链接、敏感数据（手机号 / 身份证 / 密钥 / 带密码连接串）、用例编号唯一、脚本语法
- `.gitignore`
- `examples/ai-team-collab-workflow/`：场景二 AI 三步工作流（`01-生成统一工作流说明` / `02-按模板起草Skill贡献` / `03-起草CHANGELOG留痕`）；`team-collab/` 原样例保留
- `examples/ai-regression-workflow/tasks/`：扁平中文工单（`01-影响面与套件建议-task.yaml` … `05-新人贡献检查清单-task.yaml`），无子目录
- 说明：`examples/regression-test/` **保持原样例不动**（context + test-cases，供演示 f/g）

### Changed

- 多账号 / 多窗口：`test-env.toml` 账号可配置任意多个并新增可选 `site`、`desc` 字段（示例增加 `admin_url`、`admin_ops`、`user_b`）；`test-env.py show` 按账号分组输出；test-execution Skill 规定每个账号用独立 isolatedContext（名称为账号键）、操作前确认当前窗口账号、权限用例按账号对比、执行记录增加「账号」列；`.mcp.json` 固定 `@playwright/mcp@0.0.86`（0.0.68 不支持 isolatedContext）
- 测试账号注入方式由「环境变量」统一为 `test-env.toml` 占位符：`skills/test-execution`、`skills/context-preparation`、`task-specs/07-test-execution.md`、`rules/security-boundary.md` §6、`TOOLING.md`
- `03-interface-test` / `04-web-test`：后续任务指向 `07-test-execution`；`06-test-report` 与 `test-reporting`：执行结果来源改为 07 执行记录或 allure 结果
- `agents/coder.md`：补充工具使用规则与「禁止伪造或推断执行结果」；`agents/planner.md`：子任务标注工具与执行端，给出 00→07→05→06 典型链路
- `TOOLING.md`：登记采集 / 执行工具层、`AI_TEST_APPS_DIR` 与三组工具 AI 配置变量
- `examples/ai-regression-workflow/tasks/03-回归重跑执行-task.yaml`：改为 `07-test-execution` + `test-execution` Skill
- `04-web-test` / `web-testcase-generator`：加入 Figma MCP 的图层和设计属性读取流程，支持基于 Axure、截图或页面说明设计用例，记录视觉断言来源和待确认项；结构化脚本输入使用实际页面已验证的选择器。
- 场景一课堂演示路径改为 `ai-regression-workflow`（逐字稿 / 演示示例 / 项目说明已同步）

- `.github/workflows/validate-assets.yml`：改为调用 `scripts/validate-assets.sh`；Spec 缺「关联 Skill」由警告升级为报错
- `examples/classroom-ready/` 更名为 `examples/task-lifecycle-sample/`，并同步所有引用
- 去除课程痕迹：README / docs / TOOLING / examples 中的课程路径、课程章节、PPT 页码、课堂演示编号等，改为团队通用表述；`README.md` 的「课程章节对照」改为「方法论对照」
- `ARCHITECTURE.md` / `docs/getting-started.md`：补充 AI 工具入口与 Skill 同步流程

### Fixed

- 2026-12-17 [第三场景](scenarios/娱乐场馆游戏投注与资金对账/scenario.md)兼容 OP 电竞当前选中的最新赔率和 EB 体育明确的赔率选项，保留本金限制、逐笔扣款与成交欧赔核验。EB 体育按可识别控件选择单次点击或单次向右滑动，操作不明时停止。见赔率与提交控件自测。新版真实操作方式待 UAT 核实，未解除 08 轮阻塞。

- 2026-12-17 [第三场景](scenarios/娱乐场馆游戏投注与资金对账/scenario.md)离场后等 6 秒，查流水后再次核对主账户实收。按会员检查历史，完善待核提示，人工登记钱包必须附脱敏复核单编号。第三场景与[体育 Tab](scenarios/体育单关串关与资金对账/scenario.md)增加赔率设置与回执核对。[场景索引](scenarios/README.md)标明最新阻塞，见六项修复离线自测。保留 08 轮待核，未恢复线上测试。

- 2026-12-16 [娱乐场馆游戏投注与资金对账](scenarios/娱乐场馆游戏投注与资金对账/scenario.md)将 OP 体育、EB 体育和 OP 电竞已到账的历史派彩计入期初，分别核对转入前回收、当轮转入和离场转回，跨轮保留尾款。后台查单新增第 5 分钟复查。见离线自测。

- 2026-12-16 [娱乐场馆游戏投注与资金对账](scenarios/娱乐场馆游戏投注与资金对账/scenario.md)改用 PP 唯一后台注单派彩核算，分场馆记录尾款，旋转间隔至少 125 秒。真人按完整局号查单，真人与 PP 的时间偏差允许前后 60 秒。补充离线回归。

- 2026-12-16 修复[娱乐场馆游戏投注与资金对账](scenarios/娱乐场馆游戏投注与资金对账/scenario.md)的彩票表头与尾款核算、点击前误记待核及人工结案、PP 电子派彩核验、OP 体育跨日匹配和只读开关告警。见离线自测。

- Playwright 登录时密钥名未被替换、原样填入密码框：原因是 Playwright MCP 只在启动时读取 secrets 文件，密钥名不存在或值为空时不报错。`test-env.py` 新增 `check`，`show` 开头输出 `[WARN]`（secrets.env 缺失、比 `test-env.toml` 旧、缺少密钥名、密码为空，只列密钥名）；`check-tools.sh` 调用该检查；test-execution Skill 规定有警告时停止登录，填密码后按响应确认已替换再点登录，未替换标 `BLOCKED`
- 补齐 device-record 的 AI 变量 `DEVICE_VISION_AI_*`：`scripts/check-tools.sh` 采集组按可选项检查（未设置只提示），`docs/tool-integration.md` 登记表与 `TOOLING.md` 环境变量表补登记
- `docs/tool-integration.md` §3 新增「AI 模型配置要求」：OpenAI 兼容协议、`BASE_URL` 按厂商填 `/chat/completions` 之前的部分、各工具视觉 / 文本模型要求
- 1.1.0 / 1.0.0 条目所列 `setup.sh` / `run-task.sh` / `grr-check.sh` / `audit-archive.sh` 及「脚本语法校验」此前并不在仓库中；现以 `scripts/` 下两个脚本为准，脚本语法校验已真实落地

### Removed

- 清空 `examples/` 下的全部样例（task-lifecycle-sample、regression-test、ai-regression-workflow、ai-team-collab-workflow、team-collab），只保留目录约定 `examples/README.md`；README、ARCHITECTURE、getting-started、landing-flow、value-proposition、`agents/reviewer.md` 中的样例引用改为指向 AGENTS.md、提示词手册或 Reviewer 预审
- 清理真实项目测试数据：删除 `examples/op7-electronic-game/`、`examples/reservation-bet/`（含未入库的执行记录、截图与报告）及本机 `.playwright-mcp/`；保留通用教学样例。`docs/提示词手册.md` 去掉对 op7 目录的引用
- 精简 `examples/`：删除时间戳任务残留、`audit-log/`、`archived/` 副本；正式样例只保留 `classroom-ready` / `regression-test` / `team-collab`

---

## [1.1.0] - 2026-07-28

### Fixed / Added — 审核闭环补齐（可演示跑通）

#### Added

- 6 个最小可用 Skill：`requirement-analysis` / `case-generation` / `api-testcase-generator` / `web-testcase-generator` / `defect-reporting` / `test-reporting`
- `.github/workflows/validate-assets.yml`：目录、命名、Spec→Skill 引用、脚本语法校验
- `examples/regression-test/context.md` + `sample-output/test-cases.md`
- `examples/team-collab/context.md`
- `audit-archive.sh --archive`：归档至 `examples/archived/` 并生成复盘清单

#### Changed

- 多账号 / 多窗口：`test-env.toml` 账号可配置任意多个并新增可选 `site`、`desc` 字段（示例增加 `admin_url`、`admin_ops`、`user_b`）；`test-env.py show` 按账号分组输出；test-execution Skill 规定每个账号用独立 isolatedContext（名称为账号键）、操作前确认当前窗口账号、权限用例按账号对比、执行记录增加「账号」列；`.mcp.json` 固定 `@playwright/mcp@0.0.86`（0.0.68 不支持 isolatedContext）
- `setup.sh`：无独立 `.git` 时警告不退出（支持课程 monorepo 子目录演示）
- `run-task.sh`：明确半自动引导，并打印关联 Skill 路径
- `grr-check.sh`：修复 `set -u` 下 `check pass` 缺第三参报错
- Task Spec 01–06：去掉「关联 Skill（待创建）」
- `ARCHITECTURE.md`：设计决策统一为 **5** 项；补充 MD Spec vs 口述 YAML 说明
- README / landing-flow / value-proposition：对齐真实路径与演示命令

---

## [1.0.0] - 2026-07-28

### 基于课程第十节整理的首版

#### Added

- `README.md`：脚手架三位一体定位
- `ARCHITECTURE.md`：仓库结构与五项设计决策
- `AGENTS.md`：全局家规
- `skills/_template/SKILL.md` + `task-specs/_template.md`
- `task-specs/01~06`、`rules/` 五份、`agents/` 三类、`scripts/` 四个
- `examples/` 两场景 README、`docs/` 三份文档

---

## 修订说明

每次修订请：

1. 在 `[Unreleased]` 段落追加条目（Added / Changed / Removed / Fixed）
2. 发布版本时剪切到新版本段落（保留日期）
3. 重大变更在 README.md / ARCHITECTURE.md 同步说明

**版本号规则**（语义化版本）：

| 级别 | 触发条件 |
|------|----------|
| MAJOR | 目录结构调整 / AGENTS.md 强制工作流变更 |
| MINOR | 新增 Skill / Task Spec / Rule |
| PATCH | 现有资产文字修订、错别字修复 |
