"""Java 转 Go 的环境切换和差异报告。只用临时目录和编造的数据。"""
from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parents[1]
TOOL = runpy.run_path(str(SCRIPTS / "compare-backends.py"))


def side(backend, rows, api=(), started="2026-12-30 10:00:00", **more):
    return {"env": "test", "backend": backend, "title": "存取款", "started": started, "result": "PASS",
            "mode": "完整流程", "account": f"mock{backend}", "changed": "", "others": [], "api": list(api),
            "rows": [{"id": i, "name": "步骤", "status": s, "actual": a} for i, s, a in rows], **more}


class CompareTest(unittest.TestCase):
    def verdicts(self, java, go):
        return [row[3] for row in TOOL["compare"](java, go)]

    def test_ignores_ids_and_times_but_not_amounts(self):
        a = "mockjava 订单号 960853261229010559813000 金额 100.00，2026-12-29 01:12:21，余额 41124.8 → 41114.8"
        b = "mockgo 订单号 960853261229010611603999 金额 100.00，2026-12-29 02:00:01，余额 41104 → 41094"
        java = side("java", [("S1", "PASS", a)])
        self.assertEqual(self.verdicts(java, side("go", [("S1", "PASS", b)])), ["一致"])
        for changed in (b.replace("100.00", "10.00"), b.replace("41094", "41084")):
            self.assertEqual(self.verdicts(java, side("go", [("S1", "PASS", changed)])), ["内容不同，需人工核对"])

    def test_never_calls_failed_or_missing_steps_equal(self):
        java = side("java", [("S1", "PASS", "x"), ("S2", "BLOCKED", "x"), ("S3", "PASS", "x"), ("S4", "PASS", "x")], ["GET /api/a 返回 500"])
        go = side("go", [("S1", "FAIL", "x"), ("S2", "BLOCKED", "x"), ("S4", "BLOCKED", "x")],
                  ["GET /api/a 返回 500", "GET /api/b 返回 404", "GET /api/c 返回 500"])
        self.assertEqual(self.verdicts(java, go), ["差异", "两边都没通过，无法比较", "只有一边测了", "一边阻塞，无法比较",
                                                   "两边都失败", "阻塞，未接入或未开放", "差异"])

    def test_report_uses_latest_of_each_side_and_same_env(self):
        with tempfile.TemporaryDirectory() as tmp:
            sides = [side("java", [("S1", "PASS", "x")]), side("go", [("S1", "FAIL", "旧")]),
                     side("go", [("S1", "PASS", "x")], started="2026-12-30 11:00:00"),
                     side("go", [("S1", "FAIL", "别的环境")], started="2026-12-30 12:00:00", env="uat"),
                     side("go", [("S1", "PASS", "x")], title="体育")]
            for i, data in enumerate(sides):
                (Path(tmp) / str(i)).mkdir()
                (Path(tmp) / str(i) / "对比数据.json").write_text(json.dumps(data), encoding="utf-8")
            with redirect_stdout(StringIO()) as out:
                self.assertEqual(TOOL["main"]([], Path(tmp)), 0)
            self.assertIn("汇总：一致 1 项", out.getvalue())
            self.assertIn("只有 go 的结果，没有对比", out.getvalue())
            self.assertEqual(len(list(Path(tmp).glob("差异报告-test-*.md"))), 1)
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(StringIO()):
            self.assertEqual(TOOL["main"]([], Path(tmp)), 1)


class SwitchTest(unittest.TestCase):
    def show(self, backend, config='h5_url_go = "https://go.example.test"\n', env="test"):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "test-env.toml"
            file.write_text('[test]\nh5_url = "https://java.example.test"\n' + config
                            + '[prod]\nproduction = true\nh5_url = "https://p.example.test"\n', encoding="utf-8")
            done = subprocess.run([sys.executable, str(SCRIPTS / "test-env.py"), "show"], cwd=tmp, capture_output=True, encoding="utf-8",
                                  env={**os.environ, "AI_TEST_ENV": env, "AI_TEST_ENV_FILE": str(file),
                                       "AI_TEST_PRODUCTION": "prod", "AI_TEST_BACKEND": backend, "PYTHONUTF8": "1"})
            return done.stdout + done.stderr

    def test_only_go_switches_url(self):
        self.assertIn("\nh5_url = https://go.example.test\n", self.show("go"))
        for backend in ("", "java"):
            self.assertIn("\nh5_url = https://java.example.test\n", self.show(backend))

    def test_rejects_missing_url_typo_and_production(self):
        self.assertIn("还没写 h5_url_go", self.show("go", ""))
        self.assertIn("只能是 java 或 go", self.show("Golang"))
        self.assertIn("不能用于生产", self.show("go", env="prod"))


if __name__ == "__main__":
    unittest.main()
