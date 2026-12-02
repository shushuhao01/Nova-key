#!/usr/bin/env bash
# 为已有商品图片批量补生成列表缩略图（原图不动）。
# 自动检测并安装 Pillow，实现与后端上传时的缩略图规则一致。
#
# 用法（任意目录均可执行）：
#   bash scripts/generate-thumbnails.sh                 # 默认处理 <项目根>/uploads
#   ./scripts/generate-thumbnails.sh --dry-run          # 只统计，不写文件
#   ./scripts/generate-thumbnails.sh --dir /path/to/uploads --edge 800 --quality 85

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PY_SCRIPT="$SCRIPT_DIR/generate-thumbnails.py"

if [ ! -f "$PY_SCRIPT" ]; then
  echo "找不到 $PY_SCRIPT" >&2
  exit 1
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "未找到 python3，请先安装：apt install -y python3" >&2
  exit 1
fi

# ── 确保 Pillow 可用，缺失时尝试自动安装 ──
if ! python3 -c "import PIL" >/dev/null 2>&1; then
  echo "未检测到 Pillow，正在自动安装..."
  if command -v pip3 >/dev/null 2>&1; then
    pip3 install --quiet Pillow >/dev/null 2>&1 || \
      pip3 install --quiet --break-system-packages Pillow >/dev/null 2>&1 || true
  fi
  if ! python3 -c "import PIL" >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
    apt-get update -qq >/dev/null 2>&1 || true
    apt-get install -y -qq python3-pil >/dev/null 2>&1 || true
  fi
  if ! python3 -c "import PIL" >/dev/null 2>&1; then
    echo "Pillow 安装失败，请手动执行：pip3 install Pillow 或 apt install -y python3-pil" >&2
    exit 1
  fi
  echo "Pillow 安装完成"
fi

# 未指定 --dir 时默认使用项目根目录下的 uploads
has_dir=0
for arg in "$@"; do
  if [ "$arg" = "--dir" ]; then
    has_dir=1
    break
  fi
done
if [ "$has_dir" -eq 0 ]; then
  set -- --dir "$ROOT_DIR/uploads" "$@"
fi

exec python3 "$PY_SCRIPT" "$@"
