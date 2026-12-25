import { detectContractType } from '@/lib/agent/plan-rules';
import { diffContract } from '@/lib/baseline/engine';
import { segmentContractClauses } from '@/lib/baseline/segment';
import { buildCompactMap } from '@/lib/pdf/quote-match';
import type { Baseline, BaselineDiff, BaselineResult, ContractClause } from '@/lib/baseline/types';

// PDF.js can drop the separator before Chinese text (e.g. 第八条协议 or 第三条租金).
const heading = /^[^\S\r\n]*第[一二三四五六七八九十百零两\d]+条(?=[\s：:、\p{Script=Han}]|$)/gmu;
const section = /^[^\S\r\n]*[一二三四五六七八九十]+、[^\n]{0,24}$/u;
const signature = /(甲方|乙方|丙方)[^\n]{0,8}(签字|盖章|签章)|签\s*字\s*[:：]|盖\s*章\s*[:：]|签订日期/u;

export function segmentVersionClauses(fullText: string): ContractClause[] {
  const headings = Array.from(fullText.matchAll(heading));
  if (headings.length < 3) return segmentContractClauses(fullText);

  const clauses: ContractClause[] = [];
  for (const [i, match] of headings.entries()) {
    const article = match[0].trim();
    const start = match.index + match[0].length - article.length;
    const next = headings[i + 1];
    let quote = fullText.slice(start, next?.index).trimEnd();
    if (!next) {
      const stop = quote.search(signature);
      if (stop >= 0) quote = quote.slice(0, stop).trimEnd();
    }
    let line = quote.lastIndexOf('\n');
    while (line >= 0 && section.test(quote.slice(line + 1))) {
      quote = quote.slice(0, line).trimEnd();
      line = quote.lastIndexOf('\n');
    }
    if (quote.replace(/\s/gu, '').length < 8 || !/\p{Script=Han}/u.test(quote.slice(article.length))) continue;
    clauses.push({ article, section: 'main', quote, quoteRange: { start, end: start + quote.length } });
  }
  return clauses;
}

export function buildVersionBaseline(fileName: string, clauses: ContractClause[]): Baseline {
  return {
    id: 'previous-version', name: fileName, version: '上一版', source: fileName,
    contractType: 'tripartite', // Required by Baseline, unused by the alignment engine.
    clauses: clauses.map((c, i) => ({
      id: `prev-${i + 1}`, order: i + 1, article: c.article, title: c.article, text: c.quote, quoteRange: c.quoteRange,
    })),
  };
}

// A clause may start with unchanged wording unrelated to the edit.
function versionTitle(diff: BaselineDiff) {
  const article = diff.userClause?.article ?? diff.baselineClause?.article;
  if (!article?.startsWith('第')) return diff.title;
  const topics = /实习报酬|加班|补休|违约金|保险|租金|保证金|滞纳金|维修|转租|服务期|试用期|工资|补偿|赔偿/u;
  const changed = diff.segments.filter(s => s.type !== 'same').map(s => s.text).join(' ');
  const topic = changed.match(topics) ?? diff.userClause?.quote.match(topics);
  return topic ? `${article} · ${topic[0]}` : diff.title;
}

// 对齐仍沿用基准引擎。判断改版时保留小数点、百分号等会改变金额和费率的符号。
const normalizeVersion = (text: string) => text.normalize('NFKC').replace(/\s/gu, '');

export function emptyComparisonMessage(previous: string, current: string) {
  return normalizeVersion(previous) === normalizeVersion(current)
    ? '两版未发现文字差异（仅改格式或空白可能不显示）'
    : '检测到文字变化但未对齐到条款，请检查条款编号或格式';
}

export function keyChange(diff: BaselineDiff) {
  const before = diff.baselineClause?.text ?? '';
  const after = diff.userClause?.quote ?? '';
  if (diff.type === 'added') return `新增「${after}」`;
  if (diff.type === 'missing') return `缺失「${before}」`;

  // 两侧保留改动所在的完整语句，避免只展示“3 → 2”或拼接不连续的删改片段。
  const oldSource = buildCompactMap(before);
  const newSource = buildCompactMap(after);
  const oldText = oldSource.compact;
  const newText = newSource.compact;
  const limit = Math.min(oldText.length, newText.length);
  let start = 0;
  while (start < limit && oldText[start] === newText[start]) start++;
  let suffix = 0;
  while (suffix < limit - start && oldText.at(-1 - suffix) === newText.at(-1 - suffix)) suffix++;
  const numeric = [oldText, newText].every(text => /^[\d.%‰]+$/u.test(text.slice(start, text.length - suffix)));
  function excerpt(raw: string, { compact: text, map }: ReturnType<typeof buildCompactMap>) {
    const prefix = text.slice(0, Math.max(0, start - 1));
    const left = Math.max(prefix.lastIndexOf('。'), prefix.lastIndexOf('；'), prefix.lastIndexOf('，')) + 1;
    const end = text.length - suffix;
    const rest = text.slice(end).search(numeric ? /[。；，]/u : /[。；]/u);
    if (rest < 0) return raw.slice(map[left]);
    const right = end + rest;
    return raw.slice(map[left], text[right] === '，' ? map[right] : map[right]! + 1);
  }
  return `旧「${excerpt(before, oldSource)}」→ 新「${excerpt(after, newSource)}」`;
}

export function compareVersions(oldText: string, newText: string, oldName: string, _newName: string): BaselineResult {
  const previous = segmentVersionClauses(oldText);
  if (!previous.length) throw new Error('上一版合同未识别到条款结构，请确认是文字版合同。');
  const newClauses = segmentVersionClauses(newText);
  if (!newClauses.length) throw new Error('新版合同未识别到条款结构，请确认是文字版合同。');
  const result = diffContract(newText, buildVersionBaseline(oldName, previous), {
    clauses: newClauses, reference: '上一版', target: '新版', detectSmallEdits: true, normalizeEdit: normalizeVersion,
  });
  for (const diff of result.diffs) diff.title = versionTitle(diff);
  return result;
}

export function compareWithTemplate(
  contractText: string, templateText: string, templateName: string,
  contractType = detectContractType(contractText),
): BaselineResult {
  const templateClauses = segmentVersionClauses(templateText);
  if (!templateClauses.length) throw new Error('模板未识别到条款结构，请换一份带条款编号的文字版 PDF。');
  const contractClauses = segmentVersionClauses(contractText);
  if (!contractClauses.length) throw new Error('合同未识别到条款结构，扫描文字可能不完整，可换文字版 PDF。');

  const baseline = { ...buildVersionBaseline(templateName, templateClauses), id: 'custom-template', version: '自定义模板' };
  // The evidence export must identify the reviewed agreement, even after a manual correction.
  if (contractType) baseline.contractType = contractType;
  const result = diffContract(contractText, baseline, {
    clauses: contractClauses, reference: '你的模板', target: '你的合同', detectSmallEdits: true,
  });
  for (const diff of result.diffs) diff.title = versionTitle(diff);
  return result;
}
