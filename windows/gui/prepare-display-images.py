"""Build-time conversion only; the distributed EXE contains the resulting PNGs."""
from pathlib import Path
import json
import sys
from PIL import Image

output = Path(sys.argv[1]).resolve()
inputs = output / 'image-inputs.json'
items = json.loads(inputs.read_text(encoding='utf-8'))
for item in items:
    target = (output / item['target']).resolve()
    if not target.is_relative_to(output) or target.suffix != '.png':
        raise ValueError('Invalid display image target')
    width = item['width']
    if width not in (96, 128):
        raise ValueError('Unexpected display thumbnail size')
    with Image.open(item['source']) as original:
        image = original.convert('RGBA')
        image.thumbnail((width, width), Image.Resampling.LANCZOS)
        square = Image.new('RGBA', (width, width))
        square.alpha_composite(image, ((width-image.width)//2, (width-image.height)//2))
        target.parent.mkdir(parents=True, exist_ok=True)
        square.save(target, optimize=True, compress_level=9)
# This temporary manifest contains local source paths and is never distributed.
inputs.unlink()
print(json.dumps({'images':len(items),'pngBytes':sum((output/item['target']).stat().st_size for item in items)}))
