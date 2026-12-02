# 签约前 3 分钟 · Codex 执行方案

> 这是一份自包含的项目执行文档。把它整份交给 Codex，它就能从零开始把这个项目做出来。
> 如果你只交出一段话，交第一节的「开工指令」。

---

## 给 AI 的开工指令

> 你要参与开发一个叫「签约前 3 分钟」的合同风险审查 Web 应用。本文档是唯一的项目约定，请通读全文后再动手。
>
> 工作方式：从第九节的任务卡里，按 T 编号顺序执行。**一次只做一张卡**，做完后按该卡的「验收」清单逐条自检，把自检结果告诉我，等我确认后再进入下一张卡。
>
> 不要一次性实现多个任务，不要引入本文档「禁止事项」里列出的任何依赖，不要修改「数据契约」里的类型定义（除非我要求）。
>
> 现在先读完全文，然后用一句话复述你对这个项目核心目标的理解，再开始执行 T0.1。

---

## 一、这是什么

**签约前 3 分钟**：用户上传一份合同 PDF（三方协议 / 实习协议 / 租房合同），系统先给出审查计划，再逐条指出风险。**每条结论必须能定位回原文的字符区间**，用户可以对任意结论提出异议，AI 要么补充证据维持，要么当场撤回。

技术亮点只有三个，其余全是常规工程：

1. **字符级坐标溯源** —— 结论 → 原文 bbox，误差不超过 4px
2. **结论可撤销** —— 状态机 + 审计日志，AI 会认错
3. **无依据不下结论** —— cited-or-abstain，检索不到就拒答

## 二、唯一判断标准

改动任何代码前，先问一句：

> **它有没有让「结论 → 原文坐标」这条链路更可靠？**

如果没有，就先别做。这个项目不缺功能，缺的是这条链路的精度。

## 三、技术栈（已锁定，不要替换）

| 用途 | 选型 | 说明 |
|---|---|---|
| 框架 | Next.js 14 App Router | 不要用 Pages Router |
| 语言 | TypeScript strict | 不允许 any |
| 样式 | Tailwind CSS | 不用任何 UI 组件库 |
| 状态 | Zustand | 不要用 Redux / Context 堆叠 |
| PDF | pdfjs-dist **3.11.174** | 锁定此版本，4.x 是纯 ESM 会踩坑 |
| 校验 | Zod | 所有 LLM 输出必须过 schema |
| 模型 | DeepSeek（OpenAI 兼容） | 通过 `lib/llm/client.ts` 统一出口 |
| 检索 | 内存数组 + BM25 简化版 | **不引入向量数据库** |

## 四、目录结构

```
src/
  app/
    page.tsx                 上传首页
    review/page.tsx          审查主界面
    api/plan/route.ts        生成审查计划
    api/review/route.ts      执行审查（流式 NDJSON）
    api/challenge/route.ts   复核一条结论
    api/health/route.ts      健康检查
  components/
    upload/DropZone.tsx
    doc/PdfViewer.tsx
    doc/HighlightLayer.tsx
    panel/PlanTree.tsx
    panel/RiskCard.tsx
    panel/RiskList.tsx
    log/AuditDrawer.tsx
  lib/
    pdf/extract.ts           PDF → DocIndex
    pdf/locate.ts            文本 → bbox（反向定位）
    llm/client.ts            LLM 唯一出口
    llm/schema.ts            Zod schema
    llm/ndjson.ts            NDJSON 流解析
    agent/planner.ts         计划生成
    agent/reviewer.ts        单维度审查
    agent/prompts.ts         三份 system prompt
    rag/statutes.ts          法条检索
    store/review.ts          Zustand store
    types.ts                 全部共享类型
  data/
    statutes.json            法条库（300 条）
    mock-risks.ts            开发期假数据
public/
  pdf.worker.min.js          pdfjs worker（必须本地化）
scripts/
  evaluate.ts                评测脚本
docs/
  EXECUTION.md               任务清单
  eval-report.md             评测报告
```

## 五、数据契约（唯一真相来源）

所有模块之间传数据只能用以下类型。定义写在 `src/lib/types.ts`。

```ts
export type Rect = { page: number; x: number; y: number; w: number; h: number };

export type TextBlock = {
  id: string;
  str: string;
  page: number;
  rect: Rect;
  charStart: number;
  charEnd: number;
};

export type DocIndex = {
  fileName: string;
  pageCount: number;
  fullText: string;
  blocks: TextBlock[];
};

export type ContractType = 'tripartite' | 'internship' | 'lease';

export type DimensionStatus = 'pending' | 'running' | 'done' | 'skipped';

export type Dimension = {
  id: string;
  name: string;
  reason: string;
  status: DimensionStatus;
};

export type ReviewPlan = {
  contractType: ContractType;
  dimensions: Dimension[];
};

export type RiskLevel = 'high' | 'medium' | 'info';

export type RiskStatus = 'proposed' | 'challenged' | 'upheld' | 'retracted';

export type Statute = {
  code: string;
  article: string;
  text: string;
};

export type RiskItem = {
  id: string;
  dimensionId: string;
  level: RiskLevel;
  title: string;
  quote: string;
  quoteRange: { start: number; end: number } | null;
  statute: Statute | null;
  issue: string;
  advice: string;
  confidence: 'high' | 'medium' | 'low';
  status: RiskStatus;
};

export type AuditEntry = {
  id: string;
  at: number;
  type: 'tool' | 'risk' | 'challenge' | 'retract' | 'uphold' | 'system';
  message: string;
};
```

## 六、编码约定

- 组件超过 200 行必须拆；一个文件只做一件事
- 所有 LLM 调用必须经过 `lib/llm/client.ts`，禁止组件里直接 fetch
- 所有 API 返回统一结构 `{ ok: boolean; data?: T; error?: string }`，不允许裸 throw
- 注释只写「为什么这么做」，不写「这行在干什么」
- 中文文案统一使用全角标点，代码内字符串用半角

## 七、禁止事项

以下任何一条都会让项目在 26 天内做不完：

- ❌ 引入 shadcn / antd / MUI / Chakra
- ❌ 引入 LangChain / LangGraph / AutoGen
- ❌ 引入向量数据库（pgvector / Chroma / Pinecone）
- ❌ 在客户端代码里出现 API Key
- ❌ 自研流式 JSON 解析器（用 NDJSON，见第八节）
- ❌ 为了视觉效果牺牲可测试性

## 八、两个必须遵守的技术决定

### 1. 流式输出用 NDJSON，不用 streamObject

模型每行输出一个完整 JSON 对象，前端逐行 `JSON.parse`。理由：不需要增量解析器，出错只丢一行，不会整段崩。

```
{"type":"plan","data":{...}}
{"type":"risk","data":{...}}
{"type":"risk","data":{...}}
{"type":"done"}
```

解析规则：按 `\n` 切分，**忽略解析失败的行**（记录但不中断），遇到 `done` 结束。

### 2. pdfjs 的 worker 必须本地化

```ts
// 安装依赖时把 node_modules/pdfjs-dist/build/pdf.worker.min.js
// 复制到 public/pdf.worker.min.js
pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js';
```

指向 CDN 在部分校园网会失败，导致整个 PDF 渲染瘫掉。

---

## 九、26 天任务卡

### 使用方式

1. 一次只做一张卡，不要并行
2. 做完按「验收」逐条自检，结果告诉我
3. 我确认后才进入下一张
4. 任何一天的任务超过预算 1.5 倍还没完成，就砍功能，不要砍验收

### 阶段总览

| 阶段 | 日期 | 目标 | 关键判据 |
|---|---|---|---|
| P0 脚手架 | D1 | 能跑起来一个空壳 | `npm run dev` 无报错 |
| P1 核心链路 | D2–D5 | PDF 文字能精确框出来 | 随便一句话框得准 |
| P2 AI 能力 | D6–D12 | 计划 + 审查跑通 | 一份合同出 3 条以上结论 |
| P3 交互闭环 | D13–D15 | 质疑能撤回 | 撤回有日志 |
| P4 工程化 | D16–D19 | 能公网访问 | 部署成功且不白屏 |
| P5 材料 | D20–D26 | 视频 / 文档 / 提交 | 12.26 完成 |

---

## P0 · 脚手架（D1）

### T0.1 初始化项目

**目标**：一个干净的 Next.js 14 + TS + Tailwind 项目，依赖锁定。

**给 Codex：**

> 初始化 Next.js 14 App Router + TypeScript + Tailwind 项目。
> 依赖只装这些：`pdfjs-dist@3.11.174`、`zod`、`zustand`、`openai`（DeepSeek 走 OpenAI 兼容接口）。
> 配置 `tsconfig.json` 开启 `strict`、`noUncheckedIndexedAccess`、路径别名 `@/*` → `src/*`。
> 在 `package.json` 加一个 postinstall 脚本，把 `node_modules/pdfjs-dist/build/pdf.worker.min.js` 复制到 `public/`。
> 创建 `.env.example`，只写 `DEEPSEEK_API_KEY=` 和 `DEEPSEEK_BASE_URL=https://api.deepseek.com`。
> 创建 `src/lib/types.ts`，把第五节的数据契约原样写入。
> 不要装任何 UI 库、图标库、动画库。

**验收：**
- [ ] `npm run dev` 启动无警告
- [ ] `src/lib/types.ts` 能通过 `tsc --noEmit`
- [ ] `public/pdf.worker.min.js` 存在
- [ ] `.env.example` 里没有真实 key

---

### T0.2 设计系统与基础布局

**目标**：定死颜色、间距、字号，后面所有组件直接取用，不再讨论样式。

**给 Codex：**

> 在 `tailwind.config.ts` 里扩展颜色：
> primary `#534AB7`、primary-dark `#3C3489`、primary-light `#EEEDFE`；
> risk-high `#A32D2D` / `#FCEBEB`、risk-medium `#854F0B` / `#FAEEDA`、risk-info `#5F5E5A` / `#F1EFE8`；
> success `#0F6E56` / `#E1F5EE`；页面底色 `#F6F5F1`，卡片 `#FFFFFF`，边框 `#E5E3DC`。
> 字号：正文 14px，辅助 12px，标题 16–20px，行高 1.6。
> 圆角统一 8px / 12px 两档，不用其它值。
> 创建 `src/app/layout.tsx`，只放全局字体和底色，不要导航栏。

**验收：**
- [ ] 所有颜色都在 tailwind config 里，组件里没有硬编码色值
- [ ] 无外部字体请求（避免校园网加载失败）

---

### T0.3 上传页与文件入口

**目标**：首页能把 PDF 读进内存并跳到审查页。

**给 Codex：**

> 实现 `src/app/page.tsx`：一张居中的上传卡片，支持点击选择和拖拽，只接受 `application/pdf`。
> 选中文件后，用 `File.arrayBuffer()` 读入，存进 Zustand store（`src/lib/store/review.ts`）的 `fileBuffer` 字段，然后 `router.push('/review')`。
> 页面上写一行隐私说明：「文件在你的浏览器内解析，合同原文不会上传」。
> 底部放三个示例合同入口（暂时只做 UI）。
> 注意：不要把 File 对象存进 Zustand（不可序列化），只存 ArrayBuffer。

**验收：**
- [ ] 拖入 PDF 能跳到 `/review`
- [ ] 刷新审查页时没有文件，会引导回首页而不是白屏

---

## P1 · 核心链路（D2–D5）

> **这一阶段是整个项目的命门。** 做不通，后面全部作废。四天内必须完成，超时就砍功能，不许延长。

### T1.1 PDF 渲染组件

**给 Codex：**

> 实现 `src/components/doc/PdfViewer.tsx`。
> 输入 `fileBuffer: ArrayBuffer`，用 pdfjs-dist 逐页渲染到 canvas。
> 容器宽度自适应：`scale = clamp(containerWidth / baseViewport.width, 0.9, 2)`。
> 每页包在 `div.page` 里，`position: relative`，canvas 绝对定位在左上角。
> 只渲染前 12 页（超出部分提示"仅预览前 12 页"），避免大文件卡死。
> 暴露 ref 方法 `scrollToPage(page: number)`。
> 加载中显示骨架，失败显示明确错误文案而不是空白。

**验收：**
- [ ] 10 页 PDF 滚动流畅无卡顿
- [ ] 窗口 resize 后重新渲染，文字不错位
- [ ] 损坏的 PDF 会显示错误提示

---

### T1.2 文字层坐标提取（最核心）

**给 Codex：**

> 实现 `src/lib/pdf/extract.ts`，导出 `extractDocIndex(buffer: ArrayBuffer, scale: number): Promise<DocIndex>`。
>
> 逐页执行：
> ```ts
> const page = await pdf.getPage(n);
> const vp = page.getViewport({ scale });
> const tc = await page.getTextContent();
> for (const item of tc.items) {
>   if (!('str' in item) || !item.str) continue;
>   const m = pdfjsLib.Util.transform(vp.transform, item.transform);
>   const fontH = Math.hypot(m[2], m[3]);
>   const x = m[4];
>   const y = m[5] - fontH;
>   const w = item.width * scale;
> }
> ```
> `m[4]` 是左边界，`m[5]` 是基线（所以要减 fontH 才是顶部）。
> 跳过 `str` 为空的 item。
> 同时累加 `fullText`，每个 block 记录 `charStart` / `charEnd`；**页与页之间补一个 `\n`**。
> 这一层只返回纯数据，不要碰 DOM。
>
> 注意 `scale` 必须和 PdfViewer 渲染时用的完全一致，否则高亮会偏。把 scale 存进 store。

**验收：**
- [ ] 提取出的 block 数与 PDF 实际文字块量级一致（不是 0，也不是每个字一块）
- [ ] `fullText` 拼接后读起来连贯，没有莫名其妙的换行
- [ ] 同一个文件提取两次，结果完全一致

---

### T1.3 高亮层与视觉对齐

**给 Codex：**

> 实现 `src/components/doc/HighlightLayer.tsx`。
> 接收 `blocks: TextBlock[]`，在每页上方渲染绝对定位的透明 div，位置和尺寸取 `block.rect`。
> 默认 `background: transparent`，hover 时 `rgba(83,74,183,.14)`。
> 接收 `activeRange: {start,end} | null`，落在区间内的 block 标为 `.active`，背景 `#FAC775`。
> 点击任意 block 触发 `onBlockClick(block)`。
> 层要盖在 canvas 之上，但不能挡住滚动。

**验收：**
- [ ] 高亮框和 canvas 上的文字**严丝合缝**（放大到 200% 看，偏差不超过 4px）
- [ ] 如果偏了，先检查 scale 是否一致，不要用 CSS transform 硬凑

---

### T1.4 反向定位（文本 → bbox）

**给 Codex：**

> 实现 `src/lib/pdf/locate.ts`，导出 `locateQuote(doc: DocIndex, quote: string): {start:number; end:number} | null`。
> 采用四级降级，前一级失败才走下一级：
> 1. `fullText.indexOf(quote)` 精确匹配
> 2. 去掉双方所有空白字符后匹配，再映射回原位置（维护 `compactIndex: number[]`）
> 3. 取 quote 前 70% 做前缀匹配
> 4. 取 quote 中间 20 个字符做锚点匹配，向两侧扩展到 quote 长度
> 全部失败返回 `null`，**不要返回近似值**。
> 函数必须是纯函数，不许有副作用。

**验收：**
- [ ] 从 PDF 里随便复制一句话粘进去，能定位
- [ ] 故意改掉一个标点，仍然能定位（走第 2 或 3 级）
- [ ] 拿一段不存在的话，返回 null 而不是随机位置

---

### T1.5 MOCK 端到端跑通

**目标**：不接模型，用假数据把「上传 → 渲染 → 出卡片 → 高亮」整条链路跑一遍。

**给 Codex：**

> 在 `src/data/mock-risks.ts` 里手写 3 条 RiskItem，quote 字段必须是**真实从测试 PDF 里复制出来的原句**。
> 在 `/review` 页挂一个临时按钮「用假数据跑一遍」，点击后：
> 3 条卡片依次（间隔 400ms）出现在右侧列表；每条出现时调用 `locateQuote` 得到 range，触发左侧高亮并滚动。
> 这个按钮只在 `process.env.NODE_ENV === 'development'` 下显示。

**验收：**
- [ ] 点按钮，右侧出三条卡片，左侧对应句子同步标黄
- [ ] 整个过程无 console 报错
- [ ] 这一步过了，才算 D5 的演示会能开

---

## P2 · AI 能力（D6–D12）

### T2.1 LLM 客户端

**给 Codex：**

> 实现 `src/lib/llm/client.ts`，导出两个函数：
> `chat(messages, opts): Promise<string>` 和 `chatStream(messages, opts): AsyncIterable<string>`。
> 用 `openai` SDK，`baseURL` 读 `DEEPSEEK_BASE_URL`，模型名 `deepseek-chat`。
> 默认 `temperature: 0`，计划生成时加 `response_format: { type: 'json_object' }`。
> 内置重试：失败重试 2 次，间隔 800ms，仍失败抛 `LLMError`。
> 所有调用打日志（模型、token 数、耗时），开关读 `DEBUG_LLM`。
> 这是全项目唯一的 LLM 出口，其它文件不许直接 import openai。

**验收：**
- [ ] 断开网络时抛出明确错误，被上层捕获后页面不崩
- [ ] 日志里能看到 token 消耗

---

### T2.2 Schema 与提示词

**给 Codex：**

> 在 `src/lib/llm/schema.ts` 用 Zod 定义 `RiskSchema` 和 `PlanSchema`，字段严格对应第五节。
> `quote` 必须约束为「从原文中原样截取的连续片段，不得改写标点」，并在 prompt 里重复强调三次。
> 在 `src/lib/agent/prompts.ts` 写三份 system prompt：planner、reviewer、challenger。
> reviewer 的 prompt 必须包含以下硬约束，逐条写明：
> - 只输出原文中真实存在的内容，禁止推测未写明的事项
> - 若找不到对应法条，`statute` 置 null，`confidence` 置 low，`level` 最高只能是 info
> - 不要给"建议咨询律师"这类空话
> 禁止在 prompt 里写"你是一位资深律师"这类角色扮演，无用且增加幻觉。

**验收：**
- [ ] 用 20 份样例跑一次，schema 校验通过率 > 90%
- [ ] 抽 5 条 quote 用 locateQuote 测，至少 4 条能定位

---

### T2.3 NDJSON 流式协议

**给 Codex：**

> 按第八节第 1 条实现 `src/lib/llm/ndjson.ts`，导出 `parseNdjsonStream(stream): AsyncIterable<Event>`。
> 按 `\n` 切分，忽略解析失败的行（记录但不中断），遇到 `done` 结束。

**验收：**
- [ ] 人为在流中插入一行坏 JSON，后续事件仍能正常接收

---

### T2.4 计划生成 API

**给 Codex：**

> 实现 `POST /api/plan`，入参 `{ fullText: string, contractType?: ContractType }`。
> 先判断合同类型（不传时由模型判断），再生成 5 个审查维度。
> 维度必须覆盖：主体与效力、期限与试用期、报酬与服务期、竞业与保密、争议与附随。
> 每个维度要有 `reason` 字段，一句话说明"为什么要查这一项"——这个字段会显示在界面上，是 Agent 有规划能力的证据。
> 返回 `ReviewPlan`。

**验收：**
- [ ] 三方协议和租房合同生成出的维度**不同**（租房不该出现"试用期"）
- [ ] 每个维度都有 reason

---

### T2.5 审查执行 API

**给 Codex：**

> 实现 `POST /api/review`，入参 `{ fullText, contractType, dimension }`，其中 `dimension` 包含名称和理由。
> 将 `fullText` 原样传入 reviewer prompt，仅在超过 8,000 字时截断，让模型结合合同前后条款审查指定维度。
> 审查正文条款的实质风险，排除填写完整性、空白栏、签章状态和仅涉及表述、格式或联系方式核实的事项。调用模型返回 JSON，校验后每个维度最多保留 2 条 `RiskDraft`。没有风险时，审查结果的 `note` 简述该维度的检查结果。
> 接口用 NDJSON 逐行发送 `risk` 事件，失败时发送 `error` 事件，最后发送 `done`。
> 批量请求传入 `{ fullText, contractType, dimensions }`，其中 `dimensions` 为计划生成的五个维度，含 `id`、`name` 和 `reason`。汇总时，只有 `quoteRange` 的交集超过较短引用的 85%，且 `title` 指向同一个法律问题，才合并并保留等级更高的一条。同级保留问题描述更具体的一条。按 high、medium、info 排序并最多发送 8 条。

**验收：**
- [ ] 单个维度响应时间 < 15s
- [ ] 未发现问题时，审查结果含 `note`，接口只发送 `done`

---

### T2.6 法条库与检索

**给 Codex：**

> 把 300 条法条整理进 `src/data/statutes.json`，结构 `{id, code, article, text, tags}`，覆盖《劳动合同法》《民法典》合同编、《消费者权益保护法》。
> 实现 `src/lib/rag/statutes.ts`：`searchStatutes(query, topK=4): Statute[]`。
> 检索用 BM25 简化版（词频 + IDF），**不要引入 embedding**，300 条规模关键词检索足够且更快。
> 检索不到时返回空数组，调用方必须处理空结果。

**验收：**
- [ ] 输入"违约金"，能返回劳动合同法第 22、25 条
- [ ] 输入"押金"，能返回租赁相关条款
- [ ] 输入"量子力学"，返回空数组而不是随便凑

---

### T2.7 quote 定位容错与降级

**给 Codex：**

> 在审查链路中接入 `locateQuote`：拿到 RiskItem 后立刻定位。
> 定位成功则写入 `quoteRange` 并展示「查看原文」按钮。
> 定位失败则 `quoteRange = null`，卡片上**隐藏「查看原文」按钮**，并在标题下方显示一行灰色小字「该结论未能精确定位到原文，请人工核对」。
> **绝对不允许**为了"看起来有高亮"而用模糊位置凑数。

**验收：**
- [ ] 定位失败的卡片没有「查看原文」按钮
- [ ] 页面上不存在"框偏了"的高亮

---

## P3 · 交互闭环（D13–D15）

### T3.1 风险卡片与流式列表

**给 Codex：**

> 实现 `RiskCard.tsx`：等级徽章（高危/提示/说明）、标题、原文引用块、依据法条、问题、建议、置信度、两个操作按钮。
> 不同等级用左侧 3px 竖线区分颜色。
> 实现 `RiskList.tsx`：接收流式事件，卡片逐条淡入（`translateY(-10px)` → 0，450ms）。
> 卡片点击 → 高亮左侧原文并滚动居中，卡片加 `.active` 边框。

**验收：**
- [ ] 卡片流入时列表不跳动
- [ ] 点击卡片，左侧滚动到正确位置

---

### T3.2 质疑与撤回（差异化核心）

**给 Codex：**

> 实现 `POST /api/challenge`，入参 `{ riskItem, userReason, fullText }`。
> 重新检索法条，构造 challenger prompt：原结论 + 用户理由 + 新检索到的法条，要求输出 `{decision:'uphold'|'retract', reason:string, newStatute?:Statute}`。
> 前端流程：
> 1. 点「我不认同」→ 弹出输入框 + 三个快捷理由
> 2. 提交 → 卡片盖半透明遮罩，显示「正在复核这条结论…」
> 3. 结果回来：
>    - retract → 卡片变灰、标题加删除线、盖「已修正」印章，底部替换为「结论已撤回 · 仅保留建议」
>    - uphold → 置信度升级，追加"已复核 · 证据已补充"，并展示新增法条
> 4. 两种情况都写入审计日志
> `reason` 必须来自模型，不许前端拼模板——AI 认错时要说出"我错在哪"。

**验收：**
- [ ] 撤回后卡片视觉明显变化，印章轻微旋转（-3.5deg）
- [ ] 撤回文案具体到条款，不是"已撤回"三个字
- [ ] 同一条结论不能重复驳回

---

### T3.3 审计日志

**给 Codex：**

> 实现 `AuditDrawer.tsx`，底部可折叠抽屉，默认收起只显示条数。
> 记录：工具调用、结论产出、用户质疑、复核结果，带时分秒。
> 不同类型用不同颜色：撤回红色、维持绿色、普通灰色。
> 数据结构用 `AuditEntry`，存在 Zustand 里。

**验收：**
- [ ] 完整跑一遍后日志有 8 条以上
- [ ] 日志顺序与操作顺序一致

---

### T3.4 三类合同适配

**给 Codex：**

> 在 planner 里按 `contractType` 裁剪维度：
> 三方协议 —— 加「户口与档案」，去掉「租金与押金」
> 实习协议 —— 加「实习报酬与工时」，弱化「竞业」
> 租房合同 —— 换成「押金与退还」「租金调整」「维修责任」「提前解约」
> 类型未识别时给用户一个手动选择的下拉框。

**验收：**
- [ ] 三种合同跑出来的维度组合明显不同
- [ ] 识别错误时用户能手动改

---

## P4 · 工程化（D16–D19）

### T4.1 性能

**给 Codex：**

> 页面分割：`/review` 用 `dynamic(() => import(...), { ssr: false })`。
> PDF 超过 12 页启用虚拟滚动，只渲染视口内 ±2 页。
> 首屏加载预算 1.5s（4G 网络），用 Lighthouse 验证。
> 所有图标内联 SVG，不引外部资源。

**验收：**
- [ ] Lighthouse Performance > 80
- [ ] 20 页 PDF 滚动不卡

---

### T4.2 降级与错误边界

**给 Codex：**

> 每个 route 外包 `ErrorBoundary`，出错显示"这一步失败了，可以重试"而不是白屏。
> LLM 超时（>30s）→ 显示重试按钮，保留已产出的卡片。
> 检索为空 → 结论降级为 info 级并标注"未找到明确法条依据"。
> 断网检测 → 顶部横幅提示。

**验收：**
- [ ] 手动断网，页面不白屏
- [ ] 刷新后已完成的审查结果不丢失（存 localStorage）

---

### T4.3 部署

**给 Codex：**

> 部署到 Vercel，环境变量配 `DEEPSEEK_API_KEY`。
> 加 `/api/health` 健康检查，返回 `{ok:true}`。
> URL 带 `?demo=1` 时预载示例合同。
> README 写清：本地启动、环境变量、部署步骤、演示地址。

**验收：**
- [ ] 公网地址能打开，能上传能出结果
- [ ] 手机 4G 网络能访问

---

## P5 · 材料（D20–D26）

### T5.1 评测脚本

**给 Codex：**

> 写 `scripts/evaluate.ts`：读 `data/eval/*.json`（每份含 groundTruth 风险点数组），跑完整链路，输出召回率、误报率、拒答率、平均耗时。
> 结果写入 `docs/eval-report.md`，含一张混淆矩阵。

**验收：**
- [ ] 30 份合同能一键跑完
- [ ] 报告里有具体数字，不是"效果良好"

### T5.2 材料收尾

| 日期 | 事项 |
|---|---|
| D20–D21 | 20 位同学可用性测试，留录像 |
| D22–D23 | 技术文档 30 页 |
| D24–D25 | 演示视频 6:30 |
| D26 | 彩排三遍、材料终检、提交 |
| D27 | 缓冲日，只处理突发，不改内容 |

---

## 十、三条红线

1. **D5 之前必须端到端跑通**（哪怕只有一条假数据）。跑不通就砍功能，不许延。
2. **任何一条高亮框位置不准，当天必须修。** 这是作品的脸面，评委会放大看。
3. **不许在 D24 之后写功能代码。** 最后三天只做材料和修 bug。

## 十一、每天怎么跟 AI 协作

- **早会 10 分钟**：昨天做完什么、今天做哪张卡、卡在哪
- **中午**：跑一次 `npm run build`，构建挂了当天必须修
- **晚上**：一次 commit，写清做了什么
- **周三 / 周六**：全链路回归一遍，不允许"这几天先攒着"

**提交粒度**：一个任务一次 commit。26 天后这份 Git 历史本身就是评分材料，官方明确要求"体现真实开发过程"。

---

*文档结束。开始执行 T0.1。*
