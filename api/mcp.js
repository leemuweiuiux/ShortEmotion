import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createPublicMcp } from "./_lib/mcp/public-tools.js";
import { SITE } from "./_lib/news/render.js";

const EXP_SITE = "https://exp.lfjmwl.com";
const handlers = new Map([SITE, EXP_SITE].map((site) => [site, createPublicMcp({ site })]));
const siteOrigins = new Set([SITE, EXP_SITE, "https://lfjmwl.com", "https://stockmarketshortemotion.vercel.app"]);

export default async function mcp(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const local = !process.env.VERCEL && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || "");
  const site = req.headers.host === "exp.lfjmwl.com" ? EXP_SITE : SITE;
  const origin = local ? `http://${req.headers.host}` : site;
  if (req.headers.origin && req.headers.origin !== origin && !siteOrigins.has(req.headers.origin)) {
    res.statusCode = 403;
    return res.end("Origin not allowed");
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.statusCode = 405;
    return res.end("Method not allowed");
  }

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string" && !/^(cookie|authorization)$/i.test(key)) headers.set(key, value);
  }
  const body = req.method === "POST" ? req.body : undefined;
  const options = { method: req.method, headers };
  if (req.method === "POST") {
    options.body = body == null ? Readable.toWeb(req) : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    options.duplex = "half";
  }

  const response = await handlers.get(site).fetch(new Request(`${origin}/mcp`, options));
  res.statusCode = response.status;
  for (const [name, value] of response.headers) res.setHeader(name, value);
  if (!response.body) return res.end();
  await pipeline(Readable.fromWeb(response.body), res);
}
