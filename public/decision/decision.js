// A股投资决策看板 /decision（2026-12-15 先上 Exp）：版面照 lfjDashboard「A股投资决策看板_20261215」，视觉用 Market Emotion。
// 读 /api/decision?page=…（数据任务已用原页面逻辑渲染好 HTML，页面不取数、不含判断门槛），放进 #dc-root。
// 子页：总览 /decision、温度、资金、轮动、期权、风险；宏观是 /macro。
import { goLogin, toast } from "/shared/nav-account.js?v=5";
import { failed } from "/shared/skeleton.js";
import { loadImageExporter } from "/shared/export-loader.js?v=2";
import { exportHeader, exportFooter, prepareExportAssets, renderImage, shareOrDownload, showGallery, closeGallery, withTimeout } from "/shared/export-image.js?v=3";

const $ = (id) => document.getElementById(id);
const PAGES = { "": "overview", temperature: "temperature", funds: "funds", rotation: "rotation", options: "options", risk: "risk" };
const TITLES = { overview: "A股投资决策", temperature: "市场温度", funds: "资金流向", rotation: "板块轮动", options: "期权与波动率", risk: "风险预警" };
const page = PAGES[location.pathname.replace(/^\/decision\/?/, "").replace(/\/$/, "")] || "overview";
let meta = null;

for (const link of document.querySelectorAll(".dc-subnav a")) if (link.dataset.page === page) link.setAttribute("aria-current", "page");
// 当前子页在横向导航里居中可见（窄屏「期权」「风险」原本在屏幕外）
{
  const nav = document.querySelector(".dc-subnav");
  const current = nav?.querySelector('[aria-current="page"]');
  if (nav && current) nav.scrollLeft += current.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - current.offsetWidth) / 2;
}
document.querySelector(".nav-title").textContent = TITLES[page];
document.body.dataset.decision = page; // 风险页的颜色规则不同，见 tone.css 第 10 节
document.title = `${TITLES[page]} · Market Emotion`;

function timeLabel(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date).map(({ type, value: v }) => [type, v]));
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
const updatedLabel = () => (timeLabel(meta?.generatedAt) ? `更新 ${timeLabel(meta.generatedAt)}` : "—");

// 数据里的版面是「标题 → 结论 → 依据」三块同样重。这里只调整主次，不改内容：
// 结论放最前并标成本页唯一的主角；总览原来的大标题退为说明，页头的问题并进结论下方。
function arrange(root, position) {
  const verdict = root.querySelector(".verdict-hero, .verdict");
  if (!verdict) return;
  verdict.classList.add("tone-hero");
  const intro = root.querySelector(".hero, .pagehead");
  intro?.before(verdict);
  intro?.classList.add("tone-intro");
  root.querySelector(".hero .kicker")?.remove();
  const gauge = verdict.querySelector(".big, .score");
  if (gauge) {
    gauge.classList.add("tone-ring");
    // 环内只放得下短标签，「市场温度 / 100」去掉满分
    const unit = gauge.querySelector(".u");
    if (unit) unit.textContent = unit.textContent.replace(/\s*\/\s*100\s*$/, "");
    gauge.style.setProperty("--score", Math.max(0, Math.min(100, parseFloat(gauge.textContent) || 0)));
  }
  const title = verdict.querySelector(".h, .concl");
  const heading = document.createElement("h2");
  heading.className = title.className;
  heading.append(...title.childNodes);
  title.replaceWith(heading);
  if (page === "overview" && position?.range) {
    const line = document.createElement("p");
    line.className = "tone-position";
    line.innerHTML = "<span>总仓位</span> <b></b>";
    line.querySelector("b").textContent = position.range;
    heading.after(line);
  }
}

// 依据区只改呈现：决策层补上倾向文字，象限标出当前，长说明默认收起。
const LEANS = { "d-ok": "偏正面", "d-warn": "中性", "d-danger": "偏负面", "d-info": "中性" };
function present(root) {
  for (const stage of root.querySelectorAll(".flow .stage")) {
    const dot = stage.querySelector(".top .dot");
    const lean = Object.keys(LEANS).find((name) => dot?.classList.contains(name));
    if (!lean) continue;
    stage.dataset.lean = lean.slice(2);
    const chip = document.createElement("span");
    chip.className = "lean";
    chip.textContent = LEANS[lean];
    stage.querySelector(".top").append(chip);
  }
  // 情绪分按「逆向买点」上色（冰点算好），与红强绿弱相反；这里改按冷热：冰点绿、过热红
  for (const label of root.querySelectorAll("div")) {
    if (label.children.length || label.textContent.trim() !== "情绪分") continue;
    const score = label.previousElementSibling;
    const swap = /--ok/.test(score?.style.color) ? "var(--down)" : /--danger/.test(score?.style.color) ? "var(--up)" : "";
    if (!swap) continue;
    score.style.color = swap;
    const zone = label.parentElement.nextElementSibling?.firstElementChild;
    if (zone) zone.style.color = swap;
  }
  // 名单里写死成绿色的涨幅改回红色；文字写「中性」的不用强弱色
  for (const cell of root.querySelectorAll("td.down, td.up")) {
    const value = cell.textContent.trim();
    if (/^\+\d/.test(value)) cell.classList.replace("down", "up");
    else if (/^[-−]\d/.test(value)) cell.classList.replace("up", "down");
  }
  const isNeutral = (node) => /^中性/.test(node?.textContent.trim() || "");
  for (const node of root.querySelectorAll('.card .sub span[style*="--danger"], .card .sub span[style*="--ok"]')) if (isNeutral(node)) node.style.color = "var(--warn)";
  for (const layer of root.querySelectorAll(".funnel .lv")) {
    const value = layer.querySelector(".val");
    if (value && [...layer.children].some((node) => node !== value && isNeutral(node))) value.style.color = "var(--warn)";
  }
  for (const grid of root.querySelectorAll(".q4")) {
    const now = grid.parentElement.textContent.match(/当前处于\s*(放量上涨|放量下跌|缩量上涨|缩量下跌)/)?.[1];
    if (now && !grid.querySelector(".on")) [...grid.children].find((cell) => cell.querySelector(".h")?.textContent.trim() === now)?.classList.add("on");
    // 胜率数字已从右上角移到标题下方，说明文字跟着改
    const caption = grid.nextElementSibling;
    if (caption?.firstChild?.nodeType === 3 || caption?.textContent.includes("右上角数字")) caption.innerHTML = caption.innerHTML.replace("右上角数字", "百分比");
    const label = grid.querySelector(".on .h");
    label?.insertAdjacentHTML("beforeend", '<span class="now-tag">当前</span>');
  }
  for (const note of root.querySelectorAll("div.howto")) {
    const details = document.createElement("details");
    details.className = "howto";
    const summary = document.createElement("summary");
    summary.textContent = note.querySelector(".lab")?.textContent || "怎么看";
    note.querySelector(".lab")?.remove();
    const body = document.createElement("div");
    body.className = "howto-bd";
    body.append(...note.childNodes);
    details.append(summary, body);
    note.replaceWith(details);
  }
}

async function load() {
  try {
    const response = await fetch(`/api/decision?page=${page}`, { credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 || payload.code === "login_required") return goLogin();
    if (!response.ok) throw new Error(payload.error || "没加载出来");
    meta = payload.meta;
    $("dc-date").textContent = updatedLabel();
    $("dc-root").innerHTML = payload.html;
    arrange($("dc-root"), payload.position);
    present($("dc-root"));
    $("dc-export").disabled = false;
  } catch (error) {
    $("dc-date").textContent = "—";
    $("dc-root").innerHTML = `<section class="card">${failed(error.message || "没加载出来")}</section>`;
  }
}
$("dc-root").addEventListener("click", (event) => { if (event.target.closest('[data-action="retry"]')) load(); });

// ── 导出（长图直接分享 / 下载，小卡先预览）──
let exporting = false;
const footer = () => exportFooter({ title: `Market Emotion · ${TITLES[page]}`, line: "从宏观到仓位的 A 股决策链", note: "仅供研究，不构成投资建议。" });
function exportBox(nodes) {
  const box = document.createElement("div");
  box.className = "dc-root dc-export-box";
  box.append(...nodes.map((node) => node.cloneNode(true)));
  for (const details of box.querySelectorAll("details")) details.open = true; // 长图保留完整说明
  return box;
}
async function runExport(kind) {
  closeMenu();
  if (exporting || !meta) return;
  exporting = true;
  $("dc-export").disabled = true;
  $("dc-export").setAttribute("aria-busy", "true");
  const date = String(meta.generatedAt || "").slice(0, 10);
  const name = TITLES[page];
  try {
    toast(kind === "long" ? "正在生成长图…" : "正在生成小卡…");
    await loadImageExporter();
    await withTimeout(prepareExportAssets(), 8000).catch(() => {});
    const root = $("dc-root").querySelector("#main") || $("dc-root");
    if (kind === "long") {
      const blob = await renderImage([exportHeader(name, updatedLabel()), exportBox([...root.children]), footer()], { extraClass: "dc-export" });
      await shareOrDownload([{ blob, title: name, name: `${name}-长图-${date}.png` }], name);
      toast("长图已生成");
    } else {
      // 小卡：结论区（总览是结论 + 决策链）
      const head = [...root.children].filter((node) => node.matches(".pagehead, .verdict, .hero, .verdict-hero, .group, .flow"));
      const blob = await renderImage([exportHeader(name, updatedLabel()), exportBox(head.length ? head : [...root.children].slice(0, 2)), footer()], { extraClass: "dc-export export-card" });
      showGallery([{ blob, title: name, name: `${name}-小卡-${date}.png` }], { heading: "分享小卡", shareTitle: name, onError: (error) => toast(`保存失败：${error.message}`, true) });
      toast("小卡已生成");
    }
  } catch (error) {
    toast(`导出失败：${error.message || String(error)}`, true);
  } finally {
    exporting = false;
    $("dc-export").removeAttribute("aria-busy");
    $("dc-export").disabled = !meta;
  }
}
function closeMenu() {
  document.querySelector(".dc-share-wrap .export-menu")?.remove();
  $("dc-export").setAttribute("aria-expanded", "false");
}
$("dc-export").addEventListener("click", (event) => {
  event.stopPropagation();
  if (document.querySelector(".dc-share-wrap .export-menu")) return closeMenu();
  const menu = document.createElement("div");
  menu.className = "export-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = '<button type="button" role="menuitem" data-kind="long"><b>导出长图</b><small>本页全部内容合成一张</small></button><button type="button" role="menuitem" data-kind="card"><b>导出小卡</b><small>本页结论</small></button>';
  menu.addEventListener("click", (e) => { const item = e.target.closest("[data-kind]"); if (item) void runExport(item.dataset.kind); });
  $("dc-export").parentElement.append(menu);
  $("dc-export").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", (event) => { if (!event.target.closest(".dc-share-wrap")) closeMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeMenu(); closeGallery(); } });

load();
