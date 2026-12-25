import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { checkContractCompleteness, groupOcrPages } = await import('../src/lib/completeness.ts');

function check(pages, type = 'tripartite', pageMetas) {
  let fullText = '';
  const blocks = pages.flatMap((page, index) => page.map(str => {
    const charStart = fullText.length;
    fullText += str + '\n';
    return { page: index + 1, str, charStart, charEnd: charStart + str.length };
  }));
  return checkContractCompleteness(fullText, blocks.reverse(), type, { pageMetas }).issues;
}

const contents = [
  '目 录', '一、基本信息……2\n二、甲方权利与义务 ... 2', '三、乙方的权利和义务 ··· 3',
  '四、丙方权利义务 4', '五、协议的解除……5', '六、附则……6',
  '七、附件：知情同意书……7', '八、签约委托书（如有）……8',
];
const beginning = ['虚构协议', '基本信息', '甲方权利与义务', '约定金额 3200 元。'];

test('目录中的条目不充当正文，已见章节和可选附件不提示', () => {
  assert.deepEqual(check([contents, beginning]), [
    '乙方权利与义务', '丙方权利与义务', '协议解除条款', '附则', '知情同意书', '签字盖章页',
  ]);
});

test('正文各章、附件及两处签章齐全，允许识别换行、空格和反向签字栏', () => {
  assert.deepEqual(check([contents, beginning, [
    '乙方的权利和义务', '丙方权利\n义务', '协议的解除', '附 则', '附件：知情同意书',
    '甲方（盖章）', '签名：乙方',
  ]]), []);
});

test('无目录或仅有一个编号时检查解除、附则和签章', () => {
  assert.deepEqual(check([beginning]), ['协议解除条款', '附则', '签字盖章页']);
  assert.deepEqual(check([['目录', '一、终止条件', '未尽事宜', '用人单位签章']]), ['签章信息不完整']);
  assert.deepEqual(check([['终止', '其他约定', '出租人：签字', '承租人签名']], 'lease'), []);
  assert.deepEqual(check([['解除', '附则', '签字（劳动者）', '用人单位盖章']], 'internship'), []);
});

test('仅有目录时不得用目录内的签章或章节通过检查', () => {
  assert.deepEqual(check([['目录\n一、附则\n二、签约委托书', '甲方签字 乙方签字']]),
    ['附则', '签约委托书', '签字盖章页']);
});

test('目录列明签字盖章页时不重复提示，忽略全角页码', () => {
  assert.deepEqual(check([['目录', '一、基本信息……２', '二、签字盖章页……３'], beginning]), ['签字盖章页']);
});

test('多页目录按名称去重并在六项内保留签章提示', () => {
  const issues = check([contents, ['目录', '一、附则', '二、保密条款'], ['基本信息']]);
  assert.equal(issues.length, 6);
  assert.equal(new Set(issues).size, 6);
  assert.ok(issues.includes('签字盖章页'));
  assert.deepEqual(check([['目录', '一、协议解除', '二、解除条款'], ['甲方盖章', '乙方签字']]), ['协议解除条款']);
});

test('文字对照按页和字符位置排序，不改动原索引', () => {
  const blocks = Object.freeze([{ page: 2, charStart: 50 }, { page: 1, charStart: 20 }, { page: 1, charStart: 0 }]);
  assert.deepEqual(groupOcrPages(blocks), [[1, [blocks[2], blocks[1]]], [2, [blocks[0]]]]);
});

test('同一栏多个主体词只计一次，同行两个独立签章栏分别计数', () => {
  assert.deepEqual(check([['解除', '附则', '甲方（学校盖章）']]), ['签章信息不完整']);
  assert.deepEqual(check([['解除', '附则', '甲方盖章 乙方签字']]), []);
  assert.deepEqual(check([['解除', '附则', '学校，盖章', '甲方签字' + '字'.repeat(37)]]), ['签字盖章页']);
});

test('分行列出主体、代表签字与单位盖章时识别两处记录', () => {
  assert.deepEqual(check([['解除', '附则', '甲方（学校）', '法定代表人（签字）', '乙方（单位）', '单位盖章']]), []);
});

test('主体和下一行短签章配对，只计一次', () => {
  assert.deepEqual(check([['解除', '附则', '甲方：', '（签字）', '乙方：', '（盖章）']]), []);
  assert.deepEqual(check([['解除', '附则', '甲方（学校）', '（签字）']]), ['签章信息不完整']);
});

test('无主体的独立短签章可计数，正文和标点隔开的词不充当签章栏', () => {
  assert.deepEqual(check([['解除', '附则', '本合同自双方签字盖章之日起生效']]), ['签字盖章页']);
  assert.deepEqual(check([['解除', '附则', '签字：本合同自双方签字盖章之日起生效']]), ['签字盖章页']);
  assert.deepEqual(check([['解除', '附则', '盖章：', '（专用章）']]), []);
  assert.deepEqual(check([['解除', '附则', '（签字）（盖章）']]), []);
  for (const mark of '。；;，,、！？!?') {
    assert.deepEqual(check([['解除', '附则', '公司' + mark + '公章']]), ['签字盖章页']);
  }
});

test('签字姓名栏和单位盖章分别计数，有主体时不重复计算姓名栏', () => {
  assert.deepEqual(check([['解除', '附则', '签字：虚构姓名', '（单位盖章）']]), []);
  assert.deepEqual(check([['解除', '附则', '签字：虚构姓名']]), ['签章信息不完整']);
  assert.deepEqual(check([['解除', '附则', '毕业生签字：虚构姓名', '（单位盖章）']]), []);
  assert.deepEqual(check([['解除', '附则', '毕业生签字：虚构姓名']]), ['签章信息不完整']);
  assert.deepEqual(check([['解除', '附则', '签名：乙方']]), ['签章信息不完整']);
});

test('姓名栏支持日期、英文和同行盖章，排除日期标签和正文', () => {
  assert.deepEqual(check([['解除', '附则', '签字：张三 日期：2026年1月1日', '（单位盖章）']]), []);
  assert.deepEqual(check([['解除', '附则', '签名人(代签): A. Test']]), ['签章信息不完整']);
  assert.deepEqual(check([['解除', '附则', '签字：虚构姓名（盖章）']]), []);
  assert.deepEqual(check([['解除', '附则', '签字：日期', '签字：协议', '请甲方签字', '单位盖章为准']]), ['签字盖章页']);
});

test('签章页元数据配合零、一、两行签章判断完整性', () => {
  const rows = ['甲方（学校盖章）', '乙方（实习单位盖章）'];
  for (const count of [0, 1, 2]) {
    assert.deepEqual(check([['解除', '附则'], ['日期', ...rows.slice(0, count)]], 'internship', [null, { kind: 'signature' }]),
      count === 2 ? [] : ['签章信息不完整']);
  }
});

test('目录的签章页别名不作正文标题，正文两行签字可消除缺项', () => {
  for (const title of ['签章页', '签署页', '签字盖章页']) {
    const toc = ['目录', '一、基本信息', '二、' + title];
    assert.deepEqual(check([toc, beginning]), ['签字盖章页']);
    assert.deepEqual(check([toc, beginning, [title]]), ['签章信息不完整']);
    assert.deepEqual(check([toc, beginning, ['甲方签字', '乙方盖章']]), []);
  }
});
