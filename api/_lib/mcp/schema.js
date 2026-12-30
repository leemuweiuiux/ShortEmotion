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
  asOf: str("更新时间（北京时间）"),
  timezone: str("时区"),
  sourceUrl: str("看板网址"),
  points: obj({ charged: int("本次扣的积分"), balance: int("扣分后的剩余积分") }, "本次扣分（只有收费工具才有）")
};

/** 个股（代码、名称、涨跌幅）。 */
export const stockShape = { code: str("标准代码，例如 600519.SH"), name: str("名称"), changePct: num("涨跌幅（%）") };

/** 精简 JSON Schema 的写法（含义不变）：可为 null 的字段合并成 type 数组，省去默认值。 */
export function compact(node) {
  if (Array.isArray(node)) return node.map(compact);
  if (!node || typeof node !== "object") return node;
  const { anyOf, ...rest } = node;
  if (anyOf?.length === 2 && anyOf[1].type === "null" && Object.keys(anyOf[1]).length === 1 && typeof anyOf[0].type === "string") {
    return compact({ ...rest, ...anyOf[0], type: [anyOf[0].type, "null"] });
  }
  // 不限类型的字段本来就可以是 null，不必再写一次
  if (anyOf?.length === 2 && anyOf[1].type === "null" && Object.keys(anyOf[0]).every((key) => key === "description")) return { ...rest, ...anyOf[0] };
  const out = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, key === "properties" ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, compact(item)])) : compact(value)]));
  if (out.additionalProperties && typeof out.additionalProperties === "object" && !Object.keys(out.additionalProperties).length) delete out.additionalProperties;
  return out;
}

/** 同一个工具里，同名同说明的字段只在第一次出现时写说明（例如资金流向的五个榜单字段相同）。 */
function dedupe(node, seen = new Set()) {
  if (!node || typeof node !== "object") return node;
  for (const [name, item] of Object.entries(node.properties || {})) {
    const key = `${name}|${item.description}`;
    if (item.description && seen.has(key)) delete item.description;
    else seen.add(key);
    dedupe(item, seen);
  }
  dedupe(node.items, seen);
  return node;
}

/** 给 tools/list 用的格式：检查规则与原本相同，只是 JSON Schema 写得更短，让整份工具清单保持在 50KB 以内。 */
export function wireSchema(schema) {
  const standard = schema["~standard"];
  const convert = (io) => (options) => { const { $schema, ...json } = standard.jsonSchema[io](options); return dedupe(compact(json)); };
  return { "~standard": { version: 1, vendor: standard.vendor, validate: (value) => standard.validate(value), jsonSchema: { input: convert("input"), output: convert("output") } } };
}
