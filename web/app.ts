// Interactive allotaxonometer: same renderer as the CLI, driven by controls.
import { combine, type Mixed, type System } from '../src/core.ts';
import { allotaxonograph } from '../src/allotaxonograph.ts';
import { MEASURES, measureById, values, compute, measureLabel, alphaPosition, alphaFromPosition } from '../src/measures.ts';
import { spreadCurve, type SpreadCurve } from '../src/spread.ts';
import { parseSystem } from '../src/io.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fig = $('fig'), tip = $('tip'), status = $('status');
const measureSel = $<HTMLSelectElement>('measure'), alphaIn = $<HTMLInputElement>('alpha'), alphaOut = $('alphaOut');

// alpha stops: 0, 1/12, ..., 2 (as in the Matlab dial resolution), then 5/2, 3, 4, 5, 10, infinity
const STOPS = [...Array.from({ length: 25 }, (_, i) => i / 12), 5 / 2, 3, 4, 5, 10, Infinity];
const fmtAlpha = (a: number) => {
  if (a === Infinity) return '∞';
  const n = Math.round(a * 12); const g = gcd(n, 12);
  return n === 0 ? '0' : 12 / g === 1 ? String(n / g) : `${n / g}/${12 / g}`;
};
function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : Math.abs(a); }

interface State { m: Mixed; names: [string, string]; typeName: string; spread: Map<string, SpreadCurve | false>; }
let state: State | null = null;

for (const m of MEASURES) measureSel.add(new Option(measureLabel(m, fmtAlpha), m.id));
const bgSel = $<HTMLSelectElement>('background');
measureSel.value = 'ptd';

function stopsFor(id: string) {
  const top = measureById(id).alphaRange?.[1] ?? Infinity;
  return STOPS.filter(a => (top === Infinity ? true : a < top));
}

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('measure') && MEASURES.some(m => m.id === h.get('measure'))) measureSel.value = h.get('measure')!;
  const stops = stopsFor(measureSel.value);
  alphaIn.max = String(stops.length - 1);
  const a = h.get('alpha');
  const want = a === null ? 1 / 3 : a === 'inf' ? Infinity : +a;
  alphaIn.value = String(Math.max(0, stops.findIndex(s => Math.abs(s - want) < 1e-9)) || stops.findIndex(s => Math.abs(s - 1 / 3) < 1e-9));
  if (h.get('example')) $<HTMLSelectElement>('example').value = h.get('example')!;
}
function writeHash() {
  const a = currentAlpha();
  const p = new URLSearchParams({ measure: measureSel.value, alpha: a === Infinity ? 'inf' : String(+a.toFixed(6)) });
  if (state && !state.names[0].startsWith('file:')) p.set('example', $<HTMLSelectElement>('example').value);
  try { history.replaceState(null, '', '#' + p.toString()); } catch { /* sandboxed frames */ }
}
const currentAlpha = () => stopsFor(measureSel.value)[+alphaIn.value];

function spreadFor(id: string): SpreadCurve | false {
  const s = state!;
  if (!s.spread.has(id)) {
    const meas = measureById(id);
    if (!meas.tunable) s.spread.set(id, false);
    else {
      const [x1, x2] = values(s.m, meas.basis);
      const tot: [number, number] = [s.m.counts[0].reduce((a, b) => a + b, 0), s.m.counts[1].reduce((a, b) => a + b, 0)];
      s.spread.set(id, spreadCurve(meas, x1, x2, tot, 40));
    }
  }
  return s.spread.get(id)!;
}

let raf = 0;
function render() {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => {
    if (!state) return;
    const meas = measureById(measureSel.value);
    $('alphaWrap').style.display = 'none';
    const alpha = currentAlpha();
    alphaOut.textContent = meas.tunable ? `α = ${fmtAlpha(alpha)}` : '';
    const t0 = performance.now();
    fig.innerHTML = allotaxonograph(state.m, {
      measure: meas.id, alpha: meas.tunable ? alpha : 1, spread: spreadFor(meas.id),
      background: bgSel.value as 'split' | 'blue',
      system1Name: state.names[0].replace(/^file:/, ''), system2Name: state.names[1].replace(/^file:/, ''), typeName: state.typeName,
    });
    status.textContent = `${state.m.types.length.toLocaleString()} types · ${Math.round(performance.now() - t0)} ms`;
    writeHash();
    if (found !== null) highlight(found);
  });
}

function load(s1: System, s2: System, names: [string, string], typeName: string) {
  state = { m: combine(s1, s2), names, typeName, spread: new Map() };
  const dl = $('types'); dl.innerHTML = '';
  // offer the 2,000 most common types for autocomplete
  const order = state.m.types.map((t, i) => [t, state!.m.counts[0][i] + state!.m.counts[1][i]] as const).sort((a, b) => b[1] - a[1]).slice(0, 2000);
  for (const [t] of order) dl.appendChild(new Option(t));
  found = null;
  render();
}

async function loadExample() {
  const [a, b] = $<HTMLSelectElement>('example').value.split('|');
  status.textContent = 'loading…';
  const embedded = (window as any).ALLOTAX_DATA as Record<string, string> | undefined;
  const [ta, tb] = await Promise.all([a, b].map(f => embedded?.[f] ?? fetch(`data/${f}.tsv`).then(r => r.text())));
  const nice = (f: string) => { const [sex, y] = f.split('-'); return `${sex === 'boys' ? 'Boy' : 'Girl'} names, ${y}`; };
  load(parseSystem(ta), parseSystem(tb), [nice(a), nice(b)], 'name');
}

// ---------------------------------------------------------------- interaction
let found: number | null = null;
function highlight(k: number) {
  fig.querySelectorAll('.hl').forEach(e => e.classList.remove('hl'));
  fig.querySelectorAll('.hlbox').forEach(e => e.remove());
  for (const c of fig.querySelectorAll<SVGPolygonElement>('.cell')) {
    if ((' ' + c.dataset.members + ' ').includes(' ' + k + ' ')) { c.classList.add('hl'); c.parentNode!.appendChild(c); break; }
  }
  fig.querySelectorAll<SVGTextElement>(`.label[data-k="${k}"]`).forEach(e => {
    e.classList.add('hl');
    const b = e.getBBox();
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r.setAttribute('class', 'hlbox');
    for (const [a, v] of [['x', b.x - 4], ['y', b.y - 2], ['width', b.width + 8], ['height', b.height + 4], ['rx', 3]] as const) r.setAttribute(a, String(v));
    e.parentNode!.appendChild(r); e.parentNode!.appendChild(e);
  });
  fig.querySelectorAll<SVGGElement>(`.row[data-k="${k}"]`).forEach(e => e.classList.add('hl'));
}

function describe(k: number, el?: Float64Array) {
  const m = state!.m;
  const r = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return `<tr><td><b>${escapeHtml(m.types[k])}</b></td><td class="num">${r(m.counts[0][k])} · ${r(m.counts[1][k])}</td><td class="num">rank ${r(m.ranks[0][k])}⇌${r(m.ranks[1][k])}</td>${el ? `<td class="num">${(100 * el[k]).toPrecision(2)}%</td>` : ''}</tr>`;
}
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

let elCache: { key: string; el: Float64Array } | null = null;
function elements() {
  const key = measureSel.value + '|' + alphaIn.value;
  if (!elCache || elCache.key !== key) {
    const meas = measureById(measureSel.value);
    elCache = { key, el: compute(meas, state!.m, meas.tunable ? currentAlpha() : 1).elements };
  }
  return elCache.el;
}

fig.addEventListener('mousemove', ev => {
  const t = ev.target as Element;
  if (t.classList.contains('cell')) {
    const ks = (t as SVGElement).dataset.members!.split(' ').map(Number);
    const el = elements();
    ks.sort((a, b) => el[b] - el[a]);
    tip.innerHTML = `<div style="color:#6b6b6b;margin-bottom:3px">${ks.length.toLocaleString()} type${ks.length > 1 ? 's' : ''} in this cell · counts · ranks · contribution</div><table>${ks.slice(0, 12).map(k => describe(k, el)).join('')}</table>${ks.length > 12 ? `<div style="color:#6b6b6b">… and ${ks.length - 12} more</div>` : ''}`;
    tip.style.display = 'block';
    tip.style.left = Math.min(ev.clientX + 14, innerWidth - 360) + 'px';
    tip.style.top = ev.clientY + 14 + 'px';
  } else tip.style.display = 'none';
});
fig.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
fig.addEventListener('click', ev => {
  const row = (ev.target as Element).closest('.row') as SVGGElement | null;
  if (row) { found = +row.dataset.k!; highlight(found); }
});

$('find').addEventListener('change', e => {
  const v = (e.target as HTMLInputElement).value.trim().toLowerCase();
  if (!state || !v) { found = null; render(); return; }
  const k = state.m.types.findIndex(t => t.toLowerCase() === v);
  if (k < 0) { status.textContent = `“${v}” not found`; return; }
  found = k; highlight(k);
  const el = elements();
  status.innerHTML = `<table style="display:inline">${describe(k, el)}</table>`;
});

measureSel.addEventListener('change', () => {
  const prev = currentAlpha();
  const stops = stopsFor(measureSel.value);
  alphaIn.max = String(stops.length - 1);
  let i = stops.findIndex(s => s >= prev); if (i < 0) i = stops.length - 1;
  alphaIn.value = String(i);
  render();
});
alphaIn.addEventListener('input', render);
bgSel.addEventListener('change', render);

// the alpha scale at top left (and the variance plot) select alpha: click or drag along them
let dragging: SVGGElement | null = null;
function alphaFromPointer(g: SVGGElement, ev: PointerEvent) {
  const svg = g.ownerSVGElement!, pt = svg.createSVGPoint();
  pt.x = ev.clientX; pt.y = ev.clientY;
  const u = pt.matrixTransform(svg.getScreenCTM()!.inverse());
  const t = Math.max(0, Math.min(1, (u.x - +g.dataset.x0!) / +g.dataset.w!)) * +g.dataset.tmax!;
  const stops = stopsFor(measureSel.value);
  let best = 0;
  stops.forEach((a, i) => { if (Math.abs(alphaPosition(a) - t) < Math.abs(alphaPosition(stops[best]) - t)) best = i; });
  if (String(best) !== alphaIn.value) { alphaIn.value = String(best); render(); }
}
fig.addEventListener('pointerdown', ev => {
  const g = (ev.target as Element).closest('.dial') as SVGGElement | null;
  if (!g) return;
  dragging = g; fig.setPointerCapture(ev.pointerId); ev.preventDefault();
  alphaFromPointer(g, ev);
});
fig.addEventListener('pointermove', ev => {
  if (!dragging) return;
  const g = fig.querySelector<SVGGElement>(`.dial[data-role="${dragging.dataset.role}"]`) ?? dragging;
  alphaFromPointer(g, ev);
});
fig.addEventListener('pointerup', () => { dragging = null; });
void alphaFromPosition;
document.addEventListener('keydown', e => {
  if ((e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'range') return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    alphaIn.value = String(Math.min(+alphaIn.max, Math.max(0, +alphaIn.value + (e.key === 'ArrowRight' ? 1 : -1)))); render();
  }
});
$('example').addEventListener('change', loadExample);
$('svgBtn').addEventListener('click', () => {
  const svg = fig.innerHTML;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  a.download = `allotaxonograph-${measureSel.value}-alpha-${fmtAlpha(currentAlpha()).replace('/', '_')}.svg`;
  a.click();
});
$('printBtn').addEventListener('click', () => { try { print(); } catch { status.textContent = 'Printing is blocked here; use Copy SVG.'; } });
$('copyBtn').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(fig.innerHTML); status.textContent = 'SVG copied to the clipboard.'; }
  catch { status.textContent = 'Copy was refused by the browser.'; }
});

// files
const drop = $('drop'), files = $<HTMLInputElement>('files');
$('pick').addEventListener('click', e => { e.preventDefault(); files.click(); });
files.addEventListener('change', () => useFiles([...files.files!]));
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); useFiles([...e.dataTransfer!.files]); });
async function useFiles(fs: File[]) {
  if (fs.length !== 2) { status.textContent = 'Please give exactly two files.'; return; }
  const [a, b] = await Promise.all(fs.map(f => f.text()));
  const strip = (n: string) => n.replace(/\.(tsv|csv|txt)$/i, '');
  load(parseSystem(a), parseSystem(b), ['file:' + strip(fs[0].name), 'file:' + strip(fs[1].name)], 'type');
}

readHash();
loadExample();
