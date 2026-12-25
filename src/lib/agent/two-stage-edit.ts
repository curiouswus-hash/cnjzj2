import { z } from 'zod';
import { RiskDraftSchema } from '@/lib/llm/schema';
import { buildCompactMap, locateCompactQuote } from '@/lib/pdf/quote-match';
import { buildDiscoveryQuoteSource } from './two-stage-quote';

export const StructuredEditSchema = z.strictObject({
  operation: z.enum(['replace', 'delete', 'insertAfter', 'negotiate']),
  anchor: z.string().trim().min(2).max(600),
  replacement: z.string().trim().max(500),
  negotiationItems: z.array(z.string().trim().min(2).max(40)).max(6),
});

type Range = { start: number; end: number };
type PreparedEdit =
  | { status: 'ready'; advice: string; before: string; after: string }
  | { status: 'negotiate'; advice: string; reason?: string }
  | { status: 'invalid'; advice: string; reason: string };

const labelPattern = '(?:第[零〇一二三四五六七八九十百千万\\d]+[条款项]|[（(][零〇一二三四五六七八九十百\\d]+[）)]|\\d+(?:[．.]\\d+)+(?:[、．.](?!\\d))?|\\d+[、．.](?!\\d))';
const labelAtStart = new RegExp(`^${labelPattern}`, 'u');
const labelAtBoundary = new RegExp(`[。！？；;：:\\r\\n]\\s*${labelPattern}`, 'u');
const terminal = /[。！？!?]|(?<!\d)\.(?!\d)/u;
const endOfSentence = /(?:[。！？!?]|(?<!\d)\.)[」』”’）】》\])]*$/u;
const endOfListItem = /[；;][」』”’）】》\])]*$/u;
const obviouslyIncomplete = /^(?:[，。！？；、：,.;:]|的(?:因|为|由|，|。)|所述(?:的|之))/u;
const nestedCondition = /(?:损坏|损毁|丢失|遗失|灭失)的(?:因|由于)[^，。；]{1,30}(?:造成|导致|引起|所致)/u;
const metaText = /(?:示例|举例|举例说明|例如|比如|仅供参考|范例)[：:]|^(?:建议|可考虑|例如|比如|可改为|应明确|待确定|待填|待协商|具体以双方协商为准)/u;
const blank = /[_＿]{2,}|[□○●]{2,}|…|\.{3,}|(?<![A-Za-z0-9])[XxＸｘ]{2,}(?![A-Za-z0-9])|[（(［[【]\s*(?:请?填写|待填写|待补充|待确定|待协商|空白待填|待填|待定|[XxＸｘ＊*？?○□]+)?\s*[）)］\]】]|空白待填/u;
const fillInstruction = /待填(?:写)?|待补充/u;
const placeholder = '(?:若干|[XxＸｘ＊*？?□_＿]+)';
const number = '[零〇一二两三四五六七八九十百千万亿\\d０-９]+(?:[.．点][零〇一二两三四五六七八九\\d０-９]+)?';
const commercialParameters = [
  ['适用费率或比例', `(?:(?:百|千|万)分之${number}|${number}[%％‰‱])`, `(?:百|千|万)分之${placeholder}|${placeholder}[%％‰‱]`],
  ['适用金额或上限', `${number}(?:亿元|万元|元|倍)`, `${placeholder}(?:亿元|万元|元|倍)`],
  ['适用期限', `${number}(?:个?(?:工作日|自然日|日历日|小时|分钟|月)|天|日|周|年)`, `${placeholder}(?:个?(?:工作日|自然日|日历日|小时|分钟|月)|天|日|周|年)`],
  ['适用频次', `${number}次(?!性)`, `${placeholder}次`],
] as const;
const undecidedParameter = /(费率|比例|上限|期限|金额|费用|频次|频率)[^。；，]{0,5}(?:待填(?:写)?|待定|另议|另行协商确定|另行商定|由双方协商确定)/gu;
const omittedParameter = /(?:明确|另行确定|另行约定)(?:具体|合理|信息|资料|数据|个人信息)*(保存期限|通知期限|费率|金额上限|核查频次)/gu;
const implicitParameters = [
  ['适用费率或计费基准', /贷款市场报价利率|LPR|SHIBOR/giu],
  ['违约金总额上限', /违约金(?:总额|累计(?:金额)?)?(?:以[^。；，]{1,32}为限|不(?:得)?超过[^。；，]{1,32})/gu],
] as const;

function hasBalancedDelimiters(text: string): boolean {
  const opening = '（([【［《〈「『“‘{';
  const closing = '）)]】］》〉」』”’}';
  const expected: string[] = [];
  for (const char of text) {
    const openerIndex = opening.indexOf(char);
    if (openerIndex >= 0) expected.push(closing[openerIndex]!);
    if (closing.includes(char) && expected.pop() !== char) return false;
  }
  return expected.length === 0;
}

function isCompleteAnchor(fullText: string, range: Range, anchor: string): boolean {
  const before = fullText.slice(0, range.start);
  const after = fullText.slice(range.end);
  const preceding = before.trimEnd();
  const following = after.trimStart();
  const lineStart = Math.max(before.lastIndexOf('\r'), before.lastIndexOf('\n')) + 1;
  const prefix = before.slice(lineStart).trim();
  const previousLine = preceding.slice(Math.max(preceding.lastIndexOf('\r'), preceding.lastIndexOf('\n')) + 1);
  const followsHeading = !prefix && /^(?:第[零〇一二三四五六七八九十百\d]+[条章节].{0,28}|.{0,28}(?:合同|协议|责任书))$/u.test(previousLine);
  const afterBlankLine = /\r?\n[^\S\r\n]*\r?\n[^\S\r\n]*$/u.test(before);
  const numbered = labelAtStart.test(anchor) || Boolean(prefix && prefix.replace(labelAtStart, '') === '');
  const startsAtBoundary = !preceding || endOfSentence.test(preceding) || followsHeading || afterBlankLine
    || numbered && (!prefix || prefix.replace(labelAtStart, '') === '' || endOfListItem.test(preceding));
  if (!startsAtBoundary || labelAtBoundary.test(anchor) || !hasBalancedDelimiters(anchor)) return false;
  if (/^[，、；;。！？!?：:]/u.test(following) || /^[（(]/u.test(following) && !labelAtStart.test(following)) return false;
  const endsAtBoundary = !following || labelAtStart.test(following);
  if (numbered && endsAtBoundary) return true;
  const sentenceBody = anchor.replace(labelAtStart, '').replace(endOfSentence, '');
  return endOfSentence.test(anchor) && !terminal.test(sentenceBody)
    || numbered && endOfListItem.test(anchor) && /^\s*\r?\n/u.test(after);
}

export const failedEditAdvice = '该条建议未通过试改复核，请结合原文与对方协商修改，并把最终改法写回合同。';

export function humanizeEditProblem(reason: string): string {
  if (reason.includes('锚点不是完整原句或条项')) return '修改位置不是完整句子或条项，需要人工确认改哪里';
  if (reason.includes('待协商事项过长')) return '需要双方确认的事项过多';
  if (reason.includes('改文引入未确定的')) return '改法里还有需要双方确认的参数';
  return '试改未通过复核，需要人工确认修改范围';
}

function invalid(reason: string): PreparedEdit {
  return { status: 'invalid', reason, advice: failedEditAdvice };
}

function oneOccurrence(text: string, target: string): boolean {
  const start = text.indexOf(target);
  return start !== -1 && text.indexOf(target, start + 1) === -1;
}

function anchorDescription(source: string, compactText: string, maximumLength: number): string {
  if (source.length + 2 <= maximumLength) return `「${source}」`;
  // A pair of exact excerpts identifies the whole edit when repeating the source would crowd out the full replacement.
  const markerBudget = Math.floor((maximumLength - '从「」至「」（含首尾）'.length) / 2);
  for (let size = 8; size <= Math.min(markerBudget, 36); size++) {
    const from = source.slice(0, size);
    const to = source.slice(-size);
    if (oneOccurrence(compactText, from) && source.indexOf(to, size) === source.length - to.length) {
      return `从「${from}」至「${to}」（含首尾）`;
    }
  }
  return '';
}

function repeatedCondition(before: string, after: string): boolean {
  const conditions = /[如若当因]([^。！？；;，、]{4,40})(?:的[，,]|时[，,]|后[，,])/gu;
  const count = (text: string) => {
    const result = new Map<string, number>();
    for (const [, condition] of text.matchAll(conditions)) {
      if (condition) result.set(condition, (result.get(condition) ?? 0) + 1);
    }
    return result;
  };
  const prior = count(before);
  return [...count(after)].some(([condition, occurrences]) => occurrences > 1 && occurrences > (prior.get(condition) ?? 0));
}

function pendingCommercialParameters(text: string, evidence: string): string[] {
  const decisions = commercialParameters.flatMap<string>(([description, expression, placeholderExpression]) => {
    const candidates = text.match(new RegExp(expression, 'gu')) ?? [];
    const available: string[] = evidence.match(new RegExp(expression, 'gu')) ?? [];
    return candidates.some((value) => !available.includes(value)) || new RegExp(placeholderExpression, 'u').test(text)
      ? [description] : [];
  });
  for (const [description, pattern] of implicitParameters) {
    if ([...text.matchAll(pattern)].some(([value]) => !evidence.includes(value))) decisions.push(description);
  }
  return decisions;
}

export function prepareReviewEdit(fullText: string, proposal: unknown, quoteRange?: Range): PreparedEdit {
  const parsed = StructuredEditSchema.safeParse(proposal);
  if (!parsed.success) return invalid('结构化编辑缺失或格式有误');

  const { operation, anchor, replacement, negotiationItems } = parsed.data;
  const contract = buildCompactMap(fullText);
  const compactAnchor = buildCompactMap(anchor).compact;
  if (!compactAnchor || !oneOccurrence(contract.compact, compactAnchor)) return invalid('原文锚点无法唯一定位');
  let range = locateCompactQuote(contract, compactAnchor)!;
  if (quoteRange && (range.end <= quoteRange.start || range.start >= quoteRange.end)) return invalid('编辑范围与引文无交集');
  let source = fullText.slice(range.start, range.end);
  // Completing only the start of a clipped insertion anchor keeps the insertion offset identical.
  if (operation === 'insertAfter' && endOfSentence.test(source) && !isCompleteAnchor(fullText, range, source)) {
    const start = buildDiscoveryQuoteSource(fullText).boundaries.findLast((boundary) => boundary <= range.start) ?? range.start;
    const complete = fullText.slice(start, range.end).trimStart();
    const completeRange = { start: range.end - complete.length, end: range.end };
    if (isCompleteAnchor(fullText, completeRange, complete)) {
      source = complete;
      range = completeRange;
    }
  }
  const sourceAnchor = buildCompactMap(source).compact;
  const compactReplacement = buildCompactMap(replacement).compact;
  const evidence = compactAnchor + (quoteRange ? buildCompactMap(fullText.slice(quoteRange.start, quoteRange.end)).compact : '');
  const missingParameters = pendingCommercialParameters(compactReplacement, evidence);
  for (const expression of [undecidedParameter, omittedParameter]) {
    for (const [, name] of compactReplacement.matchAll(expression)) missingParameters.push(`适用${name}`);
  }
  const decisions = negotiationItems.filter((item) => {
    const parameters = pendingCommercialParameters(buildCompactMap(item).compact, evidence);
    missingParameters.push(...parameters);
    return parameters.length === 0 && !metaText.test(item) && !blank.test(item) && !fillInstruction.test(item)
      && !/^(?:具体内容|相关事项|待协商事项|双方协商|金额|时间|范围|标准)$/u.test(item);
  });
  if (operation === 'negotiate' || negotiationItems.length || missingParameters.length) {
    const items = [...new Set([...decisions, ...missingParameters])];
    if (!items.length) return invalid('没有列出需要协商的具体事项');
    const advice = `待协商。需要双方确认：${items.join('、')}。请协商后写入对应条款。`;
    const reason = operation === 'negotiate' ? undefined
      : `改文引入未确定的${items.join('、')}。若能用现有条件或明确程序处理这项风险，改用该条文，否则列出具体待协商事项。`;
    return RiskDraftSchema.shape.advice.safeParse(advice).success ? { status: 'negotiate', advice, reason }
      : invalid('待协商事项过长');
  }
  if (blank.test(compactReplacement) || fillInstruction.test(compactReplacement) || metaText.test(compactReplacement)) {
    return invalid('改文包含占位符或说明性文字');
  }
  if ((operation === 'delete') !== (compactReplacement === '')) return invalid('操作类型与完整改文不匹配');
  if (operation !== 'delete' && !isCompleteAnchor(fullText, range, source)) return invalid('锚点不是完整原句或条项');
  if (operation === 'delete' && labelAtBoundary.test(source)) return invalid('删除范围跨越了多个条项');
  if (!hasBalancedDelimiters(source) || !hasBalancedDelimiters(replacement)) return invalid('编辑范围截断了括号或引号');
  if (operation !== 'delete' && (obviouslyIncomplete.test(compactReplacement) || !endOfSentence.test(compactReplacement)
    && !(endOfListItem.test(compactReplacement) && endOfListItem.test(compactAnchor)))) return invalid('改文不是完整句子或条项');
  if (operation === 'replace' && compactAnchor.match(labelAtStart)?.[0] !== compactReplacement.match(labelAtStart)?.[0]) return invalid('改文改变了原条项编号');
  if (operation === 'replace' && compactAnchor === compactReplacement) return invalid('改文与原文相同');
  if (operation === 'insertAfter' && (labelAtStart.test(compactReplacement) || labelAtBoundary.test(replacement))) {
    return invalid('插入句不得带新编号，请写入现有条项');
  }

  const start = operation === 'insertAfter' ? range.end : range.start;
  const insertion = operation === 'insertAfter' && !endOfSentence.test(source) && !endOfListItem.test(source)
    ? `\n${replacement}` : replacement;
  const edited = fullText.slice(0, start) + insertion + fullText.slice(range.end);
  const contextStart = Math.max(0, range.start - 180);
  const contextEnd = Math.min(fullText.length, range.end + 180);
  const before = fullText.slice(contextStart, contextEnd);
  const after = edited.slice(contextStart, contextEnd + edited.length - fullText.length);
  const compactBefore = buildCompactMap(before).compact;
  const compactAfter = buildCompactMap(after).compact;
  if (/(?:入户|进入[^。；]{0,14})(?:进行)?维修/u.test(compactReplacement) && /提前[^。；]{0,12}通知/u.test(compactReplacement)
    && /紧急维修/u.test(compactBefore) && !/紧急维修/u.test(compactReplacement)) {
    return invalid('普通入户维修的提前通知程序须保留相邻条款中的紧急维修例外');
  }
  const badJoin = /[，、；：][，、；：。]|[。！？][，、；：。]/gu;
  if ((compactAfter.match(badJoin)?.length ?? 0) > (compactBefore.match(badJoin)?.length ?? 0)
    || nestedCondition.test(compactAfter) && !nestedCondition.test(compactBefore)
    || repeatedCondition(compactBefore, compactAfter)
    || operation === 'insertAfter' && compactBefore.includes(compactReplacement)) {
    return invalid('试改后出现重复条件或语句衔接错误');
  }

  const prefix = { replace: '将', delete: '删除', insertAfter: '在' }[operation];
  const suffix = { replace: `替换为「${replacement}」`, delete: '', insertAfter: `后插入「${replacement}」` }[operation];
  const description = anchorDescription(sourceAnchor, contract.compact, 199 - prefix.length - suffix.length);
  const advice = `${prefix}${description}${suffix}。`;
  return description && RiskDraftSchema.shape.advice.safeParse(advice).success
    ? { status: 'ready', advice, before, after } : invalid('无法同时显示明确的编辑位置和完整改文');
}
