import type { ContractClause } from './types';

const signature = /用人单位招聘意见|毕业生应聘意见|经办人|[（(]?单位盖章|身份证号码|同意录用[。.]|已阅知并同意|签字\s*[:：]/u;
const boilerplate = /^(?:签字|盖章|(?:\d{0,4}年\d{0,2}月\d{0,2}日)+|第\d+页(?:共\d+页)?|四川省教育厅制|四川省普通高等学校毕业生就业协议书)[。：:]*$/u;

export function segmentContractClauses(fullText: string): ContractClause[] {
  const clauses: ContractClause[] = [];
  let current: Pick<ContractClause, 'article' | 'section'> & { start: number } | undefined;

  function finish(limit: number) {
    if (!current) return;
    const { article, section, start } = current;
    const raw = fullText.slice(start, limit);
    const stop = raw.search(signature);
    let quote = (stop < 0 ? raw : raw.slice(0, stop)).trimEnd();
    const lines = quote.split(/\r?\n/u);
    while (lines.length > 1 && boilerplate.test(lines[lines.length - 1]!.replace(/\s/gu, ''))) {
      quote = quote.slice(0, -lines.pop()!.length).trimEnd();
    }
    const body = quote.slice(quote.indexOf('、') + 1).replace(/\s/gu, '');
    if (quote.replace(/\s/gu, '').length < 6 || !/\p{Script=Han}/u.test(body)
      || boilerplate.test(body)) return;
    clauses.push({ article, section, quote, quoteRange: { start, end: start + quote.length } });
  }

  // Normalize the heading only. All offsets, including those after expanding NFKC
  // characters in the preamble, are measured in the original UTF-16 string.
  for (const match of fullText.matchAll(/^[^\S\r\n]*([^\s、]+)[^\S\r\n]*、/gmu)) {
    const article = match[1]!.normalize('NFKC');
    const main = /^[一二三四五六七八九十]+$/u.test(article);
    if (!main && !/^[1-9]\d*$/u.test(article)) continue;
    finish(match.index);
    current = { article, section: main ? 'main' : 'remarks', start: match.index + match[0].indexOf(match[1]!) };
  }
  finish(fullText.length);
  return clauses;
}
