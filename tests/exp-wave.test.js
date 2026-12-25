import {it,expect,vi,afterEach} from "vitest";
import {explain} from "../api/_lib/exp-wave.js";
import marketData from "../api/market-data.js";
import {requireSession} from "../api/_lib/session.js";
import normal,{readSecondWave} from "../api/_lib/second-wave/handler.js";
vi.mock("../api/_lib/session.js",async (original)=>({...await original(),requireSession:vi.fn()}));
vi.mock("../api/_lib/second-wave/handler.js",()=>({default:vi.fn(),readSecondWave:vi.fn()}));
afterEach(()=>{vi.clearAllMocks();vi.unstubAllGlobals()});

function fixture(amount=60) {
  const bars=[100,20,20,20,20,20,20,20,50,amount].map((amt,i)=>({
    d:"2026-12-"+(10+i), amt, c:100+i, chg:i===9?2.5:0
  }));
  const meta={tradeDate:bars.at(-1).d,generatedAt:"2026-12-19T08:00:00Z",window:35,
    benchmark:{chg:0.2},coverage:{snapshot:1,universe:1}};
  const item={code:"example",series:bars.map(({d,amt,chg})=>({d,amt,chg})),band:"待确认",
    ignition:Math.round(amount*10)/1000,launch2:Math.round((amount+50)*5)/1000};
  return [{meta,indices:[item]},{bars:{example:bars},tradeDate:meta.tradeDate,updatedAt:meta.generatedAt}];
}
it("uses unrounded amounts, preserves band and cached source",()=>{
  const [d,b]=fixture(59.96);
  const x=explain(d,b).indices[0];
  expect(x.evidence.checks.day.pass).toBe(false);
  expect(x.evidence.checks.pair.pass).toBe(false);
  expect(x.band).toBe("待确认");
  expect(d.indices[0].evidence).toBeUndefined();
  expect(explain(...fixture()).indices[0].evidence.checks.pair.pass).toBe(true);
});
it("rejects different dates, late cache and filled data",()=>{
  const [d,b]=fixture();
  expect(explain(d,{...b,tradeDate:"2026-12-01"})).toBe(d);
  expect(explain(d,{...b,updatedAt:"2026-12-19T11:00:00Z"})).toBe(d);
  b.bars.example.shift();
  expect(explain(d,b).indices[0].evidence).toBeUndefined();
});
it("does not invent excess performance or infer a rounded boundary",()=>{
  const [d,b]=fixture();
  for(const chg of [null,0.5]) {
    d.meta.benchmark.chg=chg;
    expect(explain(d,b).indices[0].evidence.checks.excess).toBeUndefined();
  }
  d.meta.coverage.snapshot=0;
  expect(explain(d,b).indices[0].evidence.checks.gain).toBeUndefined();
});
it("shows a retained launch on its own date",()=>{
  const [d,b]=fixture();
  Object.assign(d.indices[0],{band:"已启动",launchDay:2});
  expect(explain(d,b).indices[0].evidence.hold).toMatchObject({trigger:"2026-12-18",floor:107,close:109});
});
it("isolates Exp, preserves summary, checks session before data and reads bars only",async()=>{
  const req={method:"GET",headers:{host:"exp.lfjmwl.com"},query:{__se_board:"second-wave",resource:"explain"}};
  const res={setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()};
  await marketData({...req,headers:{host:"www.lfjmwl.com"}},res);
  await marketData({...req,query:{...req.query,resource:"summary"}},res);
  expect(normal).toHaveBeenCalledTimes(2);
  requireSession.mockRejectedValueOnce({statusCode:401,code:"login_required"});
  await marketData(req,res);
  expect(res.status).toHaveBeenCalledWith(401);
  expect(readSecondWave).not.toHaveBeenCalled();
  const [d,b]=fixture();
  readSecondWave.mockResolvedValue(d);
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json(b)));
  await marketData(req,res);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toMatch(/second-wave-data\/bars.json$/);
  expect(res.json.mock.calls.at(-1)[0].indices[0].evidence.checks.day.pass).toBe(true);
});
