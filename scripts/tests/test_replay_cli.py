"""两个回归入口的离线检查。拦截子进程，不运行环境工具和浏览器。"""
from contextlib import nullcontext, redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from io import StringIO
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import patch


SCRIPTS = Path(__file__).resolve().parents[1]
RUN = datetime.now(timezone(timedelta(hours=8))).strftime("%Y%m%d-01")


class ReplayCliTest(unittest.TestCase):
    def invoke(self, scene, *args, env=None, reject=False):
        script = str(SCRIPTS / f"{scene}-replay.py")
        with (patch("os.environ", env or {}), patch.object(sys, "argv", [script, *args]),
              patch("subprocess.run") as launch, redirect_stdout(StringIO()), redirect_stderr(StringIO())):
            main = runpy.run_path(script)["main"]
            if reject:
                with self.assertRaises(SystemExit) as err:
                    main()
                self.assertEqual(err.exception.code, 2)
                launch.assert_not_called()
                return
            launch.return_value.returncode = 7
            self.assertEqual(main(), 7)
            launch.assert_called_once()
            return launch.call_args.args[0], launch.call_args.kwargs["env"]

    def test_preview_uses_local_playwright_without_accounts(self):
        for scene in ("sports", "venue"):
            for args in ([], ["--preview"]):
                with self.subTest(scene=scene, args=args):
                    stale = {"TESTENV_NAME": "old", "testenv_accounts_cash_user_password": "fixture",
                             "SCENARIO_VENUE_MODE": "new", "SCENARIO_VENUE_SANDBOX": "1",
                             "SCENARIO_SPORTS_MODE": "resume", "SCENARIO_SPORTS_SANDBOX": "1"}
                    cmd, child = self.invoke(scene, *args, env=stale)
                    self.assertEqual(cmd[:3], ["node", "node_modules/@playwright/test/cli.js", "test"])
                    self.assertNotIn("--headed", cmd)
                    self.assertFalse(any(k.upper().startswith("TESTENV_") for k in child))
                    prefix = f"SCENARIO_{scene.upper()}_"
                    self.assertEqual(child[prefix + "MODE"], "preview")
                    self.assertEqual(child[prefix + "SANDBOX"], "0")
                    self.assertEqual([k for k in child if k.endswith("_SANDBOX")], [prefix + "SANDBOX"])

    def test_venue_ai_requires_sandbox_and_drops_stale_env(self):
        script = str(SCRIPTS / "venue-ai.py")

        def invoke(*args, env=None):
            with (patch("os.environ", env or {}), patch.object(sys, "argv", [script, "start", *args]),
                  patch("subprocess.run") as launch,
                  redirect_stdout(StringIO()), redirect_stderr(StringIO())):
                launch.return_value.returncode = 0
                main = runpy.run_path(script)["main"]
                bridge = SCRIPTS / "tests" / "mock-bridge"
                with patch.dict(main.__globals__, {"active_bridge": lambda: bridge, "start_bridge": lambda: bridge,
                                                   "driver_lock": nullcontext}):
                    main()
                return launch.call_args.kwargs["env"]

        child = invoke("--sandbox", "--random", "2", env={"TESTENV_NAME": "old", "SCENARIO_VENUE_ONLY": "OP体育"})
        self.assertEqual((child["SCENARIO_VENUE_AI"], child["SCENARIO_VENUE_RANDOM"], child["SCENARIO_VENUE_ONLY"]), ("new", "2", ""))
        self.assertNotIn("TESTENV_NAME", child)
        self.assertEqual(child["SCENARIO_VENUE_LIMIT"], "20")
        self.assertNotIn("AI_TEST_PRODUCTION", invoke("--sandbox", env={"AI_TEST_PRODUCTION": "uat"}))
        self.assertEqual(invoke("--check", "20261220-120000", env={"ADMIN_MANUAL_CAPTCHA": "1"})["ADMIN_MANUAL_CAPTCHA"], "1")
        real = invoke("--env", "prod", "--production", "--only", "PP电子", "--limit", "5")
        self.assertEqual((real["AI_TEST_PRODUCTION"], real["SCENARIO_VENUE_SANDBOX"], real["SCENARIO_VENUE_LIMIT"]), ("prod", "0", "5"))
        self.assertEqual((real["SCENARIO_VENUE_TYPES"], child["SCENARIO_VENUE_TYPES"]), ("", ""))
        self.assertEqual(invoke("--env", "prod", "--production")["SCENARIO_VENUE_TYPES"], "体育,电竞,彩票,真人,电子")
        self.assertEqual(invoke("--env", "prod", "--production", "--check", "20261220-120000")["SCENARIO_VENUE_TYPES"], "")
        self.assertEqual(invoke("--sandbox", "--types", "电子")["SCENARIO_VENUE_TYPES"], "电子")
        self.assertEqual(invoke("--sandbox", "--only", "PP电子", "--game", "丧尸列车")["SCENARIO_VENUE_GAME"], "丧尸列车")
        self.assertEqual(invoke("--check", "20261220-120000")["SCENARIO_VENUE_SANDBOX"], "0")
        for args, env in (([], {}), (["--check", "20261220-120000", "--sandbox"], {}),
                          (["--sandbox", "--only", "PP电子", "--random", "1"], {}), (["--sandbox", "--limit", "21"], {}),
                          (["--sandbox", "--production"], {}),
                          (["--sandbox", "--types", "棋牌"], {}), (["--sandbox", "--types", "电子", "--only", "PP电子"], {}),
                          (["--sandbox", "--game", "甲"], {}), (["--sandbox", "--only", "PP电子,OP彩票", "--game", "甲"], {})):
            with self.subTest(args=args, env=env), self.assertRaises(SystemExit):
                invoke(*args, env=env)

    def test_preview_keeps_explicit_plan_parameters_even_in_dry_run(self):
        env = {"SCENARIO_DRY_RUN": "1"}
        _, venue = self.invoke("venue", "--only", "PP电子", "--count", "1", "--limit", "4", env=env)
        self.assertEqual(venue["SCENARIO_VENUE_ONLY"], "PP电子")
        self.assertEqual(venue["SCENARIO_VENUE_COUNT"], "1")
        self.assertEqual(venue["SCENARIO_VENUE_LIMIT"], "4")
        _, sports = self.invoke("sports", "--preview", "--amount", "5", env=env)
        self.assertEqual(sports["SCENARIO_SPORTS_AMOUNT"], "5")
        self.assertEqual(sports["SCENARIO_SPORTS_ONLY"], "")
        _, only = self.invoke("sports", "--new", RUN, "--sandbox", "--only", "EB")
        self.assertEqual(only["SCENARIO_SPORTS_ONLY"], "EB")
        for args in (["--check", RUN, "--only", "EB"], ["--resume", RUN, "--sandbox", "--only", "EB"], ["--only", "PP"]):
            self.invoke("sports", *args, reject=True)

    def test_online_modes_use_only_environment_tool_and_current_authorization(self):
        for scene in ("sports", "venue"):
            for mode in ("review", "check", "new", "resume" if scene == "sports" else "date"):
                with self.subTest(scene=scene, mode=mode):
                    submit = mode in ("new", "resume")
                    args = [] if mode == "review" else ["2026-12-16" if mode == "date" else RUN]
                    if submit:
                        args.append("--sandbox")
                    if scene == "venue" and mode == "new":
                        args.append("--fixed")
                    cmd, child = self.invoke(scene, "--" + mode, *args, env={"TESTENV_NAME": "stale"})
                    self.assertEqual(cmd[:3], [sys.executable, "scripts/test-env.py", "run"])
                    self.assertEqual(child["AI_TEST_ENV"], "uat")
                    _, sit = self.invoke(scene, "--env", "test", "--" + mode, *args, env={"AI_TEST_ENV": "uat"})
                    self.assertEqual(sit["AI_TEST_ENV"], "test")
                    self.assertNotIn("TESTENV_NAME", child)
                    prefix = f"SCENARIO_{scene.upper()}_"
                    self.assertEqual(child[prefix + "MODE"], mode)
                    self.assertEqual(child[prefix + "SANDBOX"], "1" if submit else "0")

    def test_wallet_review_requires_its_own_reference(self):
        check = ["--check", RUN]
        wallet = ["--wallet-reviewed", "EB体育"]
        ref = ["--evidence-ref", "QA-123"]
        order = ["--resolve", "1", "--outcome", "not-booked"]
        for args in (check + wallet, wallet + ref, check + ref, check + wallet + ref + order,
                     check + wallet + ["--evidence-ref", "invalid"], check + wallet + ref + ["--ticket", "123456"]):
            with self.subTest(args=args):
                self.invoke("venue", *args, reject=True)
        for operation in (order, wallet):
            _, env = self.invoke("venue", *check, *operation, *ref)
            self.assertEqual(env["SCENARIO_VENUE_REF"], "QA-123")
            self.assertEqual(env["SCENARIO_VENUE_WALLET_REVIEWED"], "EB体育" if operation == wallet else "")
            self.assertEqual(env["SCENARIO_VENUE_SANDBOX"], "0")

    def test_online_guards_run_before_environment_filter(self):
        for scene in ("sports", "venue"):
            for guard in ("SCENARIO_DRY_RUN", "TESTENV_PRODUCTION", "SCENARIO_TRACE"):
                with self.subTest(scene=scene, guard=guard):
                    self.invoke(scene, "--review", env={guard: "true" if guard == "TESTENV_PRODUCTION" else "1"},
                                reject=True)
            self.invoke(scene, "--new", RUN, reject=True)
            self.invoke(scene, "--preview", "--sandbox", reject=True)
            self.invoke(scene, "--check", RUN, "--sandbox", reject=True)
        self.invoke("sports", "--resume", RUN, reject=True)

    def test_sports_production_is_explicit_and_front_only(self):
        _, env = self.invoke("sports", "--env", "prod", "--production", "--new", RUN)
        self.assertEqual((env["AI_TEST_ENV"], env["AI_TEST_PRODUCTION"], env["SCENARIO_SPORTS_SANDBOX"]), ("prod", "prod", "0"))
        self.assertEqual(self.invoke("sports", "--env", "prod", "--production", "--review")[1]["AI_TEST_PRODUCTION"], "prod")
        for args in (["--production"], ["--production", "--check", RUN], ["--production", "--resume", RUN],
                     ["--production", "--sandbox", "--new", RUN]):
            with self.subTest(args=args):
                self.invoke("sports", *args, reject=True)
        # 没写 --production 时，外面残留的放行变量不能带进去
        self.assertNotIn("AI_TEST_PRODUCTION", self.invoke("sports", "--new", RUN, "--sandbox", env={"AI_TEST_PRODUCTION": "uat"})[1])

    def test_fixed_venue_script_needs_explicit_choice(self):
        self.invoke("venue", "--new", RUN, "--sandbox", reject=True)
        self.invoke("venue", "--check", RUN, "--fixed", reject=True)


if __name__ == "__main__":
    unittest.main()
