// allotax core: faithful port of Peter Dodds's Matlab allotaxonometry divergences.
// Sources (Matlab, ~/realms/allotaxonometry/code/matlab/scripts-divergences):
//   combine_distributions.m, rank_turbulence_divergence.m,
//   probability_turbulence_divergence.m, alpha_divergence_symmetric_type2.m,
//   entropy_diff.m. Runs unchanged in Node and the browser.

export interface System { types: string[]; counts: number[]; probs?: number[] }
export interface Mixed {
  types: string[];
  counts: [Float64Array, Float64Array];
  ranks: [Float64Array, Float64Array];
  probs: [Float64Array, Float64Array];
  presence: [Uint8Array, Uint8Array];
}

/** Matlab tiedrank(-x): rank 1 = largest, ties get the average rank. */
export function tiedRankDesc(x: ArrayLike<number>): Float64Array {
  // sort the values (native numeric sort), then each distinct value gets the mean of the ranks it spans
  const n = x.length, v = Float64Array.from(x).sort().reverse(), avg = new Map<number, number>();
  for (let i = 0; i < n; ) { let j = i; while (j + 1 < n && v[j + 1] === v[i]) j++; avg.set(v[i], (i + j) / 2 + 1); i = j + 1; }
  return Float64Array.from(x, y => avg.get(y)!);
}

/** combine_distributions.m (counts branch): union of types, stable order. */
export function combine(s1: System, s2: System): Mixed {
  const index = new Map<string, number>(), types: string[] = [];
  for (const s of [s1, s2]) for (const t of s.types) if (!index.has(t)) { index.set(t, types.length); types.push(t); }
  const N = types.length;
  const build = (s: System) => {
    const c = new Float64Array(N), p = new Float64Array(N), pres = new Uint8Array(N);
    const tot = s.counts.reduce((a, b) => a + b, 0);
    s.types.forEach((t, i) => {
      const k = index.get(t)!; c[k] = s.counts[i]; pres[k] = 1;
      p[k] = s.probs ? s.probs[i] : s.counts[i] / tot;
    });
    return { c, p, pres, r: tiedRankDesc(c) };
  };
  const a = build(s1), b = build(s2);
  return { types, counts: [a.c, b.c], ranks: [a.r, b.r], probs: [a.p, b.p], presence: [a.pres, b.pres] };
}

/** Snap alpha to nearest multiple of 1/12, as figallotaxonometer9000 does. */
export const snapAlpha = (alpha: number) => (Number.isFinite(alpha) ? Math.round(alpha * 12) / 12 : alpha);

const pow = Math.pow, abs = Math.abs, log = Math.log;

export interface Divergence { D: number; elements: Float64Array; normalization: number; order: Uint32Array }

function orderDesc(w: ArrayLike<number>): Uint32Array {
  const o = Uint32Array.from({ length: w.length }, (_, i) => i);
  return o.sort((a, b) => w[b] - w[a]);
}
const finish = (el: Float64Array, norm: number, weights: ArrayLike<number> = el): Divergence => {
  let D = 0; for (let i = 0; i < el.length; i++) { el[i] /= norm; D += el[i]; }
  // the full order is a sort of every type (a second for 2 million): only made when asked for
  let order: Uint32Array | undefined;
  return { D, elements: el, normalization: norm, get order() { return (order ??= orderDesc(weights)); } };
};

/** rank_turbulence_divergence.m */
export function rtd(m: Mixed, alpha: number): Divergence {
  if (alpha < 0) throw new Error('alpha must be >= 0');
  const [r1, r2] = m.ranks, N = m.types.length, el = new Float64Array(N);
  const f = (x1: number, x2: number) =>
    alpha === Infinity ? (x1 === x2 ? 0 : Math.max(x1, x2))
    : alpha === 0 ? log(Math.max(1 / x1, 1 / x2) / Math.min(1 / x1, 1 / x2))
    : ((alpha + 1) / alpha) * pow(abs(pow(x1, alpha) - pow(x2, alpha)), 1 / (alpha + 1));
  for (let i = 0; i < N; i++) el[i] = f(1 / r1[i], 1 / r2[i]);
  // normalization: treat systems as disjoint
  let N1 = 0, N2 = 0; for (let i = 0; i < N; i++) { N1 += m.presence[0][i]; N2 += m.presence[1][i]; }
  const x1d = 1 / (N2 + N1 / 2), x2d = 1 / (N1 + N2 / 2);
  let norm = 0;
  for (let i = 0; i < N; i++) {
    const x1 = 1 / r1[i], x2 = 1 / r2[i];
    if (m.presence[0][i]) norm += alpha === Infinity ? x1 : alpha === 0 ? abs(log(x1 / x2d))
      : ((alpha + 1) / alpha) * pow(abs(pow(x1, alpha) - pow(x2d, alpha)), 1 / (alpha + 1));
    if (m.presence[1][i]) norm += alpha === Infinity ? x2 : alpha === 0 ? abs(log(x2 / x1d))
      : ((alpha + 1) / alpha) * pow(abs(pow(x1d, alpha) - pow(x2, alpha)), 1 / (alpha + 1));
  }
  return finish(el, norm);
}

/** probability_turbulence_divergence.m */
export function ptd(m: Mixed, alpha: number): Divergence {
  if (alpha < 0) throw new Error('alpha must be >= 0');
  const norm1 = (p: Float64Array) => { const s = p.reduce((a, b) => a + b, 0); return abs(s - 1) < 1e-10 ? p : p.map(v => v / s); };
  const p1 = norm1(m.probs[0]), p2 = norm1(m.probs[1]), N = m.types.length, el = new Float64Array(N);
  let weights: Float64Array = el, norm: number;
  let N1 = 0, N2 = 0; for (let i = 0; i < N; i++) { if (p1[i] > 0) N1++; if (p2[i] > 0) N2++; }
  if (alpha === Infinity) {
    for (let i = 0; i < N; i++) el[i] = p1[i] === p2[i] ? 0 : Math.max(p1[i], p2[i]);
    norm = 2;
  } else if (alpha === 0) {
    // exclusive types count 1 each; ordering: exclusive types first (by prob), then |log ratio|
    weights = new Float64Array(N); let maxw = 0;
    for (let i = 0; i < N; i++) {
      el[i] = (p1[i] === 0 ? 1 : 0) + (p2[i] === 0 ? 1 : 0);
      if (p1[i] > 0 && p2[i] > 0) { weights[i] = abs(log(p1[i] / p2[i])); maxw = Math.max(maxw, weights[i]); }
    }
    for (let i = 0; i < N; i++) if (p1[i] === 0 || p2[i] === 0) weights[i] = maxw + p1[i] + p2[i];
    norm = N1 + N2;
  } else {
    const c = (alpha + 1) / alpha, e = alpha / (alpha + 1); norm = 0;
    for (let i = 0; i < N; i++) {
      el[i] = c * pow(abs(pow(p1[i], alpha) - pow(p2[i], alpha)), 1 / (alpha + 1));
      norm += c * (pow(p1[i], e) + pow(p2[i], e));
    }
  }
  return finish(el, norm, weights);
}

/** alpha_divergence_symmetric_type2.m (generalized Jensen-Shannon; alpha=0 is JSD, nats). */
export function genJSD(m: Mixed, alpha: number): Divergence {
  const [p1, p2] = m.probs, N = m.types.length, el = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const a = p1[i], b = p2[i], avg = 0.5 * (a + b);
    let v = alpha === 0 ? 0.5 * a * log((a + (a === 0 ? 1 : 0)) / avg) + 0.5 * b * log((b + (b === 0 ? 1 : 0)) / avg)
      : alpha === 1 ? avg * (log(avg) - 0.5 * log(a) - 0.5 * log(b))
      : (1 / (2 * alpha * (alpha - 1))) * ((pow(a, 1 - alpha) + pow(b, 1 - alpha)) * pow(avg, alpha) - 2 * avg);
    el[i] = v < 0 || Number.isNaN(v) ? (Number.isNaN(v) ? 0 : 0) : v;
  }
  return finish(el, 1);
}

/** entropy_diff.m: H(system 2) - H(system 1), per-type contributions (nats). */
export function entropyDiff(m: Mixed): Divergence {
  const [p1, p2] = m.probs, el = new Float64Array(m.types.length);
  const h = (p: number) => (p === 0 ? 0 : -p * log(p));
  for (let i = 0; i < el.length; i++) el[i] = h(p2[i]) - h(p1[i]);
  return finish(el, 1, el.map(Math.abs));
}
