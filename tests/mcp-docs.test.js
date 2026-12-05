import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { buildDocs } from "../api/_lib/mcp/docs.js";
import { TOOLS, SERVER } from "../api/_lib/mcp/registry.js";

describe("MCP docs", () => {
  const files = buildDocs(fs.readFileSync("public/ai/index.html", "utf8"));

  it("keeps the committed docs in sync with the tool registry (run node scripts/build-mcp-docs.mjs)", () => {
    for (const [file, content] of Object.entries(files)) expect(fs.readFileSync(file, "utf8"), file).toBe(content);
  });

  it("documents every tool with its schemas and price", () => {
    const catalog = JSON.parse(files["public/ai/tools.json"]);
    expect(catalog.tools.map((tool) => tool.name)).toEqual(TOOLS.map((tool) => tool.name));
    for (const tool of catalog.tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema.type).toBe("object");
      expect(tool.priceText).toBeTruthy();
    }
    for (const tool of TOOLS) expect(files["public/ai/docs/index.html"]).toContain(`id="${tool.name}"`);
  });

  it("describes the remote server for MCP registries with a secret Key header", () => {
    const manifest = JSON.parse(files["public/ai/server.json"]);
    expect(manifest.remotes[0]).toMatchObject({ type: "streamable-http", url: SERVER.endpoint, headers: [{ name: "Authorization", isSecret: true, isRequired: true }] });
    expect(manifest.version).toBe(SERVER.version);
  });
});
