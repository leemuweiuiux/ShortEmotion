// 「事件催化」去重：同一篇文章常由不同来源各返回一次，标题相同就只留一条，位置取最先出现的。
const keyOf = (item) => {
  const title = String(item?.title || "").replace(/\s+/g, "");
  return title || String(item?.content || "").replace(/\s+/g, "").slice(0, 80);
};
// 页面不标注数据供应商，所以供应商自己网站的链接不给出；重复时优先留有公开链接的那条
const isVendorLink = (url) => /^https?:\/\/[^/]*\b(?:wind\.com\.cn|windin\.com)(?:[:/]|$)/i.test(String(url || ""));
const hasPublicLink = (item) => /^https?:\/\//i.test(String(item?.url || "")) && !isVendorLink(item.url);

export function dedupeNews(items) {
  const kept = new Map();
  (items || []).forEach((item, index) => {
    const key = keyOf(item) || `#${index}`;
    const existing = kept.get(key);
    if (!existing || (!hasPublicLink(existing) && hasPublicLink(item))) kept.set(key, item);
  });
  return [...kept.values()].map((item) => {
    if (!isVendorLink(item?.url)) return item;
    const { url, ...rest } = item;
    return rest;
  });
}
