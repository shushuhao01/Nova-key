#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
为 uploads 目录下已上传的历史图片批量补生成缩略图（与后端上传时的规则一致）。

规则：
  - 原图完全不修改、不覆盖；
  - 在 <uploads>/thumbs/ 下生成同名缩略图，最长边不超过 800px；
  - 原图本身最长边不超过 800px 时直接复制原文件，保证列表图不会 404；
  - 仅处理 .jpg/.jpeg/.png；gif/webp/svg 等跳过（前端会自动回退原图）；
  - 按 EXIF 方向摆正，避免手机拍摄的图缩略图被旋转；
  - 已存在且比原图新的缩略图会跳过，可重复执行。

用法（在宿主机项目根目录执行）：
    python3 scripts/generate-thumbnails.py                  # 默认处理 ./uploads
    python3 scripts/generate-thumbnails.py --dir /path/to/uploads
    python3 scripts/generate-thumbnails.py --dry-run        # 只统计，不写文件
    python3 scripts/generate-thumbnails.py --edge 800 --quality 85

依赖：
    pip3 install Pillow        # Debian/Ubuntu 也可：apt install python3-pil
"""

import argparse
import os
import shutil
import sys

try:
    from PIL import Image, ImageOps
except ImportError:
    sys.exit("缺少 Pillow，请先安装：pip3 install Pillow（或 apt install python3-pil）")

SUPPORTED_EXTS = (".jpg", ".jpeg", ".png")
DEFAULT_EDGE = 800
DEFAULT_QUALITY = 85


def human_size(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f}{unit}" if unit == "B" else f"{n:.1f}{unit}"
        n /= 1024


def generate_one(src: str, dst: str, edge: int, quality: int) -> tuple[int, int]:
    """生成单张缩略图，返回 (原图字节数, 缩略图字节数)"""
    im = Image.open(src)
    im = ImageOps.exif_transpose(im)  # 按 EXIF 方向摆正

    if max(im.size) <= edge:
        shutil.copy2(src, dst)
    else:
        im.thumbnail((edge, edge), Image.LANCZOS)
        ext = os.path.splitext(src)[1].lower()
        if ext in (".jpg", ".jpeg"):
            im.convert("RGB").save(dst, "JPEG", quality=quality, optimize=True, progressive=True)
        else:
            im.save(dst, "PNG", optimize=True)

    # 缩略图沿用原图的时间与权限/属主，保持与后端生成的一致
    shutil.copystat(src, dst)
    try:
        st = os.stat(src)
        os.chown(dst, st.st_uid, st.st_gid)
    except (AttributeError, PermissionError, OSError):
        pass

    return os.path.getsize(src), os.path.getsize(dst)


def main() -> None:
    parser = argparse.ArgumentParser(description="为已有商品图片批量补生成列表缩略图（原图不动）")
    parser.add_argument("--dir", default=os.path.join(os.getcwd(), "uploads"),
                        help="uploads 目录路径，默认 ./uploads")
    parser.add_argument("--edge", type=int, default=DEFAULT_EDGE, help="缩略图最长边，默认 800")
    parser.add_argument("--quality", type=int, default=DEFAULT_QUALITY, help="JPEG 质量 1-100，默认 85")
    parser.add_argument("--dry-run", action="store_true", help="只统计，不实际写文件")
    args = parser.parse_args()

    upload_dir = os.path.abspath(args.dir)
    if not os.path.isdir(upload_dir):
        sys.exit(f"目录不存在：{upload_dir}")

    thumbs_dir = os.path.join(upload_dir, "thumbs")
    if not args.dry_run:
        os.makedirs(thumbs_dir, exist_ok=True)

    created = skipped = failed = 0
    total_saved = 0

    for name in sorted(os.listdir(upload_dir)):
        src = os.path.join(upload_dir, name)
        if not os.path.isfile(src) or os.path.splitext(name)[1].lower() not in SUPPORTED_EXTS:
            continue

        dst = os.path.join(thumbs_dir, name)
        if os.path.exists(dst) and os.path.getmtime(dst) >= os.path.getmtime(src):
            skipped += 1
            continue

        if args.dry_run:
            created += 1
            continue

        try:
            src_size, dst_size = generate_one(src, dst, args.edge, args.quality)
        except Exception as exc:  # 单张失败不影响其它图片
            failed += 1
            print(f"[失败] {name}: {exc}")
            continue

        created += 1
        total_saved += max(0, src_size - dst_size)
        print(f"[完成] {name}: {human_size(src_size)} -> {human_size(dst_size)}")

    action = "待生成" if args.dry_run else "已生成"
    print("-" * 50)
    print(f"{action} {created} 张，跳过 {skipped} 张，失败 {failed} 张")
    if not args.dry_run and total_saved:
        print(f"合计节省约 {human_size(total_saved)}")
    if args.dry_run:
        print("（--dry-run 模式，未写入任何文件）")


if __name__ == "__main__":
    main()
