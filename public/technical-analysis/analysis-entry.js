// Only a matching, one-time explicit submit from the watchlist page may start analysis on entry.
export function analysisEntry(search, pending = "") {
  const params = new URLSearchParams(search);
  const view = params.get("view");
  const id = params.get("id");
  const q = (params.get("q") || "").trim();
  if (view) return { action: "view", code: view };
  if (id) return { action: "history", id };
  if (!/^[一-龥A-Za-z0-9.\-*]{2,30}$/.test(q)) return { action: "none" };
  if (pending && pending === q) return { action: "analyze", query: q };
  let code = q.toUpperCase();
  if (/^\d{6}$/.test(code)) {
    const market = /^(60|68|69)/.test(code) ? "SH" : /^(00|30)/.test(code) ? "SZ" : /^(4|8|92)/.test(code) ? "BJ" : "";
    if (market) code += "." + market;
  }
  if (/^\d{6}\.(SH|SZ|BJ)$/.test(code)) return { action: "view", code };
  return { action: "prefill", query: q };
}
