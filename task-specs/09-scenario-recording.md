# 09-scenario-recording — 录制整理为场景

> 把测试人员录制的业务链路整理成场景定义，按需生成回归脚本。

---

## 元信息

| 项 | 值 |
|----|----|
| 任务编号 | 09-scenario-recording |
| 关联 Skill | skills/scenario-recording/SKILL.md |
| 后续任务 | 10-scenario-run |
| 工具 | Playwright codegen（测试人员录制）· `scripts/test-env.py`（`show` / `run`） |

---

## ① 角色

你是一名自动化测试工程师，负责把一次手动操作的录制，整理成团队可反复执行、可维护的场景。

---

## ② 背景

长链路（如注册到完善个人资料、充值取款）口头描述不完整。测试人员先在测试环境录制一遍，AI 据此整理成场景定义，之后说「走一下 <场景名> 流程」即可执行。

---

## ③ 输入

| 输入 | 来源 | 必填 |
|------|------|------|
| 录制文件 | `scenarios/<场景名>/recordings/*.ts`（codegen 输出，不入库） | ✓ |
| 场景名、触发说法 | 用户提供 | ✓ |
| 需求依据 | `examples/<需求名>/context.md` / PRD | △（有则必用） |
| 接口录制 | `api-record` 批次 | △ |

---

## ④ 任务

整理出 `scenarios/<场景名>/scenario.md`：参数、段落总览、每段步骤与检查点、特殊步骤、待确认；更新场景索引。用户要求时，从场景定义生成 `scenario.spec.ts`。

---

## ⑤ 约束

- 录制中的密码、验证码、真实个人信息不得出现在产出中；密码换成 `TESTENV_*` 密钥名
- 录制只反映录制那一次的现状：检查点预期没有需求依据的，标「录制值，待确认」
- 必须唯一的数据参数化；账号用 `test-env.toml` 账号键
- 2FA、验证码、支付等特殊步骤写明处理方式；登录页图形验证码按 `scripts/ocr-captcha.py` 识别，登录页滑块按 `scripts/ocr-slider.py` 匹配缺口并拖动，其他环节的验证码与滑块不识别、不绕过
- 脚本只从场景定义生成，只读 `TESTENV_*` 环境变量，不写明文
- 没有录制文件时只列缺失，不凭描述编步骤

---

## ⑥ 验收标准

- [ ] 符合 Skill 输出格式与 `scenarios/_template.md`
- [ ] 每段至少 1 个检查点，检查点预期有依据或已标待确认
- [ ] 无明文密码、验证码录制值、真实个人信息；原始录制未入库
- [ ] 场景索引已更新，文件头为「草稿（待人工确认）」
- [ ] 生成脚本时说明试跑结果或无法试跑的原因
- [ ] `bash scripts/validate-assets.sh` 通过
- [ ] GRR 自检通过

---

## ⑦ 输出格式

见 `skills/scenario-recording/SKILL.md`「输出格式」。

---

## 执行步骤

1. 测试人员按 `scenarios/README.md` 录制，文件放到 `scenarios/<场景名>/recordings/`
2. 加载 `skills/scenario-recording/SKILL.md`，按步骤 1~7 整理
3. 测试人员核对段落、检查点和待确认项，确认后把状态改为「已确认」
4. 提交 `scenario.md`（和 `scenario.spec.ts`），不提交 `recordings/`

---

*修改后请在 [CHANGELOG.md](../CHANGELOG.md) 留痕。*
