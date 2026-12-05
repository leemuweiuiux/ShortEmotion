// 从 MCP 工具注册表生成 /ai/docs、/ai/tools.json、/ai/server.json。改了工具后运行：node scripts/build-mcp-docs.mjs
import fs from "node:fs";
import path from "node:path";
import { buildDocs } from "../api/_lib/mcp/docs.js";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const files = buildDocs(fs.readFileSync(path.join(root, "public/ai/index.html"), "utf8"));
for (const [file, content] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
  console.log(`wrote ${file} (${content.length} bytes)`);
}
