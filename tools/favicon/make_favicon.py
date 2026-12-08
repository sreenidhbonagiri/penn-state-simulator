"""Draw the simulator's favicon: navy block letters "PSU" on a 16-px grid.

Original artwork (no fonts or logos used): every shape is a cell of the grid
below, so the 16 px icon is pixel-exact and larger sizes stay crisp.

    python3 -I tools/favicon/make_favicon.py public

writes favicon.svg, favicon.ico (16/32/48), apple-touch-icon.png (180) and
icon-512.png into the given folder. Needs Pillow.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

NAVY = (4, 30, 66)  # Nittany Navy #041E42
WHITE = (255, 255, 255)
PUGH = (150, 190, 230)  # Pugh Blue #96BEE6

GLYPHS = {
    "P": ["###.", "#..#", "#..#", "###.", "#...", "#...", "#..."],
    "S": [".###", "#...", "#...", ".##.", "...#", "...#", "###."],
    "U": ["#..#", "#..#", "#..#", "#..#", "#..#", "#..#", ".##."],
}
LETTER_X = {"P": 1, "S": 6, "U": 11}
TOP = 4  # letters fill rows 4-10
RULE = (12, 2, 13)  # row, first and last column of the Pugh Blue rule
RADIUS = 3  # corner radius of the tile, in cells


def cells():
    """(x, y) of every white cell."""
    for ch, x0 in LETTER_X.items():
        for dy, row in enumerate(GLYPHS[ch]):
            for dx, c in enumerate(row):
                if c == "#":
                    yield x0 + dx, TOP + dy


def svg() -> str:
    rects = "".join(f'<rect x="{x}" y="{y}" width="1" height="1"/>' for x, y in cells())
    row, a, b = RULE
    hexc = lambda c: "#%02x%02x%02x" % c
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">'
        f'<rect width="16" height="16" rx="{RADIUS}" fill="{hexc(NAVY)}" shape-rendering="geometricPrecision"/>'
        f'<g fill="#fff">{rects}</g>'
        f'<rect x="{a}" y="{row}" width="{b - a + 1}" height="1" fill="{hexc(PUGH)}"/>'
        "</svg>\n"
    )


def png(size: int, pad: float = 0.0) -> Image.Image:
    """The tile at `size` px; `pad` (fraction) insets it on a navy field."""
    if size == 16:
        img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([0, 0, 15, 15], radius=RADIUS, fill=NAVY)
        for x, y in cells():
            d.point((x, y), fill=WHITE)
        row, a, b = RULE
        d.line([(a, row), (b, row)], fill=PUGH)
        return img
    # Draw 4x over, then downsample (smooth tile corners, sharp letter edges).
    ss = 4
    big = size * ss
    img = Image.new("RGBA", (big, big), NAVY + (255,) if pad else (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    inset = round(big * pad)
    span = big - 2 * inset
    cell = span / 16
    d.rounded_rectangle([inset, inset, inset + span - 1, inset + span - 1], radius=round(RADIUS * cell), fill=NAVY)
    box = lambda x, y, w=1: [inset + round(x * cell), inset + round(y * cell), inset + round((x + w) * cell) - 1, inset + round((y + 1) * cell) - 1]
    for x, y in cells():
        d.rectangle(box(x, y), fill=WHITE)
    row, a, b = RULE
    d.rectangle(box(a, row, b - a + 1), fill=PUGH)
    return img.resize((size, size), Image.LANCZOS)


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    (out / "favicon.svg").write_text(svg())
    # Largest first: Pillow only writes sizes up to the base image's, and
    # takes the exact-size frames from append_images (the pixel-drawn 16 px).
    png(48).save(out / "favicon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48)], append_images=[png(16), png(32)])
    png(180, pad=0.08).convert("RGB").save(out / "apple-touch-icon.png")
    png(512).save(out / "icon-512.png")


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "public"))
