"""Build 1280x800 Chrome Web Store screenshots from the tested fixture captures.

The source captures come from the local E2E mock pages, not from any personal
browsing session. Output files are 24-bit RGB PNGs with no alpha channel.
"""
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
OUT = ROOT / "store-assets"


def save_rgb(img, name):
    OUT.mkdir(exist_ok=True)
    target = OUT / name
    img.convert("RGB").save(target, "PNG", optimize=True)
    print(f"{target.relative_to(ROOT)} {img.size}")


def main():
    # 1. Article: bilingual medical-review fixture (top 1280x800 crop).
    article = Image.open(DOCS / "article-bilingual.png").convert("RGB")
    save_rgb(article.crop((0, 0, 1280, 800)), "screenshot-1-article.png")

    # 2. Feed: upscale the 1180px fixture capture to 1280px wide, then take a
    #    clean 1280x800 top crop so cards fill the canvas without side bars.
    preview = Image.open(DOCS / "reddit-preview.png").convert("RGB")
    scaled_h = round(preview.height * 1280 / preview.width)
    preview = preview.resize((1280, scaled_h), Image.Resampling.LANCZOS)
    save_rgb(preview.crop((0, 0, 1280, 800)), "screenshot-2-reddit-feed.png")

    # 3. Comment back-translation: keep the discussion, popover and input.
    comment = Image.open(DOCS / "comment-backtranslate.png").convert("RGB")
    save_rgb(comment.crop((0, 120, 1280, 920)), "screenshot-3-comment.png")

    # 4. Incremental feed capture, similarly framed at 1280x800.
    incremental = Image.open(DOCS / "feed-incremental.png").convert("RGB")
    scaled_h = round(incremental.height * 1280 / incremental.width)
    incremental = incremental.resize((1280, scaled_h), Image.Resampling.LANCZOS)
    save_rgb(incremental.crop((0, 0, 1280, 800)), "screenshot-4-feed-updates.png")


if __name__ == "__main__":
    main()
