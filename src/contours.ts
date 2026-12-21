// Exact contour tracing for turbulence-type divergences.
//
// RTD and PTD share the per-type form
//   delta(x1, x2) = (alpha+1)/alpha * |x1^alpha - x2^alpha|^(1/(alpha+1))
// with x = 1/rank (RTD) or x = probability (PTD). For a level T the curve
// delta = T is solved for x2 in closed form:
//   x2^alpha = x1^alpha -/+ (alpha/(alpha+1) * T)^(alpha+1)
// alpha = 0 is the limit |ln(x1/x2)| and alpha = Infinity is max(x1, x2).
// No sampled grid, so no diagonal masking is needed (cf. figallotaxonometer9000.m).

export type Side = 'left' | 'right'; // left: x1 > x2 (larger in system 1)

/** Per-type term, unnormalized. */
export function turbulenceTerm(x1: number, x2: number, alpha: number): number {
  if (x1 === x2) return 0;
  if (alpha === Infinity) return Math.max(x1, x2);
  if (alpha === 0) return Math.abs(Math.log(x1 / x2));
  return ((alpha + 1) / alpha) * Math.pow(Math.abs(Math.pow(x1, alpha) - Math.pow(x2, alpha)), 1 / (alpha + 1));
}

/**
 * Given x on the free axis, return the partner value on a contour of level T,
 * or NaN if there is none. `larger` says whether the free value is the larger of the pair.
 * Returns the smaller partner when `larger` is true (and vice versa).
 */
export function turbulencePartner(x: number, T: number, alpha: number, larger: boolean): number {
  if (alpha === Infinity) {
    // max(x, y) = T with x the larger: x must equal T, y anything below (vertical segment)
    return NaN; // handled as straight segments by the caller
  }
  if (alpha === 0) return larger ? x * Math.exp(-T) : x * Math.exp(T);
  const c = Math.pow((alpha / (alpha + 1)) * T, alpha + 1);
  const v = larger ? Math.pow(x, alpha) - c : Math.pow(x, alpha) + c;
  if (v < 0) return NaN;
  return Math.pow(v, 1 / alpha);
}
