// Market Emotion MCP 工具注册表：唯一的事实来源。
// 每个工具在这里宣告：分类、类型（决定是否收费）、数据范围、是否修改数据、价格；
// MCP 服务（public-tools.js）、文档页 /ai/docs、tools.json、server.json、get_account 的价格表都从这里生成。
//
// 计费规则（2026-12-05 与产品确认）：读取已发布的结果免费；深度分析与主动触发数据更新收费。
// 数据范围：public = 所有用户看到同一份已发布结果；own = 只读写 Key 所属用户自己的数据（参数里不允许出现用户 ID）。
import { MARKET_TOOLS } from "./market-tools.js";
import { BOARD_TOOLS, boardEntries } from "./board-tools.js";
import { STOCK_TOOLS, ANALYSIS_COST } from "./stock-tools.js";
import { DASHBOARD_TOOL } from "./dashboard.js";
import { CARDS, PAGE_TOOL, widgetInput } from "./cards/index.js";
import { z } from "zod";

export const SERVER = {
  name: "market-emotion",
  registryName: "com.lfjmwl/market-emotion",
  title: "Market Emotion",
  version: "1.5.1",
  endpoint: "https://www.lfjmwl.com/mcp",
  testEndpoint: "https://exp.lfjmwl.com/mcp",
  website: "https://www.lfjmwl.com/ai",
  docs: "https://www.lfjmwl.com/ai/docs",
  keys: "https://www.lfjmwl.com/account/mcp",
  skill: "https://www.lfjmwl.com/ai/market-emotion/SKILL.md"
};

export const ACCESS = {
  published: { label: "读取已发布结果", paid: false, note: "读取网站已经算好并发布的结果，不产生新的计算。免费。" },
  deep: { label: "深度分析", paid: true, note: "返回个股深度分析等需要额外计算的结果。收费。" },
  refresh: { label: "触发数据更新", paid: true, note: "主动触发取数与重新计算。收费。" }
};

export const SCOPES = {
  public: "所有用户看到同一份已发布的结果",
  own: "只读写这把 Key 所属用户自己的数据"
};

export const CATEGORIES = ["市场", "题材", "个股", "关注", "内容", "账户"];

export const LIMITS = { perKeyPerMinute: 30, perUserPerDay: 1000, keysPerUser: 3, watchlist: 10, analysisPerDay: 10 };

export const ERRORS = [
  { code: "401 key_required", meaning: "没有带 MCP Key", action: `到 ${SERVER.keys} 生成，客户端设置 Authorization: Bearer <Key>` },
  { code: "401 invalid_key", meaning: "Key 无效或已撤销", action: "重新生成 Key" },
  { code: "429 rate_limited", meaning: `每把 Key 每分钟超过 ${LIMITS.perKeyPerMinute} 次`, action: "稍后再试（看 Retry-After）" },
  { code: "429 daily_limit", meaning: `每人每天超过 ${LIMITS.perUserPerDay} 次`, action: "明天再试" },
  { code: "insufficient_points", meaning: "积分不足，工具没有执行", action: "到个人中心签到或兑换积分" },
  { code: "quota_exhausted", meaning: `今天的 ${LIMITS.analysisPerDay} 次个股分析额度已用完（与网站共用）`, action: "明天再试" },
  { code: "no_snapshot", meaning: "该日期或该看板没有已发布的结果（不代表数值为零）", action: "换日期，或等下一次发布" },
  { code: "not_found", meaning: "找不到这只 A 股", action: "改用六位代码或完整名称" },
  { code: "watchlist_full", meaning: `关注列表已满（${LIMITS.watchlist} 只）`, action: "先移除一只" },
  { code: "timeout / analysis_failed / data_unavailable", meaning: "分析或读取失败，已退回积分", action: "稍后再试" }
];

export const CHANGELOG = [
  { version: "1.5.1", date: "2026-12-30", notes: "涨停天梯卡片与网站对齐：补上封板时间、龙头标记与断板提示，首板显示前 12 只。" },
  { version: "1.5.0", date: "2026-12-30", notes: "build_dashboard 回传网页版链接 pageUrl，登录并已连接 MCP 的用户可以打开；单独查询看板时，结果附 nextStep，提醒组装成看板页面。" },
  { version: "1.4.0", date: "2026-12-30", notes: "新增 build_dashboard：按需求把多个看板或小组件组装成一个看板页面，可在支持卡片的客户端里直接显示；Skill 新增看板页面模板。" },
  { version: "1.3.0", date: "2026-12-30", notes: "查询结果可在支持 MCP Apps 的客户端里显示为卡片；看板工具新增 widget 参数，可只看一个小组件；新增宏观、决策、主动 ETF 三个看板。" },
  { version: "1.2.0", date: "2026-12-05", notes: "计费改为：读取已发布结果免费，深度分析与触发更新收费；每个工具提供回传格式（outputSchema）；新增文档页、tools.json 与 server.json。" },
  { version: "1.1.0", date: "2026-12-04", notes: "新增 9 个看板工具与个股工具（个股分析、关注列表、每日预测）。" },
  { version: "1.0.0", date: "2026-12-04", notes: "MCP 必须带个人 Key；情绪分、情绪历史、每日看点、我的积分。" }
];

// 每个工具的类型、范围、是否修改数据、价格（0 = 免费；对象 = 按情况计价）
const META = {
  get_account: { access: "published", scope: "own" },
  get_market_sentiment: { access: "published", scope: "public" },
  get_market_sentiment_history: { access: "published", scope: "public" },
  get_daily_brief: { access: "published", scope: "public" },
  ...Object.fromEntries(BOARD_TOOLS.map((name) => [name, { access: "published", scope: "public" }])),
  [PAGE_TOOL]: { access: "published", scope: "own" },
  resolve_stock: { access: "published", scope: "public" },
  analyze_stock: { access: "deep", scope: "own", openWorld: true, price: { reuse: ANALYSIS_COST.reuse, fresh: ANALYSIS_COST.fresh } },
  get_watchlist: { access: "published", scope: "own" },
  add_to_watchlist: { access: "published", scope: "own", writes: true },
  remove_from_watchlist: { access: "published", scope: "own", writes: true, destructive: true },
  get_watchlist_forecast: { access: "published", scope: "own" }
};

const ORDER = [PAGE_TOOL, "get_account", "get_market_sentiment", "get_market_sentiment_history", "get_daily_brief", ...BOARD_TOOLS,
  "resolve_stock", "analyze_stock", "get_watchlist", "add_to_watchlist", "remove_from_watchlist", "get_watchlist_forecast"];

const definitions = { ...MARKET_TOOLS, ...boardEntries(), ...STOCK_TOOLS, ...DASHBOARD_TOOL };

export const TOOLS = ORDER.map((name) => {
  const meta = META[name], definition = definitions[name], widgets = widgetInput(name);
  const output = !ACCESS[meta.access].paid && definition.output.shape.points ? definition.output.omit({ points: true }) : definition.output; // 免费工具不会扣分
  return { name, ...definition, ...meta, card: CARDS[name] ? { title: CARDS[name].title, widgets: CARDS[name].widgets.map(({ id, title }) => ({ id, title })) } : null,
    input: { ...definition.input, ...widgets },
    output: widgets.widget ? output.extend({ widget: z.string().nullable().optional() }) : output, price: meta.price ?? 0, writes: Boolean(meta.writes), destructive: Boolean(meta.destructive) };
});

/** 价格说明（附在工具说明后面）。 */
export function priceText(tool) {
  if (tool.priceNote) return tool.priceNote;
  if (typeof tool.price === "number" && tool.price > 0) return `每次扣 ${tool.price} 积分，失败自动退回。`;
  return "免费。";
}

/** get_account 回传的价格表。 */
export const PRICES = Object.fromEntries(TOOLS.map((tool) => [tool.name, tool.price]));

/** MCP 工具注解。 */
export function annotations(tool) {
  return {
    readOnlyHint: !tool.writes,
    destructiveHint: tool.destructive,
    idempotentHint: tool.access === "published",
    openWorldHint: Boolean(tool.openWorld)
  };
}
