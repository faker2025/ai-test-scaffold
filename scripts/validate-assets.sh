#!/usr/bin/env bash
# 脚手架资产校验 —— CI 与本地共用同一脚本。
#   bash scripts/validate-assets.sh
# 任一检查失败则退出码非 0，并列出全部问题（不在第一处失败就停）。
set -uo pipefail

cd "$(dirname "$0")/.."

ERRORS=0
err()  { echo "  ✗ $*"; ERRORS=$((ERRORS+1)); }
warn() { echo "  ! $*"; }
section() { echo; echo "== $*"; }

# 读取 frontmatter 字段（仅支持单行 key: value）
fm_get() {
  awk -v key="$2" '
    NR==1 && $0!="---" { exit }
    NR>1 && $0=="---"  { exit }
    NR>1 {
      sub(/\r$/, "")
      if (index($0, key": ")==1) { print substr($0, length(key)+3); exit }
    }' "$1"
}

# 读取 yaml 顶层标量字段（去掉行尾注释与引号）
yaml_get() {
  awk -v key="$2" '
    { sub(/\r$/, "") }
    index($0, key":")==1 {
      v = substr($0, length(key)+2)
      sub(/[ \t]+#.*$/, "", v); gsub(/^[ \t]+|[ \t]+$/, "", v); gsub(/^["\x27]|["\x27]$/, "", v)
      print v; exit
    }' "$1"
}

# ---------------------------------------------------------------------------
section "1. 必需目录与文件"
for d in skills task-specs rules agents examples docs scripts; do
  [[ -d "$d" ]] || err "缺少目录: $d"
done
for f in AGENTS.md CLAUDE.md README.md CHANGELOG.md; do
  [[ -f "$f" ]] || err "缺少文件: $f"
done

# ---------------------------------------------------------------------------
section "2. Skill 结构与 frontmatter"
skill_count=0
for dir in skills/*/; do
  base="$(basename "$dir")"
  [[ "$base" == _template ]] && continue
  f="${dir%/}/SKILL.md"
  [[ "$base" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || err "Skill 目录需 kebab-case: $base"
  if [[ ! -f "$f" ]]; then err "缺少 $f"; continue; fi
  name="$(fm_get "$f" name)"
  desc="$(fm_get "$f" description)"
  [[ -n "$name" ]] || err "$f 缺少 frontmatter name"
  [[ -n "$name" && "$name" != "$base" ]] && err "$f 的 name ($name) 与目录名不一致"
  [[ -n "$desc" ]] || err "$f 缺少 frontmatter description"
  (( ${#desc} > 1024 )) && err "$f 的 description 超过 1024 字符"
  skill_count=$((skill_count+1))
done
(( skill_count >= 1 )) || err "至少需要 1 个非模板 Skill"
echo "  Skill 数：$skill_count"

# ---------------------------------------------------------------------------
section "3. Task Spec 命名与关联 Skill"
spec_count=0
for f in task-specs/*.md; do
  base="$(basename "$f")"
  [[ "$base" == _template.md ]] && continue
  [[ "$base" =~ ^[0-9]{2}-[a-z0-9]+(-[a-z0-9]+)*\.md$ ]] || err "Spec 命名需 NN-kebab-name.md: $base"
  skill_path="$(grep -E '关联 Skill' "$f" | head -1 | grep -oE 'skills/[a-z0-9_./-]+SKILL\.md' || true)"
  if [[ -z "$skill_path" ]]; then
    err "$base 缺少「关联 Skill」字段"
  elif [[ ! -f "$skill_path" ]]; then
    err "$base 关联的 Skill 不存在: $skill_path"
  fi
  spec_count=$((spec_count+1))
done
echo "  Spec 数：$spec_count"

# ---------------------------------------------------------------------------
section "4. task.yaml 工单引用"
yaml_count=0
while IFS= read -r -d '' y; do
  yaml_count=$((yaml_count+1))
  status="$(yaml_get "$y" status)"
  spec="$(yaml_get "$y" spec)"
  case "$status" in
    pending|ready|running|done|optional) ;;
    *) err "$y: status 须为 pending|ready|running|done|optional，实际为「$status」" ;;
  esac
  [[ -n "$spec" && -f "task-specs/$spec.md" ]] || err "$y: spec「$spec」在 task-specs/ 下不存在"
  [[ "$status" == pending ]] && continue   # 待填写模板不校验其余字段

  for k in goal skill spec_path output; do
    grep -qE "^$k:" "$y" || err "$y: 缺少字段 $k"
  done
  skill="$(yaml_get "$y" skill)"
  spec_path="$(yaml_get "$y" spec_path)"
  output="$(yaml_get "$y" output)"
  [[ -n "$skill" && -f "$skill" ]] || err "$y: skill 路径不存在: $skill"
  [[ "$spec_path" == "task-specs/$spec.md" ]] || err "$y: spec_path ($spec_path) 与 spec ($spec) 不一致"
  if [[ -n "$output" ]]; then
    [[ -d "$(dirname "$output")" ]] || err "$y: output 所在目录不存在: $output"
    [[ "$status" == done && ! -f "$output" ]] && err "$y: status=done 但产出不存在: $output"
  fi
  # input 下所有指向仓库内文件的值都必须存在
  while IFS= read -r p; do
    [[ -e "$p" ]] || err "$y: input 引用的文件不存在: $p"
  done < <(awk '
      { sub(/\r$/, "") }
      /^input:/ { inblk=1; next }
      inblk && /^[^ \t#]/ { inblk=0 }
      inblk && /^[ \t]+[A-Za-z_]+:[ \t]*/ {
        v=$0; sub(/^[ \t]+[A-Za-z_]+:[ \t]*/, "", v); sub(/[ \t]+#.*$/, "", v)
        if (v ~ /^(examples|skills|task-specs|rules|docs|agents)\/[^ ]+$/) print v
      }' "$y")
done < <(find examples -type f \( -name 'task.yaml' -o -name '*-task.yaml' \) -print0)
echo "  task.yaml 数：$yaml_count"

# ---------------------------------------------------------------------------
section "5. AI 工具入口同步（.claude/ · .cursor/）"
bash scripts/sync-ai-tools.sh --check >/dev/null 2>&1 \
  || err "skills/ 与 .claude/skills、.cursor/rules 不同步 → 运行 bash scripts/sync-ai-tools.sh"

# ---------------------------------------------------------------------------
section "6. Markdown 相对链接"
link_count=0
while IFS= read -r -d '' md; do
  mdir="$(dirname "$md")"
  while IFS= read -r target; do
    target="${target%%#*}"
    [[ -z "$target" ]] && continue
    link_count=$((link_count+1))
    [[ -e "$mdir/$target" ]] || err "$md: 链接目标不存在 → $target"
  done < <(awk '/^[ \t]*(```|~~~)/ { f = !f; next } !f' "$md" \
            | grep -oE '\]\([^) ]+\)' | sed -E 's/^\]\((.*)\)$/\1/' \
            | grep -vE '^(https?:|mailto:|#|<)' || true)
done < <(find . -type f -name '*.md' -not -path './.git/*' -not -path './.claude/*' -not -path './node_modules/*' -not -path './.playwright-mcp/*' -not -path './scenarios/*/recordings/*' -print0)
echo "  已检查链接：$link_count"

# ---------------------------------------------------------------------------
section "7. 敏感数据扫描"
# 允许的测试化名：13800001111（推荐）与 13800000000（规则文件中的反例）
SCAN_GLOBS=(--include='*.md' --include='*.yaml' --include='*.yml' --include='*.mdc' --include='*.json' --include='*.before' --include='*.toml' --include='*.ts')
# 本机产物不扫描：依赖、Playwright 输出、原始录制（均在 .gitignore）
SCAN_EXCLUDE=(--exclude-dir=.git --exclude-dir=node_modules --exclude-dir=.playwright-mcp --exclude-dir=recordings)
hits="$(grep -rnoE '(^|[^0-9])1[3-9][0-9]{9}([^0-9]|$)' "${SCAN_GLOBS[@]}" "${SCAN_EXCLUDE[@]}" . \
        | grep -vE '1380000(1111|0000)' || true)"
[[ -n "$hits" ]] && err "疑似真实手机号（请改用 13800001111）：" && echo "$hits" | sed 's/^/      /'
hits="$(grep -rnoE '(^|[^0-9])[1-9][0-9]{5}(19|20)[0-9]{2}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])[0-9]{3}[0-9Xx]([^0-9]|$)' "${SCAN_GLOBS[@]}" "${SCAN_EXCLUDE[@]}" . || true)"
[[ -n "$hits" ]] && err "疑似身份证号：" && echo "$hits" | sed 's/^/      /'
hits="$(grep -rnoE '(sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)' "${SCAN_GLOBS[@]}" "${SCAN_EXCLUDE[@]}" . || true)"
[[ -n "$hits" ]] && err "疑似密钥 / Token：" && echo "$hits" | sed 's/^/      /'
hits="$(grep -rnoE '[a-z][a-z0-9+]*://[^/ :@`]+:[^@ `]+@[^ `]+' "${SCAN_GLOBS[@]}" "${SCAN_EXCLUDE[@]}" . \
        | grep -vE '://user:pwd@' || true)"
[[ -n "$hits" ]] && err "疑似带密码的连接串（请改用环境变量）：" && echo "$hits" | sed 's/^/      /'
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  hits="$(git ls-files | grep -E '(^|/)(test-env\.toml|\.env(\..+)?)$' | grep -vE '\.example(\.toml)?$' || true)"
  [[ -n "$hits" ]] && err "环境 / 账号配置文件被纳入版本库（应只在本机）：" && echo "$hits" | sed 's/^/      /'
fi

# ---------------------------------------------------------------------------
section "8. 用例编号唯一性（同一文件内）"
TYPES='FUNC|EXCEPT|BOUND|PERF|SEC|UI|API|COM'
while IFS= read -r -d '' md; do
  dups="$(grep -oE "^\| *[A-Z][A-Z0-9]*-($TYPES)-[0-9]{3} *\|" "$md" \
          | sed -E 's/^\| *//; s/ *\|$//' | sort | uniq -d || true)"
  [[ -n "$dups" ]] && err "$md: 用例编号重复 → $(echo $dups)"
done < <(find examples -type f -name '*.md' -print0)

# ---------------------------------------------------------------------------
section "9. 脚本语法"
for s in scripts/*.sh; do
  bash -n "$s" 2>/dev/null || err "$s 存在语法错误"
done

# ---------------------------------------------------------------------------
echo
if (( ERRORS > 0 )); then
  echo "FAILED：$ERRORS 个问题"
  exit 1
fi
echo "PASSED：全部检查通过"
