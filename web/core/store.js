// 传书全局状态仓库（轻量单向订阅，零外部框架）

const readBoolPref = (k, def) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? def : v === "1";
  } catch { return def; }
};

export const state = {
  booting: true,
  user: null,
  ssoEnabled: false,

  // 主导航：desktop = messages | contacts | discovery | devices | admin
  // mobile 顶层 4 Tab = messages | contacts | discovery | me
  nav: "messages",
  // 手机端沉浸式二级页：null | "chat" | "chat_detail" | "profile" | "devices" | "discovery_sub" | "team_manage" | "my_ais" | "new_friends" | "settings" | "admin"
  mobileSub: null,

  // 偏好
  soundEnabled: readBoolPref("cs_sound", true),
  rightPanelOpen: readBoolPref("cs_right_open", true),

  // 消息核心态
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
  },
  activePeerId: "",
  inspectCitizenId: "",
  msgSearch: "",
  replyingTo: null, // { id, from_name, preview }
  pendingAttachments: [], // [{ localId, file, status, progress, attachment, previewUrl, error }]
  chatDrafts: {},

  // 通讯录与三元资料主页
  friendsData: { friends: [], incoming_requests: [], outgoing_requests: [], my_yu_number: "" },
  citizensData: { personal_citizens: [], team_citizens: [], manageable_teams: [], my_yu_number: "" },
  teamsData: { teams: [] },
  contactSearch: "",
  contactsStage: "profile", // "profile" | "new_friends" | "my_ais" | "groups_p2" | "teams"
  activeProfileKey: "",
  activeProfile: null, // { entity_type, profile }

  // 发现中心
  discoverySub: "plaza", // "plaza" | "shoushu" | "pet" | "plugins"
  plazaFilter: "all", // "all" | "org" | "human" | "ai"
  plazaData: null,
  shoushuPosts: [],
  petRelease: null,
  designStore: null,
  plugins: [],

  // 双主权设备与算力工作台（个人空间 #1xxxx | 组织空间 #8xxxx）
  devicesSpace: "personal", // "personal" | team_id
  devicesScope: "today", // "today" | "7d" | "all"
  dashboardData: null,

  // 未读脉冲
  pulse: {
    initialized: false,
    unreadCount: 0,
    unmutedUnreadCount: 0,
    latestMsgId: "",
    lastAlertedId: "",
  },
};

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

export function isMobile() {
  return window.innerWidth <= 767;
}

export function setPref(key, storageKey, val) {
  state[key] = Boolean(val);
  try { localStorage.setItem(storageKey, val ? "1" : "0"); } catch {}
  notify();
}
