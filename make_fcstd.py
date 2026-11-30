"""Builds tray_modules.FCStd: a FreeCAD file driven only by the spreadsheet 'Params' (no macro needed to edit it).
Run:  D:\\Programs\\bin\\freecadcmd.exe make_fcstd.py      (then open the .FCStd in FreeCAD, edit Params, Ctrl+R)

Rows run along the length (Y); each row is split into its own number of columns across the width (X).
Up to MAX_ROWS rows; rows beyond 'Rows' are parked outside the part (their cutters touch nothing).
"""
import os
import FreeCAD as App
import Draft
import Part  # noqa: F401  (registers Part:: types)

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "tray_modules.FCStd")
MAX_ROWS = 6

doc = App.newDocument("TrayModule")
sh = doc.addObject("Spreadsheet::Sheet", "Params")

params = [  # alias, value, note
    ("Width", 97, "outer size X (mm). Build Tray grid: 48.5 per unit"),
    ("Length", 194, "outer size Y (mm)"),
    ("Height", 22, "outer height (mm)"),
    ("Wall", 2.0, "outer wall thickness"),
    ("Divider", 1.6, "inner wall (divider) thickness"),
    ("Floor", 1.6, "floor thickness"),
    ("Radius", 4, "outer corner radius (> Wall)"),
    ("CellRadius", 2, "corner radius inside the cells"),
    ("DividerDrop", 2, "dividers end this much below the rim (0 = flush)"),
    ("Scoop", 12, "finger scoop radius at each row's front (0.5 = almost none)"),
    ("Rows", 2, f"number of rows (1..{MAX_ROWS})"),
]
params += [(f"Cols{i}", c, f"columns in row {i}") for i, c in zip(range(1, MAX_ROWS + 1), [3, 6, 4, 4, 4, 4])]
params += [(f"RowSize{i}", 1, f"relative size of row {i} (2 = twice as long)") for i in range(1, MAX_ROWS + 1)]

sh.set("A1", "Parameter"); sh.set("B1", "Value"); sh.set("C1", "Note")
for n, (alias, val, note) in enumerate(params, start=2):
    sh.set(f"A{n}", alias); sh.set(f"B{n}", str(val)); sh.set(f"C{n}", note); sh.setAlias(f"B{n}", alias)

# derived values (column E/F, aliases too) so the geometry expressions stay short
n = len(params) + 3
sh.set(f"E{n - 1}", "Derived (do not edit)")
used = lambda i: f"(Params.Rows >= {i} ? 1 : 0)"
derived = [
    ("InnerW", "=Params.Width - 2 * Params.Wall"),
    ("InnerL", "=Params.Length - 2 * Params.Wall"),
    ("SumSize", "=" + " + ".join(f"{used(i)} * Params.RowSize{i}" for i in range(1, MAX_ROWS + 1))),
    ("Usable", "=Params.InnerL - (Params.Rows - 1) * Params.Divider"),
]
for i in range(1, MAX_ROWS + 1):
    derived.append((f"RowL{i}", f"={used(i)} * Params.Usable * Params.RowSize{i} / Params.SumSize"))
    prev = " + ".join([f"Params.RowL{j} + Params.Divider" for j in range(1, i)]) or "0"
    derived.append((f"RowY{i}", f"=-Params.Length / 2 + Params.Wall + {prev}"))
    derived.append((f"CellW{i}", f"=(Params.InnerW - (Params.Cols{i} - 1) * Params.Divider) / Params.Cols{i}"))
for k, (alias, expr) in enumerate(derived):
    sh.set(f"E{n + k}", alias); sh.set(f"F{n + k}", expr); sh.setAlias(f"F{n + k}", alias)
doc.recompute()


def rect(name, length, height, fillet, x, y, z):
    r = Draft.make_rectangle(10, 10)
    r.Label = name
    r.setExpression("Length", length); r.setExpression("Height", height); r.setExpression("FilletRadius", fillet)
    r.setExpression(".Placement.Base.x", x); r.setExpression(".Placement.Base.y", y); r.setExpression(".Placement.Base.z", z)
    return r


def extrude(name, base, length):
    e = doc.addObject("Part::Extrusion", name)
    e.Base = base; e.Dir = App.Vector(0, 0, 1); e.Solid = True
    e.setExpression("LengthFwd", length)
    return e


hidden = []
# outer body
outline = rect("Outline", "Params.Width", "Params.Length", "Params.Radius", "-Params.Width / 2", "-Params.Length / 2", "0")
body = extrude("Body", outline, "Params.Height")
hidden += [outline, body]

# cell cutters, one Draft array per row
cutters, scoops = [], []
for i in range(1, MAX_ROWS + 1):
    on = f"Params.Rows >= {i}"
    fil = f"min(Params.CellRadius; Params.CellW{i} / 2 - 0.01; Params.RowL{i} / 2 - 0.01)"
    cell = rect(f"Cell{i}", f"Params.CellW{i}", f"{on} ? Params.RowL{i} : 10", f"{on} ? {fil} : 0",
                "-Params.Width / 2 + Params.Wall", f"Params.RowY{i}", f"{on} ? Params.Floor : Params.Height + 50")
    cut = extrude(f"CellSolid{i}", cell, "Params.Height")
    arr = Draft.make_ortho_array(cut, v_x=App.Vector(10, 0, 0), v_y=App.Vector(0, 10, 0), v_z=App.Vector(0, 0, 10),
                                 n_x=1, n_y=1, n_z=1, use_link=False)
    arr.Label = f"Row{i}"
    arr.setExpression("NumberX", f"Params.Cols{i}")
    arr.setExpression(".IntervalX.x", f"Params.CellW{i} + Params.Divider")
    arr.Fuse = False
    cutters.append(arr); hidden += [cell, cut, arr]

    # finger scoop: quarter-round fill along the row's front bottom edge (box minus cylinder)
    s = f"({on} ? max(0.5; min(Params.Scoop; Params.RowL{i} * 0.6; Params.Height - Params.Floor - Params.DividerDrop - 1)) : 0.5)"
    box = doc.addObject("Part::Box", f"ScoopBox{i}")
    box.setExpression("Length", "Params.InnerW"); box.setExpression("Width", s); box.setExpression("Height", s)
    box.setExpression(".Placement.Base.x", "-Params.Width / 2 + Params.Wall")
    box.setExpression(".Placement.Base.y", f"{on} ? Params.RowY{i} : -2")
    box.setExpression(".Placement.Base.z", f"{on} ? Params.Floor : 0.1")  # unused rows: tiny block inside the floor
    cyl = doc.addObject("Part::Cylinder", f"ScoopRound{i}")
    cyl.setExpression("Radius", s); cyl.setExpression("Height", "Params.InnerW + 2")
    cyl.Placement.Rotation = App.Rotation(App.Vector(0, 1, 0), 90)
    cyl.setExpression(".Placement.Base.x", "-Params.Width / 2 + Params.Wall - 1")
    cyl.setExpression(".Placement.Base.y", f"({on} ? Params.RowY{i} : -2) + {s}")
    cyl.setExpression(".Placement.Base.z", f"({on} ? Params.Floor : 0.1) + {s}")
    sc = doc.addObject("Part::Cut", f"Scoop{i}"); sc.Base = box; sc.Tool = cyl
    scoops.append(sc); hidden += [box, cyl, sc]

allcut = doc.addObject("Part::MultiFuse", "AllCells"); allcut.Shapes = cutters
cells = doc.addObject("Part::Cut", "Cells"); cells.Base = body; cells.Tool = allcut
withscoop = doc.addObject("Part::MultiFuse", "WithScoops"); withscoop.Shapes = [cells] + scoops
drop_r = rect("DropOutline", "Params.InnerW", "Params.InnerL", "max(0; Params.Radius - Params.Wall)",
              "-Params.Width / 2 + Params.Wall", "-Params.Length / 2 + Params.Wall", "Params.Height - Params.DividerDrop")
drop = extrude("Drop", drop_r, "Params.DividerDrop + 1")
tray = doc.addObject("Part::Cut", "Tray"); tray.Base = withscoop; tray.Tool = drop
hidden += [allcut, cells, withscoop, drop_r, drop]
for o in hidden:
    o.Visibility = False
doc.recompute()

bad = [o.Name for o in doc.Objects if not o.isValid()]
assert not bad, f"recompute failed: {bad}"
print("volume cm3:", round(tray.Shape.Volume / 1000, 1), "bbox:", tray.Shape.BoundBox)
doc.saveAs(OUT)
print("saved", OUT)
