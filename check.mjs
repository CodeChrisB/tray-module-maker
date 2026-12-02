// Self-check of the web editor (geometry + exports): npm i --no-save manifold-3d@3.5.5 fflate@0.8.2 && node check.mjs
import assert from 'node:assert/strict';
import { build, free, DEFAULTS, CLEARANCE, Manifold } from './docs/model.js';
import { toStep, to3mf } from './docs/export.js';

const { tray, dims, cells } = build(DEFAULTS);
assert.equal(cells, 11);
assert.equal(tray.decompose().length, 1);

// stacking: a second tray rests on the rim (can't sink lower); lifted off the slope its foot has 0.3 mm play per side
const seat = DEFAULTS.height - DEFAULTS.foot - CLEARANCE;
const overlap = (dx, dz) => tray.intersect(tray.translate([dx, 0, seat + dz])).volume();
assert.ok(overlap(0, 0.05) < 0.01 && overlap(0, -0.1) > 1, 'stacked tray rests on the rim');
assert.ok(overlap(0.25, 0.3) < 0.01 && overlap(0.4, 0.3) > 1, 'foot side play');

// empty row-size entries keep their position: ',2' = row 2 twice as long as row 1
const [r1, r2] = build({ ...DEFAULTS, sizes: ',2' }).dims.rows.map(r => r[1]);
assert.ok(Math.abs(r2 - 2 * r1) < 1e-6, 'row sizes');

assert.throws(() => build({ ...DEFAULTS, cells: 'x' }), /Cells per row/);
assert.throws(() => build({ ...DEFAULTS, wall: 1 }), /at least/);
assert.equal(dims.rows.length, 3);
// downloads: STEP = one closed B-rep (every edge used once in each direction, no zero-length edge), 3MF = a zip
for (const p of [DEFAULTS, { ...DEFAULTS, cells: '1,4,30/60/30', foot: 0, sides: 'fblr' }, { ...DEFAULTS, by: 'cols', scoop: 0 }]) {
  const m = build(p).tray.getMesh(), pos = [];
  for (let i = 0; i < m.numVert; i++) for (let k = 0; k < 3; k++) pos.push(m.vertProperties[i * m.numProp + k]);
  const step = toStep(pos, Array.from(m.triVerts));
  assert.ok(!/VECTOR\('',#\d+,0\.?\)/.test(step), 'no zero-length STEP edge');
  const uses = new Map(); // EDGE_CURVE id -> orientations it is used with
  for (const [, edge, dir] of step.matchAll(/ORIENTED_EDGE\('',\*,\*,(#\d+),\.(T|F)\.\)/g)) uses.set(edge, (uses.get(edge) || '') + dir);
  assert.ok([...uses.values()].every(d => d === 'TF' || d === 'FT'), 'STEP shell closed');
  const zip = to3mf(pos, Array.from(m.triVerts));
  assert.equal(zip[0], 0x50); assert.equal(zip[1], 0x4b); // 'PK'
}
// small cells (1x1, 2 rows): the scoop must not cut through the wall between the rows (it did with 0.6 × cell depth)
{ const p = { ...DEFAULTS, width: 48.5, length: 48.5, cells: '1,2', by: 'rows' }, { tray: t, dims: d } = build(p);
  const yWall = d.rows[0][0] + d.rows[0][1] / 2 + p.divider / 2; // middle of the wall between row 1 and 2
  const probe = Manifold.cube([10, 0.5, 2]).translate([-5, yWall - 0.25, 12]); // halfway up that wall
  assert.ok(t.intersect(probe).volume() > 9.9, 'scoop keeps the row wall'); }
free();
console.log('ok');
