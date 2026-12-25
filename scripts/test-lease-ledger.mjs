import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { extractLeaseLedger, buildLeasePlan } = await import('../src/lib/ledger/lease-ledger.ts');
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
const { locateQuote } = await import('../src/lib/pdf/locate.ts');
const fileName = '深圳保障性租赁住房合同.pdf';
const bytes = Uint8Array.from(await readFile(new URL('../fixtures/eval/' + fileName, import.meta.url)));
const doc = await extractDocIndex(bytes.buffer, { scale: 1, maxPages: Infinity, fileName });
const blank = extractLeaseLedger(doc.fullText);
const inputs = { monthlyRent: 3000, deposit: 6000, startDate: '2027-01-01', termMonths: 12 };
const sample = '月租金为人民币 3000 元。租赁期限自2027年1月1日至2027年12月31日。押金6000元。'
  + '逾期每日万分之五。免租期10天。每年递增5%。提前30日书面通知。每月5日前支付。';
const filled = extractLeaseLedger(sample);
const node = (plan, kind) => plan.nodes.find(item => item.kind === kind);

test('深圳 19 页模板识别付款、保证金和退房规则，不把续租期、单价或其他通知当作租期和金额', () => {
  assert.equal(doc.pageCount, 19);
  for (const [key, value] of Object.entries({
    paymentCycle: 'month', firstPayment: 'signing', lateRatePerTenThousand: 3, depositMonthsCap: 2,
    depositReturnWorkdays: 10, checkoutDays: 30, monthlyRent: null, startDate: null, endDate: null,
    termMonths: null, depositAmount: null, noticeDays: null, paymentDay: null, increasePercent: null, freeRentDays: null,
  })) assert.equal(blank[key].value, value, key);
  for (const name of ['水电费', '燃气费', '物业管理费', '网络服务费']) {
    const fee = blank.fees.find(f => f.name === name);
    assert.equal(fee.bearer, 'tenant');
    assert.match(fee.ref.quote, /乙方负责支付/);
  }
  assert.match(blank.repairRef.quote, /维修责任划分表/);
});

test('每条规则、费用、维修及节点引用保留 PDF 原文，均可精确定位', () => {
  const refs = [...Object.values(blank).map(item => item.ref), ...blank.fees.map(f => f.ref), blank.repairRef];
  assert.match(blank.firstPayment.ref.quote, /\n/);
  for (const { quote } of [...refs, ...buildLeasePlan(blank, inputs).nodes].filter(Boolean)) {
    assert.ok(quote);
    assert.ok(doc.fullText.includes(quote));
    const range = locateQuote(doc, quote, { exactOnly: true });
    assert.equal(doc.fullText.slice(range.start, range.end), quote);
    assert.ok(doc.blocks.some(b => b.charStart < range.end && b.charEnd > range.start));
  }
});

test('模板只算年化，不默认金额、起止日和退押金日期', () => {
  const plan = buildLeasePlan(blank);
  for (const key of ['monthlyRent', 'deposit', 'upfront', 'totalRent', 'lateFee30', 'startDate', 'endDate']) {
    assert.equal(plan[key], null);
  }
  assert.equal(plan.annualizedRatePercent, 10.95);
  assert.ok(plan.warnings.some(w => w.includes('未填写月租金')));
  assert.equal(node(plan, 'depositReturn').date, undefined);
});

test('深圳样本手动试算首期、名义总租金、30 天违约金及到期日', () => {
  const plan = buildLeasePlan(blank, inputs);
  assert.equal(blank.lateRatePerTenThousand.value, 3);
  assert.equal(blank.lateRatePerTenThousand.note, undefined);
  assert.equal(plan.upfront, 9000);
  assert.equal(plan.lateFee30, 27);
  assert.equal(plan.annualizedRatePercent, 10.95);
  assert.equal(plan.totalRent, 36000);
  assert.equal(plan.endDate, '2027-12-31');
  assert.deepEqual(plan.nodes.map(n => n.kind), ['signing', 'start', 'payment', 'end', 'depositReturn']);
  assert.equal(node(plan, 'signing').amount, 9000);
  assert.ok(plan.warnings.every(w => !w.includes('未填写月租金')));
  assert.equal(blank.monthlyRent.value, null);
});

test('逾期支付或缴纳租金的日费率保留租金引文，按月租金试算', () => {
  for (const text of [
    '乙方逾期支付租金的，应当按日万分之五承担违约责任。',
    '乙方逾期缴纳租金的，按照日万分之五承担违约责任。',
    '乙方迟延缴纳租金的，\n应按日万分之五承担违约责任。',
  ]) {
    const ledger = extractLeaseLedger(text);
    const rate = ledger.lateRatePerTenThousand;
    assert.equal(rate.value, 5);
    assert.equal(rate.note, undefined);
    assert.ok(text.includes(rate.ref.quote));
    assert.match(rate.ref.quote, /租金/);
    assert.equal(buildLeasePlan(ledger, inputs).lateFee30, 45);
  }
});

test('按日计费与月租金基数分开识别，交房、退款和日租金不套用月租金', () => {
  for (const text of [
    '应当按照日万分之五的标准承担违约责任。',
    '逾期交房、返还押金或租金，应当按照日万分之五的标准承担违约责任。',
    '逾期支付租金、押金或费用按日万分之五。',
    '逾期支付租金的，按照日租金的万分之五承担违约责任。',
    '按照日租金的万分之五。',
    '逾期缴纳租金的，另行协商。返还押金逾期按照日万分之五。',
    '逾期按照日租金的万分之五承担违约责任。',
    '返还押金逾期按照日万分之五承担违约责任。',
    '按天万分之5。',
  ]) {
    const ledger = extractLeaseLedger(text);
    const rate = ledger.lateRatePerTenThousand;
    assert.equal(rate.value, 5);
    assert.equal(rate.note, '计费基数需确认');
    assert.ok(text.includes(rate.ref.quote));
    const plan = buildLeasePlan(ledger, inputs);
    assert.equal(plan.lateFee30, null);
    assert.equal(plan.annualizedRatePercent, 18.25);
    assert.ok(plan.warnings.some(w => w.includes('计费基数需确认')));
  }
  assert.equal(buildLeasePlan(extractLeaseLedger('逾期租金按日万分之三。'), inputs).lateFee30, 27);
});

test('按月、按年、无周期或未填的费率不作为日费率', () => {
  for (const text of ['按月万分之五', '按年万分之五', '违约金万分之五', '日费率另议', '按照日万分之。']) {
    const ledger = extractLeaseLedger(text);
    assert.equal(ledger.lateRatePerTenThousand.value, null);
    assert.equal(buildLeasePlan(ledger, inputs).lateFee30, null);
  }
});

test('按上限估算押金明确提示，零押金和超上限输入单独处理', () => {
  const estimated = buildLeasePlan(blank, { monthlyRent: 3000 });
  assert.equal(estimated.deposit, 6000);
  assert.ok(estimated.warnings.some(w => w.includes('上限')));
  assert.equal(buildLeasePlan(blank, { ...inputs, deposit: 0 }).upfront, 3000);
  assert.ok(buildLeasePlan(blank, { ...inputs, deposit: 8000 }).warnings.some(w => w.includes('超过')));
});

test('已填合同按起止日推导 12 个月，免租结束、提前通知及缴纳日明确', () => {
  for (const [k, v] of Object.entries({
    monthlyRent: 3000, termMonths: 12, startDate: '2027-01-01', endDate: '2027-12-31',
    depositAmount: 6000, lateRatePerTenThousand: 5, freeRentDays: 10, increasePercent: 5, noticeDays: 30, paymentDay: 5,
  })) {
    assert.equal(filled[k].value, v, k);
    assert.ok(sample.includes(filled[k].ref.quote));
  }
  const plan = buildLeasePlan(filled);
  assert.equal(plan.totalRent, 36000);
  assert.equal(plan.lateFee30, 45);
  assert.equal(node(plan, 'freeRentEnd').date, '2027-01-10');
  assert.equal(node(plan, 'notice').date, '2027-12-01');
  assert.match(node(plan, 'payment').detail, /每月 5 日前/);
  assert.ok(plan.warnings.some(w => w.includes('未扣减免租期')));
});

test('手动改期限重算到期日，按年递增，包含最后不足一年的月份', () => {
  const plan = buildLeasePlan(filled, { termMonths: 24 });
  assert.equal(plan.totalRent, 73800);
  assert.equal(plan.endDate, '2028-12-31');
  assert.equal(node(plan, 'increase').date, '2028-01-01');
  assert.equal(buildLeasePlan(filled, { termMonths: 25 }).totalRent, 73800 + 3307.5);
  assert.equal(filled.termMonths.value, 12);
});

test('金额、中文倍数、期限、签约前付款及不同周期', () => {
  for (const [text, cycle, months] of [
    ['月付', 'month', 1], ['按月', 'month', 1], ['季付', 'quarter', 3], ['按季', 'quarter', 3],
    ['半年付', 'halfYear', 6], ['年付', 'year', 12],
  ]) {
    const ledger = extractLeaseLedger('租金为每月 3,000 元。押金为两个月租金。租期一年。起租前支付首期租金。' + text);
    assert.equal(ledger.paymentCycle.value, cycle);
    assert.equal(ledger.firstPayment.value, 'beforeStart');
    assert.equal(ledger.termMonths.value, 12);
    assert.equal(ledger.depositAmount.value, 6000);
    assert.equal(buildLeasePlan(ledger).firstPeriodMonths, months);
    assert.equal(buildLeasePlan(ledger).upfront, 6000 + 3000 * months);
    assert.equal(buildLeasePlan(ledger, { monthlyRent: 4000 }).deposit, 8000);
  }
  const ledger = extractLeaseLedger('月租金三千元，租赁保证金人民币 6,000 元，租赁期限为 12 个月。');
  assert.equal(ledger.monthlyRent.value, 3000);
  assert.equal(ledger.depositAmount.value, 6000);
  assert.equal(ledger.termMonths.value, 12);
});

test('跨月按 UTC 截至月末再减一天，按自然月计算免租期', () => {
  const ledger = extractLeaseLedger('免租期一个月。租期一个月。');
  assert.equal(ledger.freeRentDays.value, null);
  for (const [year, expected] of [[2027, '2027-02-27'], [2028, '2028-02-28']]) {
    const plan = buildLeasePlan(ledger, { startDate: year + '-01-31' });
    assert.equal(plan.endDate, expected);
    assert.equal(node(plan, 'freeRentEnd').date, expected);
  }
  assert.equal(extractLeaseLedger('自2028年2月1日至2028年2月29日，免租期一个月').freeRentDays.value, 29);
});

test('无效试算输入均忽略并提示，不吞掉合同原值', () => {
  const plan = buildLeasePlan(filled, { monthlyRent: -1, deposit: NaN, startDate: '2027-02-29', termMonths: 1.2 });
  assert.equal(plan.upfront, 9000);
  assert.equal(plan.termMonths, 12);
  assert.equal(plan.startDate, '2027-01-01');
  assert.equal(plan.warnings.filter(w => w.includes('已忽略')).length, 4);
  assert.equal(buildLeasePlan(filled, { monthlyRent: null }).monthlyRent, 3000);
  assert.equal(buildLeasePlan(blank, { monthlyRent: 1000.567 }).monthlyRent, null);
});

test('月租为零时跳过押金上限，试算金额不足一分时不取整', () => {
  const free = buildLeasePlan(blank, { monthlyRent: 0, deposit: 100 });
  assert.equal(free.monthlyRent, 0);
  assert.ok(!free.warnings.some(w => w.includes('押金超过')));
  const invalid = buildLeasePlan(blank, { monthlyRent: 0.005, deposit: 0.005 });
  assert.equal(invalid.monthlyRent, null);
  assert.equal(invalid.deposit, null);
  assert.equal(invalid.warnings.filter(w => w.includes('输入无效')).length, 2);
  assert.equal(buildLeasePlan(blank, { monthlyRent: 1000.57 }).monthlyRent, 1000.57);
});

test('空白文本、未填单价及非整月区间均不补造数据', () => {
  for (const value of ['', undefined, '月租金为人民币 元/平方米·月，押金为 元。']) {
    const ledger = extractLeaseLedger(value);
    for (const [key, entry] of Object.entries(ledger)) if (key !== 'fees') assert.equal(entry.value, null);
    assert.deepEqual(ledger.fees, []);
    assert.equal(buildLeasePlan(ledger).annualizedRatePercent, null);
  }
  assert.equal(extractLeaseLedger('自2027年1月1日至2027年3月10日').termMonths.value, null);
  assert.equal(extractLeaseLedger('月租金为50元/平方米·月').monthlyRent.value, null);
});

test('费用分项识别甲乙双方及未指定承担方', () => {
  const ledger = extractLeaseLedger('物业费由甲方承担，乙方负责支付水电费。燃气费另计。');
  assert.deepEqual(ledger.fees.map(f => f.bearer), ['landlord', 'tenant', 'unknown']);
});

test('免租期、续租期及押金倍数不混入租期或缴租周期', () => {
  const ledger = extractLeaseLedger('月租金3000元。押金按月租金的两倍计算，免租期一个月，续租期一年。');
  assert.equal(ledger.paymentCycle.value, null);
  assert.equal(ledger.termMonths.value, null);
  assert.equal(ledger.depositAmount.value, 6000);
  assert.equal(extractLeaseLedger('免租期自2027年1月1日至2027年2月1日').startDate.value, null);
  assert.equal(extractLeaseLedger('租赁期限为2027年1月1日至2027年12月31日').termMonths.value, 12);
});

test('极端数值不会导致账本崩溃，超出精度的试算不显示金额', () => {
  const plan = buildLeasePlan(blank, { monthlyRent: 1e25 });
  assert.equal(plan.lateFee30, null);
  assert.ok(plan.warnings.some(w => w.includes('已忽略')));
  const high = buildLeasePlan(extractLeaseLedger('月租金10000000元。逾期每日万分之99999999999。'));
  assert.equal(high.lateFee30, null);
  assert.ok(high.warnings.some(w => w.includes('超出测算范围')));
});
