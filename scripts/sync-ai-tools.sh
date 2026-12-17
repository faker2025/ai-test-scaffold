#!/usr/bin/env bash
# 把 skills/<name>/SKILL.md 同步为各 AI 工具的原生入口：
#   - Claude Code : .claude/skills/<name>/SKILL.md （薄包装，指回源 SOP）
#   - Cursor      : .cursor/rules/skill-<name>.mdc + .cursor/rules/agents.mdc
#
# 用法：
#   bash scripts/sync-ai-tools.sh          # 生成 / 更新
#   bash scripts/sync-ai-tools.sh --check  # 只检查是否已同步（CI 用），不写文件
#
# 唯一事实源是 skills/ 下的 SKILL.md；生成物不要手改。
set -euo pipefail

cd "$(dirname "$0")/.."

MODE="${1:-write}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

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

mkdir -p "$OUT/.claude/skills" "$OUT/.cursor/rules"

cat > "$OUT/.cursor/rules/agents.mdc" <<'EOF'
---
description: 本仓库全局家规（强制工作流 / GRR / 三层审核 / 防幻觉 / 安全边界）
globs:
alwaysApply: true
---
<!-- 自动生成：scripts/sync-ai-tools.sh，勿手改 -->

在本仓库执行任何任务前，必须读取并遵守 @AGENTS.md 。
主题规则按需加载：@rules/testing-standards.md @rules/anti-hallucination.md @rules/security-boundary.md
EOF

for src in skills/*/SKILL.md; do
  dir="$(basename "$(dirname "$src")")"
  [[ "$dir" == _template ]] && continue
  name="$(fm_get "$src" name)"
  desc="$(fm_get "$src" description)"
  if [[ -z "$name" || -z "$desc" ]]; then
    echo "ERROR: $src 缺少 frontmatter 的 name 或 description" >&2
    exit 1
  fi
  if [[ "$name" != "$dir" ]]; then
    echo "ERROR: $src 的 name ($name) 与目录名 ($dir) 不一致" >&2
    exit 1
  fi

  mkdir -p "$OUT/.claude/skills/$name"
  cat > "$OUT/.claude/skills/$name/SKILL.md" <<EOF
---
name: $name
description: $desc
---
<!-- 自动生成：scripts/sync-ai-tools.sh，勿手改。源文件：skills/$name/SKILL.md -->

本 Skill 的完整 SOP 位于仓库内 \`skills/$name/SKILL.md\`。

1. 先完整读取 \`skills/$name/SKILL.md\`，严格按其「前置依赖 → 执行步骤 → 输出格式 → 验收标准」执行。
2. 同时遵守仓库根 \`AGENTS.md\`（强制工作流、GRR 自检、防幻觉、安全边界）。
3. 前置依赖缺失时，输出缺失清单并停止，禁止编造。
EOF

  cat > "$OUT/.cursor/rules/skill-$name.mdc" <<EOF
---
description: $desc
globs:
alwaysApply: false
---
<!-- 自动生成：scripts/sync-ai-tools.sh，勿手改。源文件：skills/$name/SKILL.md -->

完整读取 @skills/$name/SKILL.md 并严格按其 SOP 执行；同时遵守 @AGENTS.md 。
EOF
done

if [[ "$MODE" == "--check" ]]; then
  rc=0
  for d in .claude/skills .cursor/rules; do
    if ! diff -r "$OUT/$d" "$d" >/dev/null 2>&1; then
      echo "OUT OF SYNC: $d" >&2
      diff -r "$OUT/$d" "$d" >&2 || true
      rc=1
    fi
  done
  [[ $rc -eq 0 ]] && echo "OK: AI 工具入口与 skills/ 同步" || echo "请运行 bash scripts/sync-ai-tools.sh 后提交" >&2
  exit $rc
fi

rm -rf .claude/skills .cursor/rules
mkdir -p .claude .cursor
cp -r "$OUT/.claude/skills" .claude/skills
cp -r "$OUT/.cursor/rules" .cursor/rules
echo "已同步：$(ls .claude/skills | wc -l | tr -d ' ') 个 Skill → .claude/skills/ 与 .cursor/rules/"
