// Usage: node --experimental-strip-types examples/babynames.ts <names-dir> <year1> <year2> <rtd|ptd> <alpha> <out.svg>
import { readFileSync, writeFileSync } from 'node:fs';
import { combine } from '../src/core.ts';
import { allotaxonograph, type Instrument } from '../src/allotaxonograph.ts';

const [dir, y1, y2, inst, alphaStr, out] = process.argv.slice(2);
const load = (year: string) => {
  const types: string[] = [], counts: number[] = [];
  for (const line of readFileSync(`${dir}/names-boys${year}.txt`, 'utf8').split('\n')) {
    const [name, , c] = line.split(','); if (name && c) { types.push(name); counts.push(+c); }
  }
  return { types, counts };
};
const alpha = alphaStr === 'inf' ? Infinity : eval(alphaStr) as number;
const m = combine(load(y1), load(y2));
writeFileSync(out, allotaxonograph(m, {
  instrument: inst as Instrument, alpha,
  system1Name: `Boy names, ${y1}`, system2Name: `Boy names, ${y2}`, typeName: 'name',
}));
console.log(out, m.types.length, 'types');
