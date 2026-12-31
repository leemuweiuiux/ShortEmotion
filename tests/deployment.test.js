// 独立部署的配置检查：网址路由（vercel.json）、数据任务（GitHub Actions）、仓库名。
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "..");
const workflow = readFileSync(resolve(root, ".github/workflows/short-emotion.yml"), "utf8");
const vercel = JSON.parse(readFileSync(resolve(root, "vercel.json"), "utf8"));

const SHORT_EMOTION_CRON = "7,37 1-8 * * 1-5";
const PAGE = "/short-emotion/index.html";

describe("网址：介绍页、登录页与看板", () => {
  const rewrites = Object.fromEntries((vercel.rewrites || []).map((r) => [r.source, r.destination]));
  const redirects = Object.fromEntries((vercel.redirects || []).map((r) => [r.source, r.destination]));

  it("介绍页 /about、登录页 /login、首页 /home 是独立页面；/ 到 /about（已登录时 middleware 把 / 送到首页）", () => {
    expect(redirects["/"]).toBe("/about");
    expect(redirects["/home"]).toBeUndefined();
    for (const page of ["about", "login", "account", "home"]) {
      expect(rewrites[`/${page}`]).toBe(`/${page}/index.html`);
      expect(rewrites[`/${page}/`]).toBe(`/${page}/index.html`);
      expect(() => readFileSync(resolve(root, `public/${page}/index.html`))).not.toThrow();
    }
  });

  it("底部 Tab 按 市场 → 题材 → 个股 排（2026-12-02）：资金流向在题材页，涨停情绪与金价在市场页", () => {
    const tabs = readFileSync(resolve(root, "public/shared/primary-tabs.js"), "utf8");
    const order = ["/home", "/funds", "/themes", "/watchlist", "/account"].map((href) => tabs.indexOf(`["${href}"`));
    expect(order.every((pos, i) => pos > 0 && (i === 0 || pos > order[i - 1]))).toBe(true);
    expect(tabs).toContain('["/funds", "市场"');
    expect(tabs).not.toContain('"资金"');
    const themes = readFileSync(resolve(root, "public/themes/index.html"), "utf8");
    const market = readFileSync(resolve(root, "public/funds/index.html"), "utf8");
    for (const id of ["anomaly-card", "sectorflow-card", "secondwave-card", "events-card"]) expect(themes).toContain(`id="${id}"`);
    for (const id of ["limitup-card", "gold-card"]) expect(themes).not.toContain(`id="${id}"`);
    // 市场页卡片顺序（2026-12-10）：决策结论（2026-12-31 提到最前）→ 涨停情绪 → 宽基ETF → 全球联动 → 宏观流动性 → 金价 → QDII；主动ETF持仓（2026-12-14，Exp）排最后
    expect([...market.matchAll(/<section id="([\w-]+)"/g)].map((m) => m[1])).toEqual(["decision-card", "limitup-card", "etf-home-card", "global-linkage-card", "macro-card", "gold-card", "qdii-card", "active-etf-card"]);
    expect(market).not.toContain('id="sectorflow-card"');
    expect(market).toContain('<div class="nav-title" role="heading" aria-level="1">市场</div>');
  });

  it("左上角一律是 Logo：看板详情页的 Logo 回到所属一级页面，不用返回箭头（2026-12-11）", () => {
    const header = readFileSync(resolve(root, "public/shared/global-header.js"), "utf8");
    expect(header).toContain("logo.href=parent?.[0] || '/about'");
    expect(header).not.toContain("ds-back");
    expect(readFileSync(resolve(root, "public/shared/ds.css"), "utf8")).not.toContain("ds-back");
  });

  it("介绍页底部是「登录」按钮，指向 /login", () => {
    const html = readFileSync(resolve(root, "public/about/index.html"), "utf8");
    expect(html).toMatch(/<a class="drawer-cta" href="\/login">登录<\/a>/);
  });

  it("介绍页：保留个股查询、四个看板与公开入口，不提积分与更新频率", () => {
    const html = readFileSync(resolve(root, "public/about/index.html"), "utf8");
    expect(html).toMatch(/<form class="ta-tile" action="\/technicalanalysis" method="get"/);
    for (const href of ["/home", "/themes", "/funds", "/watchlist", "/market", "/news"]) expect(html).toContain(`<a class="board-link" href="${href}"`);
    expect(html).toContain("看懂A股情绪与走势");
    expect(html).not.toContain("积分");
    expect(html).not.toContain("每个交易日");
    expect(html).not.toContain("更多看板陆续上线");
  });

  it("介绍页固定主标题，公开行情和每日看点先于登录后功能，沿用首页布局", () => {
    const html = readFileSync(resolve(root, "public/about/index.html"), "utf8");
    const code = readFileSync(resolve(root, "public/about/about.js"), "utf8");
    expect(html).toContain("<h1>指数之外，看懂真正的市场。</h1>");
    expect(code).not.toContain("setInterval(");
    const order = ['id="market"', 'id="news"', 'id="features"', 'class="ta-tile"'].map(key => html.indexOf(key));
    expect(order.every((at, i) => at >= 0 && (!i || at > order[i - 1]))).toBe(true);
    for (const sheet of ["/short-emotion/twsvp.css", "/home/home.css", "/shared/wide-layout.css"]) {
      expect(html).toContain('href="' + sheet);
    }
  });

  it("邀请好友在 /account/invite；个人页面有入口", () => {
    for (const path of ["/account/invite", "/account/invite/"]) expect(rewrites[path]).toBe("/account/invite/index.html");
    expect(readFileSync(resolve(root, "public/account/index.html"), "utf8")).toContain('href="/account/invite"');
  });

  it("邀请码只出现在邀请卡：看板与个股分析的导出不带邀请码", () => {
    for (const file of ["public/short-emotion/app.js", "public/technical-analysis/ta.js"]) {
      expect(readFileSync(resolve(root, file), "utf8"), file).not.toMatch(/invite|邀请码/);
    }
  });

  it("个人页面的积分卡：注册当天还没填邀请码的新用户，在签到的位置补填", () => {
    for (const [html, js] of [["public/account/index.html", "public/account/account.js"]]) {
      expect(readFileSync(resolve(root, html), "utf8"), html).toContain('id="invite-entry"');
      const code = readFileSync(resolve(root, js), "utf8");
      expect(code, js).toContain("mountInviteEntry(");
      expect(code, js).toContain("payload.inviteEligible");
    }
    const entry = readFileSync(resolve(root, "public/shared/invite-entry.js"), "utf8");
    expect(entry).toContain('"/api/auth?action=invite-redeem"');
    expect(entry).toContain('const KEY = "se_invite"');
  });

  it("登录页有选填的邀请码，介绍页会记下邀请链接里的邀请码", () => {
    expect(readFileSync(resolve(root, "public/login/index.html"), "utf8")).toMatch(/<input id="invite"[^>]*>/);
    const about = readFileSync(resolve(root, "public/about/about.js"), "utf8");
    expect(about).toContain('localStorage.setItem("se_invite"');
    expect(readFileSync(resolve(root, "public/login/login.js"), "utf8")).toContain('const INVITE_KEY = "se_invite"');
  });

  it("个股技术分析在 /technicalanalysis", () => {
    for (const path of ["/technicalanalysis", "/technicalanalysis/"]) expect(rewrites[path]).toBe("/technical-analysis/index.html");
    expect(vercel.functions["api/technical-analysis.js"].maxDuration).toBe(60);
  });

  it("短线情绪看板在 /shortemotion/cn", () => {
    for (const path of ["/shortemotion/cn", "/shortemotion/cn/"]) expect(rewrites[path]).toBe(PAGE);
    expect(redirects["/shortemotion"]).toBe("/shortemotion/cn");
    expect(rewrites["/qdiitrend"]).toBe("/qdii/index.html");
    expect(rewrites["/qdii/data.json"]).toBe("/api/market-data?__se_board=qdii");
    expect(redirects["/qdii"]).toBe("/qdiitrend");
  });

  it("旧网址都跳到新网址（不经过二次跳转）", () => {
    const expected = {
      "/cn": "cn", "/cn/": "cn", "/cn-short-emotion": "cn", "/cn-short-emotion/": "cn", "/short-emotion": "cn",
      // 已下线的台股、港股看板：旧链接都回到 A股
      "/tw": "cn", "/tw/": "cn", "/tw-short-emotion": "cn", "/tw-short-emotion/": "cn",
      "/shortemotion/tw": "cn", "/shortemotion/tw/": "cn", "/shortemotion/hk": "cn", "/shortemotion/hk/": "cn"
    };
    for (const [path, market] of Object.entries(expected)) expect(redirects[path]).toBe(`/shortemotion/${market}`);
    for (const destination of Object.values(redirects)) expect(redirects[destination]).toBeUndefined();
  });

  it("页面里的站内链接都指向存在的网址", () => {
    const known = new Set([...Object.keys(rewrites), ...Object.keys(redirects)]);
    // 展开 /decision/:page(a|b) 这类带选项的规则
    for (const source of [...known]) {
      const match = /^(.*):\w+\(([^)]+)\)$/.exec(source);
      if (match) for (const option of match[2].split("|")) known.add(match[1] + option);
    }
    for (const file of ["public/short-emotion/index.html", "public/about/index.html", "public/login/index.html", "public/account/index.html", "public/account/edit/index.html", "public/account/points/index.html", "public/account/settings/index.html", "public/account/invite/index.html", "public/home/index.html", "public/technical-analysis/index.html", "public/sectorflow/index.html"]) {
      const html = readFileSync(resolve(root, file), "utf8");
      const links = [...html.matchAll(/<a[^>]+href="(\/[^"#?]*)"/g)].map((m) => m[1]);
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) expect(known.has(link), `${file}: ${link}`).toBe(true);
    }
  });

  it("页面引用的静态文件都存在", () => {
    for (const [file, prefix] of [["public/short-emotion/index.html", "short-emotion"], ["public/about/index.html", "(?:about|short-emotion)"], ["public/login/index.html", "(?:about|login|short-emotion)"], ["public/account/index.html", "(?:about|login|account|short-emotion)"], ["public/account/settings/index.html", "(?:about|account|short-emotion)"], ["public/account/invite/index.html", "(?:about|account|short-emotion)"], ["public/home/index.html", "(?:home|technical-analysis|short-emotion)"], ["public/technical-analysis/index.html", "(?:technical-analysis|short-emotion)"], ["public/sectorflow/index.html", "(?:sectorflow|short-emotion)"]]) {
      const html = readFileSync(resolve(root, file), "utf8");
      const refs = [...html.matchAll(new RegExp(`(?:href|src|srcset)="(\\/${prefix}\\/[^"?]+\\.[a-z0-9]+)`, "g"))].map((m) => m[1]);
      expect(refs.length).toBeGreaterThan(3);
      for (const ref of refs) expect(() => readFileSync(resolve(root, "public", `.${ref}`)), ref).not.toThrow();
    }
  });
});

describe("流量统计", () => {
  it("每个页面都加载 Vercel Web Analytics（只记页面浏览量）", () => {
    for (const file of ["public/about/index.html", "public/login/index.html", "public/home/index.html", "public/technical-analysis/index.html", "public/sectorflow/index.html", "public/short-emotion/index.html", "public/account/index.html", "public/account/edit/index.html", "public/account/points/index.html", "public/account/settings/index.html", "public/account/invite/index.html"]) {
      const html = readFileSync(resolve(root, file), "utf8");
      expect(html, file).toContain('<script defer src="/_vercel/insights/script.js"></script>');
      expect(html, file).not.toMatch(/googletagmanager|google-analytics/);
    }
  });
});

describe("手机输入体验", () => {
  it("输入框字号不小于 16px（否则 iPhone 聚焦会放大页面且不还原）", () => {
    for (const file of ["public/technical-analysis/ta.css", "public/account/account.css", "public/login/login.css", "public/home/home.css", "public/short-emotion/twsvp.css", "public/about/about.css"]) {
      const css = readFileSync(resolve(root, file), "utf8");
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/\b(input|select|textarea)\b/.test(selector) || /::?(placeholder|-webkit)/.test(selector)) continue;
        const size = body.match(/font-size:\s*(\d+)px/);
        if (size) expect(Number(size[1]), `${file}: ${selector.trim()}`).toBeGreaterThanOrEqual(16);
      }
    }
  });
});

describe("页面脚本", () => {
  it("介绍页、登录页、共用模块 import 的文件都存在，简繁字表版本号一致", () => {
    const files = ["public/about/about.js", "public/login/login.js", "public/account/account.js", "public/account/settings.js", "public/account/invite.js", "public/shared/invite-entry.js", "public/shared/lang.js", "public/short-emotion/app.js", "public/home/home.js", "public/technical-analysis/ta.js", "public/sectorflow/sectorflow.js", "public/shared/nav-account.js"];
    const versions = new Set();
    for (const file of files) {
      const code = readFileSync(resolve(root, file), "utf8");
      for (const [, path, version] of code.matchAll(/from "(\/[^"?]+|\.\/[^"?]+)(?:\?v=(\d+))?"/g)) {
        const target = path.startsWith("./") ? resolve(root, file, "..", path) : resolve(root, "public", `.${path}`);
        expect(() => readFileSync(target), `${file} → ${path}`).not.toThrow();
        if (path.endsWith("hant-map.js")) versions.add(version);
      }
    }
    expect([...versions]).toHaveLength(1);
  });

  it("中间件只拦介绍页以外的入口：/、/login、首页、看点、个股分析、板块资金、涨停情绪、个人页面、看板、管理后台", async () => {
    const { config } = await import("../middleware.js");
    expect(config.matcher).toEqual(["/qdii/:path*", "/qdiitrend", "/qdiitrend/", "/watchlist", "/watchlist/:path*", "/themes", "/themes/", "/funds", "/funds/", "/secondwave", "/secondwave/", "/events", "/events/", "/gold", "/gold/", "/macro", "/macro/", "/decision", "/decision/", "/decision/:path*", "/activeetf", "/activeetf/", "/etfflow", "/etfflow/", "/etfflow/:path*", "/", "/login", "/login/", "/home", "/home/", "/kandian", "/kandian/", "/kandian/:path*", "/technicalanalysis", "/technicalanalysis/", "/sectorflow", "/sectorflow/", "/limitup", "/limitup/", "/account/:path*", "/oauth/authorize", "/oauth/authorize/", "/board", "/board/", "/shortemotion/:path*", "/admin", "/admin/:path*"]);
  });
});

describe("页面文字：不到处标注数据供应商", () => {
  const visible = (code) => code
    .replace(/\/\/[^\n]*/g, "")                       // 注释
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/function plain\([\s\S]*?\n}\n/, "");    // 去除供应商字样的函数本身

  it("看板、首页、个股分析、板块资金、涨停情绪与登录页不出现 Wind / 万得", () => {
    for (const file of ["public/short-emotion/index.html", "public/short-emotion/app.js", "public/login/index.html", "public/login/login.js", "public/account/index.html", "public/account/account.js", "public/account/invite/index.html", "public/account/invite.js", "public/home/index.html", "public/home/home.js", "public/technical-analysis/index.html", "public/technical-analysis/ta.js", "public/sectorflow/index.html", "public/sectorflow/sectorflow.js", "public/limitup/index.html", "public/limitup/limitup.js", "public/shared/nav-account.js", "public/events/index.html", "public/events/events.js"]) {
      const text = visible(readFileSync(resolve(root, file), "utf8")).replace(/window|Window/g, "");
      expect(text, file).not.toMatch(/Wind|万得|萬得/);
    }
  });

  it("介绍页只在「用 Wind MCP 数据搭建」一节介绍数据来源", () => {
    const html = readFileSync(resolve(root, "public/about/index.html"), "utf8").replace(/window/g, "");
    const section = html.match(/<section class="data-source">[\s\S]*?<\/section>/)?.[0] || "";
    expect(section).toContain("Wind Alice Market 的 MCP 服务");
    expect(html.replace(section, "")).not.toMatch(/Wind|万得/);
  });
});

describe("数据任务（GitHub Actions）", () => {
  it("工作日 09:07–16:37（北京时间）每 30 分钟运行，避开整点并留收盘后补抓", () => {
    const schedules = [...workflow.matchAll(/-\s*cron:\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(schedules).toEqual(['17,47 9-10 * * 1-5', SHORT_EMOTION_CRON]);
    expect(workflow).toContain("github.event_name == 'schedule'");
    expect(workflow).toContain("inputs.target == 'sectorflow-history'");
    expect(workflow).toContain('--history-only');
  });

  it("手动运行的参数与页面「刷新」发送的一致，标题带市场", async () => {
    for (const input of ["target:", "force:", "market:"]) expect(workflow).toContain(`      ${input}`);
    expect(workflow).toContain("format('short-emotion {0} refresh', inputs.market)");
  });

  it("vercel.json 没有定时任务（Hobby 计划不支持每天多次）", () => {
    expect(vercel.crons).toBeUndefined();
  });
});

describe("仓库", () => {
  it("刷新与读数据都指向 leemuweiuiux/ShortEmotion", async () => {
    delete process.env.SHORT_EMOTION_REPO;
    const github = await import("../api/_lib/short-emotion/github.js");
    expect(github.DATA_RAW_BASE).toBe("https://raw.githubusercontent.com/leemuweiuiux/ShortEmotion");

    process.env.GITHUB_ACTIONS_TOKEN = "test-token";
    const calls = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      calls.push(String(url));
      if (String(url).includes("/runs?")) return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
      return new Response(null, { status: 204 });
    };
    try {
      await github.requestRefresh("cn");
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.GITHUB_ACTIONS_TOKEN;
    }
    expect(calls.at(-1)).toBe("https://api.github.com/repos/leemuweiuiux/ShortEmotion/actions/workflows/short-emotion.yml/dispatches");
  });
});

describe("设计 Demo 子网域 demo.lfjmwl.com", () => {
  const DEMO_HOST = { type: "host", value: "demo.lfjmwl.com" };
  const onDemo = (rule) => (rule.has || []).some((h) => h.type === DEMO_HOST.type && h.value === DEMO_HOST.value);

  it("主站的 / → /about 不作用在 demo 网域；demo 网域的 / 由 middleware 送到 /study1", async () => {
    const home = vercel.redirects.find((r) => r.source === "/");
    expect(home.destination).toBe("/about");
    expect(home.missing).toEqual([DEMO_HOST]);
    const { default: middleware } = await import("../middleware.js");
    const res = await middleware(new Request("https://demo.lfjmwl.com/"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("/study1");
  });

  it("demo 网域的一层路径改写到 public/demo/<名称>/index.html，且排在主站改写之前", () => {
    const demo = vercel.rewrites.filter(onDemo);
    expect(demo.map((r) => r.source)).toEqual(["/:name", "/:name/"]);
    for (const rule of demo) expect(rule.destination).toBe("/demo/:name/index.html");
    expect(vercel.rewrites.slice(0, demo.length)).toEqual(demo);
  });

  it("旧网址 /like 在 demo 网域上转到 /study1", () => {
    const moved = vercel.redirects.filter(onDemo);
    expect(moved.map((r) => r.source)).toEqual(["/like", "/like/"]);
    for (const rule of moved) expect(rule.destination).toBe("/study1");
  });

  it("点赞反馈 Demo（study1，手机版，简体）是完整的独立页面", () => {
    const html = readFileSync(resolve(root, "public/demo/study1/index.html"), "utf8");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<html lang=\"zh-Hans\">");
    expect(html).toContain("<title>点赞反馈 Demo</title>");
    expect(html).toContain('<meta name="robots" content="noindex">');
  });

  it("Study 3 实验页：流程同 study2，点赞后在页面内填 PAD 12 题（1–5 分），全部作答才能继续", () => {
    const html = readFileSync(resolve(root, "public/demo/study3/index.html"), "utf8");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>点赞研究 Study 3</title>");
    expect(html).toContain("var STORE = 'study3.sessions.v1';");
    expect(html).toContain("['愤怒的', '有活力的']");
    expect(html).toContain("['有影响力的', '被影响的']");
    expect(html).toContain("type: 'scale', n: 5, left: pair[0], right: pair[1]");
    expect(html).toContain("还有第 ");
    expect(html).toContain("if (feed !== 'base') heart.classList.add('red');");
    // 每轮问卷提交后上传 Supabase（只写不读），失败排队重试
    expect(html).toContain("/rest/v1/rpc/study3_submit");
    const sql = readFileSync(resolve(root, "supabase/migrations/20261101090000_study3.sql"), "utf8");
    expect(sql).toContain("create function public.study3_submit(");
    expect(sql).toContain("revoke all on study_private.sessions, study_private.rounds from public, anon, authenticated;");
    expect(sql).toContain("q <@ array[1, 2, 3, 4, 5]::smallint[]");
  });

  it("study3 runs consent, the baseline survey and a per-round trigger check before PAD", () => {
    const html = readFileSync(resolve(root, "public/demo/study3/index.html"), "utf8");
    expect(html).toContain('id="vConsent"');
    expect(html).toContain('id="vDecline"');
    expect(html).toContain('id="vSurvey"');
    expect(html).toContain("title: '是否同意参与本次调研'");
    expect(html).toContain("title: '当我有正面情绪时，别人很容易就能看出我的感受'");
    expect(html).toContain("em: '还没意识到就已经开始做的'");
    expect(html).toContain("title: '当前体验的触发形式是？', type: 'single', opts: ['单击', '双击', '连击']");
    expect(html).toContain("survey: s.survey");
    const sql = readFileSync(resolve(root, "supabase/migrations/20261101160000_study3_survey.sql"), "utf8");
    expect(sql).toContain("add column if not exists survey jsonb");
    expect(sql).toContain("add column if not exists trigger_answer text");
    expect(sql).toContain("as trigger_check");
    expect(sql).toContain("revoke all on study_private.study3_export from public, anon, authenticated;");
  });

  it("Study 2/3 实验页：触发顺序由编号后两位决定，6 种排列轮替，同一编号固定", () => {
    for (const page of ["study2", "study3"]) {
      const html = readFileSync(resolve(root, `public/demo/${page}/index.html`), "utf8");
      expect(html).not.toContain("function shuffle(");
      expect(html).toContain("var order = orderFor(id);");
      const src = html.slice(html.indexOf("var ORDERS = ["), html.indexOf("var order = orderFor(id);"));
      const fn = src.slice(0, src.indexOf("\n  }\n") + 4);
      const orderFor = new Function(`${fn}; return orderFor;`)();
      expect(orderFor("101")).toEqual(["single", "double", "triple"]);
      expect(orderFor("102")).toEqual(["double", "single", "triple"]);
      expect(orderFor("107")).toEqual(orderFor("101"));
      expect(orderFor("301")).toEqual(orderFor("101"));
      const six = new Set(["01", "02", "03", "04", "05", "06"].map((n) => orderFor("2" + n).join(">")));
      expect(six.size).toBe(6);
      expect(html).toContain("v.slice(1) === '00'");
    }
  });

  it("Study 2 实验页上传 Supabase（与 study3 分表，不含问卷题）", () => {
    const html = readFileSync(resolve(root, "public/demo/study2/index.html"), "utf8");
    expect(html).toContain("/rest/v1/rpc/study2_submit");
    expect(html).toContain("var OUTBOX = 'study2.outbox.v1';");
    expect(html).toContain("enqueue(S, R); nextRound();");
    expect(html).toContain("enqueue(S, null);");
    expect(html).not.toContain("study3_submit");
    expect(html).toContain('id="backfill"');
    expect(html).toContain("if (r.next_pressed_at == null || done[r.index] || queued[x.key + ':' + r.index]) return;");
    const sql = readFileSync(resolve(root, "supabase/migrations/20261106050000_study2.sql"), "utf8");
    expect(sql).toContain("create function public.study2_submit(");
    expect(sql).toContain("revoke all on study_private.study2_export from public, anon, authenticated;");
    expect(sql).not.toMatch(/\bq smallint/);
  });

  it("Study 2 实验页：编号首位决定组别，卡片与反馈沿用 study1，基线组点赞后不变", () => {
    const html = readFileSync(resolve(root, "public/demo/study2/index.html"), "utf8");
    const study1 = readFileSync(resolve(root, "public/demo/study1/index.html"), "utf8");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain("var GROUPS = { '1': 'base', '2': 'color', '3': 'anim', '4': 'text' };");
    expect(html).toContain("if (feed !== 'base') heart.classList.add('red');");
    expect(html).toContain("var HOLD_MS = 4000;");
    // 刺激的关键样式与 study1 逐字相同
    for (const rule of [".heart.red path { fill-opacity: 1; }", "@keyframes pop {", "animation: plus 2.4s ease forwards;", "var WIN = 350;"]) {
      expect(study1).toContain(rule);
      expect(html).toContain(rule);
    }
  });
});

describe("面向用户的文案", () => {
  // 页面、提示与导出图片里不出现工程用语；加载中用骨架，不写「读取中」。法律文件与 MCP 文档除外。
  const skip = /\/(demo|admin|terms|privacy|cookies|refund|ai)\/|hant-map\.js|vendor\//;
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = resolve(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(html|js)$/.test(name) && !skip.test(full.replaceAll("\\", "/"))) files.push(full);
    }
  };
  walk(resolve(root, "public"));
  const userText = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/(^|\s)\/\/.*$/gm, "$1");
  it("不出现快照、口径、样本、补齐、组件、读取中等用语", () => {
    const banned = /快照|口径|样本|补齐|沉淀|取数|置信度|导出组件|读取中|正在读取|正在加载/;
    const hits = files.flatMap((file) => {
      const text = userText(readFileSync(file, "utf8"));
      return [...text.matchAll(/(["'`>])([^"'`<\n]*[一-鿿][^"'`<\n]*)/g)]
        .map((m) => m[2]).filter((s) => banned.test(s)).map((s) => `${file.split("/public/")[1]}: ${s.slice(0, 60)}`);
    });
    expect(hits).toEqual([]);
  });
});
