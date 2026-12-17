---
name: api-testcase-generator
description: 根据 OpenAPI / 接口文档为 RESTful API 生成接口测试用例（对应 task-specs/03-interface-test）。用于接口用例、API 测试用例设计。
---

# api-testcase-generator

> 为 RESTful API 生成接口测试用例。对应 `task-specs/03-interface-test.md`。

---

## 触发场景

- 用户要求「接口用例 / API 测试用例」
- Task Spec 为 `03-interface-test`
- 输入是 OpenAPI / 接口文档

**不适用于**：纯 UI 流程用例（改用 `web-testcase-generator`）

---

## 前置依赖

- [ ] 已加载 `task-specs/03-interface-test.md`（如有）
- [ ] 接口文档可读；鉴权方式已知
- [ ] 已读取 `examples/<name>/context.md`（如有）

---

## 输入

| 项 | 格式 | 来源 |
|----|------|------|
| 接口文档 | OpenAPI / Markdown | 用户提供 |
| 鉴权说明 | 文本 | 文档 / 团队约定 |
| 环境 Base URL | 文本 | 用户提供（可用占位符） |

---

## 执行步骤

### 步骤 1：解析接口清单

列出 method + path + 必填参数 + 鉴权要求；未知字段标 `[待澄清]`。

### 步骤 2：按五类覆盖生成用例

正常 2xx / 参数校验 / 鉴权（未登录·越权·过期）/ 4xx·5xx / 边界值。

编号：`<MODULE>-API-<3位序号>`。

### 步骤 3：附带可消费的请求样例

每个接口至少 1 组正常请求 JSON（脱敏）；禁止硬编码真实 Token。

### 步骤 4：GRR 自检

```bash
按 AGENTS.md §4 完成 GRR 六项自检
```

---

## 输出格式

```markdown
# [模块] 接口测试用例

> **Skill**：api-testcase-generator

| 用例编号 | 接口 | 场景 | 优先级 | 请求要点 | 预期状态码 | 预期断言 |
|----------|------|------|--------|----------|------------|----------|
```

---

## 验收标准

- [ ] 每个接口至少覆盖正常 + 参数校验 + 鉴权各 1 条
- [ ] 无真实密钥；字段来自接口文档
- [ ] GRR 通过

---

## 反例

❌ 编造文档未声明的响应字段  
❌ 只写「调用成功」无状态码 / 断言

---

*修改本 Skill 后请在 [CHANGELOG.md](../../CHANGELOG.md) 留痕。*
