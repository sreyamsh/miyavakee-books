#!/usr/bin/env python3
"""Draws the app icons into public/ (no external assets, Pillow only).

    python3 scripts/make_icons.py

Motif: an open book in paper on navy ink, with an ochre bookmark ribbon. The same
geometry is written out as favicon.svg, so every icon is the same picture.

Outputs (public/):
    icon-192.png            192x192   purpose "any"      (rounded square, transparent corners)
    icon-512.png            512x512   purpose "any"
    icon-maskable-512.png   512x512   purpose "maskable" (full bleed, art inside the 80% safe zone)
    apple-touch-icon.png    180x180   opaque full bleed (iOS rounds the corners itself)
    favicon.ico             16/32/48
    favicon.svg
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw

NAVY = (30, 58, 95)  # #1E3A5F
NAVY_COVER = (22, 45, 74)  # #162D4A, the book cover peeking out under the pages
PAPER = (250, 247, 242)  # #FAF7F2
PAPER_LINE = (214, 205, 189)  # text lines on the pages
SPINE = (186, 175, 156)  # the shadow where the pages meet
OCHRE = (196, 112, 28)  # bookmark ribbon, a touch brighter than #9E5616 so it reads on navy

SUPERSAMPLE = 4
ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / 'public'

Point = tuple[float, float]


def bezier(p0: Point, p1: Point, p2: Point, n: int = 28) -> list[Point]:
    out = []
    for i in range(n + 1):
        t = i / n
        a, b, c = (1 - t) ** 2, 2 * (1 - t) * t, t * t
        out.append((a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]))
    return out


def mirror(points: list[Point]) -> list[Point]:
    return [(1 - x, y) for x, y in reversed(points)]


# ---- geometry in unit space (0..1), before the per-icon scale ----

LEFT_PAGE: list[Point] = (
    bezier((0.488, 0.372), (0.33, 0.250), (0.120, 0.312))
    + bezier((0.120, 0.312), (0.120, 0.312), (0.120, 0.690), 2)[1:]
    + bezier((0.120, 0.690), (0.330, 0.628), (0.488, 0.742))[1:]
)
RIGHT_PAGE: list[Point] = mirror(LEFT_PAGE)

# cover: the same shape, a little larger and lower, so a darker rim shows under the pages
LEFT_COVER: list[Point] = [(x - 0.018 if x < 0.4 else x, y + 0.034) for x, y in LEFT_PAGE]
RIGHT_COVER: list[Point] = mirror(LEFT_COVER)

LINES_LEFT: list[tuple[Point, Point]] = [
    ((0.200, 0.402 + i * 0.068), (0.430, 0.412 + i * 0.068 + 0.022)) for i in range(4)
]
LINES_RIGHT: list[tuple[Point, Point]] = [((1 - b[0], b[1]), (1 - a[0], a[1])) for a, b in LINES_LEFT]

RIBBON: list[Point] = [(0.640, 0.262), (0.712, 0.262), (0.712, 0.560), (0.676, 0.522), (0.640, 0.560)]


def place(points: list[Point], scale: float) -> list[Point]:
    return [(0.5 + (x - 0.5) * scale, 0.5 + (y - 0.5) * scale) for x, y in points]


def draw_motif(d: ImageDraw.ImageDraw, size: int, scale: float) -> None:
    px = lambda pts: [(x * size, y * size) for x, y in place(pts, scale)]  # noqa: E731
    d.polygon(px(LEFT_COVER), fill=NAVY_COVER)
    d.polygon(px(RIGHT_COVER), fill=NAVY_COVER)
    d.polygon(px(LEFT_PAGE), fill=PAPER)
    d.polygon(px(RIGHT_PAGE), fill=PAPER)
    width = max(1, round(0.017 * size * scale))
    for a, b in LINES_LEFT + LINES_RIGHT:
        (ax, ay), (bx, by) = px([a, b])
        d.line([(ax, ay), (bx, by)], fill=PAPER_LINE, width=width)
        r = width / 2
        for cx, cy in ((ax, ay), (bx, by)):
            d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=PAPER_LINE)
    # the spine shadow, one thin line down the middle
    top = px([(0.5, 0.372)])[0]
    bottom = px([(0.5, 0.742)])[0]
    d.line([top, bottom], fill=SPINE, width=max(1, round(0.012 * size * scale)))
    d.polygon(px(RIBBON), fill=OCHRE)


def render(size: int, *, rounded: bool, scale: float) -> Image.Image:
    big = size * SUPERSAMPLE
    img = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, big - 1, big - 1], radius=round(big * 0.22), fill=NAVY)
    else:
        d.rectangle([0, 0, big, big], fill=NAVY)
    draw_motif(d, big, scale)
    out = img.resize((size, size), Image.LANCZOS)
    if not rounded:
        # opaque, so iOS and maskable renderers never show transparency
        flat = Image.new('RGB', (size, size), NAVY)
        flat.paste(out, mask=out.split()[3])
        return flat.convert('RGBA')
    return out


def svg() -> str:
    def poly(points: list[Point], fill: str) -> str:
        pts = ' '.join(f'{x * 64:.2f},{y * 64:.2f}' for x, y in points)
        return f'<polygon points="{pts}" fill="{fill}"/>'

    def hexc(c: tuple[int, int, int]) -> str:
        return '#%02x%02x%02x' % c

    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Book Fair Companion">',
        f'<rect width="64" height="64" rx="14" fill="{hexc(NAVY)}"/>',
        poly(LEFT_COVER, hexc(NAVY_COVER)),
        poly(RIGHT_COVER, hexc(NAVY_COVER)),
        poly(LEFT_PAGE, hexc(PAPER)),
        poly(RIGHT_PAGE, hexc(PAPER)),
        f'<path d="M32 {0.372 * 64:.2f}V{0.742 * 64:.2f}" stroke="{hexc(SPINE)}" stroke-width="0.8" fill="none"/>',
    ]
    for a, b in LINES_LEFT + LINES_RIGHT:
        parts.append(
            f'<path d="M{a[0] * 64:.2f} {a[1] * 64:.2f}L{b[0] * 64:.2f} {b[1] * 64:.2f}" '
            f'stroke="{hexc(PAPER_LINE)}" stroke-width="1.1" stroke-linecap="round" fill="none"/>'
        )
    parts.append(poly(RIBBON, hexc(OCHRE)))
    parts.append('</svg>')
    return '\n'.join(parts) + '\n'


def main() -> int:
    PUBLIC.mkdir(exist_ok=True)
    render(192, rounded=True, scale=1.0).save(PUBLIC / 'icon-192.png', optimize=True)
    render(512, rounded=True, scale=1.0).save(PUBLIC / 'icon-512.png', optimize=True)
    # maskable: the platform crops to a circle/squircle; keep the art inside the central 80%
    render(512, rounded=False, scale=0.76).convert('RGB').save(PUBLIC / 'icon-maskable-512.png', optimize=True)
    render(180, rounded=False, scale=0.9).convert('RGB').save(PUBLIC / 'apple-touch-icon.png', optimize=True)
    ico_src = render(256, rounded=True, scale=1.0)
    ico_src.save(PUBLIC / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
    (PUBLIC / 'favicon.svg').write_text(svg(), encoding='utf-8')
    for name in ('icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon.ico', 'favicon.svg'):
        p = PUBLIC / name
        print(f'{name:24s} {p.stat().st_size:7d} bytes')
    return 0


if __name__ == '__main__':
    sys.exit(main())
