import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { fitOcrBlocks, parseOcrContent, parseOcrPage } = await import('../src/lib/ocr/blocks.ts');
const { buildPhotoReview, needsEnhance } = await import('../src/lib/ocr/photo.ts');
const { filterScreenNoise } = await import('../src/lib/ocr/noise.ts');

const block = { text: '第一条', x: 0.2, y: 0.3, w: 0.4, h: 0.1 };
const json = JSON.stringify({ blocks: [block] });
const narrow = text => ({ ...block, text, w: 0.24 });
const noise = ['Clash Ver', 'WorkBud', 'ChatGPT', '微信', '期末复习规划 -', '神童郎JK與OL寫?'].map(narrow);
const documentBlocks = ['6. 实习报酬', '报酬金额：3,000 元/月（税前）', '第 3 页'].map(narrow);

test('同页多处界面信号过滤六个杂字块，保留报酬、页码和原顺序', () => {
  const input = Object.freeze([...noise.slice(0, 2), ...documentBlocks, ...noise.slice(2)]);
  assert.deepEqual(filterScreenNoise(input), { blocks: documentBlocks, filtered: 6 });
});

test('单个强信号、单个微信或只有弱信号的合同表格均不清理', () => {
  for (const names of [['微信'], ['微信', 'QQ'], ['Chrome'], ['ChatGPT 微信'], ['合同', '微信', 'QQ']]) {
    const blocks = names.map(narrow);
    assert.deepEqual(filterScreenNoise(blocks), { blocks, filtered: 0 });
  }
});

test('清理只作用于短窄块，保护合同句子、疑问句、各式页码与额外字段', () => {
  const kept = [
    ...['乙方可通过微信或电子邮件接收通知。', '微信联系', '第十一条', '是否同意?', '需要确认？',
      '第 三 页', '— 4 —', '–5–', '123', 'abcdefghijklmnopqrstu', '甲方AB与CD确认?'].map(narrow),
    { ...block, text: '桌面', w: 0.351, id: 123 },
  ];
  const signals = [{ ...narrow('gOOgle Chrome'), w: 0.35 }, narrow('微信')];
  assert.deepEqual(filterScreenNoise([...signals, ...kept]), { blocks: kept, filtered: 2 });
  for (const nonSignal of [block, { ...block, text: 'ChatGPT' }, narrow('Chrome?'), narrow('工作窗口')]) {
    const blocks = [nonSignal, narrow('微信')];
    assert.deepEqual(filterScreenNoise(blocks), { blocks, filtered: 0 });
  }
});

test('照片汇总实际过滤数，包含零计数且不改变字符区间', () => {
  const page = { blocks: documentBlocks, width: 100, height: 100, fileBuffer: new ArrayBuffer(1) };
  const clean = buildPhotoReview([page, page, page]);
  const counted = buildPhotoReview([{ ...page, filteredBlocks: 2 }, page, { ...page, filteredBlocks: 4 }]);
  assert.equal(clean.file.image.filteredBlocks, 0);
  assert.equal(counted.file.image.filteredBlocks, 6);
  assert.deepEqual(counted.docIndex.blocks, clean.docIndex.blocks);
});

test('扫描件不写入照片过滤计数', () => {
  const page = { blocks: documentBlocks, width: 100, height: 100, fileBuffer: new ArrayBuffer(1), filteredBlocks: 3 };
  const scan = buildPhotoReview([page], [], { origin: 'pdf-scan' });
  assert.ok(!('filteredBlocks' in scan.file.image));
});

test('页面结构保留 false 和有效字段，忽略空值、未知字段和整组非法元数据', () => {
  const parse = page => parseOcrPage(JSON.stringify({ blocks: [block], page }));
  assert.deepEqual(parse({ number: 3, section: '  一、约定 ', continuesPrevious: false, extra: true }),
    { blocks: [block], page: { number: 3, section: '一、约定', continuesPrevious: false } });
  for (const page of [null, {}, { number: null, section: ' ' }, { kind: 'terms', number: 0 },
    { number: 1.2 }, { section: '甲'.repeat(41) }, { continuesPrevious: 'true' }]) {
    assert.deepEqual(parse(page), { blocks: [block] });
  }
});

test('OCR accepts JSON fences and explanatory text', () => {
  for (const input of ['  ```json\n' + json + '\n``` ', '```\n' + json + '\n```', '识别结果：' + json + '。以上为原文。']) {
    assert.deepEqual(parseOcrContent(input), [block]);
  }
});

test('OCR clamps numeric strings, negative dimensions and overflow to image bounds', () => {
  const [result] = parseOcrContent(JSON.stringify({ blocks: [{ text: '  甲 ', x: '-3', y: 4, w: -1, h: 2 }] }));
  assert.equal(result.text, '甲');
  assert.equal(result.x, 0);
  assert.equal(result.y, 0.99);
  assert.equal(result.w, 0.01);
  assert.equal(result.y + result.h, 1);
});

test('OCR skips invalid neighbors and returns an empty list for all-invalid output', () => {
  const invalid = [null, 1, { ...block, text: 2 }, { ...block, text: ' ' }, { ...block, x: 'NaN' },
    { ...block, h: null }, { ...block, w: [] }, { text: '缺少坐标' }];
  assert.deepEqual(parseOcrContent(JSON.stringify({ blocks: [...invalid, block] })), [block]);
  assert.deepEqual(parseOcrContent(JSON.stringify({ blocks: invalid })), []);
  assert.deepEqual(parseOcrContent('{"blocks":[]}'), []);
});

test('OCR falls back to a single whole-page block only for readable strings', () => {
  for (const input of ['{"text":"  合同  "}', '"合同"']) {
    assert.deepEqual(parseOcrContent(input), [{ text: '合同', x: 0.05, y: 0.05, w: 0.9, h: 0.9 }]);
  }
  assert.deepEqual(parseOcrContent('{"text":" "}'), []);
});

test('OCR rejects prose and truncated JSON', () => {
  for (const invalid of ['没有文字', '{"blocks":[', '{broken}']) assert.throws(() => parseOcrContent(invalid));
});

test('only dim photos need enhancement', () => {
  assert.equal(needsEnhance(109.9), true);
  assert.equal(needsEnhance(110), false);
  assert.equal(needsEnhance(255), false);
});

test('fitOcrBlocks handles empty, single and out-of-bounds blocks and retains reading order', () => {
  assert.deepEqual(fitOcrBlocks([]), []);
  assert.deepEqual(fitOcrBlocks([block]), [block]);
  const many = Array.from({ length: 123 }, (_, i) => ({ ...block, text: String(i), x: i, y: -1, w: 3, h: -1 }));
  const fitted = fitOcrBlocks(many);
  assert.equal(fitted.length, 60);
  assert.equal(fitted.map(b => b.text).join('\n'), many.map(b => b.text).join('\n'));
  for (const { x, y, w, h } of fitted) assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 && y + h <= 1);
});

test('OCR route accepts fenced vision output, preserves empty results and sanitizes malformed output', async (t) => {
  process.env.DEEPSEEK_API_KEY = 'test';
  process.env.DEEPSEEK_BASE_URL = 'http://localhost/v1';
  process.env.VISION_MODEL = ' mock-vision ';
  const { POST } = await import('../src/app/api/ocr/route.ts');
  const sent = [];
  const timeouts = [];
  let content = '```json\n' + json + '\n```';
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    sent.push(JSON.parse(init.body));
    timeouts.push(new Headers(init.headers).get('x-stainless-timeout'));
    if (content === null) throw new Error('mock request timed out');
    return Response.json({ choices: [{ message: { role: 'assistant', content } }] });
  });
  const request = (imageBase64 = '/9j/AA==') => POST(new Request('http://localhost/api/ocr', {
    method: 'POST', body: JSON.stringify({ imageBase64 }),
  }));
  assert.equal((await request('invalid')).status, 400);
  assert.deepEqual(await (await request()).json(), { blocks: [block], filtered: 0 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].model, 'mock-vision');
  assert.equal(sent[0].thinking, undefined);
  assert.equal(sent[0].response_format.type, 'json_object');
  content = '{"blocks":[]}';
  const empty = await request();
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { blocks: [], filtered: 0 });
  content = 'private invalid response';
  const failure = await request();
  assert.equal(failure.status, 502);
  assert.deepEqual(await failure.json(), { error: '无法识别合同照片。' });

  content = null;
  const timeout = await request();
  assert.equal(timeout.status, 504);
  assert.deepEqual(await timeout.json(), { error: 'OCR 识别超时，请稍后重试。' });
  assert.deepEqual(timeouts, ['55', '55', '55', '55']);

  const { chat } = await import('../src/lib/llm/client.ts');
  await assert.rejects(chat([{ role: 'user', content: '测试' }]), { kind: 'timeout' });
  assert.deepEqual(timeouts.slice(4), ['30', '30', '30']);

  assert.match(sent[0].messages[0].content, /电脑或手机屏幕上的文档、聊天截图和部分页面/);
  assert.match(sent[0].messages[0].content, /忽略拍摄背景、电脑桌面/);
  content = JSON.stringify({ blocks: [...noise, ...documentBlocks] });
  assert.deepEqual(await (await request()).json(), { blocks: documentBlocks, filtered: 6 });
  content = JSON.stringify({ blocks: [...noise, ...Array(60).fill(block)] });
  assert.deepEqual(await (await request()).json(), { blocks: Array(60).fill(block), filtered: 6 });

  content = JSON.stringify({ blocks: [block], page: { kind: 'terms', number: null, section: null, continuesPrevious: true } });
  assert.deepEqual(await (await request()).json(), { blocks: [block], filtered: 0, page: { kind: 'terms', continuesPrevious: true } });
  for (const page of [{ kind: 'xxx' }, { kind: 'terms', number: 'abc' }]) {
    content = JSON.stringify({ blocks: [block], page });
    assert.deepEqual(await (await request()).json(), { blocks: [block], filtered: 0 });
  }
});
