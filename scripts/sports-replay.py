"""体育 Tab 独立入口。预演不读取测试账号，在线模式只使用本次指定环境的配置。"""
import argparse
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parent.parent
SPEC = "scenarios/体育单关串关与资金对账/scenario.spec.ts"
SHANGHAI = timezone(timedelta(hours=8))


def main():
    parser = argparse.ArgumentParser(description="体育 Tab 单关和 2 串 1，默认离线预演。", allow_abbrev=False)
    parser.add_argument("--env", default="uat", metavar="环境键", help="test-env.toml 里的环境，默认 uat，SIT 为 test")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--preview", action="store_true", help="仅离线检查计划")
    modes.add_argument("--review", action="store_true", help="双端预检，停在提交前，后台只读")
    modes.add_argument("--check", metavar="YYYYMMDD-NN", help="仅在后台核对原轮次，不补投")
    modes.add_argument("--new", metavar="YYYYMMDD-NN", help="当天新轮次，须同时指定 --sandbox")
    modes.add_argument("--resume", metavar="YYYYMMDD-NN", help="先核对已扣款的原单，再仅执行当天未尝试的票型，须 --sandbox")
    parser.add_argument("--sandbox", action="store_true", help="确认本轮只用已授权的模拟额度")
    parser.add_argument("--production", action="store_true",
                        help="在标记 production = true 的环境运行，确认使用生产测试会员和测试资金，不登录后台，只配合 --new 或 --review")
    parser.add_argument("--amount", choices=[str(i) for i in range(1, 11)], metavar="1-10",
                        help="每张总额，默认 10，2 串 1 也只计一张")
    parser.add_argument("--only", choices=["OP", "EB"], help="只投一家，默认 OP、EB 都投。查单和续跑沿用原轮次")
    parser.add_argument("--reviewed", metavar="QA-123", help="人工已复核原注单及钱包的证据编号，仅配合 --check")
    parser.add_argument("--headless", action="store_true", help="无头运行")
    args = parser.parse_args()
    mode = next((name for name in ("new", "check", "resume") if getattr(args, name) is not None),
                "review" if args.review else "preview")
    run = args.new or args.check or args.resume or ""
    if args.production and (args.sandbox or mode not in ("new", "review")):
        parser.error("--production 只配合 --new 或 --review，不加 --sandbox。生产不登录后台，不支持 --check 和 --resume")
    if (mode in ("new", "resume")) != (args.sandbox or args.production and mode == "new"):
        parser.error("--new 或 --resume 必须搭配 --sandbox，生产的 --new 搭配 --production，其他模式禁止提交")
    if mode in ("new", "check", "resume"):
        if not re.fullmatch(r"[0-9]{8}-(?!00)[0-9]{2}", run):
            parser.error("轮次格式应为 YYYYMMDD-NN，序号为 01 至 99")
        try:
            day = datetime.strptime(run[:8], "%Y%m%d").date()
        except ValueError:
            parser.error("轮次日期无效")
        today = datetime.now(SHANGHAI).date()
        if day > today or (mode != "check" and day != today):
            parser.error("新轮次只允许北京时间当天，旧单请用 --check，不能指定未来日期")
    if mode == "check" and args.amount is not None:
        parser.error("--check 从原流水读取金额，禁止传入 --amount")
    if args.only and mode in ("check", "resume"):
        parser.error("--check 和 --resume 沿用原轮次的场馆，不能传 --only")
    if args.reviewed is not None and (mode != "check" or not re.fullmatch(r"[A-Z][A-Z0-9]{1,9}-[0-9]{1,8}", args.reviewed)):
        parser.error("--reviewed 仅限 --check，需提供脱敏证据编号，如 QA-123")
    if os.getenv("SCENARIO_TRACE", "") not in ("", "0"):
        parser.error("体育场景禁止记录 trace")
    if mode != "preview" and (os.getenv("SCENARIO_DRY_RUN", "") not in ("", "0")
                              or os.getenv("TESTENV_PRODUCTION", "") not in ("", "false")):
        parser.error("预演限制或生产环境标记与在线运行冲突")

    # 不沿用上一轮注入的账号、场馆、操作模式及授权。
    child = {k: v for k, v in os.environ.items()
             if k.upper() != "AI_TEST_PRODUCTION" and not k.upper().startswith(("TESTENV_", "SCENARIO_VENUE_", "SCENARIO_SPORTS_"))}
    child.update(AI_TEST_ENV=args.env, PYTHONUTF8="1", SCENARIO_TRACE="0",
                 SCENARIO_SPORTS_MODE=mode, SCENARIO_SPORTS_RUN=run,
                 SCENARIO_SPORTS_SANDBOX="1" if args.sandbox else "0",
                 SCENARIO_SPORTS_REVIEWED=args.reviewed or "", SCENARIO_SPORTS_ONLY=args.only or "")
    if args.production:
        child["AI_TEST_PRODUCTION"] = args.env
    if args.amount is not None:
        child["SCENARIO_SPORTS_AMOUNT"] = args.amount
    output = ".playwright-mcp/sports-results/" + uuid.uuid4().hex
    cmd = ["node", "node_modules/@playwright/test/cli.js", "test", "--config", "scenarios/playwright.config.ts",
           SPEC, "--project=h5", "--workers=1", "--retries=0", "--output", output]
    if mode != "preview":
        cmd = [sys.executable, "scripts/test-env.py", "run", *cmd]
        if not args.headless:
            cmd.append("--headed")
    print("体育场景结果目录", output, flush=True)
    return subprocess.run(cmd, cwd=ROOT, env=child).returncode


if __name__ == "__main__":
    sys.exit(main())
