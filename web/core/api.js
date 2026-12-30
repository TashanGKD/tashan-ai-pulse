// 传书统一 API 客户端（全部相对路径，兼容根路径 / 与 /quota/ 挂载）

async function reqJson(url, options = {}) {
  const opts = {
    credentials: "same-origin",
    headers: { ...(options.headers || {}) },
    ...options,
  };
  if (opts.body !== undefined && typeof opts.body !== "string" && !(opts.body instanceof Blob)) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  let data = {};
  if (ct.includes("application/json")) {
    try { data = await res.json(); } catch {}
  } else {
    const raw = await res.text().catch(() => "");
    try { data = JSON.parse(raw); } catch { data = raw ? { raw } : {}; }
  }
  if (!res.ok) {
    const err = new Error(data.error || `请求失败 (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  // Auth & Me
  me: async () => {
    const r = await fetch("api/me", { credentials: "same-origin" });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  },
  login: (body) => reqJson("api/login", { method: "POST", body }),
  register: (body) => reqJson("api/register", { method: "POST", body }),
  logout: () => reqJson("api/logout", { method: "POST", body: {} }),
  changePassword: (body) => reqJson("api/change-password", { method: "POST", body }),
  claimLegacy: (body) => reqJson("api/my/claim-legacy", { method: "POST", body }),

  // Messages & Preferences
  messagesPulse: () => reqJson("api/messages/pulse"),
  messages: ({ box = "all", limit = 100, asCitizen = "", peer = "", before = "" } = {}) => {
    const q = new URLSearchParams({ box, limit: String(Math.min(100, limit)) });
    if (asCitizen) q.set("as_citizen", asCitizen);
    if (peer) q.set("peer", peer);
    if (before) q.set("before", before);
    return reqJson(`api/messages?${q.toString()}`);
  },
  sendMessage: (body) => reqJson("api/messages", { method: "POST", body }),
  markRead: (body) => reqJson("api/messages/read", { method: "POST", body }),
  setMessagePrefs: (body) => reqJson("api/messages/preferences", { method: "POST", body }),
  setInboxPolicy: (inbox_policy) => reqJson("api/my/inbox-policy", { method: "POST", body: { inbox_policy } }),
  uploadAttachment: (file, onProgress) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const fname = file.name || "attachment";
    xhr.open("POST", `api/messages/attachments?filename=${encodeURIComponent(fname)}`, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(fname));
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
    };
    xhr.onload = () => {
      let resp = {};
      try { resp = JSON.parse(xhr.responseText || "{}"); } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && resp.ok && resp.attachment) resolve(resp.attachment);
      else reject(new Error(resp.error || `上传失败 (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("网络异常，上传中断"));
    xhr.send(file);
  }),

  // Profiles, Friends, AI Citizens, Organizations (Teams)
  profile: (idOrYu) => reqJson(`api/profile/${encodeURIComponent(idOrYu)}`),
  friends: () => reqJson("api/friends"),
  friendLookup: (q) => reqJson(`api/friends/lookup?q=${encodeURIComponent(q)}`),
  friendRequest: (body) => reqJson("api/friends/request", { method: "POST", body }),
  friendRespond: (body) => reqJson("api/friends/respond", { method: "POST", body }),
  friendPolicy: (body) => reqJson("api/friends/policy", { method: "POST", body }),

  citizens: () => reqJson("api/citizens"),
  createCitizen: (body) => reqJson("api/citizens/create", { method: "POST", body }),
  mintCitizenInvite: (body) => reqJson("api/citizens/invite", { method: "POST", body }),
  updateCitizen: (body) => reqJson("api/citizens/update", { method: "POST", body }),

  myTeams: () => reqJson("api/my/teams"),
  teamInvitePreview: (code) => reqJson(`api/teams/invite-preview?code=${encodeURIComponent(code)}`),
  createTeam: (body) => reqJson("api/teams/create", { method: "POST", body }),
  joinTeam: (body) => reqJson("api/teams/join", { method: "POST", body }),
  teamSettings: (body) => reqJson("api/teams/settings", { method: "POST", body }),
  reviewTeamReq: (body) => reqJson("api/teams/requests/review", { method: "POST", body }),
  setTeamRealName: (body) => reqJson("api/teams/my-real-name", { method: "POST", body }),
  leaveTeam: (body) => reqJson("api/teams/leave", { method: "POST", body }),
  mintTeamInvites: (body) => reqJson("api/teams/invites", { method: "POST", body }),
  revokeTeamInvite: (body) => reqJson("api/teams/invites/revoke", { method: "POST", body }),

  // Discovery: Plaza, Shoushu, Xiaoyu Pet & Store, Plugins
  plaza: (scope = "7d", sort = "usage") => reqJson(`api/plaza?scope=${encodeURIComponent(scope)}&sort=${encodeURIComponent(sort)}`),
  setPublicProfile: (body) => reqJson("api/my/public-profile", { method: "POST", body }),
  shoushuPosts: () => reqJson("api/shoushu/posts"),
  shoushuCreate: (body) => reqJson("api/shoushu/posts", { method: "POST", body }),
  petRelease: () => reqJson("api/pet-release"),
  designStore: () => reqJson("api/design-store/catalog"),
  setPetPrefs: (body) => reqJson("api/my/pet-prefs", { method: "POST", body }),
  plugins: () => reqJson("api/plugins"),
  togglePlugin: (body) => reqJson("api/my/plugins", { method: "POST", body }),

  // Devices & Compute Workbench + My Profile Status
  dashboard: (teamId = "") => reqJson(teamId ? `api/dashboard?team_id=${encodeURIComponent(teamId)}` : "api/dashboard"),
  setPresence: (presence) => reqJson("api/my/set-presence", { method: "POST", body: { presence } }),
  setStatus: (status_text) => reqJson("api/my/set-status", { method: "POST", body: { status_text } }),
  renameMember: (display_name) => reqJson("api/my/rename-member", { method: "POST", body: { display_name } }),
  connectLocalDevice: () => reqJson("api/my/connect-local-device", { method: "POST", body: {} }),
  renameDevice: (body) => reqJson("api/my/rename-device", { method: "POST", body }),
  revokeDevice: (body) => reqJson("api/my/revoke-device", { method: "POST", body }),
  setQuotaSource: (body) => reqJson("api/my/set-quota-source", { method: "POST", body }),

  // Admin
  adminAddInvite: (body) => reqJson("api/admin/invite/add", { method: "POST", body }),
  adminDeleteDevice: (devId) => reqJson(`api/admin/devices/${encodeURIComponent(devId)}`, { method: "DELETE" }),
};
