// Tray geometry: settings object in, manifold out. No DOM, so check.mjs runs it in node too.
import Module from 'manifold-3d';

export const UNIT = 48.5;       // grid unit of the Build Tray base
export const MIN_WALL = 1.75;   // thinnest wall / divider / floor that prints solid
export const MAX_WALL = 15;
export const CLEARANCE = 0.3;   // stacking foot play per side
// walls: whole 0.45 mm lines of a 0.4 nozzle (outer 5, inner 4 lines), floor = 9 layers of 0.2 mm
export const DEFAULTS = { width: 159.5, length: 194, height: 22, cells: '3,26.5/32.5/88/37.1,4', sizes: '', by: 'cols', wall: 2.25, divider: 1.8, floor: 1.8,
  inner: 19, foot: 2.5, radius: 4, cellRadius: 2, scoop: 12, sides: 'f', color: '#ff5a1f' };

const wasm = await Module(); wasm.setup();
export const { Manifold, CrossSection } = wasm; // exported for check.mjs

// WASM geometry is not garbage collected: every object a method returns is remembered, free() deletes them
const made = [];
const keep = r => { if (r instanceof Manifold || r instanceof CrossSection) made.push(r); else if (Array.isArray(r)) r.forEach(keep); return r; };
for (const C of [Manifold, CrossSection]) {
  for (const k of Object.getOwnPropertyNames(C.prototype)) {
    const f = C.prototype[k];
    if (typeof f === 'function' && k !== 'constructor' && k !== 'delete') C.prototype[k] = function (...a) { return keep(f.apply(this, a)); };
  }
  for (const k of Object.getOwnPropertyNames(C)) {
    const f = C[k];
    if (typeof f === 'function' && !['prototype', 'length', 'name'].includes(k)) C[k] = (...a) => keep(f.apply(C, a));
  }
}
export function free() { for (const o of made.splice(0)) try { o.delete(); } catch {} }

// '3,30/60/30' -> [[1,1,1], [30,60,30]]: per row a count of equal cells or '/'-separated cell sizes
export function parseRows(cells) {
  return String(cells).split(',').map(t => t.trim()).filter(Boolean).map(t => {
    if (t.includes('/')) return t.split('/').map(Number);
    const n = Math.round(Number(t)); return n >= 1 ? Array(n).fill(1) : [];
  });
}

// '2,,1' -> [2, 0, 1]: optional row weights, an empty or 0 entry = default size 1
export const parseSizes = sizes => String(sizes).split(/[,;]/).map(Number);

function rrect(x, y, r) { // rounded rectangle centred on the origin
  r = Math.max(0, Math.min(r, x / 2 - 0.01, y / 2 - 0.01));
  const core = CrossSection.square([x - 2 * r, y - 2 * r], true);
  return r > 0 ? core.offset(r, 'Round', 2, 48) : core;
}

function split(start, length, weights, gap) { // pieces by weight with gaps between -> [centre, size]
  const usable = length - gap * (weights.length - 1);
  if (usable / weights.length < 3) throw new Error('Too many cells: they would be under 3 mm wide.');
  const sum = weights.reduce((a, b) => a + b, 0); let pos = start;
  return weights.map(w => { const size = usable * w / sum, c = pos + size / 2; pos += size + gap; return [c, size]; });
}

// Cutter for one cell (centre cx, cy, size sx × sy) from the floor up. Each side in 'sides' (f b l r) gets a
// finger scoop: the cell is the hull of its flat floor, round edges along the scooped sides and the walls above.
// scoop radius a cell of sx × sy really gets, 0 = none
function scoopRadius(sx, sy, { sides, scoop }) {
  const f = sides.includes('f'), b = sides.includes('b'), l = sides.includes('l'), r = sides.includes('r');
  // the round cutter reaches 2 × radius from its side: above half the cell it cuts through the opposite wall
  const room = (one, other, size) => size * (one && other ? 0.45 : 0.5); // scoops may take this much of the cell
  const s = Math.min(scoop, f || b ? room(f, b, sy) : Infinity, l || r ? room(l, r, sx) : Infinity);
  return sides && s > 0.5 ? s : 0;
}

function cellCutter(cx, cy, sx, sy, s, { H, floor, cellR, sides }) {
  if (!s) return rrect(sx, sy, cellR).extrude(H).translate([cx, cy, floor]);
  const f = sides.includes('f'), b = sides.includes('b'), l = sides.includes('l'), r = sides.includes('r');

  const x0 = -sx / 2 + (l ? s : 0), x1 = sx / 2 - (r ? s : 0), y0 = -sy / 2 + (f ? s : 0), y1 = sy / 2 - (b ? s : 0);
  const z = floor + s, m = Math.min(2, s / 2), inset = on => on ? m : 0;
  // where two scooped sides meet, the vertical cell corner gets the scoop radius too: a clean bowl corner, no cone
  const corner = (f || b) && (l || r) ? Math.max(cellR, s) : cellR;
  const parts = [
    rrect(sx, sy, corner).extrude(H).translate([0, 0, z]), // straight walls above the scoops
    // flat floor between them; it stops short of the scooped edges, else it pokes a hair out of the faceted round edge
    // and leaves a 0.01 mm step that shows as a line
    rrect(x1 - x0 - inset(l) - inset(r), y1 - y0 - inset(f) - inset(b), Math.min(cellR, (x1 - x0) / 2 - m, (y1 - y0) / 2 - m))
      .extrude(0.01).translate([(x0 + inset(l) + x1 - inset(r)) / 2, (y0 + inset(f) + y1 - inset(b)) / 2, floor]),
  ];
  const alongX = (len, at) => Manifold.cylinder(len, s, s, 48).rotate([0, 90, 0]).translate(at);
  const alongY = (len, at) => Manifold.cylinder(len, s, s, 48).rotate([-90, 0, 0]).translate(at);
  const xa = l ? x0 : -sx / 2, xb = r ? x1 : sx / 2, ya = f ? y0 : -sy / 2, yb = b ? y1 : sy / 2;
  if (f) parts.push(alongX(xb - xa, [xa, y0, z]));
  if (b) parts.push(alongX(xb - xa, [xa, y1, z]));
  if (l) parts.push(alongY(yb - ya, [x0, ya, z]));
  if (r) parts.push(alongY(yb - ya, [x1, ya, z]));
  for (const [x, y, on] of [[x0, y0, f && l], [x1, y0, f && r], [x0, y1, b && l], [x1, y1, b && r]])
    if (on) parts.push(Manifold.sphere(s, 48).translate([x, y, z]));
  return Manifold.hull(parts).translate([cx, cy, 0]);
}

// The numbers of a tray without any geometry: validates the settings and lays out rows, cells and scoops.
// Cheap (no WASM), so the UI can call it on every slider tick. Throws an Error with a user-facing message.
export function layout(p) {
  const rows = parseRows(p.cells);
  if (!rows.length || rows.some(r => !r.length || r.some(w => !(w > 0)))) throw new Error('Cells per row: like 3,6 (counts) or 30/60/30,6 (cell sizes)');
  const sizes = parseSizes(p.sizes), rowSizes = rows.map((_, i) => sizes[i] > 0 ? sizes[i] : 1);
  const { width: W, length: L, height: H, wall, divider, floor } = p;
  if (Math.min(wall, divider, floor) < MIN_WALL - 1e-9) throw new Error(`Walls, inner walls and floor need at least ${MIN_WALL} mm.`);
  if (Math.max(wall, divider, floor) > MAX_WALL) throw new Error(`Walls, inner walls and floor: at most ${MAX_WALL} mm.`);
  if (2 * wall >= Math.min(W, L) || floor >= H) throw new Error('Walls or floor are thicker than the tray.');

  // stacking foot: the bottom steps in by wall + clearance, then a 45 deg slope up to full size
  const stack = p.foot > 0, foot = stack ? Math.max(1, p.foot) : 0;
  const footMax = Math.min(6, H / 3);
  if (stack && foot > footMax) throw new Error(`Foot too high: at most ${footMax.toFixed(1)} mm for this height (it only has to catch the tray below).`);
  if (stack && foot + wall + CLEARANCE + 2 > H) throw new Error('Too low for a stacking foot: raise the height or set the foot to 0.');
  // inner walls end at p.inner; with a foot they stay low enough for the foot of the tray above
  const drop = Math.max(0, H - Math.max(floor, Math.min(p.inner, H)), stack ? foot + 0.5 : 0);

  // rows along Y ("rows") or X ("cols"): A = axis the rows stack on, B = axis each row is split on
  const byRows = p.by === 'rows';
  const [A, B] = byRows ? [L, W] : [W, L];
  const cell = { H, floor, sides: String(p.sides || ''), scoop: Math.min(p.scoop, H - floor - drop - 1),
    cellR: Math.min(p.cellRadius, Math.max(p.radius - wall, 0) || p.cellRadius) };
  // rows: [centre, size]; cells: [cx, cy, sx, sy, row, index, scoop]; widths: per row the cell sizes along it
  const dims = { byRows, rows: [], cells: [], widths: [], scoop: Infinity, wallTop: H - drop }; // scoop: smallest one cut
  split(-A / 2 + wall, A - 2 * wall, rowSizes, divider).forEach(([ca, sa], i) => {
    dims.rows.push([ca, sa]); dims.widths.push([]);
    for (const [cb, sb] of split(-B / 2 + wall, B - 2 * wall, rows[i], divider)) {
      const [cx, cy, sx, sy] = byRows ? [cb, ca, sb, sa] : [ca, cb, sa, sb], s = scoopRadius(sx, sy, cell);
      dims.cells.push([cx, cy, sx, sy, i, dims.widths[i].length, s]); dims.widths[i].push(sb);
      dims.scoop = Math.min(dims.scoop, s);
    }
  });
  return { dims, cell, stack, foot, drop, capped: stack && H - p.inner < foot + 0.5 };
}

// The tray solid plus its layout (for labels and handles).
export function build(p) {
  const { dims, cell, stack, foot, drop, capped } = layout(p);
  const { width: W, length: L, height: H, wall } = p, step = wall + CLEARANCE;
  const profile = (inset, extra = 0) => { // outer shape shrunk by 'inset', following the foot
    const top = rrect(W - 2 * inset, L - 2 * inset, Math.max(p.radius - inset, 0.5));
    if (!stack) return top.extrude(H + extra);
    const low = rrect(W - 2 * (inset + step), L - 2 * (inset + step), Math.max(p.radius - inset - step, 0.5));
    // hull of two thin slabs, so the slope starts at the top of the foot (hulling the whole foot widens it at z 0)
    return low.extrude(foot)
      .add(Manifold.hull([low.extrude(0.01).translate([0, 0, foot - 0.01]), top.extrude(0.01).translate([0, 0, foot + step])]))
      .add(top.extrude(H + extra - foot - step).translate([0, 0, foot + step]));
  };

  const cutters = dims.cells.map(([cx, cy, sx, sy, , , s]) => cellCutter(cx, cy, sx, sy, s, cell));
  const outer = profile(0);
  let tray = outer.subtract(Manifold.union(cutters));
  if (stack) tray = tray.add(outer.subtract(profile(wall, 1))); // walls follow the foot step, cells keep a closed bottom edge
  if (drop > 0) tray = tray.subtract(profile(wall, 1).intersect(Manifold.cube([W + 2, L + 2, drop + 1]).translate([-W / 2 - 1, -L / 2 - 1, H - drop])));
  // zero-size specks from rounding inside the geometry engine are dropped; a real split is always far bigger
  const pieces = tray.decompose().filter(q => q.volume() > 1).sort((a, b) => b.volume() - a.volume());
  if (pieces.length > 1) throw new Error('These values split the tray into separate pieces: lower the foot or the inner wall drop.');
  if (pieces.length === 1) tray = pieces[0];
  return { tray, dims, cells: cutters.length, capped };
}
