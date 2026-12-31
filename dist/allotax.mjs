#!/usr/bin/env node

// bin/allotax.ts
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

// src/core.ts
function tiedRankDesc(x) {
  const n = x.length, idx = Array.from({ length: n }, (_, i) => i);
  idx.sort((a, b) => x[b] - x[a]);
  const r = new Float64Array(n);
  for (let i = 0; i < n; ) {
    let j = i;
    while (j + 1 < n && x[idx[j + 1]] === x[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}
function combine(s1, s2) {
  const index = /* @__PURE__ */ new Map(), types = [];
  for (const t of [...s1.types, ...s2.types]) if (!index.has(t)) {
    index.set(t, types.length);
    types.push(t);
  }
  const N = types.length;
  const build = (s) => {
    const c = new Float64Array(N), p = new Float64Array(N), pres = new Uint8Array(N);
    const tot = s.counts.reduce((a2, b2) => a2 + b2, 0);
    s.types.forEach((t, i) => {
      const k = index.get(t);
      c[k] = s.counts[i];
      pres[k] = 1;
      p[k] = s.probs ? s.probs[i] : s.counts[i] / tot;
    });
    return { c, p, pres, r: tiedRankDesc(c) };
  };
  const a = build(s1), b = build(s2);
  return { types, counts: [a.c, b.c], ranks: [a.r, b.r], probs: [a.p, b.p], presence: [a.pres, b.pres] };
}
var pow = Math.pow;
var abs = Math.abs;
var log = Math.log;
function orderDesc(w) {
  const o = Uint32Array.from({ length: w.length }, (_, i) => i);
  return o.sort((a, b) => w[b] - w[a]);
}
var finish = (el, norm, weights = el) => {
  let D = 0;
  for (let i = 0; i < el.length; i++) {
    el[i] /= norm;
    D += el[i];
  }
  return { D, elements: el, normalization: norm, order: orderDesc(weights) };
};
function rtd(m, alpha) {
  if (alpha < 0) throw new Error("alpha must be >= 0");
  const [r1, r2] = m.ranks, N = m.types.length, el = new Float64Array(N);
  const f = (x1, x2) => alpha === Infinity ? x1 === x2 ? 0 : Math.max(x1, x2) : alpha === 0 ? log(Math.max(1 / x1, 1 / x2) / Math.min(1 / x1, 1 / x2)) : (alpha + 1) / alpha * pow(abs(pow(x1, alpha) - pow(x2, alpha)), 1 / (alpha + 1));
  for (let i = 0; i < N; i++) el[i] = f(1 / r1[i], 1 / r2[i]);
  let N1 = 0, N2 = 0;
  for (let i = 0; i < N; i++) {
    N1 += m.presence[0][i];
    N2 += m.presence[1][i];
  }
  const x1d = 1 / (N2 + N1 / 2), x2d = 1 / (N1 + N2 / 2);
  let norm = 0;
  for (let i = 0; i < N; i++) {
    const x1 = 1 / r1[i], x2 = 1 / r2[i];
    if (m.presence[0][i]) norm += alpha === Infinity ? x1 : alpha === 0 ? abs(log(x1 / x2d)) : (alpha + 1) / alpha * pow(abs(pow(x1, alpha) - pow(x2d, alpha)), 1 / (alpha + 1));
    if (m.presence[1][i]) norm += alpha === Infinity ? x2 : alpha === 0 ? abs(log(x2 / x1d)) : (alpha + 1) / alpha * pow(abs(pow(x1d, alpha) - pow(x2, alpha)), 1 / (alpha + 1));
  }
  return finish(el, norm);
}
function ptd(m, alpha) {
  if (alpha < 0) throw new Error("alpha must be >= 0");
  const norm1 = (p) => {
    const s = p.reduce((a, b) => a + b, 0);
    return abs(s - 1) < 1e-10 ? p : p.map((v) => v / s);
  };
  const p1 = norm1(m.probs[0]), p2 = norm1(m.probs[1]), N = m.types.length, el = new Float64Array(N);
  let weights = el, norm;
  let N1 = 0, N2 = 0;
  for (let i = 0; i < N; i++) {
    if (p1[i] > 0) N1++;
    if (p2[i] > 0) N2++;
  }
  if (alpha === Infinity) {
    for (let i = 0; i < N; i++) el[i] = p1[i] === p2[i] ? 0 : Math.max(p1[i], p2[i]);
    norm = 2;
  } else if (alpha === 0) {
    weights = new Float64Array(N);
    let maxw = 0;
    for (let i = 0; i < N; i++) {
      el[i] = (p1[i] === 0 ? 1 : 0) + (p2[i] === 0 ? 1 : 0);
      if (p1[i] > 0 && p2[i] > 0) {
        weights[i] = abs(log(p1[i] / p2[i]));
        maxw = Math.max(maxw, weights[i]);
      }
    }
    for (let i = 0; i < N; i++) if (p1[i] === 0 || p2[i] === 0) weights[i] = maxw + p1[i] + p2[i];
    norm = N1 + N2;
  } else {
    const c = (alpha + 1) / alpha, e = alpha / (alpha + 1);
    norm = 0;
    for (let i = 0; i < N; i++) {
      el[i] = c * pow(abs(pow(p1[i], alpha) - pow(p2[i], alpha)), 1 / (alpha + 1));
      norm += c * (pow(p1[i], e) + pow(p2[i], e));
    }
  }
  return finish(el, norm, weights);
}

// src/io.ts
function parseSystem(text) {
  const types = [], counts = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.includes("	") ? line.split("	") : line.split(",");
    let j = parts.length - 1;
    while (j > 0 && !Number.isFinite(parseFloat(parts[j]))) j--;
    if (j === 0) continue;
    const c = parseFloat(parts[j]);
    if (!(c > 0)) continue;
    const babyStyle = parts.length >= 3 && j === parts.length - 1 && /^[MF]$/.test(parts[1]);
    types.push(babyStyle ? parts[0] : parts.slice(0, j).join(","));
    counts.push(c);
  }
  return { types, counts };
}

// src/contours.ts
function turbulenceTerm(x1, x2, alpha) {
  if (x1 === x2) return 0;
  if (alpha === Infinity) return Math.max(x1, x2);
  if (alpha === 0) return Math.abs(Math.log(x1 / x2));
  return (alpha + 1) / alpha * Math.pow(Math.abs(Math.pow(x1, alpha) - Math.pow(x2, alpha)), 1 / (alpha + 1));
}
function turbulencePartner(x, T, alpha, larger) {
  if (alpha === Infinity) {
    return NaN;
  }
  if (alpha === 0) return larger ? x * Math.exp(-T) : x * Math.exp(T);
  const c = Math.pow(alpha / (alpha + 1) * T, alpha + 1);
  const v = larger ? Math.pow(x, alpha) - c : Math.pow(x, alpha) + c;
  if (v < 0) return NaN;
  return Math.pow(v, 1 / alpha);
}

// src/measures.ts
var xlogy = (x, y) => x === 0 ? 0 : x * Math.log(y);
function computeGeneric(meas, m, alpha) {
  const [x1, x2] = values(m, meas.basis);
  const N = x1.length, el = new Float64Array(N);
  let norm = 0;
  for (let i = 0; i < N; i++) {
    el[i] = meas.term(x1[i], x2[i], alpha);
    if (x1[i] > 0) norm += meas.term(x1[i], 0, alpha);
    if (x2[i] > 0) norm += meas.term(0, x2[i], alpha);
  }
  let D = 0;
  for (let i = 0; i < N; i++) {
    el[i] /= norm;
    D += el[i];
  }
  const big = Float64Array.from(x1, (v, i) => Math.max(v, x2[i]));
  const key = (k) => {
    const t = m.types[k];
    let h = 2166136261;
    for (let i = 0; i < t.length; i++) {
      h ^= t.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };
  const order = Uint32Array.from({ length: N }, (_, i) => i).sort((a, b) => el[b] - el[a] || big[b] - big[a] || key(a) - key(b));
  return { D, elements: el, normalization: norm, order };
}
function compute(meas, m, alpha) {
  return meas.compute ? meas.compute(m, alpha) : computeGeneric(meas, m, alpha);
}
function values(m, basis) {
  if (basis === "rank") return [m.ranks[0].map((r) => 1 / r), m.ranks[1].map((r) => 1 / r)];
  const norm = (p) => {
    const s = p.reduce((a, b) => a + b, 0);
    return p.map((v) => v / s);
  };
  return [norm(m.probs[0]), norm(m.probs[1])];
}
var TURB_FORMULA = (a) => a === "\u221E" ? "max(v1, v2)" : a === "0" ? "|ln(v1 / v2)|" : `|v1^{${a}} \u2212 v2^{${a}}|^{1/(${a}+1)}`;
var MEASURES = [
  {
    id: "rtd",
    name: "Rank-Turbulence Divergence",
    symbol: "R",
    basis: "rank",
    tunable: true,
    alphaRange: [0, Infinity],
    term: turbulenceTerm,
    partner: turbulencePartner,
    compute: rtd,
    formula: TURB_FORMULA
  },
  {
    id: "ptd",
    name: "Probability-Turbulence Divergence",
    symbol: "P",
    basis: "probability",
    tunable: true,
    alphaRange: [0, Infinity],
    term: turbulenceTerm,
    partner: turbulencePartner,
    compute: ptd,
    formula: TURB_FORMULA
  },
  {
    id: "beta",
    name: "Symmetric \u03B2-Divergence",
    symbol: "\u03B2",
    basis: "probability",
    tunable: true,
    // beta = 2 alpha; finite for exclusive types only when beta > 1, i.e. alpha > 1/2 (open at 1/2)
    alphaRange: [0.5 + 1e-9, 10],
    term: (p, q, a) => {
      const b = 2 * a;
      return p === q ? 0 : (p - q) * (Math.pow(p, b - 1) - Math.pow(q, b - 1)) / (b - 1);
    },
    formula: (a) => `(v1 \u2212 v2)(v1^{2\xB7${a}\u22121} \u2212 v2^{2\xB7${a}\u22121})`,
    note: "\u03B2 = 2\u03B1. Defined here only for \u03B1 > 1/2: for \u03B2 \u2264 1 an exclusive type contributes an infinite amount."
  },
  {
    id: "canberra",
    ratioOnly: true,
    name: "Canberra Distance",
    symbol: "C",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 0,
    term: (p, q) => p + q === 0 ? 0 : Math.abs(p - q) / (p + q),
    partner: (x, T, _a, larger) => T >= 1 ? larger ? 0 : NaN : larger ? x * (1 - T) / (1 + T) : x * (1 + T) / (1 - T),
    formula: () => "|v1 \u2212 v2| / (v1 + v2)",
    note: "Every exclusive type contributes the maximum, 1."
  },
  {
    id: "wavehedges",
    ratioOnly: true,
    name: "Wave Hedges Distance",
    symbol: "W",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 0,
    term: (p, q) => p === q ? 0 : Math.abs(p - q) / Math.max(p, q),
    formula: () => "|v1 \u2212 v2| / max(v1, v2)",
    note: "Every exclusive type contributes the maximum, 1."
  },
  {
    id: "clark",
    ratioOnly: true,
    name: 'Clark Distance (squared; Cha "Divergence")',
    symbol: "Cl",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 0,
    term: (p, q) => p + q === 0 ? 0 : ((p - q) / (p + q)) ** 2,
    formula: () => "(v1 \u2212 v2)^{2} / (v1 + v2)^{2}",
    note: "Every exclusive type contributes the maximum, 1."
  },
  {
    id: "jsd",
    name: "Jensen-Shannon Divergence",
    symbol: "JS",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 1 / 2,
    note: "Normalized so disjoint systems give 1 (that is, divided by ln 2).",
    term(p, q) {
      const m = 0.5 * (p + q);
      if (m === 0) return 0;
      const v = 0.5 * xlogy(p, p / m) + 0.5 * xlogy(q, q / m);
      return v > 0 ? v : 0;
    },
    formula: () => "v1 ln(v1/m) + v2 ln(v2/m),  m = (v1+v2)/2"
  },
  {
    id: "hellinger",
    name: "Hellinger Distance (squared)",
    symbol: "H",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 1 / 2,
    term: (p, q) => (Math.sqrt(p) - Math.sqrt(q)) ** 2,
    partner: (x, T, _a, larger) => {
      const r = larger ? Math.sqrt(x) - Math.sqrt(T) : Math.sqrt(x) + Math.sqrt(T);
      return r < 0 ? NaN : r * r;
    },
    formula: () => "(\u221Av1 \u2212 \u221Av2)^{2}"
  },
  {
    id: "chi2",
    name: "Triangular \u03C7\xB2 Divergence",
    symbol: "\u03C7\xB2",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 1 / 2,
    term: (p, q) => p + q === 0 ? 0 : (p - q) ** 2 / (p + q),
    formula: () => "(v1 \u2212 v2)^{2} / (v1 + v2)"
  },
  {
    id: "maxchi2",
    name: "Vicissitude \u03C7\xB2 (max-normalized)",
    symbol: "V",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 1 / 2,
    term: (p, q) => p === q ? 0 : (p - q) ** 2 / Math.max(p, q),
    formula: () => "(v1 \u2212 v2)^{2} / max(v1, v2)"
  },
  {
    id: "l1",
    name: "L1 Distance (total variation)",
    symbol: "L1",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 1,
    term: (p, q) => Math.abs(p - q),
    partner: (x, T, _a, larger) => {
      const r = larger ? x - T : x + T;
      return r < 0 ? NaN : r;
    },
    formula: () => "|v1 \u2212 v2|"
  },
  {
    id: "l2",
    name: "Squared Euclidean Distance",
    symbol: "L2",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 1,
    term: (p, q) => (p - q) ** 2,
    partner: (x, T, _a, larger) => {
      const r = larger ? x - Math.sqrt(T) : x + Math.sqrt(T);
      return r < 0 ? NaN : r;
    },
    formula: () => "(v1 \u2212 v2)^{2}"
  },
  {
    id: "l3",
    name: "Minkowski L3 Distance (cubed)",
    symbol: "L3",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 1,
    term: (p, q) => Math.abs(p - q) ** 3,
    partner: (x, T, _a, larger) => {
      const r = larger ? x - Math.cbrt(T) : x + Math.cbrt(T);
      return r < 0 ? NaN : r;
    },
    formula: () => "|v1 \u2212 v2|^{3}"
  },
  {
    id: "lorentzian",
    name: "Lorentzian Distance",
    symbol: "Lo",
    basis: "probability",
    tunable: false,
    effectiveAlpha: 1,
    term: (p, q) => Math.log1p(Math.abs(p - q)),
    formula: () => "ln(1 + |v1 \u2212 v2|)"
  }
];
var measureById = (id) => {
  const m = MEASURES.find((x) => x.id === id);
  if (!m) throw new Error(`unknown measure '${id}'; choose from ${MEASURES.map((x) => x.id).join(", ")}`);
  return m;
};
function partnerOf(meas, x, T, alpha, larger) {
  if (meas.partner) return meas.partner(x, T, alpha, larger);
  const f = (y) => meas.term(x, y, alpha) - T;
  if (larger) {
    if (f(0) < 0) return NaN;
    let lo2 = 0, hi2 = x;
    for (let i = 0; i < 80; i++) {
      const mid = 0.5 * (lo2 + hi2);
      if (f(mid) >= 0) lo2 = mid;
      else hi2 = mid;
    }
    return 0.5 * (lo2 + hi2);
  }
  let lo = x, hi = Math.max(x * 2, 1e-12);
  for (let i = 0; i < 200 && f(hi) < 0; i++) {
    lo = hi;
    hi *= 2;
    if (hi > 1e6) return NaN;
  }
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (f(mid) < 0) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}
function measureLabel(m, fmt) {
  return m.tunable ? `${m.name} (tunable)` : m.effectiveAlpha !== void 0 ? `${m.name} (\u03B1=${fmt(m.effectiveAlpha)})` : m.name;
}
var alphaPosition = (a) => a === Infinity ? 1 : 2 / Math.PI * Math.atan(a);

// src/spread.ts
var PEAK_GRID_TOP = 3;
var PROMINENCE_SHARE = 0.2;
var DEFAULT_ALPHAS = [
  ...Array.from({ length: 150 }, (_, i) => Math.round(2 * (i + 1)) / 100),
  ...Array.from({ length: 160 }, (_, i) => Math.tan((i + 1) / 161 * Math.PI / 2)).filter((a) => a > PEAK_GRID_TOP + 1e-9)
];
function curvePeaks(alphas, v, share = PROMINENCE_SHARE) {
  const idx = alphas.map((a2, i) => i).filter((i) => alphas[i] <= PEAK_GRID_TOP + 1e-9 && Number.isFinite(v[i]));
  const a = idx.map((i) => alphas[i]), y = idx.map((i) => v[i]);
  if (!y.length) return [];
  const highest = Math.max(...y), peaks = [];
  for (let i = 0; i < y.length - 1; i++) {
    const h = y[i];
    if (!((i === 0 || y[i - 1] < h) && y[i + 1] <= h)) continue;
    let lL = h, lB = false, rL = h, rB = false;
    for (let j = i - 1; j >= 0; j--) {
      if (y[j] > h) {
        lB = true;
        break;
      }
      lL = Math.min(lL, y[j]);
    }
    for (let j = i + 1; j < y.length; j++) {
      if (y[j] > h) {
        rB = true;
        break;
      }
      rL = Math.min(rL, y[j]);
    }
    const base = lB && rB ? Math.max(lL, rL) : lB ? lL : rB ? rL : Math.min(lL, rL);
    if (h - base >= share * highest) peaks.push({ alpha: a[i], variance: h });
  }
  return peaks.sort((p, q) => q.variance - p.variance);
}
function spreadCurve(meas, x1, x2, totals, K = 40, alphas = DEFAULT_ALPHAS) {
  const N = x1.length;
  let hi = -Infinity, minPos = Infinity;
  for (let i = 0; i < N; i++) {
    hi = Math.max(hi, x1[i], x2[i]);
    if (x1[i] > 0) minPos = Math.min(minPos, x1[i]);
    if (x2[i] > 0) minPos = Math.min(minPos, x2[i]);
  }
  hi = Math.log10(hi);
  const maxTot = Math.max(...totals);
  const vf = meas.basis === "probability" ? Math.log10(0.5 / maxTot) : Math.log10(minPos);
  const lo = meas.basis === "probability" ? -Math.log10(maxTot) : Math.log10(minPos);
  const one = (a) => spreadAt(meas, x1, x2, a, K, vf, hi - lo);
  const aTop = meas.alphaRange?.[1] ?? Infinity;
  const aBot = meas.alphaRange?.[0] ?? 0;
  alphas = alphas.filter((a) => a < aTop && a >= aBot);
  const r = alphas.map(one);
  const inf = meas.tunable && meas.alphaRange?.[1] === Infinity ? one(Infinity) : null;
  const variance = r.map((x) => x[0]);
  return { alphas, K, variance, varianceInfinity: inf ? inf[0] : null, mad: r.map((x) => x[1]), madInfinity: inf ? inf[1] : null, peaks: curvePeaks(alphas, variance) };
}
function spreadAt(meas, x1, x2, a, K, vf, range) {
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
    U[k] = Math.log10(big);
    V[k] = small > 0 ? Math.log10(small) : vf;
  }
  const cu = [], cv = [];
  if (a === Infinity) {
    const u0 = Math.log10(c);
    for (let t = 0; t <= 400; t++) {
      const u = u0 * t / 400;
      cu.push(u);
      cv.push(u);
    }
    for (let t = 1; t <= 400; t++) {
      cu.push(u0);
      cv.push(u0 + (vf - u0) * t / 400);
    }
  } else {
    const vOf = (u) => {
      const y = partnerOf(meas, Math.pow(10, u), c, a, true);
      return y > 0 ? Math.log10(y) : -Infinity;
    };
    let l = vf, h = 0;
    if (vOf(0) < vf) return [NaN, NaN];
    for (let i = 0; i < 60; i++) {
      const mid = 0.5 * (l + h);
      if (vOf(mid) >= vf) h = mid;
      else l = mid;
    }
    const ub = h, S = 1500;
    for (let t = 0; t <= S; t++) {
      const u = ub + (0 - ub) * Math.pow(1 - t / S, 3);
      const v = vOf(u);
      if (v >= vf) {
        cu.push(u);
        cv.push(Math.min(v, u));
      }
    }
    cu.push(ub);
    cv.push(vf);
  }
  const L = new Float64Array(cu.length);
  for (let j = 1; j < cu.length; j++) L[j] = L[j - 1] + Math.hypot(cu[j] - cu[j - 1], cv[j] - cv[j - 1]);
  const s = new Float64Array(K);
  for (let k = 0; k < K; k++) {
    let best = Infinity, bj = 0;
    for (let j = 0; j < cu.length; j++) {
      const e = (U[k] - cu[j]) ** 2 + (V[k] - cv[j]) ** 2;
      if (e < best) {
        best = e;
        bj = j;
      }
    }
    s[k] = L[bj] / range;
  }
  const mean = s.reduce((x, y) => x + y, 0) / K;
  return [s.reduce((x, y) => x + (y - mean) ** 2, 0) / K, s.reduce((x, y) => x + Math.abs(y - mean), 0) / K];
}
function topIndices(d, n) {
  const worse = (i, j) => d[i] < d[j] || d[i] === d[j] && i > j;
  const h = [];
  const up = (k) => {
    while (k > 0) {
      const p = k - 1 >> 1;
      if (worse(h[k], h[p])) {
        [h[k], h[p]] = [h[p], h[k]];
        k = p;
      } else break;
    }
  };
  const down = (k) => {
    for (; ; ) {
      const l = 2 * k + 1, r = l + 1;
      let m = k;
      if (l < h.length && worse(h[l], h[m])) m = l;
      if (r < h.length && worse(h[r], h[m])) m = r;
      if (m === k) break;
      [h[k], h[m]] = [h[m], h[k]];
      k = m;
    }
  };
  for (let i = 0; i < d.length; i++) {
    if (h.length < n) {
      h.push(i);
      up(h.length - 1);
    } else if (worse(h[0], i)) {
      h[0] = i;
      down(0);
    }
  }
  return h.sort((i, j) => d[j] - d[i] || i - j);
}

// src/allotaxonograph.ts
var SQRT2 = Math.SQRT2;
var COLORS = {
  // map background: one pale blue across both halves (Peter, 2026-12-21); list bars keep grey vs blue
  map: "#c3e6f3",
  mapGrey: "#e3e3e3",
  // loadcolors.m paleblue; Matlab grey for system 1
  mapLight: "#e6f5fa",
  mapGreyLight: "#f2f2f2",
  // paler versions for the exclusive-type bands (palerblue)
  sys1: "#e3e3e3",
  sys2: "#c3e6f3",
  bar: "#c3e6f3",
  fillGrey: "#e6e6e6",
  // loadcolors.m lightgrey (0.90)
  ink: "#000000",
  grey: "#888888",
  midGrey: "#555555"
};
function rankAxis(maxRank) {
  const maxD = Math.max(1, Math.ceil(Math.log10(maxRank)));
  const ticks = [];
  for (let k = 0; k <= maxD; k++) ticks.push({ d: k, label: k === 0 ? "1" : k === 1 ? "10" : `10^${k}` });
  return {
    kind: "rank",
    maxD,
    nonzeroMaxD: maxD,
    ticks,
    depth: (x) => -Math.log10(x),
    value: (d) => Math.pow(10, -d)
  };
}
function probabilityAxis(pMax, pMin, min2zero) {
  const top = Math.ceil(Math.log10(pMax) * 2 - 1e-9) / 2;
  const lp = Math.log10(pMin);
  const z = lp - min2zero;
  const bottom = z - min2zero;
  const pos = (p) => p >= pMin ? Math.log10(p) : p <= 0 ? z : z + (lp - z) * (p / pMin);
  const inv = (u) => u >= lp ? Math.pow(10, u) : u <= z ? 0 : pMin * (u - z) / (lp - z);
  const ticks = [];
  const step = top - lp > 5 ? 1 : 0.5;
  for (let u = Math.floor(top / step) * step; u >= lp - 1e-9; u -= step) ticks.push({ d: top - u, label: `10^${fmtNum(u)}` });
  ticks.push({ d: top - z, label: "0" });
  return {
    kind: "probability",
    maxD: top - bottom,
    nonzeroMaxD: top - lp,
    zeroD: top - z,
    ticks,
    depth: (p) => top - pos(p),
    value: (d) => inv(top - d)
  };
}
var fmtNum = (v) => Number.isInteger(v) ? String(v) : String(+v.toFixed(2));
var esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
var commas = (v) => Number.isInteger(v) ? v.toLocaleString("en-US") : v.toLocaleString("en-US", { maximumFractionDigits: 1 });
function alphaLabel(alpha) {
  if (alpha === Infinity) return "\u221E";
  const n = Math.round(alpha * 12);
  if (Math.abs(alpha * 12 - n) > 1e-6) return String(+alpha.toFixed(2));
  const g = gcd(n, 12);
  return n === 0 ? "0" : 12 / g === 1 ? String(n / g) : `${n / g}/${12 / g}`;
}
function gcd(a, b) {
  return b ? gcd(b, a % b) : Math.abs(a);
}
function mathText(s, size) {
  const m = s.match(/^(.*?)\^(.+)$/);
  if (!m) return esc(s);
  return `${esc(m[1])}<tspan dy="${-0.42 * size}" font-size="${0.72 * size}">${esc(m[2].replace("-", "\u2212"))}</tspan>`;
}
var MAGMA = ["#000004", "#1c1044", "#4f127b", "#812581", "#b5367a", "#e55064", "#fb8761", "#fec287", "#fcfdbf"];
function magma(t) {
  t = Math.min(1, Math.max(0, t));
  const f = t * (MAGMA.length - 1), i = Math.min(MAGMA.length - 2, Math.floor(f)), w = f - i;
  const a = hex(MAGMA[i]), b = hex(MAGMA[i + 1]);
  return "#" + a.map((v, k) => Math.round(v + (b[k] - v) * w).toString(16).padStart(2, "0")).join("");
}
var shade = (h, f) => "#" + hex(h).map((v) => Math.round(v * f).toString(16).padStart(2, "0")).join("");
var hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
var cellColor = (count, maxLog = 5) => magma(1 - 0.92 * Math.min(1, Math.log10(count) / maxLog));
function allotaxonograph(m, settings) {
  const S = {
    typeName: "type",
    cellLength: 1 / 15,
    binWidth: 0.15,
    nContours: 9,
    contourCenterGap: 0.1,
    labelFade: 0.85,
    topN: 40,
    maxLabelLength: 20,
    font: "'Latin Modern Roman', 'CMU Serif', 'Computer Modern', serif",
    background: "split",
    randomizeTies: false,
    seed: 1,
    ...settings
  };
  const typePlural = S.typeNamePlural ?? S.typeName + "s";
  const alpha = settings.alpha === void 0 ? 1 : S.alpha;
  const N = m.types.length;
  const meas = measureById(S.measure);
  const [x1, x2] = values(m, meas.basis);
  let axis;
  if (meas.basis === "rank") axis = rankAxis(arrMax(m.ranks[0]) > arrMax(m.ranks[1]) ? arrMax(m.ranks[0]) : arrMax(m.ranks[1]));
  else {
    let pMax = 0, pMin = Infinity;
    for (let i = 0; i < N; i++) for (const p of [x1[i], x2[i]]) {
      if (p > pMax) pMax = p;
      if (p > 0 && p < pMin) pMin = p;
    }
    const range = Math.log10(pMax / pMin);
    axis = probabilityAxis(pMax, pMin, S.min2zero ?? Math.min(0.75, Math.max(0.375, range / 8)));
  }
  const div = compute(meas, m, alpha);
  const totals = [m.counts[0].reduce((a, b) => a + b, 0), m.counts[1].reduce((a, b) => a + b, 0)];
  const spread = S.spread === false || !meas.tunable ? null : S.spread ?? spreadCurve(meas, x1, x2, totals, S.spreadK ?? 40);
  const [px1, px2] = meas.basis === "rank" && S.randomizeTies ? [0, 1].map((i) => spreadTies(m.ranks[i], m.counts[i], S.seed + i)) : [x1, x2];
  const d1 = Float64Array.from(px1, (v) => axis.depth(v)), d2 = Float64Array.from(px2, (v) => axis.depth(v));
  const W = 1540, H = 940;
  const mapW = 840;
  const s = mapW / (SQRT2 * axis.maxD);
  const cx = 500, top0 = 48;
  const X = (a, b) => cx + (a - b) * s / SQRT2;
  const Y = (a, b) => top0 + (a + b) * s / SQRT2;
  const P = (a, b) => `${X(a, b).toFixed(2)},${Y(a, b).toFixed(2)}`;
  const D = axis.maxD;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(S.font)}">`);
  out.push(`<rect width="${W}" height="${H}" fill="white"/>`);
  const Z = axis.zeroD;
  const outline = Z === void 0 ? `${P(0, 0)} ${P(D, 0)} ${P(D, D)} ${P(0, D)}` : `${P(0, 0)} ${P(D, 0)} ${P(D, Z)} ${P(Z, Z)} ${P(Z, D)} ${P(0, D)}`;
  out.push(`<defs><clipPath id="mapclip"><polygon points="${outline}"/></clipPath></defs>`);
  if (S.background === "split") {
    out.push(`<polygon points="${outline}" fill="${COLORS.map}"/>`);
    out.push(`<polygon points="${P(0, 0)} ${P(D, D)} ${P(0, D)}" fill="${COLORS.mapGrey}" clip-path="url(#mapclip)"/>`);
  } else out.push(`<polygon points="${outline}" fill="${COLORS.map}"/>`);
  if (Z !== void 0) {
    const z = axis.nonzeroMaxD;
    const left = S.background === "split" ? COLORS.mapGreyLight : COLORS.mapLight;
    out.push(`<polygon points="${P(0, z)} ${P(0, D)} ${P(Z, D)} ${P(Z, Z)} ${P(z, z)}" fill="${left}"/>`);
    out.push(`<polygon points="${P(z, 0)} ${P(D, 0)} ${P(D, Z)} ${P(Z, Z)} ${P(z, z)}" fill="${COLORS.mapLight}"/>`);
  }
  out.push('<g clip-path="url(#mapclip)">');
  for (const t of axis.ticks) {
    if (t.d <= 0 || t.d >= D) continue;
    out.push(`<line x1="${X(t.d, 0)}" y1="${Y(t.d, 0)}" x2="${X(t.d, D)}" y2="${Y(t.d, D)}" stroke="#9a9a9a" stroke-width="0.5" stroke-dasharray="1.5 2.5"/>`);
    out.push(`<line x1="${X(0, t.d)}" y1="${Y(0, t.d)}" x2="${X(D, t.d)}" y2="${Y(D, t.d)}" stroke="#9a9a9a" stroke-width="0.5" stroke-dasharray="1.5 2.5"/>`);
  }
  out.push("</g>");
  out.push('<g clip-path="url(#mapclip)">', ...contourPaths(meas, axis, alpha, S.nContours, S.contourCenterGap, X, Y), "</g>");
  const cEnd = Z === void 0 ? D : axis.nonzeroMaxD;
  out.push(`<line x1="${X(0, 0)}" y1="${Y(0, 0)}" x2="${X(cEnd, cEnd)}" y2="${Y(cEnd, cEnd)}" stroke="#333" stroke-width="0.6"/>`);
  const L = S.cellLength;
  const cells = /* @__PURE__ */ new Map();
  for (let k = 0; k < N; k++) {
    const i = Math.floor(d1[k] / L), j = Math.floor(d2[k] / L), key = i + "," + j;
    const c = cells.get(key);
    if (c) {
      c.n++;
      c.members.push(k);
    } else cells.set(key, { i, j, n: 1, members: [k] });
  }
  let maxCount = 1;
  for (const c of cells.values()) maxCount = Math.max(maxCount, c.n);
  const maxLog = Math.max(5, Math.ceil(Math.log10(maxCount)));
  for (const c of [...cells.values()].sort((a, b) => a.n - b.n)) {
    const a = c.i * L, b = c.j * L;
    out.push(`<polygon class="cell" data-members="${c.members.join(" ")}" points="${P(a, b)} ${P(a + L, b)} ${P(a + L, b + L)} ${P(a, b + L)}" fill="${cellColor(c.n, maxLog)}" stroke="${shade(cellColor(c.n, maxLog), 0.7)}" stroke-width="0.6"/>`);
  }
  out.push(`<polygon points="${outline}" fill="none" stroke="#444" stroke-width="0.8"/>`);
  const el = div.elements;
  const yrot = (k) => (d1[k] + d2[k]) / SQRT2;
  const maxEl = arrMax(el);
  const bins = /* @__PURE__ */ new Map();
  for (let k = 0; k < N; k++) {
    if (el[k] <= 0) continue;
    const b = Math.floor(yrot(k) / S.binWidth);
    const e = bins.get(b) ?? { left: -1, right: -1 };
    if (d1[k] < d2[k] || d1[k] === d2[k] && x1[k] > x2[k]) {
      if (e.left < 0 || el[k] > el[e.left]) e.left = k;
    } else if (e.right < 0 || el[k] > el[e.right]) e.right = k;
    bins.set(b, e);
  }
  const trunc = (w) => w.length > S.maxLabelLength ? w.slice(0, S.maxLabelLength - 6) + "..." + w.slice(-3) : w;
  for (const [b, e] of bins) {
    const yc = top0 + (b + 0.5) * S.binWidth * s;
    for (const [k, side] of [[e.left, -1], [e.right, 1]]) {
      if (k < 0) continue;
      const grey = Math.round(255 * (1 - el[k] / maxEl) * S.labelFade);
      const fill = `rgb(${grey},${grey},${grey})`;
      const px = X(d1[k], d2[k]), excl = !m.presence[side < 0 ? 1 : 0][k];
      if (excl) out.push(triangle(px + side * 13, yc, side, fill));
      out.push(`<text class="label" data-k="${k}" x="${(px + side * (excl ? 16 : 7)).toFixed(1)}" y="${(yc + 5).toFixed(1)}" font-size="15" text-anchor="${side < 0 ? "end" : "start"}" fill="${fill}">${esc(trunc(m.types[k]))}</text>`);
    }
  }
  const axisWord = axis.kind === "rank" ? "Rank" : "Probability";
  const axisSym = axis.kind === "rank" ? "r" : "p";
  for (const t of axis.ticks) {
    if (t.d > D) continue;
    out.push(`<text x="${X(t.d, D) - 10}" y="${Y(t.d, D) + 4}" font-size="14" text-anchor="end">${mathText(t.label, 14)}</text>`);
    out.push(`<text x="${X(D, t.d) + 10}" y="${Y(D, t.d) + 4}" font-size="14" text-anchor="start">${mathText(t.label, 14)}</text>`);
  }
  const midL = [X(D * 0.62, D) - 62, Y(D * 0.62, D) + 62], midR = [X(D, D * 0.62) + 62, Y(D, D * 0.62) + 62];
  out.push(`<text transform="translate(${midL[0]},${midL[1]}) rotate(45)" font-size="18" text-anchor="middle"><tspan x="0">${axisWord} <tspan font-style="italic">${axisSym}</tspan></tspan><tspan x="0" dy="22">for</tspan><tspan x="0" dy="22">${esc(S.system1Name)}</tspan></text>`);
  out.push(`<text transform="translate(${midR[0]},${midR[1]}) rotate(-45)" font-size="18" text-anchor="middle"><tspan x="0">${axisWord} <tspan font-style="italic">${axisSym}</tspan></tspan><tspan x="0" dy="22">for</tspan><tspan x="0" dy="22">${esc(S.system2Name)}</tspan></text>`);
  out.push(`<text x="${cx}" y="${top0 - 14}" font-size="19" text-anchor="middle">versus</text>`);
  out.push(`<text x="${cx - 40}" y="${top0 - 14}" font-size="19" text-anchor="end">\u03A9<tspan dy="5" font-size="13">1</tspan><tspan dy="-5">: ${esc(S.system1Name)}</tspan></text>`);
  out.push(`<text x="${cx + 40}" y="${top0 - 14}" font-size="19" text-anchor="start">\u03A9<tspan dy="5" font-size="13">2</tspan><tspan dy="-5">: ${esc(S.system2Name)}</tspan></text>`);
  out.push(...instrumentBlock(meas, alpha, div.D, 18, top0 + 30, spread ? spread.peaks : []));
  if (spread) out.push(...spreadPlot(spread, alpha, meas.alphaRange?.[1] ?? Infinity, cx + 175, top0 + 46, 300, 120));
  out.push(...countLegend(22, H - 330, maxLog));
  out.push(...balances(m, cx + 400, H - 70, typePlural));
  out.push(...contributionList(m, div, x1, x2, S.topN, 1240, 20, trunc, S.background === "split"));
  out.push("</svg>");
  return out.join("\n");
}
function contourPaths(meas, axis, alpha, n, gap, X, Y) {
  const turb = meas.id === "rtd" || meas.id === "ptd";
  const a = alpha;
  const D = axis.maxD, out = [];
  if (meas.ratioOnly || turb && alpha === 0) {
    const style2 = 'fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="0.6"';
    const z = axis.nonzeroMaxD, Z = axis.zeroD;
    for (let k = 1; k <= n; k++) {
      const c = k / (n + 1) * z;
      for (const side of [0, 1]) {
        const pt = (u, v) => side === 0 ? `${X(u, v).toFixed(2)},${Y(u, v).toFixed(2)}` : `${X(v, u).toFixed(2)},${Y(v, u).toFixed(2)}`;
        const pts = [pt(0, c), pt(z - c, z)];
        if (Z !== void 0) pts.push(pt(Z, Z));
        out.push(`<polyline points="${pts.join(" ")}" ${style2}/>`);
      }
    }
    return out;
  }
  const xBottom = axis.value(D);
  const style = 'fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="0.6"';
  const dotted = 'fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="0.8" stroke-dasharray="1 3"';
  for (let k = 1; k <= n; k++) {
    const dk = k / (n + 1) * axis.nonzeroMaxD;
    const T = meas.term(axis.value(dk), xBottom, a);
    for (const side of [0, 1]) {
      const pt = (dFree, dPartner) => side === 0 ? [dFree, dPartner] : [dPartner, dFree];
      const solid = [[]], dots = [[]];
      let lastBand = null;
      const push = (band, p) => {
        const [u, v] = p;
        if (Math.abs(u - v) / Math.SQRT2 < gap) {
          solid.push([]);
          dots.push([]);
          lastBand = null;
          return;
        }
        if (lastBand && lastBand !== band) {
          const prev = (lastBand === "solid" ? solid : dots).at(-1).at(-1);
          (band === "solid" ? solid : dots).push(prev ? [prev] : []);
        }
        (band === "solid" ? solid : dots).at(-1).push(`${X(u, v).toFixed(2)},${Y(u, v).toFixed(2)}`);
        lastBand = band;
      };
      if (turb && a === Infinity) {
        const dF = axis.depth(T);
        for (let t = 0; t <= 200; t++) {
          const dp = dF + (D - dF) * t / 200;
          push("solid", pt(dF, dp));
        }
      } else {
        const steps = 700;
        for (let t = 0; t <= steps; t++) {
          const dF = t / steps * axis.nonzeroMaxD;
          const xF = axis.value(dF);
          const xP = partnerOf(meas, xF, T, a, true);
          if (!(xP >= 0)) continue;
          const dP = axis.depth(xP);
          if (dP > D) continue;
          const inBand = axis.kind === "probability" && xP > 0 && dP > axis.nonzeroMaxD;
          push(inBand ? "dots" : "solid", pt(dF, dP));
        }
        if (axis.kind === "probability" && a > 0) {
          const xF0 = zeroCrossing(meas, T, a);
          const dF0 = axis.depth(xF0);
          if (dF0 <= axis.nonzeroMaxD) {
            push("dots", pt(dF0, axis.zeroD));
            solid.push([]);
            lastBand = null;
            push("solid", pt(dF0, axis.zeroD));
            push("solid", pt(dF0, D));
          }
        }
      }
      for (const seg of solid) if (seg.length > 1) out.push(`<polyline points="${seg.join(" ")}" ${style}/>`);
      for (const seg of dots) if (seg.length > 1) out.push(`<polyline points="${seg.join(" ")}" ${dotted}/>`);
    }
  }
  return out;
}
function zeroCrossing(meas, T, a) {
  if (meas.id === "ptd") return Math.pow(Math.pow(a / (a + 1) * T, a + 1), 1 / a);
  let lo = 0, hi = 1;
  if (meas.term(hi, 0, a) < T) return Infinity;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (meas.term(mid, 0, a) < T) lo = mid;
    else hi = mid;
  }
  return hi;
}
function formulaSvg(src, v) {
  const sub = (t) => `<tspan font-size="11" dy="4">${t}</tspan><tspan dy="-4">\u200B</tspan>`;
  const sup = (t) => `<tspan font-size="11" dy="-7">${esc(t)}</tspan><tspan dy="7">\u200B</tspan>`;
  let out = "", i = 0;
  while (i < src.length) {
    if (src.startsWith("v1", i) || src.startsWith("v2", i)) {
      out += `<tspan font-style="italic">${v}</tspan>${sub("\u03C4," + src[i + 1])}`;
      i += 2;
    } else if (src.startsWith("^{", i)) {
      let j = i + 2, depth = 1;
      while (j < src.length && depth) {
        if (src[j] === "{") depth++;
        if (src[j] === "}") depth--;
        j++;
      }
      out += sup(src.slice(i + 2, j - 1));
      i = j;
    } else {
      out += esc(src[i]);
      i++;
    }
  }
  return out;
}
var ALPHA_MARKS = [0, 1 / 4, 1 / 2, 3 / 4, 1, 3 / 2, 2, 3, 5, Infinity];
var DIAL = { width: 300 };
var PEAK_COLOR = "#2b67c6";
function starName(k, n, size) {
  return `\u03B1<tspan font-size="${size}" dy="${size * 0.35}">\u2217${n > 1 ? "," + (k + 1) : ""}</tspan><tspan dy="${-size * 0.35}">\u200B</tspan>`;
}
function instrumentBlock(meas, alpha, Dval, x, y, peaks) {
  const o = [];
  const a = alphaLabel(alpha);
  o.push(`<text x="${x}" y="${y}" font-size="16" fill="${COLORS.grey}">Instrument: <tspan font-weight="bold">${esc(meas.name)}</tspan>${esc(measureLabel(meas, alphaLabel).slice(meas.name.length))}</text>`);
  if (meas.tunable) {
    const top = meas.alphaRange?.[1] ?? Infinity, tMax = alphaPosition(top);
    const w = DIAL.width, yy = y + 52;
    const xp = (v2) => x + alphaPosition(v2) / tMax * w;
    o.push(`<g class="dial" data-role="dial" data-x0="${x}" data-w="${w}" data-tmax="${tMax}" data-y="${yy}">`);
    o.push(`<rect class="dial-hit" x="${x - 10}" y="${yy - 40}" width="${w + 20}" height="66" fill="transparent"/>`);
    const bot = meas.alphaRange?.[0] ?? 0;
    o.push(`<line x1="${xp(bot)}" y1="${yy}" x2="${x + w}" y2="${yy}" stroke="#333" stroke-width="0.8"/>`);
    if (bot > 0) o.push(`<line x1="${x}" y1="${yy}" x2="${xp(bot)}" y2="${yy}" stroke="#bbb" stroke-width="0.8" stroke-dasharray="2 2"/>`);
    for (const v2 of ALPHA_MARKS.filter((v3) => v3 <= top)) {
      o.push(`<line x1="${xp(v2)}" y1="${yy - 4}" x2="${xp(v2)}" y2="${yy + 4}" stroke="#333" stroke-width="0.8"/>`);
      o.push(`<text x="${xp(v2)}" y="${yy + 20}" font-size="12" text-anchor="middle">${alphaLabel(v2)}</text>`);
    }
    peaks.forEach((pk, k) => {
      const px = xp(pk.alpha);
      o.push(`<path d="M ${px - 4.5} ${yy + 33} L ${px + 4.5} ${yy + 33} L ${px} ${yy + 26} Z" fill="${PEAK_COLOR}"/>`);
      o.push(`<text x="${px}" y="${yy + 47}" font-size="12" text-anchor="middle" fill="${PEAK_COLOR}">${starName(k, peaks.length, 9)}</text>`);
    });
    const ax = xp(Math.min(alpha, top));
    const at = peaks.findIndex((pk) => Math.abs(pk.alpha - alpha) < 1e-9);
    o.push(`<path d="M ${ax - 6} ${yy - 14} L ${ax + 6} ${yy - 14} L ${ax} ${yy - 5} Z" fill="#000"/>`);
    o.push(`<text x="${ax}" y="${yy - 19}" font-size="15" text-anchor="middle">\u03B1=${at >= 0 ? starName(at, peaks.length, 11) + "=" : ""}${a}</text>`);
    o.push("</g>");
  }
  const v = meas.basis === "rank" ? "r" : "p";
  const sym = meas.tunable ? `<tspan font-size="11" dy="-8">${esc(meas.symbol)}</tspan><tspan font-size="11" dy="13" dx="-7">${a}</tspan><tspan dy="-5">\u200B</tspan>` : `<tspan font-size="11" dy="-8">${esc(meas.symbol)}</tspan><tspan dy="8">\u200B</tspan>`;
  o.push(`<text x="${x}" y="${y + 120}" font-size="17" fill="${COLORS.grey}"><tspan font-style="italic">D</tspan>${sym}(\u03A9<tspan font-size="11" dy="4">1</tspan><tspan dy="-4"> \u2016 \u03A9</tspan><tspan font-size="11" dy="4">2</tspan><tspan dy="-4">) = ${Dval.toFixed(3)}</tspan></text>`);
  o.push(`<text x="${x}" y="${y + 150}" font-size="16" fill="${COLORS.grey}">\u221D \u03A3<tspan font-size="10" dy="4">\u03C4</tspan><tspan dy="-4"> </tspan>${formulaSvg(meas.formula(a), meas.basis === "rank" ? "r\u207B\xB9" : "p")}</text>`);
  return o;
}
function spreadPlot(sp, alpha, top, x, y, w, h) {
  const o = [];
  const tMax = alphaPosition(top);
  const px = (a) => x + alphaPosition(Math.min(a, top)) / tMax * w;
  const pts = sp.alphas.map((a, i) => [a, sp.variance[i]]).filter(([, v]) => Number.isFinite(v));
  if (top === Infinity && sp.varianceInfinity !== null && Number.isFinite(sp.varianceInfinity)) pts.push([Infinity, sp.varianceInfinity]);
  const yMax = niceMax(Math.max(...pts.map((p) => p[1])));
  const py = (v) => y + h - v / yMax * h;
  o.push(`<g class="dial" data-role="spread" data-x0="${x}" data-w="${w}" data-tmax="${tMax}">`);
  o.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="white" stroke="#999" stroke-width="0.6"/>`);
  if (pts.length) {
    const line = pts.map(([a, v]) => `${px(a).toFixed(1)},${py(v).toFixed(1)}`).join(" ");
    o.push(`<polygon points="${px(pts[0][0]).toFixed(1)},${y + h} ${line} ${px(pts.at(-1)[0]).toFixed(1)},${y + h}" fill="${COLORS.fillGrey}"/>`);
    o.push(`<polyline points="${line}" fill="none" stroke="#333" stroke-width="1.3"/>`);
  }
  for (const t of ALPHA_MARKS.filter((v) => v <= top)) {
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
  o.push(`<text x="${x + w / 2}" y="${y + h + 32}" font-size="13" text-anchor="middle">\u03B1</text>`);
  o.push("</g>");
  return o;
}
function niceMax(v) {
  if (!(v > 0)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (v <= m * e) return m * e;
  return 10 * e;
}
function interp(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) {
    const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
    return ys[i - 1] + t * (ys[i] - ys[i - 1]);
  }
  return ys[ys.length - 1];
}
function countLegend(x, y, maxLog) {
  const o = [], h = 220, w = 14;
  const steps = 60;
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    o.push(`<rect x="${x}" y="${(y + t * h).toFixed(2)}" width="${w}" height="${(h / steps + 0.5).toFixed(2)}" fill="${cellColor(Math.pow(10, t * maxLog), maxLog)}"/>`);
  }
  for (let k = 0; k <= maxLog; k++) {
    const yy = y + k / maxLog * h;
    o.push(`<text x="${x + w + 8}" y="${yy + 5}" font-size="14">${commas(Math.pow(10, k))}</text>`);
  }
  o.push(`<text x="${x}" y="${y + h + 28}" font-size="14">Counts per cell</text>`);
  return o;
}
function balances(m, x, y, typePlural) {
  const sum = (a) => {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i];
    return s;
  };
  const c1 = sum(m.counts[0]), c2 = sum(m.counts[1]);
  const N = m.types.length, N1 = sum(m.presence[0]), N2 = sum(m.presence[1]);
  let e1 = 0, e2 = 0;
  for (let i = 0; i < N; i++) {
    if (m.presence[0][i] && !m.presence[1][i]) e1++;
    if (m.presence[1][i] && !m.presence[0][i]) e2++;
  }
  const rows = [
    ["total counts", c1 / (c1 + c2), c2 / (c1 + c2)],
    [`all ${typePlural}`, N1 / N, N2 / N],
    [`exclusive ${typePlural}`, N1 ? e1 / N1 : 0, N2 ? e2 / N2 : 0]
  ];
  const o = [`<text x="${x}" y="${y - 12}" font-size="13" fill="${COLORS.midGrey}" text-anchor="middle">Balances:</text>`];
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
function contributionList(m, div, x1, x2, topN, axisX, y0, trunc, split) {
  const o = [];
  const rows = Array.from(div.order.slice(0, topN));
  const maxV = Math.max(...rows.map((k) => div.elements[k]));
  const pct = (v) => 100 * v;
  const maxPct = pct(maxV);
  const e = Math.floor(Math.log10(maxPct));
  const unit = Math.pow(10, e);
  const R = maxPct / unit;
  const step = R > 5 ? 2 : R > 2 ? 1 : 0.5;
  const ext = Math.ceil(R * 1.02 / step) * step;
  const halfW = 250, scale = halfW / (ext * unit);
  const rowH = 19.5, yTop = y0 + 70;
  o.push(`<text x="${axisX}" y="${y0 + 10}" font-size="19" text-anchor="middle">Divergence contribution <tspan font-style="italic">\u03B4D</tspan>${e === 0 ? " (%)" : ` (\xD710<tspan dy="-7" font-size="12">${e < 0 ? "\u2212" : ""}${Math.abs(e)}</tspan><tspan dy="7">%)</tspan>`}</text>`);
  o.push(`<line x1="${axisX - halfW}" y1="${y0 + 46}" x2="${axisX + halfW}" y2="${y0 + 46}" stroke="#000" stroke-width="0.8"/>`);
  for (let t = -ext; t <= ext + 1e-9; t += step) {
    const xx = axisX + t * unit * scale;
    o.push(`<line x1="${xx}" y1="${y0 + 46}" x2="${xx}" y2="${y0 + 51}" stroke="#000" stroke-width="0.8"/>`);
    o.push(`<text x="${xx}" y="${y0 + 40}" font-size="13" text-anchor="middle">${+Math.abs(t).toFixed(1)}</text>`);
  }
  const r = (v) => Number.isInteger(v) ? v.toLocaleString("en-US") : v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  rows.forEach((k, i) => {
    const y = yTop + i * rowH;
    const w = pct(div.elements[k]) * scale;
    const left = x1[k] > x2[k];
    const excl = !m.presence[left ? 1 : 0][k];
    const name = esc(trunc(m.types[k]));
    const pair = `${r(m.ranks[0][k])}\u21CC${r(m.ranks[1][k])}`;
    o.push(`<g class="row" data-k="${k}">`);
    o.push(`<rect class="hit" x="${axisX - 252}" y="${y - 16}" width="504" height="${rowH + 1}" fill="transparent"/>`);
    o.push(`<rect x="${left ? axisX - w : axisX}" y="${y - 14}" width="${w}" height="17" fill="${split && left ? COLORS.sys1 : COLORS.bar}"/>`);
    if (left) {
      if (excl) o.push(triangle(axisX - 11, y - 5, -1, "#000"));
      o.push(`<text x="${axisX - (excl ? 14 : 3)}" y="${y}" font-size="15" text-anchor="end">${name}</text>`);
      o.push(`<text x="${axisX + 3}" y="${y}" font-size="15" fill="${COLORS.grey}">${pair}</text>`);
    } else {
      if (excl) o.push(triangle(axisX + 11, y - 5, 1, "#000"));
      o.push(`<text x="${axisX + (excl ? 14 : 3)}" y="${y}" font-size="15">${name}</text>`);
      o.push(`<text x="${axisX - 3}" y="${y}" font-size="15" text-anchor="end" fill="${COLORS.grey}">${pair}</text>`);
    }
    o.push("</g>");
  });
  return o;
}
function spreadTies(ranks, counts, seed) {
  const n = ranks.length, out = new Float64Array(n);
  const groups = /* @__PURE__ */ new Map();
  for (let k = 0; k < n; k++) {
    out[k] = 1 / ranks[k];
    if (counts[k] > 0) {
      const g = groups.get(ranks[k]);
      if (g) g.push(k);
      else groups.set(ranks[k], [k]);
    }
  }
  let s = seed >>> 0 || 1;
  const rand = () => {
    s = s + 1831565813 >>> 0;
    let t = s;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  for (const [r, g] of [...groups].sort((a, b) => a[0] - b[0])) {
    if (g.length < 2) continue;
    const lo = r - (g.length - 1) / 2;
    const slots = g.map((_, i) => lo + i);
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    g.forEach((k, i) => {
      out[k] = 1 / slots[i];
    });
  }
  return out;
}
function arrMax(a) {
  let m = -Infinity;
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i];
  return m;
}
function triangle(x, y, dir, fill) {
  return `<path d="M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x - dir * 7).toFixed(1)} ${(y - 4.2).toFixed(1)} L ${(x - dir * 7).toFixed(1)} ${(y + 4.2).toFixed(1)} Z" fill="${fill}"/>`;
}

// bin/allotax.ts
function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-o") opt.out = argv[++i];
    else if (a.startsWith("--")) {
      const k = a.slice(2);
      if (k === "sweep" || k === "help") opt[k] = true;
      else opt[k] = argv[++i];
    } else pos.push(a);
  }
  return { pos, opt };
}
var readSystem = (path) => parseSystem(readFileSync(path, "utf8"));
var parseAlpha = (s) => /^inf/i.test(s) ? Infinity : s.includes("/") ? +s.split("/")[0] / +s.split("/")[1] : +s;
function findChrome(given) {
  const c = [
    given,
    process.env.CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser"
  ].filter(Boolean);
  const f = c.find((p) => existsSync(p));
  if (!f) throw new Error("No Chrome/Chromium found for PDF output; pass --chrome <path> or write .svg");
  return f;
}
function svgsToPdf(svgs, out, chrome) {
  const dir = mkdtempSync(join(tmpdir(), "allotax-"));
  const w = 1540, h = 940;
  const html = `<!doctype html><meta charset="utf-8"><style>@page{size:${w}px ${h}px;margin:0}body{margin:0}
    .p{width:${w}px;height:${h}px;page-break-after:always;overflow:hidden}.p:last-child{page-break-after:auto}</style>
    ${svgs.map((s) => `<div class="p">${s}</div>`).join("\n")}`;
  writeFileSync(join(dir, "f.html"), html);
  execFileSync(chrome, [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--no-pdf-header-footer",
    `--print-to-pdf=${resolve(out)}`,
    "file://" + join(dir, "f.html")
  ], { stdio: "ignore" });
  rmSync(dir, { recursive: true, force: true });
}
function main() {
  const { pos, opt } = parseArgs(process.argv.slice(2));
  if (opt.help || pos.length !== 2) {
    console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
    console.log("Measures: " + MEASURES.map((m2) => `${m2.id} (${m2.name})`).join(", "));
    process.exit(pos.length === 2 ? 0 : 1);
  }
  const [f1, f2] = pos;
  const names = typeof opt.names === "string" ? opt.names.split("|") : [basename(f1), basename(f2)];
  const meas = measureById(opt.measure ?? "ptd");
  const out = opt.out ?? "allotaxonograph.pdf";
  const m = combine(readSystem(f1), readSystem(f2));
  const base = { measure: meas.id, system1Name: names[0], system2Name: names[1], typeName: opt.type ?? "type" };
  const [x1, x2] = values(m, meas.basis);
  const totals = [m.counts[0].reduce((a, b) => a + b, 0), m.counts[1].reduce((a, b) => a + b, 0)];
  const spread = meas.tunable ? spreadCurve(meas, x1, x2, totals, 40) : false;
  const alphas = opt.sweep ? [...Array.from({ length: 25 }, (_, i) => i / 12), 3, 5, Infinity].filter((a) => a >= (meas.alphaRange?.[0] ?? 0) && a <= (meas.alphaRange?.[1] ?? Infinity)) : [starAlpha(opt.alpha ?? "1/3")];
  function starAlpha(s) {
    const k = /^star(\d*)$/.exec(s);
    if (!k) return parseAlpha(s);
    const pk = spread ? spread.peaks[(+k[1] || 1) - 1] : void 0;
    if (!pk) throw new Error(`no scale-equalizing peak ${s} for ${meas.id}`);
    return pk.alpha;
  }
  const svgs = alphas.map((alpha) => allotaxonograph(m, { ...base, alpha, spread }));
  if (out.endsWith(".svg")) {
    writeFileSync(out, svgs[0]);
  } else svgsToPdf(svgs, out, findChrome(opt.chrome));
  console.log(`${out}: ${m.types.length.toLocaleString("en-US")} types, ${meas.name}, ${alphas.length} page(s)`);
}
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("allotax.mjs")) main();
export {
  readSystem,
  svgsToPdf
};
