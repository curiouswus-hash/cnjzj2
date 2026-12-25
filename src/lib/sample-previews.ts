type SamplePreviewItem = {
  title: string;
  meta: string;
  href: string;
  points: string[];
};

export type SamplePreview = {
  title: string;
  description: string;
  note: string;
  confirmLabel: string;
  items: [SamplePreviewItem, SamplePreviewItem];
};

export const promiseSamplePreview: SamplePreview = {
  title: '示例说明',
  description: '两份虚构示例合同。先看要点，再决定是否核对。',
  note: '核对时只发送本机脱敏后的文字，原始 PDF 不上传；示例均为虚构数据。',
  confirmLabel: '载入并核对示例',
  items: [
    {
      title: '三方协议（已签）',
      meta: '四川版 · 4 页 · 虚构数据',
      href: '/samples/tripartite-sichuan.pdf',
      points: [
        '试用期 6 个月，考核合格后转正',
        '服务期 5 年，违约金 5 万元',
        '不承诺落户，户口迁回原籍',
        '报到时间由甲方另行通知',
      ],
    },
    {
      title: '劳动合同（入职时）',
      meta: '固定期限 2 年 · 1 页 · 虚构数据',
      href: '/samples/labor-contract-demo.pdf',
      points: [
        '固定期限 2 年，试用期 6 个月',
        '月工资 6000 元，试用期工资 4800 元',
        '服务期 5 年，违约金 8 万元',
        '依法缴纳社保，未约定落户',
      ],
    },
  ],
};

export const compareSamplePreview: SamplePreview = {
  title: '示例说明',
  description: '两份虚构的岗位实习协议。先看各自写了什么，再对比改动。',
  note: '对比只在本机进行，不上传文件、不调用模型。',
  confirmLabel: '载入并对比示例',
  items: [
    {
      title: '上一版',
      meta: '岗位实习协议 · 1 页 · 8 条',
      href: '/samples/internship.pdf',
      points: [
        '第 2 条：每月实习报酬 3000 元',
        '第 3 条：加班不另付报酬，也不安排补休',
        '第 4 条：为丙方办理覆盖实习期间人身意外的保险',
        '第 7 条：乙方可随时终止协议，无需提前通知',
      ],
    },
    {
      title: '新版',
      meta: '岗位实习协议（改版示例）· 1 页 · 9 条',
      href: '/samples/internship-revised-demo.pdf',
      points: [
        '第 2 条：每月实习报酬 2000 元',
        '第 3 条：加班不另付报酬，也不安排补休（措辞调整）',
        '第 4 条：仅约定安全培训',
        '第 9 条：丙方提前终止应支付违约金 5000 元',
      ],
    },
  ],
};
