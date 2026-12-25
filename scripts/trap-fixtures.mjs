import { readFile } from 'node:fs/promises';

const directory = new URL('../fixtures/traps/', import.meta.url);
export async function trapJson(file) {
  return JSON.parse(await readFile(new URL(file, directory), 'utf8'));
}

export const samples = (await trapJson('mapping.json')).map(({ id, group }) => ({
  id, contractType: { tri: 'tripartite', intern: 'internship', lease: 'lease' }[group],
}));
export const traps = await trapJson('ground-truth.json');

export async function extractTrap(id) {
  const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
  const fileName = `${id}.pdf`;
  const bytes = Uint8Array.from(await readFile(new URL(fileName, directory)));
  return extractDocIndex(bytes.buffer, { scale: 1, fileName, maxPages: Infinity });
}

const normalize = (text) => text.normalize('NFKC').replace(/[\s,，]/gu, '');
const rank = { high: 3, medium: 2, info: 1 };

export function scoreTrap({ id, contract, name, groups, anchor }, risks) {
  const clause = new RegExp(anchor);
  const hits = [], semanticOnly = [], quoteOnly = [];
  for (const { title, issue, advice, quote, level } of risks) {
    const text = normalize([title, issue, advice].join(' '));
    const semantic = groups.every((alts) => alts.some((source) => new RegExp(source).test(text)));
    const anchored = clause.test(normalize(quote)) || clause.test(text);
    if (semantic && anchored) hits.push({ level, title });
    else if (semantic) semanticOnly.push({ level, title });
    else if (anchored) quoteOnly.push({ level, title });
  }
  hits.sort((a, b) => rank[b.level] - rank[a.level]);
  const top = hits[0];
  const status = !top ? 'miss' : top.level === 'info' ? 'info' : 'hit';
  return { id, contract, name, status, level: top?.level ?? null, title: top?.title ?? null, hits, semanticOnly, quoteOnly };
}
