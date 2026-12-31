// 仅在本人主动选择时填入表单。成员昵称、团队实名沿用各自的保存和审核流程。
export function attachTashanProfile(input, field, state, anchor = input) {
  if (!input || !state.ssoEnabled || !state.user?.sso_sub) return;
  const sub = state.user.sso_sub;
  const nickname = field === "display_name";
  const label = nickname ? "昵称" : "姓名";
  if (anchor.nextElementSibling?.classList.contains("tashan-profile-tools")) anchor.nextElementSibling.remove();
  const row = document.createElement("div");
  row.className = "tashan-profile-tools";
  row.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;font-size:12px";
  const load = document.createElement("button");
  load.type = "button";
  load.className = input.classList.contains("cs-input") ? "cs-btn cs-btn-sm" : "chip-btn";
  load.textContent = "带入他山" + label;
  const link = document.createElement("a");
  link.href = "https://world.tashan.chat/sso/account";
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.style.color = "inherit";
  link.textContent = "修改他山资料 ↗";
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  row.append(load, link, status);
  anchor.after(row);
  load.onclick = async () => {
    const original = input.value;
    load.disabled = true;
    status.textContent = "读取中…";
    try {
      const response = await fetch("api/my/tashan-profile?field=" + field, { cache: "no-store" });
      if (response.status === 401) { status.textContent = "请重新登录他山账号"; return; }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (state.user?.sso_sub !== sub || data.sso_sub !== sub) {
        status.textContent = "账号已变更，请刷新页面";
        return;
      }
      if (!row.isConnected || !input.getClientRects().length || input.readOnly || input.value !== original) {
        status.textContent = "";
        return;
      }
      if (!data.value) { status.textContent = "他山用户中心尚未填写" + label; return; }
      if (Array.from(data.value).length > (nickname ? 40 : 24)) {
        status.textContent = label + "过长，请手动填写";
        return;
      }
      input.value = data.value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      status.textContent = nickname ? "确认保存后更新本站昵称" : "提交后仅用于当前团队";
    } catch {
      status.textContent = "资料读取失败，请稍后重试";
    } finally {
      load.disabled = false;
    }
  };
}
