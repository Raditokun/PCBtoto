export const board = { id: '', type: 'legacy', x: 125, y: 112, width: 650, height: 294, pitch: 19, columns: 30, rotation: 0 };
const legacyRows = { A: 181, B: 198, C: 215, D: 232, E: 249, F: 269, G: 286, H: 303, I: 320, J: 337, 'T+': 136, 'T-': 154, 'B+': 365, 'B-': 383 };
const terminalStrip = (row, column) => `${row < 'F' ? 'upper' : 'lower'}${column}`;
export const holes = Object.entries(legacyRows).flatMap(([row, y]) => Array.from({ length: 30 }, (_, i) => ({ id: `@${row}${i + 1}`, x: 171 + i * board.pitch, y, strip: row.length === 2 ? row : terminalStrip(row, i + 1), board: '', row, column: i + 1 })));

export const boardTypes = {
  bb170: { name: 'Breadboard · 170 tie points', columns: 17, rows: 10, rails: 'none' },
  bb400: { name: 'Breadboard · 400 tie points', columns: 30, rows: 10, rails: 'continuous' },
  bb830: { name: 'Breadboard · 830 tie points', columns: 63, rows: 10, rails: 'split' },
  perfboard: { name: 'Perfboard · isolated pads', columns: 24, rows: 14, rails: 'none' },
  stripboard: { name: 'Stripboard · copper rows', columns: 24, rows: 14, rails: 'none' }
};

export function rotatePoint(x, y, angle) {
  switch ((angle % 360 + 360) % 360) {
    case 90: return { x: -y, y: x };
    case 180: return { x: -x, y: -y };
    case 270: return { x: y, y: -x };
    default: return { x, y };
  }
}

export function boardPoint(board, x, y) {
  const local = rotatePoint(x, y, board.rotation);
  return { x: board.x + local.x, y: board.y + local.y };
}

export function boardLocal(board, x, y) {
  return rotatePoint(x - board.x, y - board.y, -board.rotation);
}

function geometry(record) {
  const model = boardTypes[record.type];
  const grid = !record.type.startsWith('bb');
  const offset = model.rails === 'none' ? 35 : 92;
  const padX = column => 38 + (column - 1) * 19;
  const rows = Array.from({ length: model.rows }, (_, row) => [String.fromCharCode(65 + row), offset + row * 19 + (!grid && row >= 5 ? 38 : 0)]);
  const width = padX(model.columns) + 38;
  const height = rows.at(-1)[1] + (model.rails === 'none' ? 35 : 92);
  const local = [];
  for (const [row, y] of rows) for (let column = 1; column <= model.columns; column++) {
    const strip = record.type === 'stripboard' ? row : grid ? `${row}${column}` : terminalStrip(row, column);
    local.push({ row, column, x: padX(column), y, strip });
  }
  if (model.rails !== 'none') {
    const columns = model.columns === 30 ? 25 : 50;
    for (const [row, y] of [['T+',23],['T-',43],['B+',height-43],['B-',height-23]]) for (let column = 1; column <= columns; column++) {
      const group = Math.floor((column - 1) / 5);
      const physicalColumn = column + group + (model.columns === 63 && group >= 5 ? 2 : 0);
      const strip = record.rails === 'split' ? `${row}${column <= columns / 2 ? 'L' : 'R'}` : row;
      local.push({ row, column, x:padX(physicalColumn), y, strip, rail:true });
    }
  }
  const board = { ...record, width, height, grid, name: model.name, columns: model.columns, local };
  const cuts = new Set(record.cuts ?? []);
  const rowCuts = new Map();
  if (record.type === 'stripboard') for (const cut of cuts) {
    const row = cut[0];
    if (!rowCuts.has(row)) rowCuts.set(row, []);
    rowCuts.get(row).push(Number(cut.slice(1)));
  }
  board.holes = local.map(hole => {
    const segment = rowCuts.get(hole.row)?.filter(column => column <= hole.column).length ?? 0;
    return { ...hole, ...boardPoint(board, hole.x, hole.y), id: `@${record.id}.${hole.row}${hole.column}`, board: record.id, strip: `${record.id}.${hole.strip}:${segment}` };
  });
  return board;
}

const legacy = { ...board, name: 'Original breadboard', holes };
const cached = new WeakMap();

export function boardIndex(project) {
  const key = JSON.stringify([project.board, project.boards]);
  const entry = cached.get(project);
  if (entry?.key === key) return entry;
  const layouts = [...(project.board ? [legacy] : []), ...(project.boards ?? []).map(geometry)];
  const all = layouts.flatMap(layout => layout.holes);
  const points = new Map(all.map(hole => [hole.id, hole]));
  const buckets = new Map();
  for (const hole of all) {
    const key = `${Math.floor(hole.x / 19)},${Math.floor(hole.y / 19)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(hole);
  }
  const result = { key, layouts, all, points, buckets };
  cached.set(project, result);
  return result;
}

export function closestHole(index, point, tolerance = 4.6, boardId) {
  let best = tolerance;
  let result;
  for (let x = Math.floor((point.x - tolerance) / 19); x <= Math.floor((point.x + tolerance) / 19); x++) {
    for (let y = Math.floor((point.y - tolerance) / 19); y <= Math.floor((point.y + tolerance) / 19); y++) {
      for (const hole of index.buckets.get(`${x},${y}`) ?? []) {
        if (boardId !== undefined && hole.board !== boardId) continue;
        const distance = Math.hypot(hole.x - point.x, hole.y - point.y);
        if (distance <= best && (!result || distance < best)) { best = distance; result = hole; }
      }
    }
  }
  return result;
}

export function defaultRails(type) { return boardTypes[type]?.rails; }

export function addPrototypingBoard(project, type, x, y) {
  if (!Object.hasOwn(boardTypes, type)) throw new Error(`Unknown prototyping board ${type}`);
  const known = new Set(project.boards.map(board => board.id));
  let sequence = 1;
  while (known.has(`B${sequence}`)) sequence++;
  const entry = { id:`B${sequence}`, type, x, y, rotation:0, rails:defaultRails(type), cuts:[] };
  project.boards.push(entry);
  return entry;
}
