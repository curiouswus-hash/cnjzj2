import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { guardRequest, resetRateLimitForTest } = await import('../src/lib/api/guard.ts');
const { GET } = await import('../src/app/api/ping/route.ts');
beforeEach(resetRateLimitForTest);

const options = { limit: 2, windowMs: 10_000, maxBytes: 100 };
function request(headers = {}, data = {}) {
  return new Request('http://localhost/api/test', { method: 'POST', headers, body: JSON.stringify(data) });
}
const ip = { 'x-forwarded-for': '192.0.2.1, 192.0.2.2' };
const check = (headers, name = 'review') => guardRequest(request(headers), name, options);

test('sliding window expires individual hits, scopes IP and endpoint, and resets', async (t) => {
  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  assert.equal(check(ip), null);
  now += 3500;
  assert.equal(check({ 'x-real-ip': '192.0.2.1' }), null);
  const blocked = check(ip);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '7');
  assert.deepEqual(await blocked.json(), { error: '请求过于频繁，请稍后再试。' });
  assert.equal(check(ip, 'plan'), null);
  assert.equal(check({ 'x-forwarded-for': '192.0.2.2' }), null);
  now += 6500;
  assert.equal(check(ip), null);
  assert.equal(check(ip).headers.get('retry-after'), '4');
  resetRateLimitForTest();
  assert.equal(check(ip), null);
});

test('Netlify IP takes priority, then the first forwarded address, with no local rate limit', () => {
  for (let i = 0; i < 4; i++) assert.equal(check({}), null);
  const nf = { ...ip, 'x-nf-client-connection-ip': '192.0.2.3' };
  assert.equal(check(nf), null);
  assert.equal(check({ ...nf, 'x-forwarded-for': '192.0.2.4' }), null);
  assert.equal(check(nf).status, 429);
  assert.equal(check(ip), null);
  assert.equal(check({ ...ip, 'x-real-ip': '192.0.2.8' }), null);
  assert.equal(check(ip).status, 429);
});

test('body size is checked before consuming a slot', async () => {
  const large = check({ ...ip, 'content-length': '101' });
  assert.equal(large.status, 413);
  assert.deepEqual(await large.json(), { error: '请求内容过大。' });
  assert.equal(check({ ...ip, 'content-length': '100' }), null);
  assert.equal(check(ip), null);
});

test('all seven POST routes check the configured limits before parsing JSON', async () => {
  for (const [name, limit] of Object.entries({
    plan: 60, review: 30, challenge: 40, negotiate: 40, 'promise-check': 20, ocr: 240, baseline: 60,
  })) {
    const { POST } = await import(`../src/app/api/${name}/route.ts`);
    const size = (name === 'ocr' ? 16 : 1) * 1024 * 1024;
    const tooLarge = request({ ...ip, 'content-length': String(size + 1) });
    assert.equal((await POST(tooLarge)).status, 413, name);
    assert.equal(tooLarge.bodyUsed, false);
    for (let i = 0; i < limit; i++) {
      const response = await POST(request(ip));
      assert.equal(response.status, 400, name);
      await response.text();
    }
    const next = request(ip);
    const blocked = await POST(next);
    assert.equal(blocked.status, 429, name);
    assert.ok(Number(blocked.headers.get('retry-after')) > 590);
    assert.equal(next.bodyUsed, false);
  }
});

test('text length is bounded even without content-length or proxy headers', async () => {
  const fullText = '字'.repeat(200_001);
  const risk = {
    id: 'r1', dimensionId: 'd2', level: 'medium', title: '违约责任需核对', quote: '乙方承担违约责任。',
    issue: '未说明违约责任的适用情形。', advice: '请双方明确适用条件并书面确认。',
    quoteRange: null, confidence: 'low', statute: null, status: 'proposed',
  };
  for (const name of ['plan', 'baseline', 'review', 'negotiate', 'challenge']) {
    const { POST } = await import(`../src/app/api/${name}/route.ts`);
    const response = await POST(request({}, {
      fullText, contractType: 'tripartite', dimension: { name: '服务期与违约金', reason: '核对' },
      risk, riskId: risk.id, tone: 'soft', userReason: '需要核对其他条款。',
    }));
    assert.equal(response.status, 400, name);
    assert.match(await response.text(), /合同|全文/);
  }
});

test('ping is a no-store liveness check without network calls', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network call'));
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { ok: true, service: 'pre-sign-review' });
  assert.equal(fetch.mock.callCount(), 0);
});
