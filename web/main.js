// 传书（Chuanshu · AI 时代的 QQ）主入口与响应式双端调度器
import { api } from "./core/api.js";
import { avatarHtml, esc } from "./core/format.js";
import { icon } from "./core/icons.js";
import { closeModal, closePopover, openAddFriendModal, openMyCardModal, openSettingsModal } from "./core/modals.js";
import { bindPulseCallbacks, pollPulseOnce, showNotice, startPulse, stopPulse, syncUnreadTitle } from "./core/pulse.js";
import { isMobile, notify, state, subscribe } from "./core/store.js";
import { renderAuthView } from "./views/auth.js";
import { renderContactsMidColumn, renderContactsStage } from "./views/contacts.js";
import { renderAdminStage, renderDevicesMidColumn, renderDevicesStage, renderMobileMeColumn } from "./views/devices.js";
import { renderDiscoveryMidColumn, renderDiscoveryStage } from "./views/discovery.js";
import { patchMessagesFromPulse, renderChatStage, renderMessagesMidColumn } from "./views/messages.js";

const appEl = document.getElementById("app");
let lastRenderWasPulse = false;

const actions = {
  async onSignedIn() {
    await bootstrapUser();
  },
  async logout() {
    stopPulse();
    try { await api.logout(); } catch {}
    state.user = null;
    state.activePeerId = "";
    state.mobileSub = null;
    notify();
  },
  async refreshMessages({ fromPulse = false } = {}) {
    try {
      const d = await api.messages({ box: "all", limit: 120, asCitizen: state.inspectCitizenId });
      state.messagesData = d;
      if (!state.inspectCitizenId) {
        const unmuted = (d.contacts || []).reduce((s, c) => s + (c.muted ? 0 : Number(c.unread_count || 0)), 0);
        state.pulse.unreadCount = Number(d.unread_count || 0);
        syncUnreadTitle(unmuted);
      }
      if (!isMobile() && !state.activePeerId && (d.contacts || []).length) {
        state.activePeerId = d.contacts[0].account_id;
      }
      if (fromPulse && state.nav === "messages" && state.mobileSub !== "chat_detail") {
        const midEl = document.getElementById("csMid");
        const stageEl = document.getElementById("csStage");
        if (patchMessagesFromPulse(midEl, stageEl, actions)) {
          // Update unread badge pills in place without detaching composer DOM
          const unread = state.pulse.unmutedUnreadCount || 0;
          const lbl = unread > 99 ? "99+" : String(unread);
          document.querySelectorAll('[data-nav="messages"], [data-mnav="messages"]').forEach((btn) => {
            let dot = btn.querySelector(".cs-red-dot");
            if (unread > 0) {
              if (!dot) {
                dot = document.createElement("span");
                dot.className = btn.dataset.nav ? "cs-red-dot cs-rail-badge" : "cs-red-dot";
                btn.appendChild(dot);
              }
              dot.textContent = lbl;
            } else if (dot) {
              dot.remove();
            }
          });
          return;
        }
      }
      lastRenderWasPulse = fromPulse;
      notify();
    } catch {}
  },
  async refreshDashboard(teamId = "") {
    try {
      state.dashboardData = await api.dashboard(teamId);
      notify();
    } catch {}
  },
  async refreshDiscovery(sub = state.discoverySub) {
    try {
      if (sub === "plaza") state.plazaData = await api.plaza();
      else if (sub === "shoushu") { const r = await api.shoushuPosts(); state.shoushuPosts = r.posts || []; }
      else if (sub === "pet") {
        const [rel, ds] = await Promise.all([api.petRelease().catch(() => ({})), api.designStore().catch(() => ({ packs: [] }))]);
        state.petRelease = rel;
        state.designStore = ds;
      } else if (sub === "plugins") {
        const r = await api.plugins();
        state.plugins = r.plugins || [];
      }
      notify();
    } catch {}
  },
  async refreshAll() {
    const [f, c, t] = await Promise.all([
      api.friends().catch(() => ({ friends: [], incoming_requests: [] })),
      api.citizens().catch(() => ({ personal_citizens: [], team_citizens: [], manageable_teams: [] })),
      api.myTeams().catch(() => ({ teams: [] })),
    ]);
    state.friendsData = f;
    state.citizensData = c;
    state.teamsData = t;
    await actions.refreshMessages();
  },
  async openChat(peerId) {
    if (!peerId) return;
    state.nav = "messages";
    state.activePeerId = peerId;
    state.replyingTo = null;
    if (isMobile()) state.mobileSub = "chat";
    notify();
    const peer = (state.messagesData.contacts || []).find((c) => c.account_id === peerId);
    if (peer && peer.unread_count > 0 && !state.inspectCitizenId) {
      await api.markRead({ from_account_id: peerId }).catch(() => {});
      await actions.refreshMessages();
    } else if (!peer) {
      await actions.refreshMessages();
    }
  },
  async openProfile(idOrYu) {
    if (!idOrYu) return;
    state.nav = "contacts";
    state.contactsStage = "profile";
    state.activeProfileKey = idOrYu;
    if (isMobile()) state.mobileSub = "profile";
    notify();
    try {
      state.activeProfile = await api.profile(idOrYu);
      notify();
    } catch (e) { showNotice(e.message, true); }
  },
  openDiscovery(sub = "plaza") {
    state.nav = "discovery";
    state.discoverySub = sub;
    if (isMobile()) state.mobileSub = "discovery_sub";
    notify();
    actions.refreshDiscovery(sub);
  },
  openDevicesWorkbench(space = "personal") {
    state.devicesSpace = space || "personal";
    if (isMobile()) {
      state.nav = "me";
      state.mobileSub = "devices";
    } else {
      state.nav = "devices";
    }
    notify();
    actions.refreshDashboard(space === "personal" ? "" : space);
  },
  switchDevicesSpace(space) {
    state.devicesSpace = space;
    notify();
    actions.refreshDashboard(space === "personal" ? "" : space);
  },
  async togglePin(peerId, pinned) {
    try {
      await api.setMessagePrefs({ peer_id: peerId, pinned });
      showNotice(pinned ? "已置顶会话" : "已取消置顶");
      await actions.refreshMessages();
    } catch (e) { showNotice(e.message, true); }
  },
  async toggleMute(peerId, muted) {
    try {
      await api.setMessagePrefs({ peer_id: peerId, muted });
      showNotice(muted ? "已开启免打扰" : "已取消免打扰");
      await actions.refreshMessages();
    } catch (e) { showNotice(e.message, true); }
  },
  async setFriendPolicy(peerId, ai_policy) {
    try {
      await api.friendPolicy({ friend_account_id: peerId, ai_policy });
      showNotice(ai_policy === "block" ? "已暂停往来" : "已更新 AI 协作档位");
      await actions.refreshAll();
    } catch (e) { showNotice(e.message, true); }
  },
  async inspectCitizen(citizenId) {
    state.inspectCitizenId = citizenId;
    state.nav = "messages";
    state.activePeerId = "";
    state.mobileSub = null;
    await actions.refreshMessages();
    showNotice("已切换至只读透明巡检视角");
  },
  async exitInspectCitizen() {
    state.inspectCitizenId = "";
    state.activePeerId = "";
    state.mobileSub = null;
    await actions.refreshMessages();
  },
};

function renderShell() {
  if (state.booting) return;
  if (!state.user) {
    renderAuthView(appEl, actions);
    return;
  }

  // Preserve active input focus & caret across background pulse re-renders
  const activeEl = document.activeElement;
  const focusId = activeEl && (activeEl.tagName === "TEXTAREA" || activeEl.tagName === "INPUT") ? activeEl.id : "";
  const selStart = focusId && typeof activeEl.selectionStart === "number" ? activeEl.selectionStart : null;
  const selEnd = focusId && typeof activeEl.selectionEnd === "number" ? activeEl.selectionEnd : null;

  const u = state.user;
  const unread = state.pulse.unmutedUnreadCount || 0;
  const incReqs = (state.friendsData.incoming_requests || []).length;
  const mob = isMobile();
  const hasMobSub = mob && Boolean(state.mobileSub);
  const unreadLbl = unread > 99 ? "99+" : String(unread);

  // Determine whether mid column is shown (hidden on desktop admin only)
  const hideMidDesktop = !mob && state.nav === "admin";

  appEl.innerHTML = `
    <div class="cs-shell ${hasMobSub ? "mobile-has-sub" : ""}">
      <aside class="cs-rail" aria-label="主导航">
        <div class="cs-rail-top">
          <button type="button" class="cs-rail-av-btn" id="railMeBtn" title="${esc(u.display_name || u.username)} (#${esc(u.yu_number || "")})">
            ${avatarHtml({ name: u.display_name || u.username, kind: "human", size: 36, online: true })}
          </button>
          <button type="button" class="cs-rail-btn ${state.nav === "messages" ? "active" : ""}" data-nav="messages" title="消息">
            ${icon("message-square", 20)}
            ${unread > 0 ? `<span class="cs-red-dot cs-rail-badge">${unreadLbl}</span>` : ""}
          </button>
          <button type="button" class="cs-rail-btn ${state.nav === "contacts" ? "active" : ""}" data-nav="contacts" title="通讯录">
            ${icon("book-user", 20)}
            ${incReqs > 0 ? `<span class="cs-red-dot cs-rail-badge">${incReqs}</span>` : ""}
          </button>
          <button type="button" class="cs-rail-btn ${state.nav === "discovery" ? "active" : ""}" data-nav="discovery" title="发现">
            ${icon("compass", 20)}
          </button>
        </div>
        <div class="cs-rail-bot">
          <button type="button" class="cs-rail-btn ${state.nav === "devices" ? "active" : ""}" data-nav="devices" title="我的设备与算力">
            ${icon("cpu", 20)}
            <span class="cs-rail-dot"></span>
          </button>
          ${u.role === "admin" ? `
            <button type="button" class="cs-rail-btn ${state.nav === "admin" ? "active" : ""}" data-nav="admin" title="管理员控制台">
              ${icon("shield-check", 20)}
            </button>
          ` : ""}
          <button type="button" class="cs-rail-btn" id="railSettingsBtn" title="设置与退出">
            ${icon("settings", 20)}
          </button>
        </div>
      </aside>
      <section class="cs-mid ${hideMidDesktop ? "hidden" : ""}" id="csMid"></section>
      <main class="cs-stage" id="csStage"></main>
      <aside class="cs-detail hidden" id="csDetail"></aside>
    </div>
    <nav class="cs-mobile-tabs" aria-label="底部导航">
      <button type="button" class="cs-m-tab ${state.nav === "messages" ? "active" : ""}" data-mnav="messages">
        ${icon("message-square", 21)}<span>消息</span>
        ${unread > 0 ? `<span class="cs-red-dot">${unreadLbl}</span>` : ""}
      </button>
      <button type="button" class="cs-m-tab ${state.nav === "contacts" ? "active" : ""}" data-mnav="contacts">
        ${icon("book-user", 21)}<span>通讯录</span>
        ${incReqs > 0 ? `<span class="cs-red-dot">${incReqs}</span>` : ""}
      </button>
      <button type="button" class="cs-m-tab ${state.nav === "discovery" ? "active" : ""}" data-mnav="discovery">
        ${icon("compass", 21)}<span>发现</span>
      </button>
      <button type="button" class="cs-m-tab ${state.nav === "me" ? "active" : ""}" data-mnav="me">
        ${icon("user", 21)}<span>我</span>
      </button>
    </nav>
  `;

  // Bind navigation
  appEl.querySelector("#railMeBtn")?.addEventListener("click", () => openMyCardModal());
  appEl.querySelector("#railSettingsBtn")?.addEventListener("click", () => openSettingsModal(actions));
  appEl.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.onclick = () => {
      const next = btn.dataset.nav;
      state.nav = next;
      state.mobileSub = null;
      notify();
      if (next === "discovery") actions.refreshDiscovery(state.discoverySub);
      if (next === "devices" || next === "admin") actions.refreshDashboard(state.devicesSpace === "personal" ? "" : state.devicesSpace);
      if (next === "contacts" && !state.activeProfile && state.contactsStage === "profile") {
        const firstOrg = (state.teamsData.teams || [])[0];
        const firstAi = (state.citizensData.personal_citizens || [])[0];
        if (firstOrg) actions.openProfile(firstOrg.id);
        else if (firstAi) actions.openProfile(firstAi.citizen_id);
      }
    };
  });
  appEl.querySelectorAll("[data-mnav]").forEach((btn) => {
    btn.onclick = () => {
      state.nav = btn.dataset.mnav;
      state.mobileSub = null;
      notify();
      if (state.nav === "discovery") actions.refreshDiscovery(state.discoverySub);
      if (state.nav === "me") actions.refreshDashboard("");
    };
  });

  // Render active view panes
  const midEl = appEl.querySelector("#csMid");
  const stageEl = appEl.querySelector("#csStage");
  const detailEl = appEl.querySelector("#csDetail");
  const pulseFlag = lastRenderWasPulse;
  lastRenderWasPulse = false;

  if (mob && state.mobileSub === "devices") {
    renderDevicesStage(stageEl, actions);
  } else if (mob && state.mobileSub === "admin") {
    renderAdminStage(stageEl, actions);
  } else if (state.nav === "messages") {
    renderMessagesMidColumn(midEl, actions);
    renderChatStage(stageEl, detailEl, actions, { fromPulse: pulseFlag });
  } else if (state.nav === "contacts") {
    renderContactsMidColumn(midEl, actions);
    renderContactsStage(stageEl, actions);
  } else if (state.nav === "discovery") {
    renderDiscoveryMidColumn(midEl, actions);
    renderDiscoveryStage(stageEl, actions);
  } else if (state.nav === "devices") {
    renderDevicesMidColumn(midEl, actions);
    renderDevicesStage(stageEl, actions);
  } else if (state.nav === "me") {
    renderMobileMeColumn(midEl, actions);
  } else if (state.nav === "admin") {
    renderAdminStage(stageEl, actions);
  }

  if (focusId) {
    const nextEl = document.getElementById(focusId);
    if (nextEl && (nextEl.tagName === "TEXTAREA" || nextEl.tagName === "INPUT")) {
      nextEl.focus({ preventScroll: true });
      if (selStart !== null && selEnd !== null && typeof nextEl.setSelectionRange === "function") {
        try { nextEl.setSelectionRange(selStart, selEnd); } catch {}
      }
    }
  }
}

async function bootstrapUser() {
  state.booting = true;
  const me = await api.me();
  state.ssoEnabled = Boolean(me.data?.sso_enabled);
  state.booting = false;
  if (!me.ok || !me.data?.authenticated) {
    state.user = null;
    notify();
    return;
  }
  state.user = me.data;
  state.nav = "messages"; // Phase 1 Core Axiom: ALWAYS land on Messages first!
  state.mobileSub = null;
  notify();

  await actions.refreshAll();
  actions.refreshDashboard("");
  startPulse();

  // Deep link (?add=10001)
  const qs = new URLSearchParams(location.search);
  const addYu = (qs.get("add") || "").trim();
  if (addYu) {
    openAddFriendModal(actions);
    const inp = document.querySelector("#mFriendQ");
    if (inp) { inp.value = addYu; document.querySelector("#mFriendGo")?.click(); }
  }
}

bindPulseCallbacks({
  onOpenPeer: (pid) => actions.openChat(pid),
  onRefreshMessages: (opts) => actions.refreshMessages(opts),
});

subscribe(renderShell);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.user) pollPulseOnce();
});
window.addEventListener("resize", () => notify());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closePopover();
    closeModal();
    const lb = document.getElementById("lightboxHost");
    if (lb && !lb.classList.contains("hidden")) { lb.classList.add("hidden"); lb.innerHTML = ""; }
  }
});

bootstrapUser();
