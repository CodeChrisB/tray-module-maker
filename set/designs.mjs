// The ready-made set: footprint letter -> grid units, then the layouts in the tool's syntax.
// cells: per row a count ('3') or weighted cells ('1/2/1'), rows along Y; sizes: optional row weights.
// everything for the upload goes here (stl/, renders/, images/, INDEX.md; DESCRIPTION.md and photos/ are kept by hand)
export const OUT = 'file:///D:/Printables/projects/modular_tray_set/';
export const UNIT = 48.5;
export const SIZES = { A: 1, B: 2, C: 3, D: 4, E: 5 };
export const SET = {
  A: [['1'], ['2'], ['3'], ['2,2'], ['1,2'], ['1,3']],
  B: [['1'], ['2'], ['3'], ['4'], ['2,2'], ['3,3'], ['3,3,3'], ['4,4'], ['1,2'], ['1,3'], ['2,3'], ['1,1/2']],
  C: [['1'], ['3'], ['2,2'], ['3,3'], ['3,3,3'], ['4,4'], ['4,4,4'], ['6,6,6'], ['1,2,3'], ['2,3,2'], ['2,4,4'], ['1,3', '2,1'], ['1,4', '2,1'], ['1/2/1,3,3']],
  D: [['1'], ['2,2'], ['4,4'], ['3,3,3'], ['3,3,3,3'], ['4,4,4,4'], ['5,5,5,5'], ['6,6,6,6'], ['8,8,8,8'], ['1,2,4'], ['2,4,4,2'], ['1,3,3', '2,1,1'], ['1/2/1,4,4'], ['1/2,4,4,4']],
  E: [['1'], ['2,2'], ['3,3,3'], ['5,5,5'], ['4,4,4,4'], ['5,5,5,5,5'], ['6,6,6,6'], ['8,8,8,8'], ['1,2,3,4'], ['2,3,4,3,2'], ['2,4,4,2'], ['1,3,3', '2,1,1'], ['1/2/1,5,5,5'], ['2,1/2/1']],
};

// 'B07_2x2_9cells_3x3-grid' : letter + number, footprint, cell count, layout
// layout: all rows equal = '<cols>x<rows>-grid', else rows from front to back joined by '+' (uneven cells as '3w'),
// with row weights appended as '_rows2-1-1'
export function name(letter, k, cells, sizes = '') {
  const rows = cells.split(','), u = SIZES[letter];
  const n = rows.reduce((a, r) => a + (r.includes('/') ? r.split('/').length : +r), 0);
  const plain = rows.every(r => r === rows[0] && !r.includes('/'));
  const layout = n === 1 ? 'open' : plain ? `${rows[0]}x${rows.length}-grid` : rows.map(r => r.includes('/') ? r.split('/').length + 'w' : r).join('+');
  return `${letter}${String(k + 1).padStart(2, '0')}_${u}x${u}_${n}cell${n > 1 ? 's' : ''}_${layout}${sizes ? '_rows' + sizes.replaceAll(',', '-') : ''}`;
}
export const all = () => Object.entries(SET).flatMap(([L, list]) => list.map(([cells, sizes = ''], k) => {
  const w = SIZES[L] * UNIT;
  return { letter: L, file: name(L, k, cells, sizes), state: { width: w, length: w, cells, sizes, by: 'rows' } }; // by: fixed, not taken from the tool's defaults
}));
