#!/usr/bin/env python3
"""对比同一场景最近一次 Java 和 Go 的结果，生成差异报告。只读本机结果，不访问网站。

  python scripts/compare-backends.py [--env test]

先分别用 AI_TEST_BACKEND=java 和 AI_TEST_BACKEND=go 跑同一场景、同样的参数。
"""
import argparse
from datetime import datetime
from decimal import Decimal
import json
from pathlib import Path
import re
import sys

REPORTS = Path(__file__).resolve().parent.parent / ".playwright-mcp" / "reports"


def plain(text, account):
    """去掉两边本来就不同的内容：账号、时间、单号。余额只比变化多少。"""
    if account:
        text = text.replace(account, "<账号>")
    text = re.sub(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d", "<时间>", text)
    text = re.sub(r"(\d+(?:\.\d+)?) → (\d+(?:\.\d+)?)", lambda m: f"变化 {(Decimal(m[2]) - Decimal(m[1])).normalize():f}", text)
    return re.sub(r"\d{9,}", "<单号>", text)


def compare(java, go):
    """返回 [(步骤, Java, Go, 结论)]。"""
    left, right = ({r["id"]: r for r in side["rows"]} for side in (java, go))
    out = []
    for key in dict.fromkeys([*left, *right]):
        a, b = left.get(key), right.get(key)
        name = " ".join(filter(None, (key, (a or b)["name"])))
        cells = [f"{r['status']}：{r['actual']}" if r else "没有这一步" for r in (a, b)]
        if not a or not b:
            verdict = "只有一边测了"
        elif a["status"] != b["status"] and "BLOCKED" in (a["status"], b["status"]):
            verdict = "一边阻塞，无法比较"
        elif a["status"] != b["status"]:
            verdict = "差异"
        elif a["status"] != "PASS":
            verdict = "两边都没通过，无法比较"
        elif plain(a["actual"], java.get("account")) != plain(b["actual"], go.get("account")):
            verdict = "内容不同，需人工核对"
        else:
            verdict = "一致"
        out.append((name, *cells, verdict))
    for line in dict.fromkeys([*java["api"], *go["api"]]):
        a, b = line in java["api"], line in go["api"]
        out.append((f"接口 {line}", *("失败" if x else "没有出现" for x in (a, b)), "两边都失败" if a and b else "阻塞，未接入或未开放" if line.endswith("返回 404") else "差异"))
    return out


def render(java, go):
    cell = lambda s: s.replace("|", "\\|").replace("\n", "<br>")
    lines = [f"## {go['title']}", ""]
    for label, side in (("Java", java), ("Go", go)):
        lines.append(f"- {label}：{side['result']}，{side['started']}，模式 {side.get('mode') or '未知'}，账号 {side.get('account') or '无'}"
                     + (f"。⚠️ {side['changed']}，不能用来验收" if side["changed"] else ""))
        lines += [f"  - 其他问题：{cell(text)}" for text in side["others"]]
    if java.get("mode") != go.get("mode"):
        lines.append("- ⚠️ 两边的模式不同，下面的结果不能直接比较")
    rows = compare(java, go)
    lines += ["", "| 项目 | Java | Go | 结论 |", "|---|---|---|---|", *("| " + " | ".join(map(cell, row)) + " |" for row in rows), ""]
    return lines, rows


def latest(reports, env):
    """每个场景、每一边只取最近一次。"""
    found = {}
    for file in reports.glob("*/对比数据.json"):
        side = json.loads(file.read_text(encoding="utf-8"))
        old = found.setdefault(side["title"], {}).get(side["backend"])
        if side["env"] == env and (not old or side["started"] > old["started"]):
            found[side["title"]][side["backend"]] = side
    return {title: sides for title, sides in found.items() if sides}


def main(argv=None, reports=REPORTS):
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--env", default="test", metavar="环境键", help="默认 test（SIT）")
    env = parser.parse_args(argv).env
    found = latest(reports, env)
    if not found:
        print(f"[FAIL] 没有环境 {env} 的对比数据，请先分别用 AI_TEST_BACKEND=java 和 go 跑场景")
        return 1
    body, total = [], []
    for title, sides in sorted(found.items()):
        if len(sides) == 2:
            lines, rows = render(sides["java"], sides["go"])
            body += lines
            total += rows
        else:
            body += [f"## {title}", "", f"⚠️ 只有 {next(iter(sides))} 的结果，没有对比", ""]
    count = {}
    for row in total:
        count[row[3]] = count.get(row[3], 0) + 1
    text = "\n".join([f"# Java 与 Go 差异报告（环境 {env}）", "",
                      "汇总：" + ("，".join(f"{k} {v} 项" for k, v in count.items()) or "没有两边都测过的场景"),
                      "", "接口内容是加密的，只比较请求失败和状态码，没有比较返回字段。差异要先复核，再登记缺陷。", "", *body])
    file = reports / f"差异报告-{env}-{datetime.now():%Y%m%d-%H%M%S}.md"
    file.write_text(text, encoding="utf-8")
    print(text + f"\n[OK] 已保存：{file}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
