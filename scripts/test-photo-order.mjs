import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const {
  auditPhotoOrder, classifyPhotoPages, detectPhotoAmountConflicts, detectPhotoOrderIssues, detectPhotoOverlap, duplicatePhotoEdges,
  extractPhotoPageNumber, inspectPhotoDuplicates, pageSortStatus, photoAmountConflicts, sortPagesByPageNumber, suggestPhotoOrder,
} = await import('../src/lib/ocr/order.ts');

function page(text, footer) {
  const blocks = [{ text, y: 0.1, h: 0.2 }];
  if (footer) blocks.push({ text: footer, y: 0.7, h: 0.05 });
  return { blocks };
}

const shared = '本页所列的各项约定均需在签署协议前认真核对。';
const terms = shared + '实习单位应当为每位实习生提供必要的岗位培训。实习生到岗后按照计划完成各项实习任务并提交报告。';
const other = '学校指定指导教师定期了解学生的工作情况。学生应当及时向指导教师反馈实习过程中遇到的问题。期满离岗之前须办妥资料交接手续并归还设备。';

test('正常连续两页或仅共用一句通用条款不提示拍重', () => {
  assert.deepEqual(detectPhotoOverlap([page(terms), page(other)]), []);
  assert.deepEqual(detectPhotoOverlap([page(terms), page(shared + other)]), []);
});

test('同页重拍给出相邻张号，跨行或分块不影响比较', () => {
  const expected = ['第 1、2 张照片内容高度相似，可能拍重了，请核对'];
  assert.deepEqual(detectPhotoOverlap([page(terms), page(terms)]), expected);
  const split = page(terms.slice(0, 8) + '\n ' + terms.slice(8, 26), terms.slice(26));
  assert.deepEqual(detectPhotoOverlap([page(terms), split]), expected);
});

test('仅一个长句但短页全文被包含也能提示，少于 60 字不提示', () => {
  const line = '甲乙丙丁戊己庚辛壬癸'.repeat(6);
  assert.equal(detectPhotoOverlap([page(line), page(other + line + '。' + terms)]).length, 1);
  assert.deepEqual(detectPhotoOverlap([page(line.slice(1)), page(line.slice(1))]), []);
});

test('两个共同长句且四字片段交并比过半时提示，只有短句不提示', () => {
  const common = shared + '实习单位应当为每位实习生提供必要的岗位培训。';
  assert.equal(detectPhotoOverlap([page(common + '应按时间安排到岗并记录每天工作经过。'),
    page(common + '学生返校之前需要完成资料交接手续。')]).length, 1);
  const short = page('甲乙丙丁戊己庚辛壬癸子丑寅。'.repeat(6));
  assert.deepEqual(detectPhotoOverlap([short, short]), []);
});

const signatures = '甲方签字：____\n乙方盖章：____\n日期：____\n';

const boundary = '7.食宿条件就餐条件：乙方免费提供工作日午餐住宿条件：乙方提供学生宿舍（4人间';
const intro = '指导老师负责安排学生参加入岗前的集中说明会。每周五由各组代表提交本周培训和设备使用记录。';
const boundaryPages = [page(intro + boundary), page(boundary + '）。' + other)];

test('食宿条件在上一张页尾和下一张页首重复，只提示一次部分重叠', () => {
  assert.deepEqual(detectPhotoOverlap(boundaryPages), ['第 1、2 张照片页尾与页首有重复文字，可能拍摄重叠，请核对']);
  assert.deepEqual(duplicatePhotoEdges(boundaryPages), []);
});

test('中段相同地址不在相邻页的边界窗口内，不提示', () => {
  const address = '广东省珠海市金湾区三灶镇定湾三路8号1栋（';
  assert.deepEqual(detectPhotoOverlap([page(terms + address + shared), page(other.repeat(5) + address + other)]), []);
});

test('边界仅共享六字不提示，连续十六字即提示', () => {
  for (const text of ['职业学校学生', boundary.slice(0, 15), boundary.slice(0, 16)]) {
    assert.equal(detectPhotoOverlap([page(terms + text), page(text + other)]).length, text.length === 16 ? 1 : 0);
  }
});

test('强重复对按当前张号返回，单句通用和不相邻的页不计入', () => {
  assert.deepEqual(duplicatePhotoEdges([page(terms), page(terms)]), [{ first: 1, second: 2 }]);
  assert.deepEqual(duplicatePhotoEdges([page(terms), page(shared + other)]), []);
  assert.deepEqual(duplicatePhotoEdges([page(terms), { blocks: [] }, page(terms)]), []);
});

test('混合签章页标记为不可移除，失败页仍占张号', () => {
  const sign = { ...page(signatures + terms), meta: { kind: 'signature' } };
  assert.deepEqual(duplicatePhotoEdges([{ blocks: [] }, page(terms), sign]), []);
  assert.deepEqual(inspectPhotoDuplicates([{ blocks: [] }, page(terms), sign]), [
    { first: 2, second: 3, removable: false, reason: 'signature' },
  ]);
  assert.deepEqual(inspectPhotoDuplicates([sign, page(terms)]), [
    { first: 1, second: 2, removable: false, reason: 'signature' },
  ]);
});

test('没有 kind 线索但有两行签章短行，同样不自动移除', () => {
  const mixed = { blocks: [{ text: terms, y: 0.1, h: 0.2 }, { text: '甲方签字：____', y: 0.6, h: 0.05 }, { text: '乙方盖章：____', y: 0.7, h: 0.05 }] };
  assert.deepEqual(duplicatePhotoEdges([page(terms), mixed]), []);
  assert.deepEqual(inspectPhotoDuplicates([page(terms), mixed]), [
    { first: 1, second: 2, removable: false, reason: 'signature' },
  ]);
});

test('仅部分条款重复标记为 partial，不进入可移除列表', () => {
  const common = shared + '实习单位应当为每位实习生提供必要的岗位培训。';
  const a = page(common + '甲方应按约定安排到岗时间并记录每天工作经过，不得随意变更岗位地点和工作内容。');
  const b = page(common + '乙方应按时提交实习报告并配合学校完成考核，返校之前须办妥全部资料交接手续。');
  assert.deepEqual(duplicatePhotoEdges([a, b]), []);
  assert.deepEqual(inspectPhotoDuplicates([a, b]), [{ first: 1, second: 2, removable: false, reason: 'partial' }]);
});

test('强重复对不受两条提示上限影响', () => {
  assert.deepEqual(duplicatePhotoEdges(Array(4).fill(page(terms))), [
    { first: 1, second: 2 }, { first: 2, second: 3 }, { first: 3, second: 4 },
  ]);
});

test('短页、纯签章页和空白页不提示，混合签章页保留正文和实际照片序号', () => {
  const blank = { blocks: [] };
  const sign = { ...page(signatures.repeat(3)), meta: { kind: 'signature' } };
  for (const item of [page(shared), sign, blank]) assert.deepEqual(detectPhotoOverlap([item, item]), []);
  const mixed = { ...page(terms), meta: { kind: 'signature' } };
  assert.equal(detectPhotoOverlap([mixed, mixed]).length, 1);
  assert.match(detectPhotoOverlap([blank, page(terms), page(terms)])[0], /第 2、3 张/);
});

test('混合签章页连续三条重复，即使其他正文不同也提示拍摄重叠', () => {
  const extra = '各方分别保管材料原件并按规定完成备案。申请变更需书面提出并留存凭证。相关事项由项目负责人另行书面通知。';
  const issues = detectPhotoOverlap([page(other + terms), { ...page(signatures + terms + extra), meta: { kind: 'signature' } }]);
  assert.equal(issues.length, 1);
  assert.match(issues[0], /第 1、2 张.*拍摄重叠/);
});

const repeated = shared + '实习单位应当为每位实习生提供必要的岗位培训。';
const penalty = '提前解除协议应支付违约金¥50,000元。';
const mismatch = '提前解除协议应支付违约金450,000元。';

test('共享两条长句时提示重复条款金额识别不一致，保留金额原貌', () => {
  const issues = detectPhotoAmountConflicts([page(repeated + penalty), page(repeated + mismatch)]);
  assert.deepEqual(photoAmountConflicts([page(repeated + penalty), page(repeated + mismatch)]), [
    { first: 1, second: 2, kind: 'repeat', message: issues[0] },
  ]);
  assert.deepEqual(issues, ['第 1、2 张照片重复条款的金额识别不一致（¥50,000 / 450,000），请核对原图']);
});

test('重复条款金额相同，货币符号和千分位不同不提示', () => {
  assert.deepEqual(detectPhotoAmountConflicts([page(repeated + penalty), page(repeated + penalty.replace('¥50,000', '50000'))]), []);
});

test('仅共享一条长句，即使同句金额不同也不提示', () => {
  assert.deepEqual(detectPhotoAmountConflicts([page(terms + penalty), page(shared + other + mismatch)]), []);
});

test('不同句子的不同金额不提示', () => {
  assert.deepEqual(detectPhotoAmountConflicts([page(repeated + penalty), page(repeated + '实习期间按约定支付岗位报酬450,000元。')]), []);
});

test('连续四张相同照片最多提示前两对', () => {
  const issues = detectPhotoOverlap(Array(4).fill(page(terms)));
  assert.equal(issues.length, 2);
  assert.match(issues[0], /第 1、2 张/);
  assert.match(issues[1], /第 2、3 张/);
});

test('单页和非相邻重复不提示，包括中间短页或空页', () => {
  assert.deepEqual(detectPhotoOverlap([page(terms)]), []);
  for (const between of [page(other), page('签字页'), { blocks: [] }]) {
    assert.deepEqual(detectPhotoOverlap([page(terms), between, page(terms)]), []);
  }
});

test('提取页码优先看底部，其次查正文，无页码返回 undefined', () => {
  assert.equal(extractPhotoPageNumber(page('见第 9 页', '第 1 页')), 1);
  assert.equal(extractPhotoPageNumber(page('第 9 页')), 9);
  assert.equal(extractPhotoPageNumber(page('合同条款')), undefined);
});

test('按页码排序保留原对象和原数组顺序', () => {
  const pages = Object.freeze(['5', '3', '1'].map((footer, id) => ({ id, ...page('条款', footer) })));
  const sorted = sortPagesByPageNumber(pages);
  assert.deepEqual(sorted.map(extractPhotoPageNumber), [1, 3, 5]);
  assert.equal(sorted[0], pages[2]);
  assert.deepEqual(pages.map(extractPhotoPageNumber), [5, 3, 1]);
});

test('页码缺失或重复不可自动排序', () => {
  assert.equal(sortPagesByPageNumber([page('', '5'), page('条款'), page('', '1')]), null);
  assert.equal(sortPagesByPageNumber([page('', '5'), page('第 5 页'), page('', '1')]), null);
});

test('页码齐全时返回排序结果且不提示原因', () => {
  const { sorted, reason } = pageSortStatus(['5', '3', '1'].map(n => page('正文', n)));
  assert.deepEqual(sorted.map(extractPhotoPageNumber), [1, 3, 5]);
  assert.equal(reason, '');
});

test('优先列出全部缺少页码的照片张号', () => {
  const pages = ['1', '', '3', '3', ''].map(n => page('正文', n));
  assert.deepEqual(pageSortStatus(pages), { sorted: null, reason: '缺少页码：第 2、5 张，无法仅按页码自动排序' });
});

test('重复页码同时列出首次和后续照片的张号', () => {
  const pages = ['1', '2', '4', '3', '5', '4'].map(n => page('正文', n));
  assert.deepEqual(pageSortStatus(pages), { sorted: null, reason: '页码重复：第 3、6 张，无法仅按页码自动排序' });
});

test('章节辅助排序将说明、目录和名词解释依次放在正文前，不改动输入', () => {
  const pages = Object.freeze(['正文1', '目录', '正文2', '说明', '名词解释'].map(text => page(text)));
  const sorted = suggestPhotoOrder(pages);
  assert.deepEqual(sorted, [pages[3], pages[1], pages[4], pages[0], pages[2]]);
  assert.equal(sorted[0], pages[3]);
});

test('章节已排好时返回顺序一致的新数组，同类章节保持相对顺序', () => {
  const pages = ['填写说明', '使用说明', '目录', '释义', '术语定义', '名词术语解释', '术语', '术语解释', '正文'].map(text => page(text));
  const sorted = suggestPhotoOrder(pages);
  assert.notEqual(sorted, pages);
  assert.deepEqual(sorted, pages);
});

test('只认首个非空块的短首行，不把正文跨块拼成标题', () => {
  const split = page('甲'.repeat(22) + '目', ' 录');
  const heading = page(' ', '目 录\n一、基本信息');
  assert.equal(classifyPhotoPages([heading])[0].label, '目录');
  for (const item of [split, page('说明' + '甲'.repeat(19)), page('说明：请核对。'), page('双方约定。\n目录')]) {
    assert.notEqual(classifyPhotoPages([item])[0].kind, 'front');
  }
});

test('八张无页码材料按前置章节、术语条目、正文和待确认页排序', () => {
  const pages = Object.freeze([
    '第五条 交付。\n第六条 核对。', '名词术语解释\n13.凭证：虚构材料。', '未标明章节的签署记录。',
    '第三条 保管。\n第四条 确认。', '说明', '目录', '第一条 样品。\n第二条 数量。', '名词解释\n12.样品：虚构物品。',
  ].map((text, i) => ({ ...page(text), id: i + 1 })));
  const sorted = suggestPhotoOrder(pages);
  assert.deepEqual(sorted.map(item => item.id), [5, 6, 8, 2, 7, 4, 1, 3]);
  assert.deepEqual(classifyPhotoPages(sorted).map(item => item.label),
    ['说明', '目录', '名词解释', '名词解释', '正文', '正文', '正文', '待确认']);
  assert.deepEqual(detectPhotoOrderIssues(sorted), []);
  assert.deepEqual(suggestPhotoOrder(sorted), sorted);
  assert.equal(sorted[0], pages[4]);
  assert.equal(new Set(sorted).size, pages.length);
});

test('食宿条件后的甲方供宿说明随上一页移动，普通甲方起句不接续', () => {
  const pages = ['第三章 其他。', '第一章 安排\n7.食宿条件', '甲方为丙方提供 4 人间宿舍', '第二章 期限。'].map(t => page(t));
  const result = classifyPhotoPages(pages);
  assert.equal(result[2].kind, 'continuation');
  assert.equal(result[2].key, result[1].key);
  assert.deepEqual(suggestPhotoOrder(pages), [pages[1], pages[2], pages[3], pages[0]]);
  assert.equal(classifyPhotoPages([page('尚待补充'), page('甲方负责核对。')])[1].kind, 'unknown');
});

test('术语前置页识别与顺序提示一致，兼容无标题条款逆序', () => {
  for (const [text, label] of [['名词术语解释', '名词解释'], ['释义', '释义'], ['术语定义', '术语定义']]) {
    const pages = [page('第一条 约定。'), page(text)];
    assert.deepEqual(detectPhotoOrderIssues(pages), ['第 2 张是“' + label + '”，通常应排在合同正文之前']);
    assert.equal(suggestPhotoOrder(pages)[0], pages[1]);
  }
  assert.ok(detectPhotoOrderIssues([page('第12条 交货。'), page('第三条 验收。')]).length);
});

test('章节中文序号、章节词和最小条号决定正文排序，待确认页保持相对顺序', () => {
  const pages = ['未定甲。', '第二十一部分 范围。', '未定乙。', '第十二条 约定。\n第九条 内容。', '二、期限。', '基本信息'].map(t => page(t));
  const classified = classifyPhotoPages(pages);
  assert.deepEqual(classified.filter(x => x.kind === 'body').map(x => x.key), [21000, 1009, 2000, 1000]);
  assert.equal(classified[5].label, '正文 · 基本信息');
  assert.deepEqual(suggestPhotoOrder(pages), [pages[5], pages[3], pages[4], pages[1], pages[0], pages[2]]);
});

test('连续续页不被同号章节打断，缺少条目编号的前置页保留槽位', () => {
  const pages = ['第二章 开头未完', '接续文字', '接续结束。', '第二章 另一节。', '释义\n13.乙。', '释义', '释义\n12.甲。'].map(t => page(t));
  assert.deepEqual(classifyPhotoPages(pages).slice(1, 3).map(x => x.kind), ['continuation', 'continuation']);
  assert.deepEqual(suggestPhotoOrder(pages), [pages[6], pages[5], pages[4], ...pages.slice(0, 4)]);
});

test('正文缺页码或页码重复时保留正文原相对顺序', () => {
  for (const footer of ['', '1']) {
    const pages = [page('正文甲', '5'), page('释义'), page('正文乙', footer), page('正文丙', '1')];
    assert.deepEqual(suggestPhotoOrder(pages), [pages[1], pages[0], pages[2], pages[3]]);
  }
});

test('底部页码优先于正文引用，三种递增页码均正常', () => {
  assert.deepEqual(detectPhotoOrderIssues([page('见第 9 页', '第 1 页'), page('条款', '— 2 –'), page('附录', '3')]), []);
});

test('逆序 5、3、1 最多两条且不重复', () => {
  const issues = detectPhotoOrderIssues([page('第5页'), page('', '- 3 -'), page('', '1')]);
  assert.equal(issues.length, 2);
  assert.equal(new Set(issues).size, 2);
  assert.equal(issues[0], '第 1 张页码为 5，排在第 2 张（页码 3）之前，顺序可能不一致');
});

test('无页码、非底部纯数字及相同页码不提示', () => {
  assert.deepEqual(detectPhotoOrderIssues([page('甲方'), page('乙方')]), []);
  assert.deepEqual(detectPhotoOrderIssues([page('99'), page('', '2'), page('第 2 页')]), []);
});

test('正文后的目录、说明等前置章节使用原始照片张号', () => {
  for (const heading of ['目录', '说明', '使用说明', '填写说明', '名词解释']) {
    const issues = detectPhotoOrderIssues([page('甲方 第一条'), { blocks: [] }, page(heading.split('').join(' ') + '\n约定')]);
    assert.deepEqual(issues, ['第 3 张是“' + heading + '”，通常应排在合同正文之前']);
  }
});

test('第一张是说明，或前面没有正文时不提示', () => {
  assert.deepEqual(detectPhotoOrderIssues([page('说明'), page('目录'), page('第一条')]), []);
});

test('正文中途出现说明不当作前置章节', () => {
  assert.deepEqual(detectPhotoOrderIssues([page('出租人'), page('双方书面确定协议期限及相关费用。说明：以下另附')]), []);
});

test('缺页占位不参与比对，逆序与前置章节合计最多三条', () => {
  const pages = [page('用人单位', '5'), { blocks: [] }, page('目录', '3'), page('说明', '1')];
  const issues = detectPhotoOrderIssues(pages);
  assert.equal(issues.length, 3);
  assert.match(issues[0], /第 1 张.*第 3 张/);
  assert.match(issues[2], /第 3 张是“目录”/);
});

const home = '岗位实习协议\n甲方：虚构学校\n乙方：示例单位。';
const withMeta = (text, kind, extra = {}) => ({ ...page(text), meta: { kind, ...extra } });

test('八张无页码照片跨页推断术语续页和协议首页，排序后两种复查都通过', () => {
  const pages = ['第三条 保管。', '13.凭证：指示例材料。', '目录', home, '说明', '第一条 范围。', '封面',
    '名词术语解释\n12.收据：指示例票据。'].map(t => page(t));
  const sorted = suggestPhotoOrder(pages);
  assert.deepEqual(sorted, [6, 4, 2, 7, 1, 3, 5, 0].map(i => pages[i]));
  assert.deepEqual(classifyPhotoPages(sorted).map(x => x.label),
    ['封面', '说明', '目录', '名词解释', '名词解释', '协议首页', '正文', '正文']);
  assert.deepEqual(detectPhotoOrderIssues(sorted), []);
  assert.deepEqual(auditPhotoOrder(sorted), []);
  assert.deepEqual(suggestPhotoOrder(sorted), sorted);
});

test('协议首页即使紧跟未完句或被标记为续页，仍排正文前', () => {
  for (const title of [home, '保障性租赁住房合同\n出租人：示例甲\n承租人：示例乙']) {
    const pages = [page('第二条 这是未完'), withMeta(title, 'body', { continuesPrevious: true })];
    assert.equal(classifyPhotoPages(pages)[1].kind, 'home');
    assert.deepEqual(detectPhotoOrderIssues(pages), ['第 2 张是协议首页，通常应排在合同正文之前']);
    assert.deepEqual(auditPhotoOrder(pages), detectPhotoOrderIssues(pages));
    assert.equal(suggestPhotoOrder(pages)[0], pages[1]);
  }
});

test('整页元数据补充无标题术语和章节，附件签章后保留待确认页相对顺序', () => {
  const pages = [
    withMeta('未分类甲。', 'unknown'), withMeta('签署处。', 'signature'), withMeta('附表。', 'attachment'),
    withMeta('须知。', 'front'), withMeta('词条续。', 'terms'), withMeta('示例文件', 'cover'),
    withMeta('本节内容。', 'body', { section: '三、乙方权利与义务' }), withMeta('索引。', 'front', { section: '目录' }),
    withMeta('未分类乙。', 'unknown'), withMeta('第一条 范围。', 'unknown'),
  ];
  const sorted = suggestPhotoOrder(pages);
  assert.deepEqual(sorted, [5, 3, 7, 4, 9, 6, 2, 1, 0, 8].map(i => pages[i]));
  assert.deepEqual(classifyPhotoPages(sorted).map(x => x.key), [5, 10, 20, 30, 1001, 3000, 90, 100, Infinity, Infinity]);
  assert.deepEqual(auditPhotoOrder(sorted), ['第 9、10 张无法判断章节，请人工确认']);
  assert.match(detectPhotoOrderIssues([pages[9], pages[3]])[0], /说明/);
});

test('无标题术语需要同批佐证，报酬、正文条款和章节不能当成术语', () => {
  const term = page('13.凭证：指示例票据。');
  assert.equal(classifyPhotoPages([term])[0].kind, 'body');
  for (const text of ['6.实习报酬：3000元/月。', '第一条 约定。\n6.凭证：指示例。', '一、范围\n6.凭证：即示例。', '6.协议解除：包括以下情形。']) {
    const pages = [page('名词解释\n12.样本：即示例。'), page(text), term];
    assert.equal(classifyPhotoPages(pages)[1].kind, 'body');
    assert.deepEqual(auditPhotoOrder(pages), ['名词解释页被正文隔开，请核对第 1、3 张']);
    assert.match(detectPhotoOrderIssues(pages)[0], /名词解释/);
  }
});

test('续页标记不能覆盖明确章节、完句和普通甲方起句', () => {
  const classify = (end, start) => classifyPhotoPages([page(end), withMeta(start, 'body', { continuesPrevious: true })])[1].kind;
  assert.equal(classify('第一条 提供', '相关材料。'), 'continuation');
  assert.equal(classify('第一条 应在', '第一时间交付。'), 'continuation');
  assert.equal(classifyPhotoPages([page('第一条 应在'), withMeta('收到后交付。', 'body')])[1].kind, 'continuation');
  assert.equal(classify('第一条 提供。', '相关材料。'), 'body');
  assert.equal(classify('第一条 提供', '甲方另行保管。'), 'body');
  assert.equal(classify('第一条 提供', '第二条 核对。'), 'body');
});

test('页面装饰页码仅在页脚和正文都缺失时使用', () => {
  const meta = { number: 3 };
  assert.equal(extractPhotoPageNumber({ ...page('见第 9 页', '第 1 页'), meta }), 1);
  assert.equal(extractPhotoPageNumber({ ...page('见第 9 页'), meta }), 9);
  assert.equal(extractPhotoPageNumber({ ...page('材料。'), meta }), 3);
});

test('按印刷页码排序后仍检查正文与协议首页冲突', () => {
  const pages = [withMeta(home, 'body', { number: 2 }), withMeta('第一条 条款。', 'body', { number: 1 })];
  const { sorted } = pageSortStatus(pages);
  assert.deepEqual(auditPhotoOrder(sorted), ['第 2 张是协议首页，通常应排在合同正文之前']);
  assert.deepEqual(detectPhotoOrderIssues(sorted), auditPhotoOrder(sorted));
});

test('大条号的正文也排在附件与签章之前', () => {
  const pages = [withMeta('签章处。', 'signature'), withMeta('附表。', 'attachment'), page('第九十九条 验收。')];
  assert.deepEqual(suggestPhotoOrder(pages), [pages[2], pages[1], pages[0]]);
});

test('超过 80 字的行首标题仍按章节名归序，句中引用不抢占标题', () => {
  const first = page('请参见二、甲方权利与义务。'.repeat(10) + '\n一、基本信息');
  const second = page('二、甲方权利与义务');
  assert.deepEqual(suggestPhotoOrder([second, first]), [first, second]);
  assert.equal(classifyPhotoPages([page('三、基本信息')])[0].key, 1000);
});

test('按整批最小章节起始条号归章，不受拍摄顺序和目录条号影响', () => {
  const pages = ['第二章 范围\n第五条 交付。', '第二条 费用。', '第一章 约定\n第一条 名称。'].map(t => page(t));
  assert.deepEqual(suggestPhotoOrder(pages), [...pages].reverse());
  assert.deepEqual(classifyPhotoPages([page('目录\n第三章\n第一条'), ...pages]).map(x => x.key), [20, 2005, 1002, 1001]);
  assert.equal(classifyPhotoPages([...pages, page('第六条 期限。')]).at(-1).key, 2006);
});

test('同页首标题决定主章，各标题独立取条号，续页随主章移动', () => {
  const pages = ['第六条 约定。', '第一章 期限\n第三条 范围。\n第一条 起点。\n二、甲方权利与义务\n第五条 提供',
    '相关证明。', '第二条 期限。'].map(t => page(t));
  assert.deepEqual(classifyPhotoPages(pages).map(x => x.key), [2006, 1001, 1001, 1002]);
  assert.deepEqual(suggestPhotoOrder(pages), [pages[1], pages[2], pages[3], pages[0]]);
});

test('只有列表号时按最小条目排在正文后', () => {
  const pages = [page('7.核对。\n3.归档。'), page('第三章 约定。'), page('1.说明。')];
  assert.deepEqual(classifyPhotoPages(pages).map(x => x.key), [999003, 3000, 999001]);
  assert.deepEqual(suggestPhotoOrder(pages), [pages[1], pages[2], pages[0]]);
});

test('附件章节排在第九十九条后、签章前', () => {
  const pages = [withMeta('签名。', 'signature'), page('八、附件\n第一条 附表。'), page('第九十九条 交付。')];
  assert.deepEqual(classifyPhotoPages(pages).map(x => x.tail), [2, 1, 0]);
  assert.deepEqual(suggestPhotoOrder(pages), [pages[2], pages[1], pages[0]]);
});

test('独立复查按原张号提示逆序，调序后消失，页码齐全时不做正文复查', () => {
  const pages = [page('二、甲方权利与义务\n应交付'), page('相关材料。'), page('一、基本信息')];
  for (const check of [detectPhotoOrderIssues, auditPhotoOrder]) {
    assert.deepEqual(check(pages), ['正文第 1、3 张的章节或条款顺序可能相反，请核对']);
    assert.deepEqual(check(suggestPhotoOrder(pages)), []);
    assert.deepEqual(check([page('第二章', '1'), page('第一章', '2')]), []);
    assert.equal(check([4, 3, 2, 1].map(n => page('第' + n + '条'))).length, 2);
  }
});

test('签章页首行的孤立金额与前页不符时提示实际张号和两个金额', () => {
  const last = { ...page('（450,000.00）。', signatures), meta: { kind: 'signature' } };
  const pages = [page(shared), page(other), page(terms), page(terms, '违约金伍万元整（¥50,000.00）。'), last];
  assert.deepEqual(photoAmountConflicts(pages), [
    { first: 4, second: 5, kind: 'boundary', message: detectPhotoAmountConflicts(pages)[0] },
  ]);
  assert.deepEqual(detectPhotoAmountConflicts(pages), [
    '第 4、5 张照片跨页金额识别不一致（¥50,000.00 / 450,000.00），请核对原图',
  ]);
});

test('普通条款、非金额页首、等值金额和前页无金额不报跨页冲突', () => {
  for (const head of ['另付押金2000元。', '同意录用。', '2026.12', '510101200001010000', '（50,000.00）。']) {
    assert.deepEqual(detectPhotoAmountConflicts([page(terms, '¥50,000.00'), page(head, signatures)]), []);
  }
  assert.deepEqual(detectPhotoAmountConflicts([page('5万元'), page('50,000.00元')]), []);
  assert.deepEqual(detectPhotoAmountConflicts([page(terms), page('（450,000.00）。')]), []);
});
