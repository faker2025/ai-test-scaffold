# Git Commit — 提交规范

---

## 1. 分支策略

| 分支 | 用途 |
|------|------|
| `main` | 生产代码，**禁止**直接 push |
| `develop` | 集成分支，每日构建 |
| `feature/*` | 功能开发：`feature/login-2fa` |
| `fix/*` | Bug 修复：`fix/login-401-bug` |
| `release/*` | 发布准备：`release/v1.3.0` |
| `hotfix/*` | 紧急修复：`hotfix/p0-data-loss` |

---

## 2. Commit Message 格式

```
<type>(<scope>): <subject>

<body>

<footer>
```

### 2.1 Type

| Type | 用途 |
|------|------|
| `feat` | 新功能 |
| `fix` | Bug 修复 |
| `docs` | 仅文档变更 |
| `style` | 代码格式（不影响逻辑） |
| `refactor` | 重构（既不修复 bug 也不加功能） |
| `test` | 增加或修改测试 |
| `chore` | 构建 / 工具 / 依赖变更 |

### 2.2 示例

```
feat(login): 添加短信验证码登录

- 新增 POST /api/v1/login/sms 接口
- 支持 60 秒内重复使用同一验证码
- 验证码错误 5 次锁定账号 30 分钟

Refs: ES-P1-2607-0001
```

---

## 3. PR 要求

- 标题与首个 commit 一致
- 描述包含：变更原因、改动清单、测试情况、关联 issue
- 通过所有 CI 检查
- 至少 1 人 code review 通过
- 禁止 force push 已 review 的分支

---

## 4. 禁止事项

- 提交 `.env` / `*.key` / `credentials.json`
- 提交大文件（> 10MB）到 Git
- 提交合并冲突标记 `<<<<<<<` 到 main
- 提交 AI 自动生成的「无意义 commit」（如「update」、「fix bug」）

---

*修改后请在 [CHANGELOG.md](../CHANGELOG.md) 留痕。*