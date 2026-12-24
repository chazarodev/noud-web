/**
 * "Constelación": en pantallas ultra anchas el mosaico se dispersa.
 *
 * Aquí se calcula, al compilar, dónde cae cada tile. Las posiciones son
 * proporciones (0 a 1) del espacio libre, y el CSS las convierte en píxeles:
 * así los nodos se siguen abriendo de forma continua con el ancho de la ventana.
 * El azar usa una semilla fija: el mismo contenido da siempre el mismo dibujo.
 */

// Deben coincidir con Mosaic.module.css
export const GRID = { width: 1280, columns: 12, row: 104, gap: 12 } as const;

/** Rangos de tamaño del campo (px) para los que se garantiza que nada se encima. */
const TIERS = {
  /** ventana de 2200 a 2999px */
  a: { minW: 2104, maxW: 2904, minH: 1000, fill: 0.62, gap: 28 },
  /** ventana de 3000px en adelante */
  b: { minW: 2904, maxW: 5024, minH: 1060, fill: 0.5, gap: 44 },
} as const;
const MAX_H = 1500;

export type ConstellationInput = {
  id: string;
  cols: number;
  rows: number;
  connections: string[];
  /** Centro deseado (0 a 1). Si falta, se usa su lugar en el mosaico. */
  focus?: { x: number; y: number };
};

type Spot = { x: number; y: number };
export type TilePlacement = { col: number; row: number; w: number; h: number; left: number; top: number; a: Spot; b: Spot };
export type Constellation = { heights: { a: number; b: number }; tiles: Record<string, TilePlacement> };

type Box = Omit<TilePlacement, "a" | "b"> & { goal: Spot };

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Reproduce `grid-auto-flow: dense`: cada tile va al primer hueco donde quepa. */
function placeInGrid(items: ConstellationInput[]) {
  const taken = new Set<string>();
  return items.map(({ cols, rows }) => {
    for (let row = 0; ; row++) {
      for (let col = 0; col + cols <= GRID.columns; col++) {
        const cells: string[] = [];
        for (let r = row; r < row + rows; r++) for (let c = col; c < col + cols; c++) cells.push(`${r}:${c}`);
        if (cells.some((cell) => taken.has(cell))) continue;
        cells.forEach((cell) => taken.add(cell));
        return { col, row };
      }
    }
  });
}

function scatter(boxes: Box[], edges: [number, number][], tier: (typeof TIERS)[keyof typeof TIERS], minH: number): Spot[] {
  const rnd = random(20);
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const midW = (tier.minW + tier.maxW) / 2;
  const maxH = Math.max(MAX_H, minH);
  const sizes = [
    [tier.minW, minH],
    [midW, minH],
    [tier.maxW, minH],
    [tier.minW, maxH],
    [tier.maxW, maxH],
  ];

  // Costo de un tile frente a los demás: encimarse es carísimo; el resto es estética.
  const costOf = (i: number, spots: Spot[]) => {
    const A = boxes[i];
    let cost = 0;
    for (let j = 0; j < boxes.length; j++) {
      if (j === i) continue;
      const B = boxes[j];
      for (const [W, H] of sizes) {
        const ax = spots[i].x * (W - A.w), bx = spots[j].x * (W - B.w);
        const ay = spots[i].y * (H - A.h), by = spots[j].y * (H - B.h);
        const gap = Math.max(ax - bx - B.w, bx - ax - A.w, ay - by - B.h, by - ay - A.h);
        if (gap < tier.gap) cost += 400 + (tier.gap - gap) * 12;
        else if (gap < tier.gap * 2) cost += (tier.gap * 2 - gap) * 0.4;
      }
      // Bordes casi alineados se leen como cuadrícula: se evitan.
      const top = Math.abs(spots[i].y * (minH - A.h) - spots[j].y * (minH - B.h));
      const bottom = Math.abs(spots[i].y * (minH - A.h) + A.h - spots[j].y * (minH - B.h) - B.h);
      if (top < 30) cost += (30 - top) * 1.2;
      if (bottom < 30) cost += (30 - bottom) * 0.8;
      const side = Math.abs(spots[i].x * (tier.minW - A.w) - spots[j].x * (tier.minW - B.w));
      if (side < 50) cost += (50 - side) * 1.2;
    }
    const cx = (s: Spot, b: Box) => s.x * (tier.minW - b.w) + b.w / 2;
    const cy = (s: Spot, b: Box) => s.y * (minH - b.h) + b.h / 2;
    // Cada nodo tira hacia su lugar del mosaico (conserva el orden de lectura)...
    cost += Math.abs(cx(spots[i], A) - A.goal.x * tier.minW) * 0.35;
    cost += Math.abs(cy(spots[i], A) - A.goal.y * minH) * 0.35;
    // ...y hacia los nodos con los que se conecta.
    for (const [p, q] of edges) {
      if (p !== i && q !== i) continue;
      cost += Math.hypot(cx(spots[p], boxes[p]) - cx(spots[q], boxes[q]), cy(spots[p], boxes[p]) - cy(spots[q], boxes[q])) * 0.1;
    }
    return cost;
  };

  let best: Spot[] = [];
  let bestCost = Infinity;
  for (let attempt = 0; attempt < 6; attempt++) {
    const spots = boxes.map((b) => ({ x: clamp(b.goal.x + (rnd() - 0.5) * 0.2), y: clamp(b.goal.y + (rnd() - 0.5) * 0.2) }));
    const steps = 2500 * boxes.length;
    for (let s = 0; s < steps; s++) {
      const heat = (1 - s / steps) ** 2;
      const i = Math.floor(rnd() * boxes.length);
      const before = costOf(i, spots);
      const old = spots[i];
      const reach = 0.01 + 0.5 * heat;
      spots[i] = { x: clamp(old.x + (rnd() - 0.5) * reach), y: clamp(old.y + (rnd() - 0.5) * reach * 2) };
      const delta = costOf(i, spots) - before;
      if (delta > 0 && rnd() > Math.exp(-delta / (0.5 + 300 * heat))) spots[i] = old;
    }
    const total = spots.reduce((sum, _, i) => sum + costOf(i, spots), 0);
    if (total < bestCost) {
      bestCost = total;
      best = spots;
    }
  }
  // Se estira hasta tocar los cuatro bordes del campo: márgenes parejos.
  const stretch = (values: number[]) => {
    const min = Math.min(...values);
    const span = Math.max(...values) - min || 1;
    return values.map((v) => Number(((v - min) / span).toFixed(4)));
  };
  const xs = stretch(best.map((s) => s.x));
  const ys = stretch(best.map((s) => s.y));
  return best.map((_, i) => ({ x: xs[i], y: ys[i] }));
}

export function buildConstellation(items: ConstellationInput[]): Constellation {
  const { width, columns, row: rowH, gap } = GRID;
  const cells = placeInGrid(items);
  const step = (width + gap) / columns;
  const gridH = Math.max(...items.map((it, i) => (cells[i].row + it.rows) * (rowH + gap) - gap));

  const boxes: Box[] = items.map((it, i) => {
    const w = it.cols * step - gap;
    const h = it.rows * (rowH + gap) - gap;
    const left = cells[i].col * step;
    const top = cells[i].row * (rowH + gap);
    return {
      ...cells[i], w, h, left, top,
      goal: it.focus ?? { x: (left + w / 2) / width, y: (top + h / 2) / gridH },
    };
  });

  const index = new Map(items.map((it, i) => [it.id, i]));
  const edges: [number, number][] = [];
  const seen = new Set<string>();
  items.forEach((it, i) => {
    for (const target of it.connections) {
      const j = index.get(target);
      if (j === undefined || j === i) continue;
      const key = [i, j].sort((p, q) => p - q).join(":");
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push([i, j]);
    }
  });

  // Si agregas contenido, el campo crece en alto para que siga habiendo aire.
  const area = boxes.reduce((sum, b) => sum + (b.w + 12) * (b.h + 12), 0);
  const heightFor = (t: (typeof TIERS)[keyof typeof TIERS]) => Math.round(Math.max(t.minH, area / (t.minW * t.fill)));
  const heights = { a: heightFor(TIERS.a), b: heightFor(TIERS.b) };
  const a = scatter(boxes, edges, TIERS.a, heights.a);
  const b = scatter(boxes, edges, TIERS.b, heights.b);

  return {
    heights,
    tiles: Object.fromEntries(
      items.map((it, i) => {
        const { col, row, w, h, left, top } = boxes[i];
        return [it.id, { col, row, w, h, left, top, a: a[i], b: b[i] }];
      }),
    ),
  };
}
