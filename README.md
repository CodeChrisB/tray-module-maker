# Modular Tray System

Parametric organizer tray inserts: set the size, the walls and how many cells each row has, then download an STL.

**Open it online:** https://codechrisb.github.io/tray-module-maker/

- Footprint presets on a 48.5 mm grid unit (1×2 = 48.5 × 97 mm), height 22 mm by default.
- Layout: cells per row, e.g. `3,6` = row 1 has 3 cells, row 2 has 6. Optional row sizes (`2,1` = first row twice as long). Rows along Y or X.
- Finger scoop at the front of every cell, inner wall height slider, model colour picker.
- Stacking foot slider (0 = off, 1 to 6 mm, default 2.5): the bottom steps in by wall + 0.3 mm with a 45° slope, so a tray rests on the rim of the one below; inner walls stay low enough for the foot. The web editor only; the FreeCAD file and tray.py have no foot yet.
- Drag handles on the walls: inner walls move, outer walls resize the tray.
- Download as STL, 3MF (slicers, keeps mm) or STEP (CAD: one closed solid, flat areas as single faces, rounded parts faceted).
- Share link: every setting is stored in the URL.

## Other ways to edit it

- **FreeCAD** (`tray_modules.FCStd`): edit the values in the `Params` spreadsheet, press Ctrl+R. Up to 6 rows. Rebuild the file with `freecadcmd make_fcstd.py`.
- **Python** (`tray.py`, build123d): `python tray.py --units 2x4 --layout "1:5,2:1"`, see `python tray.py -h`.

The web page runs fully in the browser ([manifold-3d](https://github.com/elalish/manifold) for the geometry, [three.js](https://threejs.org) for the view), no build step:

- `docs/index.html`: layout and styles.
- `docs/model.js`: the geometry (settings in, solid out), no DOM.
- `docs/app.js`: 3D view, dimension labels, controls. One `state` object holds all settings and is mirrored into the form and the URL.
- `docs/export.js`: 3MF and STEP writers (no DOM).
- `check.mjs`: self-check of the geometry and the exports in node: `npm i --no-save manifold-3d@3.5.5 fflate@0.8.2 && node check.mjs`.
