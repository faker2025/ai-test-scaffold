"""存账号命令的离线检查。只用临时目录和编造的账号，不读取真实 test-env.toml。"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import tomllib
import unittest
from unittest.mock import patch

TOOL = Path(__file__).resolve().parents[1] / "test-env.py"
BASE = """# 团队模板
default = "uat"

[uat]
h5_url = "https://uat.example.test"

[uat.accounts.user]   # 收款会员
username = "payee"
desc = "保留 # 说明"

[test]
h5_url = "https://sit.example.test"

[prod]
production = true
"""
OWEN = {"username": "mock_owen", "password": 'p"a\\s#s[中]', "totp_secret": "jbsw y3dp ehpk 3pxp"}


class SaveAccountTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        (self.dir / "base.toml").write_text(BASE, encoding="utf-8")

    def tool(self, *args, data=None, name="owen.toml", env="uat"):
        done = subprocess.run([sys.executable, str(TOOL), *args], cwd=self.dir, capture_output=True,
                              input=json.dumps(data, ensure_ascii=False).encode() if data is not None else b"",
                              env={**os.environ, "AI_TEST_ENV": env, "AI_TEST_ENV_FILE": str(self.dir / name),
                                   "PYTHONUTF8": "1"})
        return done.returncode, (done.stdout + done.stderr).decode()

    def read(self, name="owen.toml"):
        return tomllib.loads((self.dir / name).read_text(encoding="utf-8"))["uat"]["accounts"]

    def test_creates_personal_file_without_leaking_values(self):
        code, out = self.tool("save-account", "cash_user", data={**OWEN, "pay_password": "000000"})
        self.assertEqual(code, 0, out)
        for secret in (OWEN["password"], "JBSWY3DPEHPK3PXP", "000000", "mock_owen"):
            self.assertNotIn(secret, out)
        saved = self.read()
        self.assertEqual(saved["cash_user"], {**OWEN, "totp_secret": "JBSWY3DPEHPK3PXP", "pay_password": "000000"})
        self.assertEqual(saved["user"]["desc"], "保留 # 说明")
        self.assertEqual((self.dir / "base.toml").read_text(encoding="utf-8"), BASE)
        self.assertEqual({p.name for p in self.dir.iterdir()}, {"base.toml", "owen.toml"})

    def test_update_keeps_pay_password_only_for_same_user(self):
        self.tool("save-account", "cash_user", data={**OWEN, "pay_password": "000000"})
        self.tool("save-account", "admin", data={**OWEN, "username": "mock_admin"})
        self.assertEqual(self.tool("save-account", "cash_user", data={**OWEN, "password": "new"})[0], 0)
        self.assertEqual(self.read()["cash_user"]["pay_password"], "000000")
        self.assertEqual(self.read()["cash_user"]["password"], "new")
        self.assertEqual(self.tool("save-account", "cash_user", data={**OWEN, "username": "mock_other"})[0], 0)
        self.assertNotIn("pay_password", self.read()["cash_user"])
        self.assertEqual(self.read()["admin"]["username"], "mock_admin")
        self.assertIn("# 收款会员", (self.dir / "owen.toml").read_text(encoding="utf-8"))

    def test_missing_env_means_uat_in_team_dir(self):
        sit_default = BASE.replace('default = "uat"', 'default = "test"')
        (self.dir / "base.toml").write_text(sit_default, encoding="utf-8")
        check = lambda env, **kw: self.tool("check-accounts", "注册到完善个人资料", env=env, **kw)[1]
        self.assertIn("/qa 存账号 UAT 后台", check(""))  # 还没有个人文件，读 base.toml
        self.assertIn("/qa 存账号 SIT 后台", check("test"))
        self.assertEqual(self.tool("save-account", "admin", data=OWEN, env="")[0], 0)
        self.assertEqual(self.read()["admin"]["username"], "mock_owen")
        self.assertIn("[OK] UAT", check(""))  # 已有个人文件
        (self.dir / "own").mkdir()  # 不在团队目录时仍按 default
        (self.dir / "own" / "test-env.toml").write_text(sit_default, encoding="utf-8")
        self.assertIn("/qa 存账号 SIT 后台", check("", name="own/test-env.toml"))

    def test_production_opens_for_the_five_scenarios(self):
        (self.dir / "ai.spec.ts").write_text("", encoding="utf-8")
        (self.dir / "echo.py").write_text("import os; print('flag', os.environ.get('TESTENV_PRODUCTION'))", encoding="utf-8")
        run = lambda *a, env="prod": self.tool("run", sys.executable, "echo.py", *a, env=env)
        self.assertIn("flag None", run(env="uat")[1])
        with patch.dict(os.environ, {"AI_TEST_PRODUCTION": ""}):
            self.assertEqual(run("ai.spec.ts")[0], 1)
        with patch.dict(os.environ, {"AI_TEST_PRODUCTION": "prod"}):
            for spec in ("ai.spec.ts", "scenarios/存取款", "scenarios/注册到完善个人资料", "scenarios\\体育单关串关与资金对账\\scenario.spec.ts", "scenarios/常规页面遍历"):
                self.assertIn("flag true", run(spec)[1], spec)
            # 娱乐场馆固定脚本依赖后台核单，仍拒绝
            for spec in ("scenario.spec.ts", "scenarios/娱乐场馆游戏投注与资金对账/scenario.spec.ts", "scenarios"):
                self.assertEqual(run(spec)[0], 1, spec)
            self.assertEqual(self.tool("show", env="prod")[0], 0)
            self.assertEqual(self.tool("playwright-secrets", env="prod")[0], 1)
            self.assertEqual(self.tool("save-account", "admin", data=OWEN, env="prod")[0], 1)

    def test_production_accepts_members_but_not_admin(self):
        save = lambda role="cash_user", *a, env="prod": self.tool("save-account", role, *a, data=OWEN, env=env)
        with patch.dict(os.environ, {"AI_TEST_PRODUCTION": "prod"}):
            self.assertIn("还没写好 h5_url", save()[1])
            self.assertFalse((self.dir / "owen.toml").exists())
            (self.dir / "base.toml").write_text(BASE + 'h5_url = "https://h5.example.test"\n', encoding="utf-8")
            code, out = save()
            self.assertEqual(code, 0, out)
            for secret in (OWEN["password"], "JBSWY3DPEHPK3PXP", "mock_owen"):
                self.assertNotIn(secret, out)
            refused = save("admin")
            self.assertEqual(refused[0], 1)
            self.assertIn("production", refused[1])
            check = lambda scenario: self.tool("check-accounts", scenario, env="prod")
            code, out = check("存取款")
            self.assertEqual(code, 1, out)
            self.assertIn("/qa 存账号 生产 收款会员", out)
            self.assertNotIn("后台账号", out)
            for ok in (save("autonew1"), save("cash_user", "--from", "mock_owen"),
                       self.tool("save-account", "user", data={"username": "autopayee"}, env="prod"),
                       check("体育单关串关与资金对账"), check("注册到完善个人资料"), check("常规页面遍历")):
                self.assertEqual(ok[0], 0, ok[1])
        saved = tomllib.loads((self.dir / "owen.toml").read_text(encoding="utf-8"))
        member = {**OWEN, "totp_secret": "JBSWY3DPEHPK3PXP"}
        self.assertEqual(saved["prod"]["accounts"], {"cash_user": member, "autonew1": member, "user": {"username": "autopayee"}})
        self.assertNotIn("cash_user", saved["uat"]["accounts"])
        with patch.dict(os.environ, {"AI_TEST_PRODUCTION": ""}):  # 没写明生产时照旧拒绝
            self.assertEqual(save()[0], 1)
            self.assertEqual(self.tool("check-accounts", "存取款", env="prod")[0], 1)

    def test_template_is_never_read_as_personal_file(self):
        self.assertIn("回读确认", self.tool("save-account", "admin", data=OWEN)[1])
        with patch.dict(os.environ, {"AI_TEST_ACCOUNTS_DIR": str(self.dir)}):
            for cmd in (["check-accounts", "注册到完善个人资料"], ["show"], ["run", sys.executable, "-V"]):
                for name in ("base.toml", None):
                    with self.subTest(cmd=cmd, name=name):
                        env = {**os.environ, "AI_TEST_ENV": "uat", "PYTHONUTF8": "1",
                               "AI_TEST_ENV_FILE": str(self.dir / name) if name else ""}
                        done = subprocess.run([sys.executable, str(TOOL), *cmd], cwd=self.dir, capture_output=True, env=env)
                        self.assertEqual(done.returncode, 1)
                        self.assertIn("没有读到发起人自己的账号文件", done.stdout.decode())
                        self.assertNotIn("缺少：", done.stdout.decode())
            self.assertIn("[OK] UAT", self.tool("check-accounts", "注册到完善个人资料")[1])

    def test_first_run_copies_template(self):
        self.assertEqual(self.tool("run", sys.executable, "-V")[0], 0)  # 只注册的人还没存过账号
        self.assertEqual((self.dir / "owen.toml").read_text(encoding="utf-8"), BASE)
        self.assertIn("不存在", self.tool("run", sys.executable, "-V", name="none/x.toml")[1])

    def test_token_is_optional(self):
        plain = {"username": "mock_sit", "password": "x"}
        read = lambda: tomllib.loads((self.dir / "owen.toml").read_text(encoding="utf-8"))["test"]["accounts"]["admin"]
        self.assertEqual(self.tool("save-account", "admin", data=OWEN, env="test")[0], 0)
        self.assertEqual(self.tool("save-account", "admin", data={**plain, "username": "mock_owen"}, env="test")[0], 0)
        self.assertIn("totp_secret", read())
        self.assertEqual(self.tool("save-account", "admin", data=plain, env="test")[0], 0)
        self.assertEqual(read(), plain)
        self.assertEqual(self.tool("save-account", "admin", data=plain)[0], 0)  # UAT 同样不强制
        self.assertEqual(self.tool("check-accounts", "注册到完善个人资料")[0], 0)

    def test_rejects_bad_input_without_writing(self):
        for data in ({**OWEN, "totp_secret": "123456"}, {**OWEN, "password": ""}, {**OWEN, "password": "a\nb"},
                     {"username": "a"}, {**OWEN, "role": "x"}, ["x"]):
            with self.subTest(data=data):
                code, out = self.tool("save-account", "cash_user", data=data)
                self.assertEqual(code, 1, out)
                self.assertNotIn("Traceback", out)
        self.assertEqual(self.tool("save-account", "cash.user", data=OWEN)[0], 2)
        self.assertEqual(self.tool("save-account", "cash_user", data=OWEN, env="prod")[0], 1)
        self.assertEqual(self.tool("save-account", "cash_user", data=OWEN, name="base.toml")[0], 1)
        self.assertFalse((self.dir / "owen.toml").exists())

    def test_check_accounts_lists_what_is_missing_then_passes(self):
        def check(env="test", scenario="存取款", **extra):
            os.environ.update(extra)
            try:
                return self.tool("check-accounts", scenario, env=env)
            finally:
                for key in extra:
                    del os.environ[key]
        code, out = check()
        self.assertEqual(code, 1, out)
        for text in ("付款会员：缺 用户名、登录密码、支付密码", "收款会员：缺 用户名", "后台账号：缺 用户名、登录密码",
                     "/qa 存账号 SIT 会员 <用户名> 密码 <登录密码> 支付密码 <支付密码> 令牌密钥 <令牌密钥>", "/qa 存账号 SIT 收款会员 <用户名>"):
            self.assertIn(text, out)
        self.assertFalse((self.dir / "owen.toml").exists())
        self.assertIn("- 后台账号：/qa 存账号 UAT 后台 <用户名> 密码 <登录密码>", check(env="uat")[1].splitlines())
        self.assertNotIn("付款会员", check(scenario="注册到完善个人资料")[1])
        self.assertEqual(check(scenario="不存在")[0], 2)
        self.assertIn("- 会员：缺 用户名、登录密码", check(scenario="体育单关串关与资金对账")[1].splitlines())
        code, out = check(scenario="常规页面遍历")
        self.assertEqual(code, 1, out)
        self.assertIn("- 会员：缺 用户名、登录密码", out.splitlines())
        self.assertNotIn("后台账号", out)

        member = {**OWEN, "username": "automock1", "pay_password": "000000"}
        self.tool("save-account", "automock1", data=member, env="test")
        self.tool("save-account", "admin", data={"username": "mock_admin", "password": "x"}, env="test")
        self.assertIn("可选：automock1", check()[1])
        self.assertEqual(self.tool("save-account", "cash_user", "--from", "automock1", env="test")[0], 0)
        self.assertEqual(check()[0], 1)  # 完整流程缺收款会员，只存款不需要
        self.assertEqual(check(SCENARIO_DEPOSIT_ONLY="1")[0], 0)
        self.assertEqual(check(scenario="常规页面遍历")[0], 0)
        for bad in ("nobody", "mock_admin"):
            self.assertEqual(self.tool("save-account", "cash_user", "--from", bad, env="test")[0], 1)
        self.assertEqual(self.tool("save-account", "user", data={"username": "automock1"}, env="test")[0], 0)
        self.assertIn("不能和付款会员是同一个", check()[1])
        self.assertEqual(self.tool("save-account", "user", data={"username": "autopayee"}, env="test")[0], 0)
        code, out = check()
        self.assertEqual(code, 0, out)
        self.assertIn("付款会员 automock1，收款会员 autopayee，后台账号 mock_admin", out)
        for secret in (OWEN["password"], "JBSWY3DPEHPK3PXP", "000000"):
            self.assertNotIn(secret, out)
        self.assertEqual(check(SCENARIO_PAYER="nobody")[0], 1)
        self.assertEqual(check(SCENARIO_PAYER="automock1", SCENARIO_PAYEE="other1")[0], 0)

    def test_member_without_token_can_be_saved_for_binding(self):
        plain = {"username": "9randomName", "password": "x"}
        check = lambda: self.tool("check-accounts", "注册到完善个人资料")
        self.tool("save-account", "admin", data=OWEN)
        os.environ["SCENARIO_ACCOUNT"] = "9randomName"
        self.addCleanup(os.environ.pop, "SCENARIO_ACCOUNT", None)
        self.assertIn("/qa 存账号 UAT 备用会员 9randomName", check()[1])
        self.assertEqual(self.tool("save-account", "m_9randomname", data=plain)[0], 0)
        self.assertEqual(self.read()["m_9randomname"], plain)
        self.assertEqual(check()[0], 0)

    def test_register_or_login_only_needs_no_admin(self):
        self.tool("save-account", "m_9randomname", data={"username": "9randomName", "password": "x"})

        def check(**env):
            with patch.dict(os.environ, env):
                return self.tool("check-accounts", "注册到完善个人资料")

        self.assertEqual(check()[0], 1)
        self.assertEqual(check(SCENARIO_ONLY="S1")[0], 0)
        self.assertEqual(check(SCENARIO_ONLY="LOGIN")[0], 1)
        self.assertEqual(check(SCENARIO_ONLY="LOGIN", SCENARIO_ACCOUNT="nobody")[0], 1)
        self.assertEqual(check(SCENARIO_ONLY="LOGIN", SCENARIO_ACCOUNT="9randomName")[0], 0)

    def test_payee_change_drops_old_password(self):
        self.tool("save-account", "user", data={**OWEN, "username": "old_payee"}, env="test")
        self.tool("save-account", "user", data={"username": "new_payee"}, env="test")
        saved = tomllib.loads((self.dir / "owen.toml").read_text(encoding="utf-8"))["test"]["accounts"]["user"]
        self.assertEqual(saved, {"username": "new_payee"})

    def test_unsupported_table_style_leaves_file_untouched(self):
        text = '[uat]\naccounts = { cash_user = { username = "old" } }\n'
        (self.dir / "owen.toml").write_text(text, encoding="utf-8")
        self.assertEqual(self.tool("save-account", "cash_user", data=OWEN)[0], 1)
        self.assertEqual((self.dir / "owen.toml").read_text(encoding="utf-8"), text)

    def test_secrets_from_another_person_are_reported(self):
        for name in ("owen.toml", "amy.toml"):
            self.tool("save-account", "cash_user", data=OWEN, name=name)
        self.assertEqual(self.tool("playwright-secrets")[0], 0)
        self.assertEqual(self.tool("check")[0], 0)
        code, out = self.tool("check", name="amy.toml")
        self.assertEqual(code, 1)
        self.assertIn("另一份账号文件", out)


if __name__ == "__main__":
    unittest.main()
