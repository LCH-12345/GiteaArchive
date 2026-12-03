from PIL import Image
import os

root = r"F:\Database"

# 白色版 logo：底为纯白 255，字为 254/253/252；凡是略低于纯白都当字（缩小后不消失）
im = Image.open(os.path.join(root, "desaySV2.png")).convert("RGB")
out = Image.new("RGBA", im.size, (255, 255, 255, 0))
src, dst = im.load(), out.load()
w, h = im.size
for y in range(h):
    for x in range(w):
        v = src[x, y][0]
        dst[x, y] = (255, 255, 255, 0 if v >= 255 else 255)
out.save(os.path.join(root, "prototype", "desay-sv-white.png"))

# 蓝色版 logo：白底 → 透明，保留 #0054A2 主体与抗锯齿
im1 = Image.open(os.path.join(root, "desaySV.png")).convert("RGB")
out1 = Image.new("RGBA", im1.size, (0, 84, 162, 0))
s1, d1 = im1.load(), out1.load()
w1, h1 = im1.size
for y in range(h1):
    for x in range(w1):
        r, g, b = s1[x, y]
        a = max(0, min(255, 255 - min(r, g, b)))
        d1[x, y] = (0, 84, 162, a)
out1.save(os.path.join(root, "prototype", "desay-sv-blue.png"))

print("ok", os.path.getsize(os.path.join(root, "prototype", "desay-sv-white.png")),
      os.path.getsize(os.path.join(root, "prototype", "desay-sv-blue.png")))

# 安装包/快捷方式图标：蓝底圆角 + 白色字样（取 desaySV2 的白色 alpha）
icon_dir = os.path.join(root, "assets")
os.makedirs(icon_dir, exist_ok=True)
mark = Image.open(os.path.join(root, "prototype", "desay-sv-white.png")).convert("RGBA")
bbox = mark.getbbox()
mark = mark.crop(bbox)
canvas = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
from PIL import ImageDraw

draw = ImageDraw.Draw(canvas)
draw.rounded_rectangle([8, 8, 248, 248], radius=52, fill=(0, 84, 162, 255))
target_w = 200
scale = target_w / mark.width
mark = mark.resize((target_w, max(1, round(mark.height * scale))), Image.LANCZOS)
canvas.alpha_composite(mark, ((256 - mark.width) // 2, (256 - mark.height) // 2))
canvas.save(os.path.join(icon_dir, "desay.ico"), sizes=[(256, 256), (64, 64), (48, 48), (32, 32), (16, 16)])
print("icon ok", os.path.getsize(os.path.join(icon_dir, "desay.ico")))
