---
name: case-generation
description: 把测试点清单展开为可执行、可断言的测试用例表，覆盖正常/异常/边界/安全（对应 task-specs/02-test-case-generation）。用于生成测试用例、用例设计。无测试点时先用 requirement-analysis。
---
<!-- 自动生成：scripts/sync-ai-tools.sh，勿手改。源文件：skills/case-generation/SKILL.md -->

本 Skill 的完整 SOP 位于仓库内 `skills/case-generation/SKILL.md`。

1. 先完整读取 `skills/case-generation/SKILL.md`，严格按其「前置依赖 → 执行步骤 → 输出格式 → 验收标准」执行。
2. 同时遵守仓库根 `AGENTS.md`（强制工作流、GRR 自检、防幻觉、安全边界）。
3. 前置依赖缺失时，输出缺失清单并停止，禁止编造。
