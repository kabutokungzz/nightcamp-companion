"""Draws build/icon.png (512 px) — our own mark: a camp tent under a crescent moon.
Run: python build/make_icon.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageChops, ImageFilter

S = 512
OUT = Path(__file__).with_name("icon.png")

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# rounded tile
d.rounded_rectangle([14, 14, S - 14, S - 14], radius=116, fill=(20, 17, 36, 255), outline=(59, 53, 102, 255), width=8)

# soft moon glow
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.ellipse([286, 70, 486, 270], fill=(244, 213, 141, 70))
glow = glow.filter(ImageFilter.GaussianBlur(26))
img.alpha_composite(glow)

# crescent moon (gold disc minus an offset disc)
disc = Image.new("L", (S, S), 0)
ImageDraw.Draw(disc).ellipse([300, 84, 462, 246], fill=255)
cut = Image.new("L", (S, S), 0)
ImageDraw.Draw(cut).ellipse([344, 62, 506, 224], fill=255)
moon_mask = ImageChops.subtract(disc, cut)
moon = Image.new("RGBA", (S, S), (244, 213, 141, 255))
img.alpha_composite(Image.composite(moon, Image.new("RGBA", (S, S), (0, 0, 0, 0)), moon_mask))

d = ImageDraw.Draw(img)

# ground
d.rounded_rectangle([96, 392, 356, 408], radius=8, fill=(59, 53, 102, 255))

# tent body + doorway
d.polygon([(112, 392), (222, 258), (332, 392)], fill=(167, 139, 250, 255))
d.polygon([(160, 392), (222, 300), (284, 392)], fill=(26, 22, 44, 255))
d.line([(222, 258), (222, 300)], fill=(244, 213, 141, 255), width=9)
d.line([(112, 392), (222, 258)], fill=(139, 110, 226, 255), width=4)
d.line([(332, 392), (222, 258)], fill=(139, 110, 226, 255), width=4)

# stars
for cx, cy, r, a in [(132, 150, 5, 255), (178, 108, 3, 200), (96, 214, 3, 170), (360, 318, 4, 220)]:
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(244, 213, 141, a))

# small camp fire spark at the doorway
d.ellipse([210, 344, 234, 368], fill=(244, 213, 141, 255))
d.ellipse([214, 348, 230, 364], fill=(255, 240, 200, 255))

img.save(OUT)
print(OUT, img.size)
