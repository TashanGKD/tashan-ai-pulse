// 统一「设置」中心（Antigravity / Codex 风格：收口账号、设备与算力、小玉与外观、关于与更新、管理员控制台）
import { attachTashanProfile } from "../core/tashan-profile.js";
import { api } from "../core/api.js";
import { esc } from "../core/format.js";
import { icon } from "../core/icons.js";
import { closeModal, openConnectDeviceModal, openModal, openMyCardModal } from "../core/modals.js";
import { playChime, showNotice } from "../core/pulse.js";
import { isMobile, notify, setPref, state } from "../core/store.js";
import { renderAdminStage, renderDevicesStage } from "./devices.js";

const SETTINGS_TABS = [
  { id: "account", icon: "user", label: "账号与安全" },
  { id: "devices", icon: "cpu", label: "设备与算力" },
  { id: "pet", icon: "sparkles", label: "小玉与外观" },
  { id: "about", icon: "download", label: "关于与更新" },
  { id: "admin", icon: "shield-check", label: "管理员控制台", adminOnly: true },
];

export function compareSemver(a, b) {
  const pa = String(a || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

export function triggerAppUpdateAction(actions) {
  if (state.updateInfo?.isWebRefresh) {
    showNotice("正在更新至最新界面…");
    location.replace(`app?_u=${Date.now()}`);
    return;
  }
  const nativeBridge = window.webkit?.messageHandlers?.xiaoyuMain;
  if (nativeBridge && window.__XIAOYU_APP_VERSION__) {
    showNotice("正在后台下载最新版小玉并自动重启更新…");
    nativeBridge.postMessage({ type: "restartToUpdate" });
    return;
  }
  if (nativeBridge && !window.__XIAOYU_APP_VERSION__) {
    showNotice("请点击桌角小玉头顶的 ⬆ 蓝色角标即可自动原地更新");
    return;
  }
  const ua = navigator.userAgent || "";
  const url = /Windows/i.test(ua)
    ? "downloads/Xiaoyu-Windows.exe"
    : (/Macintosh|Mac OS/i.test(ua) ? "downloads/Xiaoyu-macOS.dmg" : "downloads/install-linux.sh");
  window.location.href = url;
}

export function openUpdateModal(actions) {
  const u = state.updateInfo || {};
  if (u.isWebRefresh) {
    openModal("发现界面更新", `
      <div style="display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:12px;background:var(--cs-bg-canvas);border:1px solid var(--cs-border-light);">
        <img src="assets/sprites/skin_jade.png" alt="小玉" style="width:40px;height:40px;object-fit:contain;flex-shrink:0;" />
        <div style="min-width:0;flex:1;">
          <div style="font-size:14.5px;font-weight:600;color:var(--cs-text-1);">已有新版界面上线</div>
          <div style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">无需重新安装，点一下 1 秒即可生效，登录状态不会丢失</div>
        </div>
      </div>
    `, `
      <button type="button" class="cs-btn" id="mUpdLater">稍后再说</button>
      <button type="button" class="cs-btn cs-btn-primary" id="mUpdNow">${icon("refresh", 14)} 立即更新</button>
    `, {
      onMount: (root) => {
        root.querySelector("#mUpdLater").onclick = () => closeModal();
        root.querySelector("#mUpdNow").onclick = () => {
          closeModal();
          triggerAppUpdateAction(actions);
        };
      },
    });
    return;
  }
  const nativeBridge = window.webkit?.messageHandlers?.xiaoyuMain;
  const isDesk = Boolean(window.__XIAOYU_DESKTOP__ || nativeBridge);
  const canSelfRestart = Boolean(nativeBridge && window.__XIAOYU_APP_VERSION__);
  const isLegacyDesk = isDesk && !canSelfRestart;
  const localVer = u.localVersion || window.__XIAOYU_APP_VERSION__ || "3.2.1";
  const remoteVer = u.remoteVersion || state.petRelease?.version || "";
  const notes = u.notes || state.petRelease?.notes || "包含体验优化与稳定性提升。";

  openModal("发现新版「小玉」", `
    <div style="display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:12px;background:var(--cs-bg-canvas);border:1px solid var(--cs-border-light);">
      <img src="assets/sprites/skin_jade.png" alt="小玉" style="width:40px;height:40px;object-fit:contain;flex-shrink:0;" />
      <div style="min-width:0;flex:1;">
        <div style="font-size:14.5px;font-weight:600;color:var(--cs-text-1);">v${esc(localVer)} → <span style="color:var(--cs-brand);">v${esc(remoteVer)}</span></div>
        <div style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">${canSelfRestart ? "更新期间会自动重启小玉，登录状态不受影响" : (isLegacyDesk ? "点桌面右下角小玉头顶的 ⬆ 图标即可自动更新" : "点击刷新或下载最新版客户端")}</div>
      </div>
    </div>
    <div style="font-size:13.5px;color:var(--cs-text-2);line-height:1.65;padding:6px 2px;">${esc(notes)}</div>
    ${isLegacyDesk ? `
      <div style="padding:10px 12px;border-radius:11px;background:rgba(24,121,119,0.08);border:1px solid rgba(24,121,119,0.20);font-size:12.5px;color:var(--cs-text-1);line-height:1.6;">
        当前旧版本需点一下<strong>桌面右下角小玉头顶的蓝色 ⬆ 图标</strong>完成本次自动升级；升完后，以后都可以直接在这里点「立即更新并重启」。
      </div>
    ` : ""}
  `, `
    ${isLegacyDesk
      ? `<button type="button" class="cs-btn cs-btn-primary" id="mUpdLater">知道了</button>`
      : `<button type="button" class="cs-btn" id="mUpdLater">稍后再说</button>
         <button type="button" class="cs-btn cs-btn-primary" id="mUpdNow">${icon("download", 14)} ${canSelfRestart ? "立即更新并重启" : "立即获取新版"}</button>`}
  `, {
    onMount: (root) => {
      root.querySelector("#mUpdLater").onclick = () => closeModal();
      root.querySelector("#mUpdNow")?.addEventListener("click", () => {
        closeModal();
        triggerAppUpdateAction(actions);
      });
    },
  });
}

export function renderSettingsMidColumn(container, actions) {
  const isAdmin = state.user?.role === "admin";
  const hasUpd = Boolean(state.updateInfo?.hasUpdate);
  const sub = state.settingsSub || "account";
  const tabs = SETTINGS_TABS.filter((t) => !t.adminOnly || isAdmin);
  container.innerHTML = `
    ${isMobile() ? `<div class="cs-mid-hd"><span class="cs-mid-title">设置</span></div>` : `<div class="cs-sb-sec-title">设置中心</div>`}
    <div class="cs-mid-scroll" style="padding:2px 8px 10px;">
      ${tabs.map((t) => `
        <button type="button" class="cs-sb-subitem ${sub === t.id ? "active" : ""}" data-set-tab="${t.id}">
          <span class="cs-sb-sub-ico">${icon(t.icon, 16)}</span>
          <span style="flex:1;text-align:left;">${t.label}</span>
          ${t.id === "about" && hasUpd ? `<span class="cs-upd-pill">新版本</span>` : ""}
        </button>
      `).join("")}
    </div>
  `;
  container.querySelectorAll("[data-set-tab]").forEach((btn) => {
    btn.onclick = () => actions.openSettings(btn.dataset.setTab);
  });
}

export function renderSettingsStage(stageEl, actions) {
  const sub = state.settingsSub || "account";
  const u = state.user || {};
  const isAdmin = u.role === "admin";
  const hasUpd = Boolean(state.updateInfo?.hasUpdate);
  const tabs = SETTINGS_TABS.filter((t) => !t.adminOnly || isAdmin);
  const mobBar = (title) => isMobile() ? `
    <div class="cs-m-nav">
      <button type="button" class="cs-btn-icon" id="setMobBack" aria-label="返回">${icon("chevron-left", 20)}</button>
      <strong style="font-size:15px;">${esc(title)}</strong>
      <span style="width:34px;"></span>
    </div>
  ` : `
    <div class="cs-stage-tabs">
      <div class="cs-stage-tabs-l">
        ${tabs.map((t) => `<button type="button" class="cs-stage-tab ${sub === t.id ? "active" : ""}" data-set-top-tab="${t.id}">${icon(t.icon, 14)} ${t.label}${t.id === "about" && hasUpd ? ` <span class="cs-upd-pill">新版</span>` : ""}</button>`).join("")}
      </div>
    </div>
  `;
  const bindTopTabs = () => {
    stageEl.querySelectorAll("[data-set-top-tab]").forEach((b) => {
      b.onclick = () => actions.openSettings(b.dataset.setTopTab);
    });
  };

  if (sub === "devices") {
    const teams = state.teamsData.teams || [];
    const space = state.devicesSpace || "personal";
    stageEl.innerHTML = `${mobBar("设备与算力")}<div class="cs-stage-scroll" id="setDevWrap">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="cs-btn cs-btn-sm ${space === "personal" ? "cs-btn-primary" : ""}" data-dev-sp="personal">个人算力</button>
          ${teams.map((t) => `<button type="button" class="cs-btn cs-btn-sm ${space === t.id ? "cs-btn-primary" : ""}" data-dev-sp="${esc(t.id)}">${esc(t.name)}</button>`).join("")}
        </div>
        <button type="button" class="cs-btn cs-btn-sm cs-btn-soft" id="setConnDevBtn">${icon("plus", 14)} 接入新设备</button>
      </div>
      <div id="setDevInner"></div>
    </div>`;
    const inner = stageEl.querySelector("#setDevInner");
    renderDevicesStage(inner, actions);
    // 去掉嵌套双滚动条
    const innerScroll = inner.querySelector(".cs-stage-scroll");
    if (innerScroll) innerScroll.style.padding = "0";
    stageEl.querySelector("#setMobBack")?.addEventListener("click", () => actions.goBack());
    bindTopTabs();
    stageEl.querySelector("#setConnDevBtn")?.addEventListener("click", () => openConnectDeviceModal(actions));
    stageEl.querySelectorAll("[data-dev-sp]").forEach((b) => {
      b.onclick = () => actions.switchDevicesSpace(b.dataset.devSp);
    });
    return;
  }

  if (sub === "admin" && u.role === "admin") {
    stageEl.innerHTML = `${mobBar("管理员控制台")}<div id="setAdminInner" style="flex:1;min-height:0;display:flex;flex-direction:column;"></div>`;
    renderAdminStage(stageEl.querySelector("#setAdminInner"), actions);
    bindTopTabs();
    return;
  }

  if (sub === "pet") {
    const petVis = window.__XIAOYU_PET_VISIBLE__ !== false;
    const colOn = window.__XIAOYU_COLLECT_ENABLED__ !== false;
    const isDesk = Boolean(window.__XIAOYU_DESKTOP__ || window.webkit?.messageHandlers?.xiaoyuMain);
    stageEl.innerHTML = `${mobBar("小玉与外观")}<div class="cs-stage-scroll">
      <div class="cs-settings-panel">
        <h2 class="cs-stage-title" style="margin-bottom:4px;">小玉桌宠与外观</h2>
        <div style="font-size:12.5px;color:var(--cs-text-3);margin-bottom:18px;">小玉常驻在桌面右下角，陪伴你每天与 AI 一起探索并提醒劳逸结合。</div>

        <div class="cs-set-card">
          <div class="cs-detail-row">
            <div>
              <div style="font-weight:500;">显示小玉桌宠</div>
              <div style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">也可随时在左侧栏或右键程序坞图标一键显隐</div>
            </div>
            <button type="button" role="switch" aria-checked="${petVis ? "true" : "false"}" class="cs-switch ${petVis ? "on" : ""}" id="setPetVisSw"></button>
          </div>
          ${isDesk ? `
          <div class="cs-detail-row">
            <div>
              <div style="font-weight:500;">小玉成长与休息节律</div>
              <div style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">开启后记录每日协作节律，用于小玉升级与休息提醒（不读取聊天正文与代码）</div>
            </div>
            <button type="button" role="switch" aria-checked="${colOn ? "true" : "false"}" class="cs-switch ${colOn ? "on" : ""}" id="setColSw"></button>
          </div>` : ""}
          <div class="cs-detail-row">
            <div>
              <div style="font-weight:500;">皮肤与装扮商店</div>
              <div style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">更换小玉形象、窗口皮肤与微窗挂件</div>
            </div>
            <button type="button" class="cs-btn cs-btn-sm cs-btn-soft" id="setOpenStore">前往装扮商店 →</button>
          </div>
        </div>
      </div>
    </div>`;
    stageEl.querySelector("#setMobBack")?.addEventListener("click", () => actions.goBack());
    bindTopTabs();
    stageEl.querySelector("#setPetVisSw")?.addEventListener("click", () => actions.toggleDesktopPet());
    stageEl.querySelector("#setColSw")?.addEventListener("click", () => {
      const nb = window.webkit?.messageHandlers?.xiaoyuMain;
      if (nb) {
        nb.postMessage({ type: "toggleCollector" });
        showNotice("已切换本机成长采集状态");
      }
    });
    stageEl.querySelector("#setOpenStore")?.addEventListener("click", () => actions.openDiscovery("pet"));
    return;
  }

  if (sub === "about") {
    const upd = state.updateInfo || {};
    const isDesk = Boolean(window.__XIAOYU_DESKTOP__ || window.webkit?.messageHandlers?.xiaoyuMain);
    const curVer = upd.localVersion || window.__XIAOYU_APP_VERSION__ || "3.3.1";
    const latestVer = upd.remoteVersion || state.petRelease?.version || curVer;
    const notes = upd.notes || state.petRelease?.notes || "当前已是最新版本。";
    const updTitle = upd.isWebRefresh ? "发现界面新更新" : `发现新版本 v${esc(latestVer)}`;
    const updDesc = upd.isWebRefresh
      ? "无需重新安装，点一下 1 秒即可更新至最新界面，登录状态不会丢失。"
      : esc(notes);
    const updBtnText = upd.isWebRefresh ? "立即更新" : (isDesk ? "立即更新并重启" : "获取最新版本");
    stageEl.innerHTML = `${mobBar("关于与更新")}<div class="cs-stage-scroll">
      <div class="cs-settings-panel">
        <div class="cs-set-card" style="text-align:center;padding:28px 22px;">
          <img src="assets/sprites/skin_jade.png" alt="小玉" style="width:68px;height:68px;object-fit:contain;margin:0 auto 10px;display:block;" />
          <div style="font-size:19px;font-weight:700;">小玉 · 传书</div>
          <div class="mono" style="font-size:12.5px;color:var(--cs-text-3);margin-top:4px;">${isDesk ? `桌面客户端 v${esc(curVer)}` : `网页端 · 最新客户端 v${esc(latestVer)}`}</div>
          ${upd.hasUpdate ? `
            <div style="margin:16px auto 0;max-width:420px;padding:12px 14px;border-radius:12px;background:rgba(99,102,241,0.08);border:1px solid rgba(99,102,241,0.22);text-align:left;">
              <div style="font-weight:600;color:#4338CA;font-size:13.5px;">${updTitle}</div>
              <div style="font-size:12.5px;color:var(--cs-text-2);margin-top:4px;line-height:1.55;">${updDesc}</div>
            </div>
            <div style="margin-top:14px;display:flex;justify-content:center;gap:10px;">
              <button type="button" class="cs-btn cs-btn-primary" id="aboutDoUpdate">${icon(upd.isWebRefresh ? "refresh" : "download", 15)} ${updBtnText}</button>
            </div>
          ` : `
            <div style="font-size:13px;color:var(--cs-text-2);margin-top:12px;">✓ 当前已是最新版本</div>
            <div style="margin-top:14px;display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
              <button type="button" class="cs-btn cs-btn-sm" id="aboutCheckUpdate">${icon("refresh", 14)} 检查更新</button>
              <a href="downloads/Xiaoyu-macOS.dmg" class="cs-btn cs-btn-sm" style="text-decoration:none;">下载 macOS 版</a>
              <a href="downloads/Xiaoyu-Windows.exe" class="cs-btn cs-btn-sm" style="text-decoration:none;">下载 Windows 版</a>
            </div>
          `}
        </div>
      </div>
    </div>`;
    stageEl.querySelector("#setMobBack")?.addEventListener("click", () => actions.goBack());
    bindTopTabs();
    stageEl.querySelector("#aboutDoUpdate")?.addEventListener("click", () => {
      if (window.webkit?.messageHandlers?.xiaoyuMain && !window.__XIAOYU_APP_VERSION__) {
        openUpdateModal(actions);
      } else {
        triggerAppUpdateAction(actions);
      }
    });
    stageEl.querySelector("#aboutCheckUpdate")?.addEventListener("click", async () => {
      await actions.checkForUpdates(true);
    });
    return;
  }

  // Default: "account"
  const notifPerm = typeof Notification !== "undefined" ? Notification.permission : "unsupported";
  const myAcct = (state.dashboardData?.accounts || []).find((a) => a.account_id === u.account_id);
  const curStatus = u.status_text || myAcct?.status_text || "";
  stageEl.innerHTML = `${mobBar("账号与安全")}<div class="cs-stage-scroll">
    <div class="cs-settings-panel">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
        <div>
          <h2 class="cs-stage-title">账号与安全</h2>
          <div style="font-size:12.5px;color:var(--cs-text-3);margin-top:2px;">管理个人资料、提醒偏好与账号安全</div>
        </div>
        <button type="button" class="cs-btn cs-btn-sm" id="setMyCardBtn">${icon("qr-code", 14)} 我的玉号名片</button>
      </div>

      <div class="cs-set-card">
        <div class="cs-set-sec">个人资料</div>
        <div style="display:flex;gap:8px;">
          <input class="cs-input" id="sSetNick" value="${esc(u.display_name || "")}" maxlength="40" placeholder="成员昵称" />
          <button type="button" class="cs-btn" id="sSaveNick">保存昵称</button>
        </div>
        <div style="display:flex;gap:8px;">
          <input class="cs-input" id="sSetStatus" value="${esc(curStatus)}" placeholder="当前状态（如：专注研究中）" maxlength="30" />
          <button type="button" class="cs-btn" id="sSaveStatus">更新状态</button>
        </div>
      </div>

      <div class="cs-set-card">
        <div class="cs-set-sec">通知与 AI 值守策略</div>
        <div class="cs-detail-row">
          <span>新消息提示音</span>
          <button type="button" role="switch" aria-checked="${state.soundEnabled ? "true" : "false"}" class="cs-switch ${state.soundEnabled ? "on" : ""}" id="sSetSound"></button>
        </div>
        ${notifPerm !== "unsupported" ? `
        <div class="cs-detail-row">
          <span>桌面弹窗通知</span>
          <button type="button" class="cs-btn cs-btn-sm" id="sSetDeskNotif">${notifPerm === "granted" ? "已开启" : "开启通知"}</button>
        </div>` : ""}
        <div class="cs-detail-row">
          <span>全局 AI 自动值守接收策略</span>
          <select class="cs-select" id="sSetPolicy" style="width:auto;height:32px;padding:0 8px;font-size:12.5px;">
            <option value="all" ${state.messagesData.inbox_policy === "all" ? "selected" : ""}>全部（含 AI）</option>
            <option value="human_only" ${state.messagesData.inbox_policy === "human_only" ? "selected" : ""}>仅手动回复</option>
            <option value="dnd" ${state.messagesData.inbox_policy === "dnd" ? "selected" : ""}>静默免打扰</option>
          </select>
        </div>
      </div>

      ${!state.ssoEnabled ? `
      <div class="cs-set-card">
        <div class="cs-set-sec">修改密码</div>
        <div style="display:flex;flex-direction:column;gap:8px;max-width:360px;">
          <input class="cs-input" id="sOldPw" type="password" placeholder="当前密码" />
          <input class="cs-input" id="sNewPw" type="password" placeholder="新密码（至少 6 位）" />
          <div><button type="button" class="cs-btn" id="sSavePw">保存新密码</button></div>
        </div>
      </div>` : ""}

      <div class="cs-set-card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <a href="legacy" style="font-size:12.5px;color:var(--cs-text-3);">打开完整数据看板</a>
        <button type="button" class="cs-btn cs-btn-danger" id="sLogoutBtn">${icon("log-out", 15)} 退出登录</button>
      </div>
    </div>
  </div>`;

  stageEl.querySelector("#setMobBack")?.addEventListener("click", () => actions.goBack());
  bindTopTabs();
  stageEl.querySelector("#setMyCardBtn")?.addEventListener("click", () => openMyCardModal());
  stageEl.querySelector("#sSetSound")?.addEventListener("click", (e) => {
    const next = !state.soundEnabled;
    setPref("soundEnabled", "cs_sound", next);
    e.currentTarget.classList.toggle("on", next);
    e.currentTarget.setAttribute("aria-checked", next ? "true" : "false");
    if (next) playChime();
  });
  const dn = stageEl.querySelector("#sSetDeskNotif");
  if (dn) dn.onclick = async () => {
    const p = await Notification.requestPermission();
    dn.textContent = p === "granted" ? "已开启" : "未授权";
  };
  stageEl.querySelector("#sSetPolicy")?.addEventListener("change", async (e) => {
    try {
      await api.setInboxPolicy(e.target.value);
      state.messagesData.inbox_policy = e.target.value;
      showNotice("接收策略已保存");
    } catch (err) { showNotice(err.message, true); }
  });
  const nick = stageEl.querySelector("#sSetNick");
  attachTashanProfile(nick, "display_name", state, nick?.parentElement);
  stageEl.querySelector("#sSaveNick")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const v = (stageEl.querySelector("#sSetNick").value || "").trim();
    if (!v) return;
    btn.disabled = true;
    try {
      await api.renameMember(v);
      state.user.display_name = v;
      showNotice("昵称已更新");
      actions.refreshAll();
      actions.refreshDashboard("");
    } catch (err) { showNotice(err.message, true); }
    finally { btn.disabled = false; }
  });
  stageEl.querySelector("#sSaveStatus")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const v = (stageEl.querySelector("#sSetStatus").value || "").trim();
    btn.disabled = true;
    try {
      await api.setStatus(v);
      state.user.status_text = v;
      showNotice("状态已更新");
      actions.refreshDashboard("");
    } catch (err) { showNotice(err.message, true); }
    finally { btn.disabled = false; }
  });
  stageEl.querySelector("#sSavePw")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const oldp = stageEl.querySelector("#sOldPw").value;
    const newp = stageEl.querySelector("#sNewPw").value;
    if (!oldp || !newp || newp.length < 6) { showNotice("请填写当前密码及至少 6 位新密码", true); return; }
    btn.disabled = true;
    try {
      await api.changePassword({ old_password: oldp, new_password: newp });
      stageEl.querySelector("#sOldPw").value = "";
      stageEl.querySelector("#sNewPw").value = "";
      showNotice("密码已修改");
    } catch (err) { showNotice(err.message, true); }
    finally { btn.disabled = false; }
  });
  stageEl.querySelector("#sLogoutBtn")?.addEventListener("click", () => actions.logout());
}
