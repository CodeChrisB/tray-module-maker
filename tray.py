"""Parametric tray modules, footprint compatible with the Build Tray grid (unit 48.5 mm, height 22).

Own design (2026-11-30): cells are pockets cut from a rounded box; each cell has a finger scoop at its front (-y) so
small parts slide out, dividers sit a bit lower than the rim, thinner walls/floor than the reference (lighter, more room).

  python tray.py --units 2x4 --cols 5 --rows 3                    plain grid on a 2x4 footprint
  python tray.py --units 2x4 --layout "1:5,2:1"                   mixed: narrow column with 5 cells + wide column with 1
  python tray.py --units 2x2 --layout "1:1/1/2,1:3"               row weights per column (1/1/2 = last cell twice as deep)
  python tray.py --units 2x4 --layout "1:1,1:5" --by rows         rows first: top row 1 cell, bottom row 5 cells
  python tray.py --w 80 --d 160 --h 25 --cols 2 --rows 5          free size in mm instead of units
  python tray.py --demo                                           writes the example set to stl/

Layout spec: columns separated by ",", each "WEIGHT:CELLS"; CELLS is a count or "/"-separated weights.
"""
import argparse
from pathlib import Path
from build123d import Axis, Box, Cylinder, Pos, Rot, RectangleRounded, chamfer, export_stl, extrude, fillet

OUT = Path(__file__).parent / "stl"
UNIT = 48.5  # Build Tray grid unit (measured from the reference modules: 1x2 = 97 x 48.5)


def parse(spec):
    cols = []
    for part in spec.split(","):
        w, _, cells = part.strip().partition(":")
        cells = cells or "1"
        rows = [float(x) for x in cells.split("/")] if "/" in cells else [1.0] * int(cells)
        cols.append((float(w), rows))
    assert cols and all(w > 0 and rows and min(rows) > 0 for w, rows in cols), f"bad layout {spec!r}"
    return cols


def split(start, length, weights, gap):
    """Cut [start, start+length] into pieces by weight with gap between them -> [(centre, size)]."""
    usable = length - gap * (len(weights) - 1)
    assert usable > 0, "dividers do not fit: too many cells for this size"
    out, pos = [], start
    for w in weights:
        size = usable * w / sum(weights)
        out.append((pos + size / 2, size))
        pos += size + gap
    return out


def cells(w, d, wall, div, cols, by="cols"):
    """Cell rectangles (cx, cy, sx, sy) inside a w x d tray centred on the origin."""
    a, b = (w, d) if by == "cols" else (d, w)  # a = the axis the columns are spread along
    res = []
    for (ca, sa), (_, rows) in zip(split(-a / 2 + wall, a - 2 * wall, [c[0] for c in cols], div), cols):
        for cb, sb in split(-b / 2 + wall, b - 2 * wall, rows, div):
            res.append((ca, cb, sa, sb) if by == "cols" else (cb, ca, sb, sa))
    return res


def tray(w=2 * UNIT, d=4 * UNIT, h=22, wall=2.0, div=1.6, floor=1.6, r=4, r_in=None, drop=2, scoop=12,
         layout="1:1", by="cols"):
    r_in = max(r - wall, 1.5) if r_in is None else r_in
    body = extrude(RectangleRounded(w, d, min(r, w / 2 - 0.01, d / 2 - 0.01)), h)
    body = chamfer(body.edges().group_by(Axis.Z)[0], 0.8)      # bottom: no elephant's foot, drops into the base easily
    body = fillet(body.edges().group_by(Axis.Z)[-1], 1.0)      # soft top rim
    deep = h - floor + 1
    for cx, cy, sx, sy in cells(w, d, wall, div, parse(layout), by):
        rr = min(r_in, sx / 2 - 0.01, sy / 2 - 0.01)
        tool = Pos(cx, cy, floor) * extrude(RectangleRounded(sx, sy, rr), deep)
        s = min(scoop, sy * 0.6, h - floor - 2)
        if s > 1:  # finger scoop: keep a quarter-round of material along the cell's front bottom edge
            y0 = cy - sy / 2
            corner = Pos(cx, y0 + s / 2, floor + s / 2) * Box(sx + 2, s, s) \
                - Pos(cx, y0 + s, floor + s) * Rot(0, 90, 0) * Cylinder(s, sx + 4)
            tool -= corner
        body -= tool
    if drop > 0 and div > 0:  # dividers end below the rim
        body -= Pos(0, 0, h - drop) * extrude(RectangleRounded(w - 2 * wall, d - 2 * wall, r_in), drop + 1)
    return body


DEMO = {  # name: (units x, units y, layout, by)
    "1x2_open": (1, 2, "1:1", "cols"),
    "1x4_open": (1, 4, "1:1", "cols"),
    "1x4_ladder": (1, 4, "1:6", "cols"),
    "2x2_quarters": (2, 2, "1:2,1:2", "cols"),
    "2x4_strips": (2, 4, "1:1,1:1,1:1", "cols"),
    "2x4_grid": (2, 4, "1:5,1:5,1:5", "cols"),
    "2x4_mixed": (2, 4, "1:5,2:1", "cols"),
    "2x4_half_rows": (2, 4, "1:1,1:5", "rows"),
    "2x4_weighted": (2, 4, "1:1/1/2,1:3,1:1", "cols"),
}


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--units", help='footprint in grid units, e.g. "2x4" (x by y, 48.5 mm each)')
    p.add_argument("--w", type=float, default=2 * UNIT, help="width (x) mm")
    p.add_argument("--d", type=float, default=4 * UNIT, help="depth (y) mm")
    p.add_argument("--h", type=float, default=22, help="height mm")
    p.add_argument("--cols", type=int, help="plain grid: columns")
    p.add_argument("--rows", type=int, help="plain grid: rows")
    p.add_argument("--layout", help='mixed layout, e.g. "1:5,2:1"')
    p.add_argument("--by", choices=["cols", "rows"], default="cols")
    p.add_argument("--wall", type=float, default=2.0)
    p.add_argument("--div", type=float, default=1.6, help="divider thickness")
    p.add_argument("--floor", type=float, default=1.6)
    p.add_argument("--r", type=float, default=4, help="outer corner radius")
    p.add_argument("--r-in", type=float, help="cell corner radius (default r - wall)")
    p.add_argument("--drop", type=float, default=2, help="dividers this much lower than the rim (0 = flush)")
    p.add_argument("--scoop", type=float, default=12, help="finger scoop radius at each cell front (0 = none)")
    p.add_argument("-o", "--out", help="output name (stl/<name>.stl)")
    p.add_argument("--demo", action="store_true")
    a = p.parse_args()
    OUT.mkdir(exist_ok=True)
    if a.units:
        ux, uy = (float(v) for v in a.units.lower().split("x"))
        a.w, a.d = ux * UNIT, uy * UNIT
    common = dict(h=a.h, wall=a.wall, div=a.div, floor=a.floor, r=a.r, r_in=a.r_in, drop=a.drop, scoop=a.scoop)
    jobs = {k: dict(w=ux * UNIT, d=uy * UNIT, layout=l, by=b) for k, (ux, uy, l, b) in DEMO.items()} if a.demo else {
        a.out or "tray": dict(w=a.w, d=a.d, by=a.by, layout=a.layout or ",".join([f"1:{a.rows or 1}"] * (a.cols or 1)))}
    for name, job in jobs.items():
        part = tray(**common, **job)
        export_stl(part, str(OUT / f"{name}.stl"))
        bb = part.bounding_box()
        print(f"{name}: {job['layout']} ({job['by']}) {bb.size.X:.1f}x{bb.size.Y:.1f}x{bb.size.Z:.1f} mm, {part.volume / 1000:.1f} cm3")


if __name__ == "__main__":
    # self-check: cells tile the inner area exactly (sizes + dividers = inner length)
    cs = cells(80, 160, 1.6, 1.2, parse("1:5,2:1"))
    assert len(cs) == 6 and abs(cs[0][2] + cs[5][2] + 1.2 - (80 - 3.2)) < 1e-9
    main()
