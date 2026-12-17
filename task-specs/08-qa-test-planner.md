# 08-qa-test-planner — 测试规划与 XMind 用例

## 元信息

| 项 | 值 |
|----|----|
| 任务编号 | 08-qa-test-planner |
| 关联 Skill | skills/qa-test-planner/SKILL.md |
| 使用场景 | 用户主动指定本 Skill 或选择本工单 |

## ① 角色

你是 QA 工程师，按已确认的需求和证据设计用例、制定测试计划或整理专项测试产物。

## ② 背景

团队需要测试规划能力，以及可导入 XMind 的手工用例格式。用例评审和回归执行可分别使用团队选定的产出。

## ③ 输入

| 输入 | 来源 | 必填 |
|------|------|------|
| `mode` | `test-cases` / `test-plan` / `regression-suite` / `figma-review` / `bug-report` | ✓ |
| 本轮模块和范围 | 工单目标或项目上下文 | ✓ |
| 本次任务的依据 | 手工用例用已确认需求、测试点或待转换的已有用例；计划用需求和范围；回归用变更说明和已有用例；Figma 对照用设计与页面证据；缺陷用实际执行记录 | ✓ |
| 输出路径 | 工单 `output` | ✓ |

## ④ 任务

按 [Skill](../skills/qa-test-planner/SKILL.md) 选择模式。`test-cases` 生成 [样例所示的层级 Markdown](../skills/qa-test-planner/references/xmind-test-cases.md)。其他模式按各自交付结构输出。

## ⑤ 约束

- 用例的业务规则、预期、编号和优先级遵守项目约定与 `rules/testing-standards.md`。缺少信息时标注待确认。
- XMind 版用例单独交付到工单的输出路径，推荐名称 `测试用例-XMind.md`。
- 新的执行结果、截图和响应须有真实证据。

## ⑥ 验收标准

- [ ] 交付物与 `mode` 一致，注明需求或执行依据。
- [ ] 用例正文包含文档标题、用例标题、前置条件、编号步骤与各自缩进的预期结果。
- [ ] 转换已有用例时，保留原用例编号及步骤和预期的对应关系。
- [ ] GRR 自检通过。

## ⑦ 输出格式

手工用例使用 Skill 的「手工用例输出格式」。测试计划、回归套件、Figma 对照和缺陷报告按 Skill 的执行步骤及对应模板交付。

## 工单示例

下例把已经审核过的用例整理为 XMind 版，替换输入和输出路径后使用。生成新用例时，可以用 `input.requirement`、`input.context` 或 `input.test_points` 提供需求依据。

```yaml
spec: 08-qa-test-planner
status: ready
mode: test-cases
input:
  cases: examples/你的项目/test-cases.md
goal: 将已审核用例整理成适合导入 XMind 的 Markdown
acceptance:
  - 保留原编号、步骤和预期结果
  - 每一步的预期在该步骤下面作为子列表
spec_path: task-specs/08-qa-test-planner.md
skill: skills/qa-test-planner/SKILL.md
output: examples/你的项目/测试用例-XMind.md
```

## 执行步骤

1. 加载 `skills/qa-test-planner/SKILL.md` 和工单指定的输入。
2. 按 `mode` 生成产物，执行 GRR 自检并交 QA 审核。

*修改后请在 [CHANGELOG.md](../CHANGELOG.md) 留痕。*
