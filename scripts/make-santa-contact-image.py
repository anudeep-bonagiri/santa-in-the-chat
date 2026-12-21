#!/usr/bin/env python3
"""Draws public/santa-contact.png, Santa's iMessage contact photo.

512x512, opaque, full bleed (iMessage crops it to a circle): a vertical gradient from coral at the
top to deep red-orange at the bottom, with the Apple-style Santa face emoji (the one iPhones show)
centered at about 40% of the width, matching the reference screenshot.

Run from the repo root:  python3 scripts/make-santa-contact-image.py [output.png]
Needs Pillow. The emoji comes from scripts/santa-emoji-apple.png (64x64, from emoji-datasource-apple).
"""
import os
import sys
from PIL import Image, ImageFilter

SIZE = 512
TOP = (0xF0, 0x88, 0x6D)      # salmon / coral
BOTTOM = (0xA6, 0x33, 0x1C)   # deep red-orange
EMOJI_WIDTH = 0.40            # share of the circle's width
EMOJI_PNG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "santa-emoji-apple.png")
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
    glyph = Image.open(EMOJI_PNG).convert("RGBA")
    glyph = glyph.crop(glyph.getbbox())
    w = round(SIZE * EMOJI_WIDTH)
    h = round(glyph.height * w / glyph.width)
    glyph = glyph.resize((w, h), Image.LANCZOS)
    # Light unsharp mask to offset the softness of upscaling a 64px source.
    rgb = glyph.convert("RGB").filter(ImageFilter.UnsharpMask(radius=2, percent=60, threshold=2))
    out = rgb.convert("RGBA")
    out.putalpha(glyph.getchannel("A"))
    return out


def main():
    bg = gradient()
    e = emoji()
    bg.paste(e, ((SIZE - e.width) // 2, (SIZE - e.height) // 2), e)
    bg.save(OUT, "PNG", optimize=True)
    print(f"wrote {OUT} ({SIZE}x{SIZE}, emoji {e.width}x{e.height})")


if __name__ == "__main__":
    main()
