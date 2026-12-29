#!/usr/bin/env bash
set -euo pipefail

# 小玉（传书）· Linux 一键安装脚本
# 仅统计本地 AI 工具纯数字用量与作息节律，绝不读取对话正文与源码。

INSTALL_DIR="${TASHAN_STONE_DIR:-$HOME/.tashan-stone}"
BASE_URL="${TASHAN_STONE_URL:-https://preview.tashan.ac.cn/quota}"

echo "=== 正在安装「小玉」Linux 客户端 ==="
mkdir -p "$INSTALL_DIR"

if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$BASE_URL/agent.py" -o "$INSTALL_DIR/agent.py"
  curl -fsSL "$BASE_URL/assets/pet_working.png" -o "$INSTALL_DIR/xiaoyu.png" 2>/dev/null || true
elif command -v wget >/dev/null 2>&1; then
  wget -qO "$INSTALL_DIR/agent.py" "$BASE_URL/agent.py"
  wget -qO "$INSTALL_DIR/xiaoyu.png" "$BASE_URL/assets/pet_working.png" 2>/dev/null || true
else
  echo "错误：需要 curl 或 wget。" >&2
  exit 1
fi
chmod +x "$INSTALL_DIR/agent.py"

if ! command -v python3 >/dev/null 2>&1; then
  echo "错误：未检测到 python3，请先安装 Python 3.8+。" >&2
  exit 1
fi

# 若存在桌面环境，写入带小玉图标的 .desktop 快捷入口（直接打开传书）
if [[ -d "$HOME/.local/share/applications" ]] || [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
  mkdir -p "$HOME/.local/share/applications"
  cat > "$HOME/.local/share/applications/xiaoyu-chuanshu.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=小玉
Comment=传书桌面入口与小玉伴侣
Exec=xdg-open ${BASE_URL}/
Icon=${INSTALL_DIR}/xiaoyu.png
Terminal=false
Categories=Network;Chat;Utility;
EOF
fi

echo "✓ 已安装到 $INSTALL_DIR/agent.py"
echo "接下来执行一行浏览器一键登录即可自动同步："
echo "  python3 \"$INSTALL_DIR/agent.py\" --login --server \"$BASE_URL\""
