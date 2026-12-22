"""Build the installable zip for 译域 (excludes tests' temporary browser data)."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "release"
VERSION = "1.3.5"

INCLUDE_FILES = [
    "manifest.json", "background.js", "content.js", "popup.html", "popup.css",
    "popup.js", "package.json", "README.md", "PRIVACY.md", "LICENSE",
]
INCLUDE_DIRS = ["lib", "icons", "docs", "fixtures", "tests", "tools"]
EXCLUDE_NAMES = {"__pycache__", ".DS_Store", "Thumbs.db"}
EXCLUDE_SUFFIXES = {".pyc", ".log"}


def main():
    DIST.mkdir(exist_ok=True)
    target = DIST / f"yiyu-translate-{VERSION}.zip"
    files = []
    for name in INCLUDE_FILES:
        p = ROOT / name
        if p.exists():
            files.append(p)
    for dirname in INCLUDE_DIRS:
        base = ROOT / dirname
        if not base.exists():
            continue
        for p in base.rglob("*"):
            if not p.is_file():
                continue
            if p.name in EXCLUDE_NAMES or p.suffix.lower() in EXCLUDE_SUFFIXES:
                continue
            files.append(p)
    files = sorted(set(files), key=lambda p: p.relative_to(ROOT).as_posix())
    with ZipFile(target, "w", ZIP_DEFLATED, compresslevel=9) as z:
        for p in files:
            z.write(p, p.relative_to(ROOT).as_posix())
    print(f"wrote {target.relative_to(ROOT)} ({target.stat().st_size:,} bytes, {len(files)} files)")
    print("contents:")
    print("\n".join("  " + p.relative_to(ROOT).as_posix() for p in files))

    # Chrome Web Store only needs the runtime files; keeping docs/tests/fixtures
    # out of the upload keeps the review package small and clean.
    store_target = DIST / f"yiyu-translate-{VERSION}-store.zip"
    store_files = [
        ROOT / name for name in [
            "manifest.json", "background.js", "content.js", "popup.html", "popup.css",
            "popup.js", "LICENSE", "PRIVACY.md",
        ] if (ROOT / name).exists()
    ]
    for dirname in ["lib", "icons"]:
        base = ROOT / dirname
        if not base.exists():
            continue
        for p in base.rglob("*"):
            if p.is_file() and p.name not in EXCLUDE_NAMES and p.suffix.lower() not in EXCLUDE_SUFFIXES:
                store_files.append(p)
    store_files = sorted(set(store_files), key=lambda p: p.relative_to(ROOT).as_posix())
    with ZipFile(store_target, "w", ZIP_DEFLATED, compresslevel=9) as z:
        for p in store_files:
            z.write(p, p.relative_to(ROOT).as_posix())
    print(f"wrote {store_target.relative_to(ROOT)} ({store_target.stat().st_size:,} bytes, {len(store_files)} files)")


if __name__ == "__main__":
    main()
