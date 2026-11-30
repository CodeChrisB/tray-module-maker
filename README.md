# Tray Module Maker

Parametric organizer tray inserts: set the size, the walls and how many cells each row has, then download an STL.

**Open it online:** https://codechrisb.github.io/tray-module-maker/

- Footprint presets on a 48.5 mm grid unit (1×2 = 48.5 × 97 mm), height 22 mm by default.
- Layout: cells per row, e.g. `3,6` = row 1 has 3 cells, row 2 has 6. Optional row sizes (`2,1` = first row twice as long). Rows along Y or X.
- Finger scoop at the front of every cell, inner walls a bit lower than the rim (both adjustable, 0 turns them off).
- Share link: every setting is stored in the URL.

## Other ways to edit it

- **FreeCAD** (`tray_modules.FCStd`): edit the values in the `Params` spreadsheet, press Ctrl+R. Up to 6 rows. Rebuild the file with `freecadcmd make_fcstd.py`.
- **Python** (`tray.py`, build123d): `python tray.py --units 2x4 --layout "1:5,2:1"`, see `python tray.py -h`.

The web page runs fully in the browser ([manifold-3d](https://github.com/elalish/manifold) for the geometry, [three.js](https://threejs.org) for the view).
