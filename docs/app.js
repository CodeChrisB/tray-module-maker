import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { UNIT, MIN_WALL, DEFAULTS, build, layout, free, parseRows, parseSizes } from './model.js';
import { to3mf, toStep } from './export.js';

const $ = id => document.getElementById(id);
const mm = v => (Math.round(v * 10) / 10).toString();
const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);

// ---------- state: the one source of truth, mirrored into the form and the URL hash ----------
const FIELDS = Object.keys(DEFAULTS).filter(k => $(k));      // settings with their own input; cells, sizes, sides use the row/side editors
const RANGED = ['wall', 'divider', 'floor', 'inner', 'foot', 'scoop']; // these also have a slider '<id>Range'
const isNum = k => typeof DEFAULTS[k] === 'number';
let state = fromHash();

function fromHash() {
  const q = new URLSearchParams(location.hash.slice(1)), p = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    if (!q.has(k)) continue;
    const v = q.get(k);
    p[k] = !isNum(k) ? v : v !== '' && Number.isFinite(+v) ? +v : DEFAULTS[k];
  }
  if (q.get('stack') === '0') p.foot = 0; // links from before the foot slider
  for (const k of ['wall', 'divider', 'floor']) p[k] = Math.max(MIN_WALL, p[k]); // old links had thinner walls
  return p;
}

const footMax = () => Math.floor(Math.min(6, state.height / 3) * 2) / 2;
function syncForm() { // state -> controls; the field being typed in is left alone
  for (const k of FIELDS) if ($(k) !== document.activeElement) $(k).value = state[k];
  $('innerRange').max = state.height; // limits first, a range input clamps the value to them
  $('footRange').max = $('foot').max = footMax();
  for (const k of RANGED) $(k + 'Range').value = state[k];
  renderRows(); renderSides(); drawScoop();
  gripColors();
}

let timer = 0;
function set(changes) { Object.assign(state, changes); syncForm(); rebuild(); }
function setSoon(changes) { Object.assign(state, changes); syncForm(); clearTimeout(timer); timer = setTimeout(rebuild, 120); } // while typing / dragging

// ---------- 3D view ----------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(devicePixelRatio);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 1, 200000); camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true;
controls.minDistance = 20; controls.maxDistance = 3000; // 2 cm close-up to about 3 m away
scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2a2a, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.6); sun.position.set(-200, -320, 420); scene.add(sun); // key light, front left
const fill = new THREE.DirectionalLight(0xdde6ff, 0.7); fill.position.set(300, 200, 160); scene.add(fill); // cool fill, back right

// endless floor grid: lines drawn in a shader on a huge plane (10 mm minor, 100 mm major), fading out with distance like Blender
const grid = new THREE.Mesh(new THREE.PlaneGeometry(400000, 400000), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, extensions: { derivatives: true },
  vertexShader: `#include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec3 wp;
    void main() { wp = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `#include <logdepthbuf_pars_fragment>
    varying vec3 wp;
    float lines(float size) { vec2 c = wp.xy / size, d = fwidth(c), g = abs(fract(c - 0.5) - 0.5) / d; return 1.0 - min(min(g.x, g.y), 1.0); }
    void main() {
      float camH = max(abs(cameraPosition.z), 20.0);
      float fade = 1.0 - smoothstep(camH * 2.0, camH * 14.0, distance(cameraPosition.xy, wp.xy));
      float minor = lines(10.0) * (1.0 - smoothstep(camH * 1.5, camH * 5.0, distance(cameraPosition.xy, wp.xy)));
      float a = max(minor * 0.22, lines(100.0) * 0.45) * fade;
      if (a < 0.005) discard;
      #include <logdepthbuf_fragment>
      gl_FragColor = vec4(vec3(0.62), a);
    }`,
}));
grid.position.z = -0.05; scene.add(grid);
const line = (a, b, mat) => new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), mat);
const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);
scene.add(line(V(-1e5, 0, 0.02), V(1e5, 0, 0.02), new THREE.LineBasicMaterial({ color: 0xff3352 }))); // X axis, red
scene.add(line(V(0, -1e5, 0.02), V(0, 1e5, 0.02), new THREE.LineBasicMaterial({ color: 0x8bdc00 }))); // Y axis, green

const edgeMat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 });
const material = new THREE.MeshStandardMaterial({ color: DEFAULTS.color, roughness: 0.55, metalness: 0.05 });
let mesh = null, framedFor = '';

// Flat faces (floor, walls, rims) shade exactly flat: smoothing them toward a neighbouring curve shows as a broken
// line along long thin floor triangles. Only faces facing straight along X, Y or Z, so curves stay smooth.
function flatten(geo) {
  const p = geo.attributes.position.array, n = geo.attributes.normal.array;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.length; i += 9) {
    a.fromArray(p, i); b.fromArray(p, i + 3); c.fromArray(p, i + 6);
    const f = b.sub(a).cross(c.sub(a)).normalize();
    if (Math.max(Math.abs(f.x), Math.abs(f.y), Math.abs(f.z)) < 0.99999) continue;
    for (let k = 0; k < 3; k++) f.toArray(n, i + k * 3);
  }
  geo.attributes.normal.needsUpdate = true;
}

let exportMesh = null; // indexed mesh with shared vertices, for 3MF and STEP
function show(tray) { // manifold -> three.js mesh with hard-edge outline
  const g = tray.getMesh(), pos = new Float32Array(g.numVert * 3);
  for (let i = 0; i < g.numVert; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = g.vertProperties[i * g.numProp + k];
  exportMesh = { pos: Array.from(pos), tri: Array.from(g.triVerts) };
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(g.triVerts.slice(), 1));
  const smooth = toCreasedNormals(geo, Math.PI / 6); // round faces shade smooth, edges sharper than 30 deg stay crisp
  flatten(smooth);
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh.children.forEach(c => c.geometry.dispose()); }
  mesh = new THREE.Mesh(smooth, material);
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), edgeMat));
  mesh.position.z = 0.1; scene.add(mesh); // 0.1 mm above the floor: no z-fighting with grid and axis lines
}

function frame() { // re-aim only when the size changes, so edits keep your view
  const key = `${state.width}x${state.length}x${state.height}`;
  if (key === framedFor) return; framedFor = key;
  if (drag) return; // resizing by dragging an outer wall: keep the view still
  const r = Math.hypot(state.width, state.length, state.height);
  camera.position.set(-0.55 * r, -1.1 * r, 0.95 * r); controls.target.set(0, 0, state.height / 3); controls.update();
}

const labels = new CSS2DRenderer();
labels.domElement.className = 'labels';
canvas.after(labels.domElement);
function resize() {
  const { clientWidth: w, clientHeight: h } = canvas.parentElement;
  renderer.setSize(w, h, false); labels.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

// ---------- dimension lines with click-to-edit labels ----------
const dimGroup = new THREE.Group(); scene.add(dimGroup);
const dimLine = new THREE.LineBasicMaterial({ color: 0xd8d8d8 }), extLine = new THREE.LineBasicMaterial({ color: 0x8a8a8a });

function editable(text, cls, value, onEdit) {
  const div = el('div', { className: `dim edit ${cls}`, textContent: text, title: 'Click to change' });
  div.onclick = () => editLabel(div, value, onEdit);
  return div;
}
function place(div, at) { const o = new CSS2DObject(div); o.position.copy(at); dimGroup.add(o); return o; }
const tag = (text, at, cls, value, onEdit) => place(editable(text, cls, value, onEdit), at);
function editLabel(div, value, onEdit) {
  if (div.querySelector('input')) return;
  const inp = el('input', { type: 'number', step: '0.1', value: mm(value) });
  div.replaceChildren(inp); inp.focus(); inp.select();
  let done = false;
  const finish = ok => {
    if (done) return; done = true;
    const v = Number(inp.value);
    if (ok && v > 0 && Math.abs(v - value) > 0.001) onEdit(v); else rebuild(); // rebuild redraws the plain label
  };
  inp.onkeydown = e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  inp.onblur = () => finish(true);
}
// measure a..b, drawn moved by 'off', extension lines from the part, small ticks at both ends
function dim(a, b, off, text, cls, value, onEdit) {
  const A = a.clone().add(off), B = b.clone().add(off), n = off.clone().setLength(2);
  dimGroup.add(line(a.clone().add(off.clone().setLength(1)), A.clone().add(n), extLine));
  dimGroup.add(line(b.clone().add(off.clone().setLength(1)), B.clone().add(n), extLine));
  dimGroup.add(line(A, B, dimLine));
  const t = B.clone().sub(A).normalize().multiplyScalar(1.5).add(n.clone().multiplyScalar(0.75));
  dimGroup.add(line(A.clone().sub(t), A.clone().add(t), dimLine), line(B.clone().sub(t), B.clone().add(t), dimLine));
  tag(text, A.clone().add(B).multiplyScalar(0.5), cls, value, onEdit);
}
function drawDims(d) {
  for (const o of [...dimGroup.children]) { dimGroup.remove(o); o.geometry?.dispose(); o.element?.remove(); }
  if (!$('dims').checked) return;
  const { width: W, length: L, height: H } = state, g = 8 + Math.max(W, L) * 0.03; // g = distance from the part
  // planar sizes are drawn at rim height, the part would hide them on the ground
  dim(V(-W / 2, L / 2, H), V(W / 2, L / 2, H), V(0, g), `${mm(W)} mm`, 'main', W, v => set({ width: v }));
  dim(V(-W / 2, -L / 2, H), V(-W / 2, L / 2, H), V(-g, 0), `${mm(L)} mm`, 'main', L, v => set({ length: v }));
  dim(V(-W / 2, -L / 2, 0), V(-W / 2, -L / 2, H), V(-g * 0.7, -g * 0.7), `${mm(H)} mm`, 'main', H,
    v => set({ height: v, inner: Math.max(0, state.inner + v - H) })); // inner walls keep their gap to the rim
  d.rows.forEach(([c, size], i) => {
    const [a, b, off] = d.byRows
      ? [V(W / 2, c - size / 2, H), V(W / 2, c + size / 2, H), V(g, 0)]    // right side
      : [V(c - size / 2, -L / 2, H), V(c + size / 2, -L / 2, H), V(0, -g)]; // in front
    dim(a, b, off, `r${i + 1} ${mm(size)}`, '', size, v => resizeRow(d, i, v));
  });
  const z = Math.min(state.inner + 0.5, H); // cell size X × Y, written in the cells; the row-axis size changes the whole row
  for (const [cx, cy, sx, sy, i, j] of d.cells) {
    const cell = v => resizeCell(d, i, j, v), row = v => resizeRow(d, i, v);
    const [fx, fy] = d.byRows ? [cell, row] : [row, cell];
    const box = el('div', { className: 'cellsize' }); const [ix, iy] = [0, 1].map(() => el('span', { className: 'ico', textContent: '↔' })); // turned along X / Y by turnIcons
    box.append(ix, editable(mm(sx), 'cell', sx, fx), iy, editable(mm(sy), 'cell', sy, fy));
    place(box, V(cx, cy, z)).userData.icons = [ix, iy];
  }
}

// one piece gets size v, the others share the rest in their current proportions
function share(sizes, i, v) {
  if (sizes.length < 2) throw new Error('It fills the whole space: change the outer size instead.');
  const total = sizes.reduce((a, b) => a + b, 0), rest = total - v;
  if (v < 3 || rest < 3 * (sizes.length - 1)) throw new Error(`Must be between 3 and ${mm(total - 3 * (sizes.length - 1))} mm.`);
  return sizes.map((x, k) => k === i ? v : x * rest / (total - sizes[i]));
}
function edit(what, changes) {
  try { set(changes()); } catch (e) { rebuild(); $('err').textContent = `${what}: ${e.message}`; }
}
const resizeRow = (d, i, v) => edit(`Row ${i + 1}`, () => ({ sizes: share(d.rows.map(r => r[1]), i, v).map(mm).join(',') }));
const resizeCell = (d, i, j, v) => edit(`Cell ${j + 1} of row ${i + 1}`, () => {
  const t = rowTokens(); t[i] = share(d.widths[i], j, v).map(mm).join('/'); return { cells: t.join(',') };
});

// ---------- row editor: 'cells' = per row a count ('3') or cell sizes ('30/60/30'), 'sizes' = optional row weights ----------
const rowTokens = () => String(state.cells).split(',').map(t => t.trim()).filter(Boolean);
const rowSizes = n => { const s = parseSizes(state.sizes); return Array.from({ length: n }, (_, k) => s[k] || 0); };
function setRows(tokens, sizes) {
  set({ cells: tokens.join(','), sizes: sizes.some(Boolean) ? sizes.map(v => v || '').join(',') : '' });
}
const btn = (text, title, onclick, className = '') => el('button', { textContent: text, title, onclick, className });

function renderRows() {
  const tokens = rowTokens(), sizes = rowSizes(tokens.length);
  $('rows').replaceChildren(...tokens.map((t, i) => {
    const n = parseRows(t)[0].length;
    const count = c => setRows(tokens.with(i, String(Math.max(1, Math.min(30, c)))), sizes);
    const step = el('div', { className: 'step' });
    step.append(btn('−', 'One cell less', () => count(n - 1)), el('b', { textContent: n }), btn('+', 'One cell more', () => count(n + 1)));
    if (t.includes('/')) step.append(btn('↺', 'Make the cells equal again', () => count(n), 'reset'));
    const remove = tokens.length > 1
      ? btn('✕', 'Remove this row', () => setRows(tokens.toSpliced(i, 1), sizes.toSpliced(i, 1)), 'x')
      : el('span');
    const row = el('div', { className: 'rowed' });
    row.append(el('span', { textContent: `Row ${i + 1}` }), step, remove);
    return row;
  }));
}
$('addRow').onclick = () => {
  const tokens = rowTokens(), sizes = rowSizes(tokens.length), given = sizes.filter(Boolean);
  if (tokens.length >= 12) return;
  const cells = tokens.length ? parseRows(tokens.at(-1))[0].length : 1; // new row: same cell count as the last one,
  const size = given.length ? given.reduce((a, b) => a + b, 0) / given.length : 0; // average size of the sized ones
  setRows([...tokens, String(cells)], [...sizes, size]);
};

const SIDES = [['f', 'Front', 'front (−Y)'], ['b', 'Back', 'back (+Y)'], ['l', 'Left', 'left (−X)'], ['r', 'Right', 'right (+X)']];
function renderSides() {
  const on = String(state.sides);
  $('sideBtns').replaceChildren(...SIDES.map(([k, text, where]) => btn(text, `Scoop on the ${where} side of every cell`,
    () => set({ sides: on.includes(k) ? on.replace(k, '') : on + k }), on.includes(k) ? 'on' : '')));
}

// ---------- wall grips: drag the pad on top of a wall to move it (inner walls move, outer walls resize the tray) ----------
// Flat pads lying on the wall tops (they turn with the tray, like the dimension lines), raycast for hover and drag.
// They must read as UI, not as part of the print: flat, see-through, outlined. Walls in front still hide them.
const grips = new THREE.Group(); scene.add(grips);
const overlay = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }; // offset: no flicker on the wall top
const padMat = new THREE.MeshBasicMaterial({ ...overlay, opacity: 0.8 }), iconMat = new THREE.MeshBasicMaterial(overlay); // colours: gripColors
const edgeLine = new THREE.LineBasicMaterial(overlay);
const padHot = new THREE.MeshBasicMaterial({ ...overlay, color: 0x4772b3, opacity: 0.95 }), iconHot = new THREE.MeshBasicMaterial({ ...overlay, color: 0xffffff });
const edgeHot = new THREE.LineBasicMaterial({ ...overlay, color: 0xffffff });
const hitMat = new THREE.MeshBasicMaterial({ visible: false }); // wider invisible box, so the pad is easy to grab
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let drag = null, hot = null, pending = null, frameReq = 0;

function gripColors() { // light model -> dark pads with light lines, dark model -> the other way round
  const n = parseInt(String(state.color).slice(1), 16);
  const light = 0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255) > 140;
  padMat.color.set(light ? 0x262626 : 0xf2f2f2); iconMat.color.set(light ? 0xf2f2f2 : 0x262626); edgeLine.color.copy(iconMat.color);
}
function pill(len, w) { // rounded strip along local Y, centred on the origin
  const r = w / 2, s = new THREE.Shape();
  s.absarc(0, len / 2 - r, r, 0, Math.PI); s.absarc(0, -len / 2 + r, r, Math.PI, 2 * Math.PI);
  return s;
}

// move(delta) turns how far the pointer moved along axis (mm) into a state change.
function drawGrips(d) {
  for (const g of [...grips.children]) { grips.remove(g); g.traverse(o => o.geometry?.dispose()); }
  hot = null;
  const { width: W, length: L, wall, divider: t } = state, z = d.wallTop + 0.15; // the mesh sits 0.1 mm up
  const step = v => Math.round(v * 2) / 2; // 0.5 mm steps
  const add = (x, y, z, axis, span, move) => {
    const len = Math.min(span * 0.6, 36), w = 3.4; // same width on every wall, thick or thin
    const g = new THREE.Group(), shape = pill(len, w);
    const pad = new THREE.Mesh(new THREE.ShapeGeometry(shape, 8), padMat);
    const edge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(shape.getPoints(8)), edgeLine);
    edge.position.z = 0.02;
    const icon = [-1, 1].map(side => { // two short lines in the middle, same size on every pad
      const m = new THREE.Mesh(new THREE.ShapeGeometry(pill(Math.min(5, len - 1.4 * w), 0.4), 4), iconMat);
      m.position.set(side * w * 0.17, 0, 0.02); return m;
    });
    [pad, edge, ...icon].forEach((o, i) => { o.renderOrder = 10 + i; g.add(o); }); // pad first, then edge and icon over it
    g.userData.parts = { pad, edge, icon };
    const hit = new THREE.Mesh(new THREE.BoxGeometry(w + 4, len + 2, 4), hitMat); hit.position.z = 0.3; g.add(hit);
    g.position.set(x, y, z);
    if (axis === 'y') g.rotation.z = Math.PI / 2; // pill runs along the wall, across the way it moves
    Object.assign(g.userData, { axis, z, move });
    grips.add(g);
  };
  // inner wall: splits a list of sizes (the row sizes, or one row's cell widths) after piece k
  const split = (sizes, k, apply) => dl => {
    const pair = sizes[k] + sizes[k + 1], a = Math.min(Math.max(step(sizes[k] + dl), 3), pair - 3); // 3 mm min
    return apply(sizes.with(k, a).with(k + 1, pair - a));
  };
  const rowSizesNow = d.rows.map(r => r[1]), rowsApply = s => ({ sizes: s.map(mm).join(',') });
  d.rows.slice(0, -1).forEach(([c, size], k) => {
    const b = c + size / 2 + t / 2, move = split(rowSizesNow, k, rowsApply);
    if (d.byRows) add(0, b, z, 'y', W - 2 * wall, move); else add(b, 0, z, 'x', L - 2 * wall, move);
  });
  for (const [cx, cy, sx, sy, i, j] of d.cells) {
    if (j === d.widths[i].length - 1) continue; // no wall after the last cell
    const move = split(d.widths[i], j, s => { const tk = rowTokens(); tk[i] = s.map(mm).join('/'); return { cells: tk.join(',') }; });
    if (d.byRows) add(cx + sx / 2 + t / 2, cy, z, 'x', sy, move);
    else add(cx, cy + sy / 2 + t / 2, z, 'y', sx, move);
  }
  // outer walls: only the compartments touching the dragged wall grow, all others keep their mm size.
  // The tray stays centred, so the wall follows the pointer when the size grows by twice the move.
  // ponytail: free 0.5 mm steps, no snap to the 48.5 mm Build Tray grid (presets cover the grid sizes)
  const rim = state.height + 0.15;
  const outer = (sign, key, total, rowAxis) => dl => {
    const lists = rowAxis ? [rowSizesNow] : d.widths, edge = l => sign < 0 ? 0 : l.length - 1;
    const minEdge = Math.min(...lists.map(l => l[edge(l)]));
    const g = Math.min(Math.max(step(2 * sign * dl), 3 - minEdge, 20 - total), 600 - total);
    const grown = lists.map(l => l.with(edge(l), l[edge(l)] + g).map(mm));
    return { [key]: Number(mm(total + g)), ...(rowAxis ? { sizes: grown[0].join(',') }
      : { cells: grown.map(l => l.length > 1 ? l.join('/') : '1').join(',') }) }; // one cell: '94.5' would read as a count
  };
  for (const sign of [-1, 1]) {
    add(sign * (W - wall) / 2, 0, rim, 'x', L - 2 * wall, outer(sign, 'width', W, !d.byRows));
    add(0, sign * (L - wall) / 2, rim, 'y', W - 2 * wall, outer(sign, 'length', L, d.byRows));
  }
}
function highlight(g) {
  if (g === hot) return;
  for (const [grip, pad, edge, icon] of [[hot, padMat, edgeLine, iconMat], [g, padHot, edgeHot, iconHot]]) {
    if (!grip) continue;
    const p = grip.userData.parts;
    p.pad.material = pad; p.edge.material = edge; p.icon.forEach(m => (m.material = icon));
  }
  hot = g;
}

function aim(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(ndc, camera);
}
function gripUnderPointer() { // null when the tray is in front of the pad
  if (!grips.visible) return null;
  const hit = ray.intersectObjects(grips.children, true)[0];
  if (!hit) return null;
  const g = hit.object.parent, onPad = onPlane(g.userData.z), tray = mesh && ray.intersectObject(mesh, false)[0];
  return onPad && tray && tray.distance < ray.ray.origin.distanceTo(onPad) - 0.5 ? null : g;
}
const onPlane = z => ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), new THREE.Vector3());

// capture phase: runs before OrbitControls' own pointerdown, so grabbing a pad does not also orbit the camera
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  aim(e);
  const g = gripUnderPointer(), p = g && onPlane(g.userData.z);
  if (!p) return;
  e.stopImmediatePropagation();
  drag = { ...g.userData, from: p[g.userData.axis] };
  document.body.classList.add('dragging');
}, { capture: true });
canvas.addEventListener('pointermove', e => {
  if (drag) return;
  aim(e); const g = gripUnderPointer(); highlight(g); canvas.style.cursor = g ? 'grab' : '';
});
// drag on the window: keeps working when the pointer leaves the canvas, and every rebuild replaces the pads
addEventListener('pointermove', e => {
  if (!drag) return;
  aim(e);
  const p = onPlane(drag.z); if (!p) return;
  pending = drag.move(p[drag.axis] - drag.from);
  frameReq ||= requestAnimationFrame(() => { frameReq = 0; set(pending); }); // at most one rebuild per frame
});
addEventListener('pointerup', () => {
  if (!drag) return;
  drag = null; document.body.classList.remove('dragging'); saveUrl();
});
const saveUrl = () => history.replaceState(null, '', '#' + new URLSearchParams(state));

// ---------- scoop cross-section: outer wall, floor and the scoop curve, to scale ----------
function drawScoop() { // runs on every form change, layout() is cheap; invalid settings keep the last drawing
  let s; try { s = layout(state).dims.scoop; } catch { return; }
  const { height: H, wall, floor, color } = state, svg = $('scoopView');
  const k = Math.min(84 / H, 190 / (wall + 2 * s + 12));              // px per mm
  const x0 = 10, xw = x0 + wall * k, right = 242, ground = 90;          // xw = inner face of the wall
  const top = ground - H * k, yf = ground - floor * k, r = s * k;
  const solid = `M${x0} ${ground}V${top}H${xw}V${yf - r}` + (r ? `A${r} ${r} 0 0 0 ${xw + r} ${yf}` : '') + `H${right}V${ground}Z`;
  const cx = xw + r, cy = yf - r, d = r * Math.SQRT1_2;                 // arc centre, radius line at 45 deg
  const note = !s ? (state.sides ? 'no scoop: radius 0' : 'no scoop: no side picked')
    : `r ${mm(s)} mm` + (s < state.scoop - 0.05 ? ` · max for this tray` : '');
  svg.innerHTML = `<path d="${solid}" fill="${color}" stroke="#000" stroke-opacity=".5"/>`
    + (r ? `<path d="M${cx} ${cy}L${cx - d} ${cy + d}" stroke="#e6e6e6" stroke-dasharray="2 2"/><circle cx="${cx}" cy="${cy}" r="1.5" fill="#e6e6e6"/>` : '')
    + `<text x="${right}" y="${Math.max(top, 4) + 10}" text-anchor="end">${note}</text>`;
}

// ---------- rebuild ----------
function rebuild() {
  clearTimeout(timer);
  try {
    const { tray, dims, cells, capped } = build(state);
    const cm3 = tray.volume() / 1000;
    material.color.set(state.color);
    show(tray); frame(); drawDims(dims); drawGrips(dims);
    $('err').textContent = '';
    $('info').textContent = `${state.width} × ${state.length} × ${state.height} mm · ${cells} cells · ${cm3.toFixed(1)} cm³ (~${Math.round(cm3 * 1.24)} g PLA)`
      + (capped ? ' · inner walls kept low for stacking' : '') + (state.foot > 0 ? ' · stackable' : '');
    if (!drag) saveUrl(); // while a wall is dragged, the URL is written once on release
  } catch (e) { $('err').textContent = e.message; }
  free(); // the shown mesh is a three.js copy, the WASM geometry is no longer needed
}

// ---------- controls ----------
for (const k of FIELDS) $(k).addEventListener('input', () => {
  if (k === 'color') material.color.set($(k).value);
  setSoon({ [k]: isNum(k) ? Number($(k).value) : $(k).value });
});
for (const k of RANGED) $(k + 'Range').addEventListener('input', e => {
  let v = Number(e.target.value);
  if (k === 'foot' && v === 0.5) v = state.foot < 0.5 ? 1 : 0; // foot 0 = off, the smallest foot is 1 mm: 0.5 jumps over
  setSoon({ [k]: v });
});
// typed height: inner walls keep the same gap to the rim once the new value is committed
let heightBefore = state.height;
$('height').addEventListener('focus', () => (heightBefore = state.height));
$('height').addEventListener('change', () => {
  if (state.height > 0) { setSoon({ inner: Math.max(0, state.inner + state.height - heightBefore) }); heightBefore = state.height; }
});

for (const c of ['#ff5a1f', '#ffc83d', '#3fa66b', '#2f7fd8', '#8c5bd6', '#2d2a26', '#f4f1ea']) {
  const b = btn('', c, () => { material.color.set(c); setSoon({ color: c }); });
  b.style.background = c; b.setAttribute('aria-label', `Color ${c}`);
  $('swatches').append(b);
}
for (const [x, y] of [[1, 1], [1, 2], [1, 3], [1, 4], [2, 2], [2, 3], [2, 4], [3, 4]])
  $('units').append(btn(`${x}×${y}`, `${x * UNIT} × ${y * UNIT} mm`, () => set({ width: x * UNIT, length: y * UNIT })));

// ---------- download menu: STL / 3MF / STEP ----------
const menu = $('formats'), dlBtn = $('download');
const openMenu = open => { menu.hidden = !open; dlBtn.setAttribute('aria-expanded', open); if (open) menu.querySelector('button').focus(); };
dlBtn.onclick = e => { e.stopPropagation(); openMenu(menu.hidden); };
addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target)) openMenu(false); });
addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { openMenu(false); dlBtn.focus(); } });
menu.onclick = e => {
  const fmt = e.target.closest('button')?.dataset.fmt;
  if (!fmt || !mesh) return;
  openMenu(false);
  const name = `tray_${state.width}x${state.length}x${state.height}_${state.cells.replace(/[^0-9]+/g, '-')}`;
  let data, type;
  if (fmt === 'stl') {
    mesh.position.z = 0; mesh.updateMatrixWorld(); // the file sits on z = 0
    data = new STLExporter().parse(mesh, { binary: true }); type = 'model/stl';
    mesh.position.z = 0.1; mesh.updateMatrixWorld();
  } else {
    const { pos, tri } = exportMesh;
    [data, type] = fmt === '3mf' ? [to3mf(pos, tri, name), 'model/3mf'] : [toStep(pos, tri, name), 'model/step'];
  }
  const a = el('a', { href: URL.createObjectURL(new Blob([data], { type })), download: `${name}.${fmt}` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('link').onclick = () => navigator.clipboard.writeText(location.href).then(() => {
  $('link').textContent = 'Copied!'; setTimeout(() => ($('link').textContent = 'Copy share link'), 1200);
});
$('dims').onchange = rebuild;
$('grips').onchange = () => { grips.visible = $('grips').checked; highlight(null); canvas.style.cursor = ''; };
grips.visible = $('grips').checked; // on by default (checked in index.html)
$('reset').onclick = () => { state = { ...DEFAULTS }; syncForm(); rebuild(); };

syncForm(); rebuild();
// cell size icons point along the X / Y axis as the camera sees it at that cell
const P = new THREE.Vector3(), Q = new THREE.Vector3();
function turnIcons() {
  const { clientWidth: w, clientHeight: h } = canvas;
  for (const o of dimGroup.children) o.userData.icons?.forEach((ic, k) => {
    P.copy(o.position).project(camera);
    Q.copy(o.position).setComponent(k, o.position.getComponent(k) + 5).project(camera);
    ic.style.transform = `rotate(${Math.atan2(-(Q.y - P.y) * h, (Q.x - P.x) * w)}rad)`;
  });
}
(function loop() { controls.update(); renderer.render(scene, camera); turnIcons(); labels.render(scene, camera); requestAnimationFrame(loop); })();
