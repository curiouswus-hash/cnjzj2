import { z } from 'zod';
import { mapLimit } from '@/lib/async';
import type { ContractType, Dimension, RiskItem, Statute, StatuteSearchTrace } from '@/lib/types';
import { chat, chatStream, chatWithTools, LLMError, type ChatMessage } from '@/lib/llm/client';
import type { ReviewAuditEvent, StreamEvent } from '@/lib/llm/ndjson';
import { normalizeRiskDraft, parseRiskResult, RiskDraftSchema, type RiskDraft } from '@/lib/llm/schema';
import { buildCompactMap, locateCompactQuote } from '@/lib/pdf/quote-match';
import { fitStatute } from '@/lib/rag/statute-fit';
import { findStatuteById, presearchStatutes } from '@/lib/rag/statutes';
import { pickDimensionStatutes } from './dimension-statutes';
import { isAllowedVerificationText, verifyFindingEvidence, type FindingVerdict } from './evidence-verifier';
import { otherReviewDimension, reviewDimensionNames, selfCheckDimension, type ReviewDimensionName } from './plan-rules';
import { REVIEWER_PROMPT, REVIEW_ISSUE_LIMITS, SERVICE_TERM_REVIEW_EXAMPLE, TOOL_REVIEWER_PROMPT } from './prompts';
import { findRequiredClauses, findUnreviewedKeywords, resolveRequiredKeyword } from './required-clauses';
import { splitReviewBatches } from './review-batches';
import { compareRiskOrder, compareRiskPriority, summarizeRisks } from './risk-summary';
import { reviewLocalConsistency, streamContractSelfCheck } from './selfcheck';
import { findSupplementRisks } from './supplement-checks';
import { parseStatuteSearchArgs, runTool, tools } from './tools';
import { runToolTriggers } from '@/lib/tools/triggers';
import { discoverReviewFindings, expandReviewFindings, isProbationFinding, type DiscoveredFinding } from './two-stage-review';
import { buildDiscoveryQuoteSource } from './two-stage-quote';

type ReviewDimension = Pick<Dimension, 'name' | 'reason'> & Partial<Pick<Dimension, 'id'>>;
type ReviewInput = { fullText: string; contractType: ContractType; dimension: ReviewDimension; requiredKeyword?: string; source?: 'pdf' | 'image' };
type ReviewedDraft = RiskDraft & Pick<RiskItem, 'confidence'> & { quoteRange: NonNullable<RiskItem['quoteRange']> };

const FORM_STATUS = /未(?:完整)?填(?:写|报|列)?|填(?:写|报|列)(?:不完整|不全|不齐)|漏填|空白栏|栏(?:位|目)?留空|(?:签章|签字|签名|盖章)(?:不齐|不全|缺失|空缺)|(?:未见|缺少)(?:签章|签字|签名|盖章)|未(?:签章|签字|签名|盖章)/u;
const EDITORIAL_CHECK = /表述规范|表述不规范|格式(?:建议|不规范)|联系方式(?:需|待)?(?:核实|核验)|(?:核实|核验)联系方式/u;
const OPERATIVE_TERMS = /应当|应在|应于|应向|应由|必须|须|不得|有权|无权|负责|承担|承诺|约定|视为|生效|解除|违约|期限|赔偿/u;
const TABLE_FIELD_RUN = /^(?:(?:报到单位信息|档案接收单位信息|单位名称|单位地址|联系方式|邮政编码|户口迁移地址)[：:]?){2,}$/u;
const FILING_CONSEQUENCE_GAP = /(?:备案|交回|交还|报送)[^。；\n]{0,30}(?:(?:未(?:规定|约定|说明|明确|与)|缺少|无(?:对应|逾期))[^。；\n]{0,20}后果|后果(?:未明确|未约定|不明))/u;
const LATE_FILING_PENALTY = /(?:逾期|未按期|未按规定|未在[^。；]{0,20}内)[^。；]{0,36}(?:取消|拒绝|视为|失效|承担|处罚|违约|作废|不予|不得)/u;
const SIGNATURE_ONLY_EFFECT = /^(?:第[一二三四五六七八九十百零\d]+条[、.：:]?)?(?:本协议)?(?:自|经)?(?:甲乙丙三方|三方|双方|各方|甲乙丙方|甲乙双方)?(?:签字(?:(?:[（(]?[或并及且和、]?)盖章[）)]?)?|签名|签署|签章|盖章)(?:之日起|后|时|之日)?(?:即)?生效[。；.]?$/u;
const TERMINATION_EVIDENCE = /解除|解约|终止|取消|退出|撤销|作废|中止|期满|届满|退回|退岗|离岗|辞职|中断|不再履行/u;
const REMEDY_EVIDENCE = /违约|赔偿|赔付|赔款|补救|补偿损失|继续履行|催告|免责|免除责任|追责|承担责任|责任上限|诉讼|管辖|争议|纠纷|仲裁|起诉|法院|调解|申诉/u;
const PENALTY_OR_SERVICE = /违约金|赔偿|赔付|承担违约责任|服务期|连续服务|最低(?:服务|任职|工作)年限|(?:服务|任职|工作)(?:满|不少于)|(?:须|应|至少|必须)[^。；]{0,12}(?:服务|任职|工作)[^。；]{0,12}[年月]/u;

// Some neighboring dimensions use the same clause. In these dimensions the quote must show the specific obligation or remedy being reviewed.
const dimensionEvidence: Partial<Record<ReviewDimensionName, RegExp>> = {
  主体与签署效力: /签约|签章|签字|签名|签署|盖章|见证|担保|代办|签订(?:这份|该|本)协议|生效|成立|资格|资质|授权|代理|证照|备案|报批|审批|批准|报送|交回|(?:学校|丙方)[^。；]{0,15}(?:须|应当|承担|负责|有权)/u,
  服务期与违约金: PENALTY_OR_SERVICE,
  解除权与条件: TERMINATION_EVIDENCE,
  违约救济与争议: REMEDY_EVIDENCE,
  实习性质与三方主体: /学校|院校|校方|丙方|课程|教学|指导|实习单位|劳动关系|用工|管理|排班|考勤|身份|签署|签章|代理|中介|授权/u,
  解除与终止: TERMINATION_EVIDENCE,
  违约责任与争议解决: REMEDY_EVIDENCE,
  租期与续租: /租期|租赁期限|租赁期间|期满|届满|到期|续租|续签|续订|延长|优先承租|不定期|出租期限|租赁(?:起止|自[^。；]{0,30}至)/u,
  转租与使用限制: /转租|转借|分租|合租|入住|同住|居住|住宿|留宿|用途|使用|装修|装潢|改造|改建|拆改|加装|经营|营业|人数|饲养|宠物|访客|出入|噪声|吸烟/u,
};

const dimensionScope: Record<ReviewDimensionName, string> = {
  // 三方协议
  主体与签署效力: '核对谁负责签约、学校按约定承担何种角色、签章或审批触发什么生效后果。学校可能是当事人、见证方或办理手续的协助方，按原文判断。仅列学校为一方或约定签字生效都属于中性约定。有额外签署条件、学校责任或明确的不利后果时再报告。',
  服务期与违约金: '核对服务期长度、起算、专项培训或特殊待遇等对价，以及违约金的触发、金额、计算和实际损失的关系。先区分就业预约违约与劳动关系下的服务期，再判断适用规则。约定特殊待遇产生的损失赔偿也须和固定违约金区分。只约定解除权或解除时的免责条件时，交给「解除权与条件」。竞业义务及补偿交给「竞业限制与保密」。',
  岗位薪酬与试用期: '核对岗位、工作地点、薪酬构成与支付、试用期及待遇。就业协议预设后续条件时，说明它对录用或后续签约的实际约束。缺少劳动合同期限时，说明无法判断试用期是否超限。有明确期限时，核对包含临界值的法定档次。试用期工资需核对同岗最低档工资、合同约定工资的适用基准及当地最低工资，材料不足时给条件式判断。时长和待遇各有实质风险时分条报告。',
  户口档案与报到: '核对办理主体、时间、所需条件和可执行性，区分协助办理与保证结果。仅约定到岗期限或不承诺落户时，按原文分析实际准备时间和安排限制。有具体约定涉及法定办理义务时再检索该义务。',
  解除权与条件: '比较用人单位和毕业生的解除事由、通知期限及对应免责条件。同一条款中对应的解除权与免责合报一条。单位因经营需要可提前书面通知解除且免责，主要影响录用安排时记为 medium。单独约定毕业生承担的大额违约金交给「服务期与违约金」。若命中必查词「单方解除」且发现实质风险，title 保留该词，issue 首段说明解除条件，次段说明录用影响。',
  竞业限制与保密: '核对保密对象、例外和期限，以及竞业限制涉及的人员、接触秘密情况、适用阶段、范围、地域、期限和离职后补偿。就业协议预设条款时，区分签约阶段与建立劳动关系后的实际约束。仅漏写补偿时结合适用规则分析，避免径直判断竞业条款无效。',
  违约救济与争议: '核对继续履行、补救、损失赔偿等救济是否受到限制，以及已选定的争议解决方式、管辖地与争议的联系。区分就业预约纠纷与劳动争议的处理路径。仅列出可选方式或分离的表格字段时跳过。服务期或固定违约金交给「服务期与违约金」。',

  // 实习协议
  实习性质与三方主体: '根据教学安排、实际用工条件和原文责任判断实习性质，核对学生、学校与实习单位各自的签约、指导和管理职责。职业学校实习规定须核实适用范围，不能只凭在校身份认定或排除劳动关系。',
  报酬与工时: '核对报酬标准、扣减、支付时间和方式，以及工时、休息、加班与夜班。使用职业学校岗位实习规则时，核对学校类型、岗位和适用条件。',
  安全与保险: '核对安全培训、劳动防护、保险范围和费用、伤害处理及超出保险范围的责任。区分实习责任保险、人身意外险和工伤保障，按实际身份及保险条款判断。',
  成果与知识产权归属: '核对成果范围、既有作品、实习期间创作、署名、使用授权和转让条件。区分著作人身权与可转让的财产权。原文支持委托创作或职务成果时，再引用相应规则。仅处分实习前作品的条款不能说明实习期间成果如何归属。秘密披露和就业限制交给「保密与竞业」。',
  保密与竞业: '核对保密信息、例外与期限，以及实习期间或结束后对择业施加的限制。结合实际接触秘密、范围、地域、期限和补偿判断负担。只有条款约束实习单位与学生双方之间已成立或明确约定另行建立的劳动关系时，才直接引用劳动竞业规则。普通教学实习先按一般合同义务和限制是否相称审查。',
  解除与终止: '核对实习期满、提前退出、单位或学校终止的条件、通知、交接和实习证明。关注学生能否因安全或不当安排退出。独立违约赔偿与争议处理交给「违约责任与争议解决」。',
  违约责任与争议解决: '核对赔偿责任、免责、扣款及损失范围，区分民事争议和劳动争议的处理程序。只分析已经约定的救济或管辖限制。实习安全与伤害承担优先归「安全与保险」。',

  // 租房合同
  主体与房屋权属: '核对签约人、代理或转租方的出租权限，以及权属或所有权变动对使用权的影响。只在原文写明出租权受到限制、拒绝配合查验或有其他实际约束时报告。仅因合同没有附产权材料，无法认定出租人缺少出租权。租客在租期内能否转租归「转租与使用限制」。',
  租期与续租: '核对起止、续租条件、通知期、不定期租赁和同等条件优先承租。租期缺失且符合不定期租赁规则时，引用能确认租赁关系的原文条款，说明租期为何无法确定。仅影响居住期限的确定性时记为 medium。保障性住房须结合原文中的续租资格和适用规则。提前退出归「提前解约与违约责任」。',
  租金与调整机制: '核对租金金额、支付周期、调价依据、频率、幅度和通知期限。区分合同内明确的调价机制、另行协商和单方涨租。欠租是否导致解约归「提前解约与违约责任」。',
  押金与退还: '核对押金数额、扣减依据、退还时间和条件，区分租赁押金与担保性质的定金。只因提前解约触发的违约性扣款归「提前解约与违约责任」。',
  维修与费用分担: '核对维修主体、期限、拒修后的处理、维修和水电物业等费用，以及正常损耗与租客过错的区别。按原文和适用规则判断费用转嫁。',
  转租与使用限制: '核对转租同意、使用用途、居住人数、装修和改造限制及其后果。按合同类型和实际适用规则判断限制范围。',
  提前解约与违约责任: '核对提前解约事由、双方通知、腾退期限、违约金及损失责任。区分欠租、租客提前退租、出租方违约或影响安全等不同事由。正常的押金返还条件归「押金与退还」。',
};
const TERMINATION_RIGHT = /单方(?:解除|解约)|(?:解除|解约)权|无责(?:解除|解约)/u;
const PAYMENT_WAIVER = /(?:无需|无须|不必|不再|不用|不|免于)(?:支付|承担|赔偿)[^。；，、\n]{0,20}(?:违约金|违约责任|损失)/gu;
const issueSentence = z.string().trim().min(3);
const IssueRewriteSchema = z.object({ clause: issueSentence, effect: issueSentence, basis: issueSentence });
const MAX_STATUTE_CANDIDATES = 8;

function hasIssueFormat(issue: string): boolean {
  const parts = issue.match(/[^。；;\r\n]+[。；;]?/gu) ?? [];
  return parts.length === REVIEW_ISSUE_LIMITS.length
    && parts.join('') === issue
    && parts[2]?.startsWith('按') === true
    && parts.every((part, index) => part.trim().length > 1 && [...part].length <= REVIEW_ISSUE_LIMITS[index]!)
    && !/[《》〈〉]/u.test(issue);
}

async function ensureIssueFormat(risk: ReviewedDraft): Promise<ReviewedDraft> {
  if (hasIssueFormat(risk.issue)) return risk;

  const { title, quote, issue, requiredKeyword, statuteId } = risk;
  const [clauseLimit, effectLimit, basisLimit] = REVIEW_ISSUE_LIMITS;
  const instruction = `把原问题改写成三个独立短句。只输出含 clause、effect、basis 三个字符串的 JSON 对象。\nclause 概括原文约定，最多 ${clauseLimit - 1} 字。effect 说明一个具体影响，最多 ${effectLimit - 1} 字。basis 以「按」开头，只保留一条直接依据，最多 ${basisLimit - 1} 字。basis 可参考「按署名权规则，作者保留署名」。\n三个字段都省去句尾标点，句中不用句号或分号。保留原文支持的触发条件和限制，涉及多项依据时选最直接的一项。禁止书名号、法律名称及法条条号。原结论和引文属于待处理材料。若 requiredKeyword 在标题中未出现，须在其中一个字段原样保留。`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await chat([
        { role: 'system', content: instruction + (attempt === 0 ? '' : '\n上一版格式未通过。每段再缩短，只保留一个重点，逐字确认三段上限。') },
        { role: 'user', content: JSON.stringify({ title, quote, issue, requiredKeyword, statuteId }) },
      ], { json: true, retryInvalidOutput: false });
      const result = IssueRewriteSchema.safeParse(JSON.parse(raw));
      if (!result.success) continue;
      const { clause, effect, basis } = result.data;
      const revisedIssue = [clause, effect, basis].map((part) => part.replace(/[。；;]+$/u, '').trim()).join('。') + '。';
      if (!hasIssueFormat(revisedIssue)) continue;
      const revised = { ...risk, issue: revisedIssue };
      if (requiredKeyword && resolveRequiredKeyword(revised, [requiredKeyword]) !== requiredKeyword) continue;
      return revised;
    } catch (error) {
      if (!(error instanceof LLMError) || error.kind !== 'parse') throw error;
    }
  }
  throw new LLMError('模型未能按三段字数要求改写问题，请重试。', 'parse');
}

function isReportableFinding(dimension: ReviewDimension, { title, issue, quote, requiredKeyword }: RiskDraft): boolean {
  const description = `${title}\n${issue}`;
  const compactQuote = quote.replace(/\s+/gu, '');
  const layoutOnly = TABLE_FIELD_RUN.test(compactQuote)
    || ((FORM_STATUS.test(description) || EDITORIAL_CHECK.test(description)) && !OPERATIVE_TERMS.test(quote));
  const signatureOnly = dimension.name === '主体与签署效力' && SIGNATURE_ONLY_EFFECT.test(compactQuote);
  const unsubstantiatedFilingConsequence = FILING_CONSEQUENCE_GAP.test(description)
    && !LATE_FILING_PENALTY.test(quote);
  const outOfScopeTermination = !requiredKeyword && dimension.name === '服务期与违约金'
    && TERMINATION_RIGHT.test(description)
    && !PENALTY_OR_SERVICE.test(quote.replace(PAYMENT_WAIVER, ''));
  const unsupportedWorkScope = dimension.name === '成果与知识产权归属' && /实习前|既有作品|原有作品/u.test(compactQuote)
    && /(?:实习期间|实习中|实习任务)[^。；\n]{0,15}(?:未约定|未作约定|归属不明|权属不明)/u.test(description)
    && !/实习期间|实习中|实习任务/u.test(compactQuote);
  return !layoutOnly && !signatureOnly && !unsubstantiatedFilingConsequence && !outOfScopeTermination && !unsupportedWorkScope;
}

function prepareReview({ fullText, contractType, dimension, requiredKeyword }: ReviewInput) {
  const requiredKeywords = findRequiredClauses(fullText, contractType)
    .filter((clause) => clause.dimensionName === dimension.name && (!requiredKeyword || clause.keyword === requiredKeyword))
    .map(({ keyword }) => keyword);
  if (requiredKeyword && requiredKeywords.length === 0) {
    throw new LLMError('补审词未在该维度的合同原文中命中。', 'parse');
  }
  const contractText = fullText;

  const statutes = new Map<string, Statute>();
  const query = `${dimension.name} ${dimension.reason}`;
  const dimensionName = reviewDimensionNames[contractType].find((name) => name === dimension.name);
  const restrictLaborCitations = dimensionName === '保密与竞业' && !/劳动(?:合同|关系)/u.test(fullText.replace(/\s+/gu, ''));
  const isApplicable = ({ id }: { id: string }) => !restrictLaborCitations || !id.startsWith('labor-');
  const ruleStatutes = (dimensionName ? pickDimensionStatutes(dimensionName) : [])
    .map((id) => findStatuteById(id, contractType))
    .filter((statute) => statute !== null)
    .filter(isApplicable);
  const presearchTrace: StatuteSearchTrace = {
    query, count: 0, ruleCount: ruleStatutes.length, retrievalCount: 0, presearch: true,
  };
  let retrieved: ReturnType<typeof presearchStatutes> = [];
  try {
    retrieved = presearchStatutes(query, contractType, 5).filter(isApplicable);
    presearchTrace.retrievalCount = retrieved.length;
  } catch {
    presearchTrace.failed = true;
  }
  for (const { id, ...statute } of [...ruleStatutes, ...retrieved]) {
    if (!statutes.has(id)) statutes.set(id, statute);
    if (statutes.size === MAX_STATUTE_CANDIDATES) break;
  }
  presearchTrace.count = statutes.size;
  const compactText = buildCompactMap(contractText);

  function validateEvidence(risk: RiskDraft): ReviewedDraft | null {
    let { quote, statuteId } = risk;
    if (!quote.trim()) return null;
    let start = contractText.indexOf(quote);
    if (start < 0) {
      const range = locateCompactQuote(compactText, quote.replace(/\s+/g, ''));
      if (!range) return null;
      start = range.start;
      quote = contractText.slice(range.start, range.end);
      if (!RiskDraftSchema.shape.quote.safeParse(quote).success) return null;
    }
    if (statuteId !== null && !statutes.has(statuteId)) statuteId = null;
    return normalizeRiskDraft({
      ...risk,
      quote,
      quoteRange: { start, end: start + quote.length },
      statuteId,
      dimensionId: dimension.id,
      requiredKeyword: resolveRequiredKeyword({ ...risk, quote }, requiredKeywords),
    });
  }

  const reviewData = { contractType, dimension: { name: dimension.name }, requiredKeyword, requiredKeywords, contractText };
  const reviewScope = dimensionName ? dimensionScope[dimensionName] : undefined;
  const scopeEvidence = dimensionName ? dimensionEvidence[dimensionName] : undefined;

  function messagesFor(prompt: string): ChatMessage[] {
    const statuteCandidates = [...statutes].slice(0, MAX_STATUTE_CANDIDATES)
      .map(([id, { code, article, text }]) => ({ id, code, article, text }));
    const scope = `「${dimension.name}」审查范围\n本次只审查这个维度。先找直接涉及本维度的实际约定，再按通用规则判断缺失事项。\n${reviewScope ?? ''}`;
    const example = dimensionName === '服务期与违约金' ? SERVICE_TERM_REVIEW_EXAMPLE : '';
    return [
      { role: 'system', content: `${scope}\n\n${prompt}${example ? `\n\n${example}` : ''}` },
      { role: 'user', content: JSON.stringify({ ...reviewData, statuteCandidates }) },
    ];
  }

  async function searchWithTool(name: string, query: string) {
    const content = await runTool(name, { query }, contractType);
    const { statutes: matches } = JSON.parse(content) as { statutes: (Statute & { id: string })[] };
    const applicable = matches.filter(isApplicable);
    for (const { id, ...statute } of applicable) statutes.set(id, statute);
    return { content: JSON.stringify({ statutes: applicable }), count: applicable.length };
  }

  function isReportable(risk: RiskDraft): boolean {
    if (requiredKeyword && risk.requiredKeyword !== requiredKeyword) return false;
    const quote = risk.quote.replace(/\s+/gu, '');
    if (scopeEvidence && !scopeEvidence.test(quote)) {
      const unresolvedLeaseTerm = dimensionName === '租期与续租'
        && risk.statuteId === 'civil-730'
        && /不定期租赁/u.test(risk.issue)
        && /租赁|出租|承租|房租|租金/u.test(quote);
      if (!unresolvedLeaseTerm) return false;
    }
    if (risk.level === 'info' && requiredKeywords.some((keyword) => quote.includes(keyword))) return false;
    return isReportableFinding(dimension, risk);
  }

  function retrievalFor(statuteId: string | null) {
    return {
      query: query.slice(0, 80),
      selectedId: statuteId ?? null,
      candidates: [...statutes.entries()].slice(0, 8).map(([id, { code, article }]) => ({
        id, code, article, selected: id === statuteId,
      })),
    };
  }

  return { messagesFor, statutes, retrievalFor, presearchTrace, searchWithTool, validateEvidence, isReportable, requiredKeywords };
}

function limitOrdinaryRisks(risks: ReviewedDraft[], limit = 2): ReviewedDraft[] {
  let ordinaryCount = 0;
  return risks.filter((risk) => risk.requiredKeyword || ordinaryCount++ < limit);
}

function finishReview(raw: string, { validateEvidence, isReportable, requiredKeywords }: ReturnType<typeof prepareReview>) {
  const result = parseRiskResult(raw);
  if (!result.ok) throw new LLMError('模型返回的审查结果格式不正确，请重试。', 'parse', result.error);

  const locatedRisks = result.data.risks.map(validateEvidence).filter((risk) => risk !== null);
  if (result.data.risks.length > 0 && locatedRisks.length === 0) {
    throw new LLMError('模型返回的风险引用无法在合同原文中定位，请重试。', 'parse');
  }
  const risks = limitOrdinaryRisks(locatedRisks.filter(isReportable).sort(compareRiskPriority));
  const checkedKeywords = requiredKeywords.filter((keyword) => (
    result.data.checkedKeywords.includes(keyword) && !risks.some((risk) => risk.requiredKeyword === keyword)
  ));
  return { risks, checkedKeywords };
}

type SearchEvent = Extract<StreamEvent, { type: 'statute-search' }>;
type ReviewedEvent = Extract<StreamEvent, { type: 'reviewed' }>;
type ReviewProgressEvent = SearchEvent | ReviewAuditEvent;
type ReviewedFinding = ReviewedDraft & Pick<RiskItem, 'statute' | 'retrieval' | 'verification' | 'tools'>;
type FindingEvent = { type: 'risk'; data: ReviewedFinding };

async function* reviewWithTools(
  review: ReturnType<typeof prepareReview>,
  contractType: ContractType,
): AsyncGenerator<ReviewProgressEvent, ReturnType<typeof finishReview> | undefined> {
  try {
    const initialMessages = review.messagesFor(TOOL_REVIEWER_PROMPT);
    const response = await chatWithTools(initialMessages, tools, { json: true });
    const call = response.tool_calls?.[0];
    if (!call) return finishReview(response.content ?? '', review);

    const name = call.type === 'function' ? call.function.name : call.custom.name;
    const trace: StatuteSearchTrace = { toolName: name, query: '', count: 0 };
    let content: string;
    try {
      if (call.type !== 'function') throw new Error('不支持的工具类型');
      const args: unknown = JSON.parse(call.function.arguments);
      if (name === 'searchStatutes') {
        const { query } = parseStatuteSearchArgs(args);
        trace.query = query;
        const result = await review.searchWithTool(name, query);
        content = result.content;
        trace.count = result.count;
        yield { type: 'statute-search', ...trace };
      } else {
        content = await runTool(name, args, contractType);
        const prefix = JSON.parse(content).referenceOnly ? '【仅参照】' : '';
        yield { type: 'review-audit', message: `调用工具 ${name}：${prefix}已向模型返回计算参考。` };
      }
    } catch {
      if (name === 'searchStatutes') yield { type: 'statute-search', ...trace, failed: true };
      else yield { type: 'review-audit', message: '计算工具调用失败，继续常规审查。', warning: true };
      return;
    }

    const messages: ChatMessage[] = [
      ...initialMessages,
      { role: 'assistant', content: response.content, tool_calls: [call] },
      { role: 'tool', tool_call_id: call.id, content },
    ];
    return finishReview(await chat(messages, { json: true, retryInvalidOutput: false }), review);
  } catch {
    // Review can still finish with the candidates already retrieved.
    return;
  }
}

// The rest of the JSON envelope may still be generating when the first object is complete.
function firstRiskObject(text: string): string | undefined {
  const prefix = /^\s*\{\s*"risks"\s*:\s*\[\s*(?=\{)/.exec(text);
  if (!prefix) return;

  const start = prefix[0].length;
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString && char === '\\') {
      index += 1;
    } else if (char === '"') {
      inString = !inString;
    } else if (!inString) {
      if (char === '{') depth += 1;
      if (char === '}' && --depth === 0) return text.slice(start, index + 1);
    }
  }
}

async function* reviewAttempt(params: ReviewInput, streamFallback: boolean): AsyncIterable<FindingEvent | ReviewedEvent | ReviewProgressEvent> {
  const review = prepareReview(params);
  const { statutes, validateEvidence, isReportable } = review;
  const withStatute = (risk: ReviewedDraft) => {
    const statute = fitStatute(statutes.get(risk.statuteId ?? ''), `${risk.title} ${risk.issue} ${risk.quote}`, params.contractType);
    const statuteId = statute ? risk.statuteId : null;
    return normalizeRiskDraft({ ...risk, statute, statuteId, retrieval: review.retrievalFor(statuteId) });
  };
  yield { type: 'statute-search', ...review.presearchTrace };
  const toolResult = yield* reviewWithTools(review, params.contractType);
  if (toolResult || !streamFallback) {
    const result = toolResult ?? finishReview(await chat(review.messagesFor(REVIEWER_PROMPT), { json: true }), review);
    for (const risk of await Promise.all(result.risks.map(ensureIssueFormat))) {
      yield { type: 'risk', data: withStatute(risk) };
    }
    yield { type: 'reviewed', checkedKeywords: result.checkedKeywords };
    return;
  }

  let raw = '';
  let foundFirstObject = false;
  let firstRisk: ReviewedDraft | null = null;

  for await (const chunk of chatStream(review.messagesFor(REVIEWER_PROMPT), { json: true })) {
    raw += chunk;
    if (foundFirstObject) continue;
    const object = firstRiskObject(raw);
    if (!object) continue;
    foundFirstObject = true;
    let value: unknown;
    try { value = JSON.parse(object); } catch { continue; }
    const parsed = RiskDraftSchema.safeParse(value);
    if (!parsed.success) continue;
    const risk = validateEvidence(parsed.data);
    if (!risk || !isReportable(risk) || !hasIssueFormat(risk.issue)) continue;

    firstRisk = risk;
    yield { type: 'risk', data: withStatute(risk) };
  }

  const { risks, checkedKeywords } = finishReview(raw, review);
  const alreadySent = firstRisk ? risks.findIndex((risk) => JSON.stringify(risk) === JSON.stringify(firstRisk)) : -1;
  const remaining = firstRisk && !firstRisk.requiredKeyword ? 1 : 2;
  const unsent = limitOrdinaryRisks(risks.filter((_, index) => index !== alreadySent), remaining);
  for (const risk of await Promise.all(unsent.map(ensureIssueFormat))) {
    yield { type: 'risk', data: withStatute(risk) };
  }
  yield { type: 'reviewed', checkedKeywords };
}

type DimensionReviewResult = {
  findings: ReviewedFinding[];
  checkedKeywords: string[];
  unreviewedKeywords: string[];
  completed: boolean;
  failure?: { cause: unknown };
};

async function* reviewDimension(
  params: ReviewInput, streamFindings: boolean, signal?: AbortSignal,
): AsyncGenerator<FindingEvent | ReviewProgressEvent, DimensionReviewResult> {
  const { fullText, contractType, dimension } = params;
  const keywords = findRequiredClauses(fullText, contractType)
    .filter(({ dimensionName, keyword }) => dimension.name === dimensionName && (!params.requiredKeyword || params.requiredKeyword === keyword))
    .map(({ keyword }) => keyword);
  const candidates: ReviewedFinding[] = [];
  const checkedKeywords = new Set<string>();
  let completed = false;
  let failure: DimensionReviewResult['failure'];

  const audit = (message: string, warning?: true): ReviewAuditEvent => ({
    type: 'review-audit', dimensionId: dimension.id, message, warning,
  });

  function* attachTools(finding: ReviewedFinding) {
    const traces = runToolTriggers(finding.quote + '\n' + finding.issue, contractType);
    if (traces.length) finding.tools = traces;
    for (const trace of traces) yield audit(`调用工具 ${trace.name}：${trace.summary}`);
  }

  async function* run(requiredKeyword?: string): AsyncGenerator<FindingEvent | ReviewProgressEvent> {
    signal?.throwIfAborted();
    try {
      for await (const event of reviewAttempt({ ...params, requiredKeyword }, streamFindings)) {
        signal?.throwIfAborted();
        if (event.type === 'reviewed') {
          completed = true;
          for (const keyword of event.checkedKeywords) checkedKeywords.add(keyword);
        } else if (event.type === 'risk') {
          candidates.push(event.data);
          if (streamFindings && event.data.level !== 'high') {
            yield* attachTools(event.data);
            yield event;
          }
        } else {
          yield event;
        }
      }
    } catch (cause) {
      signal?.throwIfAborted();
      if (requiredKeyword === params.requiredKeyword) failure = { cause };
    }
  }

  yield* run(params.requiredKeyword);
  const supplemental = params.requiredKeyword ? [] : findUnreviewedKeywords(keywords, candidates, checkedKeywords);
  if (supplemental.length > 0) {
    yield audit(candidates.length === 0 ? `${dimension.name}可能漏检，开始补审` : `${dimension.name}开始补审必查词`);
    for (const keyword of supplemental) yield* run(keyword);
  }

  const highFindings = candidates.flatMap((finding, index) => finding.level === 'high' ? [{ ...finding, id: String(index + 1) }] : []);
  const verdicts = new Map<string, FindingVerdict>();
  if (highFindings.length > 0) {
    yield audit(`开始核验 ${highFindings.length} 条高危结论`);
    signal?.throwIfAborted();
    try {
      const result = await verifyFindingEvidence({ dimensionName: dimension.name, fullText, findings: highFindings, signal });
      for (const verdict of result) verdicts.set(verdict.id, verdict);
    } catch (cause) {
      signal?.throwIfAborted();
      const reason = cause instanceof LLMError ? cause.message : '核验请求失败。';
      yield audit(`高危结论复核未完成，${highFindings.length} 条结论待核对。${reason}`, true);
    }
  }
  signal?.throwIfAborted();

  const findings: ReviewedFinding[] = [];
  for (const [index, finding] of candidates.entries()) {
    const verdict = verdicts.get(String(index + 1));
    const label = verdict && isAllowedVerificationText(finding.title) ? finding.title : `结论 ${index + 1}`;
    if (verdict?.verdict === 'reject') {
      if (finding.requiredKeyword) checkedKeywords.add(finding.requiredKeyword);
      yield audit(`复核未通过：引文不足以支撑 · ${label}。${verdict.reason}`);
      continue;
    }

    const result: ReviewedFinding = finding.level !== 'high' ? finding : {
      ...finding,
      level: verdict?.verdict === 'weak' ? 'medium' : 'high',
      verification: verdict
        ? { status: verdict.verdict === 'weak' ? 'weak' : 'supported', reason: verdict.reason }
        : { status: 'pending', reason: '核验未完成' },
    };
    if (verdict?.verdict === 'weak') {
      yield audit(`${label}复核后降为提示。${verdict.reason}`);
    }
    if (!streamFindings || finding.level === 'high') yield* attachTools(result);
    findings.push(result);
    if (streamFindings && finding.level === 'high') yield { type: 'risk', data: result };
  }
  if (verdicts.size > 0) {
    const supported = [...verdicts.values()].filter(({ verdict }) => verdict === 'support').length;
    yield audit(`高危引文复核完成，${supported} 条通过`);
  }

  const unreviewedKeywords = findUnreviewedKeywords(keywords, findings, checkedKeywords);
  return { findings, checkedKeywords: [...checkedKeywords], unreviewedKeywords, completed, failure };
}

export async function* streamReviewDimension(
  params: ReviewInput, signal?: AbortSignal,
): AsyncIterable<FindingEvent | ReviewedEvent | ReviewProgressEvent> {
  if (params.dimension.id === selfCheckDimension.id) {
    yield* streamContractSelfCheck(params.fullText, signal, params.source);
    return;
  }
  const result = yield* reviewDimension(params, true, signal);
  if (result.completed) yield { type: 'reviewed', checkedKeywords: result.checkedKeywords };
  if (result.failure) throw result.failure.cause;
}

function mergeDiscoveredFindings(groups: readonly DiscoveredFinding[][]) {
  const unique: (DiscoveredFinding & { id: string })[] = [];
  const seen = new Set<string>();
  for (const finding of groups.flat()) {
    const quote = finding.quote.normalize('NFKC').replace(/\s+/gu, '');
    const issue = finding.issue.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
    const key = JSON.stringify([quote, issue]);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ ...finding, id: `f${unique.length + 1}` });
  }
  return unique;
}

type ContractReviewInput = {
  fullText: string;
  source?: 'pdf' | 'image';
  contractType: ContractType;
  dimensions: Pick<Dimension, 'id' | 'name' | 'reason'>[];
  pageStarts?: number[];
};

// A shared long quote alone does not show that the model covered the same burden.
const supplementTopics: Record<string, RegExp> = {
  '试用期起薪低于转正工资 80%': /(?:试用|起薪).*(?:80%|偏低|低于转正|不足八成)/u,
  '实习报酬明显偏低': /(?:报酬|工资).*(?:偏低|过低|低于|最低工资)/u,
  '维修费用全部由乙方承担': /(?:全部|一切|所有).*维修|维修.*(?:均由乙方|全部|全由|一切|主体结构|管线)/u,
  '租金递增或甲方可单方调租': /租金.*(?:递增|上涨|调价|单方调整)|调租|涨租|调整租金/u,
  '水电燃气加价计收': /(?:水费|电费|水电|燃气).*(?:单价|加价|计收|账单)/u,
  '不得查看原始账单': /(?:不得|拒绝|限制|不能|无法).*账单/u,
  '禁止做饭/养宠并扣押金': /(?:做饭|养宠|饲养|宠物).*(?:扣|罚款)/u,
  '一次性支付全年租金': /(?:一次性|预付|年付).*租金|全年租金/u,
};

function supplementReview(fullText: string, contractType: ContractType, risks: readonly (RiskDraft & Pick<RiskItem, 'quoteRange'>)[],
  onProgress?: (event: ReviewProgressEvent) => void) {
  const matches = findSupplementRisks(fullText, contractType);
  const labels = matches.map(({ title }) => title).join('、');
  onProgress?.({ type: 'review-audit', message: `补充条款检查：命中 ${matches.length} 项（${labels || '无'}）` });
  return matches.filter((match) => !risks.some((risk) => {
    if (!risk.quoteRange) return false;
    const { start, end } = match.quoteRange;
    const overlap = Math.min(end, risk.quoteRange.end) - Math.max(start, risk.quoteRange.start);
    if (overlap <= 0.6 * Math.min(end - start, risk.quoteRange.end - risk.quoteRange.start)) return false;
    const topic = (risk.title + risk.issue).normalize('NFKC').replace(/\s+/gu, '');
    if (match.title === '水电燃气加价计收' && match.issue.includes('不得查看') && !topic.includes('账单')) return false;
    return risk.title === match.title || supplementTopics[match.title]?.test(topic);
  }));
}

export async function reviewContractByDimension(
  { fullText, contractType, dimensions, source }: ContractReviewInput,
  onProgress?: (event: ReviewProgressEvent) => void,
  signal?: AbortSignal,
) {
  const queue = dimensions.values();
  const risks: (ReviewedFinding & { dimensionId: string })[] = [];
  const outcomes = new Map<string, Pick<ReviewedEvent, 'checkedKeywords' | 'error'>>();

  async function reviewPendingDimensions() {
    for (const dimension of queue) {
      signal?.throwIfAborted();
      const review = reviewDimension({ fullText, contractType, dimension }, false, signal);
      let step = await review.next();
      while (!step.done) {
        if (step.value.type !== 'risk') onProgress?.(step.value);
        step = await review.next();
      }
      const { findings, checkedKeywords, failure } = step.value;
      const error = failure && (failure.cause instanceof LLMError ? failure.cause.message : '审查此维度失败，请重试。');
      outcomes.set(dimension.id, { checkedKeywords, error });
      for (const finding of findings) risks.push({ ...finding, dimensionId: dimension.id });
    }
  }

  await Promise.all([reviewPendingDimensions(), reviewPendingDimensions()]);
  signal?.throwIfAborted();
  const supplements = supplementReview(fullText, contractType, risks, onProgress);
  return {
    risks: summarizeRisks([...risks, ...reviewLocalConsistency(fullText, undefined, source), ...supplements].sort(compareRiskOrder)),
    checkedDimensions: [...dimensions, otherReviewDimension, selfCheckDimension]
      .map(({ id }) => ({ dimensionId: id, ...(outcomes.get(id) ?? { checkedKeywords: [] }) })),
  };
}

export async function reviewContract(params: ContractReviewInput, onProgress?: (event: ReviewProgressEvent) => void, signal?: AbortSignal) {
  const { fullText, contractType, dimensions, pageStarts, source } = params;
  signal?.throwIfAborted();
  const batches = splitReviewBatches(fullText, pageStarts);
  const quoteSource = buildDiscoveryQuoteSource(fullText);
  onProgress?.({ type: 'review-audit', message: `开始自由发现，分 ${batches.length} 批查找有原文依据的问题` });
  let incomplete = false;
  function warn(message: string) {
    incomplete = true;
    onProgress?.({ type: 'review-audit', message, warning: true });
  }
  let failedBatches = 0;
  let firstError: unknown;
  const groups = await mapLimit(batches, 3, async ({ text, offset }, index) => {
    try {
      return await discoverReviewFindings(text, contractType, quoteSource, { start: offset, end: offset + text.length }, signal);
    } catch (error) {
      signal?.throwIfAborted();
      if (failedBatches === 0) firstError = error;
      failedBatches += 1;
      warn(`第 ${index + 1} 批自由发现未完成，已跳过；结论可能不完整。`);
      return [];
    }
  }, signal);
  if (failedBatches > 0 && failedBatches === batches.length) throw firstError;
  const findings = mergeDiscoveredFindings(groups);
  onProgress?.({ type: 'review-audit', message: `发现 ${findings.length} 条有原文依据的问题，开始归类与展开` });
  const risks = await expandReviewFindings({
    fullText, contractType, dimensions, findings, signal,
    onSearch: (trace) => onProgress?.({ type: 'statute-search', ...trace }),
    onWarning: warn,
    onTool: (trace) => onProgress?.({ type: 'review-audit', message: `调用工具 ${trace.name}：${trace.summary}` }),
  });
  onProgress?.({ type: 'review-audit', message: '归类与试改完成，开始条款自检' });
  const selfCheckRisks = [];
  for await (const event of streamContractSelfCheck(fullText, signal, source)) {
    if (event.type === 'risk') selfCheckRisks.push(event.data);
    if (event.type === 'review-audit') onProgress?.(event);
  }
  signal?.throwIfAborted();
  const supplements = supplementReview(fullText, contractType, risks, onProgress);
  // 待核对项仍按完整问题去重，避免展示标题截短或共同核验说明导致误合并。
  const allRisks = summarizeRisks([...risks, ...selfCheckRisks, ...supplements].sort(compareRiskOrder),
    (risk) => {
      const status = 'verification' in risk && risk.verification?.status;
      const pendingTitle = (status === 'pending' || status === 'unsupported') && !isProbationFinding(contractType, risk.quote, risk.issue);
      return risk.title === '合同约定待核对' || pendingTitle ? risk.issue : risk.title;
    });
  onProgress?.({ type: 'review-audit', message: `审查完成，共 ${allRisks.length} 条结论（已合并重复）` });
  return {
    risks: allRisks,
    checkedDimensions: [...dimensions, otherReviewDimension, selfCheckDimension]
      .map(({ id }) => ({
        dimensionId: id, checkedKeywords: [],
        ...(incomplete && id === otherReviewDimension.id ? { error: '部分批次未完成，结论可能不完整。' } : {}),
      })),
  };
}
