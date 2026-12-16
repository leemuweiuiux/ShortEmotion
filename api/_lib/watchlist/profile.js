// 关注页「关联板块」（2026-12-16）：申万二级行业 + 概念板块。每只股票两次 Wind 调用，结果存在用户自己的关注记录里，30 天更新一次。
import { callWindTool } from "../short-emotion/wind-client.js";
import { conceptNamesFromValue } from "../short-emotion/engine.js";

export const PROFILE_TTL_DAYS = 30;
const MAX_CONCEPTS = 12;
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());

function rows(payload) {
  const value = payload?.data?.data ?? payload?.data ?? payload;
  const tables = (Array.isArray(value) ? value : [value]).filter((t) => t?.columns && Array.isArray(t.rows));
  return tables.flatMap((t) => t.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c.name, r[i]]))));
}

export function industryFrom(payload) {
  for (const row of rows(payload)) {
    const key = Object.keys(row).find((k) => /二级行业/.test(k) && !/代码/.test(k));
    const name = key && String(row[key] || "").replace(/\(申万\)|（申万）|Ⅱ$|II$/g, "").trim();
    if (name) return name;
  }
  return null;
}

export function conceptsFrom(payload) {
  const names = rows(payload).flatMap((row) => conceptNamesFromValue(row["所属概念板块"])).map((name) => name.replace(/概念$/, ""));
  return [...new Set(names)].slice(0, MAX_CONCEPTS);
}

/** 两项都取不到时返回 null（可能是 Wind 暂时失败，不写入，下次再取）。 */
export async function fetchProfile(code, { call = callWindTool, timeoutMs = 9_000 } = {}) {
  const [industry, concepts] = await Promise.allSettled([
    call("stock_data", "get_stock_basicinfo", { question: `${code}所属申万二级行业名称` }, { timeoutMs }).then(industryFrom),
    call("analytics_data", "get_financial_data", { question: `${code}所属概念板块` }, { timeoutMs }).then(conceptsFrom)
  ]);
  const value = {
    industry: industry.status === "fulfilled" ? industry.value : null,
    concepts: concepts.status === "fulfilled" ? concepts.value : []
  };
  return value.industry || value.concepts.length ? { ...value, checked: today() } : null;
}

/** 取不到时也记一笔（隔天再试），避免每次打开关注页都重复调用 Wind。 */
export const emptyProfile = () => ({ industry: null, concepts: [], checked: today(), empty: true });

export function profileStale(profile, day = today()) {
  if (!profile?.checked) return true;
  return (Date.parse(day) - Date.parse(profile.checked)) / 86_400_000 >= (profile.empty ? 1 : PROFILE_TTL_DAYS);
}
