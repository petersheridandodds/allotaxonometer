# allotaxonometer

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25845727.svg)](https://doi.org/10.5281/zenodo.25845727)

Allotaxonographs in JavaScript: the map-and-list comparison of two complex
systems, for rank-turbulence divergence (RTD), probability-turbulence divergence
(PTD), the Jensen β-divergence (the β-divergence symmetrized through the
mixture, exactly Jensen-Shannon at β = 1, tuned by β), Cichocki and Amari's
symmetric α-divergence of type 2 (Jensen-Shannon at α = 0), and other probability-based measures
that are sums over types (JSD, Hellinger, L1, squared Euclidean, triangular χ²,
Canberra, Motyka, ...). Measures that rank types exactly like another (Bray-Curtis,
Gower, Soergel, Kulczynski, Euclidean, Jaccard, Dice, Bhattacharyya, Matusita, Topsøe,
harmonic mean, probabilistic symmetric χ², Clark) are instruments of their own: the map
and list follow the shared per-type sum, and D is the measure's own value. Asymmetric measures (K divergence, Kullback-Leibler,
Pearson and Neyman χ²) and measures that are infinite once a type is in one system only
(Kullback-Leibler, Jeffreys, Kumar-Johnson, Taneja, ...) are there too: the map shows the finite
part, and in place of the list the figure says why D is infinite. Every type is kept. All text in the figure is typeset by
MathJax (one font throughout, as in the papers).

- **PDF and SVG from Node**: `bin/allotax.ts` (bundled as `dist/allotax.mjs`).
- **Interactive page**: `site/instrument/index.html` (the site around it: `site/`), with an alpha dial, instrument picker,
  hover to list a cell's types, search, the top-40 variance plot with the current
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

Online at https://petersheridandodds.github.io/allotaxonometer/ once GitHub Pages is switched on (Settings → Pages → Source: GitHub Actions); `.github/workflows/pages.yml` publishes `site/` on every push to main.


`npm run build`, then serve `site/` (for example `npx serve site`) and open `/instrument/`.
Settings are kept in the URL, e.g. `#measure=ptd&alpha=0.75`.

## Adding a measure

Add an entry to `MEASURES` in `src/measures.ts`: a per-type `term(x1, x2, alpha)`,
plus optionally a closed-form contour `partner` (otherwise solved numerically)
and its formula, as TeX, in `formulaTeX` in `src/allotaxonograph.ts`. Normalization (disjoint systems give 1),
contours, the list and the spread plot follow automatically.

## Layout of the code

- `src/core.ts`: combining two systems, RTD and PTD exactly as in the Matlab.
- `src/measures.ts`: the measure registry.
- `src/contours.ts`: closed-form contours for turbulence divergences.
- `src/spread.ts`: variance of the top-K types' positions along their contours against alpha.
- `src/tex.ts`: TeX to SVG through MathJax, the same in Node and the browser.
- `src/allotaxonograph.ts`: the figure, as standalone SVG.

The original Matlab (gitlab.com/compstorylab/allotaxonometer,
`figallotaxonometer9000.m`) is the specification.

## Examples for the web page

`site/instrument/data/` holds the examples (gzipped `type<TAB>count` files) and `examples.json`, which carries each
example's precomputed α-scale variance curves (top 40) and their peaks α∗,k, found with the PTD
scale-equalizing paper's rule (local maxima with prominence ≥ 1/5 of the curve's maximum, on the grid
0.02, 0.04, …, 3). Rebuild them with

    node --experimental-strip-types scripts/prepare-examples.ts <folder with the paper's corpora files>

The CLI takes `--alpha star` (α∗,1), `--alpha star2`, … to draw at a peak.

## Citation

Dodds, P. S. (2026). Allotaxonometer: allotaxonographs for rank-turbulence, probability-turbulence and other divergences (Version v0.1.0) [Computer software]. Zenodo. https://doi.org/10.5281/zenodo.25845727

```bibtex
@software{dodds2026allotaxonometer-allotaxonographs-for-rank-turbulence-probability-turbulence-and-other-divergences,
  author    = {Dodds, Peter Sheridan},
  title     = {Allotaxonometer: Allotaxonographs for Rank-Turbulence, Probability-Turbulence and Other Divergences},
  version   = {v0.1.0},
  date      = {2026-12-31},
  publisher = {Zenodo},
  doi       = {10.5281/zenodo.25845727},
  url       = {https://github.com/petersheridandodds/allotaxonometer},
}
```

Please also cite the papers the instruments come from (see `CITATION.cff`). Code under the MIT license.
