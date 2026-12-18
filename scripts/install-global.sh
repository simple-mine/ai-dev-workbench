#!/bin/sh
# aidp 团队一键安装：全局 aidp 命令 + ZCode skills
# 用法：clone 平台仓库后，在仓库根执行  sh scripts/install-global.sh
set -e

# 平台仓库根（脚本自身所在目录的上一级）
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Windows 风格路径（Git Bash 的 pwd -W；非 Git Bash 环境退化为普通路径）
ROOT_WIN="$(cd "$ROOT" && pwd -W 2>/dev/null || pwd)"

if ! command -v npm >/dev/null 2>&1; then
  echo "✗ 未找到 npm（需要 node ≥ 20 + pnpm）" >&2
  exit 1
fi

# 1. 依赖
(cd "$ROOT" && pnpm install --silent)

# 2. 全局 aidp 命令（转发 shim，bash + cmd 双格式）
BIN_DIR="$(npm prefix -g)"
cat > "$BIN_DIR/aidp" <<EOF
#!/bin/sh
exec pnpm --silent --dir "$ROOT_WIN" aidp "\$@"
EOF
printf '@echo off\npnpm --silent --dir "%s" aidp %%*\n' "$ROOT_WIN" > "$BIN_DIR/aidp.cmd"
echo "✓ 全局命令 aidp → $BIN_DIR/aidp（平台仓库 $ROOT_WIN）"

# 3. ZCode skills
SKILL_DIR="$HOME/.agents/skills"
mkdir -p "$SKILL_DIR"
for s in kb-onboard kb-writeback kb-archive; do
  rm -rf "$SKILL_DIR/$s"
  cp -r "$ROOT/skills/$s" "$SKILL_DIR/"
done
echo "✓ skills 安装 → $SKILL_DIR/kb-onboard, kb-writeback, kb-archive"

echo ""
echo "下一步："
echo "  1) 自检：              aidp doctor"
echo "  2) 项目启用提交门禁：  cd <项目> && git config core.hooksPath .githooks（每项目一次）"
echo "  3) 接入项目：在 ZCode 里打开项目说「接入这个项目」（kb-onboard skill 全程执行）"
