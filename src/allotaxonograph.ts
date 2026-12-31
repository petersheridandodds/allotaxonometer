// Allotaxonograph: map (binned diamond histogram with contours and labels)
// plus list (ranked per-type contributions), rendered to standalone SVG.
// Design follows figallotaxonometer9000.m (Matlab); see the port plan doc.

import { type Mixed } from './core.ts';
import { type Measure, type Result, type Param, measureById, compute, values, partnerOf, measureLabel, swapped, infiniteFor } from './measures.ts';
import { type SpreadCurve, spreadCurve } from './spread.ts';
import { tex, texWidth, textTeX, prose, setTexColor } from './tex.ts';

export interface Settings {
  measure: string;            // id from MEASURES: 'rtd', 'ptd', 'jsd', 'hellinger', ...
  spread?: SpreadCurve | false; // precomputed MAD curve; computed here if omitted; false hides it
  spreadK?: number;           // top K for the spread plot (Peter: 50)
  alpha?: number;
  system1Name: string;
  system2Name: string;
  typeName?: string;          // singular, e.g. 'name'
  typeNamePlural?: string;
  cellLength?: number;        // log10 side of histogram cells (Matlab: 1/15)
  binWidth?: number;          // rotated log10 height of label bins (Matlab: 0.15)
  nContours?: number;         // lines per side; they split each bottom axis evenly (Peter: 9)
  contourCenterGap?: number;  // contours stop this far (rotated log10) from the center line (Matlab: 0.1)
  min2zero?: number;          // log10 gap from smallest nonzero p to the zero line (Matlab: 0.75); default scales with the range
  labelFade?: number;         // lightest grey for map labels (Matlab: 0.65)
  topN?: number;              // rows in the list (Matlab: 40)
  maxLabelLength?: number;    // truncate labels (Matlab: 20)
  font?: string;
  /** Map background: 'split' = grey for system 1, blue for system 2 (Matlab original); 'blue' = pale blue throughout. */
  background?: 'split' | 'blue';
  /** Figure palette: 'light' (lightcream background) or 'dark'. */
  theme?: Theme;
  /** 'wide' (default): list beside the map; 'tall' (phones): list below the map, enlarged by listScale. */
  layout?: 'wide' | 'tall';
  listScale?: number;
  /** Spread tied ranks at random over their tie range, for the map only (rank-based measures). Default false. */
  randomizeTies?: boolean;
  seed?: number;
}

const SQRT2 = Math.SQRT2;
/** Figure palettes. Light: Peter's lightcream background (loadcolors.js [255, 255, 245]); dark for dark-mode pages. */
const THEMES = {
  light: {
    // map background: grey | blue split; list bars grey vs blue
    map: '#c3e6f3', mapGrey: '#e3e3e3',       // loadcolors.m paleblue; Matlab grey for system 1
    mapLight: '#e6f5fa', mapGreyLight: '#f2f2f2', // paler versions for the exclusive-type bands (palerblue)
    sys1: '#e3e3e3', sys2: '#c3e6f3', bar: '#c3e6f3',
    fillGrey: '#e6e6e6',                       // loadcolors.m lightgrey (0.90)
    ink: '#000000', grey: '#888888', midGrey: '#555555',
    bg: '#fffff5', panel: '#fffff5', axis: '#333333', outline: '#444444', faint: '#bbbbbb', faint2: '#999999',
    grid: '#9a9a9a', contour: '#6b6b6b', note: '#333333', peak: '#d0312d', mark: '#f3d9a6',
  },
  dark: {
    map: '#24566b', mapGrey: '#3b3b3b',
    mapLight: '#1b3a47', mapGreyLight: '#2b2b2b',
    sys1: '#4a4a4a', sys2: '#2f6f88', bar: '#2f6f88',
    fillGrey: '#3a3a3a',
    ink: '#ececec', grey: '#9a9a9a', midGrey: '#b4b4b4',
    bg: '#17181a', panel: '#17181a', axis: '#c8c8c8', outline: '#a8a8a8', faint: '#5a5a5a', faint2: '#777777',
    grid: '#6a6a6a', contour: '#9c9c9c', note: '#d6d6d6', peak: '#ff5a50', mark: '#6b5326',
  },
};
export type Theme = keyof typeof THEMES;
const COLORS = { ...THEMES.light };
const contourStyle = () => `fill="none" stroke="${COLORS.contour}" stroke-width="0.7"`;
/** Mix of two #rrggbb colours: t = 0 gives a, 1 gives b. */
function mix(a: string, b: string, t: number): string {
  const p = (c: string, i: number) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
  return 'rgb(' + [0, 1, 2].map(i => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t)).join(',') + ')';
}

// ---------------------------------------------------------------- axis maps

/** Depth below the top of the diamond, in log10 units, for one system's values. */
interface AxisMap {
  kind: 'rank' | 'probability';
  maxD: number;                     // depth of the bottom corner
  depth(x: number): number;         // x = 1/rank or probability
  value(d: number): number;         // inverse
  nonzeroMaxD: number;              // depth of smallest nonzero value (prob) or maxD (rank)
  zeroD?: number;                   // depth of the p = 0 line
  ticks: { d: number; label: string }[];
}

function rankAxis(maxRank: number): AxisMap {
  const maxD = Math.max(1, Math.ceil(Math.log10(maxRank)));
  const ticks = [];
  for (let k = 0; k <= maxD; k++) ticks.push({ d: k, label: k === 0 ? '1' : k === 1 ? '10' : `10^${k}` });
  return {
    kind: 'rank', maxD, nonzeroMaxD: maxD, ticks,
    depth: x => -Math.log10(x),
    value: d => Math.pow(10, -d),
  };
}

function probabilityAxis(pMax: number, pMin: number, min2zero: number): AxisMap {
  const top = Math.ceil(Math.log10(pMax) * 2 - 1e-9) / 2; // half-decade above the largest p
  const lp = Math.log10(pMin);
  const z = lp - min2zero;            // p = 0 line (Matlab zerolog10)
  const bottom = z - min2zero;        // axis end (Matlab minlog10, zero2axis_offset)
  const pos = (p: number) => (p >= pMin ? Math.log10(p) : p <= 0 ? z : z + (lp - z) * (p / pMin));
  const inv = (u: number) => (u >= lp ? Math.pow(10, u) : u <= z ? 0 : pMin * (u - z) / (lp - z));
  const ticks = [];
  const step = top - lp > 5 ? 1 : 0.5;              // whole decades when the range is wide
  for (let u = Math.floor(top / step) * step; u >= lp - 1e-9; u -= step) ticks.push({ d: top - u, label: `10^${fmtNum(u)}` });
  ticks.push({ d: top - z, label: '0' });
  return {
    kind: 'probability', maxD: top - bottom, nonzeroMaxD: top - lp, zeroD: top - z, ticks,
    depth: p => top - pos(p),
    value: d => inv(top - d),
  };
}

// ---------------------------------------------------------------- helpers

const fmtNum = (v: number) => (Number.isInteger(v) ? String(v) : String(+v.toFixed(2)));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const commas = (v: number) => (Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { maximumFractionDigits: 1 }));

function alphaLabel(alpha: number): string {
  if (alpha === Infinity) return '∞';
  const n = Math.round(alpha * 12);
  if (Math.abs(alpha * 12 - n) > 1e-6) return String(+alpha.toFixed(2));
  const g = gcd(n, 12);
  return n === 0 ? '0' : 12 / g === 1 ? String(n / g) : `${n / g}/${12 / g}`;
}
function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : Math.abs(a); }

/** Tick label as TeX: '10^-2.5' -> 10^{-2.5}. */
const tickTeX = (s: string) => s.replace(/\^(.+)$/, '^{$1}');
/** Alpha value as TeX: '1/2', '\\infty'. */
const alphaTeX = (a: number) => (a === Infinity ? '\\infty' : alphaLabel(a));
/** Numbers with thousands separators, as TeX. */
const numTeX = (v: number) => commas(v).replace(/,/g, '{,}');

// matplotlib magma, 9 anchors
const MAGMA = ['#000004', '#1c1044', '#4f127b', '#812581', '#b5367a', '#e55064', '#fb8761', '#fec287', '#fcfdbf'];
function magma(t: number): string {
  t = Math.min(1, Math.max(0, t));
  const f = t * (MAGMA.length - 1), i = Math.min(MAGMA.length - 2, Math.floor(f)), w = f - i;
  const a = hex(MAGMA[i]), b = hex(MAGMA[i + 1]);
  return '#' + a.map((v, k) => Math.round(v + (b[k] - v) * w).toString(16).padStart(2, '0')).join('');
}
/** Matlab edges: 0.7 x the fill colour. */
const shade = (h: string, f: number) => '#' + hex(h).map(v => Math.round(v * f).toString(16).padStart(2, '0')).join('');
const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
/** Counts per cell: 1 is pale yellow, 10^5 near black (reversed magma, as in the papers). */
const cellColor = (count: number, maxLog = 5) => magma(1 - 0.92 * Math.min(1, Math.log10(count) / maxLog));

// ---------------------------------------------------------------- figure

const meas0 = (id: string) => measureById(id);

/** After a render: where type k sits on the map, and a label for it in the map's style (for selections in the web page). */
/** After a render: the types in a cell (by its data-cell key), and the cell key of type k. Kept here, not in the SVG:
 *  listing every type in the markup made Twitter's figure 15 MB. */
export let cellMembers: ((key: string) => number[]) | null = null;
export let cellOf: ((k: number) => string) | null = null;
export let mapPoint: ((k: number) => { x: number; y: number; side: number }) | null = null;
export function mapLabel(name: string, x: number, y: number, side: number, k: number): string {
  return tex(textTeX(name), x + side * 7, y + 5, { size: 15, anchor: side < 0 ? 'end' : 'start', color: COLORS.ink, attrs: `class="label hl added" data-k="${k}"`, plain: name });
}

const TIE_CACHE = new WeakMap<Mixed, Float64Array>();
const POS_CACHE = new WeakMap<Mixed, { key: string; d1: Float64Array; d2: Float64Array }>();

export function allotaxonograph(m: Mixed, settings: Settings): string {
  const S = {
    typeName: 'type', nContours: 9, contourCenterGap: 0.1,
    labelFade: 0.65, topN: 40, maxLabelLength: 20, font: "'Latin Modern Roman', 'CMU Serif', 'Computer Modern', serif",
    background: 'split' as 'split' | 'blue', randomizeTies: false, seed: 1,
    ...settings,
  };
  const typePlural = S.typeNamePlural ?? S.typeName + 's';
  const alpha = settings.alpha === undefined ? (meas0(S.measure).param?.default ?? 1) : S.alpha;   // callers snap (1/12 stops or a scale-equalizing peak)
  const N = m.types.length;

  Object.assign(COLORS, THEMES[S.theme ?? 'light']);
  PEAK_COLOR = COLORS.peak;
  setTexColor(COLORS.ink);
  const meas = measureById(S.measure);
  const [x1, x2] = values(m, meas.basis);
  let axis: AxisMap;
  if (meas.basis === 'rank') axis = rankAxis(arrMax(m.ranks[0]) > arrMax(m.ranks[1]) ? arrMax(m.ranks[0]) : arrMax(m.ranks[1]));
  else {
    let pMax = 0, pMin = Infinity;
    for (let i = 0; i < N; i++) for (const p of [x1[i], x2[i]]) { if (p > pMax) pMax = p; if (p > 0 && p < pMin) pMin = p; }
    // exclusive-type band: Matlab's 0.75 decades for wide ranges, down to half that for narrow ones
    const range = Math.log10(pMax / pMin);
    axis = probabilityAxis(pMax, pMin, S.min2zero ?? Math.min(0.75, Math.max(0.375, range / 8)));
  }
  const div: Result = compute(meas, m, alpha);
  const totals: [number, number] = [m.counts[0].reduce((a, b) => a + b, 0), m.counts[1].reduce((a, b) => a + b, 0)];
  const spread = S.spread === false || !meas.tunable ? null : S.spread ?? spreadCurve(meas, x1, x2, totals, S.spreadK ?? 40);
  // map positions; for ranks, tied types are spread at random over their tie range (presentation only)
  const [px1, px2] = meas.basis === 'rank' && S.randomizeTies ? [0, 1].map(i => spreadTies(m.ranks[i], m.counts[i], S.seed + i)) : [x1, x2];
  // depths do not change with α: keep them per data set and axis (they took most of a redraw for millions of types)
  const posKey = [meas.basis, axis.maxD, axis.zeroD, S.randomizeTies && meas.basis === 'rank' ? S.seed : ''].join('|');
  let pos = POS_CACHE.get(m);
  if (!pos || pos.key !== posKey) {
    const depth = (v: ArrayLike<number>) => { const o = new Float64Array(v.length); for (let i = 0; i < v.length; i++) o[i] = axis.depth(v[i]); return o; };
    pos = { key: posKey, d1: depth(px1), d2: depth(px2) };
    POS_CACHE.set(m, pos);
  }
  const { d1, d2 } = pos;

  // ------------------------------------------------ geometry
  const W = 1560, H = 1000;
  const mapW = 840;                                  // diamond width in px
  const s = mapW / (SQRT2 * axis.maxD);              // px per log10 unit
  const cx = 500, top0 = 48;
  const X = (a: number, b: number) => cx + (a - b) * s / SQRT2;
  const Y = (a: number, b: number) => top0 + (a + b) * s / SQRT2;
  mapPoint = (k: number) => ({ x: X(d1[k], d2[k]), y: Y(d1[k], d2[k]), side: d1[k] < d2[k] || (d1[k] === d2[k] && x1[k] > x2[k]) ? -1 : 1 });
  const P = (a: number, b: number) => `${X(a, b).toFixed(2)},${Y(a, b).toFixed(2)}`;
  const D = axis.maxD;
  // wide ranges (Twitter: 9 decades) keep the cell and label-row counts of a 5-decade map, so cells do not shrink
  // (Peter, 2026-12-31); up to 5 decades these are Matlab's defaults, 1/15 and 0.15
  const L = settings.cellLength ?? Math.max(1 / 15, D / 75), binWidth = settings.binWidth ?? Math.max(0.15, 0.03 * D);

  // tall layout (phones): the map part alone (x < 1020), then the list below it, centred and enlarged
  const tall = settings.layout === 'tall', LS = settings.listScale ?? 1.6;
  const listTop = 20, listBottom = H - 82 + 2 * 26 + 7;
  // phones: the instrument, its equation and the combined alpha control + variance curve go in a band above the map
  const header = tall ? phoneHeader(meas, alpha, div.D, spread, 1020) : { o: [] as string[], h: 0 };
  const hdr = header.h;
  const WW = tall ? 1020 : W, HH = tall ? hdr + H + Math.ceil((listBottom - listTop) * LS) + 30 : H;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WW} ${HH}" width="${WW}" height="${HH}" font-family="${esc(S.font)}">`);
  out.push(`<rect width="${WW}" height="${HH}" fill="${COLORS.bg}"/>`);
  if (tall) { out.push(...header.o, `<g transform="translate(0,${hdr})">`); const mp = mapPoint!; mapPoint = k => { const q = mp(k); return { ...q, y: q.y + hdr }; }; }

  // backgrounds. For probabilities the corner below both p = 0 lines holds no data and is left out.
  const Z = axis.zeroD;
  const outline = Z === undefined ? `${P(0, 0)} ${P(D, 0)} ${P(D, D)} ${P(0, D)}`
    : `${P(0, 0)} ${P(D, 0)} ${P(D, Z)} ${P(Z, Z)} ${P(Z, D)} ${P(0, D)}`;
  out.push(`<defs><clipPath id="mapclip"><polygon points="${outline}"/></clipPath></defs>`);
  if (S.background === 'split') {
    out.push(`<polygon points="${outline}" fill="${COLORS.map}"/>`);
    out.push(`<polygon points="${P(0, 0)} ${P(D, D)} ${P(0, D)}" fill="${COLORS.mapGrey}" clip-path="url(#mapclip)"/>`);
  } else out.push(`<polygon points="${outline}" fill="${COLORS.map}"/>`);
  if (Z !== undefined) {
    // bands of exclusive types (one value below the smallest nonzero p) in paler colours, as in the Matlab figures
    const z = axis.nonzeroMaxD;
    const left = S.background === 'split' ? COLORS.mapGreyLight : COLORS.mapLight;
    out.push(`<polygon points="${P(0, z)} ${P(0, D)} ${P(Z, D)} ${P(Z, Z)} ${P(z, z)}" fill="${left}"/>`);
    out.push(`<polygon points="${P(z, 0)} ${P(D, 0)} ${P(D, Z)} ${P(Z, Z)} ${P(z, z)}" fill="${COLORS.mapLight}"/>`);
  }

  // grid: dotted lines of constant depth at each tick
  out.push('<g clip-path="url(#mapclip)">');
  for (const t of axis.ticks) {
    if (t.d <= 0 || t.d >= D) continue;
    out.push(`<line x1="${X(t.d, 0)}" y1="${Y(t.d, 0)}" x2="${X(t.d, D)}" y2="${Y(t.d, D)}" stroke="${COLORS.grid}" stroke-width="0.5" stroke-dasharray="1.5 2.5"/>`);
    out.push(`<line x1="${X(0, t.d)}" y1="${Y(0, t.d)}" x2="${X(D, t.d)}" y2="${Y(D, t.d)}" stroke="${COLORS.grid}" stroke-width="0.5" stroke-dasharray="1.5 2.5"/>`);
  }
  out.push('</g>');

  // ------------------------------------------------ contours
  out.push('<g clip-path="url(#mapclip)">', ...contourPaths(meas, axis, alpha, S.nContours, S.contourCenterGap, X, Y), '</g>');

  // center line
  const cEnd = Z === undefined ? D : axis.nonzeroMaxD;   // the centre line stops where the exclusive bands begin
  out.push(`<line x1="${X(0, 0)}" y1="${Y(0, 0)}" x2="${X(cEnd, cEnd)}" y2="${Y(cEnd, cEnd)}" stroke="${COLORS.axis}" stroke-width="0.6"/>`);

  // ------------------------------------------------ histogram cells (squares in log space, drawn as diamonds)

  // counts only (numeric keys, no per-type lists: millions of types made this slow); members are found on demand
  const cells = new Map<number, { i: number; j: number; n: number }>();
  const cellKey = new Int32Array(N);
  for (let k = 0; k < N; k++) {
    const i = Math.floor(d1[k] / L), j = Math.floor(d2[k] / L), key = i * 65536 + j;
    cellKey[k] = key;
    const c = cells.get(key); if (c) c.n++; else cells.set(key, { i, j, n: 1 });
  }
  const memo = new Map<string, number[]>();
  cellMembers = key => {
    let out = memo.get(key);
    if (!out) { const [i, j] = key.split(',').map(Number), want = i * 65536 + j; out = []; for (let k = 0; k < N; k++) if (cellKey[k] === want) out.push(k); memo.set(key, out); }
    return out;
  };
  cellOf = k => Math.floor(cellKey[k] / 65536) + ',' + (cellKey[k] % 65536);
  // marks for the exclusive types only where they make D infinite (Peter, 2026-12-31)
  const markStyle = Number.isFinite(div.D) ? 'none' : 'patch';
  const marks = exclusiveMarks(markStyle, infiniteFor(meas, alpha), m, d1, d2, axis, L, s, X, Y);
  out.push(...marks.under);
  let maxCount = 1; for (const c of cells.values()) maxCount = Math.max(maxCount, c.n);
  const maxLog = Math.max(5, Math.ceil(Math.log10(maxCount)));
  for (const c of [...cells.values()].sort((a, b) => a.n - b.n)) {
    const a = c.i * L, b = c.j * L;
    out.push(`<polygon class="cell" data-cell="${c.i},${c.j}" points="${P(a, b)} ${P(a + L, b)} ${P(a + L, b + L)} ${P(a, b + L)}" fill="${cellColor(c.n, maxLog)}" stroke="${shade(cellColor(c.n, maxLog), 0.7)}" stroke-width="0.6"/>`);
  }

  // outline
  out.push(`<polygon points="${outline}" fill="none" stroke="${COLORS.outline}" stroke-width="0.8"/>`);
  out.push(...marks.over);

  // ------------------------------------------------ labels along the diamond (Matlab: max contribution per rotated bin, each side)
  const el = div.elements;
  const yrot = (k: number) => (d1[k] + d2[k]) / SQRT2;
  const maxEl = arrMax(el);
  const bins = new Map<number, { left: number; right: number }>();
  let tie = TIE_CACHE.get(m);   // a fixed hash per type name, kept per data set
  if (!tie) { tie = Float64Array.from(m.types, t => { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }); TIE_CACHE.set(m, tie); }
  // when D is infinite, the exclusive types that make it so carry no finite share (el = 0) but are the largest
  // contributions of all: label them too, beating any finite type in their bin, the more probable first (Peter, 2026-12-31)
  const [infL, infR] = Number.isFinite(div.D) ? [false, false] : infiniteFor(meas, alpha);
  const isInf = (k: number) => (infL && !m.presence[1][k]) || (infR && !m.presence[0][k]);
  const score = (k: number) => (isInf(k) ? Infinity : el[k]);
  const pr = (k: number) => Math.max(x1[k], x2[k]);
  for (let k = 0; k < N; k++) {
    if (el[k] <= 0 && !isInf(k)) continue;
    const b = Math.floor(yrot(k) / binWidth);
    const e = bins.get(b) ?? { left: -1, right: -1 };
    // ties (e.g. a bin full of hapaxes) go to a fixed pseudo-random type, not the first in file (alphabetical) order
    const beats = (j: number) => j < 0 || score(k) > score(j) || (score(k) === score(j) && (isInf(k) && pr(k) !== pr(j) ? pr(k) > pr(j) : tie[k] > tie[j]));
    if (d1[k] < d2[k] || (d1[k] === d2[k] && x1[k] > x2[k])) { if (beats(e.left)) e.left = k; }
    else if (beats(e.right)) e.right = k;
    bins.set(b, e);
  }
  const trunc = (w: string) => (w.length > S.maxLabelLength ? w.slice(0, S.maxLabelLength - 6) + '...' + w.slice(-3) : w);
  for (const [b, e] of bins) {
    const yc = top0 + (b + 0.5) * binWidth * s;
    for (const [k, side] of [[e.left, -1], [e.right, 1]] as const) {
      if (k < 0) continue;
      // Matlab: grey level (1 - delta / max delta)(1 - 0.35); Peter (2026-12-31) found 0.85 too strong, so back to Matlab's 0.65
      const fill = isInf(k) ? COLORS.ink : mix(COLORS.ink, COLORS.bg, (1 - el[k] / maxEl) * S.labelFade);
      const px = X(d1[k], d2[k]), excl = !m.presence[side < 0 ? 1 : 0][k];
      const lab = textTeX(trunc(m.types[k]));
      const off = 7 + 0;
      if (excl) out.push(triangle(px + side * (off + texWidth(lab, 15) + 10), yc + 5 - XMID * 15, side, fill));
      out.push(tex(lab, px + side * off, yc + 5, { size: 15, anchor: side < 0 ? 'end' : 'start', color: fill, attrs: `class="label" data-k="${k}"`, plain: trunc(m.types[k]) }));
    }
  }

  // ------------------------------------------------ axes: ticks and titles along the two lower edges
  const axisWord = axis.kind === 'rank' ? 'Rank' : 'Probability';
  const axisSym = axis.kind === 'rank' ? 'r' : 'p';
  for (const t of axis.ticks) {
    if (t.d > D) continue;
    // left lower edge: d2 = D, d1 = t.d ; right lower edge: d1 = D, d2 = t.d
    out.push(tex(tickTeX(t.label), X(t.d, D) - 10, Y(t.d, D), { size: 14, anchor: 'end', valign: 'middle' }));
    out.push(tex(tickTeX(t.label), X(D, t.d) + 10, Y(D, t.d), { size: 14, anchor: 'start', valign: 'middle' }));
  }
  const midL = [X(D * 0.62, D) - 62, Y(D * 0.62, D) + 62], midR = [X(D, D * 0.62) + 62, Y(D, D * 0.62) + 62];
  const axisTitle = (mid: number[], rot: number, name: string) => {
    const lines = [`\\text{${axisWord} }${axisSym}`, '\\text{for}', textTeX(name)];
    return `<g transform="translate(${mid[0]},${mid[1]}) rotate(${rot})">` + lines.map((l, i) => tex(l, 0, i * 22, { size: 18, anchor: 'middle' })).join('') + '</g>';
  };
  out.push(axisTitle(midL, 45, S.system1Name), axisTitle(midR, -45, S.system2Name));

  // titles
  // "Ω1: A ‖ Ω2: B", with the double bar centred over the top point of the diamond (as in the D(Ω1 ‖ Ω2) formula)
  out.push(tex('\\|', cx, top0 - 14, { size: 19, anchor: 'middle', plain: '‖' }));
  out.push(tex(`\\Omega_{1}\\text{: }${textTeX(S.system1Name)}`, cx - 12, top0 - 14, { size: 19, anchor: 'end' }));
  out.push(tex(`\\Omega_{2}\\text{: }${textTeX(S.system2Name)}`, cx + 12, top0 - 14, { size: 19, anchor: 'start' }));

  // instrument, alpha dial, divergence
  if (!tall) out.push(...instrumentBlock(meas, alpha, div.D, 18, top0 + 30, spread ? spread.peaks : []));

  // spread plot (top right of the diamond, where the Matlab had its contour inset)
  if (spread && !tall) out.push(...spreadPlot(spread, alpha, meas.param!, cx + 252, top0 + 32, 228, 165));

  // counts legend
  out.push(...countLegend(22, Math.max(H - 330, (marks.leftY ?? -Infinity) + 36), maxLog));

  // balances
  if (!tall) out.push(...balances(m, cx + 410, H - 82, typePlural));   // phones: no balance bars (Peter 2026-12-31)

  // ------------------------------------------------ list
  if (tall) out.push('</g>', `<line x1="40" y1="${hdr + H + 4}" x2="${WW - 40}" y2="${hdr + H + 4}" stroke="${COLORS.faint}" stroke-width="1"/>`,
    `<g transform="translate(${WW / 2 - 1275 * LS},${hdr + H + 10 - listTop * LS}) scale(${LS})">`);
  if (Number.isFinite(div.D)) out.push(...contributionList(m, div, x1, x2, S.topN, 1275, listTop, trunc, S.background === 'split', listBottom));
  else {
    // keep the note clear of the right-hand "types exclusive to Ω2" label where it reaches into the list's column
    // (Peter 2026-12-31): use the larger free span above or below the label
    let yT = listTop, yB = listBottom;
    if (!tall && marks.rightY !== undefined && (marks.rightX ?? 0) > 1275 - 260) {
      if (marks.rightY - 40 - listTop >= listBottom - (marks.rightY + 40)) yB = marks.rightY - 40; else yT = marks.rightY + 40;
    }
    out.push(...infiniteNote(meas, alpha, m, 1275, yT, yB));
  }
  if (tall) out.push('</g>');

  out.push('</svg>');
  return out.join('\n');
}

// ---------------------------------------------------------------- contours

/** Through the no-data band (smallest nonzero p to p = 0) contours cross as straight dashed connectors: the exact curves
 *  can bend so far that cells hide where they end (Peter, 2026-12-31, after trying both). */
const CONNECTOR_STYLE = () => contourStyle() + ' stroke-dasharray="3 2.5"';

function contourPaths(meas: Measure, axis: AxisMap, alpha: number, n: number, gap: number,
  X: (a: number, b: number) => number, Y: (a: number, b: number) => number): string[] {
  const turb = meas.id === 'rtd' || meas.id === 'ptd';
  const a = alpha;
  const D = axis.maxD, out: string[] = [];
  if (meas.ratioOnly || (turb && alpha === 0)) {
    // contours x1/x2 = const: straight lines parallel to the centre line (vertical on the page), spaced so they
    // split the nonzero part of each bottom axis into n + 1 equal pieces. For probabilities each then runs
    // straight to the corner where both values are 0 (as in the PTD paper's alpha = 0 figures).
    const style = contourStyle();
    const z = axis.nonzeroMaxD, Z = axis.zeroD;
    for (let k = 1; k <= n; k++) {
      const c = (k / (n + 1)) * z;
      for (const side of [0, 1]) {
        const pt = (u: number, v: number) => (side === 0 ? `${X(u, v).toFixed(2)},${Y(u, v).toFixed(2)}` : `${X(v, u).toFixed(2)},${Y(v, u).toFixed(2)}`);
        out.push(`<polyline points="${pt(0, c)} ${pt(z - c, z)}" ${style}/>`);
        if (Z !== undefined) out.push(`<polyline points="${pt(z - c, z)} ${pt(Z, Z)}" ${CONNECTOR_STYLE()}/>`);
      }
    }
    return out;
  }
  const xBottom = axis.value(axis.nonzeroMaxD); // partner along the bottom edge of the finite part (largest rank, or smallest nonzero p)
  const style = contourStyle();
  const dotted = CONNECTOR_STYLE();

  for (let k = 1; k <= n; k++) {
    // level fixed where the contour meets the bottom edge of the finite part: at 0.1, 0.2, ..., 0.9 of its length
    const dk = (k / (n + 1)) * axis.nonzeroMaxD;
    for (const side of [0, 1]) {
      // an asymmetric measure has its own contours on each side: there the free value is system 2's
      const sm = side === 0 ? meas : swapped(meas);
      const T = sm.term(axis.value(dk), xBottom, a);
      // side 0: left, free = system 1 (larger); side 1: right, free = system 2 (larger)
      const pt = (dFree: number, dPartner: number) => (side === 0 ? [dFree, dPartner] : [dPartner, dFree]);
      const solid: string[][] = [[]], dots: string[][] = [[]];
      let lastBand: 'solid' | 'dots' | null = null;
      const push = (band: 'solid' | 'dots', p: number[]) => {
        const [u, v] = p;
        if (Math.abs(u - v) / Math.SQRT2 < gap) { solid.push([]); dots.push([]); lastBand = null; return; }
        if (lastBand && lastBand !== band) { // share the joint point so bands connect
          const prev = (lastBand === 'solid' ? solid : dots).at(-1)!.at(-1);
          (band === 'solid' ? solid : dots).push(prev ? [prev] : []);
        }
        (band === 'solid' ? solid : dots).at(-1)!.push(`${X(u, v).toFixed(2)},${Y(u, v).toFixed(2)}`);
        lastBand = band;
      };
      if ((turb && a === Infinity) || meas.id === 'motyka') {
        // max(x1, x2) = T: free value fixed at T, partner anywhere below it
        const dF = axis.depth(T);
        for (let t = 0; t <= 200; t++) { const dp = dF + (D - dF) * t / 200; push('solid', pt(dF, dp)); }
      } else {
        const steps = 700;
        for (let t = 0; t <= steps; t++) {
          const dF = (t / steps) * axis.nonzeroMaxD;
          const xF = axis.value(dF);
          const xP = partnerOf(sm, xF, T, a, true);
          if (!(xP >= 0)) continue;
          const dP = axis.depth(xP);
          if (dP > D) continue;
          // inside the band the exact contour is not drawn: the connector below goes straight to where it meets p = 0
          if (axis.kind === 'probability' && xP > 0 && dP > axis.nonzeroMaxD) continue;
          push('solid', pt(dF, dP));
        }
        if (axis.kind === 'probability' && a > 0) {
          // where the partner reaches p = 0 the contour runs straight across the zero zone to the axis
          const xF0 = zeroCrossing(sm, T, a);
          const dF0 = axis.depth(xF0);
          if (dF0 <= axis.nonzeroMaxD) {
            push('dots', pt(dF0, axis.zeroD!));
            solid.push([]);
            lastBand = null;
            push('solid', pt(dF0, axis.zeroD!)); push('solid', pt(dF0, D));
          }
        }
      }
      for (const seg of solid) if (seg.length > 1) out.push(`<polyline points="${seg.join(' ')}" ${style}/>`);
      for (const seg of dots) if (seg.length > 1) out.push(`<polyline points="${seg.join(' ')}" ${dotted}/>`);
    }
  }
  return out;
}

// ---------------------------------------------------------------- side pieces

/** Where a contour of level T reaches the zero line: the x with term(x, 0) = T. */
function zeroCrossing(meas: Measure, T: number, a: number): number {
  if (meas.id === 'ptd') return Math.pow(Math.pow((a / (a + 1)) * T, a + 1), 1 / a);
  let lo = 0, hi = 1;
  if (meas.term(hi, 0, a) < T) return Infinity;
  for (let i = 0; i < 80; i++) { const mid = 0.5 * (lo + hi); if (meas.term(mid, 0, a) < T) lo = mid; else hi = mid; }
  return hi;
}

/** Measures that rank types like another: the per-type sum they share, and their own definition of D. */
const RANKS_LIKE: Record<string, string> = {
  euclidean: 'l2', jaccard: 'l2', dice: 'l2', braycurtis: 'l1', gower: 'l1', soergel: 'l1', kulczynski: 'l1',
  bhattacharyya: 'hellinger', matusita: 'hellinger', topsoe: 'jsd', harmonic: 'chi2', probchi2: 'chi2', clarkdist: 'clark',
};
function definitionTeX(id: string): string | null {
  const p1 = 'p_{\\tau,1}', p2 = 'p_{\\tau,2}', S = '\\sum_{\\tau}';
  const d = `\\left|${p1} - ${p2}\\right|`, d2 = `\\left(${p1} - ${p2}\\right)^{2}`;
  const sq = `\\left(\\sqrt{${p1}} - \\sqrt{${p2}}\\right)^{2}`;
  switch (id) {
    case 'euclidean': return `D = \\Big(${S} ${d2}\\Big)^{1/2}`;
    case 'jaccard': return `D = \\frac{${S} ${d2}}{${S} \\left(${p1}^{2} + ${p2}^{2} - ${p1}${p2}\\right)}`;
    case 'dice': return `D = \\frac{${S} ${d2}}{${S} \\left(${p1}^{2} + ${p2}^{2}\\right)}`;
    case 'braycurtis': return `D = \\frac{${S} ${d}}{${S} \\left(${p1} + ${p2}\\right)}`;
    case 'gower': return `D = \\frac{1}{N} ${S} ${d}`;
    case 'soergel': return `D = \\frac{${S} ${d}}{${S} \\max\\left(${p1}, ${p2}\\right)}`;
    case 'kulczynski': return `D = \\frac{${S} ${d}}{${S} \\min\\left(${p1}, ${p2}\\right)}`;
    case 'bhattacharyya': return `D = -\\ln ${S} \\sqrt{${p1} ${p2}}`;
    case 'matusita': return `D = \\Big(${S} ${sq}\\Big)^{1/2}`;
    case 'topsoe': return `D = ${S} \\big( \\cdots \\big), \\quad m_{\\tau} = \\tfrac{1}{2}\\left(${p1} + ${p2}\\right)`;
    case 'harmonic': return `D = 1 - ${S} \\frac{2 ${p1} ${p2}}{${p1} + ${p2}}`;
    case 'probchi2': return `D = 2 ${S} \\frac{${d2}}{${p1} + ${p2}}`;
    case 'clarkdist': return `D = \\Big(${S} \\frac{${d2}}{\\left(${p1} + ${p2}\\right)^{2}}\\Big)^{1/2}`;
  }
  return null;
}

/** A value for the figure: three decimals, or three significant figures times a power of ten when small. */
function valueTeX(v: number): string {
  if (!Number.isFinite(v)) return '\\infty';
  if (v === 0 || Math.abs(v) >= 1e-3) return v.toFixed(3);
  const e = Math.floor(Math.log10(Math.abs(v)));
  return `${(v / 10 ** e).toFixed(2)} \\times 10^{${e}}`;
}

/** The per-type term as TeX lines (the first is the formula, any others define its symbols). */
function formulaTeX(meas: Measure, alpha: number): string[] {
  const like = RANKS_LIKE[meas.id];
  if (like) return [formulaTeX(measureById(like), alpha)[0], definitionTeX(meas.id)!];
  const rank = meas.basis === 'rank';
  const v = (i: number) => (rank ? `r_{\\tau,${i}}^{-1}` : `p_{\\tau,${i}}`);
  const vp = (i: number, e: string) => (rank ? `\\frac{1}{r_{\\tau,${i}}^{${e}}}` : `p_{\\tau,${i}}^{${e}}`);
  const p1 = v(1), p2 = v(2);
  const mDef = `m_{\\tau} = \\tfrac{1}{2}\\left(${p1} + ${p2}\\right)`;
  switch (meas.id) {
    case 'rtd': case 'ptd':
      if (alpha === Infinity) return [`\\max\\left(${p1},\\, ${p2}\\right)`];
      if (alpha === 0) return [`\\left|\\ln \\frac{${p1}}{${p2}}\\right|`];
      return [`\\left|${vp(1, '\\alpha')} - ${vp(2, '\\alpha')}\\right|^{1/(\\alpha+1)}`];
    case 'beta': return [`\\frac{${vp(1, '\\beta')} + ${vp(2, '\\beta')} - 2 m_{\\tau}^{\\beta}}{\\beta(\\beta-1)}`, `${mDef}\\quad (\\beta = 1\\text{: JSD})`];
    case 'alpha2': return [`\\frac{\\left(${vp(1, '1-\\alpha')} + ${vp(2, '1-\\alpha')}\\right) m_{\\tau}^{\\alpha} - 2 m_{\\tau}}{2\\alpha(\\alpha-1)}`, `${mDef}\\quad (\\alpha = 0\\text{: JSD})`];
    case 'canberra': return [`\\frac{\\left|${p1} - ${p2}\\right|}{${p1} + ${p2}}`];
    case 'wavehedges': return [`\\frac{\\left|${p1} - ${p2}\\right|}{\\max\\left(${p1},\\, ${p2}\\right)}`];
    case 'clark': return [`\\frac{\\left(${p1} - ${p2}\\right)^{2}}{\\left(${p1} + ${p2}\\right)^{2}}`];
    case 'jsd': return [`${p1} \\ln \\frac{${p1}}{m_{\\tau}} + ${p2} \\ln \\frac{${p2}}{m_{\\tau}}`, mDef];
    case 'hellinger': return [`\\left(\\sqrt{${p1}} - \\sqrt{${p2}}\\right)^{2}`];
    case 'chi2': return [`\\frac{\\left(${p1} - ${p2}\\right)^{2}}{${p1} + ${p2}}`];
    case 'maxchi2': return [`\\frac{\\left(${p1} - ${p2}\\right)^{2}}{\\max\\left(${p1},\\, ${p2}\\right)}`];
    case 'l1': return [`\\left|${p1} - ${p2}\\right|`];
    case 'l2': return [`\\left(${p1} - ${p2}\\right)^{2}`];
    case 'l3': return [`\\left|${p1} - ${p2}\\right|^{3}`];
    case 'motyka': return [`\\max\\left(${p1},\\, ${p2}\\right)`];
    case 'kdiv': return [`${p1} \\ln \\frac{2${p1}}{${p1} + ${p2}} - \\tfrac{1}{2}\\left(${p1} - ${p2}\\right)`, `D = \\sum_{\\tau} ${p1} \\ln \\frac{2${p1}}{${p1} + ${p2}}`];
    case 'kl': return [`${p1} \\ln \\frac{${p1}}{${p2}} - ${p1} + ${p2}`, `D = \\sum_{\\tau} ${p1} \\ln \\frac{${p1}}{${p2}}`];
    case 'pearson': return [`\\frac{\\left(${p1} - ${p2}\\right)^{2}}{${p2}}`];
    case 'neyman': return [`\\frac{\\left(${p1} - ${p2}\\right)^{2}}{${p1}}`];
    case 'jeffreys': return [`\\left(${p1} - ${p2}\\right) \\ln \\frac{${p1}}{${p2}}`];
    case 'addchi2': return [`\\frac{\\left(${p1} - ${p2}\\right)^{2}\\left(${p1} + ${p2}\\right)}{${p1}${p2}}`];
    case 'kumarjohnson': return [`\\frac{\\left(${p1}^{2} - ${p2}^{2}\\right)^{2}}{2\\left(${p1}${p2}\\right)^{3/2}}`];
    case 'taneja': return [`\\frac{${p1} + ${p2}}{2} \\ln \\frac{${p1} + ${p2}}{2\\sqrt{${p1}${p2}}}`];
    case 'vicchi2': return [`\\frac{\\left(${p1} - ${p2}\\right)^{2}}{\\min\\left(${p1},\\, ${p2}\\right)}`];
    case 'vicchi1': return [`\\frac{\\left(${p1} - ${p2}\\right)^{2}}{\\min\\left(${p1},\\, ${p2}\\right)^{2}}`];
    case 'vicwh': return [`\\frac{\\left|${p1} - ${p2}\\right|}{\\min\\left(${p1},\\, ${p2}\\right)}`];
    case 'amari': return [`\\frac{${vp(1, '\\alpha')} ${vp(2, '1-\\alpha')} - \\alpha ${p1} + (\\alpha - 1) ${p2}}{\\alpha(\\alpha-1)}`, `(\\alpha \\to 1\\text{: KL}(\\Omega_{1} \\,\\|\\, \\Omega_{2});\\ \\alpha \\to 0\\text{: KL}(\\Omega_{2} \\,\\|\\, \\Omega_{1}))`];
    case 'renyi': return [formulaTeX(measureById('amari'), alpha)[0], `D = \\frac{1}{\\alpha(\\alpha-1)} \\ln \\sum_{\\tau} ${vp(1, '\\alpha')} ${vp(2, '1-\\alpha')}`];
    case 'amari1': return [`\\frac{\\left(${vp(1, '\\alpha')} - ${vp(2, '\\alpha')}\\right)\\left(${vp(1, '1-\\alpha')} - ${vp(2, '1-\\alpha')}\\right)}{\\alpha(1-\\alpha)}`, `(\\alpha \\to 0\\text{: Jeffreys};\\ \\alpha = -1\\text{: symmetric } \\chi^{2})`];
    case 'amarim1': return [`\\frac{m_{\\tau}\\left[\\left(${p1}/m_{\\tau}\\right)^{\\alpha} - 1\\right] - \\alpha\\left(${p1} - m_{\\tau}\\right)}{\\alpha(\\alpha-1)}`, mDef];
    case 'amarim2': return [`\\frac{${p1}\\left[\\left(m_{\\tau}/${p1}\\right)^{\\alpha} - 1\\right] + \\alpha\\left(${p1} - m_{\\tau}\\right)}{\\alpha(\\alpha-1)}`, `${mDef}\\quad (\\alpha \\to 0\\text{: K divergence})`];
    case 'betadiv': return [`${p1} \\frac{${vp(1, '\\beta-1')} - ${vp(2, '\\beta-1')}}{\\beta - 1} - \\frac{${vp(1, '\\beta')} - ${vp(2, '\\beta')}}{\\beta}`, `(\\beta \\to 1\\text{: KL};\\ \\beta \\to 0\\text{: Itakura-Saito})`];
    case 'betas1': return [`\\frac{\\left(${p1} - ${p2}\\right)\\left(${vp(1, '\\beta-1')} - ${vp(2, '\\beta-1')}\\right)}{\\beta - 1}`, `(\\beta \\to 1\\text{: Jeffreys};\\ \\beta = 2\\text{: squared Euclidean})`];
    case 'betas2': return [`\\frac{${vp(1, '\\beta')} + ${vp(2, '\\beta')} - \\left(${vp(1, '\\beta-1')} + ${vp(2, '\\beta-1')}\\right)\\left(\\frac{${vp(1, '\\beta')} + ${vp(2, '\\beta')}}{2}\\right)^{1/\\beta}}{\\beta - 1}`];
    case 'lorentzian': return [`\\ln\\left(1 + \\left|${p1} - ${p2}\\right|\\right)`];
  }
  return [];
}
/** The measure's symbol as a TeX superscript on D. */
function symbolTeX(sym: string): string {
  const map: Record<string, string> = { 'Jβ': '\\mathrm{J}\\beta', 'χ²': '\\chi^{2}', 'Pχ': '\\mathrm{P}\\chi^{2}', 'Nχ': '\\mathrm{N}\\chi^{2}', 'Aχ': '\\mathrm{A}\\chi^{2}', 'Vm²': '\\mathrm{Vm}^{2}' };
  if (map[sym]) return map[sym];
  // Greek letters in a symbol as math, the rest upright: 'Aα' -> \mathrm{A}\alpha
  return sym.split(/([αβ])/).filter(Boolean).map(c => (c === 'α' ? '\\alpha' : c === 'β' ? '\\beta' : `\\mathrm{${c}}`)).join('');

}

export const DIAL = { width: 300 };

let PEAK_COLOR = '#d0312d';
/** '\alpha_{\ast}' for a single peak, '\alpha_{\ast,k}' when there are several (the paper's notation). */
function starTeX(sym: string, k: number, n: number): string { return `${sym}_{\\ast${n > 1 ? ',' + (k + 1) : ''}}`; }

function instrumentBlock(meas: Measure, alpha: number, Dval: number, x: number, y: number, peaks: { alpha: number }[]): string[] {
  const o: string[] = [];
  const g = COLORS.grey;
  const suffix = measureLabel(meas, alphaLabel).slice(meas.name.length);
  o.push(tex(`\\text{Instrument: }${prose(meas.name, true)}${prose(suffix)}`, x, y, { size: 16, color: g, plain: 'Instrument: ' + measureLabel(meas, alphaLabel) }));
  const par = meas.param;
  if (par) {
    const w = DIAL.width, yy = y + 52;
    const xp = (v: number) => x + par.pos(v) * w;
    const sym = par.tex;
    o.push(`<g class="dial" data-role="dial" data-x0="${x}" data-w="${w}" data-y="${yy}">`);
    o.push(`<rect class="dial-hit" x="${x - 10}" y="${yy - 40}" width="${w + 20}" height="66" fill="transparent"/>`);
    // the usable range solid; excluded ends (e.g. beta = 0, or alpha = 1 for the type-2 alpha-divergence) dashed
    o.push(`<line x1="${xp(par.lo)}" y1="${yy}" x2="${xp(par.hi)}" y2="${yy}" stroke="${COLORS.axis}" stroke-width="0.8"/>`);
    if (par.pos(par.lo) > 0) o.push(`<line x1="${x}" y1="${yy}" x2="${xp(par.lo)}" y2="${yy}" stroke="${COLORS.faint}" stroke-width="0.8" stroke-dasharray="2 2"/>`);
    if (par.pos(par.hi) < 1) o.push(`<line x1="${xp(par.hi)}" y1="${yy}" x2="${x + w}" y2="${yy}" stroke="${COLORS.faint}" stroke-width="0.8" stroke-dasharray="2 2"/>`);
    for (const v of par.marks) {
      const inside = v >= par.lo - 1e-9 && v <= par.hi + 1e-9;
      o.push(`<line x1="${xp(v)}" y1="${yy - 4}" x2="${xp(v)}" y2="${yy + 4}" stroke="${inside ? COLORS.axis : COLORS.faint}" stroke-width="0.8"/>`);
      o.push(tex(alphaTeX(v), xp(v), yy + 19, { size: 12, anchor: 'middle', color: inside ? COLORS.ink : COLORS.faint2 }));
    }
    peaks.forEach((pk, k) => {
      const px = xp(pk.alpha);
      o.push(`<path d="M ${px - 4.5} ${yy + 33} L ${px + 4.5} ${yy + 33} L ${px} ${yy + 26} Z" fill="${PEAK_COLOR}"/>`);
    });
    const ax = xp(alpha);
    const at = peaks.findIndex(pk => Math.abs(pk.alpha - alpha) < 1e-9);
    o.push(`<path d="M ${ax - 6} ${yy - 14} L ${ax + 6} ${yy - 14} L ${ax} ${yy - 5} Z" fill="${at >= 0 ? PEAK_COLOR : COLORS.ink}"/>`);
    // tuned to a peak: "alpha_{*,k} = 0.74" alone, in the peak colour
    o.push(tex(`${at >= 0 ? starTeX(sym, at, peaks.length) : sym} = ${at >= 0 ? alpha.toFixed(2) : alphaTeX(alpha)}`, ax, yy - 19,
      { size: 15, anchor: 'middle', color: at >= 0 ? PEAK_COLOR : COLORS.ink }));
    o.push('</g>');
  }
  const sub = par ? `_{${isPeak(alpha, peaks) ? alpha.toFixed(2) : alphaTeX(alpha)}}` : '';
  o.push(tex(`D^{${symbolTeX(meas.symbol)}}${sub}\\left(\\Omega_{1} \\,\\|\\, \\Omega_{2}\\right) = ${valueTeX(Dval)}`, x, y + 122, { size: 17, color: g }));
  formulaTeX(meas, alpha).forEach((line, i) =>
    o.push(tex(i === 0 ? `\\displaystyle \\propto \\sum\\nolimits_{\\tau} ${line}` : line.startsWith('D =') ? `\\displaystyle ${line}` : line,
      x + (i === 0 || line.startsWith('D =') ? 0 : 14), y + 162 + i * (line.startsWith('D =') ? 46 : 32), { size: i === 0 || line.startsWith('D =') ? 15 : 13, color: g })));
  return o;
}

/** alpha star is always written to two decimal places (Peter 2026-12-31) */
const isPeak = (a: number, peaks: { alpha: number }[]) => peaks.some(pk => Math.abs(pk.alpha - a) < 1e-9);

/** Phones: instrument name, D and its formula centred, then the variance curve as the alpha control (tunable). */
function phoneHeader(meas: Measure, alpha: number, Dval: number, spread: SpreadCurve | null, W: number): { o: string[]; h: number } {
  const o: string[] = [], g = COLORS.grey, cx = W / 2, par = meas.param, peaks = spread ? spread.peaks : [];
  let y = 44;
  const suffix = measureLabel(meas, alphaLabel).slice(meas.name.length);
  o.push(tex(`\\text{Instrument: }${prose(meas.name, true)}${prose(suffix)}`, cx, y, { size: 26, anchor: 'middle', color: g, plain: 'Instrument: ' + measureLabel(meas, alphaLabel) }));
  y += 58;
  const sub = par ? `_{${isPeak(alpha, peaks) ? alpha.toFixed(2) : alphaTeX(alpha)}}` : '';
  o.push(tex(`D^{${symbolTeX(meas.symbol)}}${sub}\\left(\\Omega_{1} \\,\\|\\, \\Omega_{2}\\right) = ${valueTeX(Dval)}`, cx, y, { size: 30, anchor: 'middle' }));
  formulaTeX(meas, alpha).forEach((line, i) => {
    const big = i === 0 || line.startsWith('D =');
    y += big ? 66 : 44;
    o.push(tex(i === 0 ? `\\displaystyle \\propto \\sum\\nolimits_{\\tau} ${line}` : big ? `\\displaystyle ${line}` : line, cx, y, { size: big ? 26 : 20, anchor: 'middle', color: g }));
  });
  y += 40;
  if (par && spread) {
    const pw = 800, ph = 210, f = 1.8;
    y += 100;
    o.push(...spreadPlot(spread, alpha, par, cx - pw / 2 + 20, y, pw, ph, f, true));
    y += ph + 70;
  } else if (par) {
    // no curve (yet): the plain dial, enlarged
    const o2 = instrumentBlock(meas, alpha, Dval, 0, 0, []);
    o.push(`<g transform="translate(${cx - 1.8 * DIAL.width / 2},${y - 30}) scale(1.8)">`, ...o2.slice(1, o2.findIndex(t => t === '</g>') + 1), '</g>');
    y += 140;
  }
  o.push(`<line x1="40" y1="${y}" x2="${W - 40}" y2="${y}" stroke="${COLORS.faint}" stroke-width="1"/>`);
  return { o, h: y + 10 };
}

/** Variance of the top-K types' positions along their contour against the parameter, on the dial's scale,
 *  with the current value marked; 10% headroom above the highest point. */
function spreadPlot(sp: SpreadCurve, alpha: number, par: Param, x: number, y: number, w: number, h: number, f = 1, phone = false): string[] {
  const o: string[] = [];
  const px = (a: number) => x + par.pos(a) * w;
  const pts = sp.alphas.map((a, i) => [a, sp.variance[i]]).filter(([, v]) => Number.isFinite(v));
  if (par.hi === Infinity && sp.varianceInfinity !== null && Number.isFinite(sp.varianceInfinity)) pts.push([Infinity, sp.varianceInfinity]);
  const vMax = Math.max(...pts.map(p => p[1]));
  const yMax = vMax > 0 ? 1.1 * vMax : 1;
  const py = (v: number) => y + h - (v / yMax) * h;
  o.push(`<g class="dial" data-role="spread" data-x0="${x}" data-w="${w}">`);
  o.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${COLORS.panel}" stroke="${COLORS.faint2}" stroke-width="0.6"/>`);
  if (pts.length) {
    const line = pts.map(([a, v]) => `${px(a).toFixed(1)},${py(v).toFixed(1)}`).join(' ');
    o.push(`<polygon points="${px(pts[0][0]).toFixed(1)},${y + h} ${line} ${px(pts.at(-1)![0]).toFixed(1)},${y + h}" fill="${COLORS.fillGrey}"/>`);
    o.push(`<polyline points="${line}" fill="none" stroke="${COLORS.axis}" stroke-width="1.3"/>`);
  }
  for (const t of par.marks) {
    const inside = t >= par.lo - 1e-9 && t <= par.hi + 1e-9;
    o.push(`<line x1="${px(t)}" y1="${y + h}" x2="${px(t)}" y2="${y + h + 4 * f}" stroke="${inside ? COLORS.axis : COLORS.faint}" stroke-width="0.7"/>`);
    o.push(tex(alphaTeX(t), px(t), y + h + 15 * f, { size: 11 * f, anchor: 'middle', color: inside ? COLORS.ink : COLORS.faint2 }));
  }
  const step = niceStep(yMax / 3);
  for (let t = 0; t <= yMax + 1e-12; t += step) {
    o.push(`<line x1="${x - 3}" y1="${py(t)}" x2="${x}" y2="${py(t)}" stroke="${COLORS.axis}" stroke-width="0.6"/>`);
    o.push(tex(String(+t.toPrecision(3)), x - 5 * f, py(t), { size: 10 * f, anchor: 'end', valign: 'middle' }));
  }
  sp.peaks.forEach(pk => { const q = px(pk.alpha); o.push(`<path d="M ${q - 4.5} ${y + h + 29 * f} L ${q + 4.5} ${y + h + 29 * f} L ${q} ${y + h + 22 * f} Z" fill="${PEAK_COLOR}"/>`); });
  sp.peaks.forEach((pk, k) => {
    o.push(`<circle cx="${px(pk.alpha)}" cy="${py(pk.variance)}" r="${3 * f}" fill="${PEAK_COLOR}"/>`);
    o.push(tex(starTeX(par.tex, k, sp.peaks.length), px(pk.alpha) + 5, py(pk.variance) - 5, { size: 12 * f, color: PEAK_COLOR }));
  });
  const cur = alpha === Infinity ? sp.varianceInfinity : interp(sp.alphas, sp.variance, alpha);
  o.push(`<line x1="${px(alpha)}" y1="${y}" x2="${px(alpha)}" y2="${y + h}" stroke="${COLORS.ink}" stroke-width="0.8" stroke-opacity="0.6"/>`);
  if (cur !== null && Number.isFinite(cur)) o.push(`<circle cx="${px(alpha)}" cy="${py(cur)}" r="${4 * f}" fill="${COLORS.ink}"/>`);
  if (phone) {
    // the plot is the control: the current value written above its line, the hit area widened for fingers
    const at = sp.peaks.findIndex(pk => Math.abs(pk.alpha - alpha) < 1e-9);
    const col = at >= 0 ? PEAK_COLOR : COLORS.ink, ax = px(alpha);
    o.push(`<path d="M ${ax - 9} ${y - 14} L ${ax + 9} ${y - 14} L ${ax} ${y - 2} Z" fill="${col}"/>`);
    o.push(tex(`${at >= 0 ? starTeX(par.tex, at, sp.peaks.length) : par.tex} = ${at >= 0 ? alpha.toFixed(2) : alphaTeX(alpha)}`, Math.min(x + w - 60, Math.max(x + 60, ax)), y - 22, { size: 26, anchor: 'middle', color: col }));
    o.push(`<rect x="${x - 20}" y="${y - 60}" width="${w + 40}" height="${h + 110}" fill="transparent"/>`);
    o.push(tex(`\\text{Variance of top-${sp.K} positions along contours}`, x + w / 2, y - 66, { size: 20, anchor: 'middle', color: COLORS.grey }));
  } else {
    o.push(tex(`\\text{Variance of top-${sp.K} positions along contours}`, x + w / 2, y - 9, { size: 15, anchor: 'middle', color: COLORS.grey }));
    o.push(tex(par.tex, x + w / 2, y + h + 44, { size: 13, anchor: 'middle' }));
  }
  o.push('</g>');
  return o;
}
function niceStep(v: number): number {
  const e = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (v <= m * e) return m * e;
  return 10 * e;
}
function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (v <= m * e) return m * e;
  return 10 * e;
}
function interp(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) { const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]); return ys[i - 1] + t * (ys[i] - ys[i - 1]); }
  return ys[ys.length - 1];
}

function countLegend(x: number, y: number, maxLog: number): string[] {
  const o: string[] = [], h = 220, w = 14;
  const steps = 60;
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    o.push(`<rect x="${x}" y="${(y + t * h).toFixed(2)}" width="${w}" height="${(h / steps + 0.5).toFixed(2)}" fill="${cellColor(Math.pow(10, t * maxLog), maxLog)}"/>`);
  }
  for (let k = 0; k <= maxLog; k++) {
    const yy = y + (k / maxLog) * h;
    o.push(tex(numTeX(Math.pow(10, k)), x + w + 8, yy, { size: 14, valign: 'middle' }));
  }
  o.push(tex('\\text{Counts per cell}', x, y + h + 28, { size: 14 }));
  return o;
}

function balances(m: Mixed, x: number, y: number, typePlural: string): string[] {
  const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const c1 = sum(m.counts[0]), c2 = sum(m.counts[1]);
  const N = m.types.length, N1 = sum(m.presence[0]), N2 = sum(m.presence[1]);
  let e1 = 0, e2 = 0;
  for (let i = 0; i < N; i++) { if (m.presence[0][i] && !m.presence[1][i]) e1++; if (m.presence[1][i] && !m.presence[0][i]) e2++; }
  const rows: [string, number, number][] = [
    ['total counts', c1 / (c1 + c2), c2 / (c1 + c2)],
    [`all ${typePlural}`, N1 / N, N2 / N],
    [`exclusive ${typePlural}`, N1 ? e1 / N1 : 0, N2 ? e2 / N2 : 0],
  ];
  const o: string[] = [tex('\\text{Balances:}', x, y - 20, { size: 15, anchor: 'middle', color: COLORS.midGrey })];
  const half = 95;
  rows.forEach(([lab, a, b], i) => {
    const yy = y + i * 26;
    o.push(`<rect x="${x - a * half}" y="${yy - 13}" width="${a * half}" height="20" fill="${COLORS.sys1}"/>`);
    o.push(`<rect x="${x}" y="${yy - 13}" width="${b * half}" height="20" fill="${COLORS.sys2}"/>`);
    o.push(tex(`${(100 * a).toFixed(1)}\\%`, x - half - 4, yy, { size: 15, anchor: 'end', color: COLORS.midGrey }));
    o.push(tex(textTeX(lab), x, yy, { size: 15, anchor: 'middle', color: COLORS.midGrey }));
    o.push(tex(`${(100 * b).toFixed(1)}\\%`, x + half + 4, yy, { size: 15, color: COLORS.midGrey }));
  });
  return o;
}

function contributionList(m: Mixed, div: Result, x1: ArrayLike<number>, x2: ArrayLike<number>, topN: number,
  axisX: number, y0: number, trunc: (s: string) => string, split: boolean, bottomY: number): string[] {
  const o: string[] = [];
  const rows = Array.from(div.order.slice(0, topN));
  const maxV = Math.max(...rows.map(k => div.elements[k]));
  // tick spacing: nice step in units of 10^e (as a percent of the total, like the Matlab list)
  const pct = (v: number) => 100 * v;
  const maxPct = pct(maxV);
  const e = Math.floor(Math.log10(maxPct));
  const unit = Math.pow(10, e);
  const R = maxPct / unit;                                  // in [1, 10)
  const step = R > 5 ? 2 : R > 2 ? 1 : 0.5;
  const ext = Math.ceil((R * 1.02) / step) * step;
  const halfW = 250, scale = halfW / (ext * unit);
  const rowH = 19.5, yTop = y0 + 70;
  o.push(tex(`\\text{Divergence contribution }\\delta D\\ ${e === 0 ? '(\\%)' : `(\\times 10^{${e}}\\,\\%)`}`, axisX, y0 + 10, { size: 19, anchor: 'middle' }));
  o.push(`<line x1="${axisX - halfW}" y1="${y0 + 46}" x2="${axisX + halfW}" y2="${y0 + 46}" stroke="${COLORS.ink}" stroke-width="0.8"/>`);
  for (let t = -ext; t <= ext + 1e-9; t += step) {
    const xx = axisX + t * unit * scale;
    o.push(`<line x1="${xx}" y1="${y0 + 46}" x2="${xx}" y2="${y0 + 51}" stroke="${COLORS.ink}" stroke-width="0.8"/>`);
    o.push(tex(String(+Math.abs(t).toFixed(1)), xx, y0 + 40, { size: 13, anchor: 'middle' }));
  }
  const r = (v: number) => (Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { maximumFractionDigits: 1 }));
  rows.forEach((k, i) => {
    const y = yTop + i * rowH;
    const w = pct(div.elements[k]) * scale;
    const left = x1[k] > x2[k];
    const excl = !m.presence[left ? 1 : 0][k];
    const name = textTeX(trunc(m.types[k]));
    const nameW = texWidth(name, 15);
    const pair = `${r(m.ranks[0][k]).replace(/,/g, '{,}')} \\rightleftharpoons ${r(m.ranks[1][k]).replace(/,/g, '{,}')}`;
    o.push(`<g class="row" data-k="${k}">`);
    o.push(`<rect class="hit" x="${axisX - 252}" y="${y - 16}" width="504" height="${rowH + 1}" fill="transparent"/>`);
    o.push(`<rect x="${left ? axisX - w : axisX}" y="${y - 14}" width="${w}" height="17" fill="${split && left ? COLORS.sys1 : COLORS.bar}"/>`);
    // exclusive types: a triangle on the outside of the word, pointing away from the centre line
    if (left) {
      o.push(tex(name, axisX - 3, y, { size: 15, anchor: 'end', plain: trunc(m.types[k]) }));
      if (excl) o.push(triangle(axisX - 3 - nameW - 10, y - XMID * 15, -1, COLORS.ink));
      o.push(tex(pair, axisX + 3, y, { size: 15, color: COLORS.grey }));
    } else {
      o.push(tex(name, axisX + 3, y, { size: 15, plain: trunc(m.types[k]) }));
      if (excl) o.push(triangle(axisX + 3 + nameW + 10, y - XMID * 15, 1, COLORS.ink));
      o.push(tex(pair, axisX - 3, y, { size: 15, anchor: 'end', color: COLORS.grey }));
    }
    o.push('</g>');
  });
  // overall: share of the whole divergence from types on each side (all types, not just those listed), on its own 0-100% scale
  let sL = 0, sR = 0;
  for (let k = 0; k < div.elements.length; k++) { if (x1[k] > x2[k]) sL += div.elements[k]; else sR += div.elements[k]; }
  const tot = sL + sR || 1;
  const yLine = yTop + rows.length * rowH - 4, barH = 26;
  // heading + bars (block 11 + 9 + barH tall) centred between the divider and the bottom of the figure's lowest row
  const yHead = Math.round((yLine + bottomY) / 2 - (11 + 9 + barH) / 2 + 11), yBarTop = yHead + 9, yBar = yBarTop + barH / 2 + XMID * 15;
  o.push(`<line x1="${axisX - halfW}" y1="${yLine}" x2="${axisX + halfW}" y2="${yLine}" stroke="${COLORS.ink}" stroke-width="0.8"/>`);
  o.push(tex('\\text{Share of the divergence from all types on each side}', axisX, yHead, { size: 15, anchor: 'middle' }));
  const wL = (sL / tot) * halfW, wR = (sR / tot) * halfW;
  o.push(`<rect x="${axisX - wL}" y="${yBarTop}" width="${wL}" height="${barH}" fill="${split ? COLORS.sys1 : COLORS.bar}"/>`);
  o.push(`<rect x="${axisX}" y="${yBarTop}" width="${wR}" height="${barH}" fill="${COLORS.bar}"/>`);
  o.push(`<line x1="${axisX}" y1="${yBarTop - 2}" x2="${axisX}" y2="${yBarTop + barH + 2}" stroke="${COLORS.ink}" stroke-width="0.6"/>`);
  o.push(tex(`${(100 * sL / tot).toFixed(1)}\\%`, axisX - 3, yBar, { size: 15, anchor: 'end' }));
  o.push(tex(`${(100 * sR / tot).toFixed(1)}\\%`, axisX + 3, yBar, { size: 15 }));
  return o;
}
/** In place of the list when D is infinite: why, and how many types make it so, centred in the list's space. */
function infiniteNote(meas: Measure, alpha: number, m: Mixed, x: number, yTop: number, yBottom: number): string[] {
  const [inf1, inf2] = infiniteFor(meas, alpha);
  const n1 = m.presence[0].reduce((a: number, v: number, k: number) => a + (v && !m.presence[1][k] ? 1 : 0), 0);
  const n2 = m.presence[1].reduce((a: number, v: number, k: number) => a + (v && !m.presence[0][k] ? 1 : 0), 0);
  const D = `D^{${symbolTeX(meas.symbol)}}\\left(\\Omega_{1} \\,\\|\\, \\Omega_{2}\\right)`;
  const n = (v: number) => v.toLocaleString('en-US').replace(/,/g, '{,}');
  const t = (s: string) => `\\text{${s}}`;
  const lines: [string, number][] = [[`${D} = \\infty`, 28], [t(meas.name + ' is infinite whenever'), 21]];
  if (inf1 && inf2) lines.push([t('one or both systems have types'), 21], [t('that do not appear in the other.'), 21]);
  else lines.push([inf1 ? `\\Omega_{1}${t(' has types that do not appear in ')}\\Omega_{2}${t('.')}` : `\\Omega_{2}${t(' has types that do not appear in ')}\\Omega_{1}${t('.')}`, 21]);
  const here = inf1 && inf2 ? `${t('Here ')}\\Omega_{1}${t(' has ' )}${n(n1)}${t(' such types and ')}\\Omega_{2}${t(' has ')}${n(n2)}${t('.')}`
    : inf1 ? `${t('Here ')}\\Omega_{1}${t(' has ')}${n(n1)}${t(' such types.')}` : `${t('Here ')}\\Omega_{2}${t(' has ')}${n(n2)}${t(' such types.')}`;
  // Peter 2026-12-31: emphatic. Nearly every real comparison has exclusive types (all 20 examples do: 12% to 97% of types)
  if (meas.asymmetric) lines.push([t('(It depends on which system comes first.)'), 18]);
  lines.push(['', 6], ['\\textbf{This is almost always the case for real systems.}', 22]);
  lines.push(['', 12], [here, 21], ['', 12], [t('The map shows every type.'), 18], [t(`The exclusive types sit in the shaded patch${inf1 && inf2 ? 'es' : ''};`), 18], [t('the contours are for the types found in both systems.'), 18]);
  const gap = (sz: number) => sz * 1.7;
  const hTot = lines.reduce((a, [, sz]) => a + gap(sz), 0);
  const burstH = 120;
  let y = (yTop + yBottom) / 2 - (hTot + burstH) / 2;
  const o: string[] = [];
  // a comic-book burst: the divergence has blown up
  {
    const bx = x, by = y + burstH / 2 - 6;
    o.push(...burst(bx, by, 96));
    y += burstH;
  }
  for (const [l, sz] of lines) { y += gap(sz); if (l) o.push(tex(l, x, y, { size: sz, anchor: 'middle', color: l.startsWith('\\textbf') ? COLORS.ink : COLORS.note })); }
  return o;
}

/** The explosion emoji (💥), centred at (bx, by), size in px (Peter, 2026-12-31: the emoji itself, not a drawn burst). */
function burst(bx: number, by: number, size: number): string[] {
  return [`<text x="${bx.toFixed(1)}" y="${(by + 0.36 * size).toFixed(1)}" font-size="${size}" text-anchor="middle" font-family="Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif">💥</text>`];
}

/** The page y of the diamond's top point (depth 0, 0). */
const top0Of = (Y: (a: number, b: number) => number) => Y(0, 0);

/** Marks for the lines of exclusive types (on the p = 0 lines) that make D infinite: a rounded patch under each line,
 *  a leader to "types exclusive to Ω1" (Ω2) and a small burst. Returns what goes under the cells and over them. */
function exclusiveMarks(style: 'patch' | 'none', which: [boolean, boolean], m: Mixed, d1: Float64Array, d2: Float64Array, axis: AxisMap,
  L: number, s: number, X: (a: number, b: number) => number, Y: (a: number, b: number) => number): { under: string[]; over: string[]; leftY?: number; rightY?: number; rightX?: number } {
  const under: string[] = [], over: string[] = [];
  let leftY: number | undefined, rightY: number | undefined, rightX: number | undefined;
  const Z = axis.zeroD;
  if (style === 'none' || Z === undefined) return { under, over };
  const cellOut = (Math.floor(Z / L) + 1) * L;          // outer edge of the cells on the zero line, in depth
  for (const side of [0, 1] as const) {
    // side 0: types only in Ω1 (p2 = 0), left; side 1: only in Ω2 (p1 = 0), right. Only the sides that make D infinite.
    if (!which[side]) continue;
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < m.types.length; k++) {
      if (!m.presence[side][k] || m.presence[1 - side][k]) continue;
      const d = side === 0 ? d1[k] : d2[k];
      if (d < lo) lo = d; if (d > hi) hi = d;
    }
    if (!(hi >= lo)) continue;
    lo = Math.floor(lo / L) * L; hi = (Math.floor(hi / L) + 1) * L;   // whole cells
    const pt = (dAlong: number, dOut: number) => (side === 0 ? [X(dAlong, dOut), Y(dAlong, dOut)] : [X(dOut, dAlong), Y(dOut, dAlong)]);
    {
      const r = 1.5 * L * s;   // a margin of about one cell on each side of the line of cells (Peter, 2026-12-31)
      const A = side === 0 ? pt(lo + L / 2, cellOut - L / 2) : pt(hi - L / 2, cellOut - L / 2);
      const B = side === 0 ? pt(hi - L / 2, cellOut - L / 2) : pt(lo + L / 2, cellOut - L / 2);
      under.push(`<line x1="${A[0].toFixed(2)}" y1="${A[1].toFixed(2)}" x2="${B[0].toFixed(2)}" y2="${B[1].toFixed(2)}" stroke="${COLORS.mark}" stroke-width="${(2 * r).toFixed(1)}" stroke-linecap="round" stroke-opacity="0.85"/>`);
      // leader out to the side: level, from the patch's outer edge, across the band and the map's edge, to bold words in
      // the margin, at a height midway between two of that edge's tick labels (in the infinite case the exclusive types
      // have no labels of their own, so the band outside the patch is clear)
      const dir = side === 0 ? -1 : 1;
      const top = side === 0 ? A : B, bot = side === 0 ? B : A;          // upper and lower ends of the patch's centre line
      const tickYs = axis.ticks.filter(t => t.d <= axis.maxD).map(t => Y(t.d, axis.maxD)).sort((p, q) => p - q);
      let y = top[1] + 0.25 * (bot[1] - top[1]);
      for (let i = 0; i + 1 < tickYs.length; i++) if (y >= tickYs[i] && y <= tickYs[i + 1]) { y = (tickYs[i] + tickYs[i + 1]) / 2; break; }
      y = Math.min(Math.max(y, top[1]), bot[1]);
      const xc = top[0] + (y - top[1]) * (bot[0] - top[0]) / (bot[1] - top[1]);   // centre line at this height
      const x0 = xc + dir * r * SQRT2;                                           // the patch's outer edge, level with it
      const depth = (y - top0Of(Y)) * SQRT2 / s - axis.maxD;
      const xEdge = side === 0 ? X(depth, axis.maxD) : X(axis.maxD, depth);
      const x1 = xEdge + dir * 14;
      // from the words, up and in at just under 45° (40°) to where it meets the patch's outer edge (Peter, 2026-12-31)
      const th = 40 * Math.PI / 180, tt = Math.abs(x0 - x1) / (Math.cos(th) + Math.sin(th));
      const xe = x1 - dir * tt * Math.cos(th), ye = y - tt * Math.sin(th);
      over.push(`<line x1="${x1.toFixed(1)}" y1="${y.toFixed(1)}" x2="${xe.toFixed(1)}" y2="${ye.toFixed(1)}" stroke="${COLORS.ink}" stroke-width="1"/>`);
      over.push(tex(`\\textbf{types exclusive to }\\boldsymbol{\\Omega}_{\\boldsymbol{${side + 1}}}`, x1 + dir * 5, y + XMID * 18, { size: 18, anchor: side === 0 ? 'end' : 'start' }));
      // a little explosion at the outer end of the words (they are about 180 px wide at 18 pt)
      over.push(...burst(x1 + dir * (5 + 180 + 22), y - 1, 30));
      if (side === 0) leftY = y; else { rightY = y; rightX = x1 + 5 + 180 + 22 + 18; }
    }
  }
  return { under, over, leftY, rightY, rightX };
}

/** Presentation ranks: each block of tied ranks among types present in the system is replaced by a random
 *  permutation of the ranks it spans (e.g. 40 types tied at 120.5 get 101..140). Types absent from the system
 *  keep their shared rank, so they still form the line along the axis. Returns inverse ranks. */
function spreadTies(ranks: ArrayLike<number>, counts: ArrayLike<number>, seed: number): Float64Array {
  const n = ranks.length, out = new Float64Array(n);
  const groups = new Map<number, number[]>();
  for (let k = 0; k < n; k++) {
    out[k] = 1 / ranks[k];
    if (counts[k] > 0) { const g = groups.get(ranks[k]); if (g) g.push(k); else groups.set(ranks[k], [k]); }
  }
  let s = seed >>> 0 || 1;
  const rand = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (const [r, g] of [...groups].sort((a, b) => a[0] - b[0])) {
    if (g.length < 2) continue;
    const lo = r - (g.length - 1) / 2;
    const slots = g.map((_, i) => lo + i);
    for (let i = slots.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [slots[i], slots[j]] = [slots[j], slots[i]]; }
    g.forEach((k, i) => { out[k] = 1 / slots[i]; });
  }
  return out;
}

/** Max of a long array (spread syntax overflows the stack past ~10^5 elements). */
function arrMax(a: ArrayLike<number>): number { let m = -Infinity; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; }

/** Height of the middle of lowercase letters (a, c, e) above the baseline, in em: half the x-height (0.43 em). */
const XMID = 0.215;

/** Solid triangle marking a type found in only one system: tip at (x, y), pointing left (dir -1) or right (1).
 *  Drawn as a path so both directions are the same shape (the font glyphs are not). */
function triangle(x: number, y: number, dir: number, fill: string): string {
  return `<path d="M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x - dir * 7).toFixed(1)} ${(y - 4.2).toFixed(1)} L ${(x - dir * 7).toFixed(1)} ${(y + 4.2).toFixed(1)} Z" fill="${fill}"/>`;
}
