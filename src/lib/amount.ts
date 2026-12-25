export type AmountToken = { token: string; value: number };

const isolated = /^[（(【\[]*\s*(?:人民币)?\s*([¥￥])?\s*(\d[\d,]*(?:\.\d+)?)\s*(万元|万|元)?\s*[）)】\]]*\s*[。．.；;，,]?$/u;

function toValue(digits: string, unit?: string) {
  const base = Number(digits.replace(/,/g, ''));
  if (!Number.isFinite(base)) return null;
  return unit === '万' || unit === '万元' ? base * 10000 : base;
}

/** 整行只有一个金额（可带括号、¥/￥、元/万元、句末标点）时返回展示文本与数值，否则 null。 */
export function isolatedAmount(text: string): AmountToken | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 24) return null;
  const match = trimmed.match(isolated);
  if (!match) return null;
  const [, symbol, digits, unit] = match;
  const hasComma = digits!.includes(',');
  // 没有货币符号和单位时，只有带千分位且 ≥1000 的数字才算金额，排除日期、编号、纯小数。
  if (!symbol && !unit && !(hasComma && Number(digits!.replace(/,/g, '')) >= 1000)) return null;
  const value = toValue(digits!, unit);
  if (value === null) return null;
  const token = trimmed.replace(/^[（(【\[]+/, '').replace(/[）)】\]]+/g, '').replace(/[。．.；;，,]+$/u, '').trim();
  return { token, value };
}

const moneyPattern = /[¥￥]\s*\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s*(?:万元|万|元)|\d{1,3}(?:,\d{3})+(?:\.\d+)?/g;

/** 文本中出现的金额（含 ¥/元/万 或千分位数字），按出现顺序返回。 */
export function moneyTokens(text: string): AmountToken[] {
  const tokens: AmountToken[] = [];
  for (const match of text.matchAll(moneyPattern)) {
    const raw = match[0];
    const digits = raw.match(/\d[\d,]*(?:\.\d+)?/)![0];
    const unit = /万元/.test(raw) ? '万元' : /万/.test(raw) ? '万' : /元/.test(raw) ? '元' : undefined;
    const value = toValue(digits, unit);
    if (value !== null) tokens.push({ token: raw.trim(), value });
  }
  return tokens;
}

/** 页首孤立金额与上一页所有金额都不同时，跳过可能被遮挡的金额行。 */
export function conflictingOrphanAmount(text: string, previousText: string) {
  const head = isolatedAmount(text.split(/[\r\n]/, 1)[0] ?? '');
  if (!head) return false;
  const tokens = moneyTokens(previousText);
  return tokens.length > 0 && tokens.every(token => token.value !== head.value);
}
