// 同意记录、产品更新邮件订阅、自助注销、公开的 Banner 与 ChangeLog。
// 规则在数据库（20261204120000_admin_insights_ops_legal.sql）；这里只做转接。
import { syncSubscriber, removeSubscriber } from "./mail.js";

export const CONSENT_KINDS = ["terms", "privacy", "cross_border", "marketing"];
const CHANNELS = ["web", "login", "settings", "update"];

async function rpc(config, token, name, args = {}) {
  const response = await fetch(`${config.url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: config.key, ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8_000)
  });
  if (!response.ok) {
    console.error(`short-emotion ${name} ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}`);
    throw Object.assign(new Error("服务暂时不可用，请稍后再试"), { statusCode: 503, code: "unavailable" });
  }
  return response.json();
}

/** [{kind, granted}]：只接受已知项目与布尔值；版本由数据库填现行版本。 */
export function cleanConsentItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 4) return null;
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item || !CONSENT_KINDS.includes(item.kind) || typeof item.granted !== "boolean" || seen.has(item.kind)) return null;
    seen.add(item.kind);
    out.push({ kind: item.kind, granted: item.granted });
  }
  return out;
}

export const readConsents = (config, token) => rpc(config, token, "my_consents");

export async function saveConsents(config, token, user, body = {}) {
  const items = cleanConsentItems(body.items);
  if (!items) return { ok: false, reason: "bad_request" };
  // 境外处理是使用服务的前提：协议、隐私政策、境外处理必须一起同意，不能单独拒绝其中一项后继续使用。
  const required = items.filter((i) => i.kind !== "marketing");
  if (required.some((i) => i.granted === false)) return { ok: false, reason: "required" };
  const channel = CHANNELS.includes(body.channel) ? body.channel : "web";
  const result = await rpc(config, token, "record_consents", { p_items: items, p_channel: channel });
  const marketing = items.find((i) => i.kind === "marketing");
  if (result?.ok && marketing) await syncSubscriber(user?.email, marketing.granted);
  return result;
}

export async function deleteAccount(config, token, user) {
  const result = await rpc(config, token, "delete_my_account");
  if (result?.ok) await removeSubscriber(user?.email);
  return result;
}

export const recordSignupSource = (config, token, source) => rpc(config, token, "record_signup_source", { p_source: source }).catch(() => false);

/** 公开：某个位置当前的 Banner。 */
export async function currentBanner(config, placement) {
  if (!["home", "about"].includes(placement)) return null;
  return rpc(config, null, "site_banner_current", { p_placement: placement });
}

/** 公开：已发布的 ChangeLog。 */
export const publishedChangelog = (config, limit = 100) => rpc(config, null, "changelog_published", { p_limit: limit });

/** 注册渠道：只接受短小的小写标识（invite、redeem、share、google.com …）。 */
export function cleanSource(value) {
  const source = String(value || "").toLowerCase().slice(0, 40);
  return /^[a-z0-9][a-z0-9_.-]{0,39}$/.test(source) ? source : null;
}
