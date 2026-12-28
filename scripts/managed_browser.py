"""场馆驱动的宿主入口。只使用已经分配给当前 Slack 发起人的原生 Chrome。"""
import json
import os
from pathlib import Path
import subprocess
import sys


MIN_IDLE_MS = 10 * 60_000  # 与场馆等待一次 AI 回复的时限一致
HOST = "caio-test-resources"
ENDPOINT = "CAIO_TEST_BROWSER_ENDPOINT"
INJECTED = (ENDPOINT, "CAIO_TEST_INSTANCE_ID", "CAIO_TEST_BOOT_ID", "CAIO_TEST_OPERATION_TOKEN")


class Unavailable(RuntimeError):
    """只用固定文本，宿主错误可能带有连接地址或凭据。"""


def valid_text(value):
    return isinstance(value, str) and 0 < len(value) <= 256 and value == value.strip() and value.isprintable()


def reference(raw):
    try:
        ref = json.loads(raw)
        actor = ref["actor"]
        if (set(ref) == {"id", "generation", "actor"} and isinstance(actor, dict)
                and {"teamId", "userId"} <= actor.keys() <= {"teamId", "userId", "executionId"}
                and all(valid_text(x) for x in (ref["id"], ref["generation"], *actor.values()))):
            return ref
    except (KeyError, TypeError, ValueError):
        pass
    raise Unavailable("受管浏览器引用不完整，只接受本次事件身份、实例和代次")


def host_query(action, payload):
    try:
        result = subprocess.run([HOST, action, json.dumps(payload)], capture_output=True,
                                check=True, timeout=10, stdin=subprocess.DEVNULL)
        return json.loads(result.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        raise Unavailable(f"宿主 {action} 查询失败或回执无效，禁止改用旧连接") from None


def require_instance(item, ref):
    owner = ref["actor"]["teamId"] + ":" + ref["actor"]["userId"]
    if (not isinstance(item, dict) or item.get("id") != ref["id"]
            or item.get("generation") != ref["generation"] or item.get("use") != owner
            or item.get("state") != "ready" or item.get("kind", "browser") != "browser"
            or item.get("backend", "native") != "native"):
        raise Unavailable("浏览器已关闭、代次不符或没有取得当前发起人的占用")


def remaining_ms(rows, ref):
    matches = [r for r in rows if isinstance(r, dict) and r.get("id") == ref["id"]
               and r.get("generation") == ref["generation"]] if isinstance(rows, list) else []
    if len(matches) != 1:
        raise Unavailable("未能唯一确认本轮浏览器代次，请重新核对分配记录")
    row = matches[0]
    require_instance(row, ref)
    idle = row.get("idle")
    if row.get("operation") is not None or isinstance(idle, dict) and idle.get("status") == "in_use":
        raise Unavailable("该浏览器已有受管操作，不能并发运行")
    if not isinstance(idle, dict) or idle.get("status") != "idle":
        raise Unavailable("浏览器空闲状态未知，停止启动")
    timeout, elapsed = idle.get("idleTimeoutMs"), idle.get("idleMs")
    if type(timeout) is not int or type(elapsed) is not int or elapsed < 0 or timeout <= 0:
        raise Unavailable("浏览器剩余空闲时间未知，停止启动")
    return max(0, timeout - elapsed)


def prepare(child):
    """返回已校验的调度方式。缺少受管上下文时，不默默回退到本机启动。"""
    raw = child.pop("QA_BROWSER_REF", "")
    mode = child.pop("QA_BROWSER_MODE", "")
    child.pop("QA_VENUE_DIRECT_REF", None)
    child.pop("QA_VENUE_EXPECTED_ID", None)
    account = child.get("AI_TEST_ENV_FILE")
    team = child.get("AI_TEST_ACCOUNTS_DIR") or (account and Path(account).expanduser().with_name("base.toml").is_file())
    if not raw and not mode and not team and not any(child.get(k) for k in INJECTED):
        return None
    if any(child.get(k) for k in INJECTED[1:]):
        raise Unavailable("检测到外层受管操作，场馆 start 由脚手架统一调度，请勿嵌套")
    ref = reference(raw)
    mode = mode or "run"
    if mode not in ("run", "direct"):
        raise Unavailable("QA_BROWSER_MODE 只支持 run 和显式 direct")
    remaining = remaining_ms(host_query("lookup", {"actor": ref["actor"]}), ref)
    print(f"[浏览器预检] 距空闲阈值还剩 {remaining // 1000} 秒，模式 {mode}", flush=True)
    if remaining <= MIN_IDLE_MS:
        raise Unavailable("剩余时间不超过 10 分钟，请重新分配空闲余量充足的实例，未启动场景")
    old = child.pop(ENDPOINT, None)
    if mode == "run":
        child["QA_VENUE_EXPECTED_ID"] = ref["id"]
        return ref
    receipt = host_query("connection", ref)
    if not isinstance(receipt, dict):
        raise Unavailable("直连回执无效")
    require_instance(receipt.get("instance"), ref)
    conn = receipt.get("connection")
    if (not isinstance(conn, dict) or conn.get("kind") != "chrome" or not isinstance(conn.get("endpoint"), str)
            or not conn["endpoint"].strip() or (old and old != conn["endpoint"])
            or receipt.get("activityAction") != "touch"):
        raise Unavailable("无法核实直连地址或活动登记能力，未启动场景")
    child[ENDPOINT] = conn["endpoint"]
    child["QA_VENUE_DIRECT_REF"] = json.dumps(ref, separators=(",", ":"))
    return None


def launch(ref, cmd, child, root):
    if ref is None:
        return subprocess.run(cmd, env=child, cwd=root).returncode
    # 只把固定的场馆驱动及参数传给宿主。工作目录和环境由前台进程继承。
    payload = {**ref, "command": sys.executable, "args": [str(Path(__file__).resolve()), *cmd[1:]]}
    try:
        with subprocess.Popen([HOST, "run", json.dumps(payload)], cwd=root, env=child,
                              stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
            tail = b""
            for line in proc.stdout:
                if tail:
                    print(tail.decode("utf-8", "replace").rstrip(), flush=True)
                tail = line
            code = proc.wait()
        receipt = json.loads(tail)
        if type(receipt.get("exitCode")) is int and receipt["exitCode"] == code:
            return code
    except (OSError, ValueError, AttributeError, subprocess.SubprocessError):
        pass
    raise Unavailable("宿主 run 未正常结束或退出回执不一致；仅核对原轮次，不自动重启")


def driver(args):
    """宿主 run 调度的前台进程，直到整轮结束才退出。"""
    expected = os.environ.pop("QA_VENUE_EXPECTED_ID", None)
    if (not expected or expected != os.environ.get("CAIO_TEST_INSTANCE_ID")
            or not all(os.environ.get(k) for k in INJECTED)
            or args[:4] != ["scripts/test-env.py", "run", "node", "node_modules/@playwright/test/cli.js"]):
        print("[阻塞] 未收到同一实例的完整受管运行回执，未启动场景", flush=True)
        return 2
    # 操作凭据只属于宿主驱动，不能传播到业务子进程。
    os.environ.pop("CAIO_TEST_OPERATION_TOKEN", None)
    return subprocess.run([sys.executable, *args]).returncode


if __name__ == "__main__":
    sys.exit(driver(sys.argv[1:]))
