"""The site's icons, made from the Forway city emblem, the same picture HusbandOutWorld's site uses for its icon.

Run once, whenever the emblem changes, and commit what it writes:
    python3 tools/icons.py <path to a HusbandOutWorld clone>

Reads (never changes): Legacy/Behind The Scenes/Illustrations/Emblems/Forway city emblem.png in that clone.
Writes: public/favicon.png (64px), public/icons/emblem-128.png (the header's logo), and the installed app's icons
(icon-192, icon-512, icon-maskable-512 with extra margin for Android's circle crop, apple-touch-icon 180px).
The sizes and margins match HusbandOutWorld's tools/pwa.py and tools/build.py, so both sites show the same icon.
Needs Pillow. The same emblem gives the same files, byte for byte (no dates in them).
"""
import os
import sys

from PIL import Image

BACKGROUND = (0x10, 0x17, 0x19)  # THEME_COLOR in src/lib/site.ts and --night in site.css: change all three
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def fit(img, size, scale, background=None):
    """img centred on a size x size canvas, taking `scale` of its width; transparent unless background."""
    canvas = Image.new('RGBA', (size, size), (*background, 255) if background else (0, 0, 0, 0))
    art = img.copy()
    art.thumbnail((round(size * scale), round(size * scale)), Image.LANCZOS)
    canvas.alpha_composite(art, ((size - art.width) // 2, (size - art.height) // 2))
    return canvas if not background else canvas.convert('RGB')


def save(img, *path):
    out = os.path.join(ROOT, 'public', *path)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    img.save(out, optimize=True)
    print('wrote', os.path.relpath(out, ROOT))


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = os.path.join(sys.argv[1], 'Legacy', 'Behind The Scenes', 'Illustrations', 'Emblems', 'Forway city emblem.png')
    art = Image.open(src).convert('RGBA')
    save(fit(art, 64, 1.0), 'favicon.png')
    save(fit(art, 128, 1.0), 'icons', 'emblem-128.png')
    save(fit(art, 192, 1.0), 'icons', 'icon-192.png')
    save(fit(art, 512, 1.0), 'icons', 'icon-512.png')
    save(fit(art, 512, 0.72, BACKGROUND), 'icons', 'icon-maskable-512.png')
    save(fit(art, 180, 0.86, BACKGROUND), 'icons', 'apple-touch-icon.png')


if __name__ == '__main__':
    main()
