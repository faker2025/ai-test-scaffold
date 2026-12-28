"""离线复现旧实例超时，所有宿主、浏览器和场景进程都使用替身。"""
from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import unittest
import uuid
from unittest.mock import patch

from scripts import managed_browser as hub

ROOT = Path(__file__).resolve().parents[2]
REF = {"actor": {"teamId": "team", "userId": "user"}, "id": "demo", "generation": "a"}
CMD = [sys.executable, "scripts/test-env.py", "run", "node", "node_modules/@playwright/test/cli.js", "test"]


def snapshot(**updates):
    return dict({"id": "demo", "generation": "a", "state": "ready", "use": "team:user",
                 "idle": {"idleTimeoutMs": 3600000, "idleMs": 12000, "status": "idle"}}, **updates)


class ManagedBrowserTest(unittest.TestCase):
    def setUp(self):
        self.child = {"QA_BROWSER_REF": json.dumps(REF)}
        self.cli = ROOT / "scripts" / "venue-ai.py"
        self.entry = runpy.run_path(str(self.cli))["main"].__globals__
        self.bridge = ROOT / ".playwright-mcp" / "managed-tests" / uuid.uuid4().hex
        self.entry["BRIDGE"] = self.bridge

    def test_last_management_event_does_not_reset_idle_counter(self):
        rows = [snapshot(lastActivityAt=999999, idle={"status": "idle", "idleMs": 3396072,
                                                     "idleTimeoutMs": 3600000})]
        self.assertEqual(hub.remaining_ms(rows, REF), 203928)
        with patch.object(hub, "host_query", return_value=rows) as query:
            with self.assertRaisesRegex(hub.Unavailable, "10 分钟"):
                hub.prepare(self.child)
            query.assert_called_once_with("lookup", {"actor": REF["actor"]})

    def test_stale_wrong_owner_duplicate_or_in_use_blocks(self):
        for rows in ([], [snapshot(generation="b")], [snapshot(), snapshot()], [snapshot(use=None)],
                     [snapshot(use="team:else")], [snapshot(state="closed")], [snapshot(kind="android")],
                     [snapshot(operation={"pid": 123})], [snapshot(idle={"status": "in_use"})],
                     [snapshot(idle={"status": "unknown"})]):
            with self.subTest(rows=rows), self.assertRaises(hub.Unavailable):
                hub.remaining_ms(rows, REF)

    def test_clock_missing_invalid_or_too_short(self):
        for elapsed in (None, False, -1, "1", 3000000, 3600001):
            rows = [snapshot(idle={"status": "idle", "idleMs": elapsed, "idleTimeoutMs": 3600000})]
            with patch.object(hub, "host_query", return_value=rows), self.assertRaises(hub.Unavailable):
                hub.prepare(dict(self.child))

    def test_local_unchanged_bare_endpoint_and_nested_run_rejected(self):
        self.assertIsNone(hub.prepare({}))
        for child in ({hub.ENDPOINT: "old"}, {"AI_TEST_ACCOUNTS_DIR": "team"},
                      {**self.child, "CAIO_TEST_OPERATION_TOKEN": "dummy"},
                      {"QA_BROWSER_REF": "[]"}, {"QA_BROWSER_REF": "not-json"}):
            with self.assertRaises(hub.Unavailable):
                hub.prepare(child)

    def test_direct_mode_uses_only_the_verified_endpoint_and_ref(self):
        receipt = {"instance": snapshot(), "activityAction": "touch",
                   "connection": {"kind": "chrome", "endpoint": "mock-connection"}}
        self.child["QA_BROWSER_MODE"] = "direct"
        for wrong in ({"instance": snapshot(generation="b")}, {"activityAction": "none"}, {"connection": None}):
            with patch.object(hub, "host_query", side_effect=[[snapshot()], {**receipt, **wrong}]):
                with self.assertRaises(hub.Unavailable):
                    hub.prepare(dict(self.child))
        with patch.object(hub, "host_query", side_effect=[[snapshot()], receipt]):
            with self.assertRaises(hub.Unavailable):
                hub.prepare({**self.child, hub.ENDPOINT: "stale"})
        with patch.object(hub, "host_query", side_effect=[[snapshot()], receipt]):
            self.assertIsNone(hub.prepare(self.child))
        self.assertEqual(json.loads(self.child["QA_VENUE_DIRECT_REF"]), REF)
        self.assertEqual(self.child[hub.ENDPOINT], "mock-connection")

    def test_run_uses_host_foreground_and_preserves_exit_code(self):
        self.child[hub.ENDPOINT] = "stale"
        with patch.object(hub, "host_query", return_value=[snapshot()]):
            ref = hub.prepare(self.child)
        self.assertEqual(ref, REF)
        self.assertNotIn(hub.ENDPOINT, self.child)
        self.assertNotIn("QA_VENUE_DIRECT_REF", self.child)
        with patch("subprocess.Popen") as popen:
            proc = popen.return_value.__enter__.return_value
            proc.stdout = io.BytesIO(b'progress\n{"exitCode":7}\n')
            proc.wait.return_value = 7
            self.assertEqual(hub.launch(ref, CMD, self.child, ROOT), 7)
            command = popen.call_args.args[0]
            self.assertEqual(command[:2], ["caio-test-resources", "run"])
            data = json.loads(command[2])
            self.assertEqual(data["command"], sys.executable)
            self.assertEqual(data["args"][1:], CMD[1:])
            self.assertEqual(data["generation"], REF["generation"])
            self.assertNotIn("env", data)
            self.assertEqual(popen.call_args.kwargs["cwd"], ROOT)
            proc.wait.assert_called_once()

    def test_run_does_not_fallback_or_retry_on_missing_or_conflicting_receipt(self):
        for tail in (b'', b'failed', b'{"exitCode":2}\n', b'{"exitCode":false}\n'):
            with patch("subprocess.Popen") as popen, patch("subprocess.run") as direct:
                proc = popen.return_value.__enter__.return_value
                proc.stdout = io.BytesIO(tail)
                proc.wait.return_value = 0
                with self.assertRaises(hub.Unavailable):
                    hub.launch(REF, CMD, self.child, ROOT)
                popen.assert_called_once()
                direct.assert_not_called()

    def test_offline_host_waits_for_real_driver_process_and_returns_its_status(self):
        # 仅在独立目录运行两个替身。仓库的环境加载器、浏览器和真实宿主均不启动。
        root = self.bridge
        (root / "scripts").mkdir(parents=True)
        (root / "run").write_text("""
import json, os, subprocess, sys
req = json.loads(sys.argv[1])
assert os.path.isabs(req['command'])
os.environ.update(CAIO_TEST_INSTANCE_ID=req['id'], CAIO_TEST_OPERATION_TOKEN='mock',
                  CAIO_TEST_BOOT_ID='mock-boot', CAIO_TEST_BROWSER_ENDPOINT='mock-browser')
rc = subprocess.run([req['command'], *req['args']]).returncode
print(json.dumps({'exitCode':rc}))
sys.exit(rc)
""", encoding="utf-8")
        (root / "scripts" / "test-env.py").write_text("""
import os, sys
assert os.environ['CAIO_TEST_BROWSER_ENDPOINT'] == 'mock-browser'
assert 'CAIO_TEST_OPERATION_TOKEN' not in os.environ
assert sys.argv[1:] == ['run', 'node', 'node_modules/@playwright/test/cli.js', 'test']
print('driver-finished', flush=True)
sys.exit(7)
""", encoding="utf-8")
        child = {k: v for k, v in os.environ.items() if k.upper() in ("PATH", "SYSTEMROOT", "HOME", "TEMP", "TMP")}
        child["QA_VENUE_EXPECTED_ID"] = REF["id"]
        out = io.StringIO()
        with patch.object(hub, "HOST", sys.executable), redirect_stdout(out):
            self.assertEqual(hub.launch(REF, CMD, child, root), 7)
        self.assertEqual(out.getvalue().strip(), "driver-finished")

    def test_driver_requires_matching_host_receipt(self):
        assigned = {**dict.fromkeys(hub.INJECTED, "demo"), "QA_VENUE_EXPECTED_ID": "demo"}
        for removal in (*hub.INJECTED, "QA_VENUE_EXPECTED_ID"):
            with patch.dict(os.environ, assigned, clear=True), patch("subprocess.run") as run:
                os.environ.pop(removal)
                self.assertEqual(hub.driver(CMD[1:]), 2)
                run.assert_not_called()
        with patch.dict(os.environ, assigned, clear=True), patch("subprocess.run") as run:
            os.environ["CAIO_TEST_INSTANCE_ID"] = "other"
            self.assertEqual(hub.driver(CMD[1:]), 2)
            run.assert_not_called()
        with patch.dict(os.environ, assigned, clear=True), patch("subprocess.run") as run:
            run.return_value.returncode = 6
            self.assertEqual(hub.driver(CMD[1:]), 6)
            run.assert_called_once_with(CMD)
            self.assertNotIn("CAIO_TEST_OPERATION_TOKEN", os.environ)

    def test_host_error_never_echoes_diagnostics(self):
        with patch("subprocess.run", side_effect=subprocess.CalledProcessError(1, "private-detail")):
            with self.assertRaises(hub.Unavailable) as caught:
                hub.prepare(self.child)
            self.assertNotIn("private-detail", str(caught.exception))

    def test_blocked_start_keeps_previous_bridge_and_never_launches(self):
        with (patch.dict(os.environ, self.child, clear=True), patch.object(sys, "argv", [str(self.cli), "start", "--sandbox"]),
              patch.object(hub, "host_query", return_value=[]), patch.object(hub, "launch") as launch,
              redirect_stdout(io.StringIO())):
            old = self.entry["start_bridge"]()
            self.assertEqual(self.entry["main"](), 2)
            self.assertEqual(self.entry["active_bridge"](), old)
            launch.assert_not_called()

    def test_competing_start_and_early_heartbeat_do_not_change_pointer(self):
        old = self.entry["start_bridge"]()
        with self.entry["driver_lock"]():
            with self.assertRaises(hub.Unavailable), self.entry["driver_lock"]():
                self.fail("并发启动不应进入临界区")
        (old / "alive").touch()
        with (patch.object(sys, "argv", [str(self.cli), "start", "--sandbox"]), patch.object(hub, "launch") as launch,
              redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit)):
            self.entry["main"]()
        self.assertEqual(self.entry["active_bridge"](), old)
        launch.assert_not_called()

    def test_rejected_driver_terminates_next_and_blocks_late_input(self):
        with (patch.object(sys, "argv", [str(self.cli), "start", "--sandbox"]),
              patch.dict(os.environ, {}, clear=True), redirect_stdout(io.StringIO()),
              patch.object(hub, "launch", side_effect=hub.Unavailable("host rejected"))):
            self.assertEqual(self.entry["main"](), 2)
        current = self.entry["active_bridge"]()
        text, done = self.entry["wait_next"](current, 0, patience=0)
        self.assertTrue(done)
        self.assertIn("[中断]", text)
        with self.assertRaises(ValueError):
            self.entry["act"](current, '{"do":"wait","seconds":1}')
        (current / "state.json").write_text(json.dumps({"kind": "done", "text": "REPORT", "turn": 1}))
        self.assertIn("REPORT", self.entry["wait_next"](current, 0, patience=0)[0])


if __name__ == "__main__":
    unittest.main()
