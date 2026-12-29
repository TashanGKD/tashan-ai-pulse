#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BIN="$SCRIPT_DIR/mac/TashanPet"
SRC="$SCRIPT_DIR/mac/TashanPet.swift"
PROTOCOL="$SCRIPT_DIR/mac/PetProtocol.swift"
PLIST="$HOME/Library/LaunchAgents/cn.ac.tashan.pet.plist"
LABEL="cn.ac.tashan.pet"

if [[ "${1:-}" == "--uninstall-autostart" ]]; then
  launchctl unload "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  pkill -f "$BIN" 2>/dev/null || true
  echo "已关闭小玉桌宠的开机自启并退出。"
  exit 0
fi

if [[ -x "$BIN" && ! "$SRC" -nt "$BIN" && ! "$PROTOCOL" -nt "$BIN" ]]; then
  if "$BIN" --wake-if-running; then
    echo "已唤回小玉。"
    exit 0
  fi
else
  echo "Building 小玉（XiaoYu · macOS native）..."
  swiftc -parse-as-library -O -framework Cocoa -framework WebKit -framework Network -framework AVFoundation -framework Accelerate -framework CryptoKit "$SRC" "$PROTOCOL" -o "$BIN"
fi

# Register macOS LaunchAgent so pet starts automatically after reboot/login
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${BIN}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>TASHAN_PET_DIR</key>
    <string>${SCRIPT_DIR}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>/tmp/tashan-pet.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/tashan-pet.log</string>
</dict>
</plist>
EOF

# Unload old instance cleanly and launch via LaunchAgent
launchctl unload "$PLIST" 2>/dev/null || true
pkill -f "$BIN" 2>/dev/null || true
sleep 0.3
launchctl load -w "$PLIST"

echo "小玉（他山出品）已启动，并已配置开机自启（${PLIST}）！"
echo "提示：右键桌宠可改名/换肤/隐藏；若隐藏，可在网页看板或顶部菜单栏 ◆ 一键唤回。"
echo "如需取消开机自启，运行：bash pet/run_mac.sh --uninstall-autostart"
