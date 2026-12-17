---
name: scenario-run
description: 按场景库 scenarios/ 中的场景定义执行整条业务链路，如「走一下注册到完善个人资料流程」「跑一下充值取款流程」：按段执行、逐个检查点判定、段间传递状态、失败留基线截图；可用 Playwright MCP 由 AI 执行，或运行场景回归脚本（对应 task-specs/10-scenario-run）。不用于整理录制（改用 scenario-recording），场景库里没有该场景时不适用。
---
<!-- 自动生成：scripts/sync-ai-tools.sh，勿手改。源文件：skills/scenario-run/SKILL.md -->

本 Skill 的完整 SOP 位于仓库内 `skills/scenario-run/SKILL.md`。

1. 先完整读取 `skills/scenario-run/SKILL.md`，严格按其「前置依赖 → 执行步骤 → 输出格式 → 验收标准」执行。
2. 同时遵守仓库根 `AGENTS.md`（强制工作流、GRR 自检、防幻觉、安全边界）。
3. 前置依赖缺失时，输出缺失清单并停止，禁止编造。
