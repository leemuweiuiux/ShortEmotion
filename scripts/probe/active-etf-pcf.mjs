// 探查 v3：试跑正式抓取脚本，输出到 probe-output/data
import { execFileSync } from "node:child_process";
execFileSync("node", ["scripts/active-etf/refresh.mjs", "probe-output/data"], { stdio: "inherit" });
