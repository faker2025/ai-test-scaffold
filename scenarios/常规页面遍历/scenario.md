# 场景：常规页面遍历

> 状态：草稿（待人工确认） ｜ 确认人：— ｜ 确认日期：—
> 离线自测已通过。还没有用会员账号在测试环境完整跑过。

## 元信息

| 项 | 值 |
|----|----|
| 场景名 | 常规页面遍历 |
| 触发说法 | 「页面遍历」「遍历页面」「跑常规页面遍历」 |
| 端 | H5（手机模拟） |
| 账号 | 会员 `cash_user`，不用后台账号 |
| 环境限制 | 测试环境，或写明后[在生产运行](../README.md#在生产运行)，只用生产测试会员 |
| 录制来源 | 无。页面清单取自 SIT 会员端 H5 前端路由表，2026-12-31 |
| 需求依据 | Java 转 Go 回归范围中的「常规页面遍历」。每页的预期是通用标准，待确认 |
| 回归脚本 | [scenario.spec.ts](./scenario.spec.ts)，清单和判断在 [pages.ts](./pages.ts) |

## 怎样运行

**运行前先关闭会员的「自动转账」。** 按前端代码判断，开着时打开体育、注单、社群等页面，会自动把主账户的钱转进场馆，打开其他页又全部转回。脚本没有拦截这些请求，也没有实测过。

```bash
AI_TEST_ENV=test python scripts/test-env.py run npx playwright test --config scenarios/playwright.config.ts "scenarios/常规页面遍历" --project=h5
```

- 生产把 `AI_TEST_ENV=test` 换成 `AI_TEST_ENV=prod AI_TEST_PRODUCTION=prod`，`prod` 换成实际环境键。生产不支持 Java 转 Go 对比
- 最多跑 60 分钟，到时间会停下并出报告，没打开的页面记未执行
- Java 转 Go 对比时加 `AI_TEST_BACKEND=java` 或 `go` 各跑一遍，再生成差异报告，见[场景库说明](../README.md#java-转-go-对比)

## 做什么、不做什么

- 登录后按清单逐个打开网址，每页截一张图。一页没通过不影响后面的页面
- 优惠只点开列表第一个，看详情页，不点「立即申请」
- 除此之外不点业务按钮，不填表单，不提交，不进后台。只会关掉挡住页面的弹窗

## 检查点

| 编号 | 检查 | 结果 |
|------|------|------|
| LOGIN | 「我的」页显示该会员用户名 | 不符时停止，所有页面记未执行 |
| P01 至 P49 | 接口或页面返回 404，或跳到「页面不存在」 | 测试环境记 BLOCKED，表示没有接入或没有开放。生产记 FAIL |
| P01 至 P49 | 打不开、页面返回其他 400 以上、白屏、弹出报错提示、要求重新登录 | FAIL |
| P01 至 P49 | 自动跳到别的页面，60 秒没有打开，或 45 秒后还有接口没返回 | 未确认，需人工看截图 |
| P49 | 优惠列表没有优惠，或点了没有进入详情页 | 未确认 |
| P00 | 半数以上页面（至少 5 页）都出现的问题，来自页头、页脚等公共部分 | 有接口 404 时按上面的 404 规则，只有报错提示时 FAIL。只报一次，不再算到每一页 |

- 没通过的页面会重新打开一次。第二次正常记 PASS，并写明第一次的问题
- 404 以外的接口失败和页面脚本报错不单独判失败，只写在该页结果后面，供两端对比
- 报错提示按「网络异常」「加载失败」等文字识别弹出的提示。直接写在页面正文里的报错识别不到，要看截图
- 登录中途失效时停止，后面的页面记未执行

## 页面清单

| 编号 | 页面 | 地址（前面加 `/zh`） |
|------|------|------|
| P01 | 首页 | `/` |
| P02 | 发现-热门 | `/promotion/hotEventApp` |
| P03 | 发现-赞助 | `/promotion/sponsor` |
| P04 | 发现-优惠 | `/promotion/discount` |
| P05 | 发现-社群 | `/promotion/momentsPublic` |
| P06 | 发现-官方社群 | `/promotion/momentsOfficial` |
| P07 | 发现-挑战 | `/promotion/challenger` |
| P08 | 发现-转会 | `/promotion/transferImpact` |
| P09 | 娱乐首页 | `/entertainment/home` |
| P10 | 游戏厂商 | `/vendors` |
| P11 | 体育 | `/sports` |
| P12 | 体育注单 | `/bet_history_h5` |
| P13 | 投注记录 | `/all_betting_record` |
| P14 | 素材库 | `/material_library` |
| P15 | VIP 中心 | `/vip_center` |
| P16 | VIP 详情 | `/vip_center/detail` |
| P17 | 我的 | `/mine/mine_h5` |
| P18 | 个人资料 | `/mine/profile` |
| P19 | 安全中心 | `/mine/security` |
| P20 | 福利中心 | `/mine/welfare_center` |
| P21 | 充值 | `/mine/deposit` |
| P22 | 提现 | `/mine/withdrawal` |
| P23 | 转账 | `/mine/transfer` |
| P24 | 会员互转 | `/mine/memberTransfer` |
| P25 | 场馆余额 | `/mine/gameBalance` |
| P26 | 交易记录-充值 | `/mine/transaction_record?type=deposit` |
| P27 | 交易记录-提现 | `/mine/transaction_record?type=withdraw` |
| P28 | 交易记录-会员互转 | `/mine/transaction_record?type=memberTransferWithdraw` |
| P29 | 实时返水 | `/mine/realtime_rebate` |
| P30 | 返水记录 | `/mine/realtime_rebate_record` |
| P31 | 联盟推广 | `/mine/partnership` |
| P32 | 呼朋唤友 | `/mine/invite_friends` |
| P33 | 呼朋唤友-邀请 | `/mine/invite_friends/invite` |
| P34 | 呼朋唤友-奖金报表 | `/mine/invite_friends/bonus_report` |
| P35 | 呼朋唤友-邀请报表 | `/mine/invite_friends/invitation_report` |
| P36 | 呼朋唤友-返利报表 | `/mine/invite_friends/rebate_report` |
| P37 | 呼朋唤友-历史报表 | `/mine/invite_friends/history_report` |
| P38 | 系统设置 | `/mine/system_settings` |
| P39 | 帮助中心 | `/help_center` |
| P40 | 帮助中心搜索 | `/help_center/search` |
| P41 | 虚拟币教程 | `/VituralCoins` |
| P42 | 条款与条件 | `/terms&conditions` |
| P43 | 负责任博彩 | `/responsible-gaming` |
| P44 | 隐私政策 | `/privacy-policy` |
| P45 | 反洗钱政策 | `/aml-policy` |
| P46 | 投诉政策 | `/complaints-policy` |
| P47 | 在线投诉 | `/complaints` |
| P48 | 加密货币风险 | `/crypto` |
| P49 | 优惠详情（列表第一个） | `/discountDetail/<编号>`，编号取自当时的列表 |

## 没有覆盖的页面

| 页面 | 原因 |
|------|------|
| 其余优惠，以及游戏、厂商、赛事、赞助、挑战、帮助等详情页，注单详情 | 网址要带具体编号，两端数据可能不同 |
| 充值支付页 `/mine/deposit/pay` | 要先有充值订单，由「存取款」场景覆盖 |
| 登录、注册页 | 由「注册到完善个人资料」场景覆盖 |
| 网址以 `_pc` 结尾的页面 | 只给电脑端用 |
| 退出登录 | 打开后会话失效 |
| 换绑手机、在线客服、开奖结果、电子游戏列表等其余路由 | 没有收录，需要时在 `pages.ts` 里加一行 |

## 待确认

| # | 问题 | 涉及 | 负责人 | 状态 |
|---|------|------|--------|------|
| 1 | 页面清单是否要增减。清单取自 SIT，UAT、生产的页面可能不同 | P01 至 P49 | 测试负责人 | 待确认 |
| 2 | 社群、挑战、转会由后台开关决定是否显示，关闭时直接打开网址应该看到什么 | P05 至 P08 | 产品 | 待确认 |
