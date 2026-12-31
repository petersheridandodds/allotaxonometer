// Data preparation for the web allotaxonometer's examples (run in Node, not in the browser):
//   node --experimental-strip-types scripts/prepare-examples.ts <corpora folder>
// For each example it writes site/instrument/data/<id>_1.txt.gz and _2.txt.gz (type<TAB>count, every type kept)
// and adds an entry to site/instrument/data/examples.json with titles and the precomputed alpha-scale variance
// curves (top 40) and their peaks alpha_{*,k} for each tunable instrument, which are too slow to
// compute in a browser for large systems.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { combine } from '../src/core.ts';
import { parseSystem } from '../src/io.ts';
import { MEASURES, values } from '../src/measures.ts';
import { spreadCurve } from '../src/spread.ts';

const SRC = process.argv[2];
const K = 40;
interface Ex { id: string; group: string; title: string; systems: [string, string]; type: string; types: string; files: [string, string] }
const book = (slug: string, title: string, n: number): Ex => ({
  id: `${slug}-${n}grams`, group: 'Books: first half vs second half', title: `${title}, ${n}-grams`,
  systems: [`${title}, first half`, `${title}, second half`], type: `${n}-gram`, types: `${n}-grams`,
  files: [`${slug}-${n}grams_1.txt`, `${slug}-${n}grams_2.txt`],
});
const EXAMPLES: Ex[] = [
  ...[1, 2, 3].flatMap(n => [book('pride-and-prejudice', 'Pride and Prejudice', n), book('moby-dick', 'Moby Dick', n), book('les-miserables', 'Les Misérables', n)]),
  { id: 'pubmed-abstracts-2021-2026', group: 'Language', title: 'PubMed abstracts, 1-grams: 2021 vs 2026', systems: ['PubMed abstracts, 2021', 'PubMed abstracts, 2026'], type: 'word', types: 'words', files: ['pubmed-abstracts-2021-2026_1.txt', 'pubmed-abstracts-2021-2026_2.txt'] },
  { id: 'twitter-1grams-2020-03-12-2020-05-30', group: 'Language', title: 'Twitter 1-grams (letters only): 2020-03-12 vs 2020-05-30', systems: ['Twitter, 2020-03-12', 'Twitter, 2020-05-30'], type: 'word', types: 'words', files: ['twitter-1grams-2020-03-12-2020-05-30_1.txt', 'twitter-1grams-2020-03-12-2020-05-30_2.txt'] },
  { id: 'breeding-birds-1974-2024', group: 'Ecology', title: 'North American breeding birds: 1974 vs 2024', systems: ['Breeding birds, 1974', 'Breeding birds, 2024'], type: 'species', types: 'species', files: ['breeding-birds-1974-2024_1.txt', 'breeding-birds-1974-2024_2.txt'] },
  { id: 'barro-colorado-trees', group: 'Ecology', title: 'Barro Colorado Island trees: 1985 vs 2015', systems: ['BCI trees, 1985', 'BCI trees, 2015'], type: 'species', types: 'species', files: ['barro-colorado-trees_1.txt', 'barro-colorado-trees_2.txt'] },
  { id: 'baby-girl-names-2023-2024', group: 'Baby names (US)', title: 'Girl names: 2023 vs 2024', systems: ['Girl names, 2023', 'Girl names, 2024'], type: 'name', types: 'names', files: ['baby-girl-names-2023-2024_1.txt', 'baby-girl-names-2023-2024_2.txt'] },
  { id: 'baby-girl-names-1974-2024', group: 'Baby names (US)', title: 'Girl names: 1974 vs 2024', systems: ['Girl names, 1974', 'Girl names, 2024'], type: 'name', types: 'names', files: ['baby-girl-names-1974-2024_1.txt', 'baby-girl-names-1974-2024_2.txt'] },
  { id: 'baby-boy-names-1974-2024', group: 'Baby names (US)', title: 'Boy names: 1974 vs 2024', systems: ['Boy names, 1974', 'Boy names, 2024'], type: 'name', types: 'names', files: ['baby-boy-names-1974-2024_1.txt', 'baby-boy-names-1974-2024_2.txt'] },
  ...([['girls', 'Girl'], ['boys', 'Boy']] as const).flatMap(([s, S]) => [['1968', '2018'], ['1998', '2018']].map(([a, b]) => ({
    id: `${s}-${a}-${b}`, group: 'Baby names (US)', title: `${S} names: ${a} vs ${b}`, systems: [`${S} names, ${a}`, `${S} names, ${b}`] as [string, string],
    type: 'name', types: 'names', files: [`site:${s}-${a}.tsv`, `site:${s}-${b}.tsv`] as [string, string],
  }))),
];

const out: any[] = [];
const only = process.argv[3];
const prevPath = 'site/instrument/data/examples.json';
const prev: any[] = existsSync(prevPath) ? JSON.parse(readFileSync(prevPath, 'utf8')).examples : [];
for (const ex of EXAMPLES) {
  if (only && !ex.id.includes(only)) { const p = prev.find(e => e.id === ex.id); if (p) out.push(p); continue; }
  const texts = ex.files.map(f => readFileSync(f.startsWith('site:') ? join('site/instrument/data', f.slice(5)) : join(SRC, f), 'utf8'));
  const [s1, s2] = texts.map(parseSystem);
  texts.forEach((t, i) => writeFileSync(`site/instrument/data/${ex.id}_${i + 1}.txt.gz`, gzipSync(t, { level: 9 })));
  const m = combine(s1, s2);
  const totals: [number, number] = [s1.counts.reduce((a, b) => a + b, 0), s2.counts.reduce((a, b) => a + b, 0)];
  const spread: Record<string, unknown> = {};
  for (const meas of MEASURES.filter(x => x.tunable)) {
    const t0 = Date.now();
    const [x1, x2] = values(m, meas.basis);
    const sp = spreadCurve(meas, x1, x2, totals, K);
    const r = (v: number | null) => (v === null || !Number.isFinite(v) ? null : +v.toPrecision(5));
    spread[meas.id] = { K, alphas: sp.alphas.map(a => +a.toPrecision(6)), variance: sp.variance.map(r), varianceInfinity: r(sp.varianceInfinity), peaks: sp.peaks.map(p => ({ alpha: p.alpha, variance: r(p.variance) })) };
    console.log(`${ex.id} ${meas.id}: ${m.types.length} types, peaks ${sp.peaks.map(p => p.alpha).join(' ')} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }
  const { files, ...meta } = ex;
  out.push({ ...meta, nTypes: m.types.length, spread });
  writeFileSync(prevPath, JSON.stringify({ K, examples: [...out, ...prev.filter(p => !out.some(o => o.id === p.id) && EXAMPLES.some(e => e.id === p.id))] }));
}
writeFileSync(prevPath, JSON.stringify({ K, examples: EXAMPLES.map(e => out.find(o => o.id === e.id)).filter(Boolean) }));
