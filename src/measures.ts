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
  alphaRange?: [number, number];
  /** The term depends only on the ratio x1/x2 (at every alpha, or at alpha = 0 for RTD/PTD): contours are the
   *  lines x1/x2 = const, vertical on the page. */
  ratioOnly?: boolean;
  /** Per-type term for values x1, x2 (>= 0). Must be 0 when x1 == x2 and grow as they separate. */
  term(x1: number, x2: number, alpha: number): number;
  /** Optional closed-form contour partner (see contours.ts); otherwise solved numerically. */
  partner?(x: number, T: number, alpha: number, larger: boolean): number;
  /** Optional exact computation (used for RTD/PTD so results match the Matlab to the digit). */
  compute?(m: Mixed, alpha: number): Result;
  /** Formula body for the figure, in a tiny markup: v1, v2 are the two values; ^{..} superscript. */
  formula(alphaLabel: string): string;
  note?: string;
}

export interface Result { D: number; elements: Float64Array; normalization: number; order: Uint32Array }

const orderDesc = (w: ArrayLike<number>) => Uint32Array.from({ length: w.length }, (_, i) => i).sort((a, b) => w[b] - w[a]);
const xlogy = (x: number, y: number) => (x === 0 ? 0 : x * Math.log(y));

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
  for (let i = 0; i < N; i++) { el[i] /= norm; D += el[i]; }
  // ties (e.g. every exclusive type at the maximum for Canberra) go to the more common type first,
  // so both systems' exclusive types interleave instead of following file order
  const big = Float64Array.from(x1, (v, i) => Math.max(v, x2[i]));
  // last resort: a fixed pseudo-random key per type (hash of its name), so equal types don't follow file order
  const key = (k: number) => { const t = m.types[k]; let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; };
  const order = Uint32Array.from({ length: N }, (_, i) => i).sort((a, b) => el[b] - el[a] || big[b] - big[a] || key(a) - key(b));
  return { D, elements: el, normalization: norm, order };
}

export function compute(meas: Measure, m: Mixed, alpha: number): Result {
  return meas.compute ? meas.compute(m, alpha) : computeGeneric(meas, m, alpha);
}

/** The values each axis shows: inverse ranks, or probabilities normalized to sum to 1. */
export function values(m: Mixed, basis: Basis): [Float64Array, Float64Array] {
  if (basis === 'rank') return [m.ranks[0].map(r => 1 / r), m.ranks[1].map(r => 1 / r)];
  const norm = (p: Float64Array) => { const s = p.reduce((a, b) => a + b, 0); return p.map(v => v / s); };
  return [norm(m.probs[0]), norm(m.probs[1])];
}

const TURB_FORMULA = (a: string) =>
  a === '∞' ? 'max(v1, v2)' : a === '0' ? '|ln(v1 / v2)|' : `|v1^{${a}} − v2^{${a}}|^{1/(${a}+1)}`;

// Order: tunable first, then by effective alpha (0, 1/2, 1); the web page groups them by alpha.
// Cha (2007) measures not listed are one of these in disguise (same per-type ordering), not separable
// (max, min, cosine), or infinite for types found in only one system (KL, Jeffreys, Pearson/Neyman chi2, ...).
export const MEASURES: Measure[] = [
  {
    id: 'rtd', name: 'Rank-Turbulence Divergence', symbol: 'R', basis: 'rank', tunable: true, alphaRange: [0, Infinity],
    term: turbulenceTerm, partner: turbulencePartner, compute: rtd, formula: TURB_FORMULA,
  },  {
    id: 'ptd', name: 'Probability-Turbulence Divergence', symbol: 'P', basis: 'probability', tunable: true, alphaRange: [0, Infinity],
    term: turbulenceTerm, partner: turbulencePartner, compute: ptd, formula: TURB_FORMULA,
  },  {
    id: 'beta', name: 'Jensen β-Divergence', symbol: 'β', basis: 'probability', tunable: true,
    // The β-divergence symmetrized through the mixture m = (p+q)/2, as JSD symmetrizes KL:
    //   [d_β(p‖m) + d_β(q‖m)] / 2 ∝ (p^β + q^β − 2 m^β) / (β(β−1)),
    // which is exactly JSD at β = 1 and (p−q)²/4 at β = 2. β = 2α (effective PTD alpha β/2), so JSD sits at α = 1/2.
    // Finite for exclusive types at every β > 0.
    alphaRange: [0.01, 10],
    term(p, q, a) {
      if (p === q) return 0;
      const b = 2 * a, m = 0.5 * (p + q);
      if (Math.abs(b - 1) < 1e-6) {
        const v = 0.5 * xlogy(p, p / m) + 0.5 * xlogy(q, q / m);
        return v > 0 ? v : 0;
      }
      const v = (Math.pow(p, b) + Math.pow(q, b) - 2 * Math.pow(m, b)) / (2 * b * (b - 1));
      return v > 0 ? v : 0;
    },
    formula: a => `(v1^{β} + v2^{β} − 2m^{β}) / (β(β−1)), β = 2·${a}, m = (v1+v2)/2`,
    note: 'β = 2α. The β-divergence symmetrized through the mixture m, as JSD symmetrizes KL: β = 1 (α = 1/2) is exactly JSD, β = 2 (α = 1) is squared Euclidean.',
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
    id: 'clark', ratioOnly: true, name: 'Clark Distance (squared; Cha "Divergence")', symbol: 'Cl', basis: 'probability', tunable: false, effectiveAlpha: 0,
    term: (p, q) => (p + q === 0 ? 0 : ((p - q) / (p + q)) ** 2),
    formula: () => '(v1 − v2)^{2} / (v1 + v2)^{2}',
    note: 'Every exclusive type contributes the maximum, 1.',
  },
  {
    id: 'jsd', name: 'Jensen-Shannon Divergence', symbol: 'JS', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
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
  },  {
    id: 'chi2', name: 'Triangular χ² Divergence', symbol: 'χ²', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p + q === 0 ? 0 : (p - q) ** 2 / (p + q)),
    formula: () => '(v1 − v2)^{2} / (v1 + v2)',
  },  {
    id: 'maxchi2', name: 'Vicissitude χ² (max-normalized)', symbol: 'V', basis: 'probability', tunable: false, effectiveAlpha: 1 / 2,
    term: (p, q) => (p === q ? 0 : (p - q) ** 2 / Math.max(p, q)),
    formula: () => '(v1 − v2)^{2} / max(v1, v2)',
  },
  {
    id: 'l1', name: 'L1 Distance (total variation)', symbol: 'L1', basis: 'probability', tunable: false, effectiveAlpha: 1,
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
  return m.tunable ? `${m.name} (tunable)` : m.effectiveAlpha !== undefined ? `${m.name} (α=${fmt(m.effectiveAlpha)})` : m.name;
}

/** Dial / plot position of alpha in [0, 1]: arctan scale, as in figallotaxonometer9000.m. */
export const alphaPosition = (a: number) => (a === Infinity ? 1 : (2 / Math.PI) * Math.atan(a));
export const alphaFromPosition = (t: number) => (t >= 1 ? Infinity : Math.tan((t * Math.PI) / 2));
