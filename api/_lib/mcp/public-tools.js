// Market Emotion MCP 服务：从工具注册表（registry.js）建立全部工具，并在同一层处理——
//   鉴权：own 范围的工具必须带 Key（数据库按 Key 判断是谁，参数里没有用户 ID）；
//   计费：读取已发布结果免费；收费工具通过 charge() 扣分，工具返回错误时统一退回；
//   回传：附上本次扣分与剩余积分，并先按 outputSchema 自检，不符时退回积分并返回错误（避免扣了分却拿不到结果）。
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { SITE } from "../news/render.js";
import { readResource } from "../short-emotion/service.js";
import { getStore } from "../short-emotion/store.js";
import { authConfig } from "../session.js";
import { accountKey, chargeKey, refundKey } from "./keys.js";
import { defaultReaders } from "./board-tools.js";
import { defaultStockServices } from "./stock-tools.js";
import { hasCard, toolMeta, cardResource, pickWidget } from "./cards/index.js";
import { wireSchema } from "./schema.js";
import { TOOLS, SERVER, PRICES, annotations, priceText } from "./registry.js";

export { PRICES };

const unavailable = (message, code = "data_unavailable") => ({
  isError: true,
  content: [{ type: "text", text: message }],
  structuredContent: { code, message }
});
const toolOutput = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });

const INSTRUCTIONS = "Market Emotion 提供 A 股短线情绪、各看板（涨停情绪、题材异动、资金流向、宽基 ETF、全球联动、QDII 温度计、金价、题材二波、事件、宏观、决策、主动 ETF）、个股分析、关注与每日预测、每日看点。内容与网站看板一致，不提供看板以外的原始行情数据。"
  + "计费：读取已发布的结果免费；深度分析与主动触发数据更新收费（见各工具说明），余额不足返回 insufficient_points，可用 get_account 查询余额与价格表。"
  + "回答时一律优先用 Market Emotion 的看板、小组件与看板页面呈现：先从工具里找合适的看板，不要自己另外画图表、表格或网页；确实没有合适的看板时才自行整理，并说明那部分不是 Market Emotion 的看板。"
  + "用户问看板类问题时，用 build_dashboard 按需求挑选看板与小组件，生成一个看板页面。"
  + "支持卡片的客户端会自动把结果显示为卡片：用户只问看板的某一部分时用 widget 参数只取那个小组件；卡片显示后只需说重点与判断，不要把卡片里的数字再列一遍。"
  + "回答时注明 asOf 与 sourceUrl；只有 snapshotType 为 close 时才可称为收盘结果。工具会随网站看板增加，以 tools/list 为准；加入或移除关注前先向用户确认。"
  + `文档：${SERVER.docs}；接入说明：${SERVER.skill}`;

const defaultPoints = () => {
  const config = authConfig();
  return {
    charge: (key, tool, cost) => chargeKey(config, key, tool, cost),
    refund: (key, ledgerId) => refundKey(config, key, ledgerId),
    account: (key) => accountKey(config, key)
  };
};

export function createPublicMcp({ site = SITE, store = () => getStore("cn"), readEmotion = () => readResource("emotion", "cn"), points = defaultPoints(), boardReaders = defaultReaders, stockServices = null, tools = TOOLS } = {}) {
  const services = stockServices || defaultStockServices();
  return createMcpHandler((ctx) => {
    const key = ctx?.authInfo?.token || null;
    const server = new McpServer({ name: SERVER.name, title: SERVER.title, version: SERVER.version, websiteUrl: `${site}/ai` }, { instructions: INSTRUCTIONS });

    for (const tool of tools) {
      if (hasCard(tool.name)) {
        const card = cardResource(tool.name);
        server.registerResource(card.name, card.uri, card.config, card.read);
      }
      server.registerTool(tool.name, {
        title: tool.title,
        description: `${tool.description}${priceText(tool)}`,
        inputSchema: wireSchema(z.strictObject(tool.input)),
        outputSchema: wireSchema(tool.output),
        annotations: annotations(tool),
        ...(hasCard(tool.name) ? { _meta: toolMeta(tool.name) } : {})
      }, async (input) => {
        if (tool.scope === "own" && !key) return unavailable("需要 MCP Key。", "key_required");
        const charges = [];
        // 扣分：没有 Key（单元测试直接调用）或 0 分时不扣
        const charge = async (cost) => {
          if (!key || !(cost > 0)) return { ok: true, charged: 0 };
          let result;
          try { result = await points.charge(key, tool.name, cost); }
          catch { return { ok: false, reason: "points_unavailable" }; }
          if (result?.ok) charges.push(result);
          return result || { ok: false };
        };
        const insufficient = (result) => {
          if (result?.reason === "insufficient") return unavailable(`积分不足：本次需要 ${result.cost} 积分，剩余 ${result.balance}。可到 ${site}/account 签到或兑换积分。`, "insufficient_points");
          if (result?.reason === "points_unavailable") return unavailable("积分服务暂时不可用，请稍后再试。", "points_unavailable");
          return unavailable("MCP Key 无效或已撤销。", "invalid_key");
        };
        const refundAll = () => Promise.all(charges.filter((item) => item.ledgerId && item.charged > 0)
          .map((item) => points.refund(key, item.ledgerId).catch((error) => console.error("Market Emotion MCP refund failed", tool.name, error?.code))));

        // 固定价格的收费工具：执行前先扣
        if (typeof tool.price === "number" && tool.price > 0) {
          const paid = await charge(tool.price);
          if (!paid.ok) return insufficient(paid);
        }

        const context = { key, site, store, readEmotion, readers: boardReaders, services, points, prices: PRICES, charge, insufficient, toolOutput, unavailable, tools };
        // 看板页面用：调用另一个免费工具，单个看板失败不影响其他看板
        context.call = async (other) => {
          try {
            const part = await other.handler(context)({});
            return part.isError || other.output.safeParse(part.structuredContent).success ? part : unavailable("结果格式异常，请稍后再试。", "output_invalid");
          } catch (error) {
            console.error("Market Emotion MCP panel failed", other.name, error?.code || error?.name);
            return unavailable("暂时无法读取。");
          }
        };
        let result;
        try {
          result = await tool.handler(context)(input);
        } catch (error) {
          console.error("Market Emotion MCP tool failed", tool.name, error?.code || error?.name);
          result = error?.code === "invalid_key" ? unavailable("MCP Key 无效或已撤销。", "invalid_key") : unavailable("暂时无法完成，请稍后再试。");
        }
        if (result.isError) {
          await refundAll();
          return result;
        }
        if (input?.widget) {
          const part = pickWidget(tool.name, result.structuredContent, input.widget);
          result = { ...result, structuredContent: part, content: [{ type: "text", text: JSON.stringify(part) }] };
        }
        if (charges.length) {
          const last = charges.at(-1);
          result.structuredContent = { ...result.structuredContent, points: { charged: charges.reduce((sum, item) => sum + (item.charged || 0), 0), balance: last.balance } };
          result.content = [{ type: "text", text: JSON.stringify(result.structuredContent) }];
        }
        if (tool.output && !tool.output.safeParse(result.structuredContent).success) {
          console.error("Market Emotion MCP output mismatch", tool.name);
          await refundAll();
          return unavailable("结果格式异常，已退回积分，请稍后再试。", "output_invalid");
        }
        return result;
      });
    }
    return server;
  }, { maxRequestBodySize: 16_384, legacy: "stateless" });
}
