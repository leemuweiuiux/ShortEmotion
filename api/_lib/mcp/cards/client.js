// 卡片页面的脚本：按 MCP Apps 标准（2026-01-26）与 Claude、ChatGPT 等客户端通信，收到工具结果后画出卡片。
// 只收上层窗口的消息；不发起任何网络请求。页面里已放好数据（Skill 直接生成 HTML 时）则不等客户端，直接显示。
import { esc } from "./ui.js";
import { CARDS, renderCard, safeUrl } from "./widgets.js";

/** view：看板页面（page.js）换成自己的标题与画法；省略时显示单张卡片。 */
export function start(window, view = null) {
  const { document } = window, root = document.documentElement, main = document.querySelector("main"), tool = root.dataset.tool;
  const host = window.parent !== window ? window.parent : null;
  const waiting = new Map();
  let nextId = 1, themed = false, canOpen = false;

  const send = (message) => host?.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const ask = (method, params) => new Promise((resolve, reject) => { const id = nextId++; waiting.set(id, { resolve, reject }); send({ id, method, params }); });

  const theme = (value) => { if (value === "light" || value === "dark") { themed = true; root.dataset.theme = value; } };
  const system = window.matchMedia?.("(prefers-color-scheme: dark)");
  const follow = () => { if (!themed) root.dataset.theme = system?.matches ? "dark" : "light"; };
  follow();
  system?.addEventListener?.("change", follow);

  const message = (value) => { main.innerHTML = `<h1 id="card-title">${esc(view?.title || CARDS[tool]?.title || "Market Emotion")}</h1><p class="empty" role="status">${esc(value)}</p>`; };
  function show(result) {
    let data = result?.structuredContent;
    if (!data) { try { data = JSON.parse(result?.content?.find((item) => item.type === "text")?.text); } catch { data = null; } }
    main.removeAttribute("aria-busy");
    if (result?.isError || !data || typeof data !== "object") return message(data?.message || "暂时没有可显示的数据。");
    try { main.innerHTML = view ? view.render(data) : renderCard(tool, data); view?.shown(main); } catch { message("这份数据暂时无法显示成卡片，请看文字回答。"); }
  }

  const tabs = (tab) => [...tab.parentElement.querySelectorAll('[role="tab"]')];
  function select(tab) {
    for (const item of tabs(tab)) {
      const on = item === tab;
      item.setAttribute("aria-selected", String(on));
      item.tabIndex = on ? 0 : -1;
      document.getElementById(item.getAttribute("aria-controls")).hidden = !on;
    }
  }
  main.addEventListener("click", (event) => {
    const tab = event.target.closest('[role="tab"]');
    if (tab) return select(tab);
    const url = safeUrl(event.target.closest("a")?.href);
    if (url && canOpen) { event.preventDefault(); ask("ui/open-link", { url }).catch(() => {}); }
  });
  main.addEventListener("keydown", (event) => {
    if (event.target.getAttribute("role") !== "tab") return;
    const all = tabs(event.target), at = all.indexOf(event.target);
    const to = { ArrowRight: (at + 1) % all.length, ArrowLeft: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    select(all[to]);
    all[to].focus();
  });

  if (view) window.addEventListener("resize", () => view.shown(main));

  const inline = document.getElementById("card-data")?.textContent.trim();
  if (inline) {
    let data = null;
    try { data = JSON.parse(inline); } catch { /* 显示下面的提示 */ }
    show({ structuredContent: data, isError: Boolean(data?.code && data?.message) });
    if (!host) return;
  }
  if (!host) return message("这张卡片需要在支持卡片的 AI 客户端里打开。");

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (event.source !== host || data?.jsonrpc !== "2.0") return;
    if (!data.method) {
      const pending = waiting.get(data.id);
      waiting.delete(data.id);
      return data.error ? pending?.reject(new Error(data.error.message)) : pending?.resolve(data.result);
    }
    if (data.method === "ui/notifications/tool-result") show(data.params);
    else if (data.method === "ui/notifications/tool-cancelled") { main.removeAttribute("aria-busy"); message("查询已取消。"); }
    else if (data.method === "ui/notifications/host-context-changed") theme(data.params?.theme);
    else if (data.id !== undefined) send(data.method === "ping" || data.method === "ui/resource-teardown" ? { id: data.id, result: {} } : { id: data.id, error: { code: -32601, message: "Method not found" } });
  });

  ask("ui/initialize", { protocolVersion: "2026-01-26", appInfo: { name: "market-emotion-card", version: "1.0.0" }, appCapabilities: { availableDisplayModes: view?.modes || ["inline"] } }).then((result) => {
    theme(result?.hostContext?.theme);
    canOpen = Boolean(result?.hostCapabilities?.openLinks);
    view?.connected({ ask, can: result?.hostCapabilities || {}, modes: result?.hostContext?.availableDisplayModes || [] }, main);
    send({ method: "ui/notifications/initialized", params: {} });
    let last = 0;
    const report = () => {
      const height = Math.ceil(main.getBoundingClientRect().height);
      if (height && height !== last) { last = height; send({ method: "ui/notifications/size-changed", params: { width: window.innerWidth, height } }); }
    };
    report();
    if (window.ResizeObserver) new window.ResizeObserver(report).observe(main);
  }).catch(() => { main.removeAttribute("aria-busy"); message("无法连接到客户端，请看文字回答。"); });
}
