// 把 ui.js、widgets.js、client.js、card.css 与 ds.css 的变量合成一个不依赖外部资源的 HTML 模板。
// 由 scripts/build-mcp-docs.mjs 写入 template.generated.js（MCP 用）与 public/ai/market-emotion/card-template.txt（Skill 用）。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildSync, transformSync } from "esbuild";

const minifyCss = (code) => transformSync(code, { loader: "css", minify: true, charset: "utf8", target: "es2022" }).code.trim();

/** 瘦身：字级、间距这类两个主题相同的变量直接写成数值，再去掉没用到的变量声明。 */
function slim(css) {
  for (const [, name, value] of css.matchAll(/(--(?:fs|fw|sp|card-pad|radius|chart-line)[\w-]*):\s*([^;{}]+)/g)) css = css.replaceAll(`var(${name})`, value);
  return css.replace(/(--[\w-]+):\s*([^;{}]*);?/g, (rule, name, value) => css.includes(`var(${name})`) || css.includes(`var(${name},`) || name.startsWith("--price") ? `${name}:${value.trim()};` : "").replaceAll(";}", "}");
}

/** 变量名只在模板内部使用，全部换成短名字（脚本里用到的也一起换）。--price-* 由脚本拼出名字，保留原样。 */
function shorten(html) {
  const names = [...new Set([...html.matchAll(/(--[a-z][\w-]{2,}):/g)].map((match) => match[1]))].filter((name) => !name.startsWith("--price"));
  const short = new Map(names.map((name, i) => [name, `--${i.toString(36)}`]));
  return html.replace(/--[a-z][\w-]{2,}/g, (name) => short.get(name) || name);
}

/** page 为 true 时生成看板页面（多个看板同页），否则是单张卡片。 */
export function buildCardTemplate(root, page = false) {
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  const ds = read("public/shared/ds.css");
  const tokens = [":root {", ':root[data-theme="dark"] {'].map((start) => { const at = ds.indexOf(start); return ds.slice(at, ds.indexOf("\n}", at) + 2); }).join("\n");
  const script = buildSync({ stdin: { contents: page ? 'import { start } from "./client.js"; import { pageView } from "./page.js"; start(window, pageView(window));' : 'import { start } from "./client.js"; start(window);', resolveDir: path.join(root, "api/_lib/mcp/cards") }, bundle: true, write: false, minify: true, format: "iife", charset: "utf8", target: "es2022" }).outputFiles[0].text.trim();
  if (/<\/script/i.test(script)) throw new Error("卡片脚本里不能出现 script 结束标签");
  return shorten(`<!doctype html>
<html lang="zh-Hans"${page ? "" : ' data-tool="__CARD_TOOL__"'}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Market Emotion</title>
<style>${slim(minifyCss(`${tokens}\n${read("api/_lib/mcp/cards/card.css")}${page ? read("api/_lib/mcp/cards/page.css") : ""}`))}</style>
</head>
<body>
<main aria-labelledby="card-title" aria-busy="true"><h1 id="card-title">Market Emotion</h1><p class="empty" role="status">加载中</p></main>
<script type="application/json" id="card-data">__CARD_DATA__</script>
<script>${script}</script>
</body>
</html>
`);
}

/** 生成的文件：路径 → 内容。 */
export function cardFiles(root) {
  const html = buildCardTemplate(root), page = buildCardTemplate(root, true), version = createHash("sha256").update(html + page).digest("hex").slice(0, 10);
  return {
    "api/_lib/mcp/cards/template.generated.js": `// 由 scripts/build-mcp-docs.mjs 生成，请勿手改。\nexport const CARD_VERSION = "${version}";\nexport const CARD_TEMPLATE = ${JSON.stringify(html)};\nexport const PAGE_TEMPLATE = ${JSON.stringify(page)};\n`,
    "public/ai/market-emotion/card-template.txt": html,
    "public/ai/market-emotion/board-template.txt": page
  };
}
