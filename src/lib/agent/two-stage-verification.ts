import { z } from 'zod';
import { buildCompactMap } from '@/lib/pdf/quote-match';

export const issueReviewInstructions = `逐句比对 issueSentences 和 quote。签约方只看到 quote 时，必须能核对每个事实句中的主体、触发条件、应当或可以、否定范围、金额、费率、计费基数、起算点、期限、例外及义务或责任后果。核对同一后果对应的全部限定，不能用另一个句子里的条款条件填补缺口，也不能只核对关键词。直接由条款产生的具体影响可以用「可能」说明，但不能假定额外的权利、义务或损失。跨句延续的条件只有在关系已说清楚时才能一并理解。
原文缺失判断只能单独成句，以「原文未提及」或「原文未约定」开头，仅说明引文未说明的事项。指代无法消解时不能补猜实体。quote 外的相邻文字只用于发现遗漏，不能支撑结论。仅引用清单子项不能认定它属于某类义务或禁止事项。相关有歧义的用语原样保留，并指出歧义，不能代一方确定解释。
尤其核对「或」两边分别带的条件。例如「无法通知，或虽已通知但对方不能在场」不能缩为「无法通知或对方不在场」。「如有绑定账户」不能变成一律解绑。「一切损失（包括第三方损失）」须保留括注。有明确事件时点（如「入住时」）不能说原文没有约定办理时间。引文说「当月」且以「该月实际租住天数」计算的，结论须保留当月计算范围。
违约金正例「乙方未按时缴纳租金的，应按迟延缴纳租金数额的每日万分之三向甲方支付违约金，自次月首日起计算。原文未约定违约金总额上限。」退款要核对办理完退房手续起算、10个工作日、应当、无息、仅扣乙方应承担的租金费用及违约赔偿金、如有租金余额一并退还。维修费从保证金扣除时核对是否限于甲方组织修复产生的费用。处理「未履行……或采取……」时不得补写「或未采取」。联系方式变更应保留「本合同履行期间」和「自变更之日起十五日以内」。这些只是核对规则，按各自引文判断。
输出 checks，与 issueSentences 逐一对应，index 从 0 开始并按原顺序，每句返回 evidence 和 missing 两个字符串数组。evidence 至少逐字抄录一处 quote 内与本句最相关的具体片段，覆盖本句后果和限定，分别抄写各片段，不要用省略号拼接。每处遗漏、矛盾或无依据的限定用 missing 列明；完全支持时填空数组。对单独成句的「原文未约定」或「原文未提及」，抄录最接近的条文作为 evidence。若引文确实未写该事项，missing 为 []，不要把该事项本身作为核验错误。不要返回只有布尔值的判断。`;

export const IssueChecksSchema = z.array(z.object({
  index: z.int().nonnegative(),
  evidence: z.array(z.string().trim().min(1)).min(1),
  missing: z.array(z.string().trim().min(2)),
})).min(1);

export function issueSentences(issue: string): string[] {
  return issue.split(/[。！？!?]+|(?<!\d)\.|\.(?!\d)/u).map((sentence) => sentence.trim()).filter(Boolean);
}

const omissionPrefix = /^原文未(?:提及|约定)/u;

export function normalizeIssueOmissionSentences(issue: string): string {
  const sentences = issueSentences(issue);
  const normalized = sentences.map((sentence) => omissionPrefix.test(sentence)
    ? sentence.replace(/，\s*也?\s*(未(?:约定|提及))/gu, '。原文$1')
      .replace(/，\s*(?:且|同时|则)?\s*(?=(?:甲方|乙方|丙方|双方|任何一方)(?:可能|将|会|需|须|应|有权|因此|从而|意味着))/u, '。')
    : sentence);
  // Preserve the original repair and edit inputs when there is nothing to split.
  if (normalized.every((sentence, index) => sentence === sentences[index])) return issue.replace(/。{2,}/gu, '。');
  return normalized.join('。') + (issue.endsWith('。') ? '。' : '');
}

const unmarkedOmission = /未(?:提及|约定|列举|明确|说明|写明|设(?:定|置)?|规定)|(?:无|没有)(?:上限|标准)|缺乏约束|不明(?:确)?$|不清(?:楚)?$/u;
const absoluteLimitDenial = /(?:无|没有|未设(?:定|置)?|不设(?:定|置)?)(?:任何|总额|累计)?(?:上限|标准|限制|时限(?:约束)?)|(?:免于|无需|不用)承担(?:额外|任何)?(?:赔偿|违约)?责任/gu;
const blanketRemedyDenial = /无(?:任何|其他)?救济|(?:没有|丧失|失去|不能寻求)(?:任何|其他|一切)?(?:争议)?救济/u;
const explicitRemedyBar = /不得(?:寻求|请求|获得|主张)?(?:任何|其他|一切)?救济|放弃(?:任何|其他|一切)?救济|不得(?:通过|以)(?:任何|其他|一切)(?:方式|途径)(?:主张权利|提出争议)/u;
const absoluteWords = ['全部', '一律', '一切', '任何', '必须', '无权'];

export function compactText(text: string): string {
  return buildCompactMap(text).compact;
}

export function hasUnsupportedAssertion(text: string, quote: string): boolean {
  const evidence = compactText(quote);
  const claim = compactText(text);
  return (blanketRemedyDenial.test(claim) && !blanketRemedyDenial.test(evidence) && !explicitRemedyBar.test(evidence))
    || (claim.match(absoluteLimitDenial) ?? []).some((phrase) => !evidence.includes(phrase))
    || absoluteWords.some((word) => claim.includes(word) && !evidence.includes(word));
}

const materialLimits = [
  { source: /经查实[^。！？]*?(?:限期整改|解除合同|追究赔偿责任)/u, consequence: /限期整改|解除合同|追究赔偿责任/u, condition: /查实|核实|查证|证实/u, label: '经查实后才可采取措施' },
  { source: /造成损失的[，,]?(?:依法)?(?:追究|承担)赔偿责任/u, consequence: /(?:追究|承担)赔偿责任|要求赔偿/u, condition: /(?:造成|导致|致使|产生|发生)[^，。；]{0,12}损失|(?:有|存在)(?:实际)?损失/u, label: '实际造成损失才追究赔偿责任' },
  { source: /扣除(?:乙方|承租人)(?:应|须|需)承担的/u, consequence: /扣除|扣减/u, condition: /(?:乙方|承租人)(?:应|须|需)?(?:承担|负担|应付|欠缴)/u, label: '仅扣乙方应承担的款项' },
  { source: /按照迟延缴纳租金数额每日万分之三/u, consequence: /(?:违约金.{0,12}万分|万分.{0,16}违约金|按日.{0,10}违约金)/u, condition: /(?:迟延缴纳|逾期未缴|欠缴|欠付|未按时缴纳)(?:的)?租金(?:数额|金额|为基数)|以(?:迟延缴纳|逾期未缴|欠缴|欠付)租金/u, label: '按迟延缴纳租金数额为基数' },
  { source: /违约金从未按时缴纳租金的次月首日起计算/u, consequence: /违约金.{0,14}(?:起算|计算|累计)|(?:计|缴纳|支付)违约金|万分之三/u, condition: /(?:次月|次一月)(?:首日|第一[日天]|1[日号]|一日)/u, label: '违约金自未按时缴租的次月首日起计算' },
  { source: /所产生的修复费用从乙方的租赁保证金中扣除/u, consequence: /(?:修复费|维修费).*(?:保证金|押金)|(?:保证金|押金).*(?:修复费|维修费)/u, condition: /甲方.{0,10}(?:组织|安排|委托|进行)修复/u, label: '仅扣甲方组织修复产生的费用' },
  { source: /办理完退房手续10个工作日内/u, consequence: /退还(?:剩余|保证金|押金|余额)|(?:保证金|押金|剩余部分).{0,14}退还/u, condition: /(?:办(?:理)?完|完成|办妥|办结)退房手续/u, label: '办完退房手续之日起算' },
  { source: /办理完退房手续10个工作日内/u, consequence: /退还(?:剩余|保证金|押金|余额)|(?:保证金|押金|剩余部分).{0,14}退还/u, condition: /(?:10|十)个工作日/u, label: '保留十个工作日' },
  { source: /甲方应当在扣除[^。]+无息退还/u, consequence: /退还(?:剩余|保证金|押金|余额)|(?:保证金|押金|剩余部分).{0,14}退还/u, condition: /(?:应当|须|必须|应(?!当)|需)(?!先?扣除|先?扣减)[^。]*退还/u, label: '甲方应当退还，不能把应当只用于扣除' },
  { source: /无息退还给乙方/u, consequence: /退还(?:剩余|保证金|押金|余额)|(?:保证金|押金|剩余部分).{0,14}退还/u, condition: /无息|不计利息/u, label: '无息退还' },
  { source: /如有租金余额一并予以退还/u, consequence: /退还(?:剩余|保证金|押金|余额)|(?:保证金|押金|剩余部分).{0,14}退还/u, condition: /(?:如|若|有|存在|如果)有?(?:未退的)?租金(?:的)?余额|租金(?:的)?余额(?:如|若)有/u, label: '如有租金余额一并退还' },
  { source: /本合同履行期间.{0,55}自变更之日起十五日以内/u, consequence: /(?:联系方式|信息).{0,25}变更|(?:变更|通知).{0,16}(?:十五|15)日/u, condition: /合同履行(?:期)?间|履行合同期间/u, label: '限于本合同履行期间' },
  { source: /自变更之日起十五日以内/u, consequence: /(?:变更|通知).{0,20}(?:十五|15)日/u, condition: /(?:自|从|在)?变更(?:之日|当天|当日)?(?:起|后)/u, label: '自变更之日起十五日以内' },
  { source: /按规定收回(?:住房|房屋)/u, consequence: /收回(?:住房|房屋)/u, condition: /按(?:照)?(?:有关)?规定/u, label: '收回住房须按规定' },
  { source: /(?:按规定|按照规定).{0,8}(?:处理|追究|处罚)/u, consequence: /(?:处理|追究|处罚)/u, condition: /按(?:照)?(?:有关)?规定/u, label: '处理措施须按规定' },
  { source: /虽通知但乙方不能在场[^。]*进入租赁房屋/u, consequence: /(?:入户|进入房屋|进入租赁房屋|进入住房|进屋)/u, condition: /(?:虽|已经|已)?通知(?:了)?(?:乙方)?(?:后|却|但)(?:乙方)?(?:无法|不能|未能)在场/u, label: '保留虽通知乙方但乙方不能在场这一独立触发条件' },
  { source: /一切损失[（(]包括第三方损失[）)]/u, consequence: /(?:一切|全部|所有)损失/u, condition: /第三方损失/u, label: '原文明确将第三方损失纳入责任范围' },
  { source: /如有绑定扣费账户[^。]*一并解除绑定/u, consequence: /(?:须|应当|应|需)[^。]{0,10}(?:解除绑定|解绑)/u, condition: /(?:如有|若有|已|如已|如果|绑定了|有绑定).{0,8}(?:绑定|绑扣|账户)/u, label: '结清费用时仅在已有绑定扣费账户的情况下须解绑' },
];

function localMissing(issue: string, quote: string): string[] {
  const evidence = compactText(quote);
  const sentences = issueSentences(issue).map((part) => compactText(part).replace(/^\p{P}+|\p{P}+$/gu, ''));
  const factual = sentences.filter((sentence) => !omissionPrefix.test(sentence));
  const facts = factual.join('。');
  const missing = materialLimits.filter(({ source, consequence, condition }) => source.test(evidence)
    && factual.some((sentence) => consequence.test(sentence)) && !condition.test(facts)).map(({ label }) => label);
  if (sentences.some((sentence) => {
    const marker = sentence.match(omissionPrefix);
    if (marker) return sentence.length === marker[0].length || /[，,；;：:]|因此|从而|所以|意味着/u.test(sentence);
    if (evidence.includes(sentence)) return false;
    return /原文未(?:提及|约定)/u.test(sentence) || unmarkedOmission.test(sentence) || hasUnsupportedAssertion(sentence, evidence);
  })) missing.push('事实与缺失判断须分句，责任和限制须有引文依据');
  if (/未履行及时通知义务或采取有效措施/u.test(evidence) && /扩大部分|损失扩大.{0,20}承担|或未?采取有效措施.{0,15}致/u.test(facts)
    && !/歧义|否定范围.{0,6}不明确|是否(?:也|同时)(?:修饰|否定|涵盖)/u.test(facts)) missing.push('保留「未履行……或采取……」的否定范围歧义');
  if (/剩余部分无息退还/u.test(evidence) && /(?:保证金|押金)/u.test(facts)
    && !/保证金|押金/u.test(evidence)) missing.push('引文未指明剩余款项是租赁保证金');
  if (/^(?:[（(]\d+[）)]|\d+[.、])/.test(evidence) && /禁止行为|属于禁止/u.test(facts)
    && !/不得有下列行为|禁止下列行为/u.test(evidence)) missing.push('引用清单上位句才能确定该项属于禁止行为');
  if (/合同期内[，,]乙方不得有下列行为/u.test(evidence) && /禁止行为|属于禁止|不得/u.test(facts)
    && !/合同期内|合同期限内|合同履行期间|租赁期内|租期内/u.test(facts)) missing.push('禁止行为限于合同期内');
  if (/未及时解绑.*责任由乙方承担/u.test(evidence) && /(?:账户|账号)/u.test(facts)
    && !/(?:账户|账号)/u.test(evidence)) missing.push('引文未写明解绑对象');
  if (/配合[^。]{0,30}采集/u.test(evidence) && /(?:应当|应|须|必须|需)提供/u.test(facts)
    && !/(?:应当|应|须|必须|需)提供/u.test(evidence)) missing.push('原文要求配合采集，未要求签约方自行提供资料');
  if (/本人承诺/u.test(evidence) && /乙方承诺/u.test(facts) && !/乙方承诺/u.test(evidence)) missing.push('引文的承诺人为「本人」');
  if (/本人及(?:共同申请人|同住家庭成员)/u.test(evidence) && /乙方及(?:共同申请人|同住家庭成员)/u.test(facts)
    && !/乙方及(?:共同申请人|同住家庭成员)/u.test(evidence)) missing.push('保留引文中的主体「本人」及相应人员');
  if (/以入住时现场双方确认/u.test(evidence) && sentences.some((sentence) => omissionPrefix.test(sentence)
    && /时间|时限|何时|什么时候/u.test(sentence) && /确认/u.test(sentence))) missing.push('原文已约定入住时双方现场确认');
  return missing;
}

export function checkReviewIssue(issue: string, quote: string, response: unknown): {
  status: 'supported' | 'unsupported' | 'pending'; missing: string[];
} {
  const compactQuote = compactText(quote);
  const checks = IssueChecksSchema.safeParse(response);
  const missing = localMissing(issue, quote);
  const valid = checks.success && checks.data.length === issueSentences(issue).length
    && checks.data.every(({ index, evidence }, position) => index === position
      && evidence.some((fragment) => compactText(fragment).length >= 4)
      && evidence.every((fragment) => /[\p{L}\p{N}]/u.test(fragment) && compactQuote.includes(compactText(fragment))));
  if (valid) missing.push(...checks.data.flatMap((check) => check.missing));
  if (missing.length) return { status: 'unsupported', missing: [...new Set(missing)] };
  return valid ? { status: 'supported', missing: [] } : { status: 'pending', missing: ['逐句核验缺失或所列引文无法在引用范围内定位'] };
}
