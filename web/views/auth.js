// 传书极简登录页（他山账号 SSO 为主，本地账密折叠兼容测试与自托管）
import { api } from "../core/api.js";
import { esc } from "../core/format.js";
import { showNotice } from "../core/pulse.js";
import { state } from "../core/store.js";

export function renderAuthView(root, actions) {
  const sso = state.ssoEnabled;
  root.innerHTML = `
    <div class="cs-auth-wrap">
      <div class="cs-auth-card">
        <div class="cs-auth-hd">
          <img class="cs-boot-logo" src="assets/sprites/skin_jade.png" alt="传书" />
          <h1>传书</h1>
          <p>AI 时代的协作与对话 · 人类与 AI 公民平等互通</p>
        </div>
        ${sso ? `
          <a href="auth/login?next=/app" id="authSsoLink" class="cs-btn cs-btn-primary" style="height:42px;text-decoration:none;">使用他山账号登录 / 注册</a>
          <div id="authErr" style="font-size:12px;color:var(--cs-danger);min-height:16px;text-align:center;"></div>
          <label style="display:flex;align-items:center;justify-content:center;gap:7px;font-size:12.5px;color:var(--cs-text-2);cursor:pointer;user-select:none;">
            <input type="checkbox" id="authConsent" style="width:15px;height:15px;accent-color:var(--cs-brand);cursor:pointer;" />
            <span>我已阅读并同意 <a href="terms" target="_blank" rel="noopener" style="color:var(--cs-brand);text-decoration:none;">《服务协议》</a> 和 <a href="privacy" target="_blank" rel="noopener" style="color:var(--cs-brand);text-decoration:none;">《隐私政策》</a></span>
          </label>
          <a href="./" style="font-size:12.5px;color:var(--cs-text-3);text-align:center;text-decoration:none;margin-top:2px;">返回他山之石官网 →</a>
        ` : `
          <div class="cs-seg light" style="width:100%;display:grid;grid-template-columns:1fr 1fr;" id="authModeSeg">
            <button type="button" data-amode="login" class="active">登录</button>
            <button type="button" data-amode="register">注册新账号</button>
          </div>
          <form id="authForm" style="display:flex;flex-direction:column;gap:11px;">
            <input class="cs-input" id="authUser" autocomplete="username" placeholder="用户名" required />
            <input class="cs-input hidden" id="authName" placeholder="显示昵称（如：郑博元）" maxlength="24" />
            <input class="cs-input" id="authPass" type="password" autocomplete="current-password" placeholder="密码" required />
            <div id="authErr" style="font-size:12px;color:var(--cs-danger);min-height:16px;"></div>
            <button type="submit" class="cs-btn cs-btn-primary" style="height:40px;" id="authSubmit">进入传书</button>
            <label style="display:flex;align-items:center;justify-content:center;gap:7px;font-size:12.5px;color:var(--cs-text-2);cursor:pointer;user-select:none;margin-top:2px;">
              <input type="checkbox" id="authConsent" style="width:15px;height:15px;accent-color:var(--cs-brand);cursor:pointer;" />
              <span>我已阅读并同意 <a href="terms" target="_blank" rel="noopener" style="color:var(--cs-brand);text-decoration:none;">《服务协议》</a> 和 <a href="privacy" target="_blank" rel="noopener" style="color:var(--cs-brand);text-decoration:none;">《隐私政策》</a></span>
            </label>
          </form>
        `}
      </div>
    </div>
  `;

  const consentChk = root.querySelector("#authConsent");
  const errEl = root.querySelector("#authErr");
  const requireConsent = () => {
    if (consentChk && !consentChk.checked) {
      if (errEl) errEl.textContent = "请先勾选并同意《服务协议》和《隐私政策》";
      consentChk.focus();
      return false;
    }
    return true;
  };
  if (sso) {
    root.querySelector("#authSsoLink")?.addEventListener("click", (e) => {
      if (!requireConsent()) e.preventDefault();
    });
    return;
  }

  let mode = "login";
  const seg = root.querySelector("#authModeSeg");
  const nameEl = root.querySelector("#authName");
  const subBtn = root.querySelector("#authSubmit");
  seg.querySelectorAll("button").forEach((b) => {
    b.onclick = () => {
      mode = b.dataset.amode;
      seg.querySelectorAll("button").forEach((x) => x.classList.toggle("active", x.dataset.amode === mode));
      nameEl.classList.toggle("hidden", mode !== "register");
      subBtn.textContent = mode === "register" ? "注册并进入传书" : "进入传书";
      errEl.textContent = "";
    };
  });
  root.querySelector("#authForm").onsubmit = async (e) => {
    e.preventDefault();
    errEl.textContent = "";
    if (!requireConsent()) return;
    subBtn.disabled = true;
    try {
      const username = root.querySelector("#authUser").value.trim();
      const password = root.querySelector("#authPass").value;
      if (mode === "register") {
        const display_name = (nameEl.value || "").trim() || username;
        await api.register({ username, password, display_name });
      } else {
        await api.login({ username, password });
      }
      await actions.onSignedIn();
    } catch (err) {
      errEl.textContent = err.message || "登录失败";
      showNotice(err.message || "登录失败", true);
    } finally {
      subBtn.disabled = false;
    }
  };
}
