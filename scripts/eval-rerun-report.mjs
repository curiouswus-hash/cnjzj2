import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const file = name => new URL('../docs/' + name, import.meta.url);
const names = ['trap-recall', 'ablation-data', 'trap-recall-t34', 'ablation-data-t34'];
const [traps, ablation, oldTraps, oldAblation] = await Promise.all(
  names.map(async name => JSON.parse(await readFile(file(name + '.json'), 'utf8'))),
);
const sum = (rows, value) => rows.reduce((n, row) => n + value(row), 0);
const seconds = ms => (ms / 1000).toFixed(2);
const duration = rows => sum(rows, row => row.elapsedMs);
const average = rows => seconds(duration(rows) / rows.length);
const grades = row => [row.high, row.medium, row.info].join('/');
const rate = scores => {
  const hits = scores.filter(s => s.status === 'hit').length;
  return `${hits}/${scores.length}（${(100 * hits / scores.length).toFixed(1)}%）`;
};
const key = r => r.sample + '/' + r.mode;
const types = ['tripartite', 'internship', 'lease'];
for (const data of [traps, oldTraps]) {
  assert.equal(new Set(data.results.map(r => r.id)).size, 15);
  assert.equal(data.results.length, 15);
  assert.equal(new Set(data.scores.map(s => s.id)).size, 52);
  assert.equal(data.scores.length, 52);
  assert(data.results.every(r => r.complete && types.includes(r.contractType)));
  assert(data.scores.every(s => data.results.some(r => r.id === s.contract)));
  for (const field of ['hit', 'miss', 'high', 'medium', 'info']) {
    assert.equal(data.summary[field], data.scores.filter(s =>
      s.status === field || (s.status === 'hit' && s.level === field)).length);
  }
}
assert.deepEqual(traps.scores.map(s => s.id).sort(), oldTraps.scores.map(s => s.id).sort());
const labelled = rows => rows.filter(r => r.recall?.total > 0);
for (const { runs } of [ablation, oldAblation]) {
  assert.equal(runs.length, 6);
  assert.equal(new Set(runs.map(key)).size, 6);
  assert.equal(labelled(runs).length, 4);
  assert(runs.every(r => r.total === r.high + r.medium + r.info && Number.isFinite(r.elapsedMs)));
}
assert.deepEqual(ablation.runs.map(key).sort(), oldAblation.runs.map(key).sort());
for (const data of [traps, ablation]) {
  assert.equal(data.generatedAt.slice(0, 10), '2026-12-26', '数据日期不属于 T65，停止生成报告。');
}
for (const data of [oldTraps, oldAblation]) {
  assert.equal(data.generatedAt.slice(0, 10), '2026-12-20', '历史数据日期不属于 T34。');
}

const lines = ['# 2026-12-26 评测复测（T65）', ''];
function table(headers, rows) {
  const line = cells => '| ' + cells.map(x => String(x).replaceAll('|', '\\|').replace(/\s+/g, ' ')).join(' | ') + ' |';
  lines.push(line(headers), line(headers.map(() => '---')), ...rows.map(line), '');
}
table(['数据来源', '模型', 'Node.js', '生成时间（UTC）'],
  [traps, ablation, oldTraps, oldAblation].map((d, i) =>
    [`[${names[i]}.json](${names[i]}.json)`, d.model, d.node, d.generatedAt]));
const { results, scores, summary } = traps;
const headline = `陷阱召回 ${rate(scores)}，平均每份 ${average(results)} 秒`;
lines.push('## 陷阱召回', '', `**${headline}**。高危 / 提示 / 仅说明 / 未命中为 ${grades(summary)}/${summary.miss}。`, '',
  `${results.length} 份合计 ${seconds(duration(results))} 秒，审查告警 ${sum(results, r => r.warnings.length)} 条，编号重复 ${sum(results, r => r.duplicateNumbers)} 条，误标 ${sum(results, r => r.mislabeled)} 条。`, '');
table(['合同类型', '份数', '命中 / 标注', '平均秒数'], types.map(type => {
  const rows = results.filter(r => r.contractType === type);
  return [type, rows.length, rate(scores.filter(s => rows.some(r => r.id === s.contract))), average(rows)];
}));
table(['样本', '类型', '结论（高/中/说明）', '秒', '告警数'],
  results.map(r => [r.id, r.contractType, grades(r.counts), seconds(r.elapsedMs), r.warnings.length]));
lines.push('### 未命中', '', ...scores.filter(s => s.status === 'miss').map(s => '- ' + s.id + '　' + s.name));
if (!summary.miss) lines.push('无。');
lines.push('', '### 陷阱评测对照', '');
table(['轮次', '命中率', '高/中/说明/未命中', '总秒数', '平均秒数'],
  [oldTraps, traps].map((d, i) => [i ? 'T65' : 'T34', rate(d.scores), grades(d.summary) + '/' + d.summary.miss,
    seconds(duration(d.results)), average(d.results)]));

function coverage(runs) {
  const rows = labelled(runs);
  return rows.filter(r => r.recall.hit === r.recall.total).length + '/' + rows.length;
}
const conclusion = `消融评测完成 ${ablation.runs.length} 次，有标注组合中必报点全部命中 ${coverage(ablation.runs)}（T34 为 ${coverage(oldAblation.runs)}）`;
lines.push('## 消融评测', '', conclusion + '。租房两组无标注，不计入分母。', '',
  '加粗表示与 T34 不同，箭头从 T34 指向 T65。定位分母为已输出结论数。', '');
function cells(r) {
  return [r.sample, r.mode, grades(r), r.recall?.total ? r.recall.hit + '/' + r.recall.total : '无标注',
    r.located + '/' + r.total, r.verified, r.withTools, r.sameQuoteGroups, r.warnings, r.parseIssues, r.attempts, (r.elapsedMs / 1000).toFixed(3)];
}
table(['样本', '模式', '高/中/说明', '必报点', '定位', '带核验', '带工具', '同引文组', '告警', '解析异常', '尝试', '秒'],
  ablation.runs.map(r => {
    const old = cells(oldAblation.runs.find(o => key(o) === key(r)));
    return cells(r).map((v, i) => old[i] === v ? v : `**${old[i]} → ${v}**`);
  }));
for (const [label, { runs }] of [['T34', oldAblation], ['T65', ablation]]) {
  const total = field => sum(runs, r => r[field]);
  lines.push(`- ${label} 定位 ${total('located')}/${total('total')}，带核验 ${total('verified')} 条，告警 ${total('warnings')} 条，解析异常 ${total('parseIssues')} 条。`);
  for (const run of runs) {
    for (const message of run.warningMessages ?? []) lines.push(`  - ${run.sample}（${run.mode}）：${message}`);
  }
}
lines.push('');
const shared = scores.filter(s => s.status === 'hit' && scores.some(other =>
  other !== s && other.contract === s.contract && other.title === s.title && other.status === 'hit'));
if (shared.length) {
  lines.push('### 需回看原文的计分项', '',
    '以下标注在同一份合同中选中了相同的最高等级标题。评分会搜索建议中的文字，包括试改位置引用的其他条款。请逐项核对问题正文与核验状态。', '');
  table(['标注', '名称', '计分标题'], shared.map(s => [s.id, s.name, s.title]));
  for (const s of shared) {
    const result = results.find(r => r.id === s.contract);
    const hits = (s.hits ?? []).map(h => `${h.level}「${h.title}」`).join('、') || '—';
    const statuses = (s.hits ?? []).map(h => {
      const risk = result?.risks?.find(r => r.title === h.title);
      return `「${h.title}」${risk?.verification?.status ?? '无核验记录'}`;
    }).join('；');
    lines.push(`- ${s.id}「${s.name}」：命中 ${hits}；逐句核验状态：${statuses}。`);
  }
  lines.push('');
}
lines.push('## 口径与边界', '',
  '陷阱评分要求标题、问题和建议合并后满足关键词组，锚点可来自引文或上述合并文本。每处按匹配的最高等级计分，仅说明不计入命中。未按逐句核验状态排除候选。', '',
  '两组都是单轮、非盲测，样本参与过规则调试，模型输出存在随机性。陷阱评测统计模型与规则合计覆盖，从计划完成后计时。消融从提取 PDF 开始计时，按同一结论中的关键词核对必报点。两组耗时不能直接相减。', '',
  '命中不能证明法律判断正确，定位也不能证明引文支持整条结论。T34 数据保留为历史基线。', '');
await writeFile(file('eval-rerun-t65.md'), lines.join('\n'));
console.log(headline);
console.log(conclusion);
console.log('已生成 docs/eval-rerun-t65.md');
