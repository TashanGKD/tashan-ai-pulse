#!/usr/bin/env bash
set -euo pipefail

# 他山之石（Tashan Stone）· Linux / CLI 一键安装脚本
# 仅统计本地 AI 工具用量指标与人机工作时长，绝不读取对话正文与源码。

INSTALL_DIR="${TASHAN_STONE_DIR:-$HOME/.tashan-stone}"
BASE_URL="${TASHAN_STONE_URL:-https://preview.tashan.ac.cn/quota}"

echo "=== 安装「他山之石」Linux 客户端 ==="
mkdir -p "$INSTALL_DIR"

if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$BASE_URL/agent.py" -o "$INSTALL_DIR/agent.py"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "$INSTALL_DIR/agent.py" "$BASE_URL/agent.py"
else
  echo "错误：需要 curl 或 wget。" >&2
  exit 1
fi
chmod +x "$INSTALL_DIR/agent.py"

if ! command -v python3 >/dev/null 2>&1; then
  echo "错误：未检测到 python3，请先安装 Python 3.8+。" >&2
  exit 1
fi

echo "✓ 已下载到 $INSTALL_DIR/agent.py"
echo ""
echo "接下来可执行："
echo "  1) 预览本地用量（纯只读，不上传）："
echo "     python3 \"$INSTALL_DIR/agent.py\" --preview-worldline"
echo "  2) 检查或一键更新 Linux 客户端："
echo "     python3 \"$INSTALL_DIR/agent.py\" --check-update"
echo "     python3 \"$INSTALL_DIR/agent.py\" --self-update"
echo "  3) 绑定账号并开始同步："
echo "     python3 \"$INSTALL_DIR/agent.py\" --server \"$BASE_URL/api/ingest\" --token <你的设备令牌>"
echo ""
echo "文档与源码：https://github.com/TashanGKD/tashan-ai-pulse"
