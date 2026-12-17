"""存账号命令的离线检查。只用临时目录和编造的账号，不读取真实 test-env.toml。"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import tomllib
import unittest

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

    def test_token_is_optional_only_outside_uat(self):
        plain = {"username": "mock_sit", "password": "x"}
        read = lambda: tomllib.loads((self.dir / "owen.toml").read_text(encoding="utf-8"))["test"]["accounts"]["admin"]
        self.assertEqual(self.tool("save-account", "admin", data=OWEN, env="test")[0], 0)
        self.assertEqual(self.tool("save-account", "admin", data={**plain, "username": "mock_owen"}, env="test")[0], 0)
        self.assertIn("totp_secret", read())
        self.assertEqual(self.tool("save-account", "admin", data=plain, env="test")[0], 0)
        self.assertEqual(read(), plain)
        code, out = self.tool("save-account", "admin", data=plain)
        self.assertEqual(code, 1)
        self.assertIn("totp_secret", out)

    def test_rejects_bad_input_without_writing(self):
        for data in ({**OWEN, "totp_secret": "123456"}, {**OWEN, "password": ""}, {**OWEN, "password": "a\nb"},
                     {"username": "a", "password": "b"}, {**OWEN, "role": "x"}, ["x"]):
            with self.subTest(data=data):
                code, out = self.tool("save-account", "cash_user", data=data)
                self.assertEqual(code, 1, out)
                self.assertNotIn("Traceback", out)
        self.assertEqual(self.tool("save-account", "cash.user", data=OWEN)[0], 2)
        self.assertEqual(self.tool("save-account", "cash_user", data=OWEN, env="prod")[0], 1)
        self.assertEqual(self.tool("save-account", "cash_user", data=OWEN, name="base.toml")[0], 1)
        self.assertFalse((self.dir / "owen.toml").exists())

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
