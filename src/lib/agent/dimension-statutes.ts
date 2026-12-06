import type { ReviewDimensionName } from './plan-rules';

const dimensionStatutes: Record<ReviewDimensionName, readonly string[]> = {
  // 三方协议
  主体与签署效力: ['civil-465', 'civil-502', 'civil-495', 'civil-496'],
  服务期与违约金: ['labor-contract-22', 'labor-contract-25', 'labor-dispute-ii-12', 'civil-585', 'civil-584', 'civil-495'],
  岗位薪酬与试用期: ['labor-contract-17', 'labor-contract-19', 'labor-contract-reg-15', 'civil-470'],
  户口档案与报到: ['civil-509', 'civil-470', 'civil-510', 'civil-511'],
  解除权与条件: ['civil-562', 'civil-563', 'civil-497', 'civil-590'],
  竞业限制与保密: ['labor-contract-23', 'labor-contract-24', 'labor-dispute-ii-13', 'labor-dispute-i-36', 'civil-509'],
  违约救济与争议: ['civil-577', 'civil-584', 'civil-497', 'civil-procedure-35', 'labor-arbitration-5'],

  // 实习协议
  实习性质与三方主体: ['internship-14', 'civil-464', 'civil-465'],
  报酬与工时: ['internship-17', 'internship-18', 'civil-470', 'civil-509', 'civil-510'],
  安全与保险: ['internship-35', 'civil-506', 'civil-577', 'civil-584'],
  成果与知识产权归属: ['copyright-10', 'copyright-18', 'copyright-19', 'patent-6', 'civil-465'],
  保密与竞业: ['civil-6', 'civil-509', 'labor-contract-23', 'labor-contract-24', 'labor-dispute-ii-13', 'labor-dispute-i-36'],
  解除与终止: ['civil-562', 'civil-563', 'civil-497', 'civil-509'],
  违约责任与争议解决: ['civil-577', 'civil-584', 'civil-585', 'civil-497', 'civil-procedure-35', 'labor-arbitration-5'],

  // 租房合同
  主体与房屋权属: ['housing-lease-9', 'civil-465', 'civil-708', 'civil-725'],
  租期与续租: ['civil-705', 'civil-707', 'civil-730', 'civil-734'],
  租金与调整机制: ['civil-721', 'civil-543', 'civil-510', 'civil-511'],
  押金与退还: ['housing-lease-10', 'civil-710', 'civil-714', 'civil-509'],
  维修与费用分担: ['civil-712', 'civil-713', 'civil-708', 'civil-710', 'civil-714', 'civil-511'],
  转租与使用限制: ['civil-709', 'civil-715', 'civil-716', 'civil-718', 'civil-719'],
  提前解约与违约责任: ['housing-lease-12', 'civil-562', 'civil-563', 'civil-585', 'civil-722', 'civil-731'],
};

export function pickDimensionStatutes(dimensionName: ReviewDimensionName): readonly string[] {
  return dimensionStatutes[dimensionName];
}
