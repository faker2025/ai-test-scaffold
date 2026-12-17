# 07-test-execution — 用例执行

> 用执行工具在测试环境真实执行已评审用例，产出执行记录与证据。

---

## 元信息

| 项 | 值 |
|----|----|
| 任务编号 | 07-test-execution |
| 关联 Skill | skills/test-execution/SKILL.md |
| 前置任务 | 02 / 03 / 04（用例已评审）；00（context 已确认） |
| 后续任务 | 05（FAIL 分诊）· 06（测试报告） |
| 执行工具 | Playwright MCP（`playwright-pc` / `playwright-h5`）· api-cli · android-cli（见 `docs/tool-integration.md`） |

---

## ① 角色

你是一名测试执行工程师，严格按用例步骤操作，只依据工具输出下结论。

---

## ② 背景

用例已评审，需要在测试环境实际执行，得到可追溯的结果，作为缺陷分诊与准出判断的依据。

---

## ③ 输入

| 输入 | 来源 | 必填 |
|------|------|------|
| 用例表 | 02 / 03 / 04 产出 | ✓ |
| context.md | 00 产出（环境、账号化名） | ✓ |
| 执行范围 | 用例编号 / 套件名 | ✓ |
| 执行端 | PC / H5-模拟 / H5-Android / API | ✓ |
| 回归影响面建议 | 回归场景 01 产出 | △ |

---

## ④ 任务

按范围逐条执行用例，记录每条的结论（PASS / FAIL / BLOCKED / SKIP）、断言方式与证据，输出执行记录。

---

## ⑤ 约束

- 只在测试环境执行；无法确认环境时停止
- 结论只来自工具输出与退出码，禁止推断
- Web / H5 优先按页面快照 ref 操作；视觉驱动（坐标点击、android-cli）操作失败重试 1 次，结果不一致标「不稳定」
- AI 判断的断言标「AI 断言」，须人工复核
- 环境配置只通过 `python scripts/test-env.py show` 读取；Web / H5 密码框填写密钥名，由 Playwright MCP 替换，AI 不接触密码明文；`show` 出现 `[WARN]` 或响应显示密钥名未替换时停止登录，等用户重新生成 secrets 并重启 MCP；api-cli / android-cli 的地址与账号只用 `test-env.toml` 占位符；证据中不得出现 Token / 密码 / 真实个人信息
- 多账号用例：每个账号一个 isolatedContext（名称为 test-env.toml 中的账号键），操作前确认当前窗口所属账号；执行记录写明每条用例用的账号
- 工具未覆盖的端（iOS 真机、非 Chromium 浏览器等）标 `SKIP` 并说明
- 未通过（FAIL / BLOCKED / 不稳定）的 UI 用例，在恢复操作前截失败现场图，并写 `fail.md` 作为回归基线；回归时同条件截图对照，结论仍以断言为准

---

## ⑥ 验收标准

- [ ] 范围内每条用例都有结论与证据
- [ ] 汇总与明细一致
- [ ] FAIL / 不稳定列入待分诊；工具未覆盖项列入未覆盖
- [ ] 未通过的 UI 用例都有失败截图与 `fail.md`
- [ ] 第三层运行审核可直接复用本记录
- [ ] GRR 自检通过

---

## ⑦ 输出格式

见 `skills/test-execution/SKILL.md`「输出格式」。产出：`<任务目录>/执行记录.md` + `<任务目录>/evidence/`。

---

## 执行步骤

1. 确认会话能调用 Playwright MCP；用到 api-cli / android-cli 时 `bash scripts/check-tools.sh` 确认就绪
2. 加载 `skills/test-execution/SKILL.md` 及所用工具的 SOP（外部引用）
3. 按 Skill 步骤 1~4 执行
4. GRR 自检 → FAIL 交 05 分诊 → 汇总交 06 → 三层审核

---

*修改后请在 [CHANGELOG.md](../CHANGELOG.md) 留痕。*
