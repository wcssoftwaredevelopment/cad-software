"""Convert src/image PNG toolbar icons to compact SVG (embedded raster, viewBox 48)."""
from __future__ import annotations

import base64
import io
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src" / "image"
OUT_SRC = SRC / "svg"
OUT_WWW = ROOT / "src" / "WinCadSolution.App" / "wwwroot" / "images"

MAPPING = {
    "new.png": "new.svg",
    "open.png": "open.svg",
    "save.png": "save.svg",
    "saveas.png": "saveas.svg",
    "undo.png": "undo.svg",
    "redo.png": "redo.svg",
    "select.png": "select.svg",
    "zoomout.png": "zoomout.svg",
    "pan.png": "pan.svg",
    "Zoom in.png": "zoom-in.svg",
}

# Hand-authored vector SVGs (source in src/image/svg/)
VECTOR_ONLY = ("vertical-guide.svg", "horizontal-guide.svg")

CANVAS = 48


def png_to_svg(png_path: Path, svg_path: Path) -> None:
    im = Image.open(png_path).convert("RGBA")
    im.thumbnail((CANVAS, CANVAS), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    ox = (CANVAS - im.width) // 2
    oy = (CANVAS - im.height) // 2
    canvas.paste(im, (ox, oy), im)
    buf = io.BytesIO()
    canvas.save(buf, format="PNG", optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    svg = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {CANVAS} {CANVAS}">\n'
        f'  <image width="{CANVAS}" height="{CANVAS}" href="data:image/png;base64,{b64}"/>\n'
        "</svg>\n"
    )
    svg_path.parent.mkdir(parents=True, exist_ok=True)
    svg_path.write_text(svg, encoding="utf-8")


def sync_vector_icons() -> None:
    for svg_name in VECTOR_ONLY:
        src = OUT_SRC / svg_name
        if not src.is_file():
            print(f"skip missing vector {src}")
            continue
        text = src.read_text(encoding="utf-8")
        for out_dir in (OUT_SRC, OUT_WWW):
            out = out_dir / svg_name
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(text, encoding="utf-8")
            print(f"synced {out} ({out.stat().st_size} bytes)")


def main() -> None:
    sync_vector_icons()
    for png_name, svg_name in MAPPING.items():
        png = SRC / png_name
        if not png.is_file():
            print(f"skip missing {png}")
            continue
        for out_dir in (OUT_SRC, OUT_WWW):
            out = out_dir / svg_name
            png_to_svg(png, out)
            print(f"wrote {out} ({out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
