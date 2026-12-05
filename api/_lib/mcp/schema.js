// MCP 回传格式（outputSchema）的小工具：给文档与 Agent 参考，宽松到不会因为数据的小变动而报错——
// 每个字段都可以缺、可以是 null，也允许多出来的字段。
import { z } from "zod";

const soft = (schema) => schema.nullable().optional();

/** 对象：每个字段都可缺、可为 null，允许额外字段。 */
export function obj(shape, description) {
  const fields = Object.fromEntries(Object.entries(shape).map(([key, value]) => [key, soft(value)]));
  const schema = z.looseObject(fields);
  return description ? schema.describe(description) : schema;
}

/** 列表：元素为 obj(shape)。 */
export const list = (shape, description) => {
  const schema = z.array(obj(shape));
  return description ? schema.describe(description) : schema;
};

export const num = (description) => z.number().describe(description);
export const int = (description) => z.number().describe(description); // 不强制整数，避免数据小变动导致报错
export const str = (description) => z.string().describe(description);
export const bool = (description) => z.boolean().describe(description);
export const any = (description) => z.unknown().describe(description);
export const strs = (description) => z.array(z.string()).describe(description);

/** 每个看板结果都会带上的字段。 */
export const common = {
  asOf: str("数据生成时间（北京时间）"),
  timezone: str("时区，固定为 Asia/Shanghai"),
  sourceUrl: str("网站上对应的看板页面"),
  points: obj({ charged: int("本次扣的积分"), balance: int("扣分后的剩余积分") }, "本次扣分（只有收费工具才有）")
};

/** 个股（代码、名称、涨跌幅）。 */
export const stockShape = { code: str("标准代码，例如 600519.SH"), name: str("名称"), changePct: num("涨跌幅（%）") };
