# 30 分钟上手指南

---

## 1. 快速开始（5 分钟）

1. 克隆仓库：`git clone <your-team-repo-url> ai-test-scaffold`
2. 确认根目录有 `AGENTS.md`、`skills/`、`task-specs/`、`rules/`、`agents/`
3. 用 Cursor / Claude Code / Trae 打开本仓库，确认 AI 能读到 `AGENTS.md`

---

## 2. 跑第一个任务（10 分钟）

1. 读 `task-specs/_template.md`，了解工单七要素
2. 打开 [提示词手册.md](提示词手册.md)，在 `examples/<需求名>/` 下按第 1 步产出 `context.md`
3. 按 `AGENTS.md` §4 对照 GRR 六项，检查产出是否达标

---

## 3. 三层审核（10 分钟）

对照 `AGENTS.md` §5 对产出逐层勾选；可先按提示词手册的「预审（Reviewer）」让 AI 出预审报告，再人工确认。

---

## 4. 进阶：自定义 Skill（5 分钟）

```bash
cp -r skills/_template skills/my-skill
```

1. 填写 `skills/my-skill/SKILL.md` 顶部 frontmatter：`name` 与目录名一致；`description` 写清「做什么 + 何时触发 + 何时不适用」（AI 靠它决定是否加载）。
2. 填写正文五段：触发场景 / 前置依赖 / 输入 / 执行步骤 / 输出格式。
3. 同步到 Claude Code / Cursor 并自检：

```bash
bash scripts/sync-ai-tools.sh
bash scripts/validate-assets.sh
```

4. 在 [CHANGELOG.md](../CHANGELOG.md) 加一条记录。

---

## 5. 文档导航

| 文档 | 路径 |
|------|------|
| 三位一体定位 | [README.md](../README.md) |
| 仓库结构 | [ARCHITECTURE.md](../ARCHITECTURE.md) |
| 全局家规 | [AGENTS.md](../AGENTS.md) |
| 五步落地 | [landing-flow.md](landing-flow.md) |
| 四大价值 | [value-proposition.md](value-proposition.md) |
| 变更记录 | [CHANGELOG.md](../CHANGELOG.md) |
