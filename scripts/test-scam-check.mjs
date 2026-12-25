import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
const { detectContractType } = await import('../src/lib/agent/plan-rules.ts');
const { checkContractSafety } = await import('../src/lib/safety/scam-check.ts');

async function extract(path) {
  const bytes = Uint8Array.from(await readFile(new URL('../' + path, import.meta.url)));
  return extractDocIndex(bytes.buffer, { fileName: path, scale: 1, maxPages: Infinity });
}

function check(text, type, categories) {
  const report = checkContractSafety(text, type);
  const { alerts, high, medium, checked } = report;
  assert.deepEqual(alerts.map((a) => a.category), categories);
  assert.equal(checked.length, type === 'lease' ? 3 : 7);
  assert.ok(alerts.length <= 8);
  assert.equal(high + medium, alerts.length);
  for (const [i, alert] of alerts.entries()) {
    assert.equal(alert.severity, i < high ? 'high' : 'medium');
    const { quote, quoteRange } = alert;
    assert.ok(quote.length > 0 && quote.length <= 120);
    assert.equal(quoteRange.start, text.indexOf(quote));
    assert.equal(text.slice(quoteRange.start, quoteRange.end), quote);
    assert.doesNotMatch(alert.title + alert.reason + alert.suggestion, /违法|诈骗|无效/);
  }
  return report;
}

for (const [type, file] of [
  ['tripartite', '三方协议_四川版_已填.pdf'],
  ['internship', '岗位实习协议_评测版.pdf'],
  ['lease', '深圳保障性租赁住房合同.pdf'],
]) {
  test('正常样本无提醒：' + file, async () => {
    const doc = await extract('fixtures/eval/' + file);
    assert.equal(doc.pageCount, doc.totalPages);
    assert.ok(doc.fullText.trim());
    check(doc.fullText, type, []);
  });
}

const allCategories = ['fee', 'id_document', 'loan', 'overseas', 'pyramid', 'fake_contract', 'social_insurance'];
test('首页招聘示例只有一页，现有计划能识别，文字层包含七类条款', async () => {
  const { fullText, pageCount } = await extract('public/samples/recruitment-trap-demo.pdf');
  assert.equal(pageCount, 1);
  assert.match(fullText, /示例·虚构数据/);
  const type = detectContractType(fullText);
  assert.equal(type, 'tripartite');
  const report = check(fullText, type, allCategories);
  assert.equal(report.alerts.length, 7);
  assert.equal(report.high, 5);
  assert.equal(report.medium, 2);
  check(fullText.split('\n').filter((line) => /口头承诺|放弃社会保险/.test(line)).join('\n'),
    type, ['fake_contract', 'social_insurance']);
});

test('三方和实习七类均可识别，合并时先按等级再按原文排序，保留七条', () => {
  const text = '入职前缴纳服装费 800 元、培训费 6000 元；乙方交存身份证原件；乙方办理培训分期贷款。'
    + '甲方口头承诺月薪 12000 元，不写入本合同。境外项目月入过万包吃包住！乙方自愿放弃社会保险。发展下线按业绩提成。';
  for (const type of ['tripartite', 'internship']) {
    const report = check(text, type, allCategories);
    assert.equal(report.high, 5);
    assert.match(report.alerts[0].title, /培训费/);
    assert.deepEqual(report, checkContractSafety(text, type));
    const mixed = check(text.slice(text.indexOf('甲方')), type, ['overseas', 'pyramid', 'fake_contract', 'social_insurance']);
    assert.equal(mixed.medium, 2);
  }
  check(text, 'lease', []);
});

test('补充协议附件、普通另签条款和跨句待遇不触发阴阳合同提醒', () => {
  for (const type of ['tripartite', 'internship']) {
    check('根据实际情况在协议最后的空白行中进行补充约定，也可另行签订补充协议作为附件。', type, []);
    check('双方另行签订劳动合同。工资按月结算。福利事项另行签订补充协议。', type, []);
  }
});

test('同句包含工资待遇和口头承诺或另签合同时仍提醒并定位原文', () => {
  for (const text of ['甲方口头承诺月薪12000元，不写入本合同', '另签合同，工资待遇另算', '奖金和津贴另行签订劳动合同']) {
    for (const type of ['tripartite', 'internship']) {
      assert.equal(check(text, type, ['fake_contract']).alerts[0].quote, text);
    }
  }
});

test('收费分级，同类优先高等级并保留首次命中', () => {
  for (const fee of ['服装费', '体检费', '资料费']) {
    assert.equal(check('学生须支付' + fee, 'internship', ['fee']).medium, 1);
  }
  for (const fee of ['押金', '保证金', '培训费', '入职费', '报名费', '介绍费', '设备费']) {
    const clause = '公司向学生收取' + fee + '；';
    const report = check('乙方交资料费。' + clause + '实习前预交押金。', 'tripartite', ['fee']);
    assert.equal(report.high, 1);
    assert.equal(report.alerts[0].quote, clause);
  }
  check('报到前需要缴纳相关费用。', 'tripartite', ['fee']);
});

test('同句匹配支持不同词序，跨句、跨行不串联', () => {
  check('乙方将毕业证原件交甲方保管；学生须承担借款；无需经验即可录用。', 'internship', ['id_document', 'loan', 'overseas']);
  check('工作地点。境外；分期付款;培训？发展下线\n工资。另签！', 'tripartite', []);
  check('看房费；支付。服务费\n收取。', 'lease', []);
});

test('租房检查独立，预付和看房费按同类去重', () => {
  const text = '看房费不退。承租人须申请租金贷支付房租；押一付十二享优惠；押金四个月。';
  const report = check(text, 'lease', ['rent_loan', 'rent_fee', 'rent_deposit']);
  assert.equal(report.high, 1);
  assert.equal(report.alerts[1].quote, '看房费不退。');
  check('押一付十二享优惠。', 'lease', ['rent_fee']);
  check('承租人办理分期。押金为 3 个月租金。', 'lease', ['rent_loan', 'rent_deposit']);
  check('租赁保证金为十二个月租金。', 'lease', ['rent_deposit']);
  check('承租人须支付租赁保证金。', 'lease', []);
});

test('免费、否定、正常社保与押金上限不误报，保险缺失单独判断', () => {
  check('甲方承担培训费；甲方为乙方购买意外保险。甲方为乙方缴纳社保。甲方不收取任何押金。'
    + '乙方无需缴纳培训费；单位不要求学生交保证金；公司免收报名费；乙方缴纳的体检费由甲方承担。'
    + '甲方不得扣留身份证。学生需上交学生证复印件。', 'internship', []);
  check('租赁保证金不超过月租金总额的两倍。押金不超过 2 个月。押金两个月。押金不得超过三个月。'
    + '无需支付中介费。甲方不收取看房费。', 'lease', []);
  for (const clause of ['不负责购买保险', '无需缴纳社保', '不缴纳社保', '自愿放弃五险']) {
    check(clause, 'internship', ['social_insurance']);
  }
});

test('长句截取保留命中、空格与连续原文位置', () => {
  const text = '前句。' + '说明 '.repeat(80) + '乙方须交存身 份 证原件' + '后文'.repeat(90) + '；末句。';
  const report = check(text, 'internship', ['id_document']);
  assert.match(report.alerts[0].quote, /交存身 份 证原件/);
});

test('区分代付和个人付款、证件原件和复印件、租期和押金金额', () => {
  check('甲方为乙方支付培训费。单位替学生缴纳体检费。乙方无需申请贷款用于支付培训费用。', 'tripartite', []);
  check('乙方上交身份证原件和复印件。', 'internship', ['id_document']);
  check('租期12个月，租赁保证金1个月。租赁保证金为两个月租金，租期为十二个月。'
    + '押金为两个月租金，合同期满3个月内退还。承租人无需申请租金贷。', 'lease', []);
  check('租期12个月，押金为三个月租金。', 'lease', ['rent_deposit']);
});

test('空文本和无命中仍提供对应的已检查项', () => {
  for (const type of ['internship', 'tripartite', 'lease']) {
    for (const text of ['', '\n  ', '双方协商一致。']) check(text, type, []);
  }
});
