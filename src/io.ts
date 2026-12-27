import type { System } from './core.ts';

/**
 * Parse one system from text: one type per line, "type<TAB>count" or "type,count".
 * The last numeric field is the count; a header line is skipped.
 * Baby-name style "name,sex,count" keeps the first field as the type.
 */
export function parseSystem(text: string): System {
  const types: string[] = [], counts: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.includes('\t') ? line.split('\t') : line.split(',');
    let j = parts.length - 1;
    while (j > 0 && !Number.isFinite(parseFloat(parts[j]))) j--;
    if (j === 0) continue;
    const c = parseFloat(parts[j]);
    if (!(c > 0)) continue;
    const babyStyle = parts.length >= 3 && j === parts.length - 1 && /^[MF]$/.test(parts[1]);
    types.push(babyStyle ? parts[0] : parts.slice(0, j).join(','));
    counts.push(c);
  }
  return { types, counts };
}
