import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { calcProbationLimit: probation, calcServicePeriodPenalty: service, calcLateRentPenalty: rent,
  calcOvertimeReference: overtime, ToolInputError } = await import('../src/lib/tools/calculators.ts');

test('probation handles statutory month boundaries and missing terms', () => {
  for (const [contractTermMonths, expected] of [[2, 0], [3, 1], [11, 1], [12, 2], [35, 2], [36, 6], [null, null]]) {
    const result = probation({ contractType: 'labor', contractTermMonths });
    assert.equal(result.maxMonths, expected);
    assert.ok(result.applicable && !result.referenceOnly);
  }
  assert.equal(probation({ contractType: 'labor', isOpenEnded: true }).maxMonths, 6);
  assert.equal(probation({ contractType: 'labor', isTaskBased: true, contractTermMonths: 48 }).maxMonths, 0);
  for (const contractType of ['tripartite', 'internship', 'lease']) {
    const result = probation({ contractType, contractTermMonths: 36 });
    assert.equal(result.maxMonths, 6);
    assert.ok(!result.applicable && result.referenceOnly);
    assert.match(result.notes[0], /条款错位.*不直接适用/u);
  }
});

test('training allocation caps remaining service and stays reference-only outside labor contracts', () => {
  const input = { trainingCost: 30000, serviceMonths: 36, servedMonths: 12 };
  assert.equal(service(input).maxPenalty, 20000);
  assert.equal(service(input).applicable, true);
  for (const contractType of ['tripartite', 'internship', 'lease']) {
    const result = service({ ...input, contractType });
    assert.equal(result.maxPenalty, 20000);
    assert.ok(!result.applicable && result.referenceOnly);
    assert.match(result.notes[0], /不直接适用.*参照/u);
  }
  for (const servedMonths of [36, 40]) assert.equal(service({ ...input, servedMonths }).maxPenalty, 0);
  for (const trainingCost of [null, 0]) {
    const result = service({ ...input, trainingCost });
    assert.equal(result.maxPenalty, 0);
    assert.match(result.notes.join(''), /不得约定服务期违约金/u);
  }
  for (const serviceMonths of [null, 0]) assert.equal(service({ ...input, serviceMonths }).maxPenalty, null);
});

test('rental penalty distinguishes annualization from the amount actually payable', () => {
  const input = { rent: 1000, dailyRatePerTenThousand: 3, days: 30 };
  assert.equal(rent(input).penalty, 9);
  assert.ok(rent(input).applicable);
  assert.equal(rent({ ...input, rent: null }).penalty, null);
  assert.equal(rent({ dailyRatePerTenThousand: 3 }).annualizedRatePercent, 10.95);
  assert.equal(rent({ ...input, contractType: 'tripartite' }).referenceOnly, true);
  assert.equal(rent({ ...input, dailyRatePerTenThousand: 100 }).annualizedRatePercent, 365);
});

test('overtime uses unrounded hourly wage and identifies the internship rule', () => {
  for (const [dayType, hours, amount] of [['workday', 10, 517.24], ['restday', 8, 551.72], ['holiday', 8, 827.59]]) {
    const result = overtime({ monthlyWage: 6000, hours, dayType });
    assert.equal(result.hourlyWage, 34.48);
    assert.equal(result.amount, amount);
    assert.equal(result.applicable, true);
  }
  for (const contractType of ['tripartite', 'internship', 'lease']) {
    const result = overtime({ contractType, monthlyWage: null, dayType: 'workday', hours: 1 });
    assert.equal(result.amount, null);
    assert.equal(result.hourlyWage, null);
    assert.ok(!result.applicable && result.referenceOnly);
    assert.match(result.notes[0], /不直接适用/u);
    if (contractType === 'internship') assert.match(result.notes[0], /职业学校学生实习管理规定》第十七条/u);
  }
});

test('rejects invalid numeric inputs, unrecognized fields and unknown contract types', () => {
  for (const input of [{ contractTermMonths: -1 }, { contractTermMonths: 1.1 }, { contractType: 'other' }, { isTaskBased: 1 }]) {
    assert.throws(() => probation(input), ToolInputError);
  }
  for (const key of ['trainingCost', 'serviceMonths', 'servedMonths']) {
    assert.throws(() => service({ [key]: -1 }), ToolInputError);
  }
  for (const dailyRatePerTenThousand of [0, -2, 101, NaN, Infinity, '3']) {
    assert.throws(() => rent({ dailyRatePerTenThousand }), ToolInputError);
  }
  for (const hours of [0, -1, NaN]) assert.throws(() => overtime({ hours, dayType: 'workday' }), ToolInputError);
  assert.throws(() => service({ fake: 123 }), /未知字段/u);
});
