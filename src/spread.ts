// Spread of the top-K types along their contour, as a function of alpha
// (the scale-equalizing / scale-maximizing diagnostic; Peter, 2026-12-27).
// Port of contour_arc.py (arc_positions) from the scale-equalizing-alpha analysis:
//  - take the top-K types by contribution and the contour that leaves exactly those K on or outside it
//    (level = contribution of the (K+1)-th type);
//  - fold the two sides together: each type sits at (U, V) = (log10 larger value, log10 smaller value);
//  - a value of 0 (type absent from one system) is placed at the floor, half a count below the smallest
//    probability, and the contour is cut at that floor;
//  - project each type onto the nearest point of the contour and measure arc length from the contour's
//    upper end, in decades, divided by the log range;
//  - report the variance of the K positions (headline) and their mean absolute deviation.

import type { Measure } from './measures.ts';
import { partnerOf } from './measures.ts';

export interface SpreadCurve {
  alphas: number[]; K: number;
  variance: number[]; varianceInfinity: number | null;   // headline measure (Peter, 2026-12-27)
  mad: number[]; madInfinity: number | null;             // mean |X - mean|, kept as a robustness check
  /** Scale-equalizing alphas: alpha_{*,1}, alpha_{*,2}, ... highest peak first (rule of the PTD paper). */
  peaks: { alpha: number; variance: number }[];
}

/** The paper's alpha grid (scale-equalizing-PTD-corpora-data009.js): 0.02 to 3 in steps of 0.02. */
export const PEAK_GRID_TOP = 3;
export const PROMINENCE_SHARE = 0.2;

// evenly spaced on the arctan scale used for alpha (figallotaxonometer9000.m), from just above 0 to just below infinity
// The paper's grid up to 3 (peaks are found on it), then points evenly spaced on the arctan alpha scale
// of figallotaxonometer9000.m out toward infinity, so the curve can be drawn on that scale.
export const DEFAULT_ALPHAS = [
  ...Array.from({ length: 150 }, (_, i) => Math.round(2 * (i + 1)) / 100),
  ...Array.from({ length: 160 }, (_, i) => Math.tan(((i + 1) / 161) * Math.PI / 2)).filter(a => a > PEAK_GRID_TOP + 1e-9),
];

/**
 * Peaks of the variance curve, as in the PTD scale-equalizing paper: a local maximum whose prominence (height
 * above the higher of the two lowest points separating it from any higher part of the curve) is at least a
 * fifth of the curve's maximum; the grid's last point is never a peak. Numbered by height, highest first.
 */
export function curvePeaks(alphas: number[], v: number[], share = PROMINENCE_SHARE): { alpha: number; variance: number }[] {
  const idx = alphas.map((a, i) => i).filter(i => alphas[i] <= PEAK_GRID_TOP + 1e-9 && Number.isFinite(v[i]));
  const a = idx.map(i => alphas[i]), y = idx.map(i => v[i]);
  if (!y.length) return [];
  const highest = Math.max(...y), peaks = [];
  for (let i = 0; i < y.length - 1; i++) {
    const h = y[i];
    if (!((i === 0 || y[i - 1] < h) && y[i + 1] <= h)) continue;
    let lL = h, lB = false, rL = h, rB = false;
    for (let j = i - 1; j >= 0; j--) { if (y[j] > h) { lB = true; break; } lL = Math.min(lL, y[j]); }
    for (let j = i + 1; j < y.length; j++) { if (y[j] > h) { rB = true; break; } rL = Math.min(rL, y[j]); }
    const base = lB && rB ? Math.max(lL, rL) : lB ? lL : rB ? rL : Math.min(lL, rL);
    if (h - base >= share * highest) peaks.push({ alpha: a[i], variance: h });
  }
  return peaks.sort((p, q) => q.variance - p.variance);
}

export function spreadCurve(meas: Measure, x1: Float64Array, x2: Float64Array, totals: [number, number],
  K = 40, alphas = DEFAULT_ALPHAS): SpreadCurve {
  const N = x1.length;
  let hi = -Infinity, minPos = Infinity;
  for (let i = 0; i < N; i++) {
    hi = Math.max(hi, x1[i], x2[i]);
    if (x1[i] > 0) minPos = Math.min(minPos, x1[i]);
    if (x2[i] > 0) minPos = Math.min(minPos, x2[i]);
  }
  hi = Math.log10(hi);
  // floor and log range: probabilities use half a count below one count; ranks use the smallest inverse rank
  const maxTot = Math.max(...totals);
  const vf = meas.basis === 'probability' ? Math.log10(0.5 / maxTot) : Math.log10(minPos);
  const lo = meas.basis === 'probability' ? -Math.log10(maxTot) : Math.log10(minPos);
  const one = (a: number) => spreadAt(meas, x1, x2, a, K, vf, hi - lo);
  const aTop = meas.alphaRange?.[1] ?? Infinity;
  const aBot = meas.alphaRange?.[0] ?? 0;
  alphas = alphas.filter(a => a < aTop && a >= aBot);
  const r = alphas.map(one);
  const inf = meas.tunable && meas.alphaRange?.[1] === Infinity ? one(Infinity) : null;
  const variance = r.map(x => x[0]);
  return { alphas, K, variance, varianceInfinity: inf ? inf[0] : null, mad: r.map(x => x[1]), madInfinity: inf ? inf[1] : null, peaks: curvePeaks(alphas, variance) };
}

/** [variance, mean absolute deviation] of the top-K positions along the contour. */
function spreadAt(meas: Measure, x1: Float64Array, x2: Float64Array, a: number, K: number, vf: number, range: number): [number, number] {
  const N = x1.length;
  if (N <= K) return [NaN, NaN];
  const d = new Float64Array(N);
  for (let i = 0; i < N; i++) d[i] = meas.term(x1[i], x2[i], a);
  const idx = topIndices(d, K + 1);
  const c = d[idx[K]];
  if (!(c > 0)) return [NaN, NaN];
  const U = new Float64Array(K), V = new Float64Array(K);
  for (let k = 0; k < K; k++) {
    const i = idx[k], big = Math.max(x1[i], x2[i]), small = Math.min(x1[i], x2[i]);
    U[k] = Math.log10(big); V[k] = small > 0 ? Math.log10(small) : vf;
  }
  // contour in folded (u, v) coordinates, from the upper end (u = 0, value 1) down to the floor
  const cu: number[] = [], cv: number[] = [];
  if (a === Infinity) {
    const u0 = Math.log10(c);
    for (let t = 0; t <= 400; t++) { const u = u0 * t / 400; cu.push(u); cv.push(u); }
    for (let t = 1; t <= 400; t++) { cu.push(u0); cv.push(u0 + (vf - u0) * t / 400); }
  } else {
    const vOf = (u: number) => { const y = partnerOf(meas, Math.pow(10, u), c, a, true); return y > 0 ? Math.log10(y) : -Infinity; };
    // ub: where the contour reaches the floor (bisection on u in [vf, 0])
    let l = vf, h = 0;
    if (vOf(0) < vf) return [NaN, NaN];
    for (let i = 0; i < 60; i++) { const mid = 0.5 * (l + h); if (vOf(mid) >= vf) h = mid; else l = mid; }
    const ub = h, S = 1500;
    for (let t = 0; t <= S; t++) {
      const u = ub + (0 - ub) * Math.pow(1 - t / S, 3); // dense near the floor end, where the curve turns
      const v = vOf(u);
      if (v >= vf) { cu.push(u); cv.push(Math.min(v, u)); }
    }
    cu.push(ub); cv.push(vf);
  }
  const L = new Float64Array(cu.length);
  for (let j = 1; j < cu.length; j++) L[j] = L[j - 1] + Math.hypot(cu[j] - cu[j - 1], cv[j] - cv[j - 1]);
  const s = new Float64Array(K);
  for (let k = 0; k < K; k++) {
    let best = Infinity, bj = 0;
    for (let j = 0; j < cu.length; j++) { const e = (U[k] - cu[j]) ** 2 + (V[k] - cv[j]) ** 2; if (e < best) { best = e; bj = j; } }
    s[k] = L[bj] / range;
  }
  const mean = s.reduce((x, y) => x + y, 0) / K;
  return [s.reduce((x, y) => x + (y - mean) ** 2, 0) / K, s.reduce((x, y) => x + Math.abs(y - mean), 0) / K];
}

/** Indices of the n largest values, largest first (ties: lower index first). O(N log n) with a small heap. */
function topIndices(d: Float64Array, n: number): number[] {
  const worse = (i: number, j: number) => d[i] < d[j] || (d[i] === d[j] && i > j); // i ranks below j
  const h: number[] = [];                       // min-heap by rank: h[0] is the weakest kept
  const up = (k: number) => { while (k > 0) { const p = (k - 1) >> 1; if (worse(h[k], h[p])) { [h[k], h[p]] = [h[p], h[k]]; k = p; } else break; } };
  const down = (k: number) => { for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < h.length && worse(h[l], h[m])) m = l; if (r < h.length && worse(h[r], h[m])) m = r; if (m === k) break; [h[k], h[m]] = [h[m], h[k]]; k = m; } };
  for (let i = 0; i < d.length; i++) {
    if (h.length < n) { h.push(i); up(h.length - 1); }
    else if (worse(h[0], i)) { h[0] = i; down(0); }
  }
  return h.sort((i, j) => d[j] - d[i] || i - j);
}
