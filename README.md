# allotaxonometer

JavaScript/TypeScript allotaxonometer: compare two complex systems with
rank-turbulence divergence (RTD), probability-turbulence divergence (PTD),
generalized Jensen-Shannon divergence and allotaxonographs. Runs in Node and
the browser.

Status: core divergences ported (`src/core.ts`). Scene layer, SVG renderer,
CLI and web app to come.

Tests (Node 22+): `node --experimental-strip-types --test test/core.test.ts`

The original Matlab implementation (gitlab.com/compstorylab/allotaxonometer)
serves as the specification. RTD currently matches its normalization exactly.

Papers: Dodds et al., "Allotaxonometry and rank-turbulence divergence" (EPJ Data
Science, 2023); Dodds et al., "Probability-turbulence divergence" (PLOS Complex
Systems, 2026).
