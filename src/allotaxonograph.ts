// Allotaxonograph: map (binned diamond histogram with contours and labels)
// plus list (ranked per-type contributions), rendered to standalone SVG.
// Design follows figallotaxonometer9000.m (Matlab); see the port plan doc.

import { type Mixed } from './core.ts';
import { type Measure, type Result, measureById, compute, values, partnerOf, measureLabel, alphaPosition } from './measures.ts';
import { type SpreadCurve, spreadCurve } from './spread.ts';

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
  /** Spread tied ranks at random over their tie range, for the map only (rank-based measures). Default false. */
  randomizeTies?: boolean;
  seed?: number;
}

const SQRT2 = Math.SQRT2;
const COLORS = {
  // map background: one pale blue across both halves (Peter, 2026-12-21); list bars keep grey vs blue
  map: '#c3e6f3', mapGrey: '#e3e3e3',       // loadcolors.m paleblue; Matlab grey for system 1
  mapLight: '#e6f5fa', mapGreyLight: '#f2f2f2', // paler versions for the exclusive-type bands (palerblue)
  sys1: '#e3e3e3', sys2: '#c3e6f3', bar: '#c3e6f3',
  fillGrey: '#e6e6e6',                       // loadcolors.m lightgrey (0.90)
  ink: '#000000', grey: '#888888', midGrey: '#555555',
};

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

/** Superscript-aware text: '10^-2.5' -> 10 with raised exponent. */
function mathText(s: string, size: number): string {
  const m = s.match(/^(.*?)\^(.+)$/);
  if (!m) return esc(s);
  return `${esc(m[1])}<tspan dy="${-0.42 * size}" font-size="${0.72 * size}">${esc(m[2].replace('-', '−'))}</tspan>`;
}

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

export function allotaxonograph(m: Mixed, settings: Settings): string {
  const S = {
    typeName: 'type', cellLength: 1 / 15, binWidth: 0.15, nContours: 9, contourCenterGap: 0.1,
    labelFade: 0.85, topN: 40, maxLabelLength: 20, font: "'Latin Modern Roman', 'CMU Serif', 'Computer Modern', serif",
    background: 'split' as 'split' | 'blue', randomizeTies: false, seed: 1,
    ...settings,
  };
  const typePlural = S.typeNamePlural ?? S.typeName + 's';
  const alpha = settings.alpha === undefined ? 1 : S.alpha;   // callers snap (1/12 stops or a scale-equalizing peak)
  const N = m.types.length;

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
  const d1 = Float64Array.from(px1, v => axis.depth(v)), d2 = Float64Array.from(px2, v => axis.depth(v));

  // ------------------------------------------------ geometry
  const W = 1540, H = 940;
  const mapW = 840;                                  // diamond width in px
  const s = mapW / (SQRT2 * axis.maxD);              // px per log10 unit
  const cx = 500, top0 = 48;
  const X = (a: number, b: number) => cx + (a - b) * s / SQRT2;
  const Y = (a: number, b: number) => top0 + (a + b) * s / SQRT2;
  const P = (a: number, b: number) => `${X(a, b).toFixed(2)},${Y(a, b).toFixed(2)}`;
  const D = axis.maxD;

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(S.font)}">`);
  out.push(`<rect width="${W}" height="${H}" fill="white"/>`);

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
    out.push(`<line x1="${X(t.d, 0)}" y1="${Y(t.d, 0)}" x2="${X(t.d, D)}" y2="${Y(t.d, D)}" stroke="#9a9a9a" stroke-width="0.5" stroke-dasharray="1.5 2.5"/>`);
    out.push(`<line x1="${X(0, t.d)}" y1="${Y(0, t.d)}" x2="${X(D, t.d)}" y2="${Y(D, t.d)}" stroke="#9a9a9a" stroke-width="0.5" stroke-dasharray="1.5 2.5"/>`);
  }
  out.push('</g>');

  // ------------------------------------------------ contours
  out.push('<g clip-path="url(#mapclip)">', ...contourPaths(meas, axis, alpha, S.nContours, S.contourCenterGap, X, Y), '</g>');

  // center line
  const cEnd = Z === undefined ? D : axis.nonzeroMaxD;   // the centre line stops where the exclusive bands begin
  out.push(`<line x1="${X(0, 0)}" y1="${Y(0, 0)}" x2="${X(cEnd, cEnd)}" y2="${Y(cEnd, cEnd)}" stroke="#333" stroke-width="0.6"/>`);

  // ------------------------------------------------ histogram cells (squares in log space, drawn as diamonds)
  const L = S.cellLength;
  const cells = new Map<string, { i: number; j: number; n: number; members: number[] }>();
  for (let k = 0; k < N; k++) {
    const i = Math.floor(d1[k] / L), j = Math.floor(d2[k] / L), key = i + ',' + j;
    const c = cells.get(key); if (c) { c.n++; c.members.push(k); } else cells.set(key, { i, j, n: 1, members: [k] });
  }
  let maxCount = 1; for (const c of cells.values()) maxCount = Math.max(maxCount, c.n);
  const maxLog = Math.max(5, Math.ceil(Math.log10(maxCount)));
  for (const c of [...cells.values()].sort((a, b) => a.n - b.n)) {
    const a = c.i * L, b = c.j * L;
    out.push(`<polygon class="cell" data-members="${c.members.join(' ')}" points="${P(a, b)} ${P(a + L, b)} ${P(a + L, b + L)} ${P(a, b + L)}" fill="${cellColor(c.n, maxLog)}" stroke="${shade(cellColor(c.n, maxLog), 0.7)}" stroke-width="0.6"/>`);
  }

  // outline
  out.push(`<polygon points="${outline}" fill="none" stroke="#444" stroke-width="0.8"/>`);

  // ------------------------------------------------ labels along the diamond (Matlab: max contribution per rotated bin, each side)
  const el = div.elements;
  const yrot = (k: number) => (d1[k] + d2[k]) / SQRT2;
  const maxEl = arrMax(el);
  const bins = new Map<number, { left: number; right: number }>();
  for (let k = 0; k < N; k++) {
    if (el[k] <= 0) continue;
    const b = Math.floor(yrot(k) / S.binWidth);
    const e = bins.get(b) ?? { left: -1, right: -1 };
    if (d1[k] < d2[k] || (d1[k] === d2[k] && x1[k] > x2[k])) { if (e.left < 0 || el[k] > el[e.left]) e.left = k; }
    else if (e.right < 0 || el[k] > el[e.right]) e.right = k;
    bins.set(b, e);
  }
  const trunc = (w: string) => (w.length > S.maxLabelLength ? w.slice(0, S.maxLabelLength - 6) + '...' + w.slice(-3) : w);
  for (const [b, e] of bins) {
    const yc = top0 + (b + 0.5) * S.binWidth * s;
    for (const [k, side] of [[e.left, -1], [e.right, 1]] as const) {
      if (k < 0) continue;
      // Matlab: grey level (1 - delta / max delta)(1 - 0.35); here the lightest labels go further, to 0.85, so
      // labels of types that barely contribute (often the bottom ones) fade out
      const grey = Math.round(255 * (1 - el[k] / maxEl) * S.labelFade);
      const fill = `rgb(${grey},${grey},${grey})`;
      const px = X(d1[k], d2[k]), excl = !m.presence[side < 0 ? 1 : 0][k];
      if (excl) out.push(triangle(px + side * 13, yc, side, fill));
      out.push(`<text class="label" data-k="${k}" x="${(px + side * (excl ? 16 : 7)).toFixed(1)}" y="${(yc + 5).toFixed(1)}" font-size="15" text-anchor="${side < 0 ? 'end' : 'start'}" fill="${fill}">${esc(trunc(m.types[k]))}</text>`);
    }
  }

  // ------------------------------------------------ axes: ticks and titles along the two lower edges
  const axisWord = axis.kind === 'rank' ? 'Rank' : 'Probability';
  const axisSym = axis.kind === 'rank' ? 'r' : 'p';
  for (const t of axis.ticks) {
    if (t.d > D) continue;
    // left lower edge: d2 = D, d1 = t.d ; right lower edge: d1 = D, d2 = t.d
    out.push(`<text x="${X(t.d, D) - 10}" y="${Y(t.d, D) + 4}" font-size="14" text-anchor="end">${mathText(t.label, 14)}</text>`);
    out.push(`<text x="${X(D, t.d) + 10}" y="${Y(D, t.d) + 4}" font-size="14" text-anchor="start">${mathText(t.label, 14)}</text>`);
  }
  const midL = [X(D * 0.62, D) - 62, Y(D * 0.62, D) + 62], midR = [X(D, D * 0.62) + 62, Y(D, D * 0.62) + 62];
  out.push(`<text transform="translate(${midL[0]},${midL[1]}) rotate(45)" font-size="18" text-anchor="middle"><tspan x="0">${axisWord} <tspan font-style="italic">${axisSym}</tspan></tspan><tspan x="0" dy="22">for</tspan><tspan x="0" dy="22">${esc(S.system1Name)}</tspan></text>`);
  out.push(`<text transform="translate(${midR[0]},${midR[1]}) rotate(-45)" font-size="18" text-anchor="middle"><tspan x="0">${axisWord} <tspan font-style="italic">${axisSym}</tspan></tspan><tspan x="0" dy="22">for</tspan><tspan x="0" dy="22">${esc(S.system2Name)}</tspan></text>`);

  // titles
  // "Ω1: A  versus  Ω2: B", with "versus" centred over the top point of the diamond
  out.push(`<text x="${cx}" y="${top0 - 14}" font-size="19" text-anchor="middle">versus</text>`);
  out.push(`<text x="${cx - 40}" y="${top0 - 14}" font-size="19" text-anchor="end">Ω<tspan dy="5" font-size="13">1</tspan><tspan dy="-5">: ${esc(S.system1Name)}</tspan></text>`);
  out.push(`<text x="${cx + 40}" y="${top0 - 14}" font-size="19" text-anchor="start">Ω<tspan dy="5" font-size="13">2</tspan><tspan dy="-5">: ${esc(S.system2Name)}</tspan></text>`);

  // instrument, alpha dial, divergence
  out.push(...instrumentBlock(meas, alpha, div.D, 18, top0 + 30, spread ? spread.peaks : []));

  // spread plot (top right of the diamond, where the Matlab had its contour inset)
  if (spread) out.push(...spreadPlot(spread, alpha, meas.alphaRange?.[1] ?? Infinity, cx + 175, top0 + 46, 300, 120));

  // counts legend
  out.push(...countLegend(22, H - 330, maxLog));

  // balances
  out.push(...balances(m, cx + 400, H - 70, typePlural));

  // ------------------------------------------------ list
  out.push(...contributionList(m, div, x1, x2, S.topN, 1240, 20, trunc, S.background === 'split'));

  out.push('</svg>');
  return out.join('\n');
}

// ---------------------------------------------------------------- contours

function contourPaths(meas: Measure, axis: AxisMap, alpha: number, n: number, gap: number,
  X: (a: number, b: number) => number, Y: (a: number, b: number) => number): string[] {
  const turb = meas.id === 'rtd' || meas.id === 'ptd';
  const a = alpha;
  const D = axis.maxD, out: string[] = [];
  if (meas.ratioOnly || (turb && alpha === 0)) {
    // contours x1/x2 = const: straight lines parallel to the centre line (vertical on the page), spaced so they
    // split the nonzero part of each bottom axis into n + 1 equal pieces. For probabilities each then runs
    // straight to the corner where both values are 0 (as in the PTD paper's alpha = 0 figures).
    const style = 'fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="0.6"';
    const z = axis.nonzeroMaxD, Z = axis.zeroD;
    for (let k = 1; k <= n; k++) {
      const c = (k / (n + 1)) * z;
      for (const side of [0, 1]) {
        const pt = (u: number, v: number) => (side === 0 ? `${X(u, v).toFixed(2)},${Y(u, v).toFixed(2)}` : `${X(v, u).toFixed(2)},${Y(v, u).toFixed(2)}`);
        const pts = [pt(0, c), pt(z - c, z)];
        if (Z !== undefined) pts.push(pt(Z, Z));
        out.push(`<polyline points="${pts.join(' ')}" ${style}/>`);
      }
    }
    return out;
  }
  const xBottom = axis.value(D); // other system's value along the bottom axis (rank max, or p = 0)
  const style = 'fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="0.6"';
  const dotted = 'fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="0.8" stroke-dasharray="1 3"';

  for (let k = 1; k <= n; k++) {
    // level fixed where the contour meets the bottom axis: evenly spaced along its nonzero part
    const dk = (k / (n + 1)) * axis.nonzeroMaxD;
    const T = meas.term(axis.value(dk), xBottom, a);
    for (const side of [0, 1]) {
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
      if (turb && a === Infinity) {
        // max(x1, x2) = T: free value fixed at T, partner anywhere below it
        const dF = axis.depth(T);
        for (let t = 0; t <= 200; t++) { const dp = dF + (D - dF) * t / 200; push('solid', pt(dF, dp)); }
      } else {
        const steps = 700;
        for (let t = 0; t <= steps; t++) {
          const dF = (t / steps) * axis.nonzeroMaxD;
          const xF = axis.value(dF);
          const xP = partnerOf(meas, xF, T, a, true);
          if (!(xP >= 0)) continue;
          const dP = axis.depth(xP);
          if (dP > D) continue;
          const inBand = axis.kind === 'probability' && xP > 0 && dP > axis.nonzeroMaxD;
          push(inBand ? 'dots' : 'solid', pt(dF, dP));
        }
        if (axis.kind === 'probability' && a > 0) {
          // where the partner reaches p = 0 the contour runs straight across the zero zone to the axis
          const xF0 = zeroCrossing(meas, T, a);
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

/** Render the formula markup: v1, v2 -> italic v with subscripts; ^{..} -> superscript. */
function formulaSvg(src: string, v: string): string {
  const sub = (t: string) => `<tspan font-size="11" dy="4">${t}</tspan><tspan dy="-4">\u200b</tspan>`;
  const sup = (t: string) => `<tspan font-size="11" dy="-7">${esc(t)}</tspan><tspan dy="7">\u200b</tspan>`;
  let out = '', i = 0;
  while (i < src.length) {
    if (src.startsWith('v1', i) || src.startsWith('v2', i)) { out += `<tspan font-style="italic">${v}</tspan>${sub('τ,' + src[i + 1])}`; i += 2; }
    else if (src.startsWith('^{', i)) { let j = i + 2, depth = 1; while (j < src.length && depth) { if (src[j] === '{') depth++; if (src[j] === '}') depth--; j++; } out += sup(src.slice(i + 2, j - 1)); i = j; }
    else { out += esc(src[i]); i++; }
  }
  return out;
}

/** Positions on the alpha scale of figallotaxonometer9000.m: t = atan(alpha) / (pi/2), so 0 -> 0, 1 -> 1/2, infinity -> 1. */
const ALPHA_MARKS = [0, 1 / 4, 1 / 2, 3 / 4, 1, 3 / 2, 2, 3, 5, Infinity];
export const DIAL = { width: 300 };

const PEAK_COLOR = '#2b67c6';
/** 'α∗' for a single peak, 'α∗,k' when there are several (the paper's notation), as SVG tspans. */
function starName(k: number, n: number, size: number): string {
  return `α<tspan font-size="${size}" dy="${size * 0.35}">∗${n > 1 ? ',' + (k + 1) : ''}</tspan><tspan dy="${-size * 0.35}">\u200b</tspan>`;
}

function instrumentBlock(meas: Measure, alpha: number, Dval: number, x: number, y: number, peaks: { alpha: number }[]): string[] {
  const o: string[] = [];
  const a = alphaLabel(alpha);
  o.push(`<text x="${x}" y="${y}" font-size="16" fill="${COLORS.grey}">Instrument: <tspan font-weight="bold">${esc(meas.name)}</tspan>${esc(measureLabel(meas, alphaLabel).slice(meas.name.length))}</text>`);
  if (meas.tunable) {
    const top = meas.alphaRange?.[1] ?? Infinity, tMax = alphaPosition(top);
    const w = DIAL.width, yy = y + 52;
    const xp = (v: number) => x + (alphaPosition(v) / tMax) * w;
    o.push(`<g class="dial" data-role="dial" data-x0="${x}" data-w="${w}" data-tmax="${tMax}" data-y="${yy}">`);
    o.push(`<rect class="dial-hit" x="${x - 10}" y="${yy - 40}" width="${w + 20}" height="66" fill="transparent"/>`);
    const bot = meas.alphaRange?.[0] ?? 0;
    o.push(`<line x1="${xp(bot)}" y1="${yy}" x2="${x + w}" y2="${yy}" stroke="#333" stroke-width="0.8"/>`);
    if (bot > 0) o.push(`<line x1="${x}" y1="${yy}" x2="${xp(bot)}" y2="${yy}" stroke="#bbb" stroke-width="0.8" stroke-dasharray="2 2"/>`);
    for (const v of ALPHA_MARKS.filter(v => v <= top)) {
      o.push(`<line x1="${xp(v)}" y1="${yy - 4}" x2="${xp(v)}" y2="${yy + 4}" stroke="#333" stroke-width="0.8"/>`);
      o.push(`<text x="${xp(v)}" y="${yy + 20}" font-size="12" text-anchor="middle">${alphaLabel(v)}</text>`);
    }
    peaks.forEach((pk, k) => {
      const px = xp(pk.alpha);
      o.push(`<path d="M ${px - 4.5} ${yy + 33} L ${px + 4.5} ${yy + 33} L ${px} ${yy + 26} Z" fill="${PEAK_COLOR}"/>`);
      o.push(`<text x="${px}" y="${yy + 47}" font-size="12" text-anchor="middle" fill="${PEAK_COLOR}">${starName(k, peaks.length, 9)}</text>`);
    });
    const ax = xp(Math.min(alpha, top));
    const at = peaks.findIndex(pk => Math.abs(pk.alpha - alpha) < 1e-9);
    o.push(`<path d="M ${ax - 6} ${yy - 14} L ${ax + 6} ${yy - 14} L ${ax} ${yy - 5} Z" fill="#000"/>`);
    o.push(`<text x="${ax}" y="${yy - 19}" font-size="15" text-anchor="middle">α=${at >= 0 ? starName(at, peaks.length, 11) + '=' : ''}${a}</text>`);
    o.push('</g>');
  }
  const v = meas.basis === 'rank' ? 'r' : 'p';
  const sym = meas.tunable ? `<tspan font-size="11" dy="-8">${esc(meas.symbol)}</tspan><tspan font-size="11" dy="13" dx="-7">${a}</tspan><tspan dy="-5">\u200b</tspan>`
    : `<tspan font-size="11" dy="-8">${esc(meas.symbol)}</tspan><tspan dy="8">\u200b</tspan>`;
  o.push(`<text x="${x}" y="${y + 120}" font-size="17" fill="${COLORS.grey}"><tspan font-style="italic">D</tspan>${sym}(Ω<tspan font-size="11" dy="4">1</tspan><tspan dy="-4"> ‖ Ω</tspan><tspan font-size="11" dy="4">2</tspan><tspan dy="-4">) = ${Dval.toFixed(3)}</tspan></text>`);
  o.push(`<text x="${x}" y="${y + 150}" font-size="16" fill="${COLORS.grey}">∝ Σ<tspan font-size="10" dy="4">τ</tspan><tspan dy="-4"> </tspan>${formulaSvg(meas.formula(a), meas.basis === 'rank' ? 'r⁻¹' : 'p')}</text>`);
  return o;
}

/** Variance of the top-K types' positions along their contour against alpha, on the arctan alpha scale, with the current alpha marked. */
function spreadPlot(sp: SpreadCurve, alpha: number, top: number, x: number, y: number, w: number, h: number): string[] {
  const o: string[] = [];
  const tMax = alphaPosition(top);
  const px = (a: number) => x + (alphaPosition(Math.min(a, top)) / tMax) * w;
  const pts = sp.alphas.map((a, i) => [a, sp.variance[i]]).filter(([, v]) => Number.isFinite(v));
  if (top === Infinity && sp.varianceInfinity !== null && Number.isFinite(sp.varianceInfinity)) pts.push([Infinity, sp.varianceInfinity]);
  const yMax = niceMax(Math.max(...pts.map(p => p[1])));
  const py = (v: number) => y + h - (v / yMax) * h;
  o.push(`<g class="dial" data-role="spread" data-x0="${x}" data-w="${w}" data-tmax="${tMax}">`);
  o.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="white" stroke="#999" stroke-width="0.6"/>`);
  if (pts.length) {
    const line = pts.map(([a, v]) => `${px(a).toFixed(1)},${py(v).toFixed(1)}`).join(' ');
    o.push(`<polygon points="${px(pts[0][0]).toFixed(1)},${y + h} ${line} ${px(pts.at(-1)![0]).toFixed(1)},${y + h}" fill="${COLORS.fillGrey}"/>`);
    o.push(`<polyline points="${line}" fill="none" stroke="#333" stroke-width="1.3"/>`);
  }
  for (const t of ALPHA_MARKS.filter(v => v <= top)) {
    o.push(`<line x1="${px(t)}" y1="${y + h}" x2="${px(t)}" y2="${y + h + 4}" stroke="#333" stroke-width="0.7"/>`);
    o.push(`<text x="${px(t)}" y="${y + h + 16}" font-size="11" text-anchor="middle">${alphaLabel(t)}</text>`);
  }
  for (const t of [0, yMax / 2, yMax]) o.push(`<text x="${x - 4}" y="${py(t) + 4}" font-size="10" text-anchor="end">${+t.toPrecision(2)}</text>`);
  sp.peaks.forEach((pk, k) => {
    o.push(`<circle cx="${px(pk.alpha)}" cy="${py(pk.variance)}" r="3" fill="${PEAK_COLOR}"/>`);
    o.push(`<text x="${px(pk.alpha) + 5}" y="${py(pk.variance) - 5}" font-size="12" fill="${PEAK_COLOR}">${starName(k, sp.peaks.length, 9)}</text>`);
  });
  const cur = alpha === Infinity ? sp.varianceInfinity : interp(sp.alphas, sp.variance, alpha);
  if (alpha <= top) {
    o.push(`<line x1="${px(alpha)}" y1="${y}" x2="${px(alpha)}" y2="${y + h}" stroke="#000" stroke-width="0.8" stroke-opacity="0.6"/>`);
    if (cur !== null && Number.isFinite(cur)) o.push(`<circle cx="${px(alpha)}" cy="${py(cur)}" r="4" fill="#000"/>`);
  }
  o.push(`<text x="${x + w / 2}" y="${y - 9}" font-size="16" text-anchor="middle" fill="${COLORS.grey}">Variance of top-${sp.K} positions along contours</text>`);
  o.push(`<text x="${x + w / 2}" y="${y + h + 32}" font-size="13" text-anchor="middle">α</text>`);
  o.push('</g>');
  return o;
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
    o.push(`<text x="${x + w + 8}" y="${yy + 5}" font-size="14">${commas(Math.pow(10, k))}</text>`);
  }
  o.push(`<text x="${x}" y="${y + h + 28}" font-size="14">Counts per cell</text>`);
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
  const o: string[] = [`<text x="${x}" y="${y - 12}" font-size="13" fill="${COLORS.midGrey}" text-anchor="middle">Balances:</text>`];
  const half = 60;
  rows.forEach(([lab, a, b], i) => {
    const yy = y + i * 22;
    o.push(`<rect x="${x - a * half}" y="${yy - 13}" width="${a * half}" height="17" fill="${COLORS.sys1}"/>`);
    o.push(`<rect x="${x}" y="${yy - 13}" width="${b * half}" height="17" fill="${COLORS.sys2}"/>`);
    o.push(`<text x="${x - half - 4}" y="${yy}" font-size="13" text-anchor="end" fill="${COLORS.midGrey}">${(100 * a).toFixed(1)}%</text>`);
    o.push(`<text x="${x}" y="${yy}" font-size="13" text-anchor="middle" fill="${COLORS.midGrey}">${esc(lab)}</text>`);
    o.push(`<text x="${x + half + 4}" y="${yy}" font-size="13" fill="${COLORS.midGrey}">${(100 * b).toFixed(1)}%</text>`);
  });
  return o;
}

function contributionList(m: Mixed, div: Result, x1: ArrayLike<number>, x2: ArrayLike<number>, topN: number,
  axisX: number, y0: number, trunc: (s: string) => string, split: boolean): string[] {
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
  o.push(`<text x="${axisX}" y="${y0 + 10}" font-size="19" text-anchor="middle">Divergence contribution <tspan font-style="italic">δD</tspan>${e === 0 ? ' (%)' : ` (×10<tspan dy="-7" font-size="12">${e < 0 ? '−' : ''}${Math.abs(e)}</tspan><tspan dy="7">%)</tspan>`}</text>`);
  o.push(`<line x1="${axisX - halfW}" y1="${y0 + 46}" x2="${axisX + halfW}" y2="${y0 + 46}" stroke="#000" stroke-width="0.8"/>`);
  for (let t = -ext; t <= ext + 1e-9; t += step) {
    const xx = axisX + t * unit * scale;
    o.push(`<line x1="${xx}" y1="${y0 + 46}" x2="${xx}" y2="${y0 + 51}" stroke="#000" stroke-width="0.8"/>`);
    o.push(`<text x="${xx}" y="${y0 + 40}" font-size="13" text-anchor="middle">${+Math.abs(t).toFixed(1)}</text>`);
  }
  const r = (v: number) => (Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { maximumFractionDigits: 1 }));
  rows.forEach((k, i) => {
    const y = yTop + i * rowH;
    const w = pct(div.elements[k]) * scale;
    const left = x1[k] > x2[k];
    const excl = !m.presence[left ? 1 : 0][k];
    const name = esc(trunc(m.types[k]));
    const pair = `${r(m.ranks[0][k])}⇌${r(m.ranks[1][k])}`;
    o.push(`<g class="row" data-k="${k}">`);
    o.push(`<rect class="hit" x="${axisX - 252}" y="${y - 16}" width="504" height="${rowH + 1}" fill="transparent"/>`);
    o.push(`<rect x="${left ? axisX - w : axisX}" y="${y - 14}" width="${w}" height="17" fill="${split && left ? COLORS.sys1 : COLORS.bar}"/>`);
    if (left) {
      if (excl) o.push(triangle(axisX - 11, y - 5, -1, '#000'));
      o.push(`<text x="${axisX - (excl ? 14 : 3)}" y="${y}" font-size="15" text-anchor="end">${name}</text>`);
      o.push(`<text x="${axisX + 3}" y="${y}" font-size="15" fill="${COLORS.grey}">${pair}</text>`);
    } else {
      if (excl) o.push(triangle(axisX + 11, y - 5, 1, '#000'));
      o.push(`<text x="${axisX + (excl ? 14 : 3)}" y="${y}" font-size="15">${name}</text>`);
      o.push(`<text x="${axisX - 3}" y="${y}" font-size="15" text-anchor="end" fill="${COLORS.grey}">${pair}</text>`);
    }
    o.push('</g>');
  });
  return o;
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

/** Solid triangle marking a type found in only one system: tip at (x, y), pointing left (dir -1) or right (1).
 *  Drawn as a path so both directions are the same shape (the font glyphs are not). */
function triangle(x: number, y: number, dir: number, fill: string): string {
  return `<path d="M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x - dir * 7).toFixed(1)} ${(y - 4.2).toFixed(1)} L ${(x - dir * 7).toFixed(1)} ${(y + 4.2).toFixed(1)} Z" fill="${fill}"/>`;
}
