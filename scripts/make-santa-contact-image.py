#!/usr/bin/env python3
"""Draws public/santa-contact.png, Santa's iMessage contact photo.

512x512, opaque, full bleed (iMessage crops it to a circle): a vertical gradient from coral at the
top to deep red-orange at the bottom, with the Santa emoji centered at about 47% of the width.

Run from the repo root:  python3 scripts/make-santa-contact-image.py [output.png]
Needs Pillow and the Noto Color Emoji font (fonts-noto-color-emoji on Debian/Ubuntu).
"""
import sys
from PIL import Image, ImageDraw, ImageFont

SIZE = 512
TOP = (0xF0, 0x88, 0x6D)      # salmon / coral
BOTTOM = (0xA6, 0x33, 0x1C)   # deep red-orange
EMOJI = "\U0001F385"          # 🎅
EMOJI_WIDTH = 0.47            # share of the circle's width
FONT = "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf"
OUT = sys.argv[1] if len(sys.argv) > 1 else "public/santa-contact.png"


def gradient():
    img = Image.new("RGB", (SIZE, SIZE))
    px = img.load()
    for y in range(SIZE):
        t = y / (SIZE - 1)
        c = tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM))
        for x in range(SIZE):
            px[x, y] = c
    return img


def emoji():
    # Noto Color Emoji is a bitmap font: it only renders at size 109 (136x128 glyphs).
    font = ImageFont.truetype(FONT, 109)
    glyph = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
    ImageDraw.Draw(glyph).text((100, 100), EMOJI, font=font, embedded_color=True, anchor="mm")
    glyph = glyph.crop(glyph.getbbox())
    w = round(SIZE * EMOJI_WIDTH)
    h = round(glyph.height * w / glyph.width)
    return glyph.resize((w, h), Image.LANCZOS)


def main():
    bg = gradient()
    e = emoji()
    bg.paste(e, ((SIZE - e.width) // 2, (SIZE - e.height) // 2), e)
    bg.save(OUT, "PNG", optimize=True)
    print(f"wrote {OUT} ({SIZE}x{SIZE}, emoji {e.width}x{e.height})")


if __name__ == "__main__":
    main()
