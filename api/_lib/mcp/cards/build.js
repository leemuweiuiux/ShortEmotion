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

export function buildCardTemplate(root) {
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  const ds = read("public/shared/ds.css");
  const tokens = [":root {", ':root[data-theme="dark"] {'].map((start) => { const at = ds.indexOf(start); return ds.slice(at, ds.indexOf("\n}", at) + 2); }).join("\n");
  const script = buildSync({ stdin: { contents: 'import { start } from "./client.js"; start(window);', resolveDir: path.join(root, "api/_lib/mcp/cards") }, bundle: true, write: false, minify: true, format: "iife", charset: "utf8", target: "es2022" }).outputFiles[0].text.trim();
  if (/<\/script/i.test(script)) throw new Error("卡片脚本里不能出现 script 结束标签");
  return `<!doctype html>
<html lang="zh-Hans" data-tool="__CARD_TOOL__">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Market Emotion</title>
<style>${slim(minifyCss(`${tokens}\n${read("api/_lib/mcp/cards/card.css")}`))}</style>
</head>
<body>
<main aria-labelledby="card-title" aria-busy="true"><h1 id="card-title">Market Emotion</h1><p class="empty" role="status">正在读取数据…</p></main>
<script type="application/json" id="card-data">__CARD_DATA__</script>
<script>${script}</script>
</body>
</html>
`;
}

/** 生成的文件：路径 → 内容。 */
export function cardFiles(root) {
  const html = buildCardTemplate(root), version = createHash("sha256").update(html).digest("hex").slice(0, 10);
  return {
    "api/_lib/mcp/cards/template.generated.js": `// 由 scripts/build-mcp-docs.mjs 生成，请勿手改。\nexport const CARD_VERSION = "${version}";\nexport const CARD_TEMPLATE = ${JSON.stringify(html)};\n`,
    "public/ai/market-emotion/card-template.txt": html
  };
}
