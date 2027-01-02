#!/usr/bin/env python3
"""读取 test-env.toml，供 AI 与 Playwright MCP 使用，密码不进入 AI 上下文。

  python scripts/test-env.py show                 # 给 AI 看：当前环境的地址、用户名；密码只显示「密钥名」
  python scripts/test-env.py playwright-secrets   # 生成 .playwright-mcp/secrets.env，供 .mcp.json 的 --secrets 加载
  python scripts/test-env.py check                # 检查 secrets.env 是否齐全、是否比 test-env.toml 新（只输出密钥名）
  python scripts/test-env.py mcp-refresh          # 改过 test-env.toml 后一键生效：必要时重新生成 secrets.env，并停掉加载了旧密钥的 Playwright MCP（下次调用自动重启）；加 --dry-run 只预览
  python scripts/test-env.py run <命令…>          # 把当前环境的地址、账号、密码注入为 TESTENV_* 环境变量后运行命令（场景脚本用），不打印任何值
  python scripts/test-env.py save-admin-session   # 用账号密码 + 本地 OCR 自动登录后台并保存登录态；加 --manual 改由人在窗口输入验证码
  python scripts/test-env.py check-admin-session  # 检查后台登录态；没有会话或失效时自动登录并保存。只限测试环境
  python scripts/test-env.py save-admin-cookie    # 从标准输入读本人登录后台后复制的 Cookie，验证能用才保存。只限测试环境，不打印任何值
  python scripts/test-env.py save-account <账号键>  # 从标准输入读 JSON（username、password，可选 totp_secret、pay_password），写入当前配置文件；文件不存在时从同目录 base.toml 复制。不打印任何值
  python scripts/test-env.py save-account cash_user --from <用户名>  # 把文件里已保存的会员设为默认付款会员，不用再输密码；账号键 user（收款会员）只需要 username
  python scripts/test-env.py check-accounts <场景名>  # 执行前检查账号是否配齐；缺少时列出缺哪些、怎么配（给 /qa 直接转述，不含密码）
  python scripts/test-env.py totp <账号键>        # 按 accounts.<账号键>.totp_secret 输出当前 6 位 2FA 动态码（只输出动态码）
  python scripts/test-env.py totp --stdin          # 从标准输入读临时密钥（Base32 或 otpauth:// 链接），用于注册时刚绑定的 2FA；不需要 test-env.toml

文件查找：环境变量 AI_TEST_ENV_FILE → 当前目录 test-env.toml。
Java 转 Go 对比：AI_TEST_BACKEND=go 时会员端改用当前环境的 h5_url_go，java 时仍用 h5_url；结果用 scripts/compare-backends.py 对比。
当前环境：环境变量 AI_TEST_ENV → 团队账号目录（同目录有 base.toml）固定 uat → 文件顶层 default。
敏感键（与 apps 的 testenv.py 一致）：键名含 password / passwd / pwd / secret / token / api_key / cookie。
密钥名：TESTENV_ + 键路径大写、点换成下划线，例如 accounts.user.password → TESTENV_ACCOUNTS_USER_PASSWORD。
AI 在 browser_type / browser_fill_form 中填写密钥名，Playwright MCP 自动换成真实值，响应中的真实值显示为 <secret>密钥名</secret>。
注意：Playwright MCP 只在启动时读取 secrets.env；密钥名不在文件中或值为空时，它不报错，而是把密钥名原样输入。
因此改过 test-env.toml 后运行 mcp-refresh（等于 playwright-secrets + 重启 Playwright MCP）；show 会在开头提示 secrets.env 的问题。

账号：[<环境>.accounts.<账号键>] 可配置任意多个，可选 site（登录地址键，PC / H5 共用的账号写成列表）、desc（权限说明）；
show 按账号分组输出，账号键即 Playwright 的 isolatedContext 名，多个账号可同时在线、互不串登录态。

标记 production = true 的环境默认拒绝。设了 AI_TEST_PRODUCTION=<环境名> 时，run 只放行场景库的五个场景（只走前台），
check-accounts 不要求后台账号，save-account 可保存会员，后台账号仍拒绝。需要 Python 3.11+。
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

try:
    import tomllib
except ModuleNotFoundError:  # pragma: no cover
    sys.exit("[FAIL] 需要 Python 3.11+（tomllib）")

ENV_FILE_VAR = "AI_TEST_ENV_FILE"
ENV_NAME_VAR = "AI_TEST_ENV"
ACCOUNTS_DIR_VAR = "AI_TEST_ACCOUNTS_DIR"
PRODUCTION_VAR = "AI_TEST_PRODUCTION"
BACKEND_VAR = "AI_TEST_BACKEND"
# 允许在生产运行的脚本，都不登录后台。娱乐场馆固定脚本依赖后台核单，不在内
PRODUCTION_SPECS = ("ai.spec.ts", "注册到完善个人资料", "存取款", "体育单关串关与资金对账", "常规页面遍历")
SECRET_KEY = re.compile(r"password|passwd|pwd|secret|token|api_?key|cookie", re.IGNORECASE)
SECRETS_OUT = Path(".playwright-mcp/secrets.env")


class TestEnvError(Exception):
    pass


def personal_file() -> Path | None:
    """AI_TEST_ENV_FILE 指定的账号文件。团队机器上必须是发起人自己的文件，读成公共模板会误报「缺少账号」。"""
    explicit = os.environ.get(ENV_FILE_VAR, "").strip()
    team = os.environ.get(ACCOUNTS_DIR_VAR, "").strip()
    if (team and not explicit) or Path(explicit).name == "base.toml":
        raise TestEnvError(f"没有读到发起人自己的账号文件{'（现在指向公共模板 base.toml）' if explicit else ''}，还不能判断账号有没有存。"
                           f"请设置 {ENV_FILE_VAR}={team or '<账号目录>'}/<发起人的 Slack 用户 ID>.toml 后重新运行，不要让发起人重新存账号")
    return Path(explicit).expanduser() if explicit else None


def find_file() -> Path | None:
    p = personal_file()
    if p:
        template = p.with_name("base.toml")
        if not p.is_file() and template.is_file():
            shutil.copyfile(template, p)  # 第一次使用、还没存过账号，如只注册
        if not p.is_file():
            raise TestEnvError(f"{ENV_FILE_VAR} 指向的文件不存在：{p}")
        return p
    p = Path.cwd() / "test-env.toml"
    return p if p.is_file() else None


def load_env(path: Path, allow_production: bool = False) -> tuple[str, dict]:
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError) as e:
        raise TestEnvError(f"读取 {path.name} 失败：{e}") from e
    # 团队账号目录不看 default：/qa 约定没写环境就是 UAT，漏传时不能悄悄换成别的环境
    fallback = "uat" if path.with_name("base.toml").is_file() else str(data.get("default", "")).strip()
    name = os.environ.get(ENV_NAME_VAR, "").strip() or fallback
    if not name:
        raise TestEnvError(f"未指定环境：设置 {ENV_NAME_VAR}，或在 {path.name} 顶层写 default = \"<环境名>\"")
    env = data.get(name)
    if not isinstance(env, dict):
        names = [k for k, v in data.items() if isinstance(v, dict)]
        raise TestEnvError(f"环境 {name!r} 不存在（可选：{', '.join(names) or '无'}）")
    if env.get("production") is True and not (allow_production and os.environ.get(PRODUCTION_VAR) == name):
        raise TestEnvError(f"环境 {name!r} 标记为 production，禁止使用")
    # Java 转 Go 对比：两边共用账号、后台和流水，只换会员端网址
    backend = os.environ.get(BACKEND_VAR, "").strip()
    if backend:
        if backend not in ("java", "go") or env.get("production") is True:
            raise TestEnvError(f"{BACKEND_VAR} 只能是 java 或 go，且不能用于生产")
        if backend == "go":
            if not env.get("h5_url_go"):
                raise TestEnvError(f"环境 {name} 还没写 h5_url_go（Go 会员端网址），请先在 {path.name} 里配置")
            env = {**env, "h5_url": env["h5_url_go"]}
    return name, env


def walk(node: dict, prefix: str = "", under_secret: bool = False):
    """逐个产出 (键路径, 值, 是否敏感)。"""
    for k, v in node.items():
        path = f"{prefix}.{k}" if prefix else str(k)
        secret = under_secret or bool(SECRET_KEY.search(str(k)))
        if isinstance(v, dict):
            yield from walk(v, path, secret)
        else:
            yield path, v, secret


def secret_name(path: str) -> str:
    return "TESTENV_" + re.sub(r"[^A-Za-z0-9]", "_", path).upper()


def dotenv_quote(value: str) -> str:
    """按 dotenv 规则加引号：单引号原样保留内容；含单引号时依次退到双引号、反引号。"""
    if "\n" in value or "\r" in value:
        raise TestEnvError("敏感值不支持换行")
    for q in ("'", '"', "`"):
        if q not in value:
            return f"{q}{value}{q}"
    raise TestEnvError("敏感值同时含 ' \" ` 三种引号，无法写入 dotenv")


def secret_keys_in_file() -> set[str] | None:
    """只读取 secrets.env 中的键名，不读取、不返回任何值。"""
    if not SECRETS_OUT.is_file():
        return None
    keys = set()
    for line in SECRETS_OUT.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line.startswith("export "):
            line = line[7:].lstrip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        keys.add(line.split("=", 1)[0].strip())
    return keys


def secrets_problems(path: Path, env: dict) -> list[str]:
    """对比 test-env.toml 与 secrets.env，返回问题列表（只含密钥名）。"""
    expected = {secret_name(k) for k, v, secret in walk(env) if secret and v not in (None, "")}
    empty = sorted(secret_name(k) for k, v, secret in walk(env) if secret and v in (None, ""))
    problems = []
    if empty:
        problems.append(f"{path.name} 中这些密码为空，Playwright 会原样输入密钥名：" + "、".join(empty))
    keys = secret_keys_in_file()
    if keys is None:
        problems.append(f"{SECRETS_OUT.as_posix()} 不存在")
        return problems
    if path.stat().st_mtime > SECRETS_OUT.stat().st_mtime:
        problems.append(f"{SECRETS_OUT.as_posix()} 比 {path.name} 旧，可能缺少新账号或仍是旧密码")
    source = re.search(r"^# 来源 (.+)$", SECRETS_OUT.read_text(encoding="utf-8"), re.MULTILINE)
    if source and source[1] != str(path.resolve()):
        problems.append(f"{SECRETS_OUT.as_posix()} 由另一份账号文件生成，不是 {path.name}")
    missing = sorted(expected - keys)
    if missing:
        problems.append(f"{SECRETS_OUT.as_posix()} 缺少：" + "、".join(missing))
    return problems


def print_secrets_problems(problems: list[str]) -> None:
    for p in problems:
        print(f"[WARN] {p}")
    print("[WARN] 处理：补全 test-env.toml 后运行 python scripts/test-env.py mcp-refresh（重新生成并重启 Playwright MCP）；处理前不要执行登录步骤")


def cmd_check() -> int:
    path = find_file()
    if path is None:
        print("[FAIL] 未找到 test-env.toml")
        return 1
    name, env = load_env(path)
    problems = secrets_problems(path, env)
    if problems:
        print_secrets_problems(problems)
        return 1
    print(f"[OK] {SECRETS_OUT.as_posix()} 与 {path.name}（环境 {name}）一致。Playwright MCP 是否已加载最新密钥用 mcp-refresh --dry-run 检查")
    return 0


def cmd_show() -> int:
    path = find_file()
    if path is None:
        print("[FAIL] 未找到 test-env.toml（复制 test-env.example.toml 后填写，或用 AI_TEST_ENV_FILE 指定）")
        return 1
    name, env = load_env(path, allow_production=True)
    # 生产不用 Playwright MCP，也不生成它的密钥文件
    problems = [] if env.get("production") is True else secrets_problems(path, env)
    if problems:
        print_secrets_problems(problems)
        print()
    print(f"# 当前环境：{name}（来自 {path.name}）")
    print("# 密码类字段只显示密钥名：在 browser_type / browser_fill_form 中原样填写密钥名，由 Playwright MCP 替换为真实值")
    others = {k: v for k, v in env.items() if k not in ("production", "accounts")}
    for key, value, secret in walk(others):
        print(f"{key} = <密钥名 {secret_name(key)}>" if secret else f"{key} = {value}")
    accounts = env.get("accounts")
    if isinstance(accounts, dict) and accounts:
        print()
        print("# 账号：每个账号在独立的 isolatedContext 中登录，名称用账号键（browser_tabs new isolatedContext=<账号键>）")
        for role, acc in accounts.items():
            if not isinstance(acc, dict):
                continue
            print(f"[{role}]")
            site = acc.get("site")
            for s in ([site] if isinstance(site, str) else site if isinstance(site, list) else []):
                url = env.get(s) if isinstance(s, str) else None
                print(f"  site = {s}" + (f"（{url}）" if isinstance(url, str) else "（未在环境中找到该地址键）"))
            for key, value, secret in walk({k: v for k, v in acc.items() if k != "site"}, f"accounts.{role}"):
                short = key.split(".", 2)[2]
                print(f"  {short} = <密钥名 {secret_name(key)}>" if secret else f"  {short} = {value}")
    return 0


def cmd_playwright_secrets() -> int:
    SECRETS_OUT.parent.mkdir(parents=True, exist_ok=True)
    path = find_file()
    lines = ["# 由 scripts/test-env.py playwright-secrets 生成，含明文密码，禁止入库、禁止发给 AI"]
    count = 0
    env_name = "（无）"
    if path is not None:
        env_name, env = load_env(path)
        lines.append(f"# 来源 {path.resolve()}")
        for key, value, secret in walk(env):
            if secret and value not in (None, ""):
                lines.append(f"{secret_name(key)}={dotenv_quote(str(value))}")
                count += 1
    else:
        lines.append("# 未找到 test-env.toml：本文件为空，Playwright MCP 仍可启动")
    SECRETS_OUT.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(f"[OK] 已写入 {SECRETS_OUT.as_posix()}：环境 {env_name}，{count} 个密钥。重启 Playwright MCP 后生效")
    return 0


MCP_PROFILE = re.compile(r"profile-(h5|pc)")


def parse_etime(value: str) -> int | None:
    """把 ps 的 etime（[[dd-]hh:]mm:ss）换成秒；格式不对返回 None。"""
    m = re.fullmatch(r"(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)", value.strip())
    if not m:
        return None
    days, hours, minutes, seconds = (int(g) if g else 0 for g in m.groups())
    return ((days * 24 + hours) * 60 + minutes) * 60 + seconds


def mcp_processes() -> list[tuple[int, float, str]]:
    """本仓库的 Playwright MCP 进程（node 进程，命令行含 --secrets=.playwright-mcp/secrets.env 与 profile-h5 / profile-pc）。
    返回 (pid, 启动时间戳, h5|pc)。只看进程命令行，不读取任何密钥。"""
    found: list[tuple[int, float, str]] = []
    if os.name == "nt":
        ps = (
            "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | "
            "ForEach-Object { '{0}|{1}|{2}' -f $_.ProcessId, "
            "([DateTimeOffset]$_.CreationDate).ToUnixTimeSeconds(), $_.CommandLine }"
        )
        out = subprocess.run(["powershell", "-NoProfile", "-Command", ps],
                             capture_output=True, text=True, encoding="utf-8", errors="replace").stdout
        rows = [line.split("|", 2) for line in out.splitlines() if line.count("|") >= 2]
    else:
        # etime（[[dd-]hh:]mm:ss）macOS 与 Linux 的 ps 都支持；etimes 只有 Linux 有
        out = subprocess.run(["ps", "-axo", "pid=,etime=,command="], capture_output=True, text=True).stdout
        now = time.time()
        rows = []
        for line in out.split("\n"):
            parts = line.split(None, 2)
            age = parse_etime(parts[1]) if len(parts) == 3 else None
            if age is not None:
                rows.append([parts[0], str(now - age), parts[2]])
    for pid, started, cmd in rows:
        if "node" not in cmd.lower() or "secrets.env" not in cmd:
            continue
        m = MCP_PROFILE.search(cmd)
        if m and pid.strip().isdigit():
            try:
                found.append((int(pid), float(started), m.group(1)))
            except ValueError:
                continue
    return found


def process_alive(pid: int) -> bool:
    if os.name == "nt":
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True,
                             text=True, encoding="utf-8", errors="replace").stdout
        return str(pid) in out
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def stop_process(pid: int) -> bool:
    """停止进程；进程已随父进程一起退出也算成功。"""
    if os.name == "nt":
        ok = subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True).returncode == 0
    else:
        try:
            os.kill(pid, 15)
            ok = True
        except OSError:
            ok = False
    return ok or not process_alive(pid)


def cmd_mcp_refresh(args: list[str]) -> int:
    """改过 test-env.toml 后一键生效：必要时重新生成 secrets.env，再停掉加载了旧密钥的 Playwright MCP 进程。
    MCP 客户端下次调用 Playwright 工具时会自动重新启动它，并读取新的 secrets.env。"""
    dry = "--dry-run" in args
    unknown = [a for a in args if a != "--dry-run"]
    if unknown:
        print(f"[FAIL] 未知参数：{' '.join(unknown)}（只支持 --dry-run）")
        return 2
    path = find_file()
    if path is None:
        print("[FAIL] 未找到 test-env.toml")
        return 1
    name, env = load_env(path)
    problems = secrets_problems(path, env)
    empty = [p for p in problems if "密码为空" in p]
    if empty:
        print_secrets_problems(empty)
        return 1
    if problems:
        for p in problems:
            print(f"[INFO] {p}")
        if dry:
            print("[DRY] 将重新生成 secrets.env")
        else:
            cmd_playwright_secrets()
    else:
        print(f"[OK] {SECRETS_OUT.as_posix()} 与 {path.name}（环境 {name}）一致，无需重新生成")

    regenerate_pending = bool(problems) and dry
    secrets_time = time.time() if regenerate_pending or not SECRETS_OUT.is_file() else SECRETS_OUT.stat().st_mtime
    procs = mcp_processes()
    stale = [p for p in procs if p[1] < secrets_time - 1]
    if not procs:
        print("[OK] 没有正在运行的 Playwright MCP；下次调用 Playwright 工具时会用新密钥启动")
        return 0
    if not stale:
        print(f"[OK] {len(procs)} 个 Playwright MCP 进程都在 secrets.env 生成之后启动，已加载最新密钥")
        return 0
    for pid, started, kind in stale:
        when = time.strftime("%H:%M:%S", time.localtime(started))
        if dry:
            print(f"[DRY] 将停止 playwright-{kind}（PID {pid}，{when} 启动，早于 secrets.env）")
        elif stop_process(pid):
            print(f"[OK] 已停止 playwright-{kind}（PID {pid}，{when} 启动，早于 secrets.env）")
        else:
            print(f"[WARN] 停止 playwright-{kind}（PID {pid}）失败，请在 /mcp 中手动 Reconnect")
    if not dry:
        print("[OK] 下次调用 Playwright 工具时自动重启并加载新密钥；这些窗口里打开的页面（含后台登录）已关闭，需要时重新登录")
    return 0


def env_vars(env: dict) -> dict[str, str]:
    """当前环境的全部键值转为 TESTENV_* 变量（列表用逗号连接）。只返回给子进程，不打印。"""
    out = {}
    for key, value, _secret in walk({k: v for k, v in env.items() if k != "production"}):
        if value is None:
            continue
        if isinstance(value, bool):
            value = "true" if value else "false"
        elif isinstance(value, list):
            value = ",".join(str(x) for x in value)
        out[secret_name(key)] = str(value)
    return out


def admin_storage(path: Path, name: str) -> str:
    """后台登录状态的位置，后面接「-<后台账号散列>.json」，与 admin-login.ts 一致。"""
    team = path.with_name("base.toml").is_file()
    return str(path.resolve().parent / ".sessions" / f"admin-{name}") if team else f".playwright-mcp/storage/admin-{name}"


def production_spec(arg: str) -> bool:
    return any(part in PRODUCTION_SPECS for part in re.split(r"[\\/]", arg))


def cmd_run(args: list[str]) -> int:
    if args and args[0] == "--":
        args = args[1:]
    if not args:
        print("[FAIL] 用法：python scripts/test-env.py run <命令…>，例如 run npx playwright test --config scenarios/playwright.config.ts")
        return 2
    path = find_file()
    if path is None:
        print("[FAIL] 未找到 test-env.toml")
        return 1
    name, env = load_env(path, allow_production=any(map(production_spec, args)))
    exe = shutil.which(args[0])
    if exe is None:
        print(f"[FAIL] 找不到命令：{args[0]}")
        return 1
    child_env = dict(os.environ)
    variables = env_vars(env)
    child_env.update(variables)
    child_env["TESTENV_NAME"] = name
    if env.get("production") is True:
        child_env["TESTENV_PRODUCTION"] = "true"
    elif path.with_name("base.toml").is_file():  # 团队机器：后台登录态存在账号目录里共用
        child_env["ADMIN_STORAGE"] = admin_storage(path, name)
    child_env.setdefault("PYTHON", sys.executable)  # 有的机器没有 python 命令，脚本沿用当前解释器
    print(f"[OK] 环境 {name}：已注入 {len(variables)} 个 TESTENV_* 变量（不显示值），运行：{' '.join(args)}", flush=True)
    return subprocess.run([exe, *args[1:]], env=child_env).returncode


def normalize_totp_secret(raw: str) -> str:
    """接受 Base32 密钥（可带空格、短横线）或 otpauth://totp/...?secret=... 链接，返回大写 Base32。"""
    raw = raw.strip()
    if raw.lower().startswith("otpauth://"):
        from urllib.parse import parse_qs, urlparse
        values = parse_qs(urlparse(raw).query).get("secret")
        if not values:
            raise ValueError("otpauth 链接中没有 secret 参数")
        raw = values[0]
    return re.sub(r"[\s-]", "", raw).upper()


def totp_now(secret: str, step: int = 30, digits: int = 6) -> tuple[str, int]:
    """RFC 6238 TOTP（HMAC-SHA1）。返回 (动态码, 剩余秒数)。"""
    secret = normalize_totp_secret(secret)
    key = base64.b32decode(secret + "=" * (-len(secret) % 8))
    now = int(time.time())
    digest = hmac.new(key, struct.pack(">Q", now // step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % (10 ** digits)
    return str(code).zfill(digits), step - now % step


def print_totp(secret: str, label: str) -> int:
    try:
        code, left = totp_now(secret)
    except (ValueError, base64.binascii.Error):
        print(f"[FAIL] {label}不是有效的 Base32 密钥或 otpauth 链接")
        return 1
    print(f"{code}（{left} 秒内有效；剩余不足 5 秒时等下一个码）")
    return 0


def cmd_totp(args: list[str]) -> int:
    if args == ["--stdin"]:
        secret = sys.stdin.readline()
        if not secret.strip():
            print("[FAIL] 标准输入为空：用法 echo <密钥或 otpauth 链接> | python scripts/test-env.py totp --stdin")
            return 2
        return print_totp(secret, "输入的密钥")
    if len(args) != 1:
        print("[FAIL] 用法：python scripts/test-env.py totp <账号键>，或 echo <临时密钥> | python scripts/test-env.py totp --stdin")
        return 2
    path = find_file()
    if path is None:
        print("[FAIL] 未找到 test-env.toml")
        return 1
    _name, env = load_env(path)
    acc = (env.get("accounts") or {}).get(args[0])
    if not isinstance(acc, dict):
        print(f"[FAIL] 账号 {args[0]!r} 不存在")
        return 1
    secret = acc.get("totp_secret")
    if not secret:
        print(f"[FAIL] 账号 {args[0]!r} 未配置 totp_secret")
        return 1
    return print_totp(str(secret), f"账号 {args[0]!r} 的 totp_secret ")


def cmd_save_admin_session(args: list[str]) -> int:
    """登录后台并保存登录态：默认本地 OCR 自动识别，--manual 改由人在窗口输入。"""
    manual = "--manual" in args
    args = [a for a in args if a != "--manual"]
    os.environ["SAVE_SESSION"] = "1"
    if manual:
        os.environ["SAVE_SESSION_MANUAL"] = "1"
    else:
        os.environ.pop("SAVE_SESSION_MANUAL", None)
    cmd = ["npx", "playwright", "test", "--config", "scenarios/playwright.config.ts",
           "scenarios/_tools/save-admin-session.spec.ts", "--project=pc"]
    if manual:
        cmd.append("--headed")
    return cmd_run([*cmd, *args])


def cmd_check_admin_session(args: list[str]) -> int:
    """检查后台登录态；没有会话、会话无效或过期时自动用账号密码 + OCR 登录并保存。"""
    os.environ["SAVE_SESSION"] = "check"
    os.environ.pop("SAVE_ADMIN_COOKIE_VERIFY", None)
    print("[后台预检] 命令=check-admin-session 模式=登录预检，没有会话或会话失效时自动登录", flush=True)
    code = cmd_run(["npx", "playwright", "test", "--config", "scenarios/playwright.config.ts",
                    "scenarios/_tools/save-admin-session.spec.ts", "--project=pc", *args])
    print("[OK] 后台登录状态可用" if code == 0 else "[FAIL] 后台登录状态不可用，原因见上面的输出")
    return code


def cmd_save_admin_cookie(args: list[str]) -> int:
    path = find_file()
    if path is None:
        raise TestEnvError("未找到 test-env.toml")
    name, env = load_env(path)
    user = str(((env.get("accounts") or {}).get("admin") or {}).get("username") or "")
    url = urlsplit(str(env.get("admin_url") or ""))
    if not user or not url.hostname:
        raise TestEnvError(f"环境 {name} 缺少 admin_url 或后台账号，先存后台账号")
    raw = re.sub(r"^\s*cookie\s*:", "", sys.stdin.buffer.read().decode("utf-8", "replace"), flags=re.IGNORECASE).strip()
    pairs = [p.strip().partition("=") for p in raw.split(";") if p.strip()]
    if not pairs or any(not eq or not re.fullmatch(r"[\w.$-]+", key) or re.search(r"\s", value) for key, eq, value in pairs):
        raise TestEnvError("Cookie 格式不对，没有保存。应为「名称=值; 名称=值」，从浏览器开发者工具的请求头里复制")
    cookies = [{"name": key, "value": value, "domain": url.hostname, "path": "/", "expires": -1, "httpOnly": True,
                "secure": url.scheme == "https", "sameSite": "Lax"} for key, _, value in pairs]
    file = Path(f"{admin_storage(path, name)}-{hashlib.sha256(user.encode()).hexdigest()[:8]}.json")
    file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    old = file.read_bytes() if file.is_file() else None

    def write(data: bytes) -> None:
        temp = file.with_suffix(".tmp")
        with os.fdopen(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
            out.write(data)
        temp.replace(file)

    code = 1
    write(json.dumps({"cookies": cookies, "origins": []}).encode())
    try:
        os.environ["SAVE_SESSION"] = "check-cookie"
        os.environ["SAVE_ADMIN_COOKIE_VERIFY"] = "1"
        print("[后台预检] 命令=save-admin-cookie 模式=仅校验会话，未尝试登录", flush=True)
        code = cmd_run(["npx", "playwright", "test", "--config", "scenarios/playwright.config.ts",
                        "scenarios/_tools/save-admin-session.spec.ts", "--project=pc", *args])
        print("[OK] 后台登录状态可用" if code == 0 else "[FAIL] 后台登录状态不可用，原因见上面的输出")
    finally:
        os.environ.pop("SAVE_ADMIN_COOKIE_VERIFY", None)
        if code != 0:  # 不能用就还原，不顶掉原来的
            write(old) if old is not None else file.unlink()
    print("[OK] 已保存，请删除带 Cookie 的消息" if code == 0 else "[FAIL] 后台会话校验未通过，没有保存。原因见上方校验结果")
    return code


ACCOUNT_FIELDS = ("username", "password", "totp_secret", "pay_password")


def set_account(text: str, env_name: str, role: str, fields: dict[str, str]) -> str:
    """改写 [<环境>.accounts.<账号键>] 一张表，保留其他内容和注释。换用户名时清掉旧账号的密码、支付密码和令牌密钥。
    改完重新解析并与预期逐项比对，不一致就报错，不产出内容。"""
    expected = tomllib.loads(text)
    account = expected[env_name].setdefault("accounts", {}).setdefault(role, {})
    if account.get("username") != fields["username"]:
        account.pop("password", None)
        account.pop("pay_password", None)
        account.pop("totp_secret", None)
    account.update(fields)

    lines = text.split("\n")
    header = f"[{env_name}.accounts.{role}]"
    start = next((i for i, line in enumerate(lines) if line.split("#")[0].strip() == header), None)
    if start is None:
        lines += ["", header]
        start = len(lines) - 1
    end = next((i for i in range(start + 1, len(lines)) if lines[i].lstrip().startswith("[")), len(lines))
    managed = re.compile(rf"\s*({'|'.join(ACCOUNT_FIELDS)})\s*=")
    kept = [line for line in lines[start + 1:end] if not managed.match(line)]
    written = [f"{k} = {json.dumps(account[k], ensure_ascii=False)}" for k in ACCOUNT_FIELDS if k in account]
    result = "\n".join(lines[:start + 1] + written + kept + lines[end:]).rstrip("\n") + "\n"
    try:
        same = tomllib.loads(result) == expected
    except tomllib.TOMLDecodeError:
        same = False
    if not same:
        raise TestEnvError(f"账号表 {header} 的写法无法自动改写，请手动编辑，文件未改动")
    return result


def account_source() -> tuple[Path, Path]:
    """(个人账号文件, 实际读取的文件)。个人文件还没有时读同目录 base.toml。"""
    path = personal_file() or Path.cwd() / "test-env.toml"
    source = path if path.is_file() else path.with_name("base.toml")
    if not source.is_file():
        raise TestEnvError(f"{path.name} 不存在，同目录也没有 base.toml 可复制")
    return path, source


def saved_member(env: dict, username: str) -> dict:
    """按用户名找已保存的会员（不含后台账号），没有时返回空。"""
    for role, acc in (env.get("accounts") or {}).items():
        if role != "admin" and isinstance(acc, dict) and acc.get("username") == username and acc.get("password"):
            return acc
    return {}


# 场景要用的账号：(账号键, 名称, 必填字段)
PAYER, PAYEE, ADMIN = "cash_user", "user", "admin"
BETTOR = (PAYER, "会员", ("username", "password"))  # 支付密码只在登录被要求验证时才用到，不强制
BACKEND = (ADMIN, "后台账号", ("username", "password"))
SCENARIO_ACCOUNTS = {
    "存取款": ((PAYER, "付款会员", ("username", "password", "pay_password")), (PAYEE, "收款会员", ("username",)), BACKEND),
    "注册到完善个人资料": (BACKEND,),
    "娱乐场馆游戏投注与资金对账": (BETTOR, BACKEND),
    "体育单关串关与资金对账": (BETTOR, BACKEND),
    "常规页面遍历": (BETTOR,),  # 只浏览，不进后台
}
FIELD_NAMES = {"username": "用户名", "password": "登录密码", "pay_password": "支付密码", "totp_secret": "令牌密钥"}


def cmd_check_accounts(args: list[str]) -> int:
    """SCENARIO_PAYER、SCENARIO_PAYEE、SCENARIO_WITHDRAW_ONLY、SCENARIO_DEPOSIT_ONLY 与存取款脚本含义相同。"""
    if len(args) != 1 or args[0] not in SCENARIO_ACCOUNTS:
        print("[FAIL] 用法：python scripts/test-env.py check-accounts <场景名>，场景名为 " + "、".join(SCENARIO_ACCOUNTS))
        return 2
    scenario = args[0]
    path, source = account_source()
    name, env = load_env(source, allow_production=True)
    real = env.get("production") is True
    label = "生产" if real else {"uat": "UAT", "test": "SIT"}.get(name, name)
    accounts = {k: v for k, v in (env.get("accounts") or {}).items() if isinstance(v, dict)}
    payer = os.environ.get("SCENARIO_PAYER") if scenario == "存取款" else None
    payee = os.environ.get("SCENARIO_PAYEE") if scenario == "存取款" else None
    found, problems, commands = [], [], []
    # 只注册、只登录不进后台
    front_only = scenario == "注册到完善个人资料" and os.environ.get("SCENARIO_ONLY") in ("S1", "LOGIN")
    for role, title, fields in () if front_only else SCENARIO_ACCOUNTS[scenario]:
        if role == PAYEE and ("SCENARIO_WITHDRAW_ONLY" in os.environ or os.environ.get("SCENARIO_DEPOSIT_ONLY") == "1") or role == ADMIN and real:  # 生产不登录后台
            continue
        acc = accounts.get(role, {})
        if role == PAYER and payer is not None:
            acc = saved_member(env, payer)
        elif role == PAYEE and payee is not None:
            acc = {"username": payee}
        missing = [f for f in fields if not acc.get(f)]
        found.append((title, acc.get("username", "")))
        if not missing:
            continue
        problems.append(f"{title}：缺 {'、'.join(FIELD_NAMES[f] for f in missing)}")
        # 命令里总给全部字段：存账号是整条重写，只发缺的那项存不进去
        kind = {PAYER: "会员", PAYEE: "收款会员", ADMIN: "后台"}[role]
        if role == PAYER and payer is not None:
            kind = "备用会员"
        parts = [f"/qa 存账号 {label} {kind} <用户名>"]
        if "password" in fields:
            parts.append("密码 <登录密码>")
        if role == PAYER:
            parts.append("支付密码 <支付密码> 令牌密钥 <令牌密钥>")
        commands.append((title, " ".join(parts)))
    target = os.environ.get("SCENARIO_ACCOUNT") if scenario == "注册到完善个人资料" else None
    if os.environ.get("SCENARIO_ONLY") == "LOGIN" and front_only and not target:
        print("[FAIL] 只登录须用 SCENARIO_ACCOUNT 指定已保存的会员")
        return 1
    if target:
        found.append(("会员" if front_only else "补绑会员", target))
        if not saved_member(env, target):
            problems.append(f"补绑会员：没有保存过 {target}")
            commands.append(("补绑会员", f"/qa 存账号 {label} 备用会员 {target} 密码 <登录密码> 支付密码 <支付密码> 令牌密钥 <令牌密钥>（还没设置支付密码或没绑令牌的，去掉对应那一项）"))
    names = dict(found)
    same = names.get("收款会员") and names["收款会员"].lower() == names.get("付款会员", "").lower()
    if same:
        problems.append("收款会员：不能和付款会员是同一个")
        commands.append(("收款会员", f"/qa 存账号 {label} 收款会员 <用户名>"))
    if not problems:
        print(f"[OK] {label} {scenario} 的账号已配齐：" + ("，".join(f"{t} {u}" for t, u in found) or "注册新会员，不需要账号"))
    else:
        print(f"[FAIL] {label} 还没有配齐「{scenario}」的账号，未执行。\n检查的文件：{path.name}{'' if source == path else '，还没有这个文件，说明没存过账号'}\n\n缺少：")
        print("\n".join(f"- {p}" for p in problems))
        print("\n配置方法：私聊机器人，逐条发送下面的消息，把 <…> 换成真实内容：")
        print("\n".join(f"- {t}：{c}" for t, c in commands))
        members = [a["username"] for k, a in accounts.items() if k not in (PAYER, ADMIN)
                   and a.get("username") and a.get("password") and a.get("pay_password")]
        if members and payer is None and any(p.startswith(("付款会员", "会员")) for p in problems):
            print(f"- 付款会员也可以用已保存的账号，不用再发密码：/qa 设付款会员 {label} <用户名>（可选：{'、'.join(members)}）")
        if any("令牌密钥" in c for _t, c in commands):
            print("\n令牌密钥是绑定微软安全令牌时显示的那串字母数字，不是 6 位动态码。"
                  "测试环境不强制，会员没有绑定令牌时去掉这一项；绑定过的建议带上，登录要求身份验证时会用到。")
        if any("密码" in c for _t, c in commands):
            print("只在私聊里发送，收到「已保存」后删除带密码的消息。")
        print(f"这次检查的是 {label}，其他环境要单独配置。全部存好后，重新发送原来的 /qa 消息。")
    if scenario == "存取款":
        print("\n另外请确认：付款会员已绑定收款方式，余额建议 1000 以上并满足提款流水；互转还要求 90 天内有一笔已完成的银行卡提现。")
    return 1 if problems else 0


def cmd_save_account(args: list[str]) -> int:
    """密码只走标准输入，不放命令行参数，避免出现在进程列表里。"""
    copy = len(args) == 3 and args[0] == PAYER and args[1] == "--from"
    if not copy and (len(args) != 1 or not re.fullmatch(r"[a-z][a-z0-9_]*", args[0])):
        print("[FAIL] 用法：python scripts/test-env.py save-account <账号键>，标准输入为 JSON；或 save-account cash_user --from <已保存的用户名>")
        return 2
    role = args[0]
    try:
        if copy:
            acc = saved_member(load_env(account_source()[1], allow_production=True)[1], args[2])
            if not acc:
                raise TestEnvError(f"没有保存过会员 {args[2]}，请先存账号")
            fields = {k: acc[k] for k in ACCOUNT_FIELDS if k in acc}
        else:
            fields = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
    except ValueError:
        raise TestEnvError("标准输入不是有效的 UTF-8 JSON") from None
    if not isinstance(fields, dict) or set(fields) - set(ACCOUNT_FIELDS):
        raise TestEnvError("只接受这些字段：" + "、".join(ACCOUNT_FIELDS))
    for key in ("username",) if role == PAYEE else ("username", "password"):
        if key not in fields:
            raise TestEnvError(f"缺少 {key}")
    for key, value in fields.items():
        if not isinstance(value, str) or not value.strip() or not value.isprintable():
            raise TestEnvError(f"{key} 必须是非空文本，不能含换行等控制字符")
    try:
        if "totp_secret" in fields:
            fields["totp_secret"] = normalize_totp_secret(fields["totp_secret"])
            totp_now(fields["totp_secret"])
    except ValueError:
        raise TestEnvError("totp_secret 不是有效的 Base32 密钥或 otpauth 链接（只含字母 A-Z 和数字 2-7，不是 6 位动态码）") from None

    path, source = account_source()
    # 生产只收会员，且须用 AI_TEST_PRODUCTION 写明，后台账号仍拒绝
    member = role != ADMIN
    env_name, env = load_env(source, allow_production=member)
    if env.get("production") is True and not env.get("h5_url"):
        raise TestEnvError(f"环境 {env_name} 还没写好 h5_url，先在账号文件里配置，再存会员")
    result = set_account(source.read_text(encoding="utf-8"), env_name, role, fields)

    # 同目录临时文件再替换，中断时不会留下半份配置；mkstemp 在 macOS / Linux 上默认仅本人可读
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(result)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
    # 从文件重新读一遍，确认下次执行一定读得到
    again = (load_env(path, allow_production=member)[1].get("accounts") or {}).get(role, {})
    if any(again.get(k) != v for k, v in fields.items()):
        raise TestEnvError(f"写入 {path.name} 后回读不一致，请重新存一次")
    print(f"[OK] 已保存并回读确认，文件 {path.name}：环境 {env_name}，账号键 {role}，字段 {'、'.join(k for k in ACCOUNT_FIELDS if k in fields)}（不显示值）")
    return 0


def main(argv: list[str]) -> int:
    commands = {"show": cmd_show, "check": cmd_check, "playwright-secrets": cmd_playwright_secrets}
    sub = {"run": cmd_run, "totp": cmd_totp, "mcp-refresh": cmd_mcp_refresh, "save-admin-session": cmd_save_admin_session,
           "check-admin-session": cmd_check_admin_session, "save-admin-cookie": cmd_save_admin_cookie,
           "save-account": cmd_save_account, "check-accounts": cmd_check_accounts}
    if argv and argv[0] in sub:
        try:
            return sub[argv[0]](argv[1:])
        except TestEnvError as e:
            print(f"[FAIL] {e}")
            return 1
    if len(argv) != 1 or argv[0] not in commands:
        print(__doc__)
        return 2
    try:
        return commands[argv[0]]()
    except TestEnvError as e:
        print(f"[FAIL] {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
