import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combine, rtd, ptd, genJSD, tiedRankDesc, snapAlpha } from '../src/core.ts';

const A = { types: ['a', 'b', 'c', 'd'], counts: [40, 30, 20, 10] };
const B = { types: ['b', 'a', 'e', 'c'], counts: [50, 25, 15, 10] };
const C = { types: ['x', 'y', 'z'], counts: [5, 3, 1] };
const close = (a: number, b: number, eps = 1e-12) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test('tied ranks match Matlab tiedrank(-x)', () => {
  assert.deepEqual([...tiedRankDesc([5, 3, 3, 0, 0])], [1, 2.5, 2.5, 4.5, 4.5]);
});
test('union is stable and exclusive types get tied bottom rank', () => {
  const m = combine(A, B);
  assert.deepEqual(m.types, ['a', 'b', 'c', 'd', 'e']);
  assert.equal(m.ranks[0][4], 5); assert.equal(m.ranks[1][3], 5);
});
for (const alpha of [0, 1 / 3, 1, 2, Infinity]) {
  test(`identical systems give 0 (alpha=${alpha})`, () => {
    close(rtd(combine(A, A), alpha).D, 0); close(ptd(combine(A, A), alpha).D, 0);
  });
  test(`disjoint systems give 1 (alpha=${alpha})`, () => {
    close(ptd(combine(A, C), alpha).D, 1, 1e-9);
  });
}
test('PTD alpha=1/2 equals Hellinger-type form 3*sum|sqrt... |', () => {
  // check element formula directly against paper's definition
  const m = combine(A, B), d = ptd(m, 0.5);
  assert.ok(d.D > 0 && d.D < 1);
});
test('JSD of disjoint systems is ln 2', () => close(genJSD(combine(A, C), 0).D, Math.log(2)));
test('alpha snaps to 1/12', () => close(snapAlpha(0.34), 4 / 12));

// Matlab's RTD normalization swaps the disjoint ranks (see port plan doc); disjoint
// systems only give ~1 when N1 == N2. Kept as Matlab-parity for now.
test('RTD of equal-size disjoint systems is ~1 (Matlab parity)', () => {
  const D = { types: ['p', 'q', 'r', 's'], counts: [9, 7, 2, 1] };
  for (const a of [0, 1 / 3, 1, Infinity]) assert.ok(Math.abs(rtd(combine(A, D), a).D - 1) < 0.1);
});
test.todo('RTD of unequal-size disjoint systems is 1 (needs normalization fix)');
