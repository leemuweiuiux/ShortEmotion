// 产品更新邮件（Resend）：
//   - 群发走 Broadcasts（行销邮件额度另计，不占登录验证码每天 100 封的交易额度），自带退订。
//   - 发件域名独立：news.lfjmwl.com，不影响验证码邮件的信誉。
//   - 订阅者是 Resend 的联系人：用户在登录页或设置里勾选「产品更新邮件」时建立 / 恢复，取消时标记退订。
//   - 每次群发建一个临时分组（segment），只放这次的收件人，避免选错人群。
// 需要的环境变量：RESEND_API_KEY（必需）、MAIL_FROM（可选，默认 Market Emotion <news@news.lfjmwl.com>）。
const API = "https://api.resend.com";
export const MAIL_FROM_DEFAULT = "Market Emotion <news@news.lfjmwl.com>";
export const OPERATOR = "LFJMWL 工作室";
export const SITE = "https://www.lfjmwl.com";

export const mailConfigured = (env = process.env) => Boolean(env.RESEND_API_KEY);
const mailFrom = (env = process.env) => env.MAIL_FROM || MAIL_FROM_DEFAULT;

async function resend(path, { method = "GET", body, env = process.env } = {}) {
  if (!env.RESEND_API_KEY) throw Object.assign(new Error("邮件服务尚未配置（缺少 RESEND_API_KEY）"), { code: "mail_unconfigured", statusCode: 503 });
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = Object.assign(new Error(data.message || `邮件服务返回 ${response.status}`), { code: "mail_failed", statusCode: response.status === 429 ? 429 : 502, status: response.status });
    throw error;
  }
  return data;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Resend 默认每秒 2 次请求：逐个调用并留间隔；429 时等一下再试一次。 */
async function paced(fn, gap = 550) {
  try { const result = await fn(); await sleep(gap); return result; }
  catch (error) { if (error.status !== 429) throw error; await sleep(1500); const result = await fn(); await sleep(gap); return result; }
}

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function inline(text) {
  return esc(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+|\/[^\s)]*)\)/g, (_, label, url) => `<a href="${url.startsWith("/") ? SITE + url : url}" style="color:#ff4015">${label}</a>`);
}

/** 简单 Markdown → 邮件 HTML：# 标题、- 列表、**粗体**、[文字](链接)、空行分段。 */
export function markdownToHtml(markdown) {
  const blocks = String(markdown || "").replace(/\r/g, "").split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((block) => {
    const lines = block.split("\n");
    if (lines.every((l) => /^[-*]\s+/.test(l))) return `<ul style="padding-left:20px;margin:0 0 16px">${lines.map((l) => `<li style="margin:4px 0">${inline(l.replace(/^[-*]\s+/, ""))}</li>`).join("")}</ul>`;
    const heading = /^(#{1,3})\s+(.*)$/.exec(lines[0]);
    if (heading && lines.length === 1) return `<h${heading[1].length + 1} style="font-size:${heading[1].length === 1 ? 20 : 17}px;margin:20px 0 10px">${inline(heading[2])}</h${heading[1].length + 1}>`;
    return `<p style="margin:0 0 16px;line-height:1.7">${lines.map(inline).join("<br>")}</p>`;
  }).join("");
}

/** 完整邮件：正文 + 页脚（运营者、为什么收到、退订）。test 时退订链接换成设置页。 */
export function emailHtml({ subject, body, test = false }) {
  const unsubscribe = test ? `${SITE}/account/settings` : "{{{RESEND_UNSUBSCRIBE_URL}}}";
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#efefef;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Noto Sans SC',sans-serif;color:#121417">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<div style="font-weight:800;font-size:15px;margin-bottom:12px">Market Emotion</div>
<div style="background:#fff;border:1px solid #e0e0e0;padding:24px;font-size:15px">
<h1 style="font-size:22px;line-height:1.35;margin:0 0 16px">${esc(subject)}</h1>
${markdownToHtml(body)}
<p style="margin:24px 0 0"><a href="${SITE}/home" style="display:inline-block;background:#121417;color:#fff;text-decoration:none;padding:10px 18px;font-weight:600">打开 Market Emotion</a></p>
</div>
<p style="font-size:12px;color:#6b7280;line-height:1.7;margin:16px 0 0">你收到这封邮件，是因为你在 Market Emotion 选择了接收产品更新邮件。本邮件仅介绍产品功能，不构成任何投资建议。<br>
不想再收到？<a href="${unsubscribe}" style="color:#6b7280">退订</a>，或到 <a href="${SITE}/account/settings" style="color:#6b7280">设置</a> 关闭。<br>
运营者：${OPERATOR} · <a href="${SITE}/privacy" style="color:#6b7280">隐私政策</a></p>
</div></body></html>`;
}

export function emailText({ subject, body }) {
  return `${subject}\n\n${String(body || "").replace(/\*\*/g, "")}\n\n——\n你收到这封邮件，是因为你在 Market Emotion 选择了接收产品更新邮件。退订：到 ${SITE}/account/settings 关闭。\n运营者：${OPERATOR}`;
}

/** 测试邮件：只寄给管理员自己（交易邮件，1 封）。 */
export async function sendTest({ to, subject, body }, env = process.env) {
  return resend("/emails", { method: "POST", env, body: { from: mailFrom(env), to: [to], subject: `[测试] ${subject}`, html: emailHtml({ subject, body, test: true }), text: emailText({ subject, body }) } });
}

/** 用户同意 / 取消接收产品更新邮件：同步到 Resend 联系人。失败不影响站内的同意记录。 */
export async function syncSubscriber(email, subscribed, env = process.env) {
  if (!mailConfigured(env) || !email) return false;
  const address = encodeURIComponent(String(email).toLowerCase());
  try {
    await resend(`/contacts/${address}`, { method: "PATCH", env, body: { unsubscribed: !subscribed } });
    return true;
  } catch (error) {
    if (!subscribed || error.status !== 404) { console.error(`mail sync ${error.status || ""} ${error.message}`); return false; }
  }
  try { await resend("/contacts", { method: "POST", env, body: { email: String(email).toLowerCase(), unsubscribed: false } }); return true; }
  catch (error) { console.error(`mail sync create ${error.status || ""} ${error.message}`); return false; }
}

/** 注销账号：从 Resend 删掉联系人。 */
export async function removeSubscriber(email, env = process.env) {
  if (!mailConfigured(env) || !email) return false;
  try { await resend(`/contacts/${encodeURIComponent(String(email).toLowerCase())}`, { method: "DELETE", env }); return true; } catch { return false; }
}

/**
 * 群发：建临时分组 → 把收件人放进分组（联系人不存在就建立；已退订的不会被改回订阅）→ 建 Broadcast 并立即发送。
 * 返回 Resend 的 broadcast id。收件人在站内已按「同意接收」筛过，Resend 侧再跳过已退订的人。
 */
export async function sendBroadcast({ subject, body, recipients, name }, env = process.env) {
  const segment = await paced(() => resend("/segments", { method: "POST", env, body: { name: name || `Market Emotion ${new Date().toISOString().slice(0, 16)}` } }));
  for (const email of recipients) {
    const address = encodeURIComponent(String(email).toLowerCase());
    try {
      await paced(() => resend(`/contacts/${address}/segments/${segment.id}`, { method: "POST", env }));
    } catch (error) {
      if (error.status !== 404) throw error;
      await paced(() => resend("/contacts", { method: "POST", env, body: { email: String(email).toLowerCase(), segments: [{ id: segment.id }] } }));
    }
  }
  const broadcast = await paced(() => resend("/broadcasts", { method: "POST", env, body: {
    segment_id: segment.id, from: mailFrom(env), subject, name: name || subject,
    html: emailHtml({ subject, body }), text: emailText({ subject, body }), send: true
  } }));
  return broadcast.id;
}
