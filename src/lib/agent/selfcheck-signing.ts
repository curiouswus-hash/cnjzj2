import { buildCompactMap } from '@/lib/pdf/quote-match';
import type { ConsistencyFinding } from './selfcheck-structure';

const clauseNumber = '第(?<article>[一二三四五六七八九十百零〇0-9０-９]+)条[、：:]?|(?<ordinal>[一二三四五六七八九十百零〇0-9０-９]+)、';
const employee = '(?:乙方|毕业生|劳动者)';
const employer = '(?:甲方|用人单位)';
const parties = '(?:甲乙双方|双方|甲方|用人单位)';
const obligation = '(?:应当|应|须|必须)';
const signing = '签(?:订|署)劳动合同';
const sentenceEnd = '(?:[。；！？]|$)';

const reportingClause = new RegExp(
  `(?:${clauseNumber})${employee}(?:到${employer})?(?<timing>(?:报到|入职)(?:后|时|当日))[，,]?${parties}${obligation}`
    + `[^，,。；！？（）()]{0,30}${signing}${sentenceEnd}`,
  'gu',
);
const trialClause = new RegExp(
  `(?:${clauseNumber})(?:${employee})?试用期(?:期满|满|届满|结束|合格)后[，,]?`
    + `(?:如[^。；！？]{1,70}[，,])?${parties}${obligation}[^，,。；！？（）()]{0,30}`
    + `(?:${signing}|[（(]${signing}[）)])${sentenceEnd}`,
  'gu',
);
const alternateSigning = /(?:不|不得|无需|无须|另行|重新|补|续|再次)签(?:订|署)劳动合同/u;

export function findSigningConflicts(fullText: string): ConsistencyFinding[] {
  const { compact, map } = buildCompactMap(fullText);

  function getClauses(pattern: RegExp) {
    return [...compact.matchAll(pattern)].flatMap((match) => {
      const offset = match.index;
      const start = map[offset]!;
      const end = map[offset + match[0].length - 1]! + 1;
      const previous = offset === 0 ? '' : fullText.slice(map[offset - 1], start);
      if ((previous && !/[\r\n。；！？]/u.test(previous)) || alternateSigning.test(match[0])) return [];
      const { article, ordinal, timing } = match.groups!;
      return [{ label: `第${article ?? ordinal}条`, timing, start, end }];
    });
  }

  const reporting = getClauses(reportingClause);
  const afterTrial = getClauses(trialClause);
  const findings: ConsistencyFinding[] = [];
  for (const clause of reporting) {
    const trial = afterTrial.find((candidate) => candidate.label !== clause.label && Math.abs(candidate.start - clause.start) <= 500);
    if (!trial) continue;
    const [first, second] = clause.start < trial.start ? [clause, trial] : [trial, clause];
    findings.push({
      level: 'medium',
      title: '签约时点矛盾',
      first: { start: first.start, end: first.end },
      second: { start: second.start, end: second.end },
      conflict: `正文${clause.label}约定${clause.timing}签订劳动合同，正文${trial.label}将签约与试用期满绑定，签约时点不一致。`,
      advice: '统一两条的劳动合同签订时点，并将试用期满的转正条件另行写明。',
    });
  }
  return findings;
}
