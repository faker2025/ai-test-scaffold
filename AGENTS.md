# AGENTS.md — 全局家规

> 本文件约束**所有 AI 工具**（Cursor / Claude Code / Trae / Windsurf 等）在**本仓库**内的行为。
> 修改本文件须在 [CHANGELOG.md](CHANGELOG.md) 留痕。

---

## 1. 强制工作流

任何 AI 任务必须按以下顺序执行：

```
任务来了
  ↓
① 选 Task Spec    → task-specs/<场景>.md
  ↓
② 加载 Skill       → skills/<kebab-name>/SKILL.md
  ↓
③ 按 SOP 执行      → 调用 Skill 内步骤
  ↓
④ GRR 自检         → 本文件 §4（AI 会话内自检）
  ↓
⑤ 三层人工审核     → 本文件 §5（业务 + 技术 + 运行）
  ↓
⑥ 归档            → 团队约定目录（可自建 examples/archived/）+ CHANGELOG.md
```

**禁止跳过任何环节。**

---

## 2. Task Spec 使用规则

- 80% 以上的任务**必须**从 `task-specs/` 选模板并填写七要素
- 简单问答可跳过，但**同一会话第 2 个及以上任务**必须走 Task Spec
- 填写模板前先读 `_template.md` 了解字段定义

---

## 3. Skill 使用规则

- 对应场景**必须**先加载 `skills/<name>/SKILL.md` 内的 SOP
- **禁止**凭直觉直接输出
- 没有匹配 Skill 的任务 → 报告"无匹配 Skill"，**禁止输出**

---

## 4. GRR 自检规则

每次产出前必须在 AI 会话内自检六类问题：

| # | 类别 | 检查项 |
|---|------|--------|
| ① | Goal（目标） | 产出是否对齐 Task Spec 的 Acceptance Criteria |
| ② | Reality（真实） | 字段、数据是否来自仓库内真实文件 |
| ③ | Rule（规则） | 是否符合 `rules/*.md` 的命名 / 格式 / 边界规范 |
| ④ | Risk（风险） | 是否标注未覆盖场景、已知风险、依赖缺失 |
| ⑤ | Repetition（重复） | 是否与已有用例 / 报告重复（编号唯一性） |
| ⑥ | Reasoning（推理） | 推理过程是否可追溯（每条结论有依据） |

自检未通过 → **禁止交付**给人工审核。

---

## 5. 三层审核规则

| 层 | 角色 | 检查项 |
|----|------|--------|
| 第一层 | 业务 | 用例 / 报告是否对齐 PRD 需求 |
| 第二层 | 技术 | 命名 / 格式 / 安全编码规范 |
| 第三层 | 运行 | 真实环境 / 测试数据下可执行 |

未通过 → 退回 AI 重做，**禁止绕过**。

---

## 6. 防幻觉

- 无输入不产出：缺 PRD / 接口文档时**禁止编造**，列出缺失清单
- 不虚构业务字段：API / DB / 配置项须来自 `examples/<name>/context.md`
- 不虚构测试数据：用 `13800001111` 化名而非 `13800000000`
- 引用文件须真实存在：引用仓库外文件标注「外部引用」+ 来源

---

## 7. 安全边界

- **禁止**在产出中出现真实手机号 / 身份证 / 银行卡 / Token / 密钥
- **禁止**对生产环境执行写操作（DELETE / UPDATE / INSERT）。唯一例外：「娱乐场馆 AI 随机试玩」可以在生产用生产测试会员和测试资金小额投注，发起人在指令里写明「生产」即为授权，不用逐轮确认，后台只读
- **禁止**硬编码数据库连接字符串 / API Key（必须用环境变量）
- 删除操作须人工二次确认

---

## 8. 规则文件索引

| 文件 | 用途 |
|------|------|
| `rules/testing-standards.md` | 用例 / 报告 / 缺陷格式 |
| `rules/output-format.md` | Markdown 排版细节 |
| `rules/anti-hallucination.md` | 防幻觉细则 |
| `rules/security-boundary.md` | 数据脱敏 / 写操作 / 密钥 |
| `rules/git-commit.md` | 分支 / Commit / PR 规范 |

---

*修改本文件后请同步 [CHANGELOG.md](CHANGELOG.md)。*