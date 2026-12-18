# allotax-js (prototype)

TypeScript port of Peter Dodds's Matlab allotaxonometry code
(`~/realms/allotaxonometry/code/matlab/scripts-divergences`).

Run tests (Node 22+): `node --experimental-strip-types --test test/core.test.ts`

`src/core.ts`: combine, tiedRankDesc, rtd, ptd, genJSD, entropyDiff, snapAlpha.
RTD keeps Matlab's normalization exactly, including the apparent swap of the
disjoint ranks (see the port plan doc).
