// 传书（Chuanshu · AI 时代的 QQ）主入口、真实导航返回栈与响应式双端调度器
import { api } from "./core/api.js";
import { avatarHtml, esc } from "./core/format.js";
import { icon } from "./core/icons.js";
import { closeModal, closePopover, openAddFriendModal, openCreateOrJoinOrgModal, openMyCardModal, openNewCitizenModal, openPopover, openSettingsModal, registerPopoverCleanup } from "./core/modals.js";
import { bindPulseCallbacks, pollPulseOnce, resetPulseState, showNotice, startPulse, stopPulse, syncUnreadTitle } from "./core/pulse.js";
import { applyRouteSnapshot, isMobile, normalizeViewportState, notify, pushRoute, resetAccountState, setPref, state, subscribe } from "./core/store.js";
import { renderAuthView } from "./views/auth.js";
import { renderContactsMidColumn, renderContactsStage } from "./views/contacts.js";
import { renderAdminStage, renderDevicesMidColumn, renderDevicesStage, renderMobileMeColumn } from "./views/devices.js";
import { renderDiscoveryMidColumn, renderDiscoveryStage } from "./views/discovery.js";
import { patchMessagesFromPulse, renderChatStage, renderMessagesMidColumn } from "./views/messages.js";
import { compareSemver, openUpdateModal, renderSettingsMidColumn, renderSettingsStage } from "./views/settings.js";

const WEB_APP_VERSION = "3.4.2";
const BOOT_WEB_BUILD = document.querySelector('meta[name="xiaoyu-web-build"]')?.getAttribute("content") || "";

const appEl = document.getElementById("app");
let lastRenderWasPulse = false;
let profileReqSeq = 0;
let dashReqSeq = 0;
let threadReqSeq = 0;
let petTogglePending = false;
let lastKnownMobile = isMobile();

function captureDeepLinkBeforeAuth() {
  try {
    const qs = new URLSearchParams(location.search);
    const addYu = (qs.get("add") || "").trim();
    const teamCode = (qs.get("team") || qs.get("invite") || "").trim().toUpperCase();
    if (addYu) sessionStorage.setItem("cs_pending_add", addYu);
    if (teamCode) sessionStorage.setItem("cs_pending_team", teamCode);
  } catch {}
}

function consumePendingDeepLinks() {
  try {
    const qs = new URLSearchParams(location.search);
    const addYu = (qs.get("add") || sessionStorage.getItem("cs_pending_add") || "").trim();
    const teamCode = (qs.get("team") || qs.get("invite") || sessionStorage.getItem("cs_pending_team") || "").trim().toUpperCase();
    sessionStorage.removeItem("cs_pending_add");
    sessionStorage.removeItem("cs_pending_team");
    if (addYu || teamCode) {
      try {
        const cleanUrl = location.pathname + (location.hash || "");
        history.replaceState(history.state, "", cleanUrl);
      } catch {}
    }
    if (teamCode) {
      openCreateOrJoinOrgModal(actions, { initialCode: teamCode });
      return;
    }
    if (addYu) {
      openAddFriendModal(actions, { initialQuery: addYu });
    }
  } catch {}
}

const actions = {
  async onSignedIn() {
    resetAccountState();
    resetPulseState();
    await bootstrapUser();
  },
  async logout() {
    stopPulse();
    closeModal();
    closePopover();
    try { await api.logout(); } catch {}
    try { window.webkit?.messageHandlers?.xiaoyuMain?.postMessage({ type: "logout" }); } catch {}
    resetAccountState();
    resetPulseState();
    notify();
  },
  async loadPeerThread(peerId, { markReadIfUnread = false } = {}) {
    if (!peerId) return;
    const ep = state.sessionEpoch;
    const seq = ++threadReqSeq;
    try {
      const d = await api.messages({ box: "all", limit: 100, peer: peerId, asCitizen: state.inspectCitizenId });
      if (ep !== state.sessionEpoch || seq !== threadReqSeq || !state.user) return;
      state.peerMessagesCache[peerId] = d.messages || [];
      state.peerHasMore[peerId] = Boolean(d.has_more);
      if (markReadIfUnread && !state.inspectCitizenId) {
        const peer = (state.messagesData.contacts || []).find((c) => c.account_id === peerId);
        if (peer && peer.unread_count > 0) {
          await api.markRead({ from_account_id: peerId }).catch(() => {});
          if (ep !== state.sessionEpoch || !state.user) return;
          await actions.refreshMessages({ skipThreadReload: true });
          return;
        }
      }
      notify();
    } catch {}
  },
  async loadMorePeerMessages(peerId) {
    if (!peerId) return;
    const ep = state.sessionEpoch;
    const existing = state.peerMessagesCache[peerId] || [];
    if (!existing.length) return;
    const oldest = existing.reduce((a, b) => (String(a.created_at || "") <= String(b.created_at || "") ? a : b));
    if (!oldest?.id) return;
    try {
      const d = await api.messages({ box: "all", limit: 50, peer: peerId, before: oldest.id, asCitizen: state.inspectCitizenId });
      if (ep !== state.sessionEpoch || !state.user) return;
      const older = d.messages || [];
      const seen = new Set(existing.map((m) => m.id));
      state.peerMessagesCache[peerId] = [...existing, ...older.filter((m) => !seen.has(m.id))];
      state.peerHasMore[peerId] = Boolean(d.has_more);
      notify();
    } catch {
      showNotice("加载更早消息失败，请稍后重试", true);
    }
  },
  async refreshMessages({ fromPulse = false, skipThreadReload = false } = {}) {
    const ep = state.sessionEpoch;
    const inspectAtStart = state.inspectCitizenId;
    try {
      const d = await api.messages({ box: "all", limit: 100, asCitizen: inspectAtStart });
      if (ep !== state.sessionEpoch || !state.user || state.inspectCitizenId !== inspectAtStart) return;
      state.messagesData = d;
      state.messagesLoaded = true;
      state.dirtyMessages = false;

      // 同步刷新当前会话专属历史（最多 100 条），避免全局 100 条截断历史会话
      if (state.activeAiThread && !skipThreadReload) {
        const t = state.activeAiThread;
        const aiData = await api.messages({ box: "all", limit: 100, asCitizen: t.actor_id, peer: t.peer_id }).catch(() => null);
        if (ep !== state.sessionEpoch || !state.user) return;
        if (aiData && aiData.ok) {
          state.aiThreadMessagesCache[t.thread_key] = aiData.messages || [];
        }
      } else if (state.activePeerId && !skipThreadReload) {
        const curPeer = state.activePeerId;
        const peerData = await api.messages({ box: "all", limit: 100, peer: curPeer, asCitizen: inspectAtStart }).catch(() => null);
        if (ep !== state.sessionEpoch || !state.user || state.inspectCitizenId !== inspectAtStart) return;
        if (peerData && peerData.ok) {
          const prevList = state.peerMessagesCache[curPeer] || [];
          const freshList = peerData.messages || [];
          const freshIds = new Set(freshList.map((m) => m.id));
          state.peerMessagesCache[curPeer] = [...freshList, ...prevList.filter((m) => !freshIds.has(m.id))];
          if (state.peerHasMore[curPeer] === undefined) state.peerHasMore[curPeer] = Boolean(peerData.has_more);
        }
      }

      if (!state.inspectCitizenId) {
        const unmuted = (d.contacts || []).reduce((s, c) => s + (c.muted ? 0 : Number(c.unread_count || 0)), 0);
        state.pulse.unreadCount = Number(d.unread_count || 0);
        syncUnreadTitle(unmuted);
      }
      let autoSelectedPeer = "";
      if (!isMobile() && !state.activePeerId && !state.activeAiThread && (d.contacts || []).length) {
        autoSelectedPeer = d.contacts[0].account_id;
        state.activePeerId = autoSelectedPeer;
      }

      if (fromPulse && state.nav === "messages" && state.mobileSub !== "chat_detail") {
        const midEl = document.getElementById("csMid");
        const stageEl = document.getElementById("csStage");
        const detailEl = document.getElementById("csDetail");
        if (patchMessagesFromPulse(midEl, stageEl, detailEl, actions)) {
          return;
        }
      }
      lastRenderWasPulse = fromPulse;
      notify();
      if (autoSelectedPeer && !skipThreadReload) {
        actions.loadPeerThread(autoSelectedPeer, { markReadIfUnread: state.nav === "messages" });
      }
    } catch {}
  },
  async refreshDashboard(teamId = "") {
    const ep = state.sessionEpoch;
    const seq = ++dashReqSeq;
    try {
      const d = await api.dashboard(teamId);
      if (ep !== state.sessionEpoch || seq !== dashReqSeq || !state.user) return;
      state.dashboardData = d;
      // 网页及 v3.2.0 旧版桌面端沿用云端偏好；v3.2.1+ 原生客户端以原生窗口状态为准
      const hasNativePetToggle = Boolean(window.webkit?.messageHandlers?.xiaoyuMain && window.__XIAOYU_DESKTOP__);
      if (!hasNativePetToggle && window.__XIAOYU_PET_VISIBLE__ === undefined) {
        const visible = d.accounts?.find(a => a.account_id === state.user.account_id)?.pet_prefs?.visible;
        if (typeof visible === "boolean") window.__XIAOYU_PET_VISIBLE__ = visible;
      }
      notify();
    } catch {}
  },
  async loadMorePeerMessages(peerId) {
    if (!peerId) return;
    const ep = state.sessionEpoch;
    const existing = state.peerMessagesCache[peerId] || [];
    if (!existing.length) return;
    const oldest = existing.reduce((a, b) => (String(a.created_at || "") <= String(b.created_at || "") ? a : b));
    if (!oldest?.id) return;
    try {
      const d = await api.messages({ box: "all", limit: 50, peer: peerId, before: oldest.id, asCitizen: state.inspectCitizenId });
      if (ep !== state.sessionEpoch || !state.user) return;
      const older = d.messages || [];
      const seen = new Set(existing.map((m) => m.id));
      state.peerMessagesCache[peerId] = [...existing, ...older.filter((m) => !seen.has(m.id))];
      state.peerHasMore[peerId] = Boolean(d.has_more);
      notify();
    } catch {
      showNotice("加载更早消息失败，请稍后重试", true);
    }
  },
  async refreshDiscovery(sub = state.discoverySub) {
    const ep = state.sessionEpoch;
    try {
      if (sub === "plaza") {
        const res = await api.plaza();
        if (ep !== state.sessionEpoch || !state.user) return;
        state.plazaData = res;
      } else if (sub === "shoushu") {
        const r = await api.shoushuPosts();
        if (ep !== state.sessionEpoch || !state.user) return;
        state.shoushuPosts = r.posts || [];
      } else if (sub === "pet") {
        const [rel, ds] = await Promise.all([api.petRelease().catch(() => ({})), api.designStore().catch(() => ({ packs: [], appearance: {} }))]);
        if (ep !== state.sessionEpoch || !state.user) return;
        state.petRelease = rel;
        state.designStore = ds;
      } else if (sub === "plugins") {
        const r = await api.plugins();
        if (ep !== state.sessionEpoch || !state.user) return;
        state.plugins = r.plugins || [];
      }
      notify();
    } catch (e) {
      if (ep !== state.sessionEpoch) return;
      showNotice(e.message || "加载失败", true);
    }
  },
  async refreshAll() {
    const ep = state.sessionEpoch;
    const [f, c, t] = await Promise.all([
      api.friends().catch(() => null),
      api.citizens().catch(() => null),
      api.myTeams().catch(() => null),
    ]);
    if (ep !== state.sessionEpoch || !state.user) return;
    if (f) state.friendsData = f;
    if (c) state.citizensData = c;
    if (t) state.teamsData = t;
    await actions.refreshMessages();
    if (ep !== state.sessionEpoch || !state.user) return;
    // 若当前停留在资料页，同步刷新资料防止新建 AI/审批/修改后看到旧数据
    if (state.activeProfileKey && state.contactsStage === "profile") {
      actions.reloadActiveProfile();
    }
  },
  async reloadActiveProfile() {
    const key = state.activeProfileKey;
    if (!key) return;
    const ep = state.sessionEpoch;
    const seq = ++profileReqSeq;
    try {
      const p = await api.profile(key);
      if (ep !== state.sessionEpoch || seq !== profileReqSeq || state.activeProfileKey !== key) return;
      state.activeProfile = p;
      state.profileLoading = false;
      state.profileError = "";
      notify();
    } catch (e) {
      if (ep !== state.sessionEpoch || seq !== profileReqSeq) return;
      state.profileLoading = false;
      state.profileError = e.message || "加载资料失败";
      notify();
    }
  },
  goBack({ fromPopstate = false } = {}) {
    closePopover();
    if (state.navStack.length > 0) {
      const prevInspect = state.inspectCitizenId;
      const prev = state.navStack.pop();
      applyRouteSnapshot(prev);
      normalizeViewportState();
      const inspectChanged = state.inspectCitizenId !== prevInspect;
      if (inspectChanged) state.peerMessagesCache = {};
      notify();
      if (inspectChanged || (state.nav === "messages" && state.dirtyMessages)) {
        actions.refreshMessages();
      }
      return;
    }
    if (state.mobileSub) {
      state.mobileSub = null;
      notify();
      return;
    }
    if (!isMobile() && state.nav === "contacts" && state.contactsStage === "profile") {
      state.contactsStage = "overview";
      state.activeProfileKey = "";
      notify();
      return;
    }
    if (!fromPopstate && state.nav !== "messages") {
      state.nav = "messages";
      notify();
    }
  },
  async openChat(peerId, peerHint = null) {
    if (!peerId) return;
    if (peerId === state.user?.account_id && !state.inspectCitizenId) {
      showNotice("无法给自己发送传书", true);
      return;
    }
    // 从非消息页或资料页跳转时压入导航栈，保证「返回」能回到原处
    const fromOtherContext = state.nav !== "messages" || (isMobile() && state.mobileSub !== "chat");
    if (fromOtherContext) pushRoute(true);

    // 若从外部（广场/通讯录/弹窗）发起普通聊天，自动退出只读巡检态
    if (state.inspectCitizenId && state.nav !== "messages") {
      state.inspectCitizenId = "";
    }

    state.nav = "messages";
    state.activeAiThread = null;
    state.activePeerId = peerId;
    state.replyingTo = null;
    if (isMobile()) state.mobileSub = "chat";

    const existing = (state.messagesData.contacts || []).find((c) => c.account_id === peerId);
    if (!existing) {
      // 首次与公开 AI 或非列表联系人发消息：构造临时会话卡，杜绝白屏死页
      if (peerHint) {
        state.pendingPeerCard = {
          account_id: peerId,
          name: peerHint.name || peerId,
          kind: peerHint.kind || "human",
          owner_type: peerHint.owner_type || "",
          owner_name: peerHint.owner_name || "",
          yu_number: peerHint.yu_number || "",
          role_title: peerHint.role_title || "",
          relation: "direct",
          unread_count: 0,
        };
      } else {
        const ep = state.sessionEpoch;
        state.pendingPeerCard = { account_id: peerId, name: peerId, kind: "human", yu_number: "", unread_count: 0 };
        api.profile(peerId).then((res) => {
          if (ep !== state.sessionEpoch || state.activePeerId !== peerId || !res?.profile) return;
          const p = res.profile;
          state.pendingPeerCard = {
            account_id: peerId,
            name: p.name || peerId,
            kind: res.entity_type === "ai" ? "agent" : "human",
            owner_type: p.owner_type || "",
            owner_name: p.owner_name || "",
            yu_number: p.yu_number || "",
            role_title: p.role_title || "",
            relation: p.is_friend ? "friend" : "direct",
            unread_count: 0,
          };
          notify();
        }).catch(() => {});
      }
    } else {
      state.pendingPeerCard = null;
    }

    notify();
    await actions.loadPeerThread(peerId, { markReadIfUnread: true });
    if (state.dirtyMessages) {
      await actions.refreshMessages({ skipThreadReload: true });
    }
  },
  async openAiThread(threadObj) {
    if (!threadObj || !threadObj.actor_id || !threadObj.peer_id) return;
    const ep = state.sessionEpoch;
    const fromOther = state.nav !== "messages" || (isMobile() && state.mobileSub !== "chat") || (state.activeAiThread?.thread_key !== threadObj.thread_key);
    if (fromOther) pushRoute(true);
    state.nav = "messages";
    state.activePeerId = "";
    state.activeAiThread = threadObj;
    state.replyingTo = null;
    if (isMobile()) state.mobileSub = "chat";
    notify();

    const seq = ++threadReqSeq;
    try {
      const d = await api.messages({ box: "all", limit: 100, asCitizen: threadObj.actor_id, peer: threadObj.peer_id });
      if (ep !== state.sessionEpoch || seq !== threadReqSeq || !state.user) return;
      state.aiThreadMessagesCache[threadObj.thread_key] = d.messages || [];
      notify();
    } catch (e) {
      if (ep !== state.sessionEpoch) return;
      showNotice(e.message || "无法加载该 AI 对话记录", true);
    }
  },
  instructAiAboutPeer(actorId, actorHint, peerName) {
    if (!actorId) return;
    const prefix = `关于你与 ${peerName} 的对话，请`;
    if (!state.chatDrafts[actorId]) {
      state.chatDrafts[actorId] = prefix;
    }
    actions.openChat(actorId, actorHint);
  },
  async openProfile(idOrYu) {
    if (!idOrYu) return;
    const ep = state.sessionEpoch;
    pushRoute(true);
    state.nav = "contacts";
    state.contactsStage = "profile";
    state.activeProfileKey = idOrYu;
    state.activeProfile = null;
    state.profileLoading = true;
    state.profileError = "";
    if (isMobile()) state.mobileSub = "profile";
    notify();

    const seq = ++profileReqSeq;
    try {
      const p = await api.profile(idOrYu);
      if (ep !== state.sessionEpoch || seq !== profileReqSeq || state.activeProfileKey !== idOrYu) return;
      state.activeProfile = p;
      state.profileLoading = false;
      notify();
    } catch (e) {
      if (ep !== state.sessionEpoch || seq !== profileReqSeq) return;
      state.profileLoading = false;
      state.profileError = e.message || "无法加载该资料主页";
      showNotice(state.profileError, true);
      notify();
    }
  },
  openContactsSub(stage) {
    pushRoute(true);
    state.nav = "contacts";
    state.contactsStage = stage;
    if (isMobile()) state.mobileSub = stage;
    notify();
    if (stage === "new_friends" || stage === "my_ais" || stage === "teams") {
      actions.refreshAll();
    }
  },
  openDiscovery(sub = "plaza") {
    if (isMobile()) pushRoute(true);
    state.nav = "discovery";
    state.discoverySub = sub;
    if (isMobile()) state.mobileSub = "discovery_sub";
    notify();
    actions.refreshDiscovery(sub);
  },
  openDevicesWorkbench(space = "personal") {
    pushRoute(true);
    state.devicesSpace = space || "personal";
    if (isMobile()) {
      state.nav = "me";
      state.mobileSub = "devices";
    } else {
      state.nav = "settings";
      state.settingsSub = "devices";
    }
    notify();
    actions.refreshDashboard(space === "personal" ? "" : space);
  },
  openSettings(sub = "account") {
    if (isMobile()) {
      openSettingsModal(actions);
      return;
    }
    state.nav = "settings";
    state.settingsSub = sub || "account";
    state.mobileSub = null;
    notify();
    if (sub === "devices" || sub === "admin") {
      actions.refreshDashboard(sub === "admin" || state.devicesSpace === "personal" ? "" : state.devicesSpace);
    } else if (sub === "about") {
      actions.checkForUpdates(false);
    }
  },
  async toggleDesktopPet() {
    const nativeBridge = window.webkit?.messageHandlers?.xiaoyuMain;
    if (nativeBridge && window.__XIAOYU_DESKTOP__) {
      const nextVis = window.__XIAOYU_PET_VISIBLE__ === false;
      nativeBridge.postMessage({ type: "togglePet" });
      showNotice(nextVis ? "已唤出小玉桌宠" : "已隐藏小玉桌宠");
      return;
    }
    if (petTogglePending || !state.user) return;
    const user = state.user;
    const nextVis = window.__XIAOYU_PET_VISIBLE__ === false;
    petTogglePending = true;
    try {
      const saved = await api.setPetPrefs({ visible: nextVis });
      if (user !== state.user) return;
      if (!saved.ok || saved.pet_prefs?.visible !== nextVis) throw new Error("未确认桌宠显示设置");
      window.__XIAOYU_PET_VISIBLE__ = nextVis;
      showNotice(nextVis ? "已开启小玉桌宠（桌面端将自动同步显示）" : "已隐藏小玉桌宠（桌面端将自动同步隐藏）");
    } catch {
      if (user === state.user) showNotice("小玉显示设置未同步，请检查网络或登录后重试", true);
    } finally {
      petTogglePending = false;
    }
    notify();
  },
  applyVersionSignal({ webBuild = "", appVersion = "", notes = "" } = {}) {
    const isDesk = Boolean(window.__XIAOYU_DESKTOP__ || window.webkit?.messageHandlers?.xiaoyuMain);
    const localVer = String(window.__XIAOYU_APP_VERSION__ || (isDesk ? "3.2.1" : WEB_APP_VERSION));
    const remoteVer = String(appVersion || state.petRelease?.version || "");
    const hasNativeUpd = Boolean(isDesk && remoteVer && compareSemver(remoteVer, localVer) > 0);
    const hasWebUpd = Boolean(!hasNativeUpd && BOOT_WEB_BUILD && webBuild && webBuild !== BOOT_WEB_BUILD);
    const hasUpd = hasNativeUpd || hasWebUpd;
    const prev = state.updateInfo || {};
    const nextInfo = {
      hasUpdate: hasUpd,
      kind: hasNativeUpd ? "native" : (hasWebUpd ? "web" : ""),
      localVersion: localVer,
      remoteVersion: remoteVer || localVer,
      notes: notes || prev.notes || state.petRelease?.notes || "",
      isWebRefresh: hasWebUpd,
    };
    const changed = prev.hasUpdate !== nextInfo.hasUpdate
      || prev.kind !== nextInfo.kind
      || prev.remoteVersion !== nextInfo.remoteVersion
      || (nextInfo.notes && prev.notes !== nextInfo.notes);
    state.updateInfo = nextInfo;
    if (changed) notify();
    return nextInfo;
  },
  async checkForUpdates(manual = false) {
    try {
      const rel = await api.petRelease();
      if (!rel || !rel.version) return;
      state.petRelease = rel;
      const info = actions.applyVersionSignal({
        webBuild: rel.web_build || "",
        appVersion: rel.version || "",
        notes: String(rel.notes || ""),
      });
      if (manual) {
        if (info.hasUpdate) openUpdateModal(actions);
        else showNotice(`当前已是最新版本 v${info.localVersion}`);
      }
    } catch {
      if (manual) showNotice("暂时无法检查更新，请稍后再试", true);
    }
  },
  switchDevicesSpace(space) {
    state.devicesSpace = space;
    notify();
    actions.refreshDashboard(space === "personal" ? "" : space);
  },
  openMobileChatDetail() {
    pushRoute(true);
    state.mobileSub = "chat_detail";
    notify();
  },
  openAdminConsole() {
    if (isMobile()) {
      pushRoute(true);
      state.nav = "me";
      state.mobileSub = "admin";
    } else {
      state.nav = "settings";
      state.settingsSub = "admin";
    }
    notify();
    actions.refreshDashboard("");
  },
  async togglePin(peerId, pinned) {
    if (state.inspectCitizenId) { showNotice("仅阅读模式不可修改置顶", true); return; }
    try {
      const res = await api.setMessagePrefs({ peer_id: peerId, pinned });
      showNotice(res.pinned ? "已置顶会话" : "已取消置顶");
      await actions.refreshMessages({ skipThreadReload: true });
    } catch (e) { showNotice(e.message, true); }
  },
  async toggleMute(peerId, muted) {
    if (state.inspectCitizenId) { showNotice("仅阅读模式不可修改免打扰", true); return; }
    try {
      const res = await api.setMessagePrefs({ peer_id: peerId, muted });
      showNotice(res.muted ? "已开启免打扰" : "已取消免打扰");
      await actions.refreshMessages({ skipThreadReload: true });
    } catch (e) { showNotice(e.message, true); }
  },
  async setFriendPolicy(peerId, ai_policy) {
    if (state.inspectCitizenId) { showNotice("仅阅读模式不可修改好友设置", true); return; }
    try {
      await api.friendPolicy({ friend_account_id: peerId, ai_policy });
      showNotice(ai_policy === "block" ? "已暂停往来" : "已更新 AI 协作设置");
      await actions.refreshAll();
    } catch (e) { showNotice(e.message, true); }
  },
  async inspectCitizen(citizenId) {
    try {
      const d = await api.messages({ box: "all", limit: 100, asCitizen: citizenId });
      pushRoute(true);
      state.inspectCitizenId = citizenId;
      state.messagesData = d;
      state.peerMessagesCache = {};
      state.nav = "messages";
      state.activePeerId = (!isMobile() && (d.contacts || []).length) ? d.contacts[0].account_id : "";
      state.mobileSub = null;
      notify();
      showNotice("已切换到该 AI 的消息记录（仅阅读）");
    } catch (e) {
      showNotice(e.message || "无法查看该 AI 的消息记录", true);
    }
  },
  async exitInspectCitizen() {
    state.inspectCitizenId = "";
    state.activePeerId = "";
    state.peerMessagesCache = {};
    state.mobileSub = null;
    await actions.refreshMessages();
    showNotice("已返回我的收件箱");
  },
  jumpToMessage(peerId, msgId) {
    state.nav = "messages";
    state.activePeerId = peerId;
    if (isMobile()) state.mobileSub = "chat";
    notify();
    setTimeout(() => {
      const target = document.getElementById(`msg_${msgId}`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.classList.add("highlight");
        setTimeout(() => target.classList.remove("highlight"), 1600);
      } else {
        showNotice("该消息超出当前窗口加载范围", true);
      }
    }, 60);
  },
};

function renderShell() {
  if (state.booting) return;
  if (state.bootError) {
    appEl.innerHTML = `
      <div class="cs-boot">
        <img class="cs-boot-logo" src="assets/sprites/skin_jade.png" alt="传书" />
        <div class="cs-boot-title">连接暂时中断</div>
        <div class="cs-boot-sub">${esc(state.bootError)}</div>
        <button type="button" class="cs-btn cs-btn-primary" id="csBootRetry" style="margin-top:8px;">重新连接</button>
      </div>
    `;
    appEl.querySelector("#csBootRetry").onclick = () => bootstrapUser();
    return;
  }
  if (!state.user) {
    renderAuthView(appEl, actions);
    return;
  }

  // 保留输入法组合/焦点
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
  const petVis = window.__XIAOYU_PET_VISIBLE__ !== false;
  const upd = state.updateInfo || {};

  function openFooterPopover() {
    closePopover();
    const host = document.getElementById("popoverHost");
    const foot = document.getElementById("sbFoot");
    if (!host || !foot) return;
    const uCur = state.user || {};
    const pVis = window.__XIAOYU_PET_VISIBLE__ !== false;
    const updCur = state.updateInfo || {};
    const isAdmin = uCur.role === "admin";
    host.classList.remove("hidden");
    host.innerHTML = `
      <div class="cs-foot-pop" id="csFootPop" role="menu">
        <button type="button" class="cs-foot-pop-hd" data-fp="card">
          ${avatarHtml({ name: uCur.display_name || uCur.username, kind: "human", size: 34, online: true })}
          <div style="min-width:0;flex:1;text-align:left;">
            <div style="font-size:14px;font-weight:600;color:var(--cs-text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(uCur.display_name || uCur.username)}</div>
            <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);">玉号 #${esc(uCur.yu_number || "")}</div>
          </div>
          ${icon("qr-code", 15)}
        </button>
        <div class="cs-foot-pop-sep"></div>
        <button type="button" class="cs-foot-pop-item" data-fp="pet_toggle">
          <span class="cs-fp-ico"><img src="assets/sprites/skin_jade.png" alt="" style="width:16px;height:16px;object-fit:contain;" /></span>
          <span style="flex:1;">${pVis ? "隐藏小玉桌宠" : "显示小玉桌宠"}</span>
          <span class="cs-sb-pet-pill ${pVis ? "on" : ""}">${pVis ? "开" : "关"}</span>
        </button>
        <button type="button" class="cs-foot-pop-item" data-fp="invite">
          <span class="cs-fp-ico">${icon("user-plus", 15)}</span>
          <span style="flex:1;">添加好友 / 玉号名片</span>
        </button>
        <button type="button" class="cs-foot-pop-item" data-fp="appearance">
          <span class="cs-fp-ico">${icon("sparkles", 15)}</span>
          <span style="flex:1;">小玉外观与装扮</span>
        </button>
        <button type="button" class="cs-foot-pop-item" data-fp="devices">
          <span class="cs-fp-ico">${icon("cpu", 15)}</span>
          <span style="flex:1;">设备与算力</span>
        </button>
        <button type="button" class="cs-foot-pop-item" data-fp="account">
          <span class="cs-fp-ico">${icon("settings", 15)}</span>
          <span style="flex:1;">账号与偏好设置</span>
        </button>
        <div class="cs-foot-pop-sep"></div>
        ${isAdmin ? `
        <button type="button" class="cs-foot-pop-item" data-fp="admin">
          <span class="cs-fp-ico">${icon("shield-check", 15)}</span>
          <span style="flex:1;">管理后台</span>
        </button>` : ""}
        <button type="button" class="cs-foot-pop-item" data-fp="website">
          <span class="cs-fp-ico">${icon("compass", 15)}</span>
          <span style="flex:1;">访问官网与广场</span>
        </button>
        <button type="button" class="cs-foot-pop-item" data-fp="update">
          <span class="cs-fp-ico">${icon("download", 15)}</span>
          <span style="flex:1;">${updCur.hasUpdate ? (updCur.isWebRefresh ? "发现界面更新 · 立即更新" : `更新至 v${esc(updCur.remoteVersion)}`) : "关于与检查更新"}</span>
          ${updCur.hasUpdate ? `<span class="cs-upd-pill">新版</span>` : ""}
        </button>
        <button type="button" class="cs-foot-pop-item danger" data-fp="logout">
          <span class="cs-fp-ico">${icon("log-out", 15)}</span>
          <span style="flex:1;">退出登录</span>
        </button>
      </div>
    `;
    const pop = host.querySelector("#csFootPop");
    const rect = foot.getBoundingClientRect();
    pop.style.left = `${Math.max(8, rect.left + 8)}px`;
    pop.style.bottom = `${Math.max(12, window.innerHeight - rect.top + 8)}px`;
    pop.querySelectorAll("[data-fp]").forEach((btn) => {
      btn.onclick = () => {
        const act = btn.dataset.fp;
        closePopover();
        if (act === "card") openMyCardModal();
        else if (act === "pet_toggle") actions.toggleDesktopPet();
        else if (act === "invite") openAddFriendModal(actions);
        else if (act === "appearance") actions.openDiscovery("pet");
        else if (act === "devices") actions.openSettings("devices");
        else if (act === "account") actions.openSettings("account");
        else if (act === "admin") actions.openSettings("admin");
        else if (act === "website") window.open("./", "_blank", "noopener");
        else if (act === "update") {
          if (updCur.hasUpdate) openUpdateModal(actions);
          else actions.openSettings("about");
        } else if (act === "logout") actions.logout();
      };
    });
    const onOutside = (e) => {
      if (!pop.contains(e.target) && !foot.contains(e.target)) {
        closePopover();
      }
    };
    const outsideTimer = setTimeout(() => {
      if (!host.classList.contains("hidden") && host.contains(pop)) {
        document.addEventListener("mousedown", onOutside, true);
      }
    }, 0);
    registerPopoverCleanup(() => {
      clearTimeout(outsideTimer);
      document.removeEventListener("mousedown", onOutside, true);
    });
  }

  appEl.innerHTML = `
    <div class="cs-shell ${hasMobSub ? "mobile-has-sub" : ""}">
      <aside class="cs-sidebar" aria-label="主侧栏">
        <div class="cs-sb-head">
          <div class="cs-sb-brand">
            <img src="assets/sprites/skin_jade.png" alt="小玉" />
            <span>小玉</span>
          </div>
          <button type="button" class="cs-btn-icon soft-fill" id="sbQuickAdd" style="width:28px;height:28px;" title="新建与添加" aria-label="新建与添加">${icon("plus", 15)}</button>
        </div>

        <nav class="cs-sb-nav" aria-label="核心导航">
          <button type="button" class="cs-sb-item ${state.nav === "messages" ? "active" : ""}" data-nav="messages">
            <span class="cs-sb-ico">${icon("message-square", 16)}</span>
            <span class="cs-sb-lbl">对话</span>
            ${unread > 0 ? `<span class="cs-red-dot">${unreadLbl}</span>` : ""}
          </button>
          <button type="button" class="cs-sb-item ${state.nav === "contacts" ? "active" : ""}" data-nav="contacts">
            <span class="cs-sb-ico">${icon("book-user", 16)}</span>
            <span class="cs-sb-lbl">通讯录</span>
            ${incReqs > 0 ? `<span class="cs-red-dot">${incReqs}</span>` : ""}
          </button>
          <button type="button" class="cs-sb-item ${state.nav === "discovery" ? "active" : ""}" data-nav="discovery">
            <span class="cs-sb-ico">${icon("compass", 16)}</span>
            <span class="cs-sb-lbl">发现</span>
          </button>
          <button type="button" class="cs-sb-item cs-sb-pet-row ${petVis ? "pet-on" : "pet-off"}" id="sbPetToggle"
            aria-pressed="${petVis ? "true" : "false"}"
            title="${petVis ? "小玉桌宠显示中，点击隐藏" : "小玉桌宠已隐藏，点击唤出"}">
            <span class="cs-sb-ico"><img src="assets/sprites/skin_jade.png" alt="" style="width:17px;height:17px;object-fit:contain;${petVis ? "" : "filter:grayscale(0.8);opacity:0.65;"}" /></span>
            <span class="cs-sb-lbl">小玉桌宠</span>
            <span class="cs-sb-pet-pill ${petVis ? "on" : ""}">${petVis ? "开" : "关"}</span>
          </button>
        </nav>

        <div class="cs-sb-sep"></div>
        <section class="cs-mid" id="csMid"></section>

        <div class="cs-sb-foot" id="sbFoot">
          <button type="button" class="cs-sb-user" id="sbMeBtn" title="打开账号与快捷菜单">
            ${avatarHtml({ name: u.display_name || u.username, kind: "human", size: 28, online: true })}
            <span class="cs-sb-uname">${esc(u.display_name || u.username)}</span>
          </button>
          <div class="cs-sb-foot-acts">
            ${upd.hasUpdate ? `
              <button type="button" class="cs-sb-upd-btn" id="sbUpdateBtn" title="${upd.isWebRefresh ? "发现界面新更新 · 点击立即更新" : `发现新版 v${esc(upd.remoteVersion)} · 点击更新`}" aria-label="发现新版本，点击更新">
                ${icon("download", 13)}
                <span>更新</span>
              </button>
            ` : ""}
            <button type="button" class="cs-sb-set-btn ${state.nav === "settings" ? "active" : ""}" id="sbSettingsBtn" title="快捷菜单与设置" aria-label="设置">
              ${icon("settings", 16)}
              <span>设置</span>
            </button>
          </div>
        </div>
      </aside>
      <main class="cs-stage" id="csStage"></main>
      <div class="cs-detail-backdrop hidden" id="csDetailBackdrop"></div>
      <aside class="cs-detail hidden" id="csDetail"></aside>
    </div>
    <nav class="cs-mobile-tabs" aria-label="底部导航">
      <button type="button" class="cs-m-tab ${state.nav === "messages" ? "active" : ""}" data-mnav="messages" aria-label="对话">
        ${icon("message-square", 21)}<span>对话</span>
        ${unread > 0 ? `<span class="cs-red-dot" aria-hidden="true">${unreadLbl}</span>` : ""}
      </button>
      <button type="button" class="cs-m-tab ${state.nav === "contacts" ? "active" : ""}" data-mnav="contacts" aria-label="通讯录">
        ${icon("book-user", 21)}<span>通讯录</span>
        ${incReqs > 0 ? `<span class="cs-red-dot" aria-hidden="true">${incReqs}</span>` : ""}
      </button>
      <button type="button" class="cs-m-tab ${state.nav === "discovery" ? "active" : ""}" data-mnav="discovery" aria-label="发现">
        ${icon("compass", 21)}<span>发现</span>
      </button>
      <button type="button" class="cs-m-tab ${state.nav === "me" ? "active" : ""}" data-mnav="me" aria-label="我">
        ${icon("user", 21)}<span>我</span>
        ${upd.hasUpdate ? `<span class="cs-red-dot" aria-hidden="true">新</span>` : ""}
      </button>
    </nav>
  `;

  appEl.querySelector("#sbMeBtn")?.addEventListener("click", () => openFooterPopover());
  appEl.querySelector("#sbSettingsBtn")?.addEventListener("click", () => openFooterPopover());
  appEl.querySelector("#sbUpdateBtn")?.addEventListener("click", () => openUpdateModal(actions));
  appEl.querySelector("#sbPetToggle")?.addEventListener("click", () => actions.toggleDesktopPet());
  const sbAdd = appEl.querySelector("#sbQuickAdd");
  if (sbAdd) {
    sbAdd.onclick = () => openPopover(sbAdd, [
      { icon: "user-plus", label: "添加好友", onClick: () => openAddFriendModal(actions) },
      { icon: "bot", label: "点亮 AI 员工", onClick: () => openNewCitizenModal(actions) },
      { icon: "building", label: "创建 / 加入组织", onClick: () => openCreateOrJoinOrgModal(actions) },
      { icon: "qr-code", label: "我的玉号名片", onClick: () => openMyCardModal() },
    ]);
  }
  appEl.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.onclick = () => {
      const next = btn.dataset.nav;
      state.navStack = [];
      state.nav = next;
      state.mobileSub = null;
      if (next === "contacts") {
        state.contactsStage = "overview";
        state.activeProfileKey = "";
      }
      notify();
      if (next === "messages" && state.dirtyMessages) actions.refreshMessages();
      if (next === "discovery") actions.refreshDiscovery(state.discoverySub);
      if (next === "contacts") actions.refreshAll();
    };
  });
  appEl.querySelectorAll("[data-mnav]").forEach((btn) => {
    btn.onclick = () => {
      const next = btn.dataset.mnav;
      state.navStack = [];
      state.nav = next;
      state.mobileSub = null;
      notify();
      if (next === "messages" && state.dirtyMessages) actions.refreshMessages();
      if (next === "contacts") actions.refreshAll();
      if (next === "discovery") actions.refreshDiscovery(state.discoverySub);
      if (next === "me") actions.refreshDashboard("");
    };
  });

  const midEl = appEl.querySelector("#csMid");
  const stageEl = appEl.querySelector("#csStage");
  const detailEl = appEl.querySelector("#csDetail");
  const backdropEl = appEl.querySelector("#csDetailBackdrop");
  const pulseFlag = lastRenderWasPulse;
  lastRenderWasPulse = false;

  // 桌面端左侧下方永久保持「消息列表」，不随顶部切换跳变；通讯录/发现/设置均在右侧宽敞主画布展示
  if (!mob) {
    renderMessagesMidColumn(midEl, actions);
    if (state.nav !== "messages") detailEl.classList.add("hidden");
    if (state.nav === "messages") {
      renderChatStage(stageEl, detailEl, actions, { fromPulse: pulseFlag });
    } else if (state.nav === "contacts") {
      renderContactsStage(stageEl, actions);
    } else if (state.nav === "discovery") {
      renderDiscoveryStage(stageEl, actions);
    } else if (state.nav === "settings") {
      renderSettingsStage(stageEl, actions);
    } else if (state.nav === "devices") {
      state.settingsSub = "devices";
      renderSettingsStage(stageEl, actions);
    } else if (state.nav === "admin") {
      state.settingsSub = "admin";
      renderSettingsStage(stageEl, actions);
    }
    if (backdropEl) {
      const showBd = !detailEl.classList.contains("hidden");
      backdropEl.classList.toggle("hidden", !showBd);
      backdropEl.onclick = () => setPref("rightPanelOpen", "cs_right_open", false);
    }
  } else {
    if (state.mobileSub === "devices") {
      renderDevicesStage(stageEl, actions);
    } else if (state.mobileSub === "admin") {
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
    } else if (state.nav === "me") {
      renderMobileMeColumn(midEl, actions);
    }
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
  captureDeepLinkBeforeAuth();
  state.booting = true;
  state.bootError = "";
  let me;
  try {
    me = await api.me();
  } catch {
    state.booting = false;
    state.bootError = "无法连接到传书服务器，请检查网络后重试";
    notify();
    return;
  }
  state.ssoEnabled = Boolean(me.data?.sso_enabled);
  state.booting = false;
  if (me.status >= 500) {
    state.bootError = me.data?.error || `认证服务暂不可用 (${me.status})`;
    notify();
    return;
  }
  if (!me.ok || !me.data?.authenticated) {
    state.user = null;
    notify();
    return;
  }
  state.user = me.data;
  if (!(window.webkit?.messageHandlers?.xiaoyuMain && window.__XIAOYU_DESKTOP__)) delete window.__XIAOYU_PET_VISIBLE__;
  state.nav = "messages";
  state.mobileSub = null;
  state.navStack = [];
  normalizeViewportState();
  notify();

  await actions.refreshAll();
  actions.refreshDashboard("");
  actions.checkForUpdates(false);
  startPulse();
  consumePendingDeepLinks();
}

setInterval(() => {
  if (state.user && !document.hidden) actions.checkForUpdates(false);
}, 10 * 60 * 1000);

bindPulseCallbacks({
  onOpenPeer: (pid) => actions.openChat(pid),
  onRefreshMessages: (opts) => actions.refreshMessages(opts),
  onVersionSignal: (sig) => actions.applyVersionSignal(sig),
});

subscribe(renderShell);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.user) {
    pollPulseOnce();
    actions.checkForUpdates(false);
  }
});

let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const nowMob = isMobile();
    const crossed = nowMob !== lastKnownMobile;
    lastKnownMobile = nowMob;
    normalizeViewportState();
    if (crossed) notify();
  }, 100);
});

window.addEventListener("popstate", () => {
  if (!state.user) return;
  const lb = document.getElementById("lightboxHost");
  if (lb && !lb.classList.contains("hidden")) { lb.classList.add("hidden"); lb.innerHTML = ""; return; }
  const mh = document.getElementById("modalHost");
  if (mh && !mh.classList.contains("hidden")) { closeModal(); return; }
  actions.goBack({ fromPopstate: true });
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const lb = document.getElementById("lightboxHost");
  if (lb && !lb.classList.contains("hidden")) { lb.classList.add("hidden"); lb.innerHTML = ""; return; }
  const ph = document.getElementById("popoverHost");
  if (ph && !ph.classList.contains("hidden")) { closePopover(); return; }
  const mh = document.getElementById("modalHost");
  if (mh && !mh.classList.contains("hidden")) { closeModal(); return; }
  if (!isMobile() && window.innerWidth <= 880 && state.rightPanelOpen && state.nav === "messages") {
    setPref("rightPanelOpen", "cs_right_open", false);
  }
});

window.addEventListener("xiaoyu-pet-state", (e) => {
  const d = e?.detail || {};
  if (typeof d.visible === "boolean") window.__XIAOYU_PET_VISIBLE__ = d.visible;
  if (typeof d.collectEnabled === "boolean") window.__XIAOYU_COLLECT_ENABLED__ = d.collectEnabled;
  if (typeof d.appVersion === "string" && d.appVersion) window.__XIAOYU_APP_VERSION__ = d.appVersion;
  notify();
});

window.addEventListener("xiaoyu-update-available", (e) => {
  const d = e?.detail || {};
  if (!d.remoteVersion) return;
  state.updateInfo = {
    hasUpdate: true,
    localVersion: String(d.localVersion || window.__XIAOYU_APP_VERSION__ || WEB_APP_VERSION),
    remoteVersion: String(d.remoteVersion),
    notes: String(d.notes || ""),
    isWebRefresh: false,
  };
  notify();
});

if (window.webkit?.messageHandlers?.xiaoyuMain) {
  try { window.webkit.messageHandlers.xiaoyuMain.postMessage({ type: "queryPetState" }); } catch {}
}

bootstrapUser();
