export type RiskText = { title: string; quote: string; issue: string; advice: string };
type ReviewEntry = RiskText & { file: string };

const reviewStart = '<!-- eval-review:start -->';
const reviewEnd = '<!-- eval-review:end -->';
const scoreStart = '<!-- eval-review-scores:start -->';
const scoreEnd = '<!-- eval-review-scores:end -->';
const checklistEnd = '<!-- eval-review-checklist:end -->';
const criteria = ['可读', '相关', '可行动'] as const;

function renderText(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('|', '&#124;').replace(/[\\`*_\[\]]/gu, '\\$&').replace(/\r?\n/gu, '<br>');
}

export function reviewSection(report: string): string | null {
  const start = report.indexOf(reviewStart);
  const end = report.indexOf(reviewEnd);
  if (start < 0 && end < 0) return null;
  if (start < 0 || end < start) throw new Error('报告中的人工评阅区不完整。');
  return report.slice(start, end + reviewEnd.length);
}

export function hasReviewMarks(section: string) {
  return /^- \[[xX]\] (?:可读|相关|可行动)[\t ]*\r?$/mu.test(section)
    || !section.includes('人工评分待勾选。');
}

export function renderReviewSection(entries: ReviewEntry[], engineeringTable: string[]) {
  const numbered = entries.map((entry, index) => ({ ...entry, id: String(index + 1).padStart(2, '0') }));
  const lines = [
    reviewStart,
    '## 三份样本全量结论与人工评阅',
    '',
    `每份样本取一次完整审查，共 ${entries.length} 条。表格包含该轮返回的全部结论。下方工程指标与这批结论对应。`,
    '',
    '### 本批工程指标',
    '',
    ...engineeringTable,
    '',
    '### 全量结论表',
    '',
    '| 文件 | 标题 | issue | quote |',
    '| --- | --- | --- | --- |',
  ];
  for (const { file, id, title, issue, quote } of numbered) {
    lines.push(`| ${renderText(file)} | ${id} · ${renderText(title)} | ${renderText(issue)} | ${renderText(quote)} |`);
  }

  lines.push('', '### 人工评分', '', scoreStart, '人工评分待勾选。', scoreEnd, '',
    '### 逐条勾选', '',
    '1. **可读** 单看标题和 issue，能否读懂条款写了什么，以及它对签约方的影响？',
    '2. **相关** 对照 quote，原文能否支持 issue 所说的风险和触发条件？',
    '3. **可行动** 建议是否明确定位要改的条款，并给出可直接使用的改文、补充内容或删除范围？',
    '',
    '按序号对照全量结论表，符合的项目勾选 `[x]`。全部评完后，空框按否计入统计，三项通过数分别除以结论总数。运行 `node scripts/evaluate.ts --score-review` 更新本页评分。',
    '', `<!-- eval-review-checklist:start ${entries.length} -->`,
  );
  for (const { id, title, advice } of numbered) {
    lines.push(`#### ${id} · ${renderText(title)}`, '',
      `**建议原文** ${renderText(advice)}`, '',
      ...criteria.map((name) => `- [ ] ${name}`), '',
    );
  }
  lines.push(checklistEnd, reviewEnd);
  return lines.join('\n');
}

export function scoreReview(report: string): string {
  const section = reviewSection(report);
  const checklist = section?.match(/<!-- eval-review-checklist:start (\d+) -->\r?\n([\s\S]*?)<!-- eval-review-checklist:end -->/u);
  if (!section || !checklist?.[1] || checklist[2] === undefined) throw new Error('报告中找不到完整的人工勾选区。');

  const total = Number(checklist[1]);
  const content = checklist[2].trim();
  const entries = content ? content.split(/\r?\n(?=#### \d+ · )/u) : [];
  if (entries.length !== total) throw new Error('勾选区的结论数与导出批次不一致。');

  const ids = new Set<string>();
  const totals = { 可读: 0, 相关: 0, 可行动: 0 };
  for (const entry of entries) {
    const id = entry.match(/^#### (\d+) · /u)?.[1];
    const checks = [...entry.matchAll(/^- \[( |[xX])\] (可读|相关|可行动)[\t ]*\r?$/gmu)];
    if (!id || ids.has(id) || checks.length !== criteria.length || new Set(checks.map((check) => check[2])).size !== criteria.length) {
      throw new Error('每条结论须有唯一序号，以及可读、相关、可行动三个勾选项。');
    }
    ids.add(id);
    for (const [, mark, criterion] of checks) {
      if (mark !== ' ') totals[criterion as keyof typeof totals] += 1;
    }
  }

  const status = [scoreStart, '| 指标 | 通过 / 全部 | 比率 |', '| --- | ---: | ---: |',
    ...criteria.map((name) => `| ${name}率 | ${totals[name]} / ${total} | ${total ? (100 * totals[name] / total).toFixed(1) + '%' : '—'} |`),
    scoreEnd,
  ].join('\n');
  const previousScore = section.match(/<!-- eval-review-scores:start -->[\s\S]*?<!-- eval-review-scores:end -->/u)?.[0];
  if (!previousScore) throw new Error('报告中找不到人工评分汇总区。');
  return report.replace(section, () => section.replace(previousScore, () => status));
}
