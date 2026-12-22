"""Render the extension's square brand mark into the four required PNG sizes.

Run with the bundled Python/Pillow:
    python tools/make_icons.py
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "icons"


def lerp_color(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_icon(size=1024):
    # Smooth diagonal gradient from jade to deep forest ink.
    top_left = (25, 137, 116)
    bottom_right = (7, 46, 39)
    xs = np.linspace(0, 1, size, dtype=np.float32)[None, :]
    ys = np.linspace(0, 1, size, dtype=np.float32)[:, None]
    t = np.clip(0.16 + 0.62 * xs + 0.36 * ys, 0, 1)
    arr = np.zeros((size, size, 4), dtype=np.uint8)
    for c in range(3):
        arr[:, :, c] = (top_left[c] + (bottom_right[c] - top_left[c]) * t).astype(np.uint8)
    arr[:, :, 3] = 255
    base = Image.fromarray(arr, "RGBA")

    # Warm light in the upper-right and a teal bounce in the lower-left.
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((size * 0.56, -size * 0.28, size * 1.26, size * 0.46), fill=(247, 190, 128, 92))
    gd.ellipse((-size * 0.25, size * 0.58, size * 0.5, size * 1.35), fill=(46, 189, 157, 65))
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.085))
    base = Image.alpha_composite(base, glow)

    # Rounded-square mask with generous iOS-like corners.
    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    radius = int(size * 0.272)
    md.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    icon.paste(base, (0, 0), mask)

    draw = ImageDraw.Draw(icon)

    # Subtle rim highlight, visible on both light and dark Chrome toolbars.
    draw.rounded_rectangle(
        (size * 0.02, size * 0.02, size * 0.98, size * 0.98),
        radius=int(radius * 0.92),
        outline=(255, 255, 255, 40),
        width=int(size * 0.012),
    )

    # Soft dark shadow behind the glyph for depth.
    font_path = r"C:\Windows\Fonts\msyhbd.ttc"
    glyph_font = ImageFont.truetype(font_path, int(size * 0.55))
    glyph = "译"
    bbox = draw.textbbox((0, 0), glyph, font=glyph_font)
    gw, gh = bbox[2] - bbox[0], bbox[3] - bbox[1]
    gx = (size - gw) / 2 - bbox[0] - size * 0.017
    gy = (size - gh) / 2 - bbox[1] - size * 0.002
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.text((gx + size * 0.012, gy + size * 0.024), glyph, font=glyph_font, fill=(0, 20, 17, 105))
    shadow = shadow.filter(ImageFilter.GaussianBlur(size * 0.018))
    icon = Image.alpha_composite(icon, shadow)
    draw = ImageDraw.Draw(icon)
    draw.text((gx, gy), glyph, font=glyph_font, fill=(255, 249, 236, 255))

    # Warm amber "spark" dot in the top-right corner.
    dot_x, dot_y, dot_r = size * 0.802, size * 0.182, size * 0.064
    for rr, alpha in [(dot_r * 2.0, 20), (dot_r * 1.45, 32), (dot_r, 255)]:
        dot = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        dd = ImageDraw.Draw(dot)
        dd.ellipse((dot_x - rr, dot_y - rr, dot_x + rr, dot_y + rr), fill=(244, 187, 132, alpha))
        if rr == dot_r:
            dot = dot.filter(ImageFilter.GaussianBlur(size * 0.002))
        icon = Image.alpha_composite(icon, dot)

    # Tasteful underline wave under the glyph.
    wave = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    wd = ImageDraw.Draw(wave)
    y = size * 0.815
    wd.arc((size * 0.36, y - size * 0.05, size * 0.53, y + size * 0.085), 5, 175, fill=(241, 188, 132, 215), width=int(size * 0.025))
    wd.arc((size * 0.515, y - size * 0.05, size * 0.685, y + size * 0.085), 5, 175, fill=(241, 188, 132, 215), width=int(size * 0.025))
    icon = Image.alpha_composite(icon, wave)
    return icon


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    art = make_icon(1024)
    for size in (16, 32, 48, 128, 512):
        resized = art.resize((size, size), Image.Resampling.LANCZOS)
        path = OUT / f"icon{size}.png"
        resized.save(path, optimize=True)
        print(f"wrote {path.relative_to(ROOT)} ({size}x{size})")


if __name__ == "__main__":
    main()
