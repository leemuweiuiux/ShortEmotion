// 用户协议 /terms、隐私政策 /privacy（2026-10-24 与产品确认）：运营者 pai（2026-11-06 改为 LFJ、MWL、KOMI），联系邮箱 pai.product.manager@gmail.com；
// 登录页不用勾选：点击「发送验证码」即表示同意，按钮下方写明（不另外强调境外）；登录页与个人页面最底部放两份文件的链接；
// 注销先用邮件申请（15 个工作日内处理）；未满 18 周岁需监护人同意。
// 2026-12-04 改为正式产品规格：运营者「LFJMWL 工作室」；登录页勾选同意协议与隐私政策，境外处理单独勾选（预设不勾），
// 产品更新邮件选填；新增 Cookie 政策、退款政策；设置里自助注销；同意记录带版本。
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const EMAIL = "pai.product.manager@gmail.com";

describe("用户协议与隐私政策页面", () => {
  it("两份文件都是公开页面：有改写、不经过登录判断", () => {
    const vercel = JSON.parse(read("vercel.json"));
    for (const path of ["/terms", "/terms/", "/privacy", "/privacy/", "/cookies", "/refund", "/changelog"]) {
      expect(vercel.rewrites.some((r) => r.source === path && existsSync(resolve(root, "public", r.destination.slice(1)))), path).toBe(true);
    }
    const matcher = read("middleware.js").match(/matcher:\s*\[([^\]]*)\]/)[1];
    expect(matcher).not.toMatch(/"\/(terms|privacy|cookies|refund|changelog)/);
  });

  it("写明运营者、联系邮箱、版本与生效日期", () => {
    for (const file of ["public/terms/index.html", "public/privacy/index.html", "public/cookies/index.html", "public/refund/index.html"]) {
      const html = read(file);
      expect(html).toContain("<span>运营者 LFJMWL 工作室</span>");
      expect(html).not.toContain("LFJ、MWL、KOMI");
      expect(html).not.toMatch(/运营者[ ：]pai|由 pai|pai（以下简称/);
      expect(html).toContain(`mailto:${EMAIL}`);
      expect(html).toMatch(/<span>版本 \d+\.\d+<\/span> · <span>生效日期 2026 年 \d+ 月 \d+ 日<\/span>/);
      expect(html).toContain('/legal/legal.js?v=');
    }
  });

  it("2.0 版：昵称由系统分配、每 30 天可换；点赞只计数；数据库现行版本与页面日期一致", () => {
    const privacy = read("public/privacy/index.html");
    const terms = read("public/terms/index.html");
    for (const html of [privacy, terms]) {
      expect(html).toMatch(/<span>版本 2\.0<\/span> · <span>生效日期 2026 年 12 月 5 日<\/span>/);
      expect(html).not.toContain("匿名代号");
    }
    expect(privacy).toContain("每 30 天可换一次");
    expect(privacy).toContain("他人看不到是谁点的");
    expect(terms).toContain("以你的昵称");
    expect(read("supabase/migrations/20261204120000_admin_insights_ops_legal.sql")).toContain("'terms', '2026-12-05', 'privacy', '2026-12-05', 'cross_border', '2026-12-05'");
  });

  it("用户协议：积分充值不退款、MCP Key 规则、注销清零", () => {
    const html = read("public/terms/index.html");
    expect(html).toContain("积分一经到账，不支持退款");
    expect(html).toContain("MCP Key 等同于你的账号凭证");
    expect(html).toContain("剩余积分（包括付费获得的积分）一并清零");
    expect(html).toContain('href="/refund"');
  });

  it("用户协议：投资风险提示、积分无现金价值、未成年人需监护人同意", () => {
    const html = read("public/terms/index.html");
    expect(html).toContain("不构成任何投资建议");
    expect(html).toContain("积分不具有现金价值");
    expect(html).toContain("未满 18 周岁的未成年人，应在监护人");
  });

  it("隐私政策：列出处理者与存储地点、保存期限、邮件注销", () => {
    const html = read("public/privacy/index.html");
    for (const name of ["Supabase", "Vercel", "Resend", "Google Fonts"]) expect(html).toContain(name);
    expect(html).toContain("它们的服务器位于中国境外");
    expect(html).toContain("需要你单独同意");
    for (const place of ["韩国（首尔）", "日本（东京）、美国"]) expect(html).toContain(place);
    expect(html).toContain("30 天，到期自动删除");
    expect(html).toContain("每人保留最近 10 条");
    expect(html).toContain("设置 → 注销账号");
    expect(html).toContain("15 个工作日内");
  });
});

describe("登录页与个人页面的入口", () => {
  it("登录页：一键同意弹层逐条列明协议与隐私政策、境外存储（单独同意），不预先勾选，也不在登录时询问产品更新邮件", () => {
    const html = read("public/login/index.html");
    expect(html).toContain('id="agree-sheet" class="agree-sheet" hidden');
    expect(html).toContain("<b>用户协议与隐私政策</b>");
    expect(html).toContain("<b>境外存储（单独同意）</b>");
    expect(html).toContain(">同意并发送验证码</button>");
    expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
    expect(html).not.toContain("agree-mail");
    expect(html).toMatch(/<footer class="legal-links"><a href="\/terms">用户协议<\/a>.*<a href="\/privacy">隐私政策<\/a><\/footer>\s*<\/main>/);
  });

  it("登录页脚本：未同意先弹出确认，不发验证码；同意后直接发送，登录成功后记录同意（不含产品更新邮件）", () => {
    const js = read("public/login/login.js");
    expect(js).toMatch(/if \(agreedEmail !== email\) \{\s*openAgreeSheet\(\);\s*return;/);
    expect(js).toContain("emailForm.requestSubmit()");
    expect(js).toContain("action=consent");
    expect(js).not.toContain('kind: "marketing"');
  });

  it("设置页（个人中心右上角）：外观、积分流水、用户协议、隐私政策、退出登录", () => {
    const html = read("public/account/settings/index.html");
    const order = ["data-theme-choice", "data-mail=", 'href="/account/points"', 'href="/terms"', 'href="/privacy"', 'href="/cookies"', 'href="/refund"', 'id="logout"', 'href="/account/delete"'].map((text) => html.indexOf(text));
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const center = read("public/account/index.html");
    expect(center).toContain('href="/account/settings"');
    expect(center).not.toMatch(/id="logout"|data-theme-choice|id="ledger"|href="\/terms"/);
  });

  it("繁体切换涵盖两份文件的文字", () => {
    const script = read("scripts/short-emotion/build-hant-map.mjs");
    expect(script).toContain('"public/terms/index.html"');
    expect(script).toContain('"public/privacy/index.html"');
  });
});

describe("公开页面不能引用登录判断之内的资源（未登录时会被转去登录页，页面没有版面）", () => {
  const matcher = read("middleware.js").match(/matcher:\s*\[([^\]]*)\]/)[1].match(/"[^"]+"/g).map((item) => item.slice(1, -1));
  const guarded = (path) => matcher.some((pattern) => pattern.endsWith("/:path*") ? path.startsWith(pattern.slice(0, -"/:path*".length) + "/") : path === pattern);
  for (const file of ["public/terms/index.html", "public/privacy/index.html", "public/cookies/index.html", "public/refund/index.html", "public/changelog/index.html", "public/login/index.html", "public/about/index.html"]) {
    it(file, () => {
      const html = read(file);
      const assets = [...html.matchAll(/<(?:link|script)[^>]+(?:href|src)="(\/[^"?]+)/g)].map((m) => m[1]);
      expect(assets.length).toBeGreaterThan(0);
      expect(assets.filter(guarded)).toEqual([]);
    });
  }
  it("两份文件只靠 /legal/legal.css 排版", () => {
    for (const file of ["public/terms/index.html", "public/privacy/index.html"]) {
      const html = read(file);
      expect(html).not.toContain("/account/account.css");
      expect(html).toMatch(/<body class="[^"\n]*\blegal-page\b[^"\n]*">/);
    }
  });
});
