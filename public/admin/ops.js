// 管理后台运营：首页 / 介绍页 Banner、ChangeLog、产品更新邮件。三个模块互相独立。
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const localInput = (iso) => { if (!iso) return ""; const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const when = (iso) => (iso ? localInput(iso).replace("T", " ") : "");
const TAGS = { feature: "新功能", improve: "优化", fix: "修复" };
const AUDIENCES = { all: "全部订阅者", active30: "近 30 天活跃的订阅者", inactive30: "近 30 天未活跃的订阅者（召回）" };
const STATUS = { sending: "发送中", sent: "已发送", failed: "失败", test: "测试" };

/** 浏览器端压图：最长边 1600、转 WebP（失败时用原图）。 */
async function compress(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale); canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/webp", 0.85);
    return data.startsWith("data:image/webp") ? data : canvas.toDataURL("image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}

/** 邮件预览：与服务器的简单 Markdown 规则一致（# 标题、- 列表、**粗体**、[文字](链接)）。 */
export function previewMarkdown(md) {
  const inline = (t) => esc(t).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+|\/[^\s)]*)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  return String(md || "").replace(/\r/g, "").split(/\n{2,}/).map((b) => b.trim()).filter(Boolean).map((block) => {
    const lines = block.split("\n");
    if (lines.every((l) => /^[-*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^[-*]\s+/, ""))}</li>`).join("")}</ul>`;
    const h = /^(#{1,3})\s+(.*)$/.exec(lines[0]);
    if (h && lines.length === 1) return `<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`;
    return `<p>${lines.map(inline).join("<br>")}</p>`;
  }).join("");
}

export function initOps({ api, $, toast, confirmSheet }) {
  // ── Banner ──
  let banners = [];
  const bannerForm = $("#banner-form");
  function bannerReset(row = null) {
    bannerForm.reset();
    bannerForm.elements.id.value = row?.id || "";
    bannerForm.elements.title.value = row?.title || "";
    bannerForm.elements.body.value = row?.body || "";
    bannerForm.elements.linkUrl.value = row?.linkUrl || "";
    bannerForm.elements.linkLabel.value = row?.linkLabel || "";
    bannerForm.elements.imageUrl.value = row?.imageUrl || "";
    bannerForm.elements.home.checked = row ? row.placements.includes("home") : true;
    bannerForm.elements.about.checked = row ? row.placements.includes("about") : false;
    bannerForm.elements.startsAt.value = localInput(row?.startsAt);
    bannerForm.elements.endsAt.value = localInput(row?.endsAt);
    bannerForm.elements.active.checked = row ? row.active : true;
    $("#banner-form-title").textContent = row ? "编辑 Banner" : "新建 Banner";
    bannerPreview();
  }
  function bannerPreview() {
    const f = bannerForm.elements;
    const img = f.imageUrl.value;
    $("#banner-image-state").textContent = img ? "已上传图片" : "未上传图片（可不放图）";
    $("#banner-preview").innerHTML = f.title.value.trim()
      ? `<div class="site-banner preview">${img ? `<img src="${esc(img)}" alt="">` : ""}<div class="site-banner-text"><b>${esc(f.title.value)}</b>${f.body.value ? `<span>${esc(f.body.value)}</span>` : ""}</div>${f.linkUrl.value ? `<span class="site-banner-cta">${esc(f.linkLabel.value || "查看")} ›</span>` : ""}<span class="site-banner-close" aria-hidden="true">×</span></div>`
      : '<p class="admin-muted">填写标题后显示预览</p>';
  }
  async function bannerLoad() {
    const data = await api("action=banner-list");
    banners = data.rows || [];
    $("#banner-rows").innerHTML = banners.length ? banners.map((b) => `<tr><td><b>${esc(b.title)}</b>${b.body ? `<small>${esc(b.body)}</small>` : ""}</td><td>${b.placements.map((p) => (p === "home" ? "首页" : "介绍页")).join("、")}</td><td>${when(b.startsAt)}<small>${b.endsAt ? `至 ${when(b.endsAt)}` : "不限结束"}</small></td><td>${b.live ? '<span class="pill on">展示中</span>' : b.active ? '<span class="pill">未到时间 / 已结束</span>' : '<span class="pill off">已停用</span>'}</td><td class="row-actions"><button type="button" class="btn-secondary" data-banner-edit="${b.id}">编辑</button><button type="button" class="btn-secondary" data-banner-delete="${b.id}">删除</button></td></tr>`).join("")
      : '<tr><td colspan="5" class="admin-empty">还没有 Banner</td></tr>';
  }
  bannerForm?.addEventListener("input", bannerPreview);
  $("#banner-new")?.addEventListener("click", () => bannerReset());
  $("#banner-image")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    $("#banner-image-state").textContent = "上传中…";
    try {
      const data = await api("action=media-upload", { method: "POST", body: { dataUrl: await compress(file) } });
      if (!data.ok) throw new Error(data.message || data.error || "上传失败");
      bannerForm.elements.imageUrl.value = data.url;
      bannerPreview();
    } catch (error) { toast(error.message, true); bannerPreview(); }
    e.target.value = "";
  });
  $("#banner-image-clear")?.addEventListener("click", () => { bannerForm.elements.imageUrl.value = ""; bannerPreview(); });
  bannerForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = bannerForm.elements;
    const body = { id: f.id.value || null, title: f.title.value, body: f.body.value, linkUrl: f.linkUrl.value.trim(), linkLabel: f.linkLabel.value, imageUrl: f.imageUrl.value,
      placements: [f.home.checked && "home", f.about.checked && "about"].filter(Boolean),
      startsAt: f.startsAt.value ? new Date(f.startsAt.value).toISOString() : "", endsAt: f.endsAt.value ? new Date(f.endsAt.value).toISOString() : "", active: f.active.checked };
    try {
      const data = await api("action=banner-save", { method: "POST", body });
      if (!data.ok) throw new Error(data.message || "保存失败");
      toast("已保存，约 1 分钟内在前台生效");
      bannerReset(); bannerLoad();
    } catch (error) { toast(error.message, true); }
  });
  $("#banner-rows")?.addEventListener("click", async (e) => {
    const edit = e.target.closest("[data-banner-edit]")?.dataset.bannerEdit;
    const del = e.target.closest("[data-banner-delete]")?.dataset.bannerDelete;
    if (edit) { bannerReset(banners.find((b) => String(b.id) === edit)); bannerForm.scrollIntoView({ behavior: "smooth" }); }
    if (del && await confirmSheet("删除这个 Banner？", [["标题", banners.find((b) => String(b.id) === del)?.title || ""]], "删除")) {
      try { await api("action=banner-delete", { method: "POST", body: { id: del } }); toast("已删除"); bannerLoad(); } catch (error) { toast(error.message, true); }
    }
  });

  // ── ChangeLog ──
  let entries = [];
  const logForm = $("#changelog-form");
  function logReset(row = null) {
    logForm.reset();
    logForm.elements.id.value = row?.id || "";
    logForm.elements.title.value = row?.title || "";
    logForm.elements.body.value = row?.body || "";
    logForm.elements.tag.value = row?.tag || "feature";
    logForm.elements.date.value = row?.date || new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    $("#changelog-form-title").textContent = row ? "编辑更新" : "新增更新";
    $("#changelog-preview").innerHTML = previewMarkdown(logForm.elements.body.value);
  }
  async function logLoad() {
    const data = await api("action=changelog-list");
    entries = data.rows || [];
    $("#changelog-rows").innerHTML = entries.length ? entries.map((r) => `<tr><td>${esc(r.date)}</td><td><span class="pill">${TAGS[r.tag] || r.tag}</span> <b>${esc(r.title)}</b></td><td>${r.status === "published" ? '<span class="pill on">已发布</span>' : '<span class="pill off">草稿</span>'}</td><td class="row-actions"><button type="button" class="btn-secondary" data-log-edit="${r.id}">编辑</button><button type="button" class="btn-secondary" data-log-delete="${r.id}">删除</button></td></tr>`).join("")
      : '<tr><td colspan="4" class="admin-empty">还没有更新记录</td></tr>';
  }
  logForm?.addEventListener("input", () => { $("#changelog-preview").innerHTML = previewMarkdown(logForm.elements.body.value); });
  $("#changelog-new")?.addEventListener("click", () => logReset());
  logForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = logForm.elements;
    const status = e.submitter?.value === "published" ? "published" : "draft";
    try {
      const data = await api("action=changelog-save", { method: "POST", body: { id: f.id.value || null, title: f.title.value, body: f.body.value, tag: f.tag.value, date: f.date.value, status } });
      if (!data.ok) throw new Error(data.message || "保存失败");
      toast(status === "published" ? "已发布到 /changelog" : "已存为草稿");
      logReset(); logLoad();
    } catch (error) { toast(error.message, true); }
  });
  $("#changelog-rows")?.addEventListener("click", async (e) => {
    const edit = e.target.closest("[data-log-edit]")?.dataset.logEdit;
    const del = e.target.closest("[data-log-delete]")?.dataset.logDelete;
    if (edit) { logReset(entries.find((r) => String(r.id) === edit)); logForm.scrollIntoView({ behavior: "smooth" }); }
    if (del && await confirmSheet("删除这条更新？", [["标题", entries.find((r) => String(r.id) === del)?.title || ""]], "删除")) {
      try { await api("action=changelog-delete", { method: "POST", body: { id: del } }); toast("已删除"); logLoad(); } catch (error) { toast(error.message, true); }
    }
  });

  // ── 产品更新邮件 ──
  let counts = null;
  const mailForm = $("#mail-form");
  const mailPreview = () => {
    const f = mailForm.elements;
    $("#mail-preview").innerHTML = `<h3>${esc(f.subject.value || "（邮件标题）")}</h3>${previewMarkdown(f.body.value)}<p class="mail-foot">页脚会自动加上：为什么收到这封邮件、退订链接、运营者 LFJMWL 工作室。</p>`;
    $("#mail-count").textContent = counts ? `${AUDIENCES[f.audience.value]}：${counts[f.audience.value] ?? 0} 人` : "";
  };
  async function mailLoad() {
    counts = await api("action=mail-counts");
    $("#mail-config").hidden = counts.configured;
    $("#mail-history").innerHTML = (counts.history || []).length ? counts.history.map((h) => `<tr><td>${when(h.createdAt)}</td><td>${esc(h.subject)}</td><td>${h.audience === "test" ? "测试（自己）" : esc(AUDIENCES[h.audience] || h.audience)}</td><td>${h.recipients}</td><td><span class="pill${h.status === "sent" ? " on" : h.status === "failed" ? " off" : ""}">${STATUS[h.status] || h.status}</span>${h.error ? `<small>${esc(h.error)}</small>` : ""}</td></tr>`).join("")
      : '<tr><td colspan="5" class="admin-empty">还没有发送记录</td></tr>';
    mailPreview();
  }
  mailForm?.addEventListener("input", mailPreview);
  mailForm?.addEventListener("change", mailPreview);
  $("#mail-test")?.addEventListener("click", async () => {
    const f = mailForm.elements;
    try {
      const data = await api("action=mail-test", { method: "POST", body: { subject: f.subject.value, body: f.body.value } });
      if (!data.ok) throw new Error(data.message || data.error || "发送失败");
      toast(`测试邮件已寄到 ${data.to}`); mailLoad();
    } catch (error) { toast(error.message, true); }
  });
  mailForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = mailForm.elements;
    const n = counts?.[f.audience.value] ?? 0;
    if (!n) return toast("这个人群目前没有同意接收邮件的用户", true);
    if (!await confirmSheet("确认群发？发出后无法撤回", [["标题", f.subject.value], ["收件人", `${AUDIENCES[f.audience.value]}，共 ${n} 人`]], `发送给 ${n} 人`)) return;
    try {
      const data = await api("action=mail-send", { method: "POST", body: { subject: f.subject.value, body: f.body.value, audience: f.audience.value, confirm: true } });
      if (!data.ok) throw new Error(data.message || data.error || "发送失败");
      toast(`已开始发送给 ${data.recipients} 人，约 1 分钟后在发送记录看结果`);
      setTimeout(mailLoad, 1500);
    } catch (error) { toast(error.message, true); }
  });

  const LOADERS = { banner: () => { bannerReset(); return bannerLoad(); }, changelog: () => { logReset(); return logLoad(); }, mail: mailLoad };
  const loaded = {};
  async function load(tab) {
    if (!LOADERS[tab] || loaded[tab]) return;
    loaded[tab] = true;
    try { await LOADERS[tab](); } catch (error) { loaded[tab] = false; toast(error.message || "读取失败", true); }
  }
  return { load };
}
