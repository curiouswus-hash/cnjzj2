import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
process.env.DEEPSEEK_API_KEY = 'mock-key';
process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:9';
const { challengeRisk, validateChallengeReply } = await import('../src/lib/agent/challenger.ts');
const { normalizeChallengeText } = await import('../src/lib/challenge.ts');

const contractText = '因乙方未履行及时通知义务或采取有效措施致使损失扩大的，由此产生的该扩大部分的损失及维修费用由乙方自行承担。';
const reason = '您认为对该条款的理解与原结论不同，但未说明具体分歧点，也未指出原结论对触发条件或责任范围的认定有误。\n\n原结论针对的是乙方未及时通知或未采取有效措施致损失扩大后，扩大部分损失及维修费由乙方承担，该判断与条款文义一致。\n\n第7.2条写明「因乙方未履行及时通知义务或采取有效措施致使损失扩大的，由此产生的该扩大部分的损失及维修费用由乙方自行承担」，责任范围限于扩大部分，与结论相符。';
const uphold = (text) => JSON.stringify({ decision: 'uphold', reason: text });
const valid = uphold(reason);
const tooLong = uphold(reason + '字'.repeat(250 - normalizeChallengeText(reason).length));
const input = {
  risk: {
    id: 'repair', dimensionId: 'maintenance', level: 'medium', title: '扩大损失的承担',
    quote: contractText, quoteRange: { start: 0, end: contractText.length },
    issue: '乙方未及时通知或未采取有效措施致损失扩大时承担扩大部分的费用。',
    advice: '建议明确通知方式和维修流程。', confidence: 'medium', statute: null,
    status: 'proposed', challengeCount: 0, challengeHistory: [],
  },
  userReason: '我对该条款的理解与原结论不同。', history: [], fullText: contractText, contractType: 'lease',
};

test('深圳租房第 7.2 条的三段复核回复可通过校验', () => {
  assert.equal(normalizeChallengeText(reason).length, 185);
  assert.deepEqual(validateChallengeReply(valid, contractText), { ok: true, decision: 'uphold', reason });
});

for (const [name, raw, history] of [
  ['超过 240 字', tooLong],
  ['不足 80 字', uphold('字'.repeat(79))],
  ['仅两段', uphold(reason.replace('\n\n', '\n'))],
  ['末段无引文', uphold(reason.replace(/[「」]/gu, ''))],
  ['引文空白', uphold(reason.replace(/「.+」/u, '「  」'))],
  ['引文不在合同中', uphold(reason.replace('乙方自行承担', '甲方自行承担'))],
  ['禁用措辞', uphold(reason + '理解有误')],
  ['与历史回复仅空白不同', valid, [reason.replace('您认为', '您 认为')]],
  ['无效 JSON', '{'],
  ['无效 schema', JSON.stringify({ decision: 'other', reason })],
]) {
  test('拒绝并反馈：' + name, () => {
    const result = validateChallengeReply(raw, contractText, history);
    assert.equal(result.ok, false);
    assert.match(result.feedback, /\S/u);
  });
}

test('撤回无需三段或引文，80 和 240 字均可接受', () => {
  const reply = '原结论把乙方承担扩大部分损失的约定当成了全部维修费用均由乙方承担。判断责任范围时，应核对通知义务和损失扩大之间的关系。条款仅要求乙方承担未履行相应义务造成的扩大部分，不能据此认定全部费用由乙方承担。';
  for (const text of [reply, reply.slice(0, 80), reply.padEnd(240, '字')]) {
    const result = validateChallengeReply(JSON.stringify({ decision: 'retract', reason: text }), contractText);
    assert.deepEqual(result, { ok: true, decision: 'retract', reason: text });
  }
});

test('challengeRisk 通过模拟模型校验首次回复和重试', async t => {
  // SDK 客户端会缓存首次创建时的 fetch，三个场景共用一个 mock。
  const prompts = [];
  const outputs = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    prompts.push(JSON.parse(init.body).messages[0].content);
    return Response.json({ choices: [{ message: { role: 'assistant', content: outputs.shift() } }] });
  });
  t.beforeEach(() => {
    prompts.length = 0;
    outputs.length = 0;
  });
  await t.test('合法长引文首次即成功', async () => {
    outputs.push(valid);
    assert.deepEqual(await challengeRisk(input), { decision: 'uphold', reason, newStatuteId: null });
    assert.equal(prompts.length, 1);
  });
  await t.test('250 字回复触发一次带字数反馈的重试', async () => {
    outputs.push(tooLong, valid);
    assert.equal((await challengeRisk(input)).reason, reason);
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], /上一份回复未通过校验：.*250.*80–240.*100–180.*请按要求重写有效 JSON。/u);
  });
  await t.test('JSON 解析失败会反馈，两次失败后返回统一错误', async () => {
    outputs.push('{', '{}');
    await assert.rejects(challengeRisk(input), { kind: 'parse', message: '模型没有返回完整的复核结果，请重试。' });
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], /上一份输出不是有效 JSON。/u);
  });
});
