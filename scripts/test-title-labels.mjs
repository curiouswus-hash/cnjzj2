import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { ensureTriggerCondition, isProbationFinding, shortIssueTitle } = await import('../src/lib/agent/two-stage-review.ts');
after(() => loader.deregister());

const quote = '试用期为6个月。服务期内报考公务员须付违约金80,000元；须无条件服从岗位轮换。试用期辞退工资按60%结算；旷工扣当月全部工资。';

for (const issue of [
  '服务期内报考公务员须付违约金80,000元。另有试用期约定。',
  '乙方无条件服从岗位轮换！试用期为6个月。',
  '试用期内辞职或被辞退，工资按60%结算。',
  '试用期无条件服从加班，旷工扣当月全部工资。',
]) {
  test('不套用试用期标题：' + issue, () => {
    assert.equal(isProbationFinding('tripartite', quote, issue), false);
  });
}

test('试用期时长、延长和起薪保留标题，仅检查首句', () => {
  for (const type of ['tripartite', 'internship']) {
    for (const issue of ['试用期为6个月。另有违约金。', '试用期为12个月', '延长试 用 期？另有轮岗。', '试用期起薪与转正起薪不同\n加班另计']) {
      assert.equal(isProbationFinding(type, quote, issue), true);
    }
  }
});

test('发现阶段只检查合同类型及引文，空问题不触发标题', () => {
  assert.equal(isProbationFinding('internship', '试 用 期内辞职'), true);
  assert.equal(isProbationFinding('tripartite', quote), true);
  assert.equal(isProbationFinding('tripartite', quote, ''), false);
  assert.equal(isProbationFinding('lease', quote, '试用期为6个月'), false);
  assert.equal(isProbationFinding('internship', '服务期', '试用期为6个月'), false);
});

const overtime = '乙方须无条件服从甲方加班安排，不服从的按旷工处理，连续旷工2日视为自动离职并扣除当月全部工资。原文未约定加班时长上限及加班费计算方式。';
const shortTitle = '无条件服从加班安排，不服从按旷工并扣当月全部工资';

test('tri-04-4 补全连续旷工条件和自动离职后果，不重复追加', () => {
  const expected = '无条件服从加班安排，不服从按旷工并扣当月全部工资（连续旷工2日视为自动离职）';
  assert.equal(ensureTriggerCondition(shortTitle, overtime), expected);
  assert.equal(ensureTriggerCondition(expected, overtime), expected);
  for (const title of ['连续旷工2日扣当月工资', '连续旷工 2 日视为自动离职']) {
    assert.equal(ensureTriggerCondition(title, overtime), title);
  }
});

test('只取首句第一个触发条件，普通期限不改变标题', () => {
  assert.equal(ensureTriggerCondition(shortTitle, '乙方应提前30日申请。' + overtime), shortTitle);
  assert.equal(ensureTriggerCondition(shortTitle, '乙方提前30日通知。'), shortTitle);
  assert.equal(ensureTriggerCondition('出勤要求', '累计迟到3次可扣款，连续旷工2日视为离职。'), '出勤要求（累计迟到3次可扣款）');
});

test('超过40字仅在首句保留完整条件时回退，不带下一个后果的半句', () => {
  const longTitle = '乙方须' + shortTitle;
  const fallback = ensureTriggerCondition(longTitle, overtime);
  assert.equal(fallback, '乙方须无条件服从甲方加班安排，不服从的按旷工处理，连续旷工2日视为自动离职');
  assert.match(fallback, /连续旷工2日视为自动离职/u);
  assert.equal(ensureTriggerCondition(longTitle, '按补充协议执行，' + overtime), longTitle);
});

// 2026-12-19 analysis.json，样本 2 和 6 中标题等于 issue 前 40 字的全部首句。
const replay = [
  ['lease-shenzhen #2', '经查实乙方存在本责任书中任一禁止行为的，甲方有权视情节轻重采取限期整改、解除合同等措施；造成损失的，依法追究赔偿责任。',
    '经查实乙方存在本责任书中任一禁止行为的处理方式'],
  ['lease-shenzhen #3', '乙方未按合同约定按时缴纳租金的，应当按照迟延缴纳租金数额每日万分之三的标准向甲方缴纳违约金，违约金从未按时缴纳租金的次月首日起计算。',
    '乙方未按合同约定按时缴纳租金的，应按迟延缴纳租金数额每日万分之三向甲方缴纳违约金'],
  ['lease-shenzhen #8', '乙方超过三个月仍未腾退的，甲方按照市场参考租金计收逾期期间的房屋占有使用费，并有权按规定收回住房。',
    '乙方超过三个月仍未腾退的，甲方按照市场参考租金计收逾期期间的房屋占有使用费'],
  ['lease-shenzhen #9', '乙方退房时须结清各项费用；如有绑定扣费账户，应于结清费用时一并解除绑定，如因未及时解绑导致扣费，责任由乙方承担。',
    '乙方退房时须结清各项费用；如有绑定扣费账户，应于结清费用时一并解除绑定'],
  ['lease-shenzhen #12', '属于甲方维修责任范围的损坏或故障，乙方应及时通知甲方或物业服务企业并及时采取有效措施防止损失扩大；因乙方未履行及时通知义务或采取有效措施致使损失扩大的，扩大部分的损失及维修费用由乙方自行承担。',
    '属于甲方维修责任范围的损坏或故障'],
  ['lease-shenzhen #13', '乙方在合同履行期间联系方式变更的，应自变更之日起十五日以内书面通知甲方，否则承担相应责任。',
    '乙方在合同履行期间联系方式变更的，应自变更之日起十五日以内书面通知甲方'],
  ['lease-02 #2', '乙方提前退租须提前30日书面通知并经甲方同意，并按一个月租金支付违约金；第二十一条又约定押金不退并付两个月租金违约金。',
    '乙方提前退租须提前30日书面通知并经甲方同意，并按一个月租金支付违约金'],
  ['lease-02 #7', '甲方不承担维修义务致乙方无法正常使用时，乙方有权自行维修，但维修费用由甲方承担以经甲方同意为前提。',
    '甲方不承担维修义务致乙方无法正常使用时，乙方有权自行维修'],
];

for (const [sample, issue, expected] of replay) {
  test(sample + ' 的标题保留完整短语', () => {
    const truncated = /(?:向甲方|并有|如因未及|第二十一|解除合同|承担|有效|以)$/u;
    assert.match(issue.slice(0, 40), truncated);
    const title = shortIssueTitle(issue);
    assert.equal(title, expected);
    assert.doesNotMatch(title, truncated);
    assert.ok(title.length >= 4 && title.length <= 40);
    assert.equal(ensureTriggerCondition(title, issue), title);
  });
}

test('标题不会把千分位、时间和小数当作分句边界，超长无标点不硬截', () => {
  const prefix = '乙方应在每月最后一个工作日前支付租金';
  assert.equal(shortIssueTitle(prefix + '；任何一方提出解除合同时均应支付80,000.50元违约金。'), prefix);
  assert.equal(shortIssueTitle(prefix + '：每月逾期缴纳费用的截止时间为18:30并以银行到账为准。'), prefix);
  assert.equal(shortIssueTitle('乙方须在每月最后一个工作日向甲方指定银行账户一次性支付全部剩余租金人民币80,000.50元。'), '租金约定待核对');
  assert.equal(shortIssueTitle('月租金为3,000.50元。'), '月租金为3,000.50元');
  assert.equal(shortIssueTitle(''), '合同约定待核对');
});

test('「的」后接后果时不机械补「处理方式」', () => {
  const title = shortIssueTitle('乙方拒查、拒修的，由此导致的一切损失（包括但不限于维修费用、第三方赔偿、诉讼费用等）由乙方承担，且甲方有权解除合同。');
  assert.equal(title, '乙方拒查、拒修的，由此导致的一切损失由乙方承担，且甲方有权解除合同');
  assert.ok(title.length <= 40 && /拒查、拒修/.test(title) && /承担/.test(title));
});
