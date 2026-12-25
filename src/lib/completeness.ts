import type { OcrPageMeta } from './ocr/blocks';
import type { ContractType, TextBlock } from '@/lib/types';

export function groupOcrPages(blocks: readonly TextBlock[]) {
  const pages = new Map<number, TextBlock[]>();
  for (const block of blocks) {
    const page = pages.get(block.page);
    if (page) page.push(block);
    else pages.set(block.page, [block]);
  }
  for (const page of pages.values()) page.sort((a, b) => a.charStart - b.charStart);
  return [...pages].sort(([a], [b]) => a - b);
}

function compact(text: string) {
  return text.replace(/\s+/g, '');
}

function issueName(title: string) {
  if (/签字盖章页|签章页|签署页/.test(title)) return '签字盖章页';
  const party = title.match(/([甲乙丙]方).*权利.*义务/);
  if (party) return party[1] + '权利与义务';
  if (/解除|终止/.test(title)) return '协议解除条款';
  for (const name of ['基本信息', '附则', '知情同意书', '签约委托书']) {
    if (title.includes(name)) return name;
  }
  return title.length > 20 ? title.slice(0, 20) + '…' : title;
}

const partyToken = /(?:[甲乙丙]方|出租人|承租人|用人单位|劳动者|实习单位|实习生|毕业生|学校|单位|公司|学院|法定代表人|授权代表|本人|学生)/;
const signToken = /(?:签字|盖章|签名|签章|公章|专用章)/g;
const shortSign = new RegExp('^[（()）：:]*(?:' + signToken.source + '[（()）：:]*)+$');
const nameField = /^(?:[^：:]{0,10})?(?:签字|签名|签章)(?:人)?(?:[（(][^）)]{0,8}[）)])?[：:]\s*(?!(?:本合同|本协议|合同|协议|生效|为准|日期|时间|本人|甲方|乙方|丙方|单位|公司))([\u4e00-\u9fa5·]{2,4}|[A-Za-z][A-Za-z .-]{0,29})(?:\s*(?:日期|时间)[：:].*)?$/;

function isShortSign(line: string) {
  return line.length <= 10 && shortSign.test(line);
}

function countSignatureRecords(lines: string[]) {
  let records = 0;
  for (const line of lines) {
    if (line.length > 40 || /[。；;，,、！？!?]/.test(line)) continue;
    if (/本合同|本协议|生效|为准|之日起|双方|各方|当事人|阅读|说明|请/.test(line)) continue;
    const signCount = line.match(signToken)?.length ?? 0;
    const party = partyToken.test(line);
    // 单独的主体行不计数，下一行的短签章只在该行计算。
    if ((party && signCount > 0) || isShortSign(line)) {
      records += signCount;
    } else if (nameField.test(line.replace(/[（(]盖章[）)]$/, ''))) {
      // 姓名后附的盖章栏已计入整行的 signCount。
      records += Math.max(1, signCount);
    }
  }
  return records;
}

// 三种合同共用同一套材料检查，只提示识别文字中未看到的内容。
export function checkContractCompleteness(
  fullText: string, blocks: readonly TextBlock[], _contractType: ContractType,
  options?: { pageMetas?: readonly (OcrPageMeta | null | undefined)[] },
) {
  const entries = new Set<string>();
  const bodyPages: string[] = [];
  let hasContents = false;
  for (const [, page] of groupOcrPages(blocks)) {
    const text = page.map(block => block.str).join('\n');
    const lines = text.split(/[\r\n]+/).map(compact);
    const items = lines.flatMap(line => line.match(/^[一二三四五六七八九十]+、(.+)$/)?.[1] ?? []);
    if (!lines.join('').includes('目录') || items.length < 2) {
      bodyPages.push(text);
      continue;
    }
    hasContents = true;
    for (const item of items) {
      const title = item.replace(/[.．·…。0-9０-９]+$/, '');
      if (title && !title.includes('如有')) entries.add(title);
    }
  }

  const bodyText = hasContents ? bodyPages.join('\n') : fullText;
  const body = compact(bodyText);
  const missing = new Set<string>();
  if (hasContents) {
    for (const title of entries) {
      const name = issueName(title);
      if (name !== '签字盖章页' && !body.includes(title)) missing.add(name);
      if (missing.size === 6) break;
    }
  } else {
    if (!/解除|终止/.test(body)) missing.add('协议解除条款');
    if (!/附则|其他约定|未尽事宜/.test(body)) missing.add('附则');
  }
  const lines = bodyText.split(/[\r\n]+/).map(compact);
  const hasPage = options?.pageMetas?.some(meta => meta?.kind === 'signature')
    || lines.some(line => /^(?:[一二三四五六七八九十]+、)?(?:签字盖章页|签章页|签署页)[：:]?$/.test(line));
  const signatureRecords = countSignatureRecords(lines);
  const issues = [...missing].slice(0, signatureRecords < 2 ? 5 : 6);
  if (signatureRecords < 2) issues.push(signatureRecords === 1 || hasPage ? '签章信息不完整' : '签字盖章页');
  return { issues };
}
