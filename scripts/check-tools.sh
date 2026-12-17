#!/usr/bin/env bash
# 本机检查采集 / 执行工具是否就绪（见 docs/tool-integration.md）。
#   bash scripts/check-tools.sh            # 检查全部
#   bash scripts/check-tools.sh api web    # 只检查指定组：collect | api | web | android | report
#
# 只报告变量「是否已设置」，绝不打印变量值。本脚本仅供本机使用，不在 CI 运行。
set -uo pipefail

GROUPS_WANTED=("$@")
[[ ${#GROUPS_WANTED[@]} -eq 0 ]] && GROUPS_WANTED=(collect api web android report)

MISSING=0
ok()   { echo "  ✓ $*"; }
bad()  { echo "  ✗ $*"; MISSING=$((MISSING+1)); }
info() { echo "  · $*"; }

want() { local g; for g in "${GROUPS_WANTED[@]}"; do [[ "$g" == "$1" ]] && return 0; done; return 1; }

has_cmd() { command -v "$1" >/dev/null 2>&1; }

check_cmd() {
  if has_cmd "$1"; then ok "命令 $1"; return; fi
  local venv="${AI_TEST_APPS_DIR:-}/.venv"
  if [[ -n "${AI_TEST_APPS_DIR:-}" ]] && { [[ -f "$venv/Scripts/$1.exe" ]] || [[ -x "$venv/bin/$1" ]]; }; then
    ok "命令 $1（在 \$AI_TEST_APPS_DIR/.venv 中；使用前先激活该 venv）"; return
  fi
  bad "命令 $1 不在 PATH —— $2"
}

# 变量在环境变量或当前目录 .env 中存在即可（不读取、不打印值）
check_var() {
  local v="$1"
  if [[ -n "${!v:-}" ]]; then ok "变量 $v（环境变量）"; return; fi
  if [[ -f .env ]] && grep -qE "^[[:space:]]*$v=" .env; then ok "变量 $v（./.env）"; return; fi
  bad "变量 $v 未设置 —— 放到环境变量或工具运行目录的 .env"
}

# 可选变量：未设置只提示，不计入 ✗
check_var_optional() {
  local v="$1" why="$2"
  if [[ -n "${!v:-}" ]]; then ok "变量 $v（环境变量）"; return; fi
  if [[ -f .env ]] && grep -qE "^[[:space:]]*$v=" .env; then ok "变量 $v（./.env）"; return; fi
  info "变量 $v 未设置（可选）—— $why"
}

check_ai_prefix() {
  local p="$1"; check_var "${p}_API_KEY"; check_var "${p}_BASE_URL"; check_var "${p}_MODEL"
}

echo "== apps 位置"
if [[ -n "${AI_TEST_APPS_DIR:-}" && -d "${AI_TEST_APPS_DIR}" ]]; then
  ok "AI_TEST_APPS_DIR 已设置且目录存在"
  for t in web-record api-record device-record api-cli android-cli report-generate-html; do
    if [[ -f "$AI_TEST_APPS_DIR/$t/skill/$t/SKILL.md" ]]; then ok "$t SOP"; else info "$t SOP 未找到（$t/skill/$t/SKILL.md）"; fi
  done
else
  info "AI_TEST_APPS_DIR 未设置或目录不存在 —— 只用 Playwright MCP 做 Web / H5 执行时可忽略；用 apps 见 docs/tool-integration.md §2"
fi

echo; echo "== 测试环境与账号（test-env.toml）"
envfile="${AI_TEST_ENV_FILE:-test-env.toml}"
if [[ -f "$envfile" ]]; then
  ok "已找到 $envfile（当前环境：${AI_TEST_ENV:-取文件 default}）"
  if git ls-files --error-unmatch "$envfile" >/dev/null 2>&1; then bad "$envfile 已被 git 跟踪 —— 立即移出版本库"; fi
else
  info "未找到 $envfile（可选）—— 复制 test-env.example.toml 后填写，命令中即可使用 {{pc_url}} 等占位符"
fi

if want collect; then
  echo; echo "== 采集（00-context-preparation）"
  check_cmd web-record "pip install apps/web-record 或按其 README"
  check_cmd api-record "pip install -e apps/api-record"
  check_cmd device-record "pip install apps/device-record（需 adb + npx）"
  info "以下变量仅 device-record 的 AI 界面描述需要；未设置时采集照常，描述字段为 null"
  check_var_optional DEVICE_VISION_AI_API_KEY "填后才生成 AI 界面描述"
  check_var_optional DEVICE_VISION_AI_MODEL "须为视觉模型"
  check_var_optional DEVICE_VISION_AI_BASE_URL "不填默认 https://api.openai.com/v1"
fi

if want api; then
  echo; echo "== 接口执行（api-cli）"
  check_cmd api-cli "pip install -e apps/api-cli"
  info "以下变量仅「自然语言提取 / assert」需要"
  check_ai_prefix API_AUTOMATION_AI
fi

if want web; then
  echo; echo "== PC Web / H5 执行（Playwright MCP）"
  py=""; has_cmd python && py=python; [[ -z "$py" ]] && has_cmd python3 && py=python3
  if [[ -z "$py" ]]; then
    bad "python 不在 PATH —— 安装 Python 3.11+（scripts/test-env.py 需要）"
  elif "$py" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' 2>/dev/null; then
    ok "$("$py" --version 2>&1)（需要 3.11+）"
  else
    bad "$("$py" --version 2>&1) 太旧 —— 需要 Python 3.11+（test-env.py 用到 tomllib）"
  fi
  if has_cmd node; then
    nv=$(node --version 2>/dev/null); major=${nv#v}; major=${major%%.*}
    if [[ "$major" =~ ^[0-9]+$ && "$major" -ge 18 ]]; then ok "node $nv（需要 18+）"; else bad "node $nv 太旧 —— 安装 Node.js 18+"; fi
  else
    bad "node 不在 PATH —— 安装 Node.js 18+"
  fi
  chrome=""
  for c in "${PROGRAMFILES:-/c/Program Files}/Google/Chrome/Application/chrome.exe" \
           "${LOCALAPPDATA:-/nonexistent}/Google/Chrome/Application/chrome.exe" \
           "/c/Program Files/Google/Chrome/Application/chrome.exe" \
           "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; do
    [[ -f "$c" ]] && chrome="$c" && break
  done
  [[ -z "$chrome" ]] && { has_cmd google-chrome || has_cmd google-chrome-stable; } && chrome="google-chrome"
  if [[ -n "$chrome" ]]; then ok "Google Chrome 已安装（场景脚本与录制用 channel=chrome）"; else bad "未找到 Google Chrome —— 安装正式版 Chrome（scenarios/playwright.config.ts 与 codegen 用 --channel=chrome）"; fi
  if has_cmd npx; then ok "命令 npx"; else bad "命令 npx 不在 PATH —— 随 Node.js 安装"; fi
  if [[ -f .mcp.json ]] && grep -q '"playwright-pc"' .mcp.json; then ok ".mcp.json 已配置 playwright-pc / playwright-h5"; else bad ".mcp.json 缺少 playwright-pc 配置"; fi
  if git ls-files --error-unmatch .playwright-mcp >/dev/null 2>&1; then bad ".playwright-mcp/ 已被 git 跟踪（含登录 Cookie / 密码）—— 立即移出版本库"; fi
  sec=.playwright-mcp/secrets.env
  if [[ ! -f "$sec" ]]; then
    bad "$sec 不存在，Playwright MCP 无法启动 —— 运行 python scripts/test-env.py mcp-refresh"
  elif [[ -f "$envfile" && "$envfile" -nt "$sec" ]]; then
    bad "$envfile 比 $sec 新 —— 运行 python scripts/test-env.py mcp-refresh（重新生成并自动重启 MCP）"
  elif [[ -f "$envfile" ]] && ! check_out=$(python scripts/test-env.py check 2>&1); then
    bad "$sec 与 $envfile 不一致（缺少密钥或密码为空，Playwright 会把密钥名原样输入）："
    printf '%s
' "$check_out" | sed 's/^/      /'
  else
    ok "$sec 已生成（改 test-env.toml 或切换 AI_TEST_ENV 后运行 mcp-refresh）"
  fi
  if [[ -d node_modules/@playwright/test ]]; then ok "@playwright/test 已安装（场景回归脚本）"; else info "未安装 @playwright/test —— 需要运行场景回归脚本时在仓库根目录执行 npm install"; fi
  if has_cmd python && python scripts/ocr-captcha.py --check >/dev/null 2>&1; then
    ok "图形验证码 OCR 就绪（ddddocr）"
  else
    info "未安装图形验证码 OCR 依赖 —— 需要自动登录带图片验证码的后台时执行 pip install -r scripts/requirements-ocr.txt"
  fi
fi

if want android; then
  echo; echo "== Android / H5 真机执行（android-cli）"
  check_cmd android-cli "pip install -e apps/android-cli"
  check_cmd adb "安装 Android SDK platform-tools"
  if has_cmd adb; then
    n=$(adb devices 2>/dev/null | awk 'NR>1 && $2=="device"' | wc -l | tr -d ' ')
    if [[ "$n" -gt 0 ]]; then ok "已连接设备 $n 台"; else bad "没有已授权的安卓设备（检查 USB 调试授权）"; fi
  fi
  check_ai_prefix ANDROID_AI
fi

if want report; then
  echo; echo "== 报告（report-generate-html）"
  if has_cmd python || has_cmd python3; then ok "python 可用"; else bad "python 不在 PATH"; fi
fi

echo
if (( MISSING > 0 )); then
  echo "未就绪：$MISSING 项（✗）。只用到部分工具时，可按组检查，例如：bash scripts/check-tools.sh api web"
  exit 1
fi
echo "就绪：所选工具全部可用"
