// 管理后台：数据页（用户与渠道 / 模块使用 / 用户路径 / 积分收支）与运营（Banner / ChangeLog / 产品更新邮件）。
// 权限都在数据库函数里检查（_is_admin）；这里只做参数清理与 Resend、图片上传的转接。
import { randomUUID } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { adminRpc } from "./admin.js";
import { mailConfigured, sendTest, sendBroadcast } from "./mail.js";

export const OPS_GET = ["insights-users", "insights-modules", "insights-paths", "insights-points", "insights-mcp", "banner-list", "changelog-list", "mail-counts"];
export const OPS_POST = ["banner-save", "banner-delete", "media-upload", "changelog-save", "changelog-delete", "mail-test", "mail-send"];

const bad = (message) => Object.assign(new Error(message), { statusCode: 400, code: "bad_request" });
const text = (value, max) => String(value ?? "").trim().slice(0, max);
const intIn = (value, min, max, fallback) => { const n = Number(value); return Number.isInteger(n) && n >= min && n <= max ? n : fallback; };
const isoOrEmpty = (value) => { if (!value) return ""; const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : date.toISOString(); };
const LINK = /^(\/[A-Za-z0-9/_?=&.#-]*|https:\/\/(www\.)?lfjmwl\.com\/[A-Za-z0-9/_?=&.#-]*)$/;

export function cleanBanner(body = {}) {
  const title = text(body.title, 40);
  if (!title) throw bad("请填写标题（40 字以内）");
  const placements = (Array.isArray(body.placements) ? body.placements : []).filter((p) => p === "home" || p === "about");
  if (!placements.length) throw bad("至少选一个位置：首页或介绍页");
  const linkUrl = text(body.linkUrl, 300);
  if (linkUrl && !LINK.test(linkUrl)) throw bad("链接只能是本站地址，例如 /changelog");
  const imageUrl = text(body.imageUrl, 500);
  if (imageUrl && !/^https:\/\/[a-z0-9.-]+\.supabase\.co\/storage\/v1\/object\/public\/site-media\//.test(imageUrl)) throw bad("图片请用上传按钮上传");
  const startsAt = isoOrEmpty(body.startsAt);
  const endsAt = isoOrEmpty(body.endsAt);
  if (startsAt && endsAt && endsAt <= startsAt) throw bad("结束时间要晚于开始时间");
  return {
    id: body.id ? intIn(body.id, 1, Number.MAX_SAFE_INTEGER, null) : null,
    title, body: text(body.body, 120), linkUrl, linkLabel: text(body.linkLabel, 12), imageUrl, placements,
    startsAt, endsAt, active: body.active !== false
  };
}

export function cleanChangelog(body = {}) {
  const title = text(body.title, 60);
  if (!title) throw bad("请填写标题（60 字以内）");
  const tag = ["feature", "improve", "fix"].includes(body.tag) ? body.tag : "feature";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || "")) ? body.date : "";
  return { id: body.id ? intIn(body.id, 1, Number.MAX_SAFE_INTEGER, null) : null, title, body: text(body.body, 4000), tag, date, status: body.status === "published" ? "published" : "draft" };
}

export function cleanMail(body = {}) {
  const subject = text(body.subject, 80);
  const content = String(body.body ?? "").trim().slice(0, 20000);
  if (!subject) throw bad("请填写邮件标题（80 字以内）");
  if (!content) throw bad("请填写邮件正文");
  const audience = ["all", "active30", "inactive30"].includes(body.audience) ? body.audience : "all";
  return { subject, body: content, audience };
}

/** 图片上传：浏览器已压成 webp（最长边 1600），这里只接受 1.5MB 以内的 webp / png / jpeg。 */
async function uploadMedia(config, token, body = {}) {
  const match = /^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.dataUrl || ""));
  if (!match) throw bad("图片格式不支持（请用 PNG / JPG / WebP）");
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length > 1_500_000) throw bad("图片太大，请小于 1.5MB");
  const ext = { "image/webp": "webp", "image/png": "png", "image/jpeg": "jpg" }[match[1]];
  const path = `banners/${new Date().toISOString().slice(0, 10)}-${randomUUID()}.${ext}`;
  const response = await fetch(`${config.url}/storage/v1/object/site-media/${path}`, {
    method: "POST",
    headers: { apikey: config.key, Authorization: `Bearer ${token}`, "Content-Type": match[1], "Cache-Control": "31536000" },
    body: bytes,
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) {
    console.error(`short-emotion admin media ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}`);
    throw Object.assign(new Error("图片上传失败，请稍后再试"), { statusCode: 502, code: "upload_failed" });
  }
  return { ok: true, url: `${config.url}/storage/v1/object/public/site-media/${path}` };
}

async function mailCounts(config, token) {
  const counts = await adminRpc(config, token, "admin_mail_counts");
  return { ...counts, configured: mailConfigured() };
}

async function mailSend(config, token, payload, user) {
  const mail = cleanMail(payload);
  if (!mailConfigured()) throw Object.assign(new Error("邮件服务尚未配置：请在 Vercel 加上 RESEND_API_KEY"), { statusCode: 503, code: "mail_unconfigured" });
  if (payload.test) {
    if (!user?.email) throw bad("找不到你的邮箱");
    const log = await adminRpc(config, token, "admin_mail_log", { p: { subject: mail.subject, body: mail.body, audience: "test", recipients: 1, status: "sending" } });
    try {
      const sent = await sendTest({ to: user.email, subject: mail.subject, body: mail.body });
      await adminRpc(config, token, "admin_mail_log", { p: { id: log.id, status: "test", providerId: sent.id } });
      return { ok: true, test: true, to: user.email };
    } catch (error) {
      await adminRpc(config, token, "admin_mail_log", { p: { id: log.id, status: "failed", error: error.message } }).catch(() => {});
      throw error;
    }
  }
  if (payload.confirm !== true) throw bad("请先确认收件人数");
  const recipients = await adminRpc(config, token, "admin_mail_recipients", { p_audience: mail.audience });
  if (!Array.isArray(recipients) || !recipients.length) throw bad("这个人群目前没有同意接收邮件的用户");
  if (recipients.length > 500) throw bad("单次最多发送 500 人，请分批");
  const log = await adminRpc(config, token, "admin_mail_log", { p: { ...mail, recipients: recipients.length, status: "sending" } });
  // 逐个加入分组需要几十秒：先回应页面，后台继续发送，结果写回发送记录。
  const job = sendBroadcast({ subject: mail.subject, body: mail.body, recipients, name: `ME #${log.id} ${mail.subject}`.slice(0, 80) })
    .then((providerId) => adminRpc(config, token, "admin_mail_log", { p: { id: log.id, status: "sent", providerId } }))
    .catch((error) => { console.error(`short-emotion mail ${log.id} failed: ${error.message}`); return adminRpc(config, token, "admin_mail_log", { p: { id: log.id, status: "failed", error: error.message } }).catch(() => {}); });
  try { waitUntil(job); } catch { await job; }
  console.log(`short-emotion admin mail ${user?.id} #${log.id} ${mail.audience} ${recipients.length}`);
  return { ok: true, id: log.id, recipients: recipients.length };
}

export async function adminOps(config, token, action, payload = {}, user = null) {
  switch (action) {
    case "insights-users": return adminRpc(config, token, "admin_insights_users");
    case "insights-modules": return adminRpc(config, token, "admin_insights_modules");
    case "insights-paths": return adminRpc(config, token, "admin_insights_paths", { p_days: intIn(payload.days, 1, 30, 7), p_steps: intIn(payload.steps, 2, 6, 4) });
    case "insights-mcp": return adminRpc(config, token, "admin_insights_mcp", { p_days: Number(payload.days) === 7 ? 7 : 30 });
    case "insights-points": return adminRpc(config, token, "admin_insights_points");
    case "banner-list": return { rows: await adminRpc(config, token, "admin_banner_list") };
    case "banner-save": return adminRpc(config, token, "admin_banner_save", { p: cleanBanner(payload) });
    case "banner-delete": return adminRpc(config, token, "admin_banner_delete", { p_id: intIn(payload.id, 1, Number.MAX_SAFE_INTEGER, 0) });
    case "media-upload": return uploadMedia(config, token, payload);
    case "changelog-list": return { rows: await adminRpc(config, token, "admin_changelog_list") };
    case "changelog-save": return adminRpc(config, token, "admin_changelog_save", { p: cleanChangelog(payload) });
    case "changelog-delete": return adminRpc(config, token, "admin_changelog_delete", { p_id: intIn(payload.id, 1, Number.MAX_SAFE_INTEGER, 0) });
    case "mail-counts": return mailCounts(config, token);
    case "mail-test": return mailSend(config, token, { ...payload, test: true }, user);
    case "mail-send": return mailSend(config, token, { ...payload, test: false }, user);
    default: throw Object.assign(new Error("接口不存在"), { statusCode: 404, code: "not_found" });
  }
}
