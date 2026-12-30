// 传书全局状态仓库（含账号全量隔离、真实导航返回栈、按会话隔离附件队列与响应式规范化）

const readBoolPref = (k, def) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? def : v === "1";
  } catch { return def; }
};

function freshAccountFields() {
  return {
    nav: "messages",
    mobileSub: null,
    navStack: [], // 历史返回栈，每一帧记录完整来源状态

    messagesData: {
      my_account_id: "",
      my_yu_number: "",
      my_teams_meta: [],
      viewing_as_citizen: null,
      inbox_policy: "all",
      pinned_peers: [],
      muted_peers: [],
      unread_count: 0,
      messages: [],
      contacts: [],
      members: [],
      managed_ai_threads: [],
    },
    peerMessagesCache: {}, // { [peerId]: Message[] } 按会话独立加载
    peerHasMore: {}, // { [peerId]: boolean } 是否有更早的历史消息
    aiThreadMessagesCache: {}, // { [thread_key]: Message[] } 受管 AI 对外会话缓存
    activeAiThread: null, // 当前正在监看的 AI 对外会话对象（如 吾愿 ↔ Susie）
    msgScopeFilter: "all", // "all" | "me" | "my_ai" | "org_ai"
    pendingPeerCard: null, // 首次给广场公开 AI / 非联系人发消息时的临时会话卡
    activePeerId: "",
    inspectCitizenId: "",
    msgSearch: "",
    replyingTo: null, // { id, from_name, preview }
    pendingAttachmentsByPeer: {}, // { [peerId]: AttachmentQueueItem[] } 严格按会话隔离
    sendingPeers: {}, // { [peerId]: boolean } 防双击/连按回车重复发送
    chatDrafts: {},
    dirtyMessages: false, // 其他 Tab 收到新消息标记，切回消息页立即补拉
    messagesLoaded: false,

    friendsData: { friends: [], incoming_requests: [], outgoing_requests: [], my_yu_number: "" },
    citizensData: { personal_citizens: [], team_citizens: [], manageable_teams: [], my_yu_number: "" },
    teamsData: { teams: [] },
    contactSearch: "",
    contactsStage: "profile", // "profile" | "new_friends" | "my_ais" | "groups_p2" | "teams"
    activeProfileKey: "",
    activeProfile: null,
    profileLoading: false,
    profileError: "",

    discoverySub: "plaza", // "plaza" | "shoushu" | "pet" | "plugins"
    plazaFilter: "all",
    plazaData: null,
    shoushuPosts: [],
    petRelease: null,
    designStore: null,
    plugins: [],

    devicesSpace: "personal", // "personal" | team_id
    devicesScope: "today",
    dashboardData: null,

    settingsSub: "account", // "account" | "devices" | "pet" | "about" | "admin"
    updateInfo: {
      hasUpdate: false,
      localVersion: "",
      remoteVersion: "",
      notes: "",
      isWebRefresh: false,
    },

    pulse: {
      initialized: false,
      unreadCount: 0,
      unmutedUnreadCount: 0,
      latestMsgId: "",
      lastAlertedId: "",
    },
  };
}

export const state = {
  booting: true,
  bootError: "",
  user: null,
  ssoEnabled: false,
  sessionEpoch: 0,
  soundEnabled: readBoolPref("cs_sound", true),
  rightPanelOpen: readBoolPref("cs_right_open", window.innerWidth >= 1160),
  ...freshAccountFields(),
};

export function getPeerAttachments(peerId) {
  if (!peerId) return [];
  if (!state.pendingAttachmentsByPeer[peerId]) {
    state.pendingAttachmentsByPeer[peerId] = [];
  }
  return state.pendingAttachmentsByPeer[peerId];
}

export function removeSubmittedPeerAttachments(peerId, submittedIds) {
  const arr = state.pendingAttachmentsByPeer[peerId];
  if (!Array.isArray(arr) || !Array.isArray(submittedIds) || !submittedIds.length) return;
  const idSet = new Set(submittedIds.map((x) => String(x)));
  const remain = [];
  for (const item of arr) {
    const aid = item?.attachment?.id ? String(item.attachment.id) : "";
    if (aid && idSet.has(aid)) {
      if (item.previewUrl) { try { URL.revokeObjectURL(item.previewUrl); } catch {} }
    } else {
      remain.push(item);
    }
  }
  if (remain.length) state.pendingAttachmentsByPeer[peerId] = remain;
  else delete state.pendingAttachmentsByPeer[peerId];
}

export function clearPeerAttachments(peerId) {
  const arr = state.pendingAttachmentsByPeer[peerId];
  if (Array.isArray(arr)) {
    arr.forEach((x) => { if (x.previewUrl) { try { URL.revokeObjectURL(x.previewUrl); } catch {} } });
  }
  delete state.pendingAttachmentsByPeer[peerId];
}

export function resetAccountState() {
  state.sessionEpoch = (state.sessionEpoch || 0) + 1;
  for (const pid of Object.keys(state.pendingAttachmentsByPeer || {})) {
    clearPeerAttachments(pid);
  }
  Object.assign(state, freshAccountFields());
  state.user = null;
  state.bootError = "";
}

export function snapshotRoute() {
  return {
    nav: state.nav,
    mobileSub: state.mobileSub,
    contactsStage: state.contactsStage,
    activeProfileKey: state.activeProfileKey,
    activeProfile: state.activeProfile,
    discoverySub: state.discoverySub,
    devicesSpace: state.devicesSpace,
    settingsSub: state.settingsSub,
    activePeerId: state.activePeerId,
    activeAiThread: state.activeAiThread,
    inspectCitizenId: state.inspectCitizenId,
    pendingPeerCard: state.pendingPeerCard,
  };
}

export function pushRoute(syncHistory = true) {
  const snap = snapshotRoute();
  const top = state.navStack[state.navStack.length - 1];
  const sameAsTop = top
    && top.nav === snap.nav
    && top.mobileSub === snap.mobileSub
    && top.contactsStage === snap.contactsStage
    && top.activeProfileKey === snap.activeProfileKey
    && top.discoverySub === snap.discoverySub
    && top.devicesSpace === snap.devicesSpace
    && top.settingsSub === snap.settingsSub
    && top.inspectCitizenId === snap.inspectCitizenId
    && top.activePeerId === snap.activePeerId
    && (top.activeAiThread?.thread_key || "") === (snap.activeAiThread?.thread_key || "");
  if (!sameAsTop) {
    state.navStack.push(snap);
    if (state.navStack.length > 30) state.navStack.shift();
    if (syncHistory && typeof history !== "undefined" && history.pushState) {
      try { history.pushState({ csNavDepth: state.navStack.length }, ""); } catch {}
    }
  }
}

export function applyRouteSnapshot(snap) {
  if (!snap) return;
  state.nav = snap.nav || "messages";
  state.mobileSub = snap.mobileSub ?? null;
  state.contactsStage = snap.contactsStage || "profile";
  state.activeProfileKey = snap.activeProfileKey || "";
  state.activeProfile = snap.activeProfile || null;
  state.profileLoading = false;
  state.profileError = "";
  state.discoverySub = snap.discoverySub || "plaza";
  state.devicesSpace = snap.devicesSpace || "personal";
  state.settingsSub = snap.settingsSub || "account";
  state.activePeerId = snap.activePeerId || "";
  state.activeAiThread = snap.activeAiThread || null;
  state.inspectCitizenId = snap.inspectCitizenId || "";
  state.pendingPeerCard = snap.pendingPeerCard || null;
}

export function isMobile() {
  return window.innerWidth <= 767;
}

export function isTablet() {
  return window.innerWidth > 767 && window.innerWidth <= 1120;
}

export function normalizeViewportState() {
  const mob = isMobile();
  if (mob) {
    if (state.nav === "devices") {
      state.nav = "me";
      state.mobileSub = "devices";
    } else if (state.nav === "admin") {
      state.nav = "me";
      state.mobileSub = "admin";
    } else if (state.nav === "settings") {
      state.nav = "me";
      state.mobileSub = state.settingsSub === "devices" ? "devices" : (state.settingsSub === "admin" ? "admin" : null);
    }
  } else {
    if (state.nav === "me") {
      if (state.mobileSub === "devices") state.nav = "devices";
      else if (state.mobileSub === "admin") state.nav = "admin";
      else state.nav = "messages";
      state.mobileSub = null;
    } else if (state.mobileSub === "chat_detail") {
      state.mobileSub = null;
      state.rightPanelOpen = true;
    } else if (state.mobileSub) {
      state.mobileSub = null;
    }
    // 平板窄屏自动收起右侧详情，避免中间聊天区被压扁
    if (isTablet() && state.rightPanelOpen) {
      state.rightPanelOpen = false;
    }
  }
}

const listeners = new Set();
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let scheduled = false;
export function notify() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    for (const fn of listeners) {
      try { fn(state); } catch (e) { console.error(e); }
    }
  });
}

export function setPref(key, storageKey, val) {
  state[key] = Boolean(val);
  try { localStorage.setItem(storageKey, val ? "1" : "0"); } catch {}
  notify();
}
