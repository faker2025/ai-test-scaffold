# ai-test-scaffold

> AI 测试脚手架 —— 基于 Git 单仓 Monorepo，整合 Skill / Task Spec / Rules / GRR / 多 Agent 五大能力的标准化测试基础设施。

---

## 这是什么

本仓库是一个**可复用、可扩展、可审计**的 AI 测试工程底座。它把以下五件事装进一个仓库：

| 资产 | 形态 | 作用 |
|------|------|------|
| **Skill** | `skills/<kebab-name>/SKILL.md` | 单一测试能力的可执行 SOP |
| **Task Spec** | `task-specs/<scenario>.md`（七要素 Markdown；运行时另生成 `task.yaml` 元数据） | 完整测试任务的标准化工单 |
| **Rules** | `AGENTS.md` + `rules/*.md` | AI 全场景通用行为底线 |
| **GRR 自检** | `AGENTS.md` §4（AI 会话内） | 单次产出即时自检 |
| **多 Agent** | `agents/<role>.md` | 规划 / 执行 / 评审三类角色 |

---

## 三位一体定位

### 1. 统一资产库

沉淀所有测试 AI 模板、技能、规则。新人 clone 一次仓库即获得团队全部测试能力底座。

### 2. 标准化流程框架

内置 Task Spec → Skill → GRR → 三层审核的标准流程（见 `AGENTS.md`）。任务从初始化到归档全程可追溯，无需人工口头约定。

### 3. 团队协作平台

统一规范，让团队每位成员产出风格一致、质量相当。任何人的好做法可沉淀为新 Skill / Spec 被全员复用。

---

## 关键认知区分

| 它**不是** | 它**是** |
|------------|----------|
| 某一款 AI 工具 | 一整套工程化系统 |
| 一次性临时提示词 | 持续迭代的标准化平台 |
| 通用模板仓库 | 团队专属测试知识资产 |
| 自动化测试框架 | AI 协作的工程底座 |

---

## 目录与文件说明

> 设计取舍见 [ARCHITECTURE.md](ARCHITECTURE.md)。下表覆盖仓库内全部**正式资产**。

### 总览树

```
ai-test-scaffold/
├── README.md                          ← 本文件：定位 + 目录说明 + 上手
├── ARCHITECTURE.md                    ← 仓库结构与五项设计决策
├── AGENTS.md                          ← 全局家规（AI 工具必读）
├── TOOLING.md                         ← 团队工具栈 / 安装 / 密钥约定（L1 落地）
├── CHANGELOG.md                       ← 资产变更记录（Git 版本追溯）
├── CLAUDE.md                          ← Claude Code 入口（引用 AGENTS.md）
│
├── .claude/skills/                    ← 自动生成：Claude Code Skill 入口（勿手改）
├── .cursor/rules/                     ← 自动生成：Cursor 规则入口（勿手改）
│
├── scripts/
│   ├── check-tools.sh                 ← 本机检查采集 / 执行工具是否就绪
│   ├── sync-ai-tools.sh               ← skills/ → .claude/ · .cursor/ 同步
│   └── validate-assets.sh             ← 资产校验（CI 与本地共用）
│
├── .github/workflows/
│   └── validate-assets.yml            ← CI：调用 scripts/validate-assets.sh
│
├── skills/                            ← Skill 技能包（单一能力 SOP）
│   ├── _template/SKILL.md             ← 新建 Skill 时复制的模板
│   ├── context-preparation/           ← 需求 + 录制素材 → context.md
│   ├── requirement-analysis/          ← 需求 → 测试点
│   ├── case-generation/               ← 测试点 → 用例
│   ├── api-testcase-generator/        ← 接口用例
│   ├── web-testcase-generator/        ← Web / UI 用例
│   ├── defect-reporting/              ← 缺陷报告
│   ├── test-reporting/                ← 测试报告
│   ├── test-execution/                ← 调用执行工具跑用例
│   ├── qa-test-planner/               ← 测试规划与 XMind 用例（明确调用）
│   ├── scenario-recording/            ← 录制整理为场景定义 / 回归脚本
│   ├── qa/                            ← 草稿：测试团队统一入口 /qa
│   └── scenario-run/                  ← 「走一下 xx 流程」：按场景执行整条链路
│
├── task-specs/                        ← Task Spec 标准化工单（七要素 Markdown）
│   ├── _template.md                   ← 新建 Spec 时复制的模板
│   ├── 00-context-preparation.md
│   ├── 01-requirement-review.md
│   ├── 02-test-case-generation.md
│   ├── 03-interface-test.md
│   ├── 04-web-test.md
│   ├── 05-defect-report.md
│   ├── 06-test-report.md
│   ├── 07-test-execution.md
│   ├── 08-qa-test-planner.md
│   ├── 09-scenario-recording.md
│   └── 10-scenario-run.md
│
├── rules/                             ← 主题规则（由 AGENTS.md 索引加载）
│   ├── testing-standards.md           ← 用例 / 缺陷 / 报告编号与字段
│   ├── output-format.md               ← Markdown 排版约定
│   ├── anti-hallucination.md          ← 防幻觉细则
│   ├── security-boundary.md           ← 脱敏 / 写操作 / 密钥
│   └── git-commit.md                  ← 分支 / Commit / PR 规范
│
├── agents/                            ← 多 Agent 角色定义
│   ├── planner.md                     ← 规划：拆任务、出 Spec
│   ├── coder.md                       ← 执行：调 Skill、出产物
│   └── reviewer.md                    ← 评审：对照清单审核
│
├── examples/                          ← 任务目录（每个需求一个 examples/<需求名>/，默认为空）
│
├── scenarios/                         ← 场景库：录制整理出的业务链路（scenario.md + 可选回归脚本）
│
└── docs/                              ← 使用文档
    ├── getting-started.md             ← 新人 30 分钟上手
    ├── landing-flow.md                ← 五步落地 + 执行详解
    ├── value-proposition.md           ← 四大核心价值
    └── tool-integration.md            ← 采集 / 执行工具（apps）接入说明
```

### 根目录文件

| 文件 | 说明 |
|------|------|
| [README.md](README.md) | 脚手架总览：定位、目录说明、上手命令、方法论对照 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 为什么这样组织；五项设计决策；命名规范；与 AI 工具交互约定 |
| [AGENTS.md](AGENTS.md) | 强制工作流、Task Spec / Skill / GRR / 三层审核、防幻觉与安全红线 |
| [TOOLING.md](TOOLING.md) | 统一工具栈、安装检查、环境变量、获取仓库方式 |
| [CHANGELOG.md](CHANGELOG.md) | Keep a Changelog 风格；改资产必须留痕 |

### `.github/` — CI 校验

| 路径 | 说明 |
|------|------|
| [workflows/validate-assets.yml](.github/workflows/validate-assets.yml) | push / PR 时运行 `scripts/validate-assets.sh`：结构、Skill frontmatter、Spec / task.yaml 引用、AI 工具入口同步、Markdown 链接、敏感数据、用例编号唯一、脚本语法 |

### `skills/` — 原子能力包

每个业务 Skill 以 `SKILL.md` 为入口（触发场景 / 前置 / 输入 / 步骤 / 输出 / 验收），可附参考样例。

| 路径 | 对应 Task Spec | 说明 |
|------|----------------|------|
| [_template/SKILL.md](skills/_template/SKILL.md) | — | 新建 Skill 的空白模板 |
| [context-preparation/SKILL.md](skills/context-preparation/SKILL.md) | `00` | PRD + 录制素材 → context.md 事实锚点 |
| [requirement-analysis/SKILL.md](skills/requirement-analysis/SKILL.md) | `01` | PRD / SRS → 测试点清单 |
| [case-generation/SKILL.md](skills/case-generation/SKILL.md) | `02` | 测试点 → 可执行用例表 |
| [api-testcase-generator/SKILL.md](skills/api-testcase-generator/SKILL.md) | `03` | 接口文档 → API 用例 |
| [web-testcase-generator/SKILL.md](skills/web-testcase-generator/SKILL.md) | `04` | 原型 / PRD → Web UI 用例 |
| [defect-reporting/SKILL.md](skills/defect-reporting/SKILL.md) | `05` | 现场记录 → 标准化缺陷报告 |
| [test-reporting/SKILL.md](skills/test-reporting/SKILL.md) | `06` | 执行结果 → 测试报告与准出建议 |
| [test-execution/SKILL.md](skills/test-execution/SKILL.md) | `07` | Playwright MCP / api-cli / android-cli 执行用例 → 执行记录 |
| [qa-test-planner/SKILL.md](skills/qa-test-planner/SKILL.md) | `08` | 测试计划、回归套件、Figma 对照和缺陷整理；手工用例采用可导入 XMind 的层级 Markdown |
| [scenario-recording/SKILL.md](skills/scenario-recording/SKILL.md) | `09` | 把 codegen 录制整理成场景定义（脱敏、参数化、按检查点切段），按需生成回归脚本 |
| [qa/SKILL.md](skills/qa/SKILL.md) | — | 草稿。测试团队统一入口 `/qa`：识别意图并转到对应 Skill，线上执行前检查账号和机器，场景指令直接执行 |
| [scenario-run/SKILL.md](skills/scenario-run/SKILL.md) | `10` | 「走一下 xx 流程」：按场景分段执行、检查点判定、失败留基线；或运行回归脚本 |

### `task-specs/` — 标准化任务工单

七要素：角色 / 背景 / 输入 / 任务 / 约束 / 验收 / 输出格式。正文用 Markdown。

| 路径 | 说明 |
|------|------|
| [_template.md](task-specs/_template.md) | 新建场景时复制填写 |
| [00-context-preparation.md](task-specs/00-context-preparation.md) | 项目上下文准备 |
| [01-requirement-review.md](task-specs/01-requirement-review.md) | 需求评审与测试点生成 |
| [02-test-case-generation.md](task-specs/02-test-case-generation.md) | 测试用例生成（推荐入门场景） |
| [03-interface-test.md](task-specs/03-interface-test.md) | 接口测试 |
| [04-web-test.md](task-specs/04-web-test.md) | Web / 移动端 UI 测试 |
| [05-defect-report.md](task-specs/05-defect-report.md) | 缺陷报告 |
| [06-test-report.md](task-specs/06-test-report.md) | 测试报告 |
| [07-test-execution.md](task-specs/07-test-execution.md) | 用例执行 |
| [08-qa-test-planner.md](task-specs/08-qa-test-planner.md) | 按需调用 QA Test Planner，包含 XMind 用例工单写法 |
| [09-scenario-recording.md](task-specs/09-scenario-recording.md) | 录制整理为场景 |
| [10-scenario-run.md](task-specs/10-scenario-run.md) | 场景执行 |

### `rules/` — 主题规则

| 路径 | 说明 |
|------|------|
| [testing-standards.md](rules/testing-standards.md) | 用例 / 缺陷 / 报告编号与必填字段 |
| [output-format.md](rules/output-format.md) | Markdown 排版、路径引用约定 |
| [anti-hallucination.md](rules/anti-hallucination.md) | 无输入不产出、字段须来自 context |
| [security-boundary.md](rules/security-boundary.md) | 脱敏、禁止生产写操作、密钥用环境变量 |
| [git-commit.md](rules/git-commit.md) | 分支、Commit、PR 规范 |

### `agents/` — 多 Agent 角色

| 路径 | 说明 |
|------|------|
| [planner.md](agents/planner.md) | 拆解需求，产出带验收标准的 Task Spec |
| [coder.md](agents/coder.md) | 按 Skill 落地产出，提交前跑 GRR |
| [reviewer.md](agents/reviewer.md) | 对照清单做业务 / 技术 / 运行层审核 |

### `examples/` — 任务目录

| 路径 | 说明 |
|------|------|
| [examples/README.md](examples/README.md) | 目录约定：每个需求一个 `examples/<需求名>/`，产出文件名见提示词手册 |
| `examples/<需求名>/` | 落地时自建（勿提交无关残留）；归档可自建 `examples/archived/` |

### `docs/` — 使用文档

| 路径 | 说明 |
|------|------|
| [getting-started.md](docs/getting-started.md) | 打开仓库 → 看样例 → 自定义 Skill |
| [landing-flow.md](docs/landing-flow.md) | 环境准备 → 初始化 → 智能执行 → 三层审核 → 归档复盘 |
| [提示词手册.md](docs/提示词手册.md) | 测试一个新需求时，从上下文准备到归档复盘每一步可直接复制的提示词 |
| [value-proposition.md](docs/value-proposition.md) | 可复用 / 可扩展 / 可审计 / 工程化 |
| [tool-integration.md](docs/tool-integration.md) | 三层分工、工具登记、PC / H5 覆盖矩阵、使用约束 |

---

## 30 秒上手

1. `git clone <your-team-repo-url> ai-test-scaffold`，用 Claude Code / Cursor 打开根目录
2. 读 [AGENTS.md](AGENTS.md) §1 强制工作流
3. 读 [AGENTS.md](AGENTS.md) §4 GRR 自检和 §5 三层审核
4. 打开 [docs/提示词手册.md](docs/提示词手册.md)，从第 1 步开始测试第一个需求

详见 [docs/landing-flow.md](docs/landing-flow.md)。

---

## 方法论对照

各方法论模块与脚手架资产的对应关系：

| 方法论模块 | 对应脚手架资产 |
|------|----------------|
| Skill + 提示词工程 | `skills/` + 提示词模板 |
| Task Spec | `task-specs/` |
| 规则文件 | `AGENTS.md` + `rules/` |
| GRR + 三层审核 | `AGENTS.md` §4 / §5 + `agents/reviewer.md` |
| 多 Agent + 上下文 | `agents/` + `examples/*/context.md` |
| 整体落地 | 本仓库整体 |

---

## 许可证

内部使用，遵循团队约定。
