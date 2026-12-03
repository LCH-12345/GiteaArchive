"""生成 GiteaArchive 应用图标（assets/giteaarchive.ico）。

设计：品牌蓝 #0054A2 圆角方块 + 白色软件名。
- 48px 及以上：完整 “GiteaArchive” 字标（自动缩放适配宽度）。
- 32px 及以下：字标无法辨认，改用 “GA” 字母组合。
运行：python scripts/make-app-icon.py
"""
from PIL import Image, ImageDraw, ImageFont
import io
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "giteaarchive.ico")
BLUE = (0, 84, 162, 255)
WHITE = (255, 255, 255, 255)
BOLD = r"C:\Windows\Fonts\segoeuib.ttf"
SIZES = [16, 24, 32, 48, 64, 128, 256]


def draw(size: int) -> Image.Image:
    scale = 8  # 先按 8 倍画再缩小，边缘更干净
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    radius = int(round(s * 0.22))
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=radius, fill=BLUE)

    text = "GiteaArchive" if size >= 48 else "GA"
    target = s * (0.86 if size >= 48 else 0.62)
    lo, hi = 1, int(s * 0.6)
    best = None
    while lo <= hi:
        mid = (lo + hi) // 2
        font = ImageFont.truetype(BOLD, mid)
        box = d.textbbox((0, 0), text, font=font)
        w, h = box[2] - box[0], box[3] - box[1]
        if w <= target:
            best = (font, box, w, h)
            lo = mid + 1
        else:
            hi = mid - 1
    font, box, w, h = best
    x = (s - w) / 2 - box[0]
    y = (s - h) / 2 - box[1]
    d.text((x, y), text, font=font, fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


def write_ico(path: str, images: list) -> None:
    """手写 ICO：每档尺寸用各自绘制的 PNG 帧，避免 Pillow 只缩放大图。"""
    import struct

    blobs = []
    for img in images:
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        blobs.append(buf.getvalue())

    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = b""
    for img, blob in zip(images, blobs):
        size = img.size[0]
        entries += struct.pack(
            "<BBBBHHII",
            0 if size >= 256 else size,
            0 if size >= 256 else size,
            0,
            0,
            1,
            32,
            len(blob),
            offset,
        )
        offset += len(blob)
    with open(path, "wb") as f:
        f.write(header + entries + b"".join(blobs))


frames = [draw(size) for size in SIZES]
os.makedirs(os.path.dirname(OUT), exist_ok=True)
write_ico(OUT, frames)
print("ok", OUT, os.path.getsize(OUT))
