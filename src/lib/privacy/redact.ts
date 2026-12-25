export const piiLabels = {
  name: '姓名', idcard: '身份证', phone: '手机', bankcard: '银行卡',
  email: '邮箱', studentid: '学号', address: '住址',
} as const;
export type PiiType = keyof typeof piiLabels;
export type RedactionMapping = { placeholder: string; type: PiiType; original: string }[];
export type RedactionResult = { masked: string; mapping: RedactionMapping; stats: Record<PiiType, number> };

const priority: PiiType[] = ['address', 'idcard', 'bankcard', 'phone', 'email', 'studentid', 'name'];
type Span = { start: number; end: number; type: PiiType };
const surnames = '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元顾孟黄穆萧尹姚邵汪祁毛禹狄米贝戴宋茅庞熊纪舒屈项祝董梁杜阮蓝闵季贾路江童颜郭梅盛林钟徐邱骆高夏蔡田樊胡霍虞万支柯管卢莫房裘解应宗丁邓单洪包左石崔吉龚程邢裴陆荣翁荀羊甄曲封储靳段巫焦侯全班秋仲宫宁甘厉武刘景詹龙叶白廖黎谭肖邝文向欧赖付曾贾邵温乔贲岳阎严秦尉司上诸成庹闫覃申易聂饶庾邰孟裴尧代游辛蒲';
const excludedName = /甲方|乙方|丙方|单位|学校|公司|本人|签字|签名|日期|电话|地址|性别|民族|学历|专业|备注|合同|协议|学生|教师|导师|学院|大学|职业|技术|有限|责任|中心|银行|账户|身份|证件|号码|同意|已阅|姓名|代表人|联系人|(?:医院|委员会|事务所|厂|店|局|院)$/u;

function isName(value: string) {
  return /^[\p{Script=Han}]{2,4}$/u.test(value) && surnames.includes(value[0]!) && !excludedName.test(value);
}

function validId(value: string) {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const sum = weights.reduce((total, weight, i) => total + weight * Number(value[i]), 0);
  return '10X98765432'[sum % 11] === value[17]?.toUpperCase();
}

function validBankCard(value: string) {
  let sum = 0;
  for (let i = 0; i < value.length; i++) {
    let digit = Number(value[value.length - i - 1]);
    if (i % 2) digit *= 2;
    sum += digit > 9 ? digit - 9 : digit;
  }
  return sum % 10 === 0;
}

function findSpans(text: string) {
  const spans: Span[] = [];
  function add(type: PiiType, start: number, value: string) {
    if (value && (type !== 'name' || isName(value))) spans.push({ type, start, end: start + value.length });
  }
  function scan(type: PiiType, pattern: RegExp) {
    for (const match of text.matchAll(pattern)) {
      const value = match[1]!;
      add(type, match.index + match[0].length - value.length, value);
    }
  }

  scan('name', /(?:姓名|联系人|法定代表人|委托代理人|经办人|签字|签名)[:：\s]+(\p{Script=Han}{2,4}?)(?=身份证|联系电话|电话|手机|性别|学号|住址|邮箱|[^\p{Script=Han}]|$)/gu);
  scan('name', /[甲乙丙]方[（(](?:实习学生|毕业生|学生|承租人|出租人)[）)][:：\s]*([\p{Script=Han}]{2,4})(?!\p{Script=Han})/gu);
  scan('studentid', /(?:学号|考生号|准考证号)[:：\s]*([A-Za-z0-9]{4,20})(?![A-Za-z0-9年月日元])/gu);
  scan('idcard', /身份证(?:号码?)?[:：\s]*(\d{14,17}[\dXx])(?![\dXx])/gu);
  scan('bankcard', /(?:银行卡号|账号|卡号)[:：\s]*(\d{16,19})(?!\d)/gu);
  for (const match of text.matchAll(/\d{14,18}[\dXx]/gu)) {
    if (/\d/u.test(text[match.index - 1] ?? '') || /[\dXx]/u.test(text[match.index + match[0].length] ?? '')) continue;
    const value = match[0];
    if (/(?:合同编号|协议编号|订单号|金额|人民币|[￥¥])[:：\s]*$/u.test(text.slice(Math.max(0, match.index - 20), match.index))) continue;
    if (/^\d{15}$/u.test(value) || (value.length === 18 && validId(value))) add('idcard', match.index, value);
    else if (/^\d{16,19}$/u.test(value) && validBankCard(value)) add('bankcard', match.index, value);
  }
  for (const match of text.matchAll(/(1[3-9]\d{9})/gu)) {
    if (/\d/u.test(text[match.index - 1] ?? '') || /\d/u.test(text[match.index + match[0].length] ?? '')) continue;
    add('phone', match.index, match[1]!);
  }
  scan('phone', /(0[1-9]\d{1,2}-\d{7,8})(?=\D|$|\d{6}(?:\D|$))/gu);
  // PDF cells may join a phone number directly to the local part of an email.
  for (const match of text.matchAll(/[a-zA-Z0-9._%+-]{1,80}@(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}/gu)) {
    const value = match[0].replace(/^(?:1[3-9]\d{9}|0\d{2,3}-\d{7,8})(?=[a-zA-Z])/u, '');
    add('email', match.index + match[0].length - value.length, value);
  }

  // Some forms emit labels first, then the filled cells in a second text layer.
  if (/学生姓名[:：]\s*学号[:：]/u.test(text)) {
    const row = /^(\p{Script=Han}{2,4})\r?\n([A-Za-z0-9]{4,20})\r?$/mu.exec(text);
    if (row && isName(row[1]!)) {
      add('name', row.index, row[1]!);
      add('studentid', row.index + row[0].lastIndexOf(row[2]!), row[2]!);
    }
  }
  if (/联系人\s*联系电话/u.test(text)) scan('name', /^(\p{Script=Han}{2,4})(?=0\d{2,3}-|1[3-9]\d{9})/gmu);
  if (/身份证号码?[:：]/u.test(text)) scan('idcard', /^(\d{14,17}[\dXx])(?=\r?$)/gmu);

  function address(start: number, raw: string, labelled: boolean) {
    const value = raw.split(/(?:联系电话|电话|手机|邮箱|邮编|邮政编码|身份证|联系人|姓名|签字|开户行|账号|租金|面积|建筑面积|用途|产权证|以下简称)/u)[0]!.trimEnd();
    const rawPrefix = value.match(/^(?:\p{Script=Han}{2,8}?(?:省|自治区))?(?:\p{Script=Han}{2,8}?(?:市|自治州))?(?:\p{Script=Han}{1,8}?(?:区|县|旗))?/u)![0];
    const prefix = /[小园][区县旗]$/u.test(rawPrefix)
      ? value.match(/^(?:\p{Script=Han}{2,8}?(?:省|自治区))?(?:\p{Script=Han}{2,8}?(?:市|自治州))?/u)![0]
      : rawPrefix;
    const detail = value.slice(prefix.length);
    const end = detail.match(/^.*(?:路|街道?|巷|弄|大道|村|镇|乡|号|小区|花园|大厦|园区|公寓|栋|幢|座|单元|楼|层|室)(?:[A-Za-z0-9-]{1,5}(?=\s*$))?/u);
    if (!end || (!labelled && !/[省市]/u.test(prefix))) return;
    add('address', start + prefix.length, end[0]);
  }
  for (const m of text.matchAll(/(?:通讯地址|联系地址|住址|户籍地址|户口迁移地址|单位地址|房屋坐落|房屋地址|送达地址)[:：\s]+([^\r\n，,。；;：:]{1,100})/gu)) {
    address(m.index + m[0].length - m[1]!.length, m[1]!, true);
  }
  for (const m of text.matchAll(/\p{Script=Han}{2,10}?[省市]\p{Script=Han}{1,12}?[区县][\p{Script=Han}\dA-Za-z \t-]{1,80}/gu)) {
    address(m.index, m[0], false);
  }
  return spans;
}

function literalPattern(values: string[]) {
  return new RegExp(values.sort((a, b) => b.length - a.length)
    .map((value) => value.replace(/[.*+?^$(){}|[\]\\]/gu, '\\$&')).join('|'), 'gu');
}

function emptyStats(): Record<PiiType, number> {
  return { name: 0, idcard: 0, phone: 0, bankcard: 0, email: 0, studentid: 0, address: 0 };
}

// A known value can also be a year, a price, or part of an organization name.
function unrelated(text: string, start: number, value: string, type: PiiType) {
  const end = start + value.length;
  if (type === 'name') {
    return /(?:单位|企业|学校|机构|公司)(?:名称)?[:：\s]+$/u.test(text.slice(Math.max(0, start - 12), start))
      && /^\p{Script=Han}{0,10}(?:公司|学校|学院|大学|医院|银行)/u.test(text.slice(end, end + 12));
  }
  if (type !== 'studentid') return false;
  return /[a-zA-Z0-9]/u.test((text[start - 1] ?? '') + (text[end] ?? ''))
    || /^[年月日元]/u.test(text.slice(end, end + 1))
    || /(?:合同编号|协议编号|金额|人民币|[￥¥])[:：\s]*$/u.test(text.slice(Math.max(0, start - 20), start));
}

export function maskText(text: string): RedactionResult {
  const spans = findSpans(text);
  // Reuse a detected value in unlabelled cells, body text and signatures.
  const values = new Map<string, PiiType>();
  for (const { type, start, end } of spans) values.set(text.slice(start, end), type);
  if (values.size) {
    for (const match of text.matchAll(literalPattern([...values.keys()]))) {
      const type = values.get(match[0])!;
      if (unrelated(text, match.index, match[0], type)) continue;
      spans.push({ type, start: match.index, end: match.index + match[0].length });
    }
  }

  const occupied = new Uint8Array(text.length);
  const selected: Span[] = [];
  spans.sort((a, b) => priority.indexOf(a.type) - priority.indexOf(b.type) || (b.end - b.start) - (a.end - a.start));
  for (const span of spans) {
    if (occupied.subarray(span.start, span.end).includes(1)) continue;
    occupied.fill(1, span.start, span.end);
    selected.push(span);
  }

  const stats = emptyStats();
  const serials = emptyStats();
  const mapping: RedactionMapping = [];
  const known = new Map<string, string>();
  let masked = '';
  let cursor = 0;
  for (const { start, end, type } of selected.sort((a, b) => a.start - b.start)) {
    const original = text.slice(start, end);
    let placeholder = known.get(original);
    if (!placeholder) {
      do { placeholder = '【' + piiLabels[type] + (++serials[type]) + '】'; } while (text.includes(placeholder));
      known.set(original, placeholder);
      mapping.push({ original, type, placeholder });
    }
    stats[type]++;
    masked += text.slice(cursor, start) + placeholder;
    cursor = end;
  }
  return { masked: masked + text.slice(cursor), stats, mapping };
}

function substitute(text: string, mapping: RedactionMapping, restore: boolean) {
  if (!text || !mapping.length) return text;
  const lookup = new Map(mapping.map((entry) => [restore ? entry.placeholder : entry.original, entry]));
  return text.replace(literalPattern([...lookup.keys()]), (key, start: number) => {
    const entry = lookup.get(key)!;
    if (restore) return entry.original;
    return unrelated(text, start, key, entry.type) ? key : entry.placeholder;
  });
}

export function restoreText(text: string, mapping: RedactionMapping) {
  return substitute(text, mapping, true);
}

export function applyMapping(text: string, mapping: RedactionMapping) {
  return substitute(text, mapping, false);
}

// Follow-up messages can introduce new values. Keep these local to the request
// so simultaneous objections never change the document mapping or its counts.
export function followUpMapping(base: RedactionMapping, fields: string[]): RedactionMapping {
  const extra = fields.join('\n');
  const mapping = [...base];
  for (const { type, original } of maskText(extra).mapping) {
    if (mapping.some((entry) => entry.original === original)) continue;
    let i = 0;
    let placeholder: string;
    do { placeholder = '【' + piiLabels[type] + (++i) + '】'; }
    while (mapping.some((entry) => entry.placeholder === placeholder) || extra.includes(placeholder));
    mapping.push({ original, type, placeholder });
  }
  return mapping;
}

function transformDeep<T>(value: T, transform: (text: string) => string): T {
  if (typeof value === 'string') return transform(value) as T;
  if (Array.isArray(value)) return value.map((item) => transformDeep(item, transform)) as T;
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, /^(?:statute|newStatute|id)$|Id$/u.test(key) ? item : transformDeep(item, transform)])) as T;
}

export function restoreDeep<T>(value: T, mapping: RedactionMapping): T {
  return mapping.length ? transformDeep(value, (text) => restoreText(text, mapping)) : value;
}

export function maskDeep<T>(value: T, mapping: RedactionMapping): T {
  return mapping.length ? transformDeep(value, (text) => applyMapping(text, mapping)) : value;
}

export function totalRedactions({ stats }: RedactionResult) {
  return Object.values(stats).reduce((sum, count) => sum + count, 0);
}

export function redactionCounts({ stats }: RedactionResult) {
  return (Object.keys(stats) as PiiType[]).filter((type) => stats[type]).map((type) => piiLabels[type] + ' ' + stats[type]);
}
