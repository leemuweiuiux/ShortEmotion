// 管理后台 · 事件登记（2026-12-01）：事件看板的候选事件只在后台登记，一般用户只看已登记的事件。
// 登记 / 取消 = 手动运行 events.yml（只为该事件取数建卡），几分钟后出现在 /events。
const $ = (s) => document.querySelector(s);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const time = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
};

export function initEvents({ api, toast, confirmSheet }) {
  let busy = false;

  async function register(keyword, indexCode) {
    if (busy) return;
    if (!(await confirmSheet(`登记「${keyword}」为跟踪事件？`, [["题材指数", indexCode || "用内置对照"], ["生效", "取数建卡后出现在事件看板，约需几分钟"]], "确认登记"))) return;
    busy = true;
    try {
      const result = await api("action=event-register", { method: "POST", body: { keyword, indexCode } });
      if (result.ok === false) throw new Error(result.message || "登记失败");
      toast("已提交登记，几分钟后出现在事件看板");
    } catch (error) {
      toast(error.message, true);
    } finally {
      busy = false;
    }
  }

  async function unregister(id, title) {
    if (busy || !(await confirmSheet(`取消跟踪「${title}」？`, [["影响", "事件看板不再显示这个事件"]], "确认取消"))) return;
    busy = true;
    try {
      const result = await api("action=event-unregister", { method: "POST", body: { id } });
      if (result.ok === false) throw new Error(result.message || "取消失败");
      toast("已提交取消，几分钟后生效");
    } catch (error) {
      toast(error.message, true);
    } finally {
      busy = false;
    }
  }

  function render(data) {
    $("#events-meta").textContent = data.day ? `快照 ${data.day.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3")} · 生成于 ${time(data.generatedAt)}` : "事件数据尚未生成";
    const registered = data.registered || [];
    $("#events-registered").innerHTML = registered.length
      ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>事件</th><th>题材指数</th><th>登记时间</th><th></th></tr></thead><tbody>${registered.map((item) => `<tr><th>${esc(item.title)}</th><td>${esc(item.indexCode)}</td><td>${esc(time(item.registeredAt))}</td><td><button type="button" class="btn-secondary ev-admin-btn" data-unregister="${esc(item.id)}" data-title="${esc(item.title)}">取消跟踪</button></td></tr>`).join("")}</tbody></table></div>`
      : '<p class="admin-muted">还没有后台登记的事件（7 个固定事件写在代码里，不在此列）。</p>';
    const candidates = data.candidates || [];
    $("#events-candidates").innerHTML = candidates.length
      ? candidates.map((item) => `<div class="ev-admin-cand"><div class="ev-admin-head"><b>${esc(item.keyword)}</b><span class="admin-muted">新闻热度 ${esc(item.heat)}</span></div>${item.sentences?.[0]?.sentence ? `<p class="admin-muted">${esc(item.sentences[0].sentence)}</p>` : ""}<p class="admin-muted">${esc(item.rationale || "")}</p><div class="ev-admin-actions"><input class="se-input" data-code-for="${esc(item.keyword)}" maxlength="16" placeholder="指数代码（可留空用内置对照）"><button type="button" class="btn-primary ev-admin-btn" data-register="${esc(item.keyword)}">登记跟踪</button></div></div>`).join("")
      : '<p class="admin-muted">今天没有新闻发现的候选事件。</p>';
    const errors = data.errors || [];
    $("#events-errors").hidden = !errors.length;
    $("#events-errors").innerHTML = errors.length ? `<summary>取数降级 ${errors.length} 条</summary><ul>${errors.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>` : "";
  }

  async function load() {
    $("#events-candidates").innerHTML = '<p class="admin-muted">读取中…</p>';
    try {
      render(await api("action=events"));
    } catch (error) {
      $("#events-candidates").innerHTML = `<p class="admin-muted">${esc(error.message)}</p>`;
    }
  }

  $("#events-manual").addEventListener("submit", (event) => {
    event.preventDefault();
    const keyword = $("#events-keyword").value.trim();
    if (!keyword) return toast("请填写题材名称", true);
    void register(keyword, $("#events-code").value.trim());
  });
  $("#tab-events").addEventListener("click", (event) => {
    const reg = event.target.closest("[data-register]");
    if (reg) {
      const keyword = reg.dataset.register;
      const input = [...document.querySelectorAll("[data-code-for]")].find((el) => el.dataset.codeFor === keyword);
      void register(keyword, input?.value.trim() || "");
    }
    const unreg = event.target.closest("[data-unregister]");
    if (unreg) void unregister(unreg.dataset.unregister, unreg.dataset.title);
  });
  $("#events-reload").addEventListener("click", load);
  return { load };
}
