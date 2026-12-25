import type { ContractType } from '@/lib/types';

export type SafetyCategory =
  | 'fee' | 'deposit' | 'id_document' | 'loan' | 'overseas' | 'pyramid'
  | 'fake_contract' | 'social_insurance' | 'rent_loan' | 'rent_fee' | 'rent_deposit';

export type SafetyAlert = {
  id: string;
  category: SafetyCategory;
  severity: 'high' | 'medium';
  title: string;
  reason: string;
  suggestion: string;
  quote: string;
  quoteRange: { start: number; end: number } | null;
};

export type SafetyReport = {
  alerts: SafetyAlert[];
  high: number;
  medium: number;
  checked: string[];
};

type Rule = Pick<SafetyAlert, 'category' | 'severity' | 'reason' | 'suggestion'> & {
  name: string;
  title: string | ((keyword: string) => string);
  match: (sentence: string) => RegExpExecArray | null;
};

const free = /不收取|不得收取|不要求|无需|无须|免收|免费提供|甲方承担|由乙方免费|不用缴|不必支付|禁止收取|不得要求|不缴纳|不支付/;
const employerPays = /(?:甲方|单位|公司)(?:为|替|代|向)(?:乙方|学生|实习生|丙方)(?:缴纳|交纳|支付|预交|报销)/;
const noLoan = /不要求|不得要求|不得诱导|(?:无需|无须|不得|不|禁止)(?:办理|申请|使用|承担)/;
const feeContext = /(?:乙方|学生|实习生|丙方|本人|入职前|报到前|上岗前|实习前).{0,24}?(?:缴纳|交纳|支付|预交|预缴|交(?!存|付证件|接))|(?:甲方|单位|公司).{0,20}?收取/;

// 关键词和上下文只在同一句内配对，顺序不限。以关键词为长句截取的中心。
function paired(sentence: string, keyword: RegExp, context: RegExp) {
  return context.test(sentence) ? keyword.exec(sentence) : null;
}

const feeAdvice = {
  category: 'fee',
  name: '入职收费与押金',
  title: (keyword: string) => '要求缴纳' + keyword + '（疑似收费陷阱）',
  reason: '正规招聘或实习通常不向学生收取押金、培训费。请核实先交钱再入职的要求。',
  suggestion: '建议先向学校就业部门核实收费依据和退还条件，保留收据和聊天记录，不要向个人账户转账。',
} as const;

const fake = /另签(?:劳动)?合同|另行签订(?:劳动)?合同|不写入本?合同|不体现在本?合同|口头约定|口头承诺|两份合同|阴阳合同/;
const benefits = /工资|薪资|月薪|报酬|底薪|待遇|社保|津贴|奖金|福利/;

const recruitmentRules: Rule[] = [
  {
    ...feeAdvice, severity: 'high',
    match: (s) => free.test(s) || employerPays.test(s) ? null : paired(s, /押金|保证金|培训费|设备费|入职费|报名费|介绍费/, feeContext),
  },
  {
    ...feeAdvice, severity: 'medium',
    match: (s) => {
      if (free.test(s) || employerPays.test(s) || !feeContext.test(s)) return null;
      return /服装费|体检费|资料费/.exec(s) ?? (/入职前|报到前|上岗前|实习前/.test(s) ? /费用/.exec(s) : null);
    },
  },
  {
    category: 'id_document', name: '扣押证件', severity: 'high',
    title: '要求交存/扣押身份证等证件原件',
    reason: '交出证件原件可能影响出行、离职和办理个人事务。',
    suggestion: '建议证件原件由本人保管，可提供复印件并注明用途。',
    match: (s) => {
      if (/(?:不得|禁止|无需|不要求|不)(?:要求乙方|乙方)?(?:扣押|扣留|抵押|代为保管|上交|交存)/.test(s)) return null;
      if (!/原件/.test(s) && /复印件|扫描件|电子版/.test(s)) return null;
      return paired(s, /身份证|毕业证|学生证|学位证|护照|证件原件|证书原件/, /扣押|扣留|抵押|代为保管|上交|交存|交(?:给|由)?甲方保管/);
    },
  },
  {
    category: 'loan', name: '培训贷与分期', severity: 'high',
    title: '要求或诱导办理培训贷/分期',
    reason: '即使未能入职或中途离职，个人仍可能需要继续还款。',
    suggestion: '建议先核实机构资质，不要以个人名义贷款或分期支付入职、培训费用。',
    match: (s) => {
      if (noLoan.test(s)) return null;
      if (/(?:乙方|学生|本人).{0,16}(?:申请|办理|承担).{0,12}(?:贷款|分期|借款)/.test(s)) return /培训贷|贷款|分期|借款/.exec(s);
      return paired(s, /培训贷|教育分期|学费分期|贷款|网贷|分期付款|金融产品|借款/, /入职|培训|实习|押金|费用|还款|支付/);
    },
  },
  {
    category: 'overseas', name: '境外与高薪招聘', severity: 'high',
    title: '境外/高薪低门槛招聘，请高度警惕',
    reason: '境外岗位或低门槛高薪承诺可能掩盖实际工作内容和出行限制。',
    suggestion: '请核实企业资质、工作地点和签证类型，警惕高薪诱骗和限制人身自由。',
    match: (s) => paired(s, /境外|海外|出国|东南亚|缅甸|柬埔寨|老挝|迪拜|阿联酋/, /就业|务工|工作|招聘|派遣|高薪/)
      ?? paired(s, /月入过万|包吃包住|无需经验|不限学历|高薪/, /招聘|录用|入职|境外|海外/),
  },
  {
    category: 'pyramid', name: '传销与拉人头', severity: 'high',
    title: '疑似传销/拉人头模式',
    reason: '把入职或收入与发展人员、购买产品挂钩，可能导致个人垫款和损失。',
    suggestion: '建议不要缴纳入门费或购买产品冲业绩，及时向学校、家人或警方核实。',
    match: (s) => paired(s, /发展下线|拉人头|层级|入门费|团队计酬|购买产品|推荐费/, /入职|工作|报酬|提成|考核|收益|返利/),
  },
  {
    category: 'fake_contract', name: '口头承诺与阴阳合同', severity: 'medium',
    title: '口头承诺或另签合同，建议全部写入书面合同',
    reason: '口头承诺或多份合同中的待遇可能不一致，发生争议时难以核对。',
    suggestion: '建议把口头承诺、实际薪资和待遇写进同一份合同，由双方签字确认。',
    match: (s) => paired(s, fake, benefits),
  },
  {
    category: 'social_insurance', name: '社保与保险缺失', severity: 'medium',
    title: '未缴社保或未购买保险，建议核实',
    reason: '放弃社保或缺少保险可能影响生病、受伤时的保障。',
    suggestion: '请核实是否依法缴纳社保、是否为实习购买意外保险，并要求书面说明。',
    match: (s) => paired(s, /自愿放弃|不缴纳|不缴|无需缴纳|不购买|不负责购买|不承担/, /社会保险|社保|五险|公积金|保险/),
  },
];

const leaseRules: Rule[] = [
  {
    category: 'rent_loan', name: '租金贷与分期', severity: 'high',
    title: '租金贷/租金分期，警惕金融风险',
    reason: '租房分期可能涉及个人借款，提前退租后仍可能需要还款。',
    suggestion: '建议按月或按季直接向房东或正规住房租赁企业支付租金，不办理租金贷，不签空白授权。',
    match: (s) => {
      if (noLoan.test(s)) return null;
      if (/承租人.{0,16}(?:办理|申请|使用).{0,12}(?:租金贷|分期|贷款)/.test(s)) return /租金贷|分期|贷款/.exec(s);
      return paired(s, /租金贷|租金分期|租房分期|金融产品|贷款|分期付款|网贷|借款/, /租金|押金|支付|还款|房租/);
    },
  },
  {
    category: 'rent_fee', name: '大额预付与定金', severity: 'medium',
    title: '大额预付或定金不退，请核实',
    reason: '看房或签约前付款、一次预付多期租金，可能增加退款难度。',
    suggestion: '请核实收费主体和退还条件，大额预付前先看合同与房源权属，保留转账凭证。',
    match: (s) => {
      if (free.test(s)) return null;
      return paired(s, /看房费|诚意金|定金|中介费|服务费|信息费|会员费/, /不退|不予退还|概不退还|支付|收取|缴纳/)
        ?? paired(s, /半年付|年付|押一付十二|押二付六|一次性支付/, /优惠|折扣|减免|租金/);
    },
  },
  {
    category: 'rent_deposit', name: '押金超过两个月租金', severity: 'medium',
    title: '押金超过 2 个月租金，请核实',
    reason: '押金占用资金较多，退租时的扣款争议可能带来较大损失。',
    suggestion: '请核实当地租赁规定与押金退还条件，写清可扣项目和退还期限。',
    match: (s) => {
      if (free.test(s) || !/押金|保证金/.test(s) || /不超过|不得超过|至多|上限为/.test(s)) return null;
      // 同句中的租期、退款期限不能当成押金金额。
      for (const months of s.matchAll(/(?:[3-9]|[1-9]\d{1,2}|[三四五六七八九]|[二三四五六七八九]?十[一二三四五六七八九]?)个月/g)) {
        if (/(?:租期|租赁期限|期满|到期|退租|退还|退回)(?:为|共|后|满|合计)?$/.test(s.slice(0, months.index))) continue;
        if (/^(?:内|后)(?:予以)?(?:退还|退回|返还)/.test(s.slice(months.index + months[0].length))) continue;
        return months;
      }
      return null;
    },
  },
];

function excerpt(sentence: string, index: number) {
  if (sentence.length <= 120) return sentence;
  // 规则忽略文字层的空白，截取时将命中位置映射回原句。
  let offset = 0;
  for (let i = 0; i < sentence.length; i++) {
    if (/\s/.test(sentence[i]!)) continue;
    if (offset++ === index) {
      const start = Math.max(0, Math.min(i - 50, sentence.length - 120));
      return sentence.slice(start, start + 120);
    }
  }
  return sentence.slice(0, 120);
}

export function checkContractSafety(fullText: string, contractType: ContractType): SafetyReport {
  const rules = contractType === 'lease' ? leaseRules : recruitmentRules;
  const checked = [...new Set(rules.map((rule) => rule.name))];
  const matches = new Map<SafetyCategory, SafetyAlert>();
  for (const [raw] of fullText.matchAll(/[^。；;！？\n]+[。；;！？]?/g)) {
    const sentence = raw.trim();
    const compact = sentence.replace(/\s/g, '');
    for (const { category, severity, title, reason, suggestion, match } of rules) {
      const previous = matches.get(category);
      if (previous && (previous.severity === 'high' || severity === 'medium')) continue;
      const hit = match(compact);
      if (!hit) continue;
      const quote = excerpt(sentence, hit.index);
      const start = fullText.indexOf(quote);
      matches.set(category, {
        id: 'safety-' + category, category, severity,
        title: typeof title === 'string' ? title : title(hit[0]), reason, suggestion, quote,
        quoteRange: start < 0 ? null : { start, end: start + quote.length },
      });
    }
  }
  const alerts = [...matches.values()].sort((a, b) =>
    Number(b.severity === 'high') - Number(a.severity === 'high')
    || (a.quoteRange?.start ?? Infinity) - (b.quoteRange?.start ?? Infinity)
  ).slice(0, 8);
  const high = alerts.filter((alert) => alert.severity === 'high').length;
  return { alerts, checked, high, medium: alerts.length - high };
}
