#!/usr/bin/env bash
set -euo pipefail

# 小玉（传书桌面客户端）· macOS 一键安装脚本
# 下载官方带小玉经典图标的 DMG，自动安装「小玉.app」并启动，打开后点「在浏览器中登录」即可。

BASE_URL="${XIAOYU_URL:-https://preview.tashan.ac.cn/quota}"
DMG_URL="$BASE_URL/downloads/Xiaoyu-macOS.dmg"
TMP_DIR="$(mktemp -d /tmp/xiaoyu-install.XXXXXX)"
DMG_FILE="$TMP_DIR/Xiaoyu-macOS.dmg"
MNT_DIR="$TMP_DIR/mnt"

cleanup() {
  if [[ -d "$MNT_DIR" ]]; then
    hdiutil detach "$MNT_DIR" -quiet 2>/dev/null || true
  fi
  rm -rf "$TMP_DIR" 2>/dev/null || true
}
trap cleanup EXIT

echo "=== 正在安装「小玉」macOS 客户端 ==="
curl -fsSL "$DMG_URL" -o "$DMG_FILE"

mkdir -p "$MNT_DIR"
hdiutil attach "$DMG_FILE" -mountpoint "$MNT_DIR" -nobrowse -quiet

SRC_APP="$(find "$MNT_DIR" -maxdepth 2 -name "*.app" | head -n 1)"
if [[ -z "$SRC_APP" ]]; then
  echo "错误：安装包中未找到应用程序。" >&2
  exit 1
fi

APP_NAME="$(basename "$SRC_APP")"
TARGET_DIR="/Applications"
if [[ ! -w "$TARGET_DIR" ]]; then
  TARGET_DIR="$HOME/Applications"
  mkdir -p "$TARGET_DIR"
fi
DEST_APP="$TARGET_DIR/$APP_NAME"

# 关闭正在运行的旧实例（若有）
osascript -e 'tell application "小玉" to quit' 2>/dev/null || true
pkill -f "小玉.app/Contents/MacOS/" 2>/dev/null || true
sleep 0.4

rm -rf "$DEST_APP"
cp -R "$SRC_APP" "$DEST_APP"
xattr -dr com.apple.quarantine "$DEST_APP" 2>/dev/null || true

echo "✓ 已安装到 $DEST_APP"
open "$DEST_APP"
echo "✓ 已启动「小玉」！请在弹出的窗口中点击「在浏览器中登录」即可一键上线。"
