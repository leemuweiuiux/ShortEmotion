// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { initInsights } from "../public/admin/insights.js";
import { classify, clientFamily, toolMonitor } from "../api/_lib/mcp/metrics.js";
import { once } from "node:events";

it("distinguishes confirmed results from missing data, tool errors and RPC failures", async () => {
  expect(classify("bad data", 1)).toBeNull();
  expect(classify('{"id":1,"result":{}}', 2)).toBeNull();
  expect(classify('{"id":1,"error":{"code":-32602}}', 1)).toBe("input");
  expect(classify('{"id":1,"result":{"isError":true,"structuredContent":{"code":"insufficient_points"}}}', 1)).toBe("points");
  expect(clientFamily("Claude-Desktop/1.0")).toBe("Claude");
  expect(clientFamily("node")).toBeNull();
  const m = toolMonitor(1);
  const frame = 'event: message\ndata: {"id":1,"result":{"content":[]}}\n\n';
  let out = "";
  m.stream.on("data", chunk => { out += chunk; });
  m.stream.write(frame.slice(0,15));
  m.stream.end(frame.slice(15));
  await once(m.stream,"end");
  expect(out).toBe(frame);
  expect(m.result()).toBe("ok");
});

it("loads and switches the MCP report, escapes names and excludes unknown results", async () => {
  document.body.innerHTML = readFileSync("public/admin/index.html","utf8").replace(/<link[^>]*>|<script[^>]*>[\s\S]*?<\/script>/g,"");
  const $ = s => document.querySelector(s);
  const api = vi.fn(async () => ({
    days:30,today:"2026-12-28",calls:8,known:2,ok:1,users:2,newUsers:2,activated:1,keys:2,
    visits:3,funnel:[2,1,1,0,0],prior:0,retained:0,spent:5,refund:5,
    trend:[{day:"2026-12-28",calls:8,users:2}],tools:[{tool:"<img>",calls:8,known:0,ok:0,users:2}]
  }));
  const insights = initInsights({api,$,toast:vi.fn()});
  await insights.load("mcp");
  expect(api).toHaveBeenCalledWith("action=insights-mcp&days=30");
  expect($("#mc-body").textContent).toContain("成功率50.0%");
  expect($("#mc-body").textContent).toContain("6 次结果未知");
  expect($("#mc-body img")).toBeNull();
  expect($("#mc-body svg")).toBeTruthy();
  $("#mc-days").value="7";
  $("#mc-days").dispatchEvent(new Event("change"));
  expect(api).toHaveBeenCalledWith("action=insights-mcp&days=7");
});
