// 自助注销 /account/delete（需登录）：先向自己的邮箱发验证码（POST delete-otp），
// 勾选已了解后，带验证码提交（POST delete-account）；成功后服务器清除登录 cookie。
const $ = (s) => document.querySelector(s);
const post = async (action, body) => {
  const res = await fetch(`/api/auth?action=${action}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "操作失败，请稍后再试"), { retryAfter: data.retryAfter });
  return data;
};
const showError = (msg) => { const el = $("#delete-error"); el.textContent = msg || ""; el.hidden = !msg; };
let timer = null;
function countdown(seconds) {
  const btn = $("#delete-send");
  clearInterval(timer);
  let left = seconds;
  const tick = () => { btn.disabled = left > 0; btn.textContent = left > 0 ? `重新发送（${left} 秒）` : "重新发送"; left -= 1; if (left < 0) clearInterval(timer); };
  tick(); timer = setInterval(tick, 1000);
}
const update = () => { $("#delete-submit").disabled = !($("#delete-ack").checked && $("#delete-code").value.replace(/\D/g, "").length >= 6); };
fetch("/api/auth?action=me", { credentials: "same-origin", cache: "no-store" }).then((r) => r.json()).then((d) => { if (d.user?.email) $("#delete-email").textContent = d.user.email; }).catch(() => {});
$("#delete-send").addEventListener("click", async () => {
  showError("");
  $("#delete-send").disabled = true;
  try {
    await post("delete-otp");
    $("#delete-code-field").hidden = false;
    $("#delete-code").focus();
    countdown(60);
  } catch (error) {
    showError(error.message);
    if (error.retryAfter) countdown(Number(error.retryAfter)); else $("#delete-send").disabled = false;
  }
});
$("#delete-code").addEventListener("input", (e) => { e.target.value = e.target.value.replace(/\D/g, "").slice(0, 10); update(); });
$("#delete-ack").addEventListener("change", update);
$("#delete-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("#delete-submit").disabled) return;
  showError("");
  $("#delete-submit").disabled = true;
  $("#delete-submit").textContent = "注销中…";
  try {
    await post("delete-account", { token: $("#delete-code").value });
    try { sessionStorage.clear(); } catch {}
    $("#step-confirm").hidden = true;
    $("#step-done").hidden = false;
  } catch (error) {
    showError(error.message);
    $("#delete-submit").textContent = "确认注销";
    update();
  }
});
