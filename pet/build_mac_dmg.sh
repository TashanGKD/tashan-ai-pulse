#!/usr/bin/env bash
set -euo pipefail

# 构建带经典小玉图标的 macOS 一体化客户端「小玉.app」与 DMG 安装包
# 输出：docs/releases/TashanStone-macOS-arm64.dmg（同时供 /downloads/Xiaoyu-macOS.dmg 提供下载）

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VER="$(tr -d ' \t\r\n' < "$ROOT/pet/VERSION")"
STAGE="$(mktemp -d /tmp/xiaoyu-dmg-build.XXXXXX)"
APP="$STAGE/小玉.app"
OUT_DMG="$ROOT/docs/releases/TashanStone-macOS-arm64.dmg"

cleanup() {
  rm -rf "$STAGE" 2>/dev/null || true
}
trap cleanup EXIT

echo "=== 1. 编译原生 Swift 二进制（v${VER}）==="
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/pet/ui" "$APP/Contents/Resources/pet/assets" "$APP/Contents/Resources/plugins"

swiftc -parse-as-library -O \
  -framework Cocoa -framework WebKit -framework Network -framework AVFoundation -framework Accelerate -framework CryptoKit \
  "$ROOT/pet/mac/TashanPet.swift" "$ROOT/pet/mac/PetProtocol.swift" \
  -o "$APP/Contents/MacOS/Xiaoyu"

# 同步更新仓库内的 pet/mac/TashanPet 以保持兼容
cp "$APP/Contents/MacOS/Xiaoyu" "$ROOT/pet/mac/TashanPet"

echo "=== 2. 注入经典小玉图标与资源（含内置 agent.py）==="
cp "$ROOT/pet/assets/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
cp "$ROOT/pet/manifest.json" "$APP/Contents/Resources/pet/manifest.json"
cp "$ROOT/pet/VERSION" "$APP/Contents/Resources/pet/VERSION"
cp "$ROOT/pet/ui/index.html" "$APP/Contents/Resources/pet/ui/index.html"
cp -R "$ROOT/pet/assets/sprites" "$APP/Contents/Resources/pet/assets/sprites"
cp "$ROOT/agent.py" "$APP/Contents/Resources/agent.py"
chmod +x "$APP/Contents/Resources/agent.py"

# 轻量插件元数据（不把大音频文件打包进安装包，保持安装包 ~2 MB）
cp "$ROOT/plugins/registry.json" "$APP/Contents/Resources/plugins/registry.json"
if [[ -f "$ROOT/plugins/classical-radio/tracks.json" ]]; then
  mkdir -p "$APP/Contents/Resources/plugins/classical-radio"
  cp "$ROOT/plugins/classical-radio/tracks.json" "$APP/Contents/Resources/plugins/classical-radio/tracks.json"
  [[ -f "$ROOT/plugins/classical-radio/widget.html" ]] && cp "$ROOT/plugins/classical-radio/widget.html" "$APP/Contents/Resources/plugins/classical-radio/widget.html"
  [[ -f "$ROOT/plugins/classical-radio/plugin.json" ]] && cp "$ROOT/plugins/classical-radio/plugin.json" "$APP/Contents/Resources/plugins/classical-radio/plugin.json"
fi

cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>小玉</string>
  <key>CFBundleExecutable</key>
  <string>Xiaoyu</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>cn.ac.tashan.xiaoyu</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>小玉</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${VER}</string>
  <key>CFBundleVersion</key>
  <string>${VER}</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

# Ad-hoc 签名以提升本地运行稳定性
codesign --force --deep --sign - "$APP" 2>/dev/null || true

echo "=== 3. 打包带小玉卷标图标的 DMG ==="
DMG_SRC="$STAGE/dmg_root"
mkdir -p "$DMG_SRC"
cp -R "$APP" "$DMG_SRC/小玉.app"
ln -s /Applications "$DMG_SRC/Applications"
cp "$ROOT/pet/assets/AppIcon.icns" "$DMG_SRC/.VolumeIcon.icns"

TMP_DMG="$STAGE/xiaoyu_rw.dmg"
hdiutil create -volname "小玉" -srcfolder "$DMG_SRC" -ov -format UDRW "$TMP_DMG" >/dev/null

# 设置卷标自定义图标标志（若系统含 SetFile）
if command -v SetFile >/dev/null 2>&1; then
  MNT="$STAGE/mnt"
  mkdir -p "$MNT"
  hdiutil attach "$TMP_DMG" -mountpoint "$MNT" -nobrowse -quiet
  SetFile -a C "$MNT" || true
  hdiutil detach "$MNT" -quiet
fi

mkdir -p "$(dirname "$OUT_DMG")"
rm -f "$OUT_DMG"
hdiutil convert "$TMP_DMG" -format UDZO -imagekey zlib-level=9 -o "$OUT_DMG" >/dev/null

SIZE_H="$(du -h "$OUT_DMG" | awk '{print $1}')"
SHA="$(shasum -a 256 "$OUT_DMG" | awk '{print $1}')"
echo "✓ DMG 构建成功：$OUT_DMG (${SIZE_H})"
echo "✓ SHA-256: $SHA"
