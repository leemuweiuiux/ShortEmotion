// 生成对话卡片模板，再从 MCP 工具注册表生成 /ai/docs、/ai/tools.json、/ai/server.json。改了工具或卡片后运行：node scripts/build-mcp-docs.mjs
import fs from "node:fs";
import path from "node:path";
import { cardFiles } from "../api/_lib/mcp/cards/build.js";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const write = (files) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
    console.log(`wrote ${file} (${Buffer.byteLength(content)} bytes)`);
  }
};
write(cardFiles(root)); // 注册表会读取卡片模板，所以先写
const { buildDocs } = await import("../api/_lib/mcp/docs.js");
write(buildDocs(fs.readFileSync(path.join(root, "public/ai/index.html"), "utf8")));
