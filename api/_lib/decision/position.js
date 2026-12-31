// 总仓位只有一个出处：决策总览的综合判断。各分页只说明偏多还是偏空；短线情绪的打法也以它为上限。
export const POSITIONS = {
  offensive: { range: "6-8 成", label: "进攻" },
  neutral: { range: "5 成", label: "中性" },
  defensive: { range: "3-5 成", label: "防守" }
};
export const positionOf = (stance) => (POSITIONS[stance] ? { stance, ...POSITIONS[stance] } : null);
