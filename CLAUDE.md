# CLAUDE.md

Claude Code 入口。全局家规以 AGENTS.md 为唯一事实源，本文件只做引用，不另写规则。

@AGENTS.md

## Claude Code 专属说明

- Skill 已注册到 `.claude/skills/`（由 `scripts/sync-ai-tools.sh` 从 `skills/` 生成），可按描述自动触发，也可 `/<skill-name>` 手动调用。
- 新增 / 修改 `skills/*/SKILL.md` 后运行 `bash scripts/sync-ai-tools.sh` 并一同提交。
- 提交前本地自检：`bash scripts/validate-assets.sh`。
