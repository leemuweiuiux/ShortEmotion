// 从工具注册表生成 MCP 文档：/ai/docs（给人看）、/ai/tools.json（机器可读的工具目录）、/ai/server.json（MCP Registry 格式）。
// 由 scripts/build-mcp-docs.mjs 写入 public/ai/；tests/mcp-docs.test.js 检查已提交的文件与注册表一致。
import { z } from "zod";
import { TOOLS, SERVER, ACCESS, SCOPES, CATEGORIES, LIMITS, ERRORS, CHANGELOG, priceText } from "./registry.js";

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

function schemaOf(tool) {
  return { input: z.toJSONSchema(z.strictObject(tool.input)), output: z.toJSONSchema(tool.output) };
}

function typeLabel(schema = {}) {
  const types = (schema.anyOf || [schema]).map((item) => Array.isArray(item.type) ? { ...item, type: item.type.find((type) => type !== "null") } : item).map((item) => item.type === "array" ? `${typeLabel(item.items)}[]` : item.type).filter((type) => type && type !== "null");
  if (!types.length) return "任意";
  return { string: "字符串", number: "数字", integer: "整数", boolean: "布尔", object: "对象" }[types[0]] || types[0].replace("string[]", "字符串[]").replace("object[]", "对象[]").replace("number[]", "数字[]");
}

function rows(schema, required = []) {
  return Object.entries(schema.properties || {}).map(([name, prop]) => ({
    name, type: typeLabel(prop), required: required.includes(name),
    description: prop.description || (prop.anyOf || []).find((item) => item.description)?.description || ""
  }));
}

/** 机器可读的工具目录。 */
export function toolsCatalog() {
  return {
    server: { name: SERVER.name, title: SERVER.title, version: SERVER.version, endpoint: SERVER.endpoint, transport: "streamable-http", docs: SERVER.docs, skill: SERVER.skill },
    auth: { type: "bearer", header: "Authorization", format: "Bearer <MCP Key>", keyPrefix: "me_", obtain: SERVER.keys },
    pricing: Object.fromEntries(Object.entries(ACCESS).map(([id, value]) => [id, { label: value.label, paid: value.paid, note: value.note }])),
    scopes: SCOPES,
    limits: LIMITS,
    tools: TOOLS.map((tool) => {
      const schema = schemaOf(tool);
      return { name: tool.name, title: tool.title, category: tool.category, access: tool.access, scope: tool.scope, writes: tool.writes,
        card: tool.card, price: tool.price, priceText: priceText(tool), description: tool.description, inputSchema: schema.input, outputSchema: schema.output };
    }),
    errors: ERRORS,
    changelog: CHANGELOG
  };
}

/** MCP Registry 的 server.json（远程服务，需带 Key）。 */
export function serverManifest() {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    name: SERVER.registryName,
    title: SERVER.title,
    description: "A 股短线情绪、市场与题材看板、个股分析、关注与每日预测",
    version: SERVER.version,
    websiteUrl: SERVER.website,
    remotes: [{
      type: "streamable-http",
      url: SERVER.endpoint,
      headers: [{ name: "Authorization", description: `Bearer <MCP Key>，登录后在 ${SERVER.keys} 生成`, isRequired: true, isSecret: true }]
    }]
  };
}

function toolSection(tool) {
  const schema = schemaOf(tool);
  const params = rows(schema.input, schema.input.required || []);
  const fields = rows(schema.output);
  const example = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool.name, arguments: Object.fromEntries(params.filter((p) => p.required).map((p) => [p.name, p.name === "code" ? "600519.SH" : "贵州茅台"])) } });
  const badge = (text, kind = "") => `<span class="doc-badge${kind ? ` ${kind}` : ""}">${escape(text)}</span>`;
  return `
      <article class="doc-tool" id="${escape(tool.name)}">
        <h3><code>${escape(tool.name)}</code><span>${escape(tool.title)}</span></h3>
        <div class="doc-badges">${badge(ACCESS[tool.access].label, ACCESS[tool.access].paid ? "paid" : "free")}${badge(tool.scope === "own" ? "本人数据" : "公共结果")}${tool.writes ? badge(tool.destructive ? "会删除数据" : "会修改数据", "write") : ""}</div>
        <p>${escape(tool.description)}</p>
        <p class="doc-price">${escape(priceText(tool))}</p>
        ${tool.card ? `<p>卡片：${tool.card.widgets.map((widget) => escape(widget.title)).join("、")}</p>` : ""}
        <h4>参数</h4>
        ${params.length ? `<table class="doc-table"><thead><tr><th>名称</th><th>类型</th><th>必填</th><th>说明</th></tr></thead><tbody>${params.map((p) => `<tr><td><code>${escape(p.name)}</code></td><td>${escape(p.type)}</td><td data-label="必填">${p.required ? "是" : "否"}</td><td>${escape(p.description)}</td></tr>`).join("")}</tbody></table>` : "<p class=\"doc-muted\">无参数</p>"}
        <h4>回传</h4>
        <table class="doc-table"><thead><tr><th>字段</th><th>类型</th><th>说明</th></tr></thead><tbody>${fields.map((f) => `<tr><td><code>${escape(f.name)}</code></td><td>${escape(f.type)}</td><td>${escape(f.description)}</td></tr>`).join("")}</tbody></table>
        <details class="doc-example"><summary>调用示例</summary><pre>${escape(example)}</pre></details>
      </article>`;
}

// 主调样式必须最后载入，才能盖过各页自己的样式
const TONE = /<link rel="stylesheet" href="\/shared\/tone\.css[^>]*>(?:<script defer src="\/shared\/theme\.js[^>]*><\/script>)?\n?/;

/** /ai/docs 页面。shell = { head, nav }，取自 /ai 页面，保持全站版型一致。 */
export function docsPage({ head, nav }) {
  const groups = CATEGORIES.map((category) => ({ category, tools: TOOLS.filter((tool) => tool.category === category) })).filter((group) => group.tools.length);
  const desc = "Market Emotion MCP 服务文档：接入地址、Key 认证、计费规则、数据范围、全部工具的参数与回传格式、错误码与更新日志。";
  return `<!doctype html>
<html lang="zh-Hans">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="theme-color" content="#ffffff">
  <title>MCP 文档 · Market Emotion</title>
  <meta name="description" content="${desc}">
  <link rel="canonical" href="${SERVER.docs}">
${head.replace(TONE, "")}  <link rel="stylesheet" href="/ai/docs.css?v=3">
  ${head.match(TONE)?.[0].trim() || ""}
</head>
<body class="wide-page wide-doc">
<a class="se-skip" href="#se-main">跳到主要内容</a>
${nav.replace('<div class="nav-title">连接我的 AI</div>', '<div class="nav-title">MCP 文档</div>')}  <main id="se-main" tabindex="-1" class="page">
    <header class="hero">
      <h1 class="hero-title"><span class="hero-word">MCP</span><span class="hero-object">文档</span></h1>
      <p class="hero-lead">Market Emotion 的 MCP 服务说明。本页由工具注册表自动生成，与服务实际提供的工具一致（版本 ${escape(SERVER.version)}）。</p>
      <div class="board-links"><a class="board-link" href="/account/mcp">生成 Key</a><a class="board-link" href="/ai/tools.json">tools.json</a><a class="board-link" href="/ai/server.json">server.json</a><a class="board-link" href="/ai/market-emotion/SKILL.md">Skill</a></div>
    </header>

    <section class="data-source doc-section" id="overview">
      <h2>接入</h2>
      <ul class="source-list">
        <li><b>地址</b><span><code>${escape(SERVER.endpoint)}</code>（Streamable HTTP）</span></li>
        <li><b>认证</b><span>请求头 <code>Authorization: Bearer &lt;MCP Key&gt;</code>，Key 以 <code>me_</code> 开头，登录后在 <a href="/account/mcp">我的 › MCP 接入</a> 生成，可随时撤销</span></li>
        <li><b>限制</b><span>每人最多 ${LIMITS.keysPerUser} 把 Key；每把 Key 每分钟 ${LIMITS.perKeyPerMinute} 次、每人每天 ${LIMITS.perUserPerDay} 次</span></li>
        <li><b>卡片</b><span>支持 MCP Apps 的客户端会把结果显示为卡片；其他客户端照常收到文字与 JSON。看板工具可用 <code>widget</code> 参数只看一个小组件</span></li>
        <li><b>内容</b><span>与网站看板一致：我们的分析结果与看板展示的数据，不提供看板以外的原始行情数据</span></li>
      </ul>
    </section>

    <section class="data-source doc-section" id="pricing">
      <h2>计费与数据范围</h2>
      <ul class="source-list">
${Object.values(ACCESS).map((item) => `        <li><b>${escape(item.label)}</b><span>${escape(item.note)}</span></li>`).join("\n")}
        <li><b>公共结果</b><span>${escape(SCOPES.public)}</span></li>
        <li><b>本人数据</b><span>${escape(SCOPES.own)}；工具参数里没有用户 ID，无法读取别人的数据</span></li>
      </ul>
      <p class="doc-muted">收费工具先扣积分再执行，失败或没有结果自动退回；结果里的 <code>points</code> 是本次扣分与剩余积分。</p>
    </section>

    <nav class="doc-toc" aria-label="工具目录">
${groups.map((group) => `      <div><b>${escape(group.category)}</b>${group.tools.map((tool) => `<a href="#${escape(tool.name)}">${escape(tool.title)}</a>`).join("")}</div>`).join("\n")}
    </nav>
${groups.map((group) => `
    <section class="doc-section" id="tools-${escape(group.category)}">
      <h2>${escape(group.category)}</h2>${group.tools.map(toolSection).join("")}
    </section>`).join("")}

    <section class="doc-section" id="errors">
      <h2>错误码</h2>
      <table class="doc-table"><thead><tr><th>代码</th><th>含义</th><th>处理</th></tr></thead><tbody>
${ERRORS.map((item) => `        <tr><td><code>${escape(item.code)}</code></td><td>${escape(item.meaning)}</td><td data-label="处理">${escape(item.action)}</td></tr>`).join("\n")}
      </tbody></table>
    </section>

    <section class="doc-section" id="changelog">
      <h2>更新日志</h2>
      <ul class="source-list">
${CHANGELOG.map((item) => `        <li><b>${escape(item.version)} · ${escape(item.date)}</b><span>${escape(item.notes)}</span></li>`).join("\n")}
      </ul>
    </section>

    <footer class="footer">
      <p>仅用于研究与情绪观察，不构成投资建议。</p>
      <p>© 2026 Market Emotion</p>
    </footer>
  </main>

  <script type="module" src="/shared/global-header.js?v=14"></script>
</body>
</html>
`;
}

/** 从 /ai 页面取出共用的 head 片段与顶栏。 */
export function shellFrom(aiHtml) {
  const head = aiHtml.slice(aiHtml.indexOf('  <link rel="icon"'), aiHtml.indexOf("</head>"));
  const nav = aiHtml.slice(aiHtml.indexOf('  <nav class="nav"'), aiHtml.indexOf("</nav>") + "</nav>\n".length);
  return { head, nav };
}

/** 生成的全部文件：路径 → 内容。 */
export function buildDocs(aiHtml) {
  return {
    "public/ai/docs/index.html": docsPage(shellFrom(aiHtml)),
    "public/ai/tools.json": `${JSON.stringify(toolsCatalog(), null, 2)}\n`,
    "public/ai/server.json": `${JSON.stringify(serverManifest(), null, 2)}\n`
  };
}
