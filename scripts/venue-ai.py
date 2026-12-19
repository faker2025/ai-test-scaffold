"""娱乐场馆 AI 随机试玩。start 在后台运行浏览器，next 看当前画面，act 执行一步。"""
import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parent.parent
TYPES = "体育,电竞,彩票,真人,电子"
SPEC = "scenarios/娱乐场馆游戏投注与资金对账/ai.spec.ts"
BRIDGE = ROOT / ".playwright-mcp/venue-ai"
SHANGHAI = timezone(timedelta(hours=8))


def read_state(bridge):
    try:
        return json.loads((bridge / "state.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):  # 还没写出，或正在替换
        return None


def wait_next(bridge, after, patience=100, stale=60):
    """等脚本给出下一步。返回要显示的文字和是否结束。"""
    end = time.time() + patience
    while True:
        state = read_state(bridge)
        if state and (state["turn"] > after or state["kind"] == "done"):
            (bridge / "seen").write_text(str(state["turn"]), encoding="utf-8")
            tail = {"turn": "\n\n[轮到你] 看截图后运行 act",
                    "note": "\n\n[继续] 把上面这行转告发起人，然后运行 next",
                    "done": "\n\n[结束] 把最终报告发给发起人"}[state["kind"]]
            return state["text"] + tail, state["kind"] == "done"
        alive = bridge / "alive"
        if alive.exists() and time.time() - alive.stat().st_mtime > stale:
            return "[中断] 脚本已经停止，没有最终报告。把最后一步的内容和 start 的输出告诉发起人，再用 start --check 查后台", True
        if time.time() >= end:
            last = f"\n目前进展（已报过的不用重复发，被问到时照这个回答）：\n{state['text']}" if state and state["kind"] == "note" else ""
            return ("[等待] 脚本仍在运行，请再运行 next" + last if alive.exists()
                    else "[等待] 脚本还没启动。再运行 next，仍然这样就看 start 的输出"), False
        time.sleep(0.3)


def seen(bridge):
    try:
        return int((bridge / "seen").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return 0


def act(bridge, text):
    action = json.loads(text)
    state = read_state(bridge)
    if not isinstance(action, dict) or "do" not in action:
        raise ValueError('动作须为 JSON 对象，如 {"do":"tap","x":100,"y":200}')
    if not state or state["kind"] != "turn" or state["turn"] != seen(bridge):
        raise ValueError("现在不该操作，请先运行 next")
    answer = bridge / f"answer-{state['turn']}.json"
    if answer.exists():
        raise ValueError("这一步已经回答过，请运行 next")
    temp = answer.with_suffix(".tmp")
    temp.write_text(json.dumps(action, ensure_ascii=False), encoding="utf-8")
    temp.replace(answer)
    return state["turn"]


def start(args, parser):
    if args.sandbox and (args.check or args.production) or not (args.sandbox or args.check or args.production):
        parser.error("新一轮在测试环境加 --sandbox，在生产加 --production。--check 只查后台，不加 --sandbox")
    if sum(map(bool, (args.only, args.random, args.types))) > 1:
        parser.error("--only、--random 和 --types 只能选一个")
    types = args.types or ("" if args.check or args.only or args.random or not args.production else TYPES)
    if types and not set(types.split(",")) <= set(TYPES.split(",")):
        parser.error(f"--types 只能是 {TYPES}")
    if args.game and (not args.only or "," in args.only):
        parser.error("--game 要和 --only 一起用，并且只写一个场馆")
    if os.getenv("SCENARIO_TRACE", "") not in ("", "0") or os.getenv("SCENARIO_DRY_RUN", "") not in ("", "0"):
        parser.error("不支持预演或 trace")
    state = read_state(BRIDGE)
    alive = BRIDGE / "alive"
    if state and state["kind"] != "done" and alive.exists() and time.time() - alive.stat().st_mtime < 60:
        parser.error("这个工作目录还有一轮在跑，请先用 next 跑完")
    shutil.rmtree(BRIDGE, ignore_errors=True)  # 避免 next 读到上一轮的报告
    run = args.check or datetime.now(SHANGHAI).strftime("%Y%m%d-%H%M%S")
    child = {k: v for k, v in os.environ.items()
             if k.upper() != "AI_TEST_PRODUCTION" and not k.upper().startswith(("TESTENV_", "SCENARIO_VENUE_", "SCENARIO_SPORTS_"))}
    child.update({
        "AI_TEST_ENV": args.env, "SCENARIO_TRACE": "0", "PYTHONUTF8": "1",
        "SCENARIO_VENUE_AI": "check" if args.check else "new", "SCENARIO_VENUE_RUN": run,
        "SCENARIO_VENUE_ONLY": args.only or "", "SCENARIO_VENUE_RANDOM": str(args.random or ""),
        "SCENARIO_VENUE_TYPES": types, "SCENARIO_VENUE_GAME": args.game or "",
        "SCENARIO_VENUE_SKIP": args.skip or "", "SCENARIO_VENUE_COUNT": str(args.count),
        "SCENARIO_VENUE_LIMIT": str(args.limit), "SCENARIO_VENUE_SANDBOX": "1" if args.sandbox else "0",
        "SCENARIO_VENUE_EB_REVIEWED": "1" if args.eb_reviewed else "0",
        "SCENARIO_VENUE_BRIDGE": str(BRIDGE),
    })
    if args.production:
        child["AI_TEST_PRODUCTION"] = args.env
    print(f"轮次 {run}", flush=True)
    cmd = [sys.executable, "scripts/test-env.py", "run", "node", "node_modules/@playwright/test/cli.js", "test",
           "--config", "scenarios/playwright.config.ts", SPEC, "--project=h5", "--workers=1", "--retries=0",
           "--output", ".playwright-mcp/venue-results/" + uuid.uuid4().hex]
    if not args.headless:
        cmd.append("--headed")
    return subprocess.run(cmd, env=child, cwd=ROOT).returncode


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    begin = sub.add_parser("start", help="启动一轮，放到后台运行")
    begin.add_argument("--env", default="uat", metavar="环境键")
    begin.add_argument("--sandbox", action="store_true", help="确认使用模拟额度，准许转入和下注")
    begin.add_argument("--production", action="store_true", help="在标记 production = true 的环境运行，确认使用生产测试会员和测试资金")
    begin.add_argument("--only", help="中文场馆名，多个用英文逗号分隔。不写时，测试环境测全部，生产按五个类型各随机一个")
    begin.add_argument("--types", help="每个类型随机抽一个场馆，用英文逗号分隔，可选 " + TYPES)
    begin.add_argument("--game", help="只玩这个游戏或比赛，要和 --only 一起用")
    begin.add_argument("--random", type=int, choices=range(1, 8), metavar="N", help="随机抽 N 个场馆")
    begin.add_argument("--skip", help="不抽这些游戏或场馆，多个用英文逗号分隔")
    begin.add_argument("--count", type=int, choices=(1, 2), default=1, help="每个场馆投几笔")
    begin.add_argument("--limit", type=int, choices=range(1, 21), default=20, metavar="1-20", help="单笔上限，有的游戏最低要 20 元")
    begin.add_argument("--eb-reviewed", action="store_true", help="已核对 EB 体育历史未决记录，本轮可以测")
    begin.add_argument("--check", metavar="轮次", help="只登录后台，重新核对这一轮")
    begin.add_argument("--headless", action="store_true")
    sub.add_parser("next", help="等待并显示当前一步")
    step = sub.add_parser("act", help="执行一步并等下一步")
    step.add_argument("action", nargs="?", help='JSON，如 {"do":"tap","x":100,"y":200}。不写则从标准输入读取')
    args = parser.parse_args()
    if args.command == "start":
        return start(args, parser)
    turn = seen(BRIDGE)
    if args.command == "act":
        try:
            turn = act(BRIDGE, args.action or sys.stdin.read())
        except ValueError as error:
            print(f"[没有执行] {error}")
            return 2
    elif (state := read_state(BRIDGE)) and state["kind"] == "turn" and not (BRIDGE / f"answer-{state['turn']}.json").exists():
        turn = state["turn"] - 1  # 还没回答的一步可以重看
    text, _ = wait_next(BRIDGE, turn)
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
