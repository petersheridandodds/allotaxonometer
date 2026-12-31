#!/usr/bin/env node
// allotax: allotaxonographs from the command line.
//
//   allotax <system1> <system2> [options]
//
// Inputs: one type per line, "type<TAB or comma>count" (a header line is skipped).
// Options:
//   --measure <id>      an id from the list below            (default ptd)
//   --alpha <a>         the instrument's parameter (alpha, or beta for beta): e.g. 1/3, 0.75, inf,
//                       star (= alpha_{*,1}), star2, ...   (default 1/3 for RTD/PTD, 1 for beta, 0 for alpha2)
//   --sweep             flipbook: one page per dial stop (PDF only)
//   --names "A|B"       system names                 (default: file names)
//   --type <word>       type name, e.g. word         (default type)
//   --theme <t>         light (cream) or dark          (default light)
//   --mark <m>          exclusive types: patch, brace or none (default patch)
//   -o, --out <file>    .svg or .pdf                 (default allotaxonograph.pdf)
//   --chrome <path>     browser used to print PDFs   (default: found automatically)
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { combine, type System } from '../src/core.ts';
import { parseSystem } from '../src/io.ts';
import { allotaxonograph } from '../src/allotaxonograph.ts';
import { MEASURES, measureById, values } from '../src/measures.ts';
import { spreadCurve } from '../src/spread.ts';

function parseArgs(argv: string[]) {
  const pos: string[] = [], opt: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o') opt.out = argv[++i];
    else if (a.startsWith('--')) { const k = a.slice(2); if (k === 'sweep' || k === 'help') opt[k] = true; else opt[k] = argv[++i]; }
    else pos.push(a);
  }
  return { pos, opt };
}

export const readSystem = (path: string): System => parseSystem(readFileSync(path, 'utf8'));

const parseAlpha = (s: string) => (/^inf/i.test(s) ? Infinity : s.includes('/') ? +s.split('/')[0] / +s.split('/')[1] : +s);

function findChrome(given?: string): string {
  const c = [given, process.env.CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean) as string[];
  const f = c.find(p => existsSync(p));
  if (!f) throw new Error('No Chrome/Chromium found for PDF output; pass --chrome <path> or write .svg');
  return f;
}

/** Print SVG pages to one PDF with headless Chrome (fonts come from the system). */
export function svgsToPdf(svgs: string[], out: string, chrome: string) {
  const dir = mkdtempSync(join(tmpdir(), 'allotax-'));
  const w = 1540, h = 940;
  const html = `<!doctype html><meta charset="utf-8"><style>@page{size:${w}px ${h}px;margin:0}body{margin:0}
    .p{width:${w}px;height:${h}px;page-break-after:always;overflow:hidden}.p:last-child{page-break-after:auto}</style>
    ${svgs.map(s => `<div class="p">${s}</div>`).join('\n')}`;
  writeFileSync(join(dir, 'f.html'), html);
  execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-pdf-header-footer',
    `--print-to-pdf=${resolve(out)}`, 'file://' + join(dir, 'f.html')], { stdio: 'ignore' });
  rmSync(dir, { recursive: true, force: true });
}

const USAGE = "allotax: allotaxonographs from the command line.\n\n  allotax <system1> <system2> [options]\n\nInputs: one type per line, \"type<TAB or comma>count\" (a header line is skipped).\nOptions:\n  --measure <id>      an id from the list below            (default ptd)\n  --alpha <a>         the instrument's parameter (alpha, or beta for beta): e.g. 1/3, 0.75, inf,\n                      star (= alpha_{*,1}), star2, ...   (default 1/3 for RTD/PTD, 1 for beta, 0 for alpha2)\n  --sweep             flipbook: one page per dial stop (PDF only)\n  --names \"A|B\"       system names                 (default: file names)\n  --type <word>       type name, e.g. word         (default type)\n  --theme <t>         light (cream) or dark          (default light)\n  --mark <m>          exclusive types: patch, brace or none (default patch)\n  -o, --out <file>    .svg or .pdf                 (default allotaxonograph.pdf)\n  --chrome <path>     browser used to print PDFs   (default: found automatically)";

function main() {
  const { pos, opt } = parseArgs(process.argv.slice(2));
  if (opt.help || pos.length !== 2) {
    console.log(USAGE);
    console.log('Measures: ' + MEASURES.map(m => `${m.id} (${m.name})`).join(', '));
    process.exit(pos.length === 2 ? 0 : 1);
  }
  const [f1, f2] = pos;
  const names = typeof opt.names === 'string' ? opt.names.split('|') : [basename(f1), basename(f2)];
  const meas = measureById((opt.measure as string) ?? 'ptd');
  const out = (opt.out as string) ?? 'allotaxonograph.pdf';
  const m = combine(readSystem(f1), readSystem(f2));
  const base = { measure: meas.id, system1Name: names[0], system2Name: names[1], typeName: (opt.type as string) ?? 'type',
    theme: (opt.theme as 'light' | 'dark') ?? 'light', exclusiveMark: (opt.mark as 'brace' | 'patch' | 'none') ?? 'patch' };
  // spread curve once (it does not depend on the current alpha)
  const [x1, x2] = values(m, meas.basis);
  const totals: [number, number] = [m.counts[0].reduce((a, b) => a + b, 0), m.counts[1].reduce((a, b) => a + b, 0)];
  const spread = meas.tunable ? spreadCurve(meas, x1, x2, totals, 40) : false;
  const alphas = opt.sweep
    ? (meas.param ? meas.param.stops.filter(a => a >= meas.param!.lo && a <= meas.param!.hi) : [1])
    : [opt.alpha === undefined ? (meas.param?.default ?? 1) : starAlpha(opt.alpha as string)];
  function starAlpha(s: string): number {
    const k = /^star(\d*)$/.exec(s);
    if (!k) return parseAlpha(s);
    const pk = spread ? spread.peaks[(+k[1] || 1) - 1] : undefined;
    if (!pk) throw new Error(`no scale-equalizing peak ${s} for ${meas.id}`);
    return pk.alpha;
  }
  const svgs = alphas.map(alpha => allotaxonograph(m, { ...base, alpha, spread }));
  if (out.endsWith('.svg')) { writeFileSync(out, svgs[0]); }
  else svgsToPdf(svgs, out, findChrome(opt.chrome as string | undefined));
  console.log(`${out}: ${m.types.length.toLocaleString('en-US')} types, ${meas.name}, ${alphas.length} page(s)`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('allotax.mjs')) main();
