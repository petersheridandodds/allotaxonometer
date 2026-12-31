// Divergence measures as plugins. A measure is a per-type term plus a few declarations;
// the allotaxonograph (map, contours, list, spread plot) works for any of them.
//
// Only measures that are a sum over types (possibly after a monotone outer transform)
// belong here: the map and list need each type's own contribution (Peter, 2026-12-19).

import { type Mixed, rtd, ptd } from './core.ts';
import { turbulenceTerm, turbulencePartner } from './contours.ts';

export type Basis = 'rank' | 'probability';

export interface Measure {
  id: string;
  name: string;                 // 'Probability-Turbulence Divergence'
  symbol: string;               // superscript on D, e.g. 'P'
  basis: Basis;                 // what x is: 1/rank or probability
  tunable: boolean;             // has a parameter alpha
  /** For fixed measures: the PTD alpha they behave like near the diagonal (Cha 2007 classification). */
  effectiveAlpha?: number;
  /** The effective alpha holds only near the diagonal (the ordering of types is close to PTD's, not the same): shown as α≈. */
  approxAlpha?: boolean;
  /** Tunable measures: the parameter, its range and dial scale. */
  param?: Param;
  /** The term depends only on the ratio x1/x2 (at every alpha, or at alpha = 0 for RTD/PTD): contours are the
   *  lines x1/x2 = const, vertical on the page. */
  ratioOnly?: boolean;
  /** term(x1, x2) != term(x2, x1): D(Ω1 ‖ Ω2) depends on the order of the systems. */
  asymmetric?: boolean;
  /** Per-type term for values x1, x2 (>= 0). Must be 0 when x1 == x2 and grow as they separate. */
  term(x1: number, x2: number, alpha: number): number;
  /** Optional closed-form contour partner (see contours.ts); otherwise solved numerically. */
  partner?(x: number, T: number, alpha: number, larger: boolean): number;
  /** Optional exact computation (used for RTD/PTD so results match the Matlab to the digit). */
  compute?(m: Mixed, alpha: number): Result;
  /** The measure's own value, when it is not simply the normalized sum of terms (a root, a log, a global denominator). */
  value?(x1: Float64Array, x2: Float64Array, alpha: number): number;
  /** Formula body for the figure, in a tiny markup: v1, v2 are the two values; ^{..} superscript. */
  formula(alphaLabel: string): string;
  note?: string;
}

/** A tunable measure's parameter: its symbol, range, and the scale its dial and variance plot use. */
export interface Param {
  tex: string;                  // '\\alpha', '\\beta'
  plain: string;                // 'α', 'β'
  lo: number; hi: number;       // usable values (hi may be Infinity)
  /** Position on the dial in [0, 1]. */
  pos(v: number): number;
  /** Values marked and labelled on the dial and the variance plot's axis. */
  marks: number[];
  /** Marks outside [lo, hi] are drawn dashed: the limit is excluded (e.g. 1 for the type-2 alpha-divergence). */
  /** Values the dial snaps to (scale-equalizing peaks are added to these). */
  stops: number[];
  /** Grid for the variance curve; peaks are looked for on grid values <= peakTop. */
  grid: number[];
  peakTop: number;
  /** Whether the grid's first point may count as a peak (yes for alpha from 0.02; no where the grid is cut short). */
  firstCanPeak?: boolean;
  default: number;
}

const atanPos = (v: number) => (v === Infinity ? 1 : (2 / Math.PI) * Math.atan(v));
/** A parameter on a plain linear dial from lo to hi, with the given marks; snaps to twelfths. */
function linParam(tex: string, plain: string, lo: number, hi: number, marks: number[], def: number): Param {
  const pos = (v: number) => (v - lo) / (hi - lo);
  return {
    tex, plain, lo, hi, pos, marks,
    stops: Array.from({ length: Math.round((hi - lo) * 12) + 1 }, (_, i) => lo + i / 12),
    grid: Array.from({ length: 151 }, (_, i) => +(lo + (hi - lo) * i / 150).toFixed(4)),
    peakTop: hi, firstCanPeak: false, default: def,
  };
}
const twelfths = (from: number, to: number) => Array.from({ length: Math.round((to - from) * 12) + 1 }, (_, i) => from + i / 12);

/** RTD and PTD's alpha, on the arctan scale of figallotaxonometer9000.m: 0 -> 0, 1 -> 1/2, infinity -> 1. */
export const ALPHA_PARAM: Param = {
  tex: '\\alpha', plain: 'α', lo: 0, hi: Infinity, pos: atanPos,
  marks: [0, 1 / 4, 1 / 2, 3 / 4, 1, 3 / 2, 2, 3, 5, Infinity],
  stops: [...twelfths(0, 2), 5 / 2, 3, 4, 5, 10, Infinity],
  // the PTD paper's grid, 0.02 to 3 in steps of 0.02, then points evenly spaced on the arctan scale toward infinity
  grid: [
    ...Array.from({ length: 150 }, (_, i) => Math.round(2 * (i + 1)) / 100),
    ...Array.from({ length: 160 }, (_, i) => Math.tan(((i + 1) / 161) * Math.PI / 2)).filter(a => a > 3 + 1e-9),
  ],
  peakTop: 3,
  default: 1 / 3,
};

/** The Jensen beta-divergence's beta, on the same arctan scale, from just above 0 to 20 (beta = 1 is JSD). */
const BETA_TOP = 20;
export const BETA_PARAM: Param = {
  tex: '\\beta', plain: 'β', lo: 0.04, hi: BETA_TOP, pos: v => atanPos(v) / atanPos(BETA_TOP),
  marks: [0, 1 / 4, 1 / 2, 3 / 4, 1, 3 / 2, 2, 3, 5, 20],
  stops: [...Array.from({ length: 24 }, (_, i) => (i + 1) / 6), 5, 6, 8, 10, 15, 20],
  // the alpha grid doubled: 0.04 to 6 in steps of 0.04, then arctan-spaced points to 20
  grid: [
    ...Array.from({ length: 150 }, (_, i) => Math.round(4 * (i + 1)) / 100),
    ...Array.from({ length: 160 }, (_, i) => Math.tan(((i + 1) / 161) * Math.PI / 2)).filter(b => b > 6 + 1e-9 && b <= BETA_TOP),
  ],
  peakTop: 6,
  default: 1,
};

/** Cichocki and Amari's alpha for the symmetric alpha-divergence of type 2: finite for alpha < 1 (alpha = 0 is JSD,
 *  -1 triangular discrimination). Arctan scale from -infinity (0) through 0 (2/3) to 1 (1). */
const A2_LO = -10, A2_HI = 0.95;
const a2pos = (v: number) => (atanPos(Math.abs(v)) * Math.sign(v) + 1) / (1 + atanPos(1));
export const ALPHA2_PARAM: Param = {
  tex: '\\alpha', plain: 'α', lo: A2_LO, hi: A2_HI, pos: a2pos,
  marks: [-10, -2, -1, -1 / 2, 0, 1 / 2, 1],
  stops: [-10, -8, -6, -5, -4, -3, -5 / 2, -2, -3 / 2, ...twelfths(-1, 11 / 12)],
  // evenly spaced on the dial's scale
  grid: Array.from({ length: 200 }, (_, i) => {
    const t0 = a2pos(A2_LO), t1 = a2pos(A2_HI), t = t0 + (t1 - t0) * i / 199;
    const s = t * (1 + atanPos(1)) - 1;
    return +(Math.sign(s) * Math.tan(Math.abs(s) * Math.PI / 2)).toFixed(4);
  }),
  peakTop: A2_HI,
  firstCanPeak: false,
  default: 0,
};

export interface Result { D: number; elements: Float64Array; normalization: number; order: Uint32Array }

const orderDesc = (w: ArrayLike<number>) => Uint32Array.from({ length: w.length }, (_, i) => i).sort((a, b) => w[b] - w[a]);
const xlogy = (x: number, y: number) => (x === 0 ? 0 : x * Math.log(y));
const sum = (x1: Float64Array, x2: Float64Array, f: (p: number, q: number) => number) => { let t = 0; for (let i = 0; i < x1.length; i++) t += f(x1[i], x2[i]); return t; };

/** Generic computation for probability measures: per-type terms normalized so disjoint systems give 1. */
export function computeGeneric(meas: Measure, m: Mixed, alpha: number): Result {
  const [x1, x2] = values(m, meas.basis);
  const N = x1.length, el = new Float64Array(N);
  let norm = 0;
  for (let i = 0; i < N; i++) {
    el[i] = meas.term(x1[i], x2[i], alpha);
    if (x1[i] > 0) norm += meas.term(x1[i], 0, alpha);
    if (x2[i] > 0) norm += meas.term(0, x2[i], alpha);
  }
  let D = 0;
  const infinite = Uint8Array.from(el, v => (Number.isFinite(v) ? 0 : 1));
  if (Number.isFinite(norm)) for (let i = 0; i < N; i++) { el[i] /= norm; D += el[i]; }
  else {
    // a measure that is infinite for exclusive types: D is infinite as soon as one term is; the finite terms are shown
    // as shares of their own sum (for the map's labels), the infinite ones as 0
    let fin = 0, inf = false;
    for (let i = 0; i < N; i++) { if (Number.isFinite(el[i])) fin += el[i]; else inf = true; }
    for (let i = 0; i < N; i++) el[i] = Number.isFinite(el[i]) && fin > 0 ? el[i] / fin : 0;
    D = inf ? Infinity : 1;
  }
  if (meas.value) D = meas.value(x1, x2, alpha);
  else if (!Number.isFinite(norm) && Number.isFinite(D)) { D = 0; for (let i = 0; i < N; i++) D += meas.term(x1[i], x2[i], alpha); }
  // ties (e.g. every exclusive type at the maximum for Canberra) go to the more common type first,
  // so both systems' exclusive types interleave instead of following file order
  return { D, elements: el, normalization: norm, order: rankTypes(m, el, infinite) };
}

export function compute(meas: Measure, m: Mixed, alpha: number): Result {
  if (!meas.compute) return computeGeneric(meas, m, alpha);
  const r = meas.compute(m, alpha);
  return { D: r.D, elements: r.elements, normalization: r.normalization, order: rankTypes(m, r.elements) };
}

/** Types by contribution, largest first, the same way for every measure. Contributions equal to 12 significant digits
 *  are ties (floating-point noise of 1e-16 must not decide: Hellinger and PTD at α = 1/2 gave mirror-image exclusive
 *  pairs in opposite orders). Ties go to the more common type, then to a fixed pseudo-random key (hash of the name),
 *  so equal types interleave the two systems instead of following file order. */
export function rankTypes(m: Mixed, el: ArrayLike<number>, infinite?: ArrayLike<number>, K = 1000): Uint32Array {
  // Only the top K are ever shown (the list is 40), so keep the K best in a heap: one pass, no sort of all N types
  // (a full sort took ~3 s for Twitter's 1.9 million types).
  const N = el.length, p1 = m.probs[0], p2 = m.probs[1];
  const r = (i: number) => (infinite?.[i] ? Infinity : el[i] ? +el[i].toPrecision(12) : 0);
  const lr = (i: number) => (p1[i] > 0 && p2[i] > 0 ? +Math.abs(Math.log(p1[i] / p2[i])).toPrecision(12) : Infinity);
  const big = (i: number) => +Math.max(p1[i], p2[i]).toPrecision(12);
  const key = (i: number) => { const t = m.types[i]; let h = 0x811c9dc5; for (let j = 0; j < t.length; j++) { h ^= t.charCodeAt(j); h = Math.imul(h, 0x01000193); } return h >>> 0; };
  // > 0 when a comes before b
  const before = (a: number, b: number) => {
    const ra = r(a), rb = r(b);
    if (ra !== rb) return ra - rb;
    if (ra !== Infinity) { const d = lr(a) - lr(b); if (d) return d; }
    return big(a) - big(b) || key(b) - key(a);
  };
  const k = Math.min(K, N), heap = new Uint32Array(k); let n = 0;   // min-heap by "before": heap[0] is the worst kept
  const down = (i: number) => { for (;;) { const l = 2 * i + 1, rr = l + 1; let w = i; if (l < n && before(heap[w], heap[l]) > 0) w = l; if (rr < n && before(heap[w], heap[rr]) > 0) w = rr; if (w === i) return; [heap[i], heap[w]] = [heap[w], heap[i]]; i = w; } };
  const up = (i: number) => { while (i > 0) { const pa = (i - 1) >> 1; if (before(heap[pa], heap[i]) <= 0) return; [heap[i], heap[pa]] = [heap[pa], heap[i]]; i = pa; } };
  for (let i = 0; i < N; i++) {
    if (n < k) { heap[n++] = i; up(n - 1); }
    else {
      // quick reject: clearly smaller than the worst kept (most of the millions of types)
      const w = heap[0];
      if (!infinite?.[i] && (infinite?.[w] || el[i] < el[w] * (1 - 1e-10))) continue;
      if (before(i, w) > 0) { heap[0] = i; down(0); }
    }
  }
  return heap.slice(0, n).sort((a, b) => before(b, a));
}

/** The values each axis shows: inverse ranks, or probabilities normalized to sum to 1. */
export function values(m: Mixed, basis: Basis): [Float64Array, Float64Array] {
  if (basis === 'rank') return [m.ranks[0].map(r => 1 / r), m.ranks[1].map(r => 1 / r)];
  // renormalize only if needed: dividing c/T by a sum that is 1 up to rounding adds noise that splits exact ties
  const norm = (p: Float64Array) => { const s = p.reduce((a, b) => a + b, 0); return Math.abs(s - 1) < 1e-9 ? p.slice() : p.map(v => v / s); };
  return [norm(m.probs[0]), norm(m.probs[1])];
}

const TURB_FORMULA = (a: string) =>
  a === '∞' ? 'max(v1, v2)' : a === '0' ? '|ln(v1 / v2)|' : `|v1^{${a}} − v2^{${a}}|^{1/(${a}+1)}`;

// Order: tunable first, then by effective alpha (0, 1/2, 1); the web page groups them by alpha.
// Cha (2007) measures not listed are one of these in disguise (same per-type ordering), not separable
// (max, min, cosine), or infinite for types found in only one system (KL, Jeffreys, Pearson/Neyman chi2, ...).
export const MEASURES: Measure[] = [
  {
    id: 'rtd', name: 'Rank-Turbulence Divergence', symbol: 'R', basis: 'rank', tunable: true, param: ALPHA_PARAM,
    term: turbulenceTerm, partner: turbulencePartner, compute: rtd, formula: TURB_FORMULA,
  },  {
    id: 'ptd', name: 'Probability-Turbulence Divergence', symbol: 'P', basis: 'probability', tunable: true, param: ALPHA_PARAM,
    term: turbulenceTerm, partner: turbulencePartner, compute: ptd, formula: TURB_FORMULA,
  },  {
    id: 'beta', name: 'Jensen β-Divergence', symbol: 'Jβ', basis: 'probability', tunable: true, param: BETA_PARAM,
    // The β-divergence symmetrized through the mixture m = (p+q)/2, as JSD symmetrizes KL:
    //   [d_β(p‖m) + d_β(q‖m)] / 2 ∝ (p^β + q^β − 2 m^β) / (β(β−1)),
    // exactly JSD at β = 1 and squared Euclidean at β = 2; near the diagonal it ranks types like PTD with α = β/2.
    // Finite for exclusive types at every β > 0. Tuned by β itself (Peter, 2026-12-31).
    term(p, q, b) {
      if (p === q) return 0;
      const m = 0.5 * (p + q);
      if (Math.abs(b - 1) < 1e-6) {
        const v = 0.5 * xlogy(p, p / m) + 0.5 * xlogy(q, q / m);
        return v > 0 ? v : 0;
      }
      const v = (Math.pow(p, b) + Math.pow(q, b) - 2 * Math.pow(m, b)) / (2 * b * (b - 1));
      return v > 0 ? v : 0;
    },
    formula: () => '(v1^{β} + v2^{β} − 2m^{β}) / (β(β−1)), m = (v1+v2)/2',
    note: 'The β-divergence symmetrized through the mixture m, as JSD symmetrizes KL: β = 1 is exactly JSD, β = 2 squared Euclidean. Ranks types near the diagonal like PTD with α = β/2.',
  },  {
    id: 'alpha2', name: 'Symmetric α-Divergence (Type-2)', symbol: 'A2', basis: 'probability', tunable: true, param: ALPHA2_PARAM,
    // Cichocki and Amari (2010), Eq. 37: [D_A(P‖M) + D_A(Q‖M)], M = (P+Q)/2, with Peter's 1/2 scaling as in
    // alpha_divergence_symmetric_type2.m. alpha = 0 is JSD, -1 triangular discrimination, 2 symmetric chi-square;
    // finite for exclusive types only for alpha < 1. Every member ranks shared types like Hellinger (effective PTD alpha 1/2);
    // alpha only shifts weight between shared and exclusive types.
    effectiveAlpha: 1 / 2,
    term(p, q, a) {
      if (p === q) return 0;
      const m = 0.5 * (p + q);
      if (Math.abs(a) < 1e-9) {
        const v = 0.5 * xlogy(p, p / m) + 0.5 * xlogy(q, q / m);
        return v > 0 ? v : 0;
      }
      const v = ((Math.pow(p, 1 - a) + Math.pow(q, 1 - a)) * Math.pow(m, a) - 2 * m) / (2 * a * (a - 1));
      return v > 0 ? v : 0;
    },
    formula: () => '((v1^{1−α} + v2^{1−α}) m^{α} − 2m) / (α(α−1))',
    note: 'Cichocki and Amari (2010), Eq. 37. α = 0 is JSD, α = −1 triangular discrimination. Finite only for α < 1. Ranks shared types like Hellinger at every α.',
  },
  {
    id: 'canberra', ratioOnly: true, name: 'Canberra Distance', symbol: 'C', basis: 'probability', tunable: false, effectiveAlpha: 0,
    term: (p, q) => (p + q === 0 ? 0 : Math.abs(p - q) / (p + q)),
    partner: (x, T, _a, larger) => (T >= 1 ? (larger ? 0 : NaN) : larger ? x * (1 - T) / (1 + T) : x * (1 + T) / (1 - T)),
    formula: () => '|v1 − v2| / (v1 + v2)',
    note: 'Every exclusive type contributes the maximum, 1.',
  },  {
    id: 'wavehedges', ratioOnly: true, name: 'Wave Hedges Distance', symbol: 'W', basis: 'probability', tunable: false, effectiveAlpha: 0,
    term: (p, q) => (p === q ? 0 : Math.abs(p - q) / Math.max(p, q)),
    formula: () => '|v1 − v2| / max(v1, v2)',
    note: 'Every exclusive type contributes the maximum, 1.',
  },
  {
    id: 'clark', ratioOnly: true, name: 'Divergence (Cha 2007; squared Clark)', symbol: 'Dv', basis: 'probability', tunable: false, effectiveAlpha: 0,
    term: (p, q) => (p + q === 0 ? 0 : ((p - q) / (p + q)) ** 2),
    formula: () => '(v1 − v2)^{2} / (v1 + v2)^{2}',
    note: 'Every exclusive type contributes the maximum, 1.',
  },
  {
    id: 'jsd', approxAlpha: true, name: 'Jensen-Shannon Divergence', symbol: 'JS', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    note: 'Normalized so disjoint systems give 1 (that is, divided by ln 2).',
    term(p, q) {
      const m = 0.5 * (p + q);
      if (m === 0) return 0;
      const v = 0.5 * xlogy(p, p / m) + 0.5 * xlogy(q, q / m);
      return v > 0 ? v : 0;
    },
    formula: () => 'v1 ln(v1/m) + v2 ln(v2/m),  m = (v1+v2)/2',
  },  {
    id: 'hellinger', name: 'Hellinger Distance (squared)', symbol: 'H', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (Math.sqrt(p) - Math.sqrt(q)) ** 2,
    partner: (x, T, _a, larger) => { const r = larger ? Math.sqrt(x) - Math.sqrt(T) : Math.sqrt(x) + Math.sqrt(T); return r < 0 ? NaN : r * r; },
    formula: () => '(√v1 − √v2)^{2}',
    note: 'Also called the squared-chord distance.',
  },  {
    id: 'chi2', approxAlpha: true, name: 'Triangular χ² Divergence', symbol: 'χ²', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p + q === 0 ? 0 : (p - q) ** 2 / (p + q)),
    formula: () => '(v1 − v2)^{2} / (v1 + v2)',
  },  {
    id: 'maxchi2', approxAlpha: true, name: 'Vicissitude χ² (max-normalized)', symbol: 'V', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p === q ? 0 : (p - q) ** 2 / Math.max(p, q)),
    formula: () => '(v1 − v2)^{2} / max(v1, v2)',
  },
  {
    id: 'l1', name: 'City Block Distance (L1, total variation)', symbol: 'L1', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => Math.abs(p - q),
    partner: (x, T, _a, larger) => { const r = larger ? x - T : x + T; return r < 0 ? NaN : r; },
    formula: () => '|v1 − v2|',
  },  {
    id: 'l2', name: 'Squared Euclidean Distance', symbol: 'L2', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => (p - q) ** 2,
    partner: (x, T, _a, larger) => { const r = larger ? x - Math.sqrt(T) : x + Math.sqrt(T); return r < 0 ? NaN : r; },
    formula: () => '(v1 − v2)^{2}',
  },  {
    id: 'l3', name: 'Minkowski L3 Distance (cubed)', symbol: 'L3', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => Math.abs(p - q) ** 3,
    partner: (x, T, _a, larger) => { const r = larger ? x - Math.cbrt(T) : x + Math.cbrt(T); return r < 0 ? NaN : r; },
    formula: () => '|v1 − v2|^{3}',
  },
  {
    id: 'lorentzian', name: 'Lorentzian Distance', symbol: 'Lo', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => Math.log1p(Math.abs(p - q)),
    formula: () => 'ln(1 + |v1 − v2|)',
  },
  {
    // Cha (2007) eq. 30: d = Σ max(p, q) / Σ (p + q). Its per-type term is max(p, q), exactly PTD at α = ∞;
    // types with equal probabilities are left out here so that identical systems give 0 (Motyka itself gives 1/2).
    id: 'motyka', name: 'Motyka Distance', symbol: 'M', basis: 'probability', tunable: false, effectiveAlpha: Infinity,
    // equal probabilities count 0, as in PTD at α = ∞; 'equal' allows for rounding (renormalized p can differ by 1e-16)
    term: (p, q) => (Math.abs(p - q) <= 1e-9 * Math.max(p, q) ? 0 : Math.max(p, q)),
    formula: () => 'max(v1, v2)',
    note: 'Per-type term max(p, q), as PTD at α = ∞. Types equal in both systems count 0 here (Motyka counts them, so its minimum is 1/2).',
  },
  // ---- Cha (2007) measures that rank types exactly like one above (same per-type term up to a constant, or a monotone
  // outer transform, or a denominator that is the same for every type). Each is its own instrument so readers can find
  // the measure they know; the map and list follow the per-type term, and D is the measure's own value (Peter, 2026-12-31).
  {
    id: 'euclidean', name: 'Euclidean Distance', symbol: 'Eu', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => (p - q) ** 2,
    partner: (x, T, _a, larger) => { const r = larger ? x - Math.sqrt(T) : x + Math.sqrt(T); return r < 0 ? NaN : r; },
    value: (x1, x2) => Math.sqrt(sum(x1, x2, (p, q) => (p - q) ** 2)),
    formula: () => '(v1 − v2)^{2}',
    note: 'The square root of the squared Euclidean distance: same ordering of types.',
  },  {
    id: 'jaccard', name: 'Jaccard Distance (Kumar-Hassebrook)', symbol: 'Ja', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => (p - q) ** 2,
    partner: (x, T, _a, larger) => { const r = larger ? x - Math.sqrt(T) : x + Math.sqrt(T); return r < 0 ? NaN : r; },
    value: (x1, x2) => sum(x1, x2, (p, q) => (p - q) ** 2) / sum(x1, x2, (p, q) => p * p + q * q - p * q),
    formula: () => '(v1 − v2)^{2}',
    note: 'Cha eqs. 21 and 22: one minus the Kumar-Hassebrook (PCE) similarity. Ranks types like squared Euclidean.',
  },  {
    id: 'dice', name: 'Dice Distance', symbol: 'Di', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => (p - q) ** 2,
    partner: (x, T, _a, larger) => { const r = larger ? x - Math.sqrt(T) : x + Math.sqrt(T); return r < 0 ? NaN : r; },
    value: (x1, x2) => sum(x1, x2, (p, q) => (p - q) ** 2) / sum(x1, x2, (p, q) => p * p + q * q),
    formula: () => '(v1 − v2)^{2}',
    note: 'Cha eq. 23. Ranks types like squared Euclidean.',
  },  {
    id: 'braycurtis', name: 'Bray-Curtis Dissimilarity (Sørensen)', symbol: 'BC', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => Math.abs(p - q),
    partner: (x, T, _a, larger) => { const r = larger ? x - T : x + T; return r < 0 ? NaN : r; },
    value: (x1, x2) => sum(x1, x2, (p, q) => Math.abs(p - q)) / sum(x1, x2, (p, q) => p + q),
    formula: () => '|v1 − v2|',
    note: 'Also called Sørensen or Czekanowski. Ranks types like L1.',
  },  {
    id: 'gower', name: 'Gower Distance', symbol: 'G', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => Math.abs(p - q),
    partner: (x, T, _a, larger) => { const r = larger ? x - T : x + T; return r < 0 ? NaN : r; },
    value: (x1, x2) => sum(x1, x2, (p, q) => Math.abs(p - q)) / x1.length,
    formula: () => '|v1 − v2|',
    note: 'L1 divided by the number of types. Ranks types like L1.',
  },  {
    id: 'soergel', name: 'Soergel Distance (Tanimoto, Ruzicka)', symbol: 'So', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => Math.abs(p - q),
    partner: (x, T, _a, larger) => { const r = larger ? x - T : x + T; return r < 0 ? NaN : r; },
    value: (x1, x2) => sum(x1, x2, (p, q) => Math.abs(p - q)) / sum(x1, x2, (p, q) => Math.max(p, q)),
    formula: () => '|v1 − v2|',
    note: 'Σ|p − q| / Σ max(p, q); Tanimoto and one minus Ruzicka are the same. Ranks types like L1.',
  },  {
    id: 'kulczynski', name: 'Kulczynski Distance', symbol: 'K', basis: 'probability', tunable: false, effectiveAlpha: 1,
    term: (p, q) => Math.abs(p - q),
    partner: (x, T, _a, larger) => { const r = larger ? x - T : x + T; return r < 0 ? NaN : r; },
    value: (x1, x2) => sum(x1, x2, (p, q) => Math.abs(p - q)) / sum(x1, x2, (p, q) => Math.min(p, q)),
    formula: () => '|v1 − v2|',
    note: 'Σ|p − q| / Σ min(p, q): infinite for systems with no types in common. Ranks types like L1.',
  },  {
    id: 'bhattacharyya', name: 'Bhattacharyya Distance', symbol: 'B', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (Math.sqrt(p) - Math.sqrt(q)) ** 2,
    partner: (x, T, _a, larger) => { const r = larger ? Math.sqrt(x) - Math.sqrt(T) : Math.sqrt(x) + Math.sqrt(T); return r < 0 ? NaN : r * r; },
    value: (x1, x2) => -Math.log(sum(x1, x2, (p, q) => Math.sqrt(p * q))),
    formula: () => '(√v1 − √v2)^{2}',
    note: '−ln Σ √(pq), a monotone function of the squared-chord sum: ranks types like Hellinger. Infinite for systems with no types in common.',
  },  {
    id: 'matusita', name: 'Matusita Distance', symbol: 'Ma', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (Math.sqrt(p) - Math.sqrt(q)) ** 2,
    partner: (x, T, _a, larger) => { const r = larger ? Math.sqrt(x) - Math.sqrt(T) : Math.sqrt(x) + Math.sqrt(T); return r < 0 ? NaN : r * r; },
    value: (x1, x2) => Math.sqrt(sum(x1, x2, (p, q) => (Math.sqrt(p) - Math.sqrt(q)) ** 2)),
    formula: () => '(√v1 − √v2)^{2}',
    note: 'The square root of the squared-chord sum. Ranks types like Hellinger.',
  },  {
    id: 'topsoe', approxAlpha: true, name: 'Topsøe Divergence', symbol: 'To', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term(p, q) { const m = 0.5 * (p + q); if (m === 0) return 0; const v = xlogy(p, p / m) + xlogy(q, q / m); return v > 0 ? v : 0; },
    value: (x1, x2) => sum(x1, x2, (p, q) => { const m = 0.5 * (p + q); return m === 0 ? 0 : xlogy(p, p / m) + xlogy(q, q / m); }),
    formula: () => 'v1 ln(v1/m) + v2 ln(v2/m),  m = (v1+v2)/2',
    note: 'Twice the Jensen-Shannon divergence (in nats).',
  },  {
    id: 'harmonic', approxAlpha: true, name: 'Harmonic Mean Distance', symbol: 'HM', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p + q === 0 ? 0 : (p - q) ** 2 / (p + q)),
    value: (x1, x2) => 1 - sum(x1, x2, (p, q) => (p + q === 0 ? 0 : (2 * p * q) / (p + q))),
    formula: () => '(v1 − v2)^{2} / (v1 + v2)',
    note: 'One minus Σ 2pq/(p + q), which is half the triangular χ² sum: ranks types like it.',
  },  {
    id: 'probchi2', approxAlpha: true, name: 'Probabilistic Symmetric χ² Divergence', symbol: 'PS', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p + q === 0 ? 0 : (p - q) ** 2 / (p + q)),
    value: (x1, x2) => 2 * sum(x1, x2, (p, q) => (p + q === 0 ? 0 : (p - q) ** 2 / (p + q))),
    formula: () => '(v1 − v2)^{2} / (v1 + v2)',
    note: 'Twice the triangular χ² sum.',
  },  {
    id: 'clarkdist', ratioOnly: true, name: 'Clark Distance', symbol: 'Cl', basis: 'probability', tunable: false, effectiveAlpha: 0,
    term: (p, q) => (p + q === 0 ? 0 : ((p - q) / (p + q)) ** 2),
    value: (x1, x2) => Math.sqrt(sum(x1, x2, (p, q) => (p + q === 0 ? 0 : ((p - q) / (p + q)) ** 2))),
    formula: () => '(v1 − v2)^{2} / (v1 + v2)^{2}',
    note: 'The square root of Cha\'s Divergence. Ranks types like it.',
  },
  // ---- Asymmetric measures, and measures that are infinite as soon as one system has a type the other lacks (Cha 2007).
  // Terms written so each is >= 0 and 0 on the diagonal (KL and K add -p + q, which sums to 0 over types).
  {
    id: 'kdiv', approxAlpha: true, asymmetric: true, name: 'K Divergence', symbol: 'Kd', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p + q === 0 ? 0 : Math.max(0, xlogy(p, (2 * p) / (p + q)) - (p - q) / 2)),
    value: (x1, x2) => sum(x1, x2, (p, q) => (p + q === 0 ? 0 : xlogy(p, (2 * p) / (p + q)))),
    formula: () => 'v1 ln(2 v1 / (v1 + v2))',
    note: 'Cha eq. 51: Kullback-Leibler from Ω1 to the mixture. Finite.',
  },  {
    id: 'kl', approxAlpha: true, asymmetric: true, name: 'Kullback-Leibler Divergence', symbol: 'KL', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p === q ? 0 : q === 0 ? Infinity : Math.max(0, xlogy(p, p / q) - p + q)),
    value: (x1, x2) => sum(x1, x2, (p, q) => (p === 0 ? 0 : q === 0 ? Infinity : p * Math.log(p / q))),
    formula: () => 'v1 ln(v1 / v2)',
    note: 'Infinite whenever Ω1 has a type that Ω2 lacks.',
  },  {
    id: 'pearson', approxAlpha: true, asymmetric: true, name: 'Pearson χ² Divergence', symbol: 'Pχ', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p === q ? 0 : q === 0 ? Infinity : (p - q) ** 2 / q),
    formula: () => '(v1 − v2)^{2} / v2',
    note: 'Infinite whenever Ω1 has a type that Ω2 lacks.',
  },  {
    id: 'neyman', approxAlpha: true, asymmetric: true, name: 'Neyman χ² Divergence', symbol: 'Nχ', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p === q ? 0 : p === 0 ? Infinity : (p - q) ** 2 / p),
    formula: () => '(v1 − v2)^{2} / v1',
    note: 'Infinite whenever Ω2 has a type that Ω1 lacks.',
  },  {
    id: 'jeffreys', approxAlpha: true, name: 'Jeffreys Divergence', symbol: 'J', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p === q ? 0 : p === 0 || q === 0 ? Infinity : (p - q) * Math.log(p / q)),
    formula: () => '(v1 − v2) ln(v1 / v2)',
    note: 'Symmetrized Kullback-Leibler. Infinite with any exclusive type.',
  },  {
    id: 'addchi2', approxAlpha: true, name: 'Additive Symmetric χ² Divergence', symbol: 'Aχ', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p === q ? 0 : p === 0 || q === 0 ? Infinity : ((p - q) ** 2 * (p + q)) / (p * q)),
    formula: () => '(v1 − v2)^{2} (v1 + v2) / (v1 v2)',
  },  {
    id: 'kumarjohnson', approxAlpha: true, name: 'Kumar-Johnson Divergence', symbol: 'KJ', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p === q ? 0 : p === 0 || q === 0 ? Infinity : (p * p - q * q) ** 2 / (2 * (p * q) ** 1.5)),
    formula: () => '(v1^2 − v2^2)^{2} / (2 (v1 v2)^{3/2})',
  },  {
    id: 'taneja', approxAlpha: true, name: 'Taneja Divergence', symbol: 'TJ', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p === q ? 0 : p === 0 || q === 0 ? Infinity : Math.max(0, 0.5 * (p + q) * Math.log((p + q) / (2 * Math.sqrt(p * q))))),
    formula: () => '(v1 + v2)/2 ln((v1 + v2) / (2 √(v1 v2)))',
  },  {
    id: 'vicchi2', approxAlpha: true, name: 'Vicissitude χ² (min-normalized)', symbol: 'Vm', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p === q ? 0 : Math.min(p, q) === 0 ? Infinity : (p - q) ** 2 / Math.min(p, q)),
    formula: () => '(v1 − v2)^{2} / min(v1, v2)',
  },  {
    id: 'vicchi1', ratioOnly: true, name: 'Vicissitude χ² (min²-normalized)', symbol: 'Vm²', basis: 'probability', tunable: false, effectiveAlpha: 0,
    term: (p, q) => (p === q ? 0 : Math.min(p, q) === 0 ? Infinity : (p - q) ** 2 / Math.min(p, q) ** 2),
    formula: () => '(v1 − v2)^{2} / min(v1, v2)^{2}',
  },  {
    id: 'vicwh', ratioOnly: true, name: 'Vicissitude Wave Hedges', symbol: 'VW', basis: 'probability', tunable: false, effectiveAlpha: 0,
    term: (p, q) => (p === q ? 0 : Math.min(p, q) === 0 ? Infinity : Math.abs(p - q) / Math.min(p, q)),
    formula: () => '|v1 − v2| / min(v1, v2)',
  },
  // ---- Cichocki and Amari (2010, Entropy 12:1532) tunable families. Each keeps the paper's own parameter on its dial.
  // Terms are the paper's per-type summands (each >= 0, 0 on the diagonal); limits at the singular values are taken exactly.
  {
    id: 'amari', asymmetric: true, name: 'α-Divergence (Amari)', symbol: 'Aα', basis: 'probability', tunable: true,
    param: linParam('\\alpha', 'α', -1, 2, [-1, 0, 1 / 2, 1, 2], 1 / 2),
    // Eq. 6: (p^α q^(1−α) − α p + (α − 1) q) / (α(α − 1)); α → 1: KL(P‖Q), α → 0: KL(Q‖P); 2: Pearson/2, −1: Neyman/2,
    // 1/2: 4 × squared Hellinger. Finite with exclusive types only for 0 < α < 1.
    term(p, q, a) {
      if (p === q) return 0;
      if (Math.abs(a - 1) < 1e-9) return q === 0 ? Infinity : Math.max(0, xlogy(p, p / q) - p + q);
      if (Math.abs(a) < 1e-9) return p === 0 ? Infinity : Math.max(0, xlogy(q, q / p) - q + p);
      const v = (Math.pow(p, a) * Math.pow(q, 1 - a) - a * p + (a - 1) * q) / (a * (a - 1));
      return Number.isNaN(v) ? Infinity : Math.max(0, v);
    },
    formula: () => '(v1^α v2^{1−α} − α v1 + (α − 1) v2) / (α(α − 1))',
  },  {
    id: 'renyi', asymmetric: true, name: 'α-Rényi Divergence', symbol: 'ARα', basis: 'probability', tunable: true,
    param: linParam('\\alpha', 'α', -1, 2, [-1, 0, 1 / 2, 1, 2], 1 / 2),
    // Eq. 28: log Σ p^α q^(1−α) / (α(α − 1)), a monotone function of the α-divergence's sum: ranks types like it.
    term: (p, q, a) => MEASURES.find(m => m.id === 'amari')!.term(p, q, a),
    value(x1, x2, a) {
      if (Math.abs(a - 1) < 1e-9) return sum(x1, x2, (p, q) => (p === 0 ? 0 : q === 0 ? Infinity : p * Math.log(p / q)));
      if (Math.abs(a) < 1e-9) return sum(x1, x2, (p, q) => (q === 0 ? 0 : p === 0 ? Infinity : q * Math.log(q / p)));
      const S = sum(x1, x2, (p, q) => { const v = Math.pow(p, a) * Math.pow(q, 1 - a); return Number.isNaN(v) ? Infinity : v; });
      return Math.log(S) / (a * (a - 1));
    },
    formula: () => 'α-divergence term',
  },  {
    id: 'amari1', name: 'Symmetric α-Divergence (Type-1)', symbol: 'AS1', basis: 'probability', tunable: true,
    param: linParam('\\alpha', 'α', -1, 1 / 2, [-1, -1 / 2, 0, 1 / 4, 1 / 2], 1 / 4),
    // Eq. 38: (p^α − q^α)(p^(1−α) − q^(1−α)) / (α(1 − α)); symmetric under α ↔ 1 − α, so α ≤ 1/2 covers it.
    // α → 0: Jeffreys; −1: symmetric χ²; 1/2: 4 × squared Hellinger. Finite with exclusive types only for 0 < α < 1.
    term(p, q, a) {
      if (p === q) return 0;
      if (Math.abs(a) < 1e-9 || Math.abs(a - 1) < 1e-9) return p === 0 || q === 0 ? Infinity : (p - q) * Math.log(p / q);
      const v = (Math.pow(p, a) - Math.pow(q, a)) * (Math.pow(p, 1 - a) - Math.pow(q, 1 - a)) / (a * (1 - a));
      return Number.isNaN(v) ? Infinity : Math.max(0, v);
    },
    formula: () => '(v1^α − v2^α)(v1^{1−α} − v2^{1−α}) / (α(1 − α))',
  },  {
    id: 'amarim1', asymmetric: true, name: 'Modified α-Divergence (to the mixture)', symbol: 'Am1', basis: 'probability', tunable: true,
    param: linParam('\\alpha', 'α', -1, 2, [-1, 0, 1 / 2, 1, 2], 1 / 2),
    // Eq. 30: D_A(P ‖ M), M = (P + Q)/2: (m((p/m)^α − 1) − α(p − m)) / (α(α − 1)). Finite for α > 0.
    term(p, q, a) {
      if (p === q) return 0;
      const m = 0.5 * (p + q);
      if (Math.abs(a - 1) < 1e-9) return Math.max(0, xlogy(p, p / m) - p + m);
      if (Math.abs(a) < 1e-9) return p === 0 ? Infinity : Math.max(0, xlogy(m, m / p) + p - m);
      const v = (Math.pow(p, a) * Math.pow(m, 1 - a) - m - a * (p - m)) / (a * (a - 1));
      return Number.isNaN(v) ? Infinity : Math.max(0, v);
    },
    formula: () => '',
  },  {
    id: 'amarim2', asymmetric: true, name: 'Adjoint Modified α-Divergence (from the mixture)', symbol: 'Am2', basis: 'probability', tunable: true,
    param: linParam('\\alpha', 'α', -1, 2, [-1, 0, 1 / 2, 1, 2], 0),
    // Eq. 31: D_A(M ‖ P): (p((m/p)^α − 1) + α(p − m)) / (α(α − 1)); α → 0: relative JSD (the K divergence),
    // −1: triangular/4, 1: relative arithmetic-geometric/2, 2: Neyman/8. Finite for α < 1.
    term(p, q, a) {
      if (p === q) return 0;
      const m = 0.5 * (p + q);
      if (Math.abs(a) < 1e-9) return Math.max(0, xlogy(p, p / m) - p + m);
      if (Math.abs(a - 1) < 1e-9) return p === 0 ? Infinity : Math.max(0, xlogy(m, m / p) + p - m);
      const v = (Math.pow(p, 1 - a) * Math.pow(m, a) - p + a * (p - m)) / (a * (a - 1));
      return Number.isNaN(v) ? Infinity : Math.max(0, v);
    },
    formula: () => '',
  },  {
    id: 'betadiv', asymmetric: true, name: 'β-Divergence (Basu, Eguchi)', symbol: 'Bβ', basis: 'probability', tunable: true,
    param: linParam('\\beta', 'β', 0, 4, [0, 1 / 2, 1, 2, 3, 4], 1),
    // Eq. 47: p (p^(β−1) − q^(β−1))/(β − 1) − (p^β − q^β)/β; β → 1: KL(P‖Q), β → 0: Itakura-Saito, 2: half squared
    // Euclidean. Near the diagonal it behaves like PTD at α = β/2. Finite with exclusive types for β > 1.
    term(p, q, b) {
      if (p === q) return 0;
      if (Math.abs(b - 1) < 1e-9) return q === 0 ? Infinity : Math.max(0, xlogy(p, p / q) - p + q);
      if (Math.abs(b) < 1e-9) return p === 0 || q === 0 ? Infinity : Math.max(0, p / q - Math.log(p / q) - 1);
      const qb1 = Math.pow(q, b - 1), pq = p === 0 ? 0 : p * qb1;
      const v = (Math.pow(p, b) - pq) / (b - 1) - (Math.pow(p, b) - Math.pow(q, b)) / b;
      return Number.isNaN(v) || !Number.isFinite(pq) ? Infinity : Math.max(0, v);
    },
    formula: () => '',
  },  {
    id: 'betas1', name: 'Symmetric β-Divergence (Type-1)', symbol: 'BS1', basis: 'probability', tunable: true,
    param: linParam('\\beta', 'β', 0, 4, [0, 1 / 2, 1, 2, 3, 4], 3 / 2),
    // (p − q)(p^(β−1) − q^(β−1)) / (β − 1); β → 1: Jeffreys, 0: symmetric χ², 2: squared Euclidean. Finite for β > 1.
    term(p, q, b) {
      if (p === q) return 0;
      if (Math.abs(b - 1) < 1e-9) return p === 0 || q === 0 ? Infinity : (p - q) * Math.log(p / q);
      const v = (p - q) * (Math.pow(p, b - 1) - Math.pow(q, b - 1)) / (b - 1);
      return Number.isNaN(v) ? Infinity : Math.max(0, v);
    },
    formula: () => '',
  },  {
    id: 'betas2', name: 'Symmetric β-Divergence (Type-2)', symbol: 'BS2', basis: 'probability', tunable: true,
    param: linParam('\\beta', 'β', 0, 4, [0, 1 / 2, 1, 2, 3, 4], 2),
    // Eq. 69: (p^β + q^β − (p^(β−1) + q^(β−1)) ((p^β + q^β)/2)^(1/β)) / (β − 1). Finite with exclusive types for β > 1.
    term(p, q, b) {
      if (p === q) return 0;
      const f = (c: number) => {
        const s = Math.pow(p, c) + Math.pow(q, c);
        return (s - (Math.pow(p, c - 1) + Math.pow(q, c - 1)) * Math.pow(s / 2, 1 / c)) / (c - 1);
      };
      const v = Math.abs(b - 1) < 1e-6 ? 0.5 * (f(1 - 1e-4) + f(1 + 1e-4)) : f(b);
      return Number.isNaN(v) ? Infinity : Math.max(0, v);
    },
    formula: () => '',
  },
];

export const measureById = (id: string) => {
  const m = MEASURES.find(x => x.id === id);
  if (!m) throw new Error(`unknown measure '${id}'; choose from ${MEASURES.map(x => x.id).join(', ')}`);
  return m;
};

/**
 * Contour partner for any measure: closed form if declared, otherwise bisection.
 * Returns the smaller partner when `larger` is true. Assumes the term grows as values separate.
 */
/** Which systems' exclusive types make the measure infinite: [types only in Ω1, types only in Ω2]. */
export function infiniteFor(meas: Measure, alpha = 0): [boolean, boolean] {
  return [!Number.isFinite(meas.term(1e-3, 0, alpha)), !Number.isFinite(meas.term(0, 1e-3, alpha))];
}

/** The same measure with the systems' roles swapped (for the right-hand side of an asymmetric measure's map). */
export function swapped(meas: Measure): Measure {
  return meas.asymmetric ? { ...meas, term: (a, b, al) => meas.term(b, a, al), partner: undefined } : meas;
}

export function partnerOf(meas: Measure, x: number, T: number, alpha: number, larger: boolean): number {
  if (meas.partner) return meas.partner(x, T, alpha, larger);
  const f = (y: number) => meas.term(x, y, alpha) - T;
  if (larger) {
    if (f(0) < 0) return NaN;               // even y = 0 is not far enough
    let lo = 0, hi = x;                     // f(lo) >= 0 >= f(hi)
    for (let i = 0; i < 80; i++) { const mid = 0.5 * (lo + hi); if (f(mid) >= 0) lo = mid; else hi = mid; }
    return 0.5 * (lo + hi);
  }
  let lo = x, hi = Math.max(x * 2, 1e-12);
  for (let i = 0; i < 200 && f(hi) < 0; i++) { lo = hi; hi *= 2; if (hi > 1e6) return NaN; }
  for (let i = 0; i < 80; i++) { const mid = 0.5 * (lo + hi); if (f(mid) < 0) lo = mid; else hi = mid; }
  return 0.5 * (lo + hi);
}

/** Display name with its alpha: '(tunable)' or the effective alpha, e.g. 'Jensen-Shannon Divergence (α = 1/2)'. */
export function measureLabel(m: Measure, fmt: (a: number) => string): string {
  return m.tunable ? `${m.name} (tunable)` : m.effectiveAlpha !== undefined ? `${m.name} (α${m.approxAlpha ? '≈' : '='}${fmt(m.effectiveAlpha)})` : m.name;
}

/** Dial / plot position of alpha in [0, 1]: arctan scale, as in figallotaxonometer9000.m. */
export const alphaPosition = (a: number) => (a === Infinity ? 1 : (2 / Math.PI) * Math.atan(a));
export const alphaFromPosition = (t: number) => (t >= 1 ? Infinity : Math.tan((t * Math.PI) / 2));
