# ARCHITECTURE.md — 仓库结构与设计决策

> 本文件说明脚手架仓库**为什么这样组织**，以及每个目录承担的职责。

---

## 仓库结构（Monorepo 单仓）

```
ai-test-scaffold/
├── README.md                 ← 三位一体定位 + 目录说明 + 30 秒上手
├── ARCHITECTURE.md           ← 本文件：为什么这样组织
├── AGENTS.md                 ← 全局家规（AI 必读）
├── TOOLING.md                ← L1 工具栈 / 安装 / 密钥约定
├── CHANGELOG.md              ← 资产变更记录（Git 版本追溯）
│
├── skills/                   ← ★ Skill 技能包（kebab-case 命名）
│   ├── _template/SKILL.md
│   ├── requirement-analysis/
│   ├── case-generation/
│   ├── api-testcase-generator/
│   ├── web-testcase-generator/
│   ├── defect-reporting/
│   ├── test-reporting/
│   ├── context-preparation/
│   ├── test-execution/
│   ├── scenario-recording/
│   ├── qa/
│   └── scenario-run/
│
├── task-specs/               ← ★ Task Spec 任务工单（Markdown 七要素）
│   ├── _template.md
│   ├── 00-context-preparation.md … 10-scenario-run.md
│
├── rules/                    ← ★ Rules 主题规则（按需加载）
│   ├── testing-standards.md / output-format.md / …
│
├── agents/                   ← ★ 多 Agent：planner / coder / reviewer
├── examples/                 ← ★ 任务目录（每个需求一个 examples/<需求名>/）
├── scenarios/                ← ★ 场景库（录制 → 场景定义 → AI 执行 / 回归脚本）
├── docs/                     ← ★ getting-started / landing-flow / value-proposition / tool-integration
│
└── .github/workflows/
    └── validate-assets.yml   ← CI：校验 Skill / Spec 命名与引用
```

---

## 设计决策

### 1. 为什么是 Monorepo 单仓

| 候选方案 | 缺点 | 选用方案 |
|----------|------|----------|
| 多仓（Skill 仓 / Spec 仓 / 规则仓分离） | 跨仓依赖管理复杂，版本对齐成本高，AI 加载开销大 | ❌ |
| **单仓 Monorepo** | 仓库稍大，但目录隔离清晰，所有资产一次拉取 | ✅ |
| 集中式（所有内容塞 README） | 维护性差，扩展性为零 | ❌ |

**结论**：单仓 + 清晰目录隔离是当前规模下的最优解。

### 2. 为什么 Skill / Spec / Rules 分离

三类资产的**生命周期**和**变更频率**不同：

| 资产 | 生命周期 | 变更频率 | 谁来维护 |
|------|----------|----------|----------|
| Skill | 长期 | 低（成熟后稳定） | 全员贡献，代码 review |
| Task Spec | 中期 | 中（按场景迭代） | 测试负责人 |
| Rules | 永久 | 极低 | 项目负责人 |

分离后，**变更影响面可控**——改一个 Skill 不会影响全局规则。

### 3. 为什么 Skill 用单文件 SOP（而不是多文件模板）

- AI 加载单文件比加载多文件快 5~10 倍
- 单文件内的「触发场景 / 执行步骤 / 输入输出 / 验收标准」结构紧凑，AI 解析更准确
- 跨项目复用时，复制一个文件即可

### 4. 为什么 Task Spec 用 Markdown（而不是 YAML）

| 候选 | 缺点 |
|------|------|
| YAML | 嵌套深时不直观，AI 经常解析错缩进 |
| JSON | 无注释，多行字符串处理差 |
| **Markdown** | 可读性最佳，AI 可直接产出，表格 / 代码块原生支持 |

> **说明**：运行时可用 `task.yaml` 描述输入 / 目标 / Skill；工单正文（七要素）仍以 `task-specs/*.md` 为准。

### 5. 为什么执行靠「复制模板 + AI」

- 任务执行：从 `docs/提示词手册.md` 复制对应步骤的提示词，在脚手架根目录交给 AI
- 审核归档：按 `AGENTS.md` §5 三层审核逐层勾选，可先让 Reviewer 出预审报告
- 路径最短：打开文件 → 交给 AI / 勾清单

> **说明**：本文件共 **5** 项设计决策。资产命名规范与工具交互约定见下文，不计入决策条目。

---

## 资产命名规范

| 类型 | 命名规则 | 示例 |
|------|----------|------|
| Skill 目录 | `kebab-case` | `case-generation` |
| Skill 文件 | **必须** `SKILL.md` | `SKILL.md` |
| Task Spec | `<序号>-<kebab-name>.md` | `01-requirement-review.md` |
| Rule | `kebab-name.md` | `testing-standards.md` |
| Agent | `kebab-name.md` | `planner.md` |
| Example 目录 | `kebab-name/` | `examples/<需求名>/`（需求名可用中文） |

---

## 与 AI 工具的交互约定

**唯一事实源**：家规是 `AGENTS.md`，Skill 是 `skills/<name>/SKILL.md`（frontmatter 的 `name` / `description` 决定 AI 何时加载）。各工具的原生入口由 `scripts/sync-ai-tools.sh` 生成，**不要手改**；CI 会检查是否同步。

| AI 工具 | 家规入口 | Skill 入口（自动生成） |
|---------|----------|------------------------|
| Claude Code | `CLAUDE.md`（`@AGENTS.md` 引用） | `.claude/skills/<name>/SKILL.md`：按 description 自动触发，或 `/<name>` 手动调用 |
| Cursor | `.cursor/rules/agents.mdc`（alwaysApply） | `.cursor/rules/skill-<name>.mdc`：Agent 按 description 选用，或 `@skill-<name>` 手动引用 |
| Trae / 其他 | 按工具文档配置 `AGENTS.md` 路径 | 直接 `@skills/<name>/SKILL.md` 引用 |

修改 Skill 后：

```bash
bash scripts/sync-ai-tools.sh      # 重新生成 .claude/ 与 .cursor/ 入口
bash scripts/validate-assets.sh    # 本地跑一遍 CI 同款校验
```

---

*本文件随仓库结构演进而更新。变更请同步更新 [CHANGELOG.md](CHANGELOG.md)。*