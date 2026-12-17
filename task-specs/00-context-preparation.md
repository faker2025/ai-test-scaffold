# 00-context-preparation — 项目上下文准备

> 为一个模块准备 `context.md` 事实锚点，作为 01~07 所有任务的输入。

---

## 元信息

| 项 | 值 |
|----|----|
| 任务编号 | 00-context-preparation |
| 关联 Skill | skills/context-preparation/SKILL.md |
| 后续任务 | 01 ~ 07 任意一项（以 `input.context` 引用本产出） |
| 可选工具 | Playwright MCP（操作交互原型）· Figma MCP · web-record · api-record · device-record（见 `docs/tool-integration.md`） |

---

## ① 角色

你是一名测试负责人，负责把需求、接口、实现现状整理成团队共同认可的测试事实清单。

---

## ② 背景

AI 生成测试产出时，只允许引用 `context.md` 中的字段与规则。本任务在用例设计前，先把事实整理清楚、把缺口暴露出来。

---

## ③ 输入

| 输入 | 来源 | 必填 |
|------|------|------|
| PRD / 需求说明 | 用户提供 | ✓ |
| 字段与规则说明 | 用户提供（PRD 附件或独立文档） | △（有则必用） |
| 交互原型 | 原型链接或本地导出包（经 Playwright MCP 操作） | △（有则必用） |
| UI 设计稿 | Figma 链接（经 Figma MCP 读取）或截图、标注 | △（有则必用） |
| 接口文档 | OpenAPI / Markdown | △ |
| 代码仓库路径 | 用户提供 | △ |
| 页面采集批次 | `web-record` | △ |
| 流量录制批次 | `api-record`（PC 浏览器 / 手机 H5） | △ |
| 真机采集批次 | `device-record`（Android） | △ |

---

## ④ 任务

为指定模块起草 `context.md`：来源表、模块、字段（区分 PC / H5 / API）、业务规则与阈值、页面与交互流转、错误码与文案、角色权限、测试账号化名、范围、待澄清、依据裁定。有交互原型时，用 Playwright MCP 实际操作原型梳理交互逻辑。

---

## ⑤ 约束

- 每条事实必须注明来源；无来源不写正文
- 预期（规则、阈值、验收）只能来自需求来源；录制素材与代码只用于字段、文案、实现细节
- 现状与需求冲突一律进入「待澄清」，不择一
- 字段约束和校验文案原样取自字段与规则说明，与 PRD 正文或接口文档不一致的进入「待澄清」
- 有交互原型时逐页操作，记录「触发 → 结果」；原型示例数据不当作规则；未实现的交互记「原型未实现」，不推测；原型平台的登录或访问密码由测试人员输入，AI 只做只读操作
- 有设计稿时逐页对照 PRD 与设计稿（字段、文案、状态、交互、校验、权限可见性），不一致记为「设计冲突」交产品裁定，裁定结果写入「依据裁定」；Figma MCP 只用读取工具
- 禁止出现 Token / Cookie / 真实个人信息（见 `rules/security-boundary.md` §1、§6）
- 篇幅 1~3 页，不整段复制 PRD

---

## ⑥ 验收标准

- [ ] 符合 Skill 输出格式，正文每行有来源
- [ ] 待澄清清单完整，每项有负责人
- [ ] 有交互原型时，PRD 范围内每个页面都已走查，「页面与交互流转」每行有原型页面名和截图
- [ ] 有设计稿时每个页面完成 PRD 与设计稿对照；原型与 PRD / 设计稿不一致的记为「原型冲突」；已裁定的写入「依据裁定」
- [ ] 文件头状态为「草稿（待人工确认）」，人工确认后改为「已确认」并填确认人 / 日期
- [ ] `bash scripts/validate-assets.sh` 敏感数据扫描通过
- [ ] GRR 自检通过

---

## ⑦ 输出格式

见 `skills/context-preparation/SKILL.md`「输出格式」。产出路径：`examples/<任务目录>/context.md`（业务仓则为团队约定目录）。

---

## 执行步骤

1. 加载 `skills/context-preparation/SKILL.md`
2. （可选）用采集工具补素材：`web-record record <url>` / `api-record record` / `device-record record --platform android`
3. 按 Skill 步骤 1~7 起草（步骤 4 操作交互原型，步骤 5 对照各方预期）
4. GRR 自检 → 待澄清项找产品 / 开发确认 → 人工确认签字 → 入库

---

*修改后请在 [CHANGELOG.md](../CHANGELOG.md) 留痕。*
