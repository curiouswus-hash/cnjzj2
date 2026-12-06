import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectContractType, orderReviewDimensions, reviewDimensionNames } from '../src/lib/agent/plan-rules.ts';

test('each contract type orders its seven dimensions and rejects incomplete or mismatched plans', () => {
  for (const [contractType, names] of Object.entries(reviewDimensionNames)) {
    const dimensions = names.map((name, index) => ({ name, reason: `审查依据 ${index + 1}` }));
    const duplicate = [...dimensions.slice(0, -1), dimensions[0]];
    const unrelated = [...dimensions.slice(0, -1), { name: '其他条款', reason: '审查其他问题' }];

    assert.equal(new Set(names).size, 7);
    assert.deepEqual(orderReviewDimensions(dimensions.toReversed(), contractType), dimensions);
    assert.equal(orderReviewDimensions(dimensions.slice(0, 5), contractType), null);
    assert.equal(orderReviewDimensions(duplicate, contractType), null);
    assert.equal(orderReviewDimensions(unrelated, contractType), null);
  }
});

test('uses the internship plan for an internship agreement signed by three parties', () => {
  assert.equal(detectContractType('岗位实习\n三方协议'), 'internship');
  assert.equal(detectContractType('岗位实习三方协议\n实习学生需按月缴纳宿舍租金。'), 'internship');
  assert.equal(detectContractType('毕业生就业三方协议'), 'tripartite');
  assert.equal(detectContractType('房屋租赁合同'), 'lease');
});
