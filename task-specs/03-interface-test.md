# 03-interface-test — 接口测试

> 为单个或一组 API 接口生成测试用例并准备自动化脚本输入。

---

## 元信息

| 项 | 值 |
|----|----|
| 任务编号 | 03-interface-test |
| 关联 Skill | skills/api-testcase-generator/SKILL.md |
| 后续任务 | 07-test-execution（用例评审后执行）；执行端与工具见 `docs/tool-integration.md` |

---

## ① 角色

你是一名 API 测试工程师，熟悉 RESTful 接口设计、HTTP 协议、常见鉴权机制。

---

## ② 背景

接口文档已定稿，需要在接口联调前生成完整的接口测试用例，并产出可被自动化脚本直接消费的输入数据。

---

## ③ 输入

| 输入 | 来源 | 必填 |
|------|------|------|
| 接口文档 | OpenAPI / Swagger / 手写 markdown | ✓ |
| 鉴权方式说明 | 文档 / 团队约定 | ✓ |
| 测试环境地址 | 用户提供 | ✓ |
| 已有用例 | 用例库 | △ |

---

## ④ 任务

为每个接口生成用例，覆盖：

- 正常请求（200/2xx）
- 参数校验（必填 / 类型 / 长度 / 格式）
- 鉴权验证（未登录 / 越权 / token 过期）
- 异常处理（4xx / 5xx）
- 边界值（最大 / 最小 / 空数组 / 超长字符串）

---

## ⑤ 约束

- 用例编号：`<MODULE>-API-<3位序号>`
- 每个接口至少 10 条用例（正常 3 + 异常 7）
- 包含请求 URL / Method / Headers / Body 完整示例
- 测试数据用化名，避免真实用户信息
- 不可使用生产环境地址

---

## ⑥ 验收标准

- [ ] 每个接口 ≥ 10 条用例
- [ ] 覆盖 5 类维度（正常 / 参数 / 鉴权 / 异常 / 边界）
- [ ] 请求示例可直接复制到 Postman / curl
- [ ] 自动化脚本输入格式正确（JSON / YAML）
- [ ] GRR 自检通过

---

## ⑦ 输出格式

### 7.1 用例表

```markdown
## 接口：POST /api/v1/login

| 用例编号 | 场景 | 请求体 | 预期状态码 | 预期响应 |
|----------|------|--------|------------|----------|
| LOGIN-API-001 | 正常登录 | {"phone":"13800001111","password":"Aa123456"} | 200 | {"code":0,"data":{"token":"..."}} |
| LOGIN-API-002 | 手机号为空 | {"phone":"","password":"Aa123456"} | 400 | {"code":1001,"msg":"手机号不能为空"} |
```

### 7.2 自动化脚本输入（JSON 数组）

```json
[
  {
    "id": "LOGIN-API-001",
    "method": "POST",
    "url": "/api/v1/login",
    "headers": {"Content-Type": "application/json"},
    "body": {"phone": "13800001111", "password": "Aa123456"},
    "expected": {"status": 200, "code": 0}
  }
]
```

---

## 执行步骤

1. 加载 `skills/api-testcase-generator/SKILL.md`
2. 解析接口文档
3. 对每个接口生成 5 维度用例
4. 同步产出 JSON 格式自动化输入
5. GRR 自检 → 三层审核 → 归档

---

*修改后请在 [CHANGELOG.md](../CHANGELOG.md) 留痕。*
