export default function LegalScopeNote() {
  return (
    <details className="min-w-0 border-t border-border text-[13px] leading-6 text-risk-info [overflow-wrap:anywhere]">
      <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-primary-dark hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        法律适用范围与免责声明
      </summary>
      <div className="space-y-2 pb-3">
        <p><strong>租房合同</strong>　按《民法典》租赁合同章及适用的《住房租赁条例》核对。保障性住房还需核对国家和地方专门规定。租赁关系不适用劳动合同法。</p>
        <p><strong>三方协议</strong>　毕业生就业协议签订时通常尚未建立劳动关系，按《民法典》及就业政策核对，劳动合同法不直接适用。提前约定试用期、服务期或违约金可能存在条款错位，相关劳动规则仅供后续签订劳动合同时参照。</p>
        <p><strong>实习协议</strong>　职业学校在校生岗位实习按《职业学校学生实习管理规定》和《民法典》核对，原则上不直接适用劳动合同法。名为实习、实际用工的情况需结合事实另行判断。</p>
        <p><strong>计算器</strong>　试用期上限、服务期违约金和加班费按劳动合同法或劳动法规则测算，对上述三类协议仅作参照。逾期租金按约定日费率折算简单年化率。违约金过分高于实际损失时，可按《民法典》第五百八十五条请求法院或仲裁机构适当减少。</p>
        <p className="font-medium">本工具提供风险提示，不构成法律意见。具体权利义务以合同原文和法律规定为准。</p>
      </div>
    </details>
  );
}
