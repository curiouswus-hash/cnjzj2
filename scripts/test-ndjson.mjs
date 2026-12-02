import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNdjsonStream } from '../src/lib/llm/ndjson.ts';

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
