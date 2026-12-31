# allotaxonometer

Allotaxonographs in JavaScript: the map-and-list comparison of two complex
systems, for rank-turbulence divergence (RTD), probability-turbulence divergence
(PTD), the generalized Jensen-Shannon divergence, and other probability-based
measures that are sums over types (Hellinger, L1, squared Euclidean, triangular
χ², Canberra). Every type is kept.

- **PDF and SVG from Node**: `bin/allotax.ts` (bundled as `dist/allotax.mjs`).
- **Interactive page**: `docs/index.html`, with an alpha dial, instrument picker,
  hover to list a cell's types, search, the top-50 spread plot with the current
  alpha marked, and SVG/PDF export. Everything runs in the browser.

## Command line

```
node dist/allotax.mjs a.tsv b.tsv --measure ptd --alpha 3/4 -o fig.pdf
node dist/allotax.mjs a.tsv b.tsv --measure rtd --sweep -o flipbook.pdf
node dist/allotax.mjs --help
```

Input files: one type per line, `type<TAB>count` or `type,count`.
PDF output prints the SVG with a local Chrome/Chromium (found automatically, or
`--chrome <path>`); fonts are Latin Modern if installed.

## Interactive page

`npm run build`, then serve `docs/` (for example `python3 -m http.server -d docs`).
Settings are kept in the URL, e.g. `#measure=ptd&alpha=0.75`.

## Adding a measure

Add an entry to `MEASURES` in `src/measures.ts`: a per-type `term(x1, x2, alpha)`,
plus optionally a closed-form contour `partner` (otherwise solved numerically)
and the `formula` shown on the figure. Normalization (disjoint systems give 1),
contours, the list and the spread plot follow automatically.

## Layout of the code

- `src/core.ts`: combining two systems, RTD and PTD exactly as in the Matlab.
- `src/measures.ts`: the measure registry.
- `src/contours.ts`: closed-form contours for turbulence divergences.
- `src/spread.ts`: spread (MAD) of the top-K types along their contour against alpha.
- `src/allotaxonograph.ts`: the figure, as standalone SVG.

The original Matlab (gitlab.com/compstorylab/allotaxonometer,
`figallotaxonometer9000.m`) is the specification.

## Examples for the web page

`docs/data/` holds the examples (gzipped `type<TAB>count` files) and `examples.json`, which carries each
example's precomputed α-scale variance curves (top 40) and their peaks α∗,k, found with the PTD
scale-equalizing paper's rule (local maxima with prominence ≥ 1/5 of the curve's maximum, on the grid
0.02, 0.04, …, 3). Rebuild them with

    node --experimental-strip-types scripts/prepare-examples.ts <folder with the paper's corpora files>

The CLI takes `--alpha star` (α∗,1), `--alpha star2`, … to draw at a peak.
