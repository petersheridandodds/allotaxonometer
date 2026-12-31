// Interactive allotaxonometer: same renderer as the CLI, driven by controls.
import { combine, type Mixed, type System } from '../src/core.ts';
import { allotaxonograph, mapPoint, mapLabel, cellMembers, cellOf } from '../src/allotaxonograph.ts';
import { MEASURES, measureById, values, compute, measureLabel, infiniteFor, type Param, type Measure } from '../src/measures.ts';
import { spreadCurve, type SpreadCurve } from '../src/spread.ts';
import { parseSystem } from '../src/io.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fig = $('fig'), tip = $('tip'), status = $('status');
const measureSel = $<HTMLSelectElement>('measure'), exampleSel = $<HTMLSelectElement>('example');

// Each tunable instrument's parameter has its own stops (for RTD/PTD alpha: 0, 1/12, ..., 2, the Matlab dial
// resolution, then 5/2, 3, 4, 5, 10, infinity); the scale-equalizing peaks of the current instrument are added to these.
const fmtAlpha = (a: number) => {
  if (a === Infinity) return '∞';
  const n = Math.round(a * 12);
  if (Math.abs(a * 12 - n) > 1e-6) return String(+a.toFixed(2));
  const g = gcd(n, 12);
  return n === 0 ? '0' : 12 / g === 1 ? String(n / g) : `${n / g}/${12 / g}`;
};
/** Long names shortened as on the map (20 characters: the start, ..., the last 3); the full name shows on hover. */
const abbrev = (w: string, n = 20) => (w.length > n ? w.slice(0, n - 6) + '...' + w.slice(-3) : w);
function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : Math.abs(a); }

interface Example { id: string; group: string; title: string; systems: [string, string]; type: string; types: string; nTypes: number; spread: Record<string, any> }
interface State { top40?: Set<number>; m: Mixed; names: [string, string]; typeName: string; typePlural: string; tie: Float64Array; spread: Map<string, SpreadCurve | false>; pre?: Record<string, any> }
let state: State | null = null;
let examples: Example[] = [];
let alpha = 1 / 3;

/** A tunable measure that is infinite, for some setting of its parameter, once a type is in one system only. */
function canExplode(m: Measure): boolean {
  if (m.id === 'rtd' || m.id === 'ptd') return false;   // finite by construction (normalized)
  const p = m.param!, hi = Number.isFinite(p.hi) ? p.hi : 20;
  for (let i = 1; i < 60; i++) { const [a, b] = infiniteFor(m, p.lo + (hi - p.lo) * i / 60); if (a || b) return true; }
  return false;
}

{ // instruments: tunable first, then one group per effective alpha
  const groups = new Map<string, HTMLOptGroupElement>();
  for (const m of MEASURES) {
    const [i1, i2] = infiniteFor(m);
    const inf = m.tunable ? canExplode(m) : i1 || i2;
    const key = m.tunable ? 'Tunable' : m.asymmetric && !inf && m.effectiveAlpha === undefined ? 'Asymmetric' : `α ${m.approxAlpha ? '≈' : '='} ${fmtAlpha(m.effectiveAlpha ?? NaN)}`;
    if (!groups.has(key)) { const g = document.createElement('optgroup'); g.label = key; groups.set(key, g); measureSel.appendChild(g); }
    groups.get(key)!.appendChild(new Option((inf ? '💥 ' : '') + measureLabel(m, fmtAlpha) + (m.asymmetric ? ', asymmetric' : ''), m.id));
  }
  // fixed-α groups alphabetical, so readers can find the measure they know
  for (const [k, g] of groups) if (k !== 'Tunable') [...g.children].sort((x, y) => x.textContent!.replace('💥 ', '').localeCompare(y.textContent!.replace('💥 ', ''))).forEach(o => g.appendChild(o));
  // exact before approximate: α = x ahead of α ≈ x
  for (const [k, g] of groups) if (k.includes('≈')) { const e = groups.get(k.replace('≈', '=')); if (e) measureSel.insertBefore(e, g); }
  // a note at the top: what the burst means
  const note = new Option('Note: 💥 means the divergence is (or can be) infinite if a type is in one system only', ''); note.disabled = true;
  measureSel.insertBefore(note, measureSel.firstChild);
  // each fixed-α group starts with PTD at that α (value ptd@α: picks the tunable PTD and sets α)
  const ptd = measureById('ptd');
  for (const [k, g] of groups) {
    const a = k.match(/^α [=≈] (.+)$/)?.[1];
    if (!a) continue;
    const v = a === '∞' ? Infinity : a.includes('/') ? +a.split('/')[0] / +a.split('/')[1] : +a;
    if (!(v >= ptd.param!.lo && v <= ptd.param!.hi) || [...g.children].some(o => (o as HTMLOptionElement).value.startsWith('ptd@'))) continue;
    g.insertBefore(new Option(`${ptd.name} (α=${a})`, `ptd@${v}`), g.firstChild);
  }
  // dividers: under the note and before each group
  for (const g of groups.values()) measureSel.insertBefore(document.createElement('hr'), g);
  measureSel.value = 'ptd';
}

const paramOf = (id: string): Param => measureById(id).param!;
let lastParam: Param | null = null;
function peaksFor(id: string): number[] {
  const sp = state && measureById(id).tunable ? spreadFor(id) : false;
  return sp ? sp.peaks.map(p => p.alpha) : [];
}
function stopsFor(id: string) {
  const p = paramOf(id);
  return [...new Set([...p.stops, ...peaksFor(id)])].filter(a => a >= p.lo && a <= p.hi).sort((a, b) => a - b);
}
function clampAlpha() {
  const p = paramOf(measureSel.value);
  // a different parameter (alpha -> beta, or the type-2 alpha) starts at its own default
  if (lastParam && lastParam !== p) alpha = p.default;
  lastParam = p;
  const s = stopsFor(measureSel.value);
  if (!s.includes(alpha)) alpha = s.reduce((b, a) => (Math.abs(p.pos(a) - p.pos(alpha)) < Math.abs(p.pos(b) - p.pos(alpha)) ? a : b), s[0]);
}

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('measure') && MEASURES.some(m => m.id === h.get('measure'))) measureSel.value = h.get('measure')!;
  const a = h.get('alpha');
  if (a !== null) alpha = a === 'inf' ? Infinity : +a;
  if (h.get('example')) exampleSel.dataset.want = h.get('example')!;
}
function writeHash() {
  const p = new URLSearchParams({ measure: measureSel.value, alpha: alpha === Infinity ? 'inf' : String(+alpha.toFixed(6)) });
  if (state && !state.names[0].startsWith('file:')) p.set('example', exampleSel.value);
  try { history.replaceState(null, '', '#' + p.toString()); } catch { /* sandboxed frames */ }
}

function spreadFor(id: string): SpreadCurve | false {
  const s = state!;
  if (!s.spread.has(id)) {
    const meas = measureById(id), pre = s.pre?.[id];
    if (!meas.tunable) s.spread.set(id, false);
    else if (pre) s.spread.set(id, { ...pre, variance: pre.variance.map((v: number | null) => v ?? NaN), mad: [], madInfinity: null });
    else {
      const [x1, x2] = values(s.m, meas.basis);
      let t1 = 0, t2 = 0; for (let i = 0; i < s.m.types.length; i++) { t1 += s.m.counts[0][i]; t2 += s.m.counts[1][i]; }
      s.spread.set(id, spreadCurve(meas, x1, x2, [t1, t2], 40));
    }
  }
  return s.spread.get(id)!;
}

// loading indicator over the middle of the map, with the current figure blurred underneath
const busy = $('busy'), busyText = $('busyText');
function setBusy(text: string | null) {
  if (text === null) { fig.classList.remove('loading'); busy.hidden = true; return; }
  busyText.textContent = text; busy.hidden = false; fig.classList.add('loading');
}
const nextPaint = () => new Promise<void>(r => requestAnimationFrame(() => setTimeout(r, 0)));

let raf = 0;
// theme: light (cream), dark, or the system's, kept between visits.
const themeSel = document.getElementById('theme') as HTMLSelectElement;
themeSel.value = localStorage.getItem('allotax-theme') ?? 'system';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
function themeNow(): 'light' | 'dark' { return themeSel.value === 'system' ? (darkQuery.matches ? 'dark' : 'light') : themeSel.value as 'light' | 'dark'; }
function applyTheme() { document.documentElement.dataset.theme = themeNow(); }
applyTheme();
themeSel.addEventListener('change', () => { localStorage.setItem('allotax-theme', themeSel.value); applyTheme(); render(); });
// phones and narrow windows: list below the map
const phoneQuery = window.matchMedia('(max-width: 760px)');
phoneQuery.addEventListener('change', () => render());
darkQuery.addEventListener('change', () => { if (themeSel.value === 'system') { applyTheme(); render(); } });

function render() {
  cancelAnimationFrame(raf);
  // large systems take a moment: show the indicator first, then draw
  if (state && state.m.types.length > 200000 && busy.hidden) setBusy(`computing contributions for ${state.m.types.length.toLocaleString()} ${state.typePlural}…`);
  raf = requestAnimationFrame(() => setTimeout(() => {
    if (!state) return;
    const meas = measureById(measureSel.value);
    if (meas.tunable) clampAlpha();
    const t0 = performance.now();
    fig.innerHTML = allotaxonograph(state.m, {
      measure: meas.id, alpha: meas.tunable ? alpha : 1, spread: spreadFor(meas.id),
      background: 'split',   // Peter 2026-12-30: grey | blue only, no choice
      theme: themeNow(), layout: phoneQuery.matches ? 'tall' : 'wide',
      system1Name: state.names[0].replace(/^file:/, ''), system2Name: state.names[1].replace(/^file:/, ''),
      typeName: state.typeName, typeNamePlural: state.typePlural,
    });
    status.textContent = `${state.m.types.length.toLocaleString()} types · ${Math.round(performance.now() - t0)} ms`;
    writeHash();
    if (found !== null) highlight(found);
    setBusy(null);
  }, 0));
}

/** Fixed pseudo-random key per type (FNV-1a hash of its name): breaks ties in cell pop-ups the same way every time. */
function tieKeys(types: string[]): Float64Array {
  return Float64Array.from(types, t => { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0) / 4294967296; });
}

function load(s1: System, s2: System, names: [string, string], typeName: string, typePlural: string, pre?: Record<string, any>) {
  const m = combine(s1, s2);
  state = { m, names, typeName, typePlural, tie: tieKeys(m.types), spread: new Map(), pre };
  elCache = null;
  const dl = $('types'); dl.innerHTML = '';
  const order = m.types.map((t, i) => [t, m.counts[0][i] + m.counts[1][i]] as const).sort((a, b) => b[1] - a[1]).slice(0, 2000);
  for (const [t] of order) dl.appendChild(new Option(t));
  found = null;
  render();
}

async function fetchText(name: string): Promise<string> {
  const embedded = (window as any).ALLOTAX_DATA as Record<string, string> | undefined;
  if (embedded?.[name]) return embedded[name];
  const r = await fetch(`data/${name}.txt.gz`);
  if (!r.ok) throw new Error(`data/${name}.txt.gz: ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return new TextDecoder().decode(buf);   // already decompressed by the server
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

async function loadExamples() {
  const embedded = (window as any).ALLOTAX_EXAMPLES;
  examples = (embedded ?? await (await fetch('data/examples.json')).json()).examples;
  const groups = new Map<string, HTMLOptGroupElement>();
  for (const e of examples) {
    if (!groups.has(e.group)) { const g = document.createElement('optgroup'); g.label = e.group; groups.set(e.group, g); exampleSel.appendChild(g); }
    groups.get(e.group)!.appendChild(new Option(e.title, e.id));
  }
  const want = exampleSel.dataset.want;
  exampleSel.value = want && examples.some(e => e.id === want) ? want : 'pride-and-prejudice-2grams';
}

async function loadExample() {
  const e = examples.find(x => x.id === exampleSel.value)!;
  status.textContent = `loading ${e.nTypes.toLocaleString()} ${e.types}…`;
  setBusy(`loading ${e.title}: ${e.nTypes.toLocaleString()} ${e.types}…`);
  const [ta, tb] = await Promise.all([fetchText(`${e.id}_1`), fetchText(`${e.id}_2`)]);
  setBusy(`counting and ranking ${e.nTypes.toLocaleString()} ${e.types}…`);
  await nextPaint();
  load(parseSystem(ta), parseSystem(tb), e.systems, e.type, e.types, e.spread);
}

// ---------------------------------------------------------------- interaction
let found: number | null = null;
function highlight(k: number) {
  fig.querySelectorAll('.hl').forEach(e => e.classList.remove('hl'));
  fig.querySelectorAll('.hlbox, .seldot, .label.added').forEach(e => e.remove());
  // a type without a label on the map gets one while selected, and every selected type a dot at its exact place
  const svg = fig.querySelector('svg'), pt = mapPoint?.(k);
  if (svg && pt && !fig.querySelector(`.label[data-k="${k}"]`)) svg.insertAdjacentHTML('beforeend', mapLabel(abbrev(state!.m.types[k]), pt.x, pt.y, pt.side, k));
  const c = cellOf ? fig.querySelector<SVGPolygonElement>(`.cell[data-cell="${cellOf(k)}"]`) : null;
  if (c) { c.classList.add('hl'); c.parentNode!.appendChild(c); }
  fig.querySelectorAll<SVGTextElement>(`.label[data-k="${k}"]`).forEach(e => {
    e.classList.add('hl');
    const b = e.getBBox();
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r.setAttribute('class', 'hlbox');
    for (const [a, v] of [['x', b.x - 4], ['y', b.y - 2], ['width', b.width + 8], ['height', b.height + 4], ['rx', 3]] as const) r.setAttribute(a, String(v));
    e.parentNode!.appendChild(r); e.parentNode!.appendChild(e);
  });
  fig.querySelectorAll<SVGGElement>(`.row[data-k="${k}"]`).forEach(e => e.classList.add('hl'));
  if (svg && pt) svg.insertAdjacentHTML('beforeend', `<circle class="seldot" cx="${pt.x.toFixed(2)}" cy="${pt.y.toFixed(2)}" r="3.5" fill="currentColor" stroke="var(--fig)" stroke-width="1.2" style="color: var(--ink)"/>`);
}

function describe(k: number, el?: Float64Array) {
  const m = state!.m;
  const r = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return `<tr><td class="name" title="${escapeHtml(m.types[k])}">${escapeHtml(abbrev(m.types[k]))}</td><td class="num">${r(m.counts[0][k])}</td><td class="lr">⇔</td><td class="num l">${r(m.counts[1][k])}</td><td class="num sep">${r(m.ranks[0][k])}</td><td class="lr">⇔</td><td class="num l">${r(m.ranks[1][k])}</td>${el ? `<td class="num sep">${(100 * el[k]).toPrecision(2)}%</td>` : ''}</tr>`;
}
const TABLE_HEAD = (typeName: string, el: boolean) =>
  `<thead><tr><th class="name">${typeName}</th><th colspan="3">counts</th><th colspan="3" class="sep">ranks</th>${el ? '<th class="sep">contribution</th>' : ''}</tr></thead>`;
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

let elCache: { key: string; el: Float64Array } | null = null;
function elements() {
  const key = measureSel.value + '|' + alpha;
  if (!elCache || elCache.key !== key) {
    const meas = measureById(measureSel.value);
    const r = compute(meas, state!.m, meas.tunable ? alpha : 1);
    elCache = { key, el: r.elements };
    state!.top40 = new Set(r.order.slice(0, 40));
  }
  return elCache.el;
}

function cellTip(ev: MouseEvent) {
  const t = ev.target as Element;
  if (t.classList.contains('cell') && !dragging) {
    const ks = cellMembers?.((t as SVGElement).dataset.cell!) ?? [];
    const el = elements(), tie = state!.tie;
    // largest contributions first; equal contributions (tied ranks or counts) in a fixed random order
    ks.sort((a, b) => el[b] - el[a] || tie[a] - tie[b]);
    let share = 0; for (const k of ks) share += el[k];
    const more = ks.length > 10 ? `<tr class="more"><td colspan="8">… and ${(ks.length - 10).toLocaleString()} more</td></tr>` : '';
    const total = `<tr class="total"><td colspan="7">Total contribution${ks.length > 1 ? ` (all ${ks.length.toLocaleString()})` : ''}</td><td class="num sep">${(100 * share).toPrecision(2)}%</td></tr>`;
    const inTop = ks.filter(k => state!.top40!.has(k)), n = ks.length, kTop = inTop.length;
    const sentence = n === 1 ? (kTop ? 'In the top 40.' : 'Not in the top 40.')
      : n === 2 ? (kTop === 2 ? 'Both are in the top 40.' : kTop === 1 ? `${escapeHtml(state!.m.types[inTop[0]])} is in the top 40.` : 'Neither are in the top 40.')
      : kTop === n ? 'All are in the top 40.' : kTop === 0 ? 'None are in the top 40.' : `${kTop} ${kTop === 1 ? 'is' : 'are'} in the top 40.`;
    const note = `<div class="note2">${sentence}</div>`;
    tip.innerHTML = `<div class="cap">${ks.length.toLocaleString()} ${ks.length > 1 ? state!.typePlural : state!.typeName} in this cell${ks.length > 10 ? ', 10 shown' : ''}</div><table>${TABLE_HEAD(state!.typeName, true)}<tbody>${ks.slice(0, 10).map(k => describe(k, el)).join('')}${more}</tbody><tfoot>${total}</tfoot></table>${note}`;
    tip.style.display = 'block';
    tip.style.left = Math.max(4, Math.min(ev.clientX + 14, innerWidth - tip.offsetWidth - 4)) + 'px';
    const h = tip.offsetHeight;
    tip.style.top = (ev.clientY + 14 + h > innerHeight ? Math.max(4, ev.clientY - 14 - h) : ev.clientY + 14) + 'px';
  } else tip.style.display = 'none';
}
fig.addEventListener('mousemove', cellTip);
// on touch screens the browser sends mouseleave right after a tap: keep the list up until the next tap
let touch = false;
addEventListener('pointerdown', ev => { touch = ev.pointerType === 'touch'; if (touch && !fig.contains(ev.target as Node)) tip.style.display = 'none'; }, true);
fig.addEventListener('mouseleave', () => { if (!touch) tip.style.display = 'none'; });
fig.addEventListener('click', ev => {
  const row = (ev.target as Element).closest('.row') as SVGGElement | null;
  if (row) { found = +row.dataset.k!; highlight(found); }
  else cellTip(ev);  // a tap on a phone shows (or hides) the cell's list
});

$('find').addEventListener('change', e => {
  const v = (e.target as HTMLInputElement).value.trim().toLowerCase();
  if (!state || !v) { found = null; render(); return; }
  const k = state.m.types.findIndex(t => t.toLowerCase() === v);
  if (k < 0) { status.textContent = `“${v}” not found`; return; }
  found = k; highlight(k);
  status.innerHTML = `<table class="found">${TABLE_HEAD(state.typeName, true)}<tbody>${describe(k, elements())}</tbody></table>`;
});

measureSel.addEventListener('change', () => {
  // PTD at a group's α: switch to the tunable PTD with that α
  const v = measureSel.value;
  if (v.startsWith('ptd@')) { alpha = +v.slice(4); measureSel.value = 'ptd'; lastParam = paramOf('ptd'); }
  render();
});

// the alpha scale at top left (and the variance plot) select alpha: click or drag along them.
// Positions snap to the nearest stop, and to a scale-equalizing peak alpha_{*,k} within 12 px of it.
let dragging: string | null = null;
function alphaFromPointer(g: SVGGElement, ev: PointerEvent) {
  const svg = g.ownerSVGElement!, pt = svg.createSVGPoint();
  pt.x = ev.clientX; pt.y = ev.clientY;
  const u = pt.matrixTransform(g.getScreenCTM()!.inverse());   // the dial's own coordinates (phones scale it)
  const w = +g.dataset.w!, p = paramOf(measureSel.value);
  const t = Math.max(0, Math.min(1, (u.x - +g.dataset.x0!) / w));
  const near = (a: number) => Math.abs(p.pos(a) - t);
  const peak = peaksFor(measureSel.value).filter(a => near(a) * w < 12).sort((a, b) => near(a) - near(b))[0];
  const stops = stopsFor(measureSel.value);
  const next = peak ?? stops.reduce((b, a) => (near(a) < near(b) ? a : b), stops[0]);
  if (next !== alpha) { alpha = next; render(); }
}
fig.addEventListener('pointerdown', ev => {
  const g = (ev.target as Element).closest('.dial') as SVGGElement | null;
  if (!g) return;
  dragging = g.dataset.role!; fig.setPointerCapture(ev.pointerId); ev.preventDefault();
  tip.style.display = 'none';
  alphaFromPointer(g, ev);
});
fig.addEventListener('pointermove', ev => {
  if (!dragging) return;
  const g = fig.querySelector<SVGGElement>(`.dial[data-role="${dragging}"]`);
  if (g) alphaFromPointer(g, ev);
});
fig.addEventListener('pointerup', () => { dragging = null; });
document.addEventListener('keydown', e => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const s = stopsFor(measureSel.value), i = s.indexOf(alpha);
    alpha = s[Math.min(s.length - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)))]; render();
  }
});
exampleSel.addEventListener('change', loadExample);
$('svgBtn').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([fig.innerHTML], { type: 'image/svg+xml' }));
  a.download = `allotaxonograph-${measureSel.value}-alpha-${fmtAlpha(alpha).replace('/', '_')}.svg`;
  a.click();
});
// print / PDF: the page is exactly the figure's cream plate (its viewBox in CSS pixels), one page, no margins
const pageStyle = document.createElement('style'); document.head.appendChild(pageStyle);
addEventListener('beforeprint', () => {
  const vb = fig.querySelector('svg')?.viewBox.baseVal;
  if (vb) pageStyle.textContent = `@page { size: ${vb.width}px ${vb.height}px; margin: 0; }`;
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
  setBusy('reading your files…');
  const [a, b] = await Promise.all(fs.map(f => f.text()));
  setBusy('counting, ranking and computing the variance curves…');
  await nextPaint();
  const strip = (n: string) => n.replace(/\.(tsv|csv|txt)$/i, '');
  load(parseSystem(a), parseSystem(b), ['file:' + strip(fs[0].name), 'file:' + strip(fs[1].name)], 'type', 'types');
}

readHash();
setBusy('loading examples…');
loadExamples().then(loadExample).catch(err => { setBusy(null); status.textContent = String(err); });
