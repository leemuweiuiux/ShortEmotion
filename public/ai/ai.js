const address = document.querySelector("#endpoint");
const status = document.querySelector("#copy-status");

if (location.hostname === "exp.lfjmwl.com") {
  address.value = "https://exp.lfjmwl.com/mcp";
  const config = document.querySelector("[data-mcp-config]");
  if (config) config.href = "/ai/mcp-exp.json";
}

document.querySelector("#copy-endpoint").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(address.value);
    status.textContent = "已复制 MCP 地址";
  } catch {
    address.focus();
    address.select();
    status.textContent = "地址已选中，请手动复制。";
  }
});
