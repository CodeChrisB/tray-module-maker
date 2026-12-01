// File writers for the download menu. Input: an indexed triangle mesh in mm (pos = flat xyz, tri = flat vertex indices).
// No DOM, so check.mjs can run them in node.
import { zipSync, strToU8 } from 'fflate';

const n = v => (Math.round(v * 1e5) / 1e5).toString();

// 3MF: zipped XML, what Orca / Bambu / Prusa slicers prefer (keeps the unit, smaller than STL)
export function to3mf(pos, tri, name = 'tray') {
  const v = [], t = [];
  for (let i = 0; i < pos.length; i += 3) v.push(`<vertex x="${n(pos[i])}" y="${n(pos[i + 1])}" z="${n(pos[i + 2])}"/>`);
  for (let i = 0; i < tri.length; i += 3) t.push(`<triangle v1="${tri[i]}" v2="${tri[i + 1]}" v3="${tri[i + 2]}"/>`);
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">${name}</metadata><metadata name="Application">Tray Module Maker</metadata>
<resources><object id="1" name="${name}" type="model"><mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh></object></resources>
<build><item objectid="1"/></build>
</model>`;
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(model),
  });
}

// STEP AP214, a closed B-rep solid. Coplanar triangles are merged into one planar face (outer loop + holes),
// so flat walls and floors are single faces like in CAD; rounded parts stay facets. Faces share their edges.
// ponytail: curved areas are facets, not NURBS; true curved faces would need OpenCascade in the browser (~10 MB)
export function toStep(pos, tri, name = 'tray') {
  const out = [];
  let id = 0;
  const e = s => { out.push(`#${++id}=${s};`); return `#${id}`; };
  const app = e(`APPLICATION_CONTEXT('core data for automotive mechanical design processes')`);
  e(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${app})`);
  const pctx = e(`PRODUCT_CONTEXT('',${app},'mechanical')`);
  const prod = e(`PRODUCT('${name}','${name}','',(${pctx}))`);
  e(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(${prod}))`);
  const form = e(`PRODUCT_DEFINITION_FORMATION('','',${prod})`);
  const dctx = e(`PRODUCT_DEFINITION_CONTEXT('part definition',${app},'design')`);
  const pdef = e(`PRODUCT_DEFINITION('design','',${form},${dctx})`);
  const pds = e(`PRODUCT_DEFINITION_SHAPE('','',${pdef})`);
  const len = e(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))`);
  const ang = e(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`);
  const sol = e(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`);
  const unc = e(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),${len},'distance_accuracy_value','')`);
  const gctx = e(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${len},${ang},${sol}))REPRESENTATION_CONTEXT('',''))`);
  const origin = e(`AXIS2_PLACEMENT_3D('',${e(`CARTESIAN_POINT('',(0.,0.,0.))`)},$,$)`);
  const real = c => { const t = n(c); return t.includes('.') || t.includes('e') ? t : t + '.'; };
  const P = k => [pos[3 * k], pos[3 * k + 1], pos[3 * k + 2]];
  const unit = v => { const l = Math.hypot(...v) || 1; return v.map(c => c / l); };
  const dir = v => e(`DIRECTION('',(${v.map(real).join(',')}))`);
  // collapse mesh edges shorter than the written precision (1e-5 mm), else they get length 0; triangles whose
  // corners merge are gone (an edge collapse keeps the shell closed). Only real edges: vertices that just touch
  // (same spot, not connected) stay apart, merging them would make an edge with 4 faces.
  const root = [...Array(pos.length / 3).keys()], top = k => (root[k] === k ? k : (root[k] = top(root[k])));
  for (let i = 0; i < tri.length; i += 3) for (let j = 0; j < 3; j++) {
    const a = tri[i + j], b = tri[i + (j + 1) % 3];
    if (P(a).map(n).join() === P(b).map(n).join()) root[top(a)] = top(b);
  }
  const id2 = root.map((_, k) => top(k));
  const welded = [];
  for (let i = 0; i < tri.length; i += 3) {
    const t = [id2[tri[i]], id2[tri[i + 1]], id2[tri[i + 2]]];
    if (t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]) welded.push(...t);
  }
  const { faces: regions } = planarFaces(pos, welded);

  const vtx = new Map(), edge = new Map(); // shared topology: one VERTEX_POINT per vertex, one EDGE_CURVE per mesh edge
  const vp = k => vtx.get(k) ?? vtx.set(k, e(`VERTEX_POINT('',${e(`CARTESIAN_POINT('',(${P(k).map(real).join(',')}))`)})`)).get(k);
  const oriented = (a, b) => {
    const [lo, hi] = a < b ? [a, b] : [b, a], key = lo + '_' + hi;
    if (!edge.has(key)) {
      const d = P(hi).map((c, i) => c - P(lo)[i]);
      const line = e(`LINE('',${e(`CARTESIAN_POINT('',(${P(lo).map(real).join(',')}))`)},${e(`VECTOR('',${dir(unit(d))},${real(Math.hypot(...d))})`)})`);
      edge.set(key, e(`EDGE_CURVE('',${vp(lo)},${vp(hi)},${line},.T.)`));
    }
    return e(`ORIENTED_EDGE('',*,*,${edge.get(key)},${a === lo ? '.T.' : '.F.'})`);
  };
  const faces = regions.map(({ normal, origin: o, loops }) => {
    const ref = unit(Math.abs(normal[0]) < 0.9 ? [0, -normal[2], normal[1]] : [-normal[2], 0, normal[0]]); // any perpendicular
    const plane = e(`PLANE('',${e(`AXIS2_PLACEMENT_3D('',${e(`CARTESIAN_POINT('',(${o.map(real).join(',')}))`)},${dir(normal)},${dir(ref)})`)})`);
    const bounds = loops.map(({ verts, outer }) => {
      const loop = e(`EDGE_LOOP('',(${verts.map((v, i) => oriented(v, verts[(i + 1) % verts.length])).join(',')}))`);
      return e(`${outer ? 'FACE_OUTER_BOUND' : 'FACE_BOUND'}('',${loop},.T.)`);
    });
    return e(`ADVANCED_FACE('',(${bounds.join(',')}),${plane},.T.)`);
  });
  const brep = e(`MANIFOLD_SOLID_BREP('${name}',${e(`CLOSED_SHELL('',(${faces.join(',')}))`)})`);
  const rep = e(`ADVANCED_BREP_SHAPE_REPRESENTATION('${name}',(${origin},${brep}),${gctx})`);
  e(`SHAPE_DEFINITION_REPRESENTATION(${pds},${rep})`);
  const date = new Date().toISOString().slice(0, 19);
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('${name}'),'2;1');
FILE_NAME('${name}.step','${date}',(''),(''),'Tray Module Maker','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
${out.join('\n')}
ENDSEC;
END-ISO-10303-21;
`;
}

// Groups triangles into planar faces. Each face: unit normal, a point on it, boundary loops (vertex lists, CCW seen
// from outside; the outer one flagged). Zero-area slivers join a neighbouring face (they lie in its plane).
export function planarFaces(pos, tri) {
  const T = tri.length / 3, P = k => [pos[3 * k], pos[3 * k + 1], pos[3 * k + 2]];
  const nrm = [], area = [];
  for (let t = 0; t < T; t++) {
    const [a, b, c] = [0, 1, 2].map(j => P(tri[3 * t + j]));
    const u = a.map((x, i) => b[i] - x), w = a.map((x, i) => c[i] - x);
    const cr = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...cr);
    area.push(l / 2); nrm.push(cr.map(x => x / (l || 1)));
  }
  const flat = t => area[t] < 1e-7;
  const byEdge = new Map(); // undirected edge -> triangles
  for (let t = 0; t < T; t++) for (let j = 0; j < 3; j++) {
    const a = tri[3 * t + j], b = tri[3 * t + (j + 1) % 3], k = a < b ? a + '_' + b : b + '_' + a;
    (byEdge.get(k) ?? byEdge.set(k, []).get(k)).push(t);
  }
  const parent = [...Array(T).keys()], find = x => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const coplanar = (s, t) => { // same normal, and t's corners on s's plane
    if (nrm[s][0] * nrm[t][0] + nrm[s][1] * nrm[t][1] + nrm[s][2] * nrm[t][2] < 1 - 1e-9) return false;
    const o = P(tri[3 * s]);
    return [0, 1, 2].every(j => { const p = P(tri[3 * t + j]); return Math.abs(nrm[s].reduce((sum, c, i) => sum + c * (p[i] - o[i]), 0)) < 1e-6; });
  };
  for (const ts of byEdge.values()) if (ts.length === 2 && !flat(ts[0]) && !flat(ts[1]) && coplanar(ts[0], ts[1])) parent[find(ts[0])] = find(ts[1]);
  // slivers: each joins one neighbour that already belongs to a real face (repeat for sliver chains)
  const homed = new Set([...Array(T).keys()].filter(t => !flat(t)));
  for (let left = T - homed.size, guard = 0; left > 0 && guard < 50; guard++) {
    for (let t = 0; t < T; t++) if (!homed.has(t)) for (let j = 0; j < 3 && !homed.has(t); j++) {
      const a = tri[3 * t + j], b = tri[3 * t + (j + 1) % 3], k = a < b ? a + '_' + b : b + '_' + a;
      const nb = byEdge.get(k).find(x => x !== t && homed.has(x));
      if (nb !== undefined) { parent[find(t)] = find(nb); homed.add(t); left--; }
    }
  }
  const groups = new Map();
  for (let t = 0; t < T; t++) (groups.get(find(t)) ?? groups.set(find(t), []).get(find(t))).push(t);
  const faces = [];
  for (const ts of groups.values()) {
    const best = ts.reduce((a, b) => (area[b] > area[a] ? b : a));
    // directed edge -> its triangle; boundary edges are those whose reverse is not in this face
    const triOf = new Map(), corner = (t, j) => tri[3 * t + ((j % 3) + 3) % 3];
    for (const t of ts) for (let j = 0; j < 3; j++) triOf.set(corner(t, j) + '>' + corner(t, j + 1), t);
    const after = (t, v) => { for (let j = 0; j < 3; j++) if (corner(t, j) === v) return corner(t, j + 1); };
    // next boundary edge after u->v: turn around v through this face's triangles (right at pinch corners
    // where the outline touches itself, a plain 'any outgoing edge' would join the wrong loops)
    const succ = (u, v) => {
      let t = triOf.get(u + '>' + v);
      for (let guard = 0; guard < 1000; guard++) {
        const w = after(t, v);
        if (!triOf.has(w + '>' + v)) return w;
        t = triOf.get(w + '>' + v);
      }
      throw new Error('STEP export: open fan at a vertex');
    };
    const todo = new Set([...triOf.keys()].filter(k => { const [a, b] = k.split('>'); return !triOf.has(b + '>' + a); }));
    const loops = [];
    for (const first of todo) {
      todo.delete(first);
      let [u, v] = first.split('>').map(Number);
      const verts = [];
      do { verts.push(u); const w = succ(u, v); u = v; v = w; todo.delete(u + '>' + v); } while (u + '>' + v !== first); // until the first EDGE repeats
      // Newell area along the face normal: positive = outer boundary (CCW), negative = hole
      let s = [0, 0, 0];
      verts.forEach((k, i) => { const p = P(k), q = P(verts[(i + 1) % verts.length]);
        s = [s[0] + (p[1] - q[1]) * (p[2] + q[2]), s[1] + (p[2] - q[2]) * (p[0] + q[0]), s[2] + (p[0] - q[0]) * (p[1] + q[1])]; });
      loops.push({ verts, a: s.reduce((sum, c, i) => sum + c * nrm[best][i], 0) / 2 });
    }
    const outer = loops.reduce((a, b) => (b.a > a.a ? b : a));
    faces.push({ normal: nrm[best], origin: P(tri[3 * best]), loops: loops.map(l => ({ verts: l.verts, outer: l === outer })) });
  }
  return { faces };
}
