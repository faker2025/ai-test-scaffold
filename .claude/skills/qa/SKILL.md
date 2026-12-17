---
name: qa
description: 测试团队的统一入口。用户输入 /qa、「/qa 帮助」「/qa 预演 / 复核 / 查单 / 执行 <场景>」，或用 /qa 评审需求、生成用例、写缺陷、出报告，或用「/qa 存账号」登记自己的 UAT 测试账号时使用：识别意图，转到对应 Skill，线上执行前检查账号和机器并要求发起人确认。没有 /qa 前缀且已匹配到具体 Skill 时不适用。
---
<!-- 自动生成：scripts/sync-ai-tools.sh，勿手改。源文件：skills/qa/SKILL.md -->

本 Skill 的完整 SOP 位于仓库内 `skills/qa/SKILL.md`。

1. 先完整读取 `skills/qa/SKILL.md`，严格按其「前置依赖 → 执行步骤 → 输出格式 → 验收标准」执行。
2. 同时遵守仓库根 `AGENTS.md`（强制工作流、GRR 自检、防幻觉、安全边界）。
3. 前置依赖缺失时，输出缺失清单并停止，禁止编造。
