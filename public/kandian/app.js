import { HORIZONS, LOGIC_TAGS, cardHtml, escapeHtml } from "./data.js?v=5";
import { toast, goLogin } from "/shared/nav-account.js?v=2";
import { initLikes } from "/shared/like.js";

initLikes(); // 观点卡片底部的点赞

const $ = (s) => document.querySelector(s);
// 筛选：最新 / 看涨 / 看跌 / 我的（只看本人发布的，个人中心「查看全部」带 ?filter=mine 进来）
const FILTERS = ["all", "bullish", "bearish", "mine"];
const params = new URLSearchParams(location.search);
let filter = FILTERS.includes(params.get("filter")) ? params.get("filter") : "all";
let views = [];
let next = null;
let loading = false;
let requestId = crypto.randomUUID();
let retryBody = null;
let searchVersion = 0;
let searchTimer;
let direction = null;
let horizon = null;
let stock = null;
const tags = new Set();
const dialog = $("#kd-compose");

function renderFeed() {
  const filtered = views.filter((v) => filter === "all" || filter === "mine" || v.direction === filter);
  const empty = filter === "all" ? "暂无看点，点击下方「发布看法」分享判断。" : filter === "mine" ? "还没发布过看点，点击下方「发布看法」分享判断。" : "暂无这个方向的看点，可切换筛选或发布看法。";
  $("#kd-feed").innerHTML = filtered.length ? filtered.map((v) => cardHtml(v)).join("") : `<div class="empty">${empty}</div>`;
}

async function api(body, before) {
  const response = await fetch(`/api/kandian?direction=${filter}${before ? `&before=${encodeURIComponent(before)}` : ''}`, {
    method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) goLogin();
  if (!response.ok) throw new Error(payload.error || '暂时无法读取看点');
  return payload;
}
async function loadFeed(more = false) {
  if (loading) return;
  loading = true;
  $("#kd-filter").disabled = true;
  $('#kd-more').disabled = true;
  if (!more) $('#kd-feed').innerHTML = '<div class="ds-skel ds-skel-list" role="status" aria-label="加载中"><i></i><i></i><i></i><i></i></div>';
  try {
    const payload = await api(null, more ? next : null);
    views = more ? [...new Map([...views, ...payload.views].map(v => [v.id, v])).values()] : payload.views;
    next = payload.next;
    $('#kd-more').hidden = !next;
    renderFeed();
  } catch (error) {
    if (!more) { $('#kd-feed').innerHTML = '<div class="empty">暂时无法读取看点。<button type="button" id="kd-retry">重试</button></div>'; }
    toast(error.message, true);
  } finally { loading = false; $('#kd-more').disabled = false; $("#kd-filter").disabled = false; }
}
$('#kd-more').addEventListener('click', () => loadFeed(true));
$('#kd-feed').addEventListener('click', async event => {
  if (event.target.closest('#kd-retry')) return loadFeed();
  const button = event.target.closest('[data-close-view]');
  if (!button) return;
  if (!confirm('确定提前结束这条观点？结束后无法恢复。')) return;
  button.disabled = true;
  try {
    const payload = await api({ action: 'close', id: button.dataset.closeView });
    views = views.map(v => v.id === payload.view.id ? { ...payload.view, like: payload.view.like ?? v.like } : v);
    renderFeed(); toast('观点已结束');
  } catch (error) { button.disabled = false; toast(error.message, true); }
});

function renderTags() {
  $("#kd-logic").hidden = !direction;
  $("#kd-tags").innerHTML = (LOGIC_TAGS[direction] || []).map((tag) => `<button type="button" data-tag="${tag}" aria-pressed="${tags.has(tag)}">${tag}</button>`).join("");
  $("#kd-tag-count").textContent = tags.size ? `已选 ${tags.size}/3` : "选择1—3项";
}
$("#kd-filter").addEventListener("change", (event) => {
  filter = event.target.value;
  next = null;
  loadFeed();
});
$("#kd-open").addEventListener("click", () => { $("#kd-error").textContent = ""; dialog.showModal(); });
$("#kd-cancel").addEventListener("click", () => dialog.close());
$('#kd-search').addEventListener('input', event => {
  stock = null;
  $('#kd-selected').hidden = true;
  clearTimeout(searchTimer);
  const version = ++searchVersion;
  const q = event.target.value.trim();
  $('#kd-search-results').textContent = '';
  if (q.length < 2) return;
  searchTimer = setTimeout(async () => {
    $('#kd-search-results').textContent = '正在查找…';
    try {
      const result = await api({ action: 'quote', q });
      if (version !== searchVersion) return;
      const found = result.stock;
      $('#kd-search-results').innerHTML = `<button type="button"><b>${escapeHtml(found.name)}</b><small>${escapeHtml(found.code)}</small></button>`;
      $('#kd-search-results button').onclick = () => {
        stock = found;
        $('#kd-search').value = `${stock.name} ${stock.code}`;
        $('#kd-search-results').textContent = '';
        $('#kd-selected').hidden = false;
        $('#kd-selected').innerHTML = `<div><b>${escapeHtml(stock.name)}</b><small>${escapeHtml(stock.code)}</small></div><div>¥${Number(stock.price).toFixed(2)}<small>发布时重新取价</small></div>`;
      };
    } catch (error) { if (version === searchVersion) $('#kd-search-results').textContent = error.message; }
  }, 650);
});
$("#kd-form").addEventListener("click", (event) => {
  const b = event.target.closest("button");
  if (!b) return;
  if (b.dataset.direction && direction !== b.dataset.direction) {
    direction = b.dataset.direction;
    tags.clear();
    $("#kd-error").textContent = "";
    renderTags();
    document.querySelectorAll("[data-direction]").forEach((el) => el.setAttribute("aria-pressed", String(el === b)));
  }
  if (b.dataset.horizon) {
    horizon = Number(b.dataset.horizon);
    document.querySelectorAll("[data-horizon]").forEach((el) => el.setAttribute("aria-pressed", String(el === b)));
  }
  if (b.dataset.tag) {
    const tag = b.dataset.tag;
    if (tags.has(tag)) tags.delete(tag);
    else if (tags.size < 3) tags.add(tag);
    else { $("#kd-error").textContent = "最多选择3项逻辑，可以先取消已选的一项。"; return; }
    $("#kd-error").textContent = "";
    renderTags();
  }
});
$("#kd-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!stock || !Object.hasOwn(LOGIC_TAGS, direction) || !HORIZONS.includes(horizon) || !tags.size) {
    $("#kd-error").textContent = "请选择股票、判断方向、期限和至少一项逻辑。";
    return;
  }
  const submit = $('#kd-form button[type="submit"]');
  if (submit.disabled) return;
  submit.disabled = true;
  submit.textContent = '正在发布…';
  const body = { action: 'publish', q: stock.code, direction, horizon, tags: [...tags] };
  const fingerprint = JSON.stringify(body);
  if (retryBody !== null && retryBody !== fingerprint) requestId = crypto.randomUUID();
  retryBody = fingerprint;
  try {
    const payload = await api({ ...body, requestId });
    views = [payload.view, ...views.filter(v => v.id !== payload.view.id)];
    requestId = crypto.randomUUID();
    retryBody = null;
    next = null;
    $("#kd-more").hidden = true;
  } catch (error) { $('#kd-error').textContent = error.message; return; }
  finally { submit.disabled = false; submit.textContent = '发布看点'; }
  filter = "all";
  $("#kd-filter").value = "all";
  renderFeed();
  dialog.close();
  toast("看点已发布");
  direction = null; horizon = null; stock = null; tags.clear();
  $("#kd-form").reset();
  $("#kd-selected").hidden = true;
  $("#kd-search-results").innerHTML = "";
  document.querySelectorAll("[data-direction],[data-horizon]").forEach((b) => b.setAttribute("aria-pressed", "false"));
  renderTags();
  window.scrollTo({ top: 0, behavior: "smooth" });
  loadFeed();
});
$("#kd-filter").value = filter;
if (params.get("tab") === "views") {
  loadFeed();
  // 个人中心「去发布」：/kandian?tab=views&compose=1 直接打开发布框（打开后从网址去掉，刷新不会再弹）
  if (params.get("compose") === "1") {
    params.delete("compose");
    history.replaceState(null, "", `${location.pathname}?${params}`);
    $("#kd-error").textContent = "";
    dialog.showModal();
  }
}
renderTags();
