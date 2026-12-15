"""Rebuild the open edition's typographic badges. No game images are required."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess

from PIL import Image, ImageDraw, ImageFont

parser = argparse.ArgumentParser()
parser.add_argument("font", help="Path to a Chinese TrueType font or collection")
font = ImageFont.truetype(parser.parse_args().font, 78)
root = Path(__file__).resolve().parents[1]
output = root / ".local/artwork"
subprocess.run(["node", "windows/gui/prepare-display.mjs", str(output)], cwd=root, check=True)
catalog = json.loads((output / "catalog.json").read_text(encoding="utf-8"))
assets = root / "dist/assets"
colors = ["#bd7854", "#ab5142", "#bb985b", "#70978d", "#9f7880"]
seen = set()
for item in catalog["bosses"] + catalog["equipment"]:
    key = item["image"]
    if not key or key in seen:
        continue
    seen.add(key)
    path = assets / Path(key).with_suffix(".webp")
    path.parent.mkdir(parents=True, exist_ok=True)
    seed = hashlib.sha256(key.encode()).digest()
    ink = colors[seed[0] % len(colors)]
    icon = Image.new("RGBA", (288, 288))
    pen = ImageDraw.Draw(icon)
    pen.ellipse((25, 25, 263, 263), fill="#211d20", outline=ink, width=3)
    start = seed[1] % 90
    for angle in range(start, start + 360, 90):
        pen.arc((31, 31, 257, 257), angle, angle + 83, fill=ink, width=7)
    name = item["name"].split(" · ")[0].split("：")[-1]
    text = "".join(re.findall("[一-鿿]", name))[-2:]
    pen.text((144, 144), text, font=font, fill="#f1dfbc", anchor="mm")
    icon.save(path, lossless=True)

# The background keeps the file name used by the released Toy and poster.
sky = Image.new("RGB", (1440, 810), "#302632")
pen = ImageDraw.Draw(sky)
pen.ellipse((916, 50, 1196, 330), fill="#be805a")
for i, color in enumerate(["#68484a", "#503a42", "#372c35", "#261e25", "#17161b"]):
    ridge = [(x, 270 + i * 90 + 86 * math.sin(x / 200 + i * 2)
              + 39 * math.cos(x / 58 + i) + 8 * math.sin(x / 12)) for x in range(1441)]
    pen.polygon([(0, 810), *ridge, (1440, 810)], fill=color)
(assets / "backgrounds").mkdir(exist_ok=True)
sky.save(assets / "backgrounds/temple.webp", quality=92)
