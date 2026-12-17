---
name: scenario-recording
description: 把测试人员用 Playwright codegen 录下的业务链路（如注册到完善资料、充值取款）整理成场景定义 scenarios/<场景名>/scenario.md：脱敏、参数化、按检查点切段，并按需生成 Playwright 回归脚本（对应 task-specs/09-scenario-recording）。用于「整理录制」「把录制生成场景 / Skill / 脚本」。不用于执行场景（改用 scenario-run），没有录制文件时不适用。
---
<!-- 自动生成：scripts/sync-ai-tools.sh，勿手改。源文件：skills/scenario-recording/SKILL.md -->

本 Skill 的完整 SOP 位于仓库内 `skills/scenario-recording/SKILL.md`。

1. 先完整读取 `skills/scenario-recording/SKILL.md`，严格按其「前置依赖 → 执行步骤 → 输出格式 → 验收标准」执行。
2. 同时遵守仓库根 `AGENTS.md`（强制工作流、GRR 自检、防幻觉、安全边界）。
3. 前置依赖缺失时，输出缺失清单并停止，禁止编造。
