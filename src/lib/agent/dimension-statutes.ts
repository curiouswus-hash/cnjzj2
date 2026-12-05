const dimensionRules: ReadonlyArray<readonly [RegExp, readonly number[]]> = [
  // 三方协议
  [/主体|资格|基本信息/u, [464, 465, 470]],
  [/生效|备案|签章/u, [502, 496, 506]],
  [/违约金|服务期|报酬/u, [585, 584, 577, 495]],
  [/户口|档案|报到/u, [511, 510, 470]],
  [/解除|争议|终止/u, [562, 563, 497, 590]],

  // 租房合同
  [/权属|转租|出租资格/u, [716, 718, 719, 725]],
  [/押金|保证金|退还/u, [585, 586, 714]],
  [/租金|涨租|调整/u, [721, 722, 543]],
  [/维修|修缮|损坏/u, [712, 713, 708]],
  [/提前解约|退租/u, [562, 563, 730, 731]],

  // 实习协议
  [/性质|主体|身份/u, [464, 465, 495]],
  [/报酬|工时|加班/u, [509, 470, 510]],
  [/安全|保险|意外/u, [506, 577, 584]],
  [/成果|归属|保密/u, [509, 510]],
  [/解除|终止|违约/u, [562, 563, 577, 585]],
];

export function pickDimensionStatutes(dimensionName: string): string[] {
  const articles = new Set<number>();
  for (const [pattern, matches] of dimensionRules) {
    if (pattern.test(dimensionName)) {
      for (const article of matches) articles.add(article);
    }
  }
  return [...articles].map((article) => `civil-${article}`);
}
