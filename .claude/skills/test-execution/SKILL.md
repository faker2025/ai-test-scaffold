---
name: test-execution
description: 用 Playwright MCP（PC Web / H5 移动端模拟）、api-cli、android-cli 在测试环境真实执行已评审的用例，按工具输出记录 PASS/FAIL/BLOCKED/SKIP 与证据，产出执行记录供 05 分诊、06 报告使用（对应 task-specs/07-test-execution）。用于执行用例、跑回归、跑冒烟、接口/Web/H5 自动执行。不用于设计用例，不得伪造结果。
---
<!-- 自动生成：scripts/sync-ai-tools.sh，勿手改。源文件：skills/test-execution/SKILL.md -->

本 Skill 的完整 SOP 位于仓库内 `skills/test-execution/SKILL.md`。

1. 先完整读取 `skills/test-execution/SKILL.md`，严格按其「前置依赖 → 执行步骤 → 输出格式 → 验收标准」执行。
2. 同时遵守仓库根 `AGENTS.md`（强制工作流、GRR 自检、防幻觉、安全边界）。
3. 前置依赖缺失时，输出缺失清单并停止，禁止编造。
