// Allotaxonograph: map (binned diamond histogram with contours and labels)
// plus list (ranked per-type contributions), rendered to standalone SVG.
// Design follows figallotaxonometer9000.m (Matlab); see the port plan doc.

import { type Mixed, type Divergence, rtd, ptd, snapAlpha } from './core.ts';
import { turbulenceTerm, turbulencePartner } from './contours.ts';

export type Instrument = 'rtd' | 'ptd';

export interface Settings {
  instrument: Instrument;
  alpha: number;
  system1Name: string;
  system2Name: string;
  typeName?: string;          // singular, e.g. 'name'
  typeNamePlural?: string;
  cellLength?: number;        // log10 side of histogram cells (Matlab: 1/15)
  binWidth?: number;          // rotated log10 height of label bins (Matlab: 0.15)
  nContours?: number;         // lines per side; they split each bottom axis evenly (Peter: 9)
  contourCenterGap?: number;  // contours stop this far (rotated log10) from the center line (Matlab: 0.1)
  min2zero?: number;          // log10 gap from smallest nonzero p to the zero line (Matlab: 0.75)
  topN?: number;              // rows in the list (Matlab: 40)
  maxLabelLength?: number;    // truncate labels (Matlab: 20)
  font?: string;
}

const SQRT2 = Math.SQRT2;
const COLORS = {
  // map background: one pale blue across both halves (Peter, 2026-12-21); list bars keep grey vs blue
  map: '#c3e6f3', mapLight: '#e6f5fa',      // loadcolors.m paleblue, palerblue
  sys1: '#e3e3e3', sys2: '#c3e6f3',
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
  for (let u = Math.floor(top * 2) / 2; u >= lp - 1e-9; u -= 0.5) ticks.push({ d: top - u, label: `10^${fmtNum(u)}` });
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
    min2zero: 0.75, topN: 40, maxLabelLength: 20, font: "'Latin Modern Roman', 'CMU Serif', 'Computer Modern', serif",
    ...settings,
  };
  const typePlural = S.typeNamePlural ?? S.typeName + 's';
  const alpha = snapAlpha(S.alpha);
  const N = m.types.length;

  // values on each axis
  let axis: AxisMap, x1: Float64Array, x2: Float64Array, div: Divergence;
  if (S.instrument === 'rtd') {
    x1 = m.ranks[0].map(r => 1 / r); x2 = m.ranks[1].map(r => 1 / r);
    axis = rankAxis(Math.max(...m.ranks[0], ...m.ranks[1]));
    div = rtd(m, alpha);
  } else {
    const sum = (p: Float64Array) => p.reduce((a, b) => a + b, 0);
    const s1 = sum(m.probs[0]), s2 = sum(m.probs[1]);
    x1 = m.probs[0].map(p => p / s1); x2 = m.probs[1].map(p => p / s2);
    let pMax = 0, pMin = Infinity;
    for (let i = 0; i < N; i++) for (const p of [x1[i], x2[i]]) { if (p > pMax) pMax = p; if (p > 0 && p < pMin) pMin = p; }
    axis = probabilityAxis(pMax, pMin, S.min2zero);
    div = ptd(m, alpha);
  }
  const d1 = x1.map(v => axis.depth(v)), d2 = x2.map(v => axis.depth(v));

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

  // backgrounds: left half system 1 (grey), right half system 2 (blue)
  out.push(`<polygon points="${P(0, 0)} ${P(D, 0)} ${P(D, D)} ${P(0, D)}" fill="${COLORS.map}"/>`);
  if (axis.zeroD !== undefined) {
    // lighter bands where the other system's probability is below its smallest nonzero value
    const z = axis.nonzeroMaxD;
    out.push(`<polygon points="${P(0, z)} ${P(0, D)} ${P(z, D)} ${P(z, z)}" fill="${COLORS.mapLight}"/>`);
    out.push(`<polygon points="${P(z, 0)} ${P(D, 0)} ${P(D, z)} ${P(z, z)}" fill="${COLORS.mapLight}"/>`);
    out.push(`<polygon points="${P(z, z)} ${P(z, D)} ${P(D, D)} ${P(D, z)}" fill="white"/>`);
  }

  // grid: dotted lines of constant depth at each tick
  for (const t of axis.ticks) {
    if (t.d <= 0 || t.d >= D) continue;
    out.push(`<line x1="${X(t.d, 0)}" y1="${Y(t.d, 0)}" x2="${X(t.d, D)}" y2="${Y(t.d, D)}" stroke="#9a9a9a" stroke-width="0.5" stroke-dasharray="1.5 2.5"/>`);
    out.push(`<line x1="${X(0, t.d)}" y1="${Y(0, t.d)}" x2="${X(D, t.d)}" y2="${Y(D, t.d)}" stroke="#9a9a9a" stroke-width="0.5" stroke-dasharray="1.5 2.5"/>`);
  }

  // ------------------------------------------------ contours
  out.push(...contourPaths(axis, alpha, S.nContours, S.contourCenterGap, X, Y));

  // center line
  out.push(`<line x1="${X(0, 0)}" y1="${Y(0, 0)}" x2="${X(D, D)}" y2="${Y(D, D)}" stroke="#333" stroke-width="0.6"/>`);

  // ------------------------------------------------ histogram cells (squares in log space, drawn as diamonds)
  const L = S.cellLength;
  const cells = new Map<string, { i: number; j: number; n: number }>();
  for (let k = 0; k < N; k++) {
    const i = Math.floor(d1[k] / L), j = Math.floor(d2[k] / L), key = i + ',' + j;
    const c = cells.get(key); if (c) c.n++; else cells.set(key, { i, j, n: 1 });
  }
  let maxCount = 1; for (const c of cells.values()) maxCount = Math.max(maxCount, c.n);
  const maxLog = Math.max(5, Math.ceil(Math.log10(maxCount)));
  for (const c of [...cells.values()].sort((a, b) => a.n - b.n)) {
    const a = c.i * L, b = c.j * L;
    out.push(`<polygon points="${P(a, b)} ${P(a + L, b)} ${P(a + L, b + L)} ${P(a, b + L)}" fill="${cellColor(c.n, maxLog)}" stroke="${shade(cellColor(c.n, maxLog), 0.7)}" stroke-width="0.6"/>`);
  }

  // outline
  out.push(`<polygon points="${P(0, 0)} ${P(D, 0)} ${P(D, D)} ${P(0, D)}" fill="none" stroke="#444" stroke-width="0.8"/>`);

  // ------------------------------------------------ labels along the diamond (Matlab: max contribution per rotated bin, each side)
  const el = div.elements;
  const yrot = (k: number) => (d1[k] + d2[k]) / SQRT2;
  const maxEl = Math.max(...el);
  const bins = new Map<number, { left: number; right: number }>();
  for (let k = 0; k < N; k++) {
    if (el[k] <= 0) continue;
    const b = Math.floor(yrot(k) / S.binWidth);
    const e = bins.get(b) ?? { left: -1, right: -1 };
    if (x1[k] > x2[k]) { if (e.left < 0 || el[k] > el[e.left]) e.left = k; }
    else if (e.right < 0 || el[k] > el[e.right]) e.right = k;
    bins.set(b, e);
  }
  const trunc = (w: string) => (w.length > S.maxLabelLength ? w.slice(0, S.maxLabelLength - 6) + '...' + w.slice(-3) : w);
  for (const [b, e] of bins) {
    const yc = top0 + (b + 0.5) * S.binWidth * s;
    for (const [k, side] of [[e.left, -1], [e.right, 1]] as const) {
      if (k < 0) continue;
      const grey = Math.round(255 * (1 - el[k] / maxEl) * 0.65);
      out.push(`<text x="${(X(d1[k], d2[k]) + side * 7).toFixed(1)}" y="${(yc + 5).toFixed(1)}" font-size="15" text-anchor="${side < 0 ? 'end' : 'start'}" fill="rgb(${grey},${grey},${grey})">${esc(trunc(m.types[k]))}</text>`);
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
  out.push(`<text x="${cx - 14}" y="${top0 - 14}" font-size="19" text-anchor="end">Ω<tspan dy="5" font-size="13">1</tspan><tspan dy="-5">: ${esc(S.system1Name)}</tspan></text>`);
  out.push(`<text x="${cx + 14}" y="${top0 - 14}" font-size="19" text-anchor="start">Ω<tspan dy="5" font-size="13">2</tspan><tspan dy="-5">: ${esc(S.system2Name)}</tspan></text>`);

  // instrument, alpha dial, divergence
  out.push(...instrumentBlock(S.instrument, alpha, div.D, 18, top0 + 30));

  // counts legend
  out.push(...countLegend(22, H - 330, maxLog));

  // balances
  out.push(...balances(m, cx + 400, H - 70, typePlural));

  // ------------------------------------------------ list
  out.push(...contributionList(m, div, x1, x2, S.topN, 1240, 20, trunc));

  out.push('</svg>');
  return out.join('\n');
}

// ---------------------------------------------------------------- contours

function contourPaths(axis: AxisMap, alpha: number, n: number, gap: number,
  X: (a: number, b: number) => number, Y: (a: number, b: number) => number): string[] {
  const a = alpha === 0 && axis.kind === 'probability' ? 1e-5 : alpha; // Matlab: PTD alpha = 0 drawn as 1e-5
  const D = axis.maxD, out: string[] = [];
  const xBottom = axis.value(D); // other system's value along the bottom axis (rank max, or p = 0)
  const style = 'fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="0.6"';
  const dotted = 'fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="0.8" stroke-dasharray="1 3"';

  for (let k = 1; k <= n; k++) {
    // level fixed where the contour meets the bottom axis: evenly spaced along its nonzero part
    const dk = (k / (n + 1)) * axis.nonzeroMaxD;
    const T = turbulenceTerm(axis.value(dk), xBottom, a);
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
      if (a === Infinity) {
        // max(x1, x2) = T: free value fixed at T, partner anywhere below it
        const dF = axis.depth(T);
        for (let t = 0; t <= 200; t++) { const dp = dF + (D - dF) * t / 200; push('solid', pt(dF, dp)); }
      } else {
        const steps = 700;
        for (let t = 0; t <= steps; t++) {
          const dF = (t / steps) * axis.nonzeroMaxD;
          const xF = axis.value(dF);
          const xP = turbulencePartner(xF, T, a, true);
          if (!(xP >= 0)) continue;
          const dP = axis.depth(xP);
          if (dP > D) continue;
          const inBand = axis.kind === 'probability' && xP > 0 && dP > axis.nonzeroMaxD;
          push(inBand ? 'dots' : 'solid', pt(dF, dP));
        }
        if (axis.kind === 'probability' && a > 0) {
          // where the partner reaches p = 0 the contour runs straight across the zero zone to the axis
          const xF0 = Math.pow(Math.pow((a / (a + 1)) * T, a + 1), 1 / a);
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

function instrumentBlock(inst: Instrument, alpha: number, Dval: number, x: number, y: number): string[] {
  const o: string[] = [];
  const name = inst === 'rtd' ? 'Rank-Turbulence Divergence' : 'Probability-Turbulence Divergence';
  o.push(`<text x="${x}" y="${y}" font-size="16" fill="${COLORS.grey}">Instrument: <tspan font-weight="bold">${name}</tspan></text>`);
  // alpha dial: 0 1/4 1/2 3/4 1 3/2 2 3 5 inf, evenly spaced
  const marks = [0, 1 / 4, 1 / 2, 3 / 4, 1, 3 / 2, 2, 3, 5, Infinity];
  const labs = ['0', '1/4', '1/2', '3/4', '1', '3/2', '2', '3', '5', '∞'];
  const x0 = x, x1 = x + 282, yy = y + 52, step = (x1 - x0) / (marks.length - 1);
  o.push(`<line x1="${x0}" y1="${yy}" x2="${x1}" y2="${yy}" stroke="#333" stroke-width="0.8"/>`);
  marks.forEach((v, i) => {
    o.push(`<line x1="${x0 + i * step}" y1="${yy - 4}" x2="${x0 + i * step}" y2="${yy + 4}" stroke="#333" stroke-width="0.8"/>`);
    o.push(`<text x="${x0 + i * step}" y="${yy + 20}" font-size="12" text-anchor="middle">${labs[i]}</text>`);
  });
  // position of alpha on the dial: piecewise-linear between marks
  let pos = marks.length - 1;
  if (alpha !== Infinity) for (let i = 0; i < marks.length - 2; i++) if (alpha <= marks[i + 1]) { pos = i + (alpha - marks[i]) / (marks[i + 1] - marks[i]); break; }
  if (alpha !== Infinity && alpha > 5) pos = 8 + Math.min(0.8, Math.log10(alpha / 5));
  const ax = x0 + pos * step;
  o.push(`<path d="M ${ax - 6} ${yy - 14} L ${ax + 6} ${yy - 14} L ${ax} ${yy - 5} Z" fill="#000"/>`);
  o.push(`<text x="${ax}" y="${yy - 19}" font-size="15" text-anchor="middle"><tspan font-style="italic">α</tspan>=${alphaLabel(alpha)}</text>`);
  const sym = inst === 'rtd' ? 'R' : 'P', v = inst === 'rtd' ? 'r' : 'p';
  const a = alphaLabel(alpha);
  o.push(`<text x="${x}" y="${y + 120}" font-size="17" fill="${COLORS.grey}"><tspan font-style="italic">D</tspan><tspan font-size="11" dy="-8">${sym}</tspan><tspan font-size="11" dy="13" dx="-7">${a}</tspan><tspan dy="-5">(Ω</tspan><tspan font-size="11" dy="4">1</tspan><tspan dy="-4"> ‖ Ω</tspan><tspan font-size="11" dy="4">2</tspan><tspan dy="-4">) = ${Dval.toFixed(3)}</tspan></text>`);
  const sup = (t: string) => `<tspan font-size="11" dy="-7">${t}</tspan><tspan dy="7"></tspan>`;
  const sub = (t: string) => `<tspan font-size="11" dy="4">${t}</tspan><tspan dy="-4"></tspan>`;
  const it = (t: string) => `<tspan font-style="italic">${t}</tspan>`;
  const body = alpha === Infinity ? `max(${it(v)}${sub('τ,1')}, ${it(v)}${sub('τ,2')})`
    : alpha === 0 ? `|ln(${it(v)}${sub('τ,1')} / ${it(v)}${sub('τ,2')})|`
    : `|${it(v)}${sub('τ,1')}${sup(a)} − ${it(v)}${sub('τ,2')}${sup(a)}|${sup('1/(' + a + '+1)')}`;
  o.push(`<text x="${x}" y="${y + 150}" font-size="16" fill="${COLORS.grey}">∝ Σ${sub('τ')} ${body}</text>`);
  return o;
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

function contributionList(m: Mixed, div: Divergence, x1: ArrayLike<number>, x2: ArrayLike<number>, topN: number,
  axisX: number, y0: number, trunc: (s: string) => string): string[] {
  const o: string[] = [];
  const rows = Array.from(div.order.slice(0, topN));
  const maxV = Math.max(...rows.map(k => div.elements[k]));
  // tick spacing: nice step in units of 10^e (as a percent of the total, like the Matlab list)
  const pct = (v: number) => 100 * v;
  const maxPct = pct(maxV);
  const e = Math.floor(Math.log10(maxPct));
  const unit = Math.pow(10, e);
  const halfW = 250, scale = halfW / (Math.ceil(maxPct / unit * 1.05 * 2) / 2 * unit);
  const rowH = 19.5, yTop = y0 + 70;
  o.push(`<text x="${axisX}" y="${y0 + 10}" font-size="19" text-anchor="middle">Divergence contribution <tspan font-style="italic">δD</tspan> (×10<tspan dy="-7" font-size="12">${e === 0 ? '0' : '−' + Math.abs(e)}</tspan><tspan dy="7">%)</tspan></text>`.replace('−-', '−'));
  o.push(`<line x1="${axisX - halfW}" y1="${y0 + 46}" x2="${axisX + halfW}" y2="${y0 + 46}" stroke="#000" stroke-width="0.8"/>`);
  const maxTick = Math.floor(halfW / scale / unit);
  const tickStep = maxTick > 6 ? 2 : 1;
  for (let t = -maxTick; t <= maxTick; t += tickStep) {
    const xx = axisX + t * unit * scale;
    o.push(`<line x1="${xx}" y1="${y0 + 46}" x2="${xx}" y2="${y0 + 51}" stroke="#000" stroke-width="0.8"/>`);
    o.push(`<text x="${xx}" y="${y0 + 40}" font-size="13" text-anchor="middle">${Math.abs(t)}</text>`);
  }
  const r = (v: number) => (Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { maximumFractionDigits: 1 }));
  rows.forEach((k, i) => {
    const y = yTop + i * rowH;
    const w = pct(div.elements[k]) * scale;
    const left = x1[k] > x2[k];
    const excl = (m.presence[0][k] && !m.presence[1][k]) ? '◂' : (m.presence[1][k] && !m.presence[0][k]) ? '▸' : '';
    const name = esc(trunc(m.types[k]));
    const pair = `${r(m.ranks[0][k])}⇌${r(m.ranks[1][k])}`;
    o.push(`<rect x="${left ? axisX - w : axisX}" y="${y - 14}" width="${w}" height="17" fill="${left ? COLORS.sys1 : COLORS.sys2}"/>`);
    if (left) {
      o.push(`<text x="${axisX - 3}" y="${y}" font-size="15" text-anchor="end">${excl}${name}</text>`);
      o.push(`<text x="${axisX + 3}" y="${y}" font-size="15" fill="${COLORS.grey}">${pair}</text>`);
    } else {
      o.push(`<text x="${axisX + 3}" y="${y}" font-size="15">${name}${excl}</text>`);
      o.push(`<text x="${axisX - 3}" y="${y}" font-size="15" text-anchor="end" fill="${COLORS.grey}">${pair}</text>`);
    }
  });
  return o;
}
