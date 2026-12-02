// Builds the ready-made set as STL into set/out/<letter folder>/ : node set/make_set.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { build, free, DEFAULTS } from '../docs/model.js';
import { all, SIZES, UNIT } from './designs.mjs';

function stl(mesh) { // binary STL from a manifold mesh
  const n = mesh.triVerts.length / 3, b = Buffer.alloc(84 + 50 * n), v = i => [0, 1, 2].map(k => mesh.vertProperties[i * mesh.numProp + k]);
  b.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++) {
    const [a, c, d] = [0, 1, 2].map(k => v(mesh.triVerts[3 * t + k])), o = 84 + 50 * t;
    const u = a.map((x, i) => c[i] - x), w = a.map((x, i) => d[i] - x);
    const nr = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...nr) || 1;
    [...nr.map(x => x / l), ...a, ...c, ...d].forEach((x, i) => b.writeFloatLE(x, o + 4 * i));
  }
  return b;
}

const list = all(), seen = new Set();
for (const m of list) {
  if (seen.has(m.file)) throw new Error('duplicate name ' + m.file); seen.add(m.file);
  const dir = new URL(`out/${m.letter}_${SIZES[m.letter]}x${SIZES[m.letter]}_${SIZES[m.letter] * UNIT}mm/`, import.meta.url);
  mkdirSync(dir, { recursive: true });
  const { tray, cells } = build({ ...DEFAULTS, ...m.state });
  if (tray.decompose().length !== 1) throw new Error(m.file + ': not one piece');
  writeFileSync(new URL(m.file + '.stl', dir), stl(tray.getMesh()));
  console.log(m.file, cells, (tray.volume() / 1000).toFixed(1) + ' cm3');
  free();
}
console.log(list.length, 'models');

// INDEX.md: every model with its size, cells, weight and a link that opens it in the web editor
const EDITOR = 'https://christopher-buchberger.at/tools/tray-module-maker/';
const rows = list.map(m => {
  const { tray, cells } = build({ ...DEFAULTS, ...m.state }), g = Math.round(tray.volume() / 1000 * 1.24); free();
  const w = m.state.width, id = m.file.slice(0, 3);
  return `| ${id} | ${w} × ${w} | ${cells} | ${m.file.split('_').slice(3).join(' ')} | ~${g} g | [edit](${EDITOR}#${new URLSearchParams(m.state)}) | \`${m.file}.stl\` |`;
});
writeFileSync(new URL('out/INDEX.md', import.meta.url), `# Modular Tray Set: all ${list.length} models\n\n` +
  '| ID | Size (mm) | Cells | Layout | PLA | Editor | File |\n|---|---|---|---|---|---|---|\n' + rows.join('\n') + '\n');
