import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { findStatuteById, presearchStatutes, searchStatutes } = await import('../src/lib/rag/statutes.ts');
const { pickDimensionStatutes } = await import('../src/lib/agent/dimension-statutes.ts');
const { reviewDimensionNames } = await import('../src/lib/agent/plan-rules.ts');
const { default: records } = await import('../src/data/statutes.json');
const excluded = ['labor-dispute-i-36', 'labor-dispute-ii-12', 'labor-dispute-ii-13', 'labor-arbitration-5'];

test('labor dispute records remain archived outside the scope of all three contracts', () => {
  for (const id of excluded) {
    assert.deepEqual(records.find((row) => row.id === id)?.scope, []);
    for (const type of Object.keys(reviewDimensionNames)) assert.equal(findStatuteById(id, type), null);
  }
});

test('both search paths retain civil penalties and exclude labor disputes', () => {
  for (const search of [searchStatutes, presearchStatutes]) {
    for (const type of ['tripartite', 'internship']) {
      const ids = search('服务期 违约金', type, 8).map(({ id }) => id);
      assert.ok(ids.includes('civil-585'));
      assert.ok(!ids.some((id) => excluded.includes(id)));
    }
  }
});

test('every dimension resolves all its references within contract scope', () => {
  for (const [type, names] of Object.entries(reviewDimensionNames)) {
    for (const name of names) {
      const ids = pickDimensionStatutes(name);
      assert.ok(ids.length);
      for (const id of ids) assert.equal(findStatuteById(id, type)?.id, id, name + ' ' + id);
    }
  }
});
