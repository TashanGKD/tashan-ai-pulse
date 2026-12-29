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
          <a href="auth/login?next=/app" class="cs-btn cs-btn-primary" style="height:42px;text-decoration:none;">使用他山账号登录 / 注册</a>
          <div style="font-size:12px;color:var(--cs-text-3);text-align:center;">登录后直接进入传书消息流，个人与组织数据严格隔离</div>
          <a href="./" style="font-size:12.5px;color:var(--cs-text-2);text-align:center;text-decoration:none;margin-top:2px;">返回他山之石官网 →</a>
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
          </form>
        `}
      </div>
    </div>
  `;

  if (!sso) {
    let mode = "login";
    const seg = root.querySelector("#authModeSeg");
    const nameEl = root.querySelector("#authName");
    const subBtn = root.querySelector("#authSubmit");
    const errEl = root.querySelector("#authErr");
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
}
