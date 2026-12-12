// 关注预测 v2「强势综合分」离线回测：node scripts/watchlist/backtest-strength.mjs universe.json
// universe.json 由 fetch-universe.mjs 产出（关注股 + 申万二级行业成交额前 8 + 行业指数）。
import { readFileSync } from "node:fs";
import { strengthFeatures, strengthScores, pickStrength } from "../../supabase/functions/exp-watchlist-daily/strength.js";

const U = JSON.parse(readFileSync(process.argv[2], "utf8"));
const sectorOf = new Map();
for (const [code, info] of Object.entries(U.industry)) if (info.sw) sectorOf.set(code, { code: info.sw, name: info.swName });
for (const [sw, list] of Object.entries(U.swPeers)) for (const p of list) if (!sectorOf.has(p.code)) sectorOf.set(p.code, { code: sw, name: U.swNames[sw] });
const codes = Object.keys(U.stocks).filter((c) => sectorOf.has(c));
const names = new Map(codes.map((c) => [c, U.stocks[c].name]));
const days = U.benchmark.map((b) => b.day);
const fwd = (bars, day) => { const i = bars.findIndex((b) => b.day === day); const a = bars[i + 1], b = bars[i + 2];
  return a && b && days.indexOf(a.day) === days.indexOf(day) + 1 && days.indexOf(b.day) === days.indexOf(day) + 2 && a.high !== a.low ? (b.close / a.open - 1) * 100 : null; };
let seed = 7; const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pools = Array.from({ length: 150 }, () => { const s = new Set(); while (s.size < 10) s.add(codes[Math.floor(rand() * codes.length)]); return [...s]; });
const acc = { main: [], recommend: [], avoid: [], random: [] };
for (const day of days.filter((d) => d >= "2026-04-17" && d <= "2026-12-09")) {
  const feats = new Map();
  for (const c of codes) feats.set(c, strengthFeatures(U.stocks[c].bars.filter((b) => b.day <= day), U.swBars[sectorOf.get(c).code]?.filter((b) => b.day <= day), day));
  const scores = strengthScores(feats);
  const out = new Map(codes.map((c) => [c, fwd(U.stocks[c].bars, day)]));
  for (const pool of pools) {
    const p = pickStrength(pool, scores, { sectorOf, names });
    if (!p) continue;
    for (const role of ["main", "recommend", "avoid"]) { const r = p[role] && out.get(p[role].code); if (r != null) acc[role].push(r); }
    const any = pool.filter((c) => out.get(c) != null); if (any.length) acc.random.push(out.get(any[Math.floor(rand() * any.length)]));
  }
}
for (const [role, list] of Object.entries(acc)) {
  const hit = list.filter((r) => (role === "avoid" ? r < 0 : r > 0)).length / list.length * 100;
  console.log(role, "n", list.length, "命中", hit.toFixed(1) + "%", "平均", (list.reduce((s, r) => s + r, 0) / list.length).toFixed(2));
}
