// 事件看板 · 登记表（2026-12-01 移植）：管理后台把新闻发现的候选题材登记为跟踪事件。
// 原版存在 kv/event_registry.json，由页面直接 POST 修改；主站改为：
//   管理后台 → /api/admin（校验管理员）→ 手动运行 events.yml（带 op / keyword / indexCode）
//   → scripts/events/refresh.mjs 用本模块改写数据分支的 registry.json，并只为该事件取数建卡。
import { ALL_EVENTS } from "./config.js";

// 候选题材 → 题材指数。Wind 概念指数代码无法按名称可靠检索，只登记已验证过的映射；
// 未覆盖的题材需要管理员登记时填写指数代码。
// 原版「脑机接口」与「人形机器人」都映射到 8841690.WI，必有一个是错的，移植时去掉「脑机接口」，登记时须手填代码。
export const THEME_INDEX_MAP = {
  "创新药": { indexCode: "8841415.WI", indexName: "创新药指数" },
  "半导体设备": { indexCode: "8841246.WI", indexName: "半导体设备指数" },
  "储能": { indexCode: "884036.WI", indexName: "储能指数" },
  "商业航天": { indexCode: "8841681.WI", indexName: "商业航天指数" },
  "低空经济": { indexCode: "8841699.WI", indexName: "低空经济指数" },
  "光模块": { indexCode: "8841258.WI", indexName: "光模块指数" },
  "稀土": { indexCode: "8841298.WI", indexName: "稀土指数" },
  "人形机器人": { indexCode: "8841690.WI", indexName: "人形机器人指数" },
  "数据要素": { indexCode: "8841678.WI", indexName: "数据要素指数" },
  "量子计算": { indexCode: "8841701.WI", indexName: "量子计算指数" },
  "稳定币": { indexCode: "8841712.WI", indexName: "稳定币指数" }
};

const INDEX_CODE = /^[0-9A-Z]{3,12}\.(WI|SH|SZ|CSI|BJ)$/;
export const eventSlug = (keyword) => `news-${String(keyword).replace(/[^一-龥A-Za-z0-9]/g, "")}`;

export function cleanKeyword(value) {
  const text = String(value ?? "").trim();
  return text && text.length <= 20 && /^[一-龥A-Za-z0-9]+$/.test(text) ? text : "";
}
export function cleanIndexCode(value) {
  const code = String(value ?? "").trim().toUpperCase();
  return INDEX_CODE.test(code) ? code : "";
}

export function normalizeRegistry(value) {
  const events = Array.isArray(value?.events) ? value.events.filter((event) => event?.id && event?.indexCode) : [];
  return { events, updatedAt: value?.updatedAt || null };
}

/** 登记一个候选事件。返回 { ok, registry, event } 或 { ok:false, reason }（不改动输入）。 */
export function registerEvent(registryValue, { keyword, indexCode, indexName, type = "chain" }, now = new Date()) {
  const registry = normalizeRegistry(registryValue);
  const theme = cleanKeyword(keyword);
  if (!theme) return { ok: false, reason: "题材名称只能是 20 字以内的中英文或数字" };
  const id = eventSlug(theme);
  if (ALL_EVENTS.some((event) => event.id === id || event.theme === theme) || registry.events.some((event) => event.id === id)) {
    return { ok: false, reason: `「${theme}」已登记为跟踪事件` };
  }
  const mapped = THEME_INDEX_MAP[theme] || {};
  const code = cleanIndexCode(indexCode) || mapped.indexCode || "";
  if (!code) return { ok: false, reason: `「${theme}」缺少题材指数代码，请填写（如 8841246.WI）` };
  const event = {
    id,
    type: type === "tech" ? "tech" : "chain",
    title: theme,
    theme,
    indexCode: code,
    indexName: String(indexName || mapped.indexName || `${theme}指数`).slice(0, 30),
    // 新闻发现的事件没有明确起点，以登记日作为生命周期起点
    startDate: now.toISOString().slice(0, 10),
    windowDays: 180,
    chain: [],
    watch: [],
    source: "news",
    registeredAt: now.toISOString()
  };
  return { ok: true, event, registry: { events: [...registry.events, event], updatedAt: now.toISOString() } };
}

/** 取消登记（只限后台登记的事件；代码里的固定事件不能取消）。 */
export function unregisterEvent(registryValue, id, now = new Date()) {
  const registry = normalizeRegistry(registryValue);
  const events = registry.events.filter((event) => event.id !== id);
  if (events.length === registry.events.length) return { ok: false, reason: "未找到该登记事件" };
  return { ok: true, registry: { events, updatedAt: now.toISOString() } };
}
