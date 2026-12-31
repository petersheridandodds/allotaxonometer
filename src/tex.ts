// TeX to SVG through MathJax, for every piece of text in the figure (Peter's rule, ~/javascript/figure-making.md:
// one font throughout, all text through MathJax, tick labels included). Works the same in Node and in the browser:
// MathJax's lite adaptor builds SVG strings with glyphs as paths, so the figure looks the same in Chrome, Safari,
// rsvg-convert and PDF.

import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import 'mathjax-full/js/input/tex/base/BaseConfiguration.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';
import 'mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const doc = mathjax.document('', { InputJax: new TeX({ packages: ['base', 'ams', 'boldsymbol'] }), OutputJax: new SVG({ fontCache: 'none' }) });

/** MathJax sizes in ex; 1 ex of its font is 0.43 em (as in ~/javascript/general/mathjax_svg.js). */
const EX_PER_EM = 0.43;

interface Rendered { inner: string; viewBox: string; wEx: number; hEx: number; depthEx: number }
const cache = new Map<string, Rendered>();

function render(src: string): Rendered {
  const hit = cache.get(src);
  if (hit) return hit;
  const node = doc.convert(src, { display: false });
  const svg = adaptor.firstChild(node) as any;
  const wEx = parseFloat(adaptor.getAttribute(svg, 'width'));
  const hEx = parseFloat(adaptor.getAttribute(svg, 'height'));
  const m = (adaptor.getAttribute(svg, 'style') || '').match(/vertical-align:\s*(-?[\d.]+)ex/);
  const r: Rendered = { inner: adaptor.innerHTML(svg), viewBox: adaptor.getAttribute(svg, 'viewBox'), wEx, hEx, depthEx: m ? -parseFloat(m[1]) : 0 };
  if (r.inner.includes('data-mjx-error')) console.warn(`MathJax could not render: ${src}`);
  if (cache.size > 20000) cache.clear();
  cache.set(src, r);
  return r;
}

/** Width in px of a TeX string at a font size. */
export function texWidth(src: string, size: number): number { return render(src).wEx * size * EX_PER_EM; }

export interface TexOptions {
  size?: number;
  anchor?: 'start' | 'middle' | 'end';
  valign?: 'baseline' | 'middle';
  color?: string;
  /** degrees, clockwise as SVG's rotate, about the anchor point */
  rotate?: number;
  /** extra attributes for the outer <g>, e.g. 'class="label" data-k="3"' */
  attrs?: string;
  /** plain reading for the invisible selectable layer; defaults to a rough reading of the TeX */
  plain?: string;
}

/** Place TeX at (x, y), with (x, y) the anchor point as an SVG <text> would use it (y = baseline unless valign middle).
 *  Glyphs paint with currentColor, so the colour is the group's `color` (CSS can change it, e.g. for highlighting).
 *  An almost transparent <text> with the plain reading lies over it, so the PDF stays searchable and copyable. */
export function tex(src: string, x: number, y: number, o: TexOptions = {}): string {
  const size = o.size ?? 14, r = render(src), k = size * EX_PER_EM;
  const w = r.wEx * k, h = r.hEx * k, base = (r.hEx - r.depthEx) * k;
  const left = o.anchor === 'middle' ? x - w / 2 : o.anchor === 'end' ? x - w : x;
  const top = o.valign === 'middle' ? y - h / 2 : y - base;
  const plain = esc(o.plain ?? texToPlain(src));
  const tr = o.rotate ? ` transform="rotate(${o.rotate} ${x.toFixed(2)} ${y.toFixed(2)})"` : '';
  return `<g${o.attrs ? ' ' + o.attrs : ''} color="${o.color ?? DEFAULT_COLOR}"${tr}>`
    + `<svg x="${left.toFixed(2)}" y="${top.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" viewBox="${r.viewBox}" overflow="visible">${r.inner}</svg>`
    + (plain ? `<text x="${left.toFixed(2)}" y="${(top + base).toFixed(2)}" font-size="${size}" textLength="${w.toFixed(2)}" lengthAdjust="spacingAndGlyphs" fill="#000" fill-opacity="0.004">${plain}</text>` : '')
    + '</g>';
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

let DEFAULT_COLOR = '#000';
/** Colour for text with none of its own (the figure's ink: black, or light grey in dark mode). */
export function setTexColor(c: string) { DEFAULT_COLOR = c; }

/** Escape arbitrary text (a type's name, a system's name) for use inside \text{...}. */
export function textEscape(s: string): string {
  // MathJax's \text shows _ & # % ^ ~ as they are (and would show \_ with its backslash); only \ { } $ need care.
  return s.replace(/[\\{}$]/g, c => ({
    '\\': '\\backslash ', '{': '\\{', '}': '\\}', '$': '\\$',
  } as Record<string, string>)[c]).replace(/\\backslash /g, '$\\backslash$');
}

const GREEK: Record<string, string> = {
  'α': '\\alpha', 'β': '\\beta', 'χ': '\\chi', 'δ': '\\delta', 'Ω': '\\Omega', '∞': '\\infty', '²': '^{2}', '∗': '_{\\ast}', '−': '-', '≈': '\\approx', '=': '=',
};

const ACCENT: Record<string, [string, string]> = {
  'é': ['acute', 'e'], 'è': ['grave', 'e'], 'á': ['acute', 'a'], 'ó': ['acute', 'o'],
  'ö': ['ddot', 'o'], 'ü': ['ddot', 'u'], 'ä': ['ddot', 'a'],
};

/** Plain prose with the odd Greek letter (an instrument's name, a note) as TeX: text runs in \text{...}, Greek as math.
 *  bold: \textbf runs and \boldsymbol Greek. */
export function prose(s: string, bold = false): string {
  let out = '', run = '';
  const flush = () => { if (run) out += `${bold ? '\\textbf' : '\\text'}{${textEscape(run)}}`; run = ''; };
  for (const c of s) {
    // MathJax's fonts have no ø (it falls back with a wrong width): build it from o and a slash.
    if (c === 'ø') { flush(); out += bold ? '{\\rlap{\\kern0.06em\\raise0.05ex{\\small\\boldsymbol /}}\\textbf{o}}' : '{\\rlap{\\kern0.07em\\raise0.06ex{\\scriptsize /}}\\text{o}}'; }
    // nor accented letters (é in Rényi): a fallback glyph of unknown width leaves a gap. Put the accent on the plain letter.
    else if (ACCENT[c]) { flush(); const [acc, base] = ACCENT[c]; out += bold ? `{\\boldsymbol{\\${acc}{\\textbf{${base}}}}}` : `{\\${acc}{\\text{${base}}}}`; }
    else if (GREEK[c] && c !== '−') { flush(); out += bold && /[αβχδΩ]/.test(c) ? `\\boldsymbol{${GREEK[c]}}` : `{${GREEK[c]}}`; }
    else run += c;
  }
  flush();
  return out;
}

/** A type's name or other arbitrary label: all text, any characters. */
export const textTeX = (s: string) => `\\text{${textEscape(s)}}`;

const PLAIN: Record<string, string> = {
  alpha: 'α', beta: 'β', chi: 'χ', delta: 'δ', tau: 'τ', Omega: 'Ω', infty: '∞', approx: '≈', ast: '∗', times: '×', propto: '∝', sum: 'Σ',
  rightleftharpoons: '⇌', Leftrightarrow: '⇔', '|': '‖', max: 'max', ln: 'ln', left: '', right: '', mathrm: '', text: '', textbf: '',
  boldsymbol: '', tfrac: '', frac: '', backslash: '\\',
};
export function texToPlain(t: string): string {
  return t
    .replace(/\\([%$&#_{}])/g, '$1')
    .replace(/\\([A-Za-z]+|\|)/g, (_, n) => PLAIN[n] ?? '')
    .replace(/\\[,;:! ]/g, ' ')
    .replace(/[{}^_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
