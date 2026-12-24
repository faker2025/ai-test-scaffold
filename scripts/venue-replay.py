"""娱乐场馆的命令行入口。只向本次 Playwright 子进程传递本轮参数。"""
import argparse
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parent.parent
SPEC = "scenarios/娱乐场馆游戏投注与资金对账/scenario.spec.ts"
SHANGHAI = timezone(timedelta(hours=8))


def main():
    parser = argparse.ArgumentParser(description="娱乐场馆。默认预演，不登录。")
    parser.add_argument("--env", default="uat", metavar="环境键", help="test-env.toml 里的测试环境，默认 uat，SIT 为 test")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--new", metavar="YYYYMMDD-NN", help="仅本轮新建测试订单，须加 --sandbox")
    mode.add_argument("--check", metavar="YYYYMMDD-NN", help="查本机已有轮次，钱包待核时登录前台，把场馆余额回收后核对，差异写入执行记录")
    mode.add_argument("--review", nargs="?", const="today", metavar="YYYY-MM-DD", help="只读复核双端登录、开关、钱包及后台，默认今天")
    mode.add_argument("--date", metavar="YYYY-MM-DD", help="按北京时间只查后台，不归因历史订单")
    mode.add_argument("--preview", action="store_true", help="离线检查计划")
    parser.add_argument("--only", help="中文场馆名，多个用英文逗号分隔")
    parser.add_argument("--count", choices=["1", "2"], default="2")
    parser.add_argument("--limit", type=int, choices=range(1, 11), default=10)
    parser.add_argument("--sandbox", action="store_true", help="确认本轮使用模拟额度，准许转入和下注")
    parser.add_argument("--fixed", action="store_true", help="仅限 --new，发起人明确说了「固定脚本」才能加")
    parser.add_argument("--prepare", action="store_true", help="仅限 --new，自动转入并验证选场或选桌后离场，不提交")
    parser.add_argument("--h40", action="store_true", help="仅额外允许 EB 真人第二笔 H40 闲 20")
    parser.add_argument("--eb-reviewed", action="store_true", help="已核对 EB 体育历史未决记录，授权本轮新赛事")
    parser.add_argument("--wallet-reviewed", metavar="场馆名", help="人工核清原钱包后与 --check、--evidence-ref 一起登记")
    parser.add_argument("--resolve", type=int, metavar="流水序号", help="仅限 --check，人工核对后结案一笔待核流水，序号从 1 开始")
    parser.add_argument("--outcome", choices=["booked", "not-booked"], help="人工确认已入账或未入账")
    parser.add_argument("--evidence-ref", metavar="QA-123", help="脱敏复核单编号，不填会员、完整注单号或密钥")
    parser.add_argument("--ticket", metavar="尾6位", help="已入账时提供后台注单尾六位")
    parser.add_argument("--issue", metavar="期号", help="确认彩票已入账时补充期号")
    parser.add_argument("--headless", action="store_true", help="后台无窗口运行")
    args = parser.parse_args()
    if args.prepare and (not args.new or not args.only or args.h40):
        parser.error("--prepare 须指定 --new、--sandbox、--only，且不能指定 --h40")
    if bool(args.new) != args.sandbox:
        parser.error("新轮次和 --sandbox 必须一起指定")
    if args.new and not args.fixed:
        parser.error("这是固定脚本，不是默认的场馆投注。请改用 AI 随机试玩：python scripts/venue-ai.py start --sandbox。"
                     "只有发起人的消息里写了「固定脚本」，才加 --fixed 重新运行，不要自行添加")
    if args.fixed and not args.new:
        parser.error("--fixed 只能和 --new 一起使用")
    if args.new and not args.new.startswith(datetime.now(SHANGHAI).strftime("%Y%m%d-")):
        parser.error("新一轮请使用今天的北京时间日期和未用过的序号")
    if args.evidence_ref is not None and not re.fullmatch(r"[A-Z][A-Z0-9]{1,9}-[0-9]{1,8}", args.evidence_ref):
        parser.error("--evidence-ref 必须是脱敏复核单编号，如 QA-123")
    if args.wallet_reviewed is not None:
        if not args.check or not args.wallet_reviewed.strip() or not args.evidence_ref:
            parser.error("--wallet-reviewed 需同时提供 --check 和 --evidence-ref")
        if any(value is not None for value in (args.resolve, args.outcome, args.ticket, args.issue)):
            parser.error("请先结案，再单独核对钱包")
    elif any(value is not None for value in (args.resolve, args.outcome, args.evidence_ref, args.ticket, args.issue)):
        if not args.check or not args.resolve or args.resolve < 1 or not args.outcome or not args.evidence_ref:
            parser.error("人工结案需同时提供 --check、--resolve 正序号、--outcome 和 --evidence-ref")
        if (args.outcome == "booked") != bool(args.ticket) or (args.issue and args.outcome != "booked"):
            parser.error("仅已入账时须提供 --ticket 尾六位，彩票另需 --issue")
    if args.check and args.only:
        parser.error("按轮次核对时从原流水恢复完整范围，不传 --only")
    if (args.date or args.check or args.review) and (args.h40 or args.eb_reviewed):
        parser.error("只查单时不要填写投注授权")
    action = "new" if args.new else "check" if args.check else "date" if args.date else "review" if args.review else "preview"
    if os.getenv("SCENARIO_TRACE", "") not in ("", "0"):
        parser.error("娱乐场馆场景禁止记录 trace")
    if action != "preview" and (os.getenv("SCENARIO_DRY_RUN", "") not in ("", "0")
                                or os.getenv("TESTENV_PRODUCTION", "") not in ("", "false")):
        parser.error("预演限制或生产环境标记与在线运行冲突")
    # 先检查保护标记，再隔离旧环境，防止沿用其他场景的账号和授权。
    child = {k: v for k, v in os.environ.items()
             if not k.upper().startswith(("TESTENV_", "SCENARIO_VENUE_", "SCENARIO_SPORTS_"))}
    child.update({
        "AI_TEST_ENV": args.env,
        "SCENARIO_TRACE": "0",
        "SCENARIO_VENUE_MODE": action,
        "SCENARIO_VENUE_PREPARE": "1" if args.prepare else "0",
        "SCENARIO_VENUE_RUN": args.new or args.check or args.date or (args.review if args.review != "today" else "") or "",
        "SCENARIO_VENUE_ONLY": args.only if args.only is not None else "*",
        "SCENARIO_VENUE_COUNT": args.count,
        "SCENARIO_VENUE_LIMIT": str(args.limit),
        "SCENARIO_VENUE_SANDBOX": "1" if args.sandbox else "0",
        "SCENARIO_VENUE_H40": "1" if args.h40 else "0",
        "SCENARIO_VENUE_EB_REVIEWED": "1" if args.eb_reviewed else "0",
        "SCENARIO_VENUE_WALLET_REVIEWED": args.wallet_reviewed or "",
        "SCENARIO_VENUE_RESOLVE": str(args.resolve or ""),
        "SCENARIO_VENUE_OUTCOME": args.outcome or "",
        "SCENARIO_VENUE_REF": args.evidence_ref or "",
        "SCENARIO_VENUE_TICKET": args.ticket or "",
        "SCENARIO_VENUE_ISSUE": args.issue or "",
        "PYTHONUTF8": "1",
    })
    # 为每次运行单独留目录，保留旧轮次的 Playwright 结果。
    output = ".playwright-mcp/venue-results/" + uuid.uuid4().hex
    cmd = ["node", "node_modules/@playwright/test/cli.js", "test", "--config", "scenarios/playwright.config.ts",
           SPEC, "--project=h5", "--workers=1", "--retries=0", "--output", output]
    if action != "preview":
        cmd = [sys.executable, "scripts/test-env.py", "run", *cmd]
        if not args.headless:
            cmd.append("--headed")
    return subprocess.run(cmd, env=child, cwd=ROOT).returncode


if __name__ == "__main__":
    sys.exit(main())
