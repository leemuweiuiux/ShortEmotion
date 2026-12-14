// 一次性探查 v2（2026-12-14）：只测交易所官网，不再调用 Wind（v1 时 Wind Key 正被限流）。
import fs from "node:fs";

const out = [];
const log = (title, value) => {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  out.push(`\n===== ${title} =====\n${text}`);
  console.log(`\n===== ${title} =====\n${text.slice(0, 3000)}`);
};
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, referer) {
  await sleep(800);
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, ...(referer ? { Referer: referer } : {}) }, signal: AbortSignal.timeout(20_000) });
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get("content-type") || "";
    const text = /gbk|gb2312/i.test(ct) ? new TextDecoder("gbk").decode(buf) : buf.toString("utf8");
    return { status: res.status, ct, bytes: buf.length, text };
  } catch (e) { return { status: 0, ct: "", bytes: 0, text: String(e) }; }
}

// ── 深交所：首批 9 只主动 ETF（158901 起）──
const szCodes = Array.from({ length: 12 }, (_, i) => String(158901 + i));
const summary = [];
for (const code of szCodes) {
  const r = await get(`https://reportdocs.static.szse.cn/files/text/etf/ETF${code}20261214.txt`);
  const name = (r.text.match(/基金名称：\s*(\S+)/) || [])[1] || "";
  const type = (r.text.match(/基金类型：\s*(\S+)/) || [])[1] || "";
  const count = (r.text.match(/全部申购赎回组合证券只数：\s*(\S+)/) || [])[1] || "";
  summary.push({ code, status: r.status, bytes: r.bytes, name, type, count });
  if (code === "158901" && r.status === 200) log("SZ 158901 20261214 全文", r.text);
}
log("SZ 主动ETF 今日清单汇总", summary);
const prev = await get("https://reportdocs.static.szse.cn/files/text/etf/ETF15890120261211.txt");
log("SZ 158901 20261211（用来比对前后两日）", prev.status === 200 ? prev.text : `${prev.status} ${prev.text.slice(0, 300)}`);

// ── 上交所：找出清单的数据接口 ──
const page = await get("https://www.sse.com.cn/disclosure/fund/etflist/");
const scripts = [...page.text.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
log("SSE 列表页 script", scripts);
const inline = [...page.text.matchAll(/(query\.sse\.com\.cn[^"'\s]*|sqlId=[A-Z0-9_]+|etf[A-Za-z]*\.do[^"'\s]*|detail\.shtml[^"'\s]*)/gi)].map((m) => m[1]);
log("SSE 列表页内嵌接口线索", [...new Set(inline)]);
const hits = {};
for (const src of scripts) {
  const url = src.startsWith("http") ? src : src.startsWith("//") ? `https:${src}` : `https://www.sse.com.cn${src}`;
  if (!/sse\.com\.cn/.test(url)) continue;
  const js = await get(url, "https://www.sse.com.cn/");
  const found = [...js.text.matchAll(/(query\.sse\.com\.cn[^"'\s]*|sqlId["']?\s*[:=]\s*["'][A-Z0-9_]+|[A-Za-z]*[Ee][Tt][Ff][A-Za-z]*\.do[^"'\s]*|etfDownload[^"'\s]*)/g)].map((m) => m[1]);
  if (found.length) hits[url] = [...new Set(found)].slice(0, 30);
}
log("SSE JS 中的接口线索", hits);

// 常见候选（不确定，逐一看状态）
for (const url of [
  "https://query.sse.com.cn/etfDownload/downloadETF2Bulletin.do?etfType=087&fundid1=581010",
  "https://query.sse.com.cn/etfDownload/downloadETF2Bulletin.do?fundid1=581010",
  "https://www.sse.com.cn/disclosure/fund/etflist/detail.shtml?fundid=581010"
]) {
  const r = await get(url, "https://www.sse.com.cn/disclosure/fund/etflist/");
  log(`SSE 候选 ${url} → ${r.status} ${r.ct} ${r.bytes}B`, r.text.slice(0, 1500));
}

fs.mkdirSync("probe-output", { recursive: true });
fs.writeFileSync("probe-output/active-etf-pcf.txt", out.join("\n"));
