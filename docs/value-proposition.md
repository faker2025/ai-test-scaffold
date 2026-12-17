# 四大核心价值 — 为什么需要这个脚手架

---

## 1. 可复用（Reusable）

**新人快速上手**：clone 一次仓库即获得团队全部测试能力底座，无需从零搭建。

| 维度 | 传统做法 | 脚手架做法 |
|------|----------|------------|
| 规则传递 | 文档 / 口头约定 | `AGENTS.md` + `rules/*.md` 自动加载 |
| 任务模板 | 每次口头派单 | `task-specs/<NN>-<scenario>.md` 七要素模板 |
| 技能积累 | 沉淀在个人头脑 | `skills/<name>/SKILL.md` 全员可见 |
| 测试数据 | 每次找开发要 | `examples/<project>/context.md` 标准化字段与样例号 |

**节省成本**：新人入职上手时间从「1~2 周」缩短到「1~2 天」。

---

## 2. 可扩展（Extensible）

**新增业务模块 / 测试能力只需新增 Skill + Spec**：

- 加一个 Skill：在 `skills/<kebab-name>/SKILL.md` 写好 SOP，立即可用
- 加一个 Task Spec：复制 `_template.md` 改名填七要素
- 加一条规则：在 `rules/` 下新建 `kebab-name.md`

**不破坏现有结构**——所有资产是独立文件，删除 / 修改不影响他人。

---

## 3. 可审计（Auditable）

**全部资产 Git 版本追溯**：

- 谁的贡献、什么时候引入、为什么引入、下一个迭代待办
- 修改 `AGENTS.md` / `rules/` 必须经项目负责人 review
- 三层审核：`AGENTS.md` §5，可先由 `agents/reviewer.md` 预审；通过后归档并更新 CHANGELOG

**满足企业合规复盘需求**——出了问题可追溯到「谁在什么时候改了什么规则」。

---

## 4. 工程化（Engineered）

**测试即代码**：

- 所有规则、任务、能力全部 Markdown 化、Git 化
- 易于维护：改一处，所有 AI 工具同步生效
- 易于集成：CI/CD 可自动校验资产规范（`.github/workflows/validate-assets.yml`）
- 易于验证：对照 `AGENTS.md` §4 / §5 与各任务目录 `examples/<需求名>/` 的产出即可复核

---

## 价值-场景对照表

| 场景 | 主要受益价值 |
|------|--------------|
| 新人入职 | 可复用 |
| 业务扩张 | 可扩展 |
| 安全合规审计 | 可审计 |
| 多团队协作 | 工程化 |
| 工具升级 | 可扩展 + 工程化 |

---

*修改后请在 [CHANGELOG.md](../CHANGELOG.md) 留痕。*