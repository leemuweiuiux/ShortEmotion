// Exp-only read model. Never modify the shared producer, snapshot or its cached objects.
import { requireSession } from "./session.js";
import { DATA_RAW_BASE, githubToken } from "./short-emotion/github.js";
import { readSecondWave } from "./second-wave/handler.js";
import { THRESHOLDS as T, priorDryUp, WINDOW_CALENDAR_DAYS } from "./second-wave/compute.js";

let cache;
async function readBars(generation) {
  if (cache?.generation === generation && Date.now() < cache.until) return cache.promise;
  const promise = (async () => {
    const signal = AbortSignal.timeout(4500);
    const suffix = "/second-wave-data/bars.json";
    let r = await fetch(DATA_RAW_BASE + suffix, {signal}).catch(() => null);
    if (!r?.ok) {
      const token = githubToken();
      if (!token) return null;
      r = await fetch("https://api.github.com/repos" + new URL(DATA_RAW_BASE).pathname +
        "/contents/bars.json?ref=second-wave-data", {signal,headers:{
          Accept:"application/vnd.github.raw+json",Authorization:"Bearer " + token,"User-Agent":"shortemotion"
        }});
    }
    return r.ok ? r.json() : null;
  })().catch(() => null);
  cache = { generation, promise, until:Date.now()+60000 };
  return promise;
}

const round = (n,d) => Math.round(n*10**d)/10**d;
const check = (value,limit,pass) => ({value,limit,pass});
export function evidenceFor(item, meta, raw) {
  const rows = item.series;
  if (!Array.isArray(rows) || rows.length < 8 || rows.at(-1).d !== meta.tradeDate ||
      !Array.isArray(raw) || meta.window !== WINDOW_CALENDAR_DAYS) return null;
  const byDate = new Map(raw.map(b => [b.d,b]));
  const win = rows.map(r=>byDate.get(r.d));
  // A missing original bar can represent a forward fill. Never attest to it.
  if (win.some((b,i)=> !b || !(b.c>0) || !Number.isFinite(b.amt) || b.amt<0 ||
       round(b.amt,2)!==rows[i].amt || (i && b.d<=win[i-1].d))) return null;
  const last = win.at(-1);
  const base = {version:1,day:meta.tradeDate,code:item.code};
  if (item.band==="已启动" && [2,3].includes(item.launchDay)) {
    const trigger=win.at(-item.launchDay), before=win.at(-item.launchDay-1);
    if (last.c<before.c) return null;
    return {...base,hold:{trigger:trigger.d,previous:before.d,close:last.c,floor:before.c}};
  }
  const peak = Math.max(...win.map(b=>b.amt));
  const avg = (last.amt+win.at(-2).amt)/2;
  if (!(peak>0) || round(last.amt/peak,3)!==item.ignition || round(avg/peak,3)!==item.launch2) return null;
  const checks = {
    day:check(last.amt,peak*T.ignition,last.amt/peak>=T.ignition),
    pair:check(avg,peak*T.launchConfirm,avg/peak>=T.launchConfirm)
  };
  const prior=priorDryUp(win,T.priorDry);
  if (prior.trough!=null) checks.dry=check(prior.trough*100,T.priorDry*100,prior.dry);
  const ret=rows.at(-1).chg;
  if (Number.isFinite(ret) && meta.coverage?.snapshot>0 && meta.coverage.snapshot===meta.coverage.universe) {
    checks.gain=check(ret,T.ignitionReturn,ret>=T.ignitionReturn);
    const bench=meta.benchmark?.chg;
    // Benchmark in snapshot is rounded to two decimals. Don't classify ambiguous boundaries.
    if (Number.isFinite(bench)) {
      const delta=ret-bench;
      if (Math.abs(delta-T.excessReturn)>0.005001)
        checks.excess=check(delta,T.excessReturn,delta>=T.excessReturn);
    }
  }
  return {...base,checks};
}

export function explain(data,raw) {
  const {meta}=data;
  const lag=Date.parse(raw?.updatedAt)-Date.parse(meta.generatedAt);
  if (!raw?.bars || raw.tradeDate!==meta.tradeDate || !(lag>=0 && lag<=60000)) return data;
  return {...data,indices:data.indices.map(item=>{
    if (!["已启动","待确认"].includes(item.band)) return item;
    const evidence=evidenceFor(item,meta,raw.bars[item.code]);
    return evidence ? {...item,evidence} : item;
  })};
}

export default async function expWave(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  try {
    await requireSession(req,res);
    const data=await readSecondWave();
    if (!data) return res.status(404).json({code:"not_ready",error:"收盘后发布本期数据"});
    const raw=await readBars(data.meta.generatedAt);
    let view=data;
    try { view=explain(data,raw); } catch { /* keep the original board available */ }
    return res.status(200).json(view);
  } catch(error) {
    return res.status(error.statusCode||503).json({code:error.code||"unavailable",error:"题材二波暂不可用"});
  }
}
