import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NDJSON_CONTENT_TYPE, parseNdjsonStream, streamNdjson } from '../src/lib/llm/ndjson.ts';

const chunks = [
  '{"type":"risk","data":{"a":1}}\n',
  '{"type":"risk",BROKEN\n',
  '{"type":"done"}',
];
const expectedEvents = [{ type: 'risk', data: { a: 1 } }, { type: 'done' }];

async function* stream(parts) {
  yield* parts;
}

async function collect(parts) {
  const events = [];
  for await (const event of parseNdjsonStream(stream(parts))) events.push(event);
  return events;
}

test('skips a bad line and parses done without a trailing newline', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});

  assert.deepEqual(await collect(chunks), expectedEvents);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /跳过 1 行/);
});

test('seven-character chunks match the unchunked stream', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const input = chunks.join('');
  const splitChunks = input.match(/[\s\S]{1,7}/g);

  const unchunked = await collect([input]);
  assert.deepEqual(unchunked, expectedEvents);
  assert.deepEqual(await collect(splitChunks), unchunked);
  assert.equal(warn.mock.callCount(), 2);
  assert.match(warn.mock.calls[0].arguments[0], /跳过 1 行/);
  assert.deepEqual(warn.mock.calls[1].arguments, warn.mock.calls[0].arguments);
});

test('buffers an array after leading whitespace and emits its items in order', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  let sourceEnded = false;
  async function* arrayStream() {
    yield* ['', '\r\n  ', '[\n{"a":1},\n', '{"b":2}\n', ']'];
    sourceEnded = true;
  }

  const events = [];
  for await (const event of parseNdjsonStream(arrayStream())) {
    assert.equal(sourceEnded, true);
    events.push(event);
  }
  assert.deepEqual(events, [
    { type: 'risk', data: { a: 1 } },
    { type: 'risk', data: { b: 2 } },
    { type: 'done' },
  ]);
  assert.deepEqual(await collect(['[]']), [{ type: 'done' }]);
  assert.equal(warn.mock.callCount(), 0);
});

test('supports plan and error events and stops reading at done', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  let sourceClosed = false;
  async function* source() {
    try {
      yield '\n{"type":"plan","data":null}\r\n \n{"type":"error","message":"example"}\n';
      yield '{"type":"done"}\nBROKEN\n';
      assert.fail('read another chunk after done');
    } finally {
      sourceClosed = true;
    }
  }

  const events = [];
  for await (const event of parseNdjsonStream(source())) events.push(event);
  assert.deepEqual(events, [
    { type: 'plan', data: null },
    { type: 'error', message: 'example' },
    { type: 'done' },
  ]);
  assert.equal(sourceClosed, true);
  assert.equal(warn.mock.callCount(), 0);
});

test('reads check confirmations without emitting risk events', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(await collect([
    '{"type":"reviewed","checkedKeywords":["押',
    '金"]}\n{"type":"reviewed","checkedKeywords":["维修"],"dimensionId":"d4"}\n',
    '{"type":"reviewed","checkedKeywords":[false]}\n{"type":"done"}\n',
  ]), [
    { type: 'reviewed', checkedKeywords: ['押金'] },
    { type: 'reviewed', checkedKeywords: ['维修'], dimensionId: 'd4' },
    { type: 'done' },
  ]);
  assert.equal(warn.mock.callCount(), 1);
});

test('streams the statute search before the challenge result is available', async () => {
  let finishChallenge;
  const challengeReady = new Promise((resolve) => { finishChallenge = resolve; });
  const search = { type: 'statute-search', query: '违约金', count: 3 };
  const challenge = { type: 'challenge', data: { decision: 'retract' } };
  const response = streamNdjson(async (write) => {
    write(search);
    await challengeReady;
    write(challenge);
  }, { getErrorMessage: (error) => error.message });

  assert.match(response.headers.get('content-type'), new RegExp(NDJSON_CONTENT_TYPE));
  const events = parseNdjsonStream(response.body.pipeThrough(new TextDecoderStream()))[Symbol.asyncIterator]();
  assert.deepEqual((await events.next()).value, search);
  finishChallenge();
  assert.deepEqual((await events.next()).value, challenge);
  assert.deepEqual((await events.next()).value, { type: 'done' });
  assert.equal((await events.next()).done, true);
});

test('preserves presearches, tool calls, and fallback searches for the audit log', async () => {
  const events = [
    { type: 'statute-search', presearch: true, query: '违约金与服务期 核对法定限额', count: 8, ruleCount: 6, retrievalCount: 5 },
    { type: 'statute-search', toolName: 'searchStatutes', query: '违约金 上限', count: 3 },
    { type: 'statute-search', toolName: 'searchStatutes', query: '服务期', count: 0, failed: true },
    { type: 'statute-search', query: '违约金与服务期', count: 6, ruleCount: 6, retrievalCount: 0, fallback: true, failed: true },
    { type: 'done' },
  ];
  assert.deepEqual(await collect(events.map((event) => `${JSON.stringify(event)}\n`)), events);
});
