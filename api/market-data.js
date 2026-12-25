import sectorflow from "./_lib/sectorflow/handler.js";
import etfFlow from "./_lib/etf-flow/handler.js";
import limitup from "./_lib/limitup/handler.js";
import qdii from "./_lib/qdii/handler.js";
import expWave from "./_lib/exp-wave.js";
import secondWave from "./_lib/second-wave/handler.js";
import gold from "./_lib/gold/handler.js";
import events from "./_lib/events/handler.js";
import macro from "./_lib/macro/handler.js";
import activeEtf from "./_lib/active-etf/handler.js";
import decision from "./_lib/decision/handler.js";

const handlers = {
  sectorflow,
  "etf-flow": etfFlow,
  limitup,
  qdii,
  "second-wave": secondWave,
  gold,
  events,
  macro,
  activeetf: activeEtf,
  decision
};

// vercel.json maps each existing board URL to this function.
export default function marketData(req, res) {
  const board = req.query?.__se_board;
  if (board === "second-wave" && req.method === "GET" && req.query.resource === "explain"
      && req.headers?.host?.split(":")[0] === "exp.lfjmwl.com") return expWave(req, res);
  if (typeof board === "string" && Object.hasOwn(handlers, board)) return handlers[board](req, res);
  res.setHeader("Cache-Control", "no-store");
  return res.status(404).json({ error: "接口不存在" });
}
