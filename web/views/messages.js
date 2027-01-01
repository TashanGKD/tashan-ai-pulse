// 传书核心视图：D1 桌面四段消息 + M1 手机首屏 + M2 全屏沉浸聊天 + M3 聊天详情
// 核心身份公理：「我」永远且只代表人类本人；谁发署谁名（吾愿/他山客服/小玉/from_agent）；主消息流支持聚合监看「我 + 受管 AI 对外对话（吾愿 ↔ Susie）」
import { api } from "../core/api.js";
import { avatarHtml, copyText, esc, extBadge, fmtBytes, fmtDividerTime, fmtTime, identityBadgeHtml } from "../core/format.js";
import { icon } from "../core/icons.js";
import { openAddFriendModal, openAiCardModal, openConfirmModal, openCreateOrJoinOrgModal, openLightbox, openMyCardModal, openNewCitizenModal, openPopover, openSearchHistoryModal } from "../core/modals.js";
import { showNotice } from "../core/pulse.js";
import { clearPeerAttachments, getPeerAttachments, isMobile, notify, removeSubmittedPeerAttachments, setPref, state } from "../core/store.js";

function resolveMsgSenderClient(m, myHumanId, vac) {
  if (m && m.sender_label) {
    return {
      label: String(m.sender_label),
      isMe: Boolean(m.sender_is_me),
      kind: String(m.sender_kind || "human"),
    };
  }
  const fid = String(m?.from_account_id || "");
  const fname = String(m?.from_name || fid);
  const fkind = String(m?.from_member_type || "human");
  const via = String(m?.via || "human").toLowerCase();
  const fagent = String(m?.from_agent || "").trim();
  if (fkind === "agent" || fid === "tashan-support") {
    return { label: fname, isMe: false, kind: "agent" };
  }
  if (via !== "human" || (fagent && !["web", "human", "browser"].includes(fagent.toLowerCase()))) {
    const lbl = (fagent && !["web", "human", "browser"].includes(fagent.toLowerCase())) ? fagent : (m?.from_device_name || "AI 代理");
    return { label: String(lbl), isMe: false, kind: "agent_proxy" };
  }
  if (!vac && fid === myHumanId) {
    return { label: "我", isMe: true, kind: "human" };
  }
  return { label: fname, isMe: false, kind: "human" };
}

function getUnifiedSessions() {
  const q = (state.msgSearch || "").trim().toLowerCase();
  const filter = state.msgScopeFilter || "all";
  const vac = state.messagesData.viewing_as_citizen;
  const rows = [];
  const managedMyAiIds = new Set((state.citizensData.personal_citizens || []).map((c) => c.citizen_id));
  const managedOrgAiIds = new Set((state.citizensData.team_citizens || []).filter((c) => c.can_manage).map((c) => c.citizen_id));

  for (const c of (state.messagesData.contacts || [])) {
    if (!vac) {
      if (filter === "me") {
        // 我的对话：我个人直接参与/发出的所有对话（不含系统通知），无论对方是好友、我的 AI 还是组织 AI
        if (c.relation === "system" || c.account_id === "tashan-support") continue;
      } else if (filter === "my_ai") {
        // 我的 AI：我控制的个人 AI 参与的所有对话（包含对我本人发出的对话）
        if (c.relation !== "my_ai") continue;
      } else if (filter === "org_ai") {
        // 组织 AI：仅我拥有管理/监督权的组织 AI 参与的所有对话（包含对我本人发出的对话）
        if (!(c.relation === "team_ai" && c.can_manage)) continue;
      }
    }
    if (q) {
      const hit = String(c.name || "").toLowerCase().includes(q)
        || String(c.yu_number || "").toLowerCase().includes(q)
        || String(c.last_message_preview || "").toLowerCase().includes(q)
        || String(c.last_message_sender_label || "").toLowerCase().includes(q);
      if (!hit) continue;
    }
    rows.push({ entryType: "direct", data: c });
  }

  if (!vac && filter !== "me") {
    for (const t of (state.messagesData.managed_ai_threads || [])) {
      if (filter === "my_ai") {
        const involvesMyAi = t.actor_owner_type === "human" || managedMyAiIds.has(t.peer_id);
        if (!involvesMyAi) continue;
      }
      if (filter === "org_ai") {
        const involvesOrgAi = t.actor_owner_type === "team" || managedOrgAiIds.has(t.peer_id);
        if (!involvesOrgAi) continue;
      }
      if (q) {
        const hit = String(t.peer_name || "").toLowerCase().includes(q)
          || String(t.actor_name || "").toLowerCase().includes(q)
          || String(t.peer_yu_number || "").includes(q)
          || String(t.actor_yu_number || "").includes(q)
          || String(t.last_message_preview || "").toLowerCase().includes(q);
        if (!hit) continue;
      }
      rows.push({ entryType: "managed_ai", data: t });
    }
  }

  return rows.sort((a, b) => {
    const pa = a.entryType === "direct" && a.data.pinned ? 1 : 0;
    const pb = b.entryType === "direct" && b.data.pinned ? 1 : 0;
    if (pa !== pb) return pb - pa;
    const ua = a.entryType === "direct" && a.data.unread_count > 0 && !a.data.muted ? 1 : 0;
    const ub = b.entryType === "direct" && b.data.unread_count > 0 && !b.data.muted ? 1 : 0;
    if (ua !== ub) return ub - ua;
    const ta = String(a.data.last_message_at || "");
    const tb = String(b.data.last_message_at || "");
    if (ta !== tb) return tb.localeCompare(ta);
    const na = a.entryType === "direct" ? a.data.name : `${a.data.peer_name} ${a.data.actor_name}`;
    const nb = b.entryType === "direct" ? b.data.name : `${b.data.peer_name} ${b.data.actor_name}`;
    return String(na || "").localeCompare(String(nb || ""));
  });
}

function getActivePeer() {
  const pid = state.activePeerId;
  if (!pid) return null;
  const fromContacts = (state.messagesData.contacts || []).find((c) => c.account_id === pid);
  if (fromContacts) return fromContacts;
  if (state.pendingPeerCard && state.pendingPeerCard.account_id === pid) return state.pendingPeerCard;
  return null;
}

function getThreadMessages(peerId) {
  const myId = state.messagesData.my_account_id;
  const byId = new Map();
  const pushIfMatch = (m) => {
    if (!m || !m.id) return;
    if ((m.from_account_id === peerId && m.to_account_id === myId) || (m.from_account_id === myId && m.to_account_id === peerId)) {
      byId.set(m.id, m);
    }
  };
  (state.messagesData.messages || []).slice().reverse().forEach(pushIfMatch);
  (state.peerMessagesCache[peerId] || []).slice().reverse().forEach(pushIfMatch);
  return Array.from(byId.values()).sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
}

function getManagedAiThreadMessages(t) {
  if (!t) return [];
  return (state.aiThreadMessagesCache[t.thread_key] || [])
    .slice()
    .reverse()
    .sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
}

function deviceHeartbeatSummary() {
  const dash = state.dashboardData;
  const myAcct = (dash?.accounts || []).find((a) => a.account_id === state.user?.account_id);
  const onlineDevs = myAcct ? Number(myAcct.online_devices || 0) : 0;
  const personalAi = (state.citizensData.personal_citizens || []).length;
  const orgAi = (state.citizensData.team_citizens || []).length;
  const text = (onlineDevs || personalAi || orgAi)
    ? `${onlineDevs} 台设备在线 · ${personalAi} 个人 AI · ${orgAi} 组织 AI`
    : "管理我的设备与算力";
  return { text, online: onlineDevs > 0 };
}

function formatDirectPreviewHtml(c) {
  if (!c.last_message_preview) {
    return esc(c.role_title || (c.yu_number ? `#${c.yu_number}` : "点击发起传书"));
  }
  const sLbl = String(c.last_message_sender_label || "");
  const sKind = String(c.last_message_sender_kind || "human");
  const prevTxt = esc(c.last_message_preview);
  if (c.last_message_from_me) {
    return `我: ${prevTxt}`;
  }
  if (sKind === "agent_proxy" && sLbl) {
    return `<span class="cs-prev-actor">${esc(sLbl)}:</span> ${prevTxt}`;
  }
  if (sLbl && sLbl !== c.name) {
    return `<span class="cs-prev-actor">${esc(sLbl)}:</span> ${prevTxt}`;
  }
  return prevTxt;
}

function renderSessionRows(listEl, actions) {
  const sessions = getUnifiedSessions();
  const prevTop = listEl.scrollTop;
  if (!state.messagesLoaded && !sessions.length) {
    listEl.innerHTML = `<div style="padding:36px 18px;text-align:center;color:var(--cs-text-3);font-size:13px;">正在同步会话…</div>`;
    return;
  }
  const isTotallyEmpty = !sessions.length && !state.msgSearch && (state.msgScopeFilter || "all") === "all";
  listEl.innerHTML = !sessions.length ? (isTotallyEmpty ? `
    <div style="padding:28px 16px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px;">
      <img src="assets/sprites/skin_jade.png" alt="小玉" style="width:44px;height:44px;object-fit:contain;opacity:0.9;" />
      <div style="font-size:13.5px;font-weight:600;color:var(--cs-text-1);">欢迎来到「小玉 · 传书」</div>
      <div style="font-size:12px;color:var(--cs-text-3);line-height:1.5;">添加好友、加入组织，或点亮你的第一位 AI 伙伴开始协作</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin-top:4px;">
        <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="csEmptyAddFriend">${icon("user-plus", 13)} 添加好友</button>
        <button type="button" class="cs-btn cs-btn-sm" id="csEmptyNewAi">${icon("bot", 13)} 点亮 AI</button>
        <button type="button" class="cs-btn cs-btn-sm" id="csEmptyJoinOrg">${icon("building", 13)} 加入组织</button>
      </div>
    </div>
  ` : `
    <div style="padding:36px 18px;text-align:center;color:var(--cs-text-3);font-size:13px;">
      ${state.msgSearch ? "未找到匹配的联系人或对话" : "当前分类下暂无对话"}
    </div>
  `) : sessions.map((item) => {
    if (item.entryType === "managed_ai") {
      const t = item.data;
      const isActive = state.activeAiThread?.thread_key === t.thread_key && (!isMobile() || state.mobileSub === "chat");
      const actorKindTxt = t.actor_owner_type === "team" ? "组织 AI" : "我的 AI";
      const sLbl = String(t.last_message_sender_label || t.actor_name || "");
      const prevHtml = sLbl && sLbl !== t.peer_name
        ? `<span class="cs-prev-actor">${esc(sLbl)}:</span> ${esc(t.last_message_preview || "")}`
        : esc(t.last_message_preview || "");
      return `
        <div class="cs-session ai-monitor ${isActive ? "active" : ""}" role="button" tabindex="0" data-ai-thread="${esc(t.thread_key)}"
          title="对话对象：${esc(t.peer_name)} · 由${actorKindTxt}「${esc(t.actor_name)}」联络">
          ${avatarHtml({ name: t.peer_name, kind: t.peer_kind || "human", ownerType: t.peer_owner_type, size: 44 })}
          <div class="cs-session-body">
            <div class="cs-session-top">
              <span class="cs-session-name">
                <span>${esc(t.peer_name)}</span>
                <span class="cs-badge cs-badge-via" title="由${actorKindTxt}「${esc(t.actor_name)}」联络">由 ${esc(t.actor_name)}</span>
              </span>
              <span class="cs-session-time mono">${esc(fmtTime(t.last_message_at))}</span>
            </div>
            <div class="cs-session-bot">
              <span class="cs-session-prev">${prevHtml}</span>
              <span class="cs-session-flags">
                ${t.unread_count > 0 ? `<span class="cs-ai-dot" title="新动态">${t.unread_count > 99 ? "99+" : t.unread_count}</span>` : ""}
              </span>
            </div>
          </div>
        </div>
      `;
    }

    const c = item.data;
    const unread = Number(c.unread_count || 0);
    const isActive = !state.activeAiThread && c.account_id === state.activePeerId && (!isMobile() || state.mobileSub === "chat");
    return `
      <div class="cs-session ${c.pinned ? "pinned" : ""} ${unread > 0 ? "unread" : ""} ${isActive ? "active" : ""}" role="button" tabindex="0" data-peer="${esc(c.account_id)}">
        ${avatarHtml({ name: c.name, kind: c.kind, ownerType: c.owner_type, size: 44 })}
        <div class="cs-session-body">
          <div class="cs-session-top">
            <span class="cs-session-name">
              <span>${esc(c.name)}</span>
              ${identityBadgeHtml(c.kind, c.owner_type)}
            </span>
            <span class="cs-session-time mono">${esc(fmtTime(c.last_message_at))}</span>
          </div>
          <div class="cs-session-bot">
            <span class="cs-session-prev">${formatDirectPreviewHtml(c)}</span>
            <span class="cs-session-flags">
              ${c.pinned ? icon("pin", 12) : ""}
              ${c.muted ? icon("bell-off", 12) : ""}
              ${unread > 0 ? (c.muted ? `<span class="cs-gray-dot" title="免打扰未读"></span>` : `<span class="cs-red-dot">${unread > 99 ? "99+" : unread}</span>`) : ""}
            </span>
          </div>
        </div>
      </div>
    `;
  }).join("");
  listEl.scrollTop = prevTop;

  listEl.querySelector("#csEmptyAddFriend")?.addEventListener("click", () => openAddFriendModal(actions));
  listEl.querySelector("#csEmptyNewAi")?.addEventListener("click", () => openNewCitizenModal(actions));
  listEl.querySelector("#csEmptyJoinOrg")?.addEventListener("click", () => openCreateOrJoinOrgModal(actions));

  const aiByKey = Object.fromEntries((state.messagesData.managed_ai_threads || []).map((t) => [t.thread_key, t]));
  listEl.querySelectorAll("[data-ai-thread]").forEach((row) => {
    const t = aiByKey[row.dataset.aiThread];
    if (!t) return;
    const go = () => actions.openAiThread(t);
    row.onclick = go;
    row.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
  });

  listEl.querySelectorAll("[data-peer]").forEach((row) => {
    const pid = row.dataset.peer;
    row.onclick = () => actions.openChat(pid);
    row.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); actions.openChat(pid); } };
    row.oncontextmenu = (e) => {
      e.preventDefault();
      if (state.inspectCitizenId) return;
      const c = (state.messagesData.contacts || []).find((x) => x.account_id === pid);
      if (!c) return;
      openPopover(row, [
        { icon: "pin", label: c.pinned ? "取消置顶" : "置顶会话", onClick: () => actions.togglePin(pid, !c.pinned) },
        { icon: c.muted ? "bell" : "bell-off", label: c.muted ? "取消免打扰" : "消息免打扰", onClick: () => actions.toggleMute(pid, !c.muted) },
        { icon: "user", label: "查看资料主页", onClick: () => actions.openProfile(pid) },
      ]);
    };
  });
}

export function renderMessagesMidColumn(container, actions) {
  const vac = state.messagesData.viewing_as_citizen;
  const unmutedTotal = state.pulse.unmutedUnreadCount || 0;
  const mobileTitle = unmutedTotal > 0 ? `传书 (${unmutedTotal > 99 ? "99+" : unmutedTotal})` : "传书";
  const aiThreads = state.messagesData.managed_ai_threads || [];
  const contactsArr = state.messagesData.contacts || [];
  const hasMyAi = aiThreads.some((t) => t.actor_owner_type === "human") || contactsArr.some((c) => c.relation === "my_ai");
  const hasOrgAi = aiThreads.some((t) => t.actor_owner_type === "team") || contactsArr.some((c) => c.relation === "team_ai" && c.can_manage);
  const devSummary = deviceHeartbeatSummary();
  const curF = state.msgScopeFilter || "all";

  container.innerHTML = `
    ${isMobile() ? `
    <div class="cs-mid-hd">
      <span class="cs-mid-title">${esc(mobileTitle)}</span>
      <button type="button" class="cs-btn-icon soft-fill" id="csQuickAdd" title="新建与添加" aria-label="新建与添加">${icon("plus", 17)}</button>
    </div>
    <div style="padding:4px 12px 8px;background:#fff;">
      <div class="cs-search">${icon("search", 15)}<input id="csMsgSearch" value="${esc(state.msgSearch)}" placeholder="搜索联系人、AI 或玉号" autocomplete="off" /></div>
    </div>` : `
    <div class="cs-sb-search-wrap">
      <div class="cs-search">${icon("search", 14)}<input id="csMsgSearch" value="${esc(state.msgSearch)}" placeholder="搜索对话、联系人或玉号" autocomplete="off" /></div>
    </div>`}
    ${vac ? `
      <div class="cs-inspect-bar">
        <span style="display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${icon("eye", 14)} 查看消息：${esc(vac.name)} #${esc(vac.yu_number)}</span>
        <button type="button" class="cs-btn cs-btn-sm cs-btn-ai" id="csExitInspect">退出</button>
      </div>
    ` : `
      ${isMobile() ? `
      <div class="cs-mid-status" id="csDeviceStrip" role="button" tabindex="0" title="进入设备与算力工作台">
        <span><span class="cs-mid-status-dot ${devSummary.online ? "" : "offline"}"></span>${esc(devSummary.text)}</span>
        ${icon("chevron-right", 15)}
      </div>` : ""}
      ${(hasMyAi || hasOrgAi) ? `
        <div class="cs-scope-bar" id="csScopeBar">
          <button type="button" data-mf="all" class="${curF === "all" ? "active" : ""}">全部</button>
          <button type="button" data-mf="me" class="${curF === "me" ? "active" : ""}">我的对话</button>
          ${hasMyAi ? `<button type="button" data-mf="my_ai" class="${curF === "my_ai" ? "active" : ""}">我的 AI</button>` : ""}
          ${hasOrgAi ? `<button type="button" data-mf="org_ai" class="${curF === "org_ai" ? "active" : ""}">组织 AI</button>` : ""}
        </div>
      ` : ""}
    `}
    <div class="cs-mid-scroll" id="csSessionList"></div>
  `;

  const listEl = container.querySelector("#csSessionList");
  renderSessionRows(listEl, actions);

  const searchInp = container.querySelector("#csMsgSearch");
  if (searchInp) {
    searchInp.oninput = (e) => {
      state.msgSearch = e.target.value || "";
      renderSessionRows(listEl, actions);
    };
  }
  container.querySelectorAll("[data-mf]").forEach((btn) => {
    btn.onclick = () => {
      state.msgScopeFilter = btn.dataset.mf;
      container.querySelectorAll("[data-mf]").forEach((b) => b.classList.toggle("active", b.dataset.mf === state.msgScopeFilter));
      renderSessionRows(listEl, actions);
    };
  });
  const addBtn = container.querySelector("#csQuickAdd");
  if (addBtn) {
    addBtn.onclick = () => openPopover(addBtn, [
      { icon: "user-plus", label: "添加好友", onClick: () => openAddFriendModal(actions) },
      { icon: "bot", label: "点亮 AI 员工", onClick: () => openNewCitizenModal(actions) },
      { icon: "building", label: "创建 / 加入组织", onClick: () => openCreateOrJoinOrgModal(actions) },
      { icon: "qr-code", label: "我的玉号名片", onClick: () => openMyCardModal() },
    ]);
  }
  const strip = container.querySelector("#csDeviceStrip");
  if (strip) strip.onclick = () => actions.openDevicesWorkbench("personal");
  container.querySelector("#csExitInspect")?.addEventListener("click", () => actions.exitInspectCitizen());
}

function renderAttachmentsHtml(atts, isRightBubble, bodyTxt, title, quoteHtml) {
  if (!atts.length) return "";
  return `<div class="cs-att-list ${!bodyTxt && !title && !quoteHtml ? "solo" : ""}">${atts.map((a) => {
    const rawUrl = String(a.url || `api/messages/attachments/${a.id}`);
    const safeUrl = /^(https?:|\/|api\/)/i.test(rawUrl) ? rawUrl : `api/messages/attachments/${a.id}`;
    const url = esc(safeUrl);
    const dlUrl = `${url}${url.includes("?") ? "&" : "?"}download=1`;
    const fn = esc(a.filename || "附件");
    const sz = esc(fmtBytes(a.size));
    if (a.kind === "image") {
      return `<img class="cs-att-img" src="${url}" alt="${fn}" loading="lazy" data-lb-url="${url}" data-lb-dl="${dlUrl}" data-lb-name="${fn}" />`;
    }
    if (a.kind === "video") {
      return `<div><video class="cs-att-video" src="${url}" controls preload="metadata" playsinline></video><div style="display:flex;justify-content:space-between;font-size:11px;margin-top:4px;opacity:0.85;"><span>${fn} · ${sz}</span><a href="${dlUrl}" download="${fn}" style="color:${isRightBubble ? "#E0F2FE" : "var(--cs-brand)"};">下载</a></div></div>`;
    }
    return `<a class="cs-att-file" href="${dlUrl}" download="${fn}" target="_blank" rel="noopener"><span class="cs-att-ext">${esc(extBadge(a.filename, a.kind))}</span><span style="min-width:0;flex:1;display:flex;flex-direction:column;"><span style="font-size:12.5px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${fn}</span><span style="font-size:11px;opacity:0.78;">${sz} · 点击下载</span></span></a>`;
  }).join("")}</div>`;
}

function buildBubblesHtml(peer, msgs, myId, myName, vac) {
  if (!msgs.length) {
    return `<div style="margin:auto;text-align:center;color:var(--cs-text-3);font-size:13px;">还没有与 ${esc(peer.name)} 的传书记录，发一条消息打个招呼吧。</div>`;
  }
  const myHumanId = state.user?.account_id || myId;
  let lastMs = 0;
  return msgs.map((m) => {
    let divHtml = "";
    const ms = Date.parse(m.created_at || "") || 0;
    if (ms && (!lastMs || ms - lastMs > 5 * 60 * 1000)) {
      divHtml = `<div class="cs-time-div mono">${esc(fmtDividerTime(m.created_at))}</div>`;
      lastMs = ms;
    }
    const isRight = m.from_account_id === myId;
    const sender = resolveMsgSenderClient(m, myHumanId, vac);
    const isProxy = isRight && !vac && sender.kind === "agent_proxy";
    const isInspectedActor = isRight && Boolean(vac);
    const rowCls = isInspectedActor
      ? "me ai-actor"
      : isProxy
        ? "me ai-proxy"
        : (isRight ? "me" : "peer");

    const atts = Array.isArray(m.attachments) ? m.attachments : [];
    const bodyTxt = String(m.body || "");
    const quoteHtml = m.reply_to
      ? `<div class="cs-msg-quote" data-jump-msg="${esc(m.reply_to.id)}">${esc(m.reply_to.from_name || "")}：${esc(m.reply_to.preview || "")}</div>`
      : "";
    const attsHtml = renderAttachmentsHtml(atts, isRight, bodyTxt, m.title, quoteHtml);
    const titleHtml = m.title ? `<div style="font-weight:600;margin-bottom:3px;">${esc(m.title)}</div>` : "";

    let av;
    if (isInspectedActor) {
      av = avatarHtml({ name: vac.name, kind: "agent", ownerType: vac.owner_type, size: 34 });
    } else if (isProxy) {
      av = avatarHtml({ name: sender.label, kind: "agent", ownerType: "human", size: 34 });
    } else if (isRight) {
      av = avatarHtml({ name: myName, kind: "human", size: 34 });
    } else {
      av = `<button type="button" style="border:none;background:none;padding:0;cursor:pointer;" aria-label="查看资料" data-open-profile="${esc(peer.account_id)}">${avatarHtml({ name: peer.name, kind: peer.kind, ownerType: peer.owner_type, size: 34 })}</button>`;
    }

    // 严格署名：只要不是人类本人亲手发的（AI 代发或巡检中的 AI 发出），都在气泡上方明确标出真实发送者名，绝不伪装成「我」
    const senderTagHtml = isInspectedActor
      ? `<div class="cs-msg-sender">${esc(vac.name)}</div>`
      : isProxy
        ? `<div class="cs-msg-sender">${esc(sender.label)}</div>`
        : (!isRight && sender.kind === "agent_proxy")
          ? `<div class="cs-msg-sender">${esc(sender.label)}</div>`
          : "";

    const actionsHtml = vac ? `
      <div class="cs-msg-actions">
        <button type="button" class="cs-msg-act-btn" data-copy-id="${esc(m.id)}">${icon("copy", 12)} 复制</button>
      </div>
    ` : `
      <div class="cs-msg-actions">
        <button type="button" class="cs-msg-act-btn" data-quote-id="${esc(m.id)}">${icon("reply", 12)} 引用</button>
        <button type="button" class="cs-msg-act-btn" data-copy-id="${esc(m.id)}">${icon("copy", 12)} 复制</button>
      </div>
    `;
    return `${divHtml}<div class="cs-msg-row ${rowCls}" id="msg_${esc(m.id)}">
      ${av}
      <div class="cs-msg-col">
        ${senderTagHtml}
        <div class="cs-msg-bub" data-bub-tap="${esc(m.id)}">${quoteHtml}${titleHtml}${esc(bodyTxt)}${attsHtml}</div>
        ${actionsHtml}
      </div>
    </div>`;
  }).join("");
}

function buildManagedAiBubblesHtml(t, msgs) {
  if (!msgs.length) {
    return `<div style="margin:auto;text-align:center;color:var(--cs-text-3);font-size:13px;">正在加载 ${esc(t.actor_name)} ↔ ${esc(t.peer_name)} 的对话记录…</div>`;
  }
  let lastMs = 0;
  return msgs.map((m) => {
    let divHtml = "";
    const ms = Date.parse(m.created_at || "") || 0;
    if (ms && (!lastMs || ms - lastMs > 5 * 60 * 1000)) {
      divHtml = `<div class="cs-time-div mono">${esc(fmtDividerTime(m.created_at))}</div>`;
      lastMs = ms;
    }
    const isActorSide = m.from_account_id === t.actor_id;
    const sender = resolveMsgSenderClient(m, state.user?.account_id || "", { name: t.actor_name });
    const senderName = isActorSide ? t.actor_name : (sender.label || t.peer_name);
    const atts = Array.isArray(m.attachments) ? m.attachments : [];
    const bodyTxt = String(m.body || "");
    const quoteHtml = m.reply_to
      ? `<div class="cs-msg-quote" data-jump-msg="${esc(m.reply_to.id)}">${esc(m.reply_to.from_name || "")}：${esc(m.reply_to.preview || "")}</div>`
      : "";
    const attsHtml = renderAttachmentsHtml(atts, isActorSide, bodyTxt, m.title, quoteHtml);
    const titleHtml = m.title ? `<div style="font-weight:600;margin-bottom:3px;">${esc(m.title)}</div>` : "";
    const av = isActorSide
      ? `<button type="button" style="border:none;background:none;padding:0;cursor:pointer;" aria-label="查看 ${esc(t.actor_name)} 主页" data-open-profile="${esc(t.actor_id)}">${avatarHtml({ name: t.actor_name, kind: "agent", ownerType: t.actor_owner_type, size: 34 })}</button>`
      : `<button type="button" style="border:none;background:none;padding:0;cursor:pointer;" aria-label="查看 ${esc(t.peer_name)} 主页" data-open-profile="${esc(t.peer_id)}">${avatarHtml({ name: t.peer_name, kind: t.peer_kind, ownerType: t.peer_owner_type, size: 34 })}</button>`;

    return `${divHtml}<div class="cs-msg-row ${isActorSide ? "me ai-actor" : "peer"}" id="msg_${esc(m.id)}">
      ${av}
      <div class="cs-msg-col">
        <div class="cs-msg-sender">${esc(senderName)}</div>
        <div class="cs-msg-bub" data-bub-tap="${esc(m.id)}">${quoteHtml}${titleHtml}${esc(bodyTxt)}${attsHtml}</div>
        <div class="cs-msg-actions">
          <button type="button" class="cs-msg-act-btn" data-copy-id="${esc(m.id)}">${icon("copy", 12)} 复制</button>
        </div>
      </div>
    </div>`;
  }).join("");
}

function bindBubbleEvents(root, msgs, actions) {
  const byId = Object.fromEntries(msgs.map((m) => [m.id, m]));
  root.querySelectorAll("[data-open-profile]").forEach((el) => {
    el.onclick = () => actions.openProfile(el.dataset.openProfile);
  });
  root.querySelectorAll("[data-lb-url]").forEach((img) => {
    img.onclick = (e) => { e.stopPropagation(); openLightbox(img.dataset.lbUrl, img.dataset.lbDl, img.dataset.lbName); };
  });
  root.querySelectorAll("[data-bub-tap]").forEach((bub) => {
    bub.onclick = (e) => {
      if (e.target.closest("a, img, video, [data-jump-msg]")) return;
      const row = bub.closest(".cs-msg-row");
      if (!row) return;
      const was = row.classList.contains("show-actions");
      root.querySelectorAll(".cs-msg-row.show-actions").forEach((r) => r.classList.remove("show-actions"));
      if (!was) row.classList.add("show-actions");
    };
  });
  root.querySelectorAll("[data-jump-msg]").forEach((q) => {
    q.onclick = (e) => {
      e.stopPropagation();
      const el = document.getElementById(`msg_${q.dataset.jumpMsg}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("highlight");
        setTimeout(() => el.classList.remove("highlight"), 1500);
      } else {
        showNotice("原消息不在当前窗口范围内", true);
      }
    };
  });
  root.querySelectorAll("[data-quote-id]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const m = byId[btn.dataset.quoteId];
      if (!m) return;
      const sender = resolveMsgSenderClient(m, state.user?.account_id || "", state.messagesData.viewing_as_citizen);
      state.replyingTo = {
        id: m.id,
        from_name: sender.label || m.from_name || m.from_account_id,
        preview: (m.body || (m.attachments?.[0]?.filename ? `[附件] ${m.attachments[0].filename}` : "消息")).slice(0, 80),
      };
      notify();
    };
  });
  root.querySelectorAll("[data-copy-id]").forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const m = byId[btn.dataset.copyId];
      if (!m) return;
      const ok = await copyText(m.body || m.attachments?.map((a) => a.filename).join(", ") || "");
      showNotice(ok ? "已复制消息内容" : "复制失败，请手动选中复制", !ok);
    };
  });
}

export function patchMessagesFromPulse(midEl, stageEl, detailEl, actions) {
  const listEl = midEl?.querySelector("#csSessionList");
  if (listEl) renderSessionRows(listEl, actions);

  if (state.activeAiThread) {
    const t = state.activeAiThread;
    const bubs = stageEl?.querySelector("#csBubbles");
    if (!bubs || bubs.dataset.peerId !== t.thread_key) return false;
    const msgs = getManagedAiThreadMessages(t);
    const sig = `${msgs.length}:${msgs[msgs.length - 1]?.id || ""}`;
    if (bubs.dataset.sig !== sig) {
      const dist = bubs.scrollHeight - bubs.scrollTop - bubs.clientHeight;
      const prevTop = bubs.scrollTop;
      bubs.dataset.sig = sig;
      bubs.innerHTML = buildManagedAiBubblesHtml(t, msgs);
      bindBubbleEvents(bubs, msgs, actions);
      bubs.scrollTop = dist < 120 ? bubs.scrollHeight : prevTop;
    }
    return true;
  }

  const bubs = stageEl?.querySelector("#csBubbles");
  const peer = getActivePeer();
  if (!bubs || !peer || bubs.dataset.peerId !== peer.account_id) return false;

  const msgs = getThreadMessages(peer.account_id);
  const myId = state.messagesData.my_account_id;
  const myName = state.user?.display_name || state.user?.username || "我";
  const vac = state.messagesData.viewing_as_citizen;
  const distFromBottom = bubs.scrollHeight - bubs.scrollTop - bubs.clientHeight;
  const prevScrollTop = bubs.scrollTop;

  const sig = `${msgs.length}:${msgs[msgs.length - 1]?.id || ""}`;
  if (bubs.dataset.sig !== sig) {
    bubs.dataset.sig = sig;
    bubs.innerHTML = buildBubblesHtml(peer, msgs, myId, myName, vac);
    bindBubbleEvents(bubs, msgs, actions);
    bubs.scrollTop = distFromBottom < 120 ? bubs.scrollHeight : prevScrollTop;
  }

  if (detailEl && !isMobile() && state.rightPanelOpen) {
    renderDesktopDetailPanel(detailEl, peer, msgs, actions);
  }
  const searchBtn = stageEl?.querySelector("#csSearchHistBtn");
  if (searchBtn) {
    searchBtn.onclick = () => openSearchHistoryModal(peer.name, getThreadMessages(peer.account_id), (mid) => actions.jumpToMessage(peer.account_id, mid));
  }
  return true;
}

function renderManagedAiChatStage(stageEl, detailEl, t, actions, { fromPulse = false } = {}) {
  const msgs = getManagedAiThreadMessages(t);
  const prevBubs = stageEl.querySelector("#csBubbles");
  const prevDist = prevBubs ? (prevBubs.scrollHeight - prevBubs.scrollTop - prevBubs.clientHeight) : 0;
  const prevScrollTop = prevBubs ? prevBubs.scrollTop : 0;
  const prevKey = prevBubs ? prevBubs.dataset.peerId : "";
  const msgSig = `${msgs.length}:${msgs[msgs.length - 1]?.id || ""}`;
  const actorBadge = t.actor_owner_type === "team" ? "组织数字员工" : "我的个人 AI";

  stageEl.innerHTML = `
    <div class="cs-chat-hd">
      <div class="cs-chat-hd-l">
        <button type="button" class="cs-btn-icon cs-mobile-back" id="csMobBack" aria-label="返回" style="width:auto;padding:0 8px 0 4px;">
          ${icon("chevron-left", 21)}
        </button>
        <div class="cs-chat-hd-info" id="csAiThreadHd">
          <div class="cs-chat-hd-name">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.peer_name)}</span>
            <span class="cs-badge cs-badge-via">由 ${esc(t.actor_name)} 联络</span>
          </div>
          <div class="cs-chat-hd-sub">${t.peer_yu_number ? `#${esc(t.peer_yu_number)} · ` : ""}由${actorBadge}「${esc(t.actor_name)} #${esc(t.actor_yu_number)}」对外联络</div>
        </div>
      </div>
      <div class="cs-chat-hd-r">
        ${!isMobile() ? `
          <button type="button" class="cs-btn-icon" id="csAiSearchHist" aria-label="查找聊天记录" title="查找聊天记录">${icon("search", 17)}</button>
          ${!state.rightPanelOpen ? `<button type="button" class="cs-btn-icon" id="csToggleRightBtn" aria-label="展开详情栏" title="展开详情栏">${icon("panel-right", 17)}</button>` : ""}
        ` : ""}
      </div>
    </div>
    <div class="cs-bubbles" id="csBubbles" data-peer-id="${esc(t.thread_key)}" data-sig="${esc(msgSig)}">${buildManagedAiBubblesHtml(t, msgs)}</div>
    <div class="cs-monitor-bar">
      <div class="cs-monitor-hint">${icon("eye", 15)} 对话对象：<strong>${esc(t.peer_name)}</strong>（由 <strong>${esc(t.actor_name)}</strong> 经手联络）</div>
      <div class="cs-monitor-acts">
        <button type="button" class="cs-btn cs-btn-sm" id="csMonDmPeer">${icon("message-square", 14)} 亲自私信 ${esc(t.peer_name)}</button>
        <button type="button" class="cs-btn cs-btn-ai cs-btn-sm" id="csMonInstructAi">${icon("bot", 14)} 指示 ${esc(t.actor_name)} 处理</button>
      </div>
    </div>
  `;

  const bubs = stageEl.querySelector("#csBubbles");
  if (bubs) {
    if (!fromPulse || prevKey !== t.thread_key || prevDist < 120) bubs.scrollTop = bubs.scrollHeight;
    else bubs.scrollTop = prevScrollTop;
    bindBubbleEvents(bubs, msgs, actions);
  }
  stageEl.querySelector("#csMobBack")?.addEventListener("click", () => actions.goBack());
  stageEl.querySelector("#csAiThreadHd")?.addEventListener("click", () => actions.openProfile(t.peer_id));
  stageEl.querySelector("#csToggleRightBtn")?.addEventListener("click", () => setPref("rightPanelOpen", "cs_right_open", !state.rightPanelOpen));
  stageEl.querySelector("#csAiSearchHist")?.addEventListener("click", () => {
    openSearchHistoryModal(`${t.peer_name}（由 ${t.actor_name} 联络）`, msgs, (mid) => {
      const target = document.getElementById(`msg_${mid}`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.classList.add("highlight");
        setTimeout(() => target.classList.remove("highlight"), 1600);
      }
    });
  });
  stageEl.querySelector("#csMonDmPeer")?.addEventListener("click", () => {
    actions.openChat(t.peer_id, { name: t.peer_name, kind: t.peer_kind, owner_type: t.peer_owner_type, owner_name: t.peer_owner_name, yu_number: t.peer_yu_number });
  });
  stageEl.querySelector("#csMonInstructAi")?.addEventListener("click", () => {
    actions.instructAiAboutPeer(
      t.actor_id,
      { name: t.actor_name, kind: "agent", owner_type: t.actor_owner_type, owner_name: t.actor_owner_name, yu_number: t.actor_yu_number },
      t.peer_name
    );
  });

  if (detailEl) {
    if (!isMobile() && state.rightPanelOpen) {
      detailEl.classList.remove("hidden");
      const allMedia = msgs.flatMap((m) => m.attachments || []);
      const media = allMedia.slice(-6).reverse();
      detailEl.innerHTML = `
        <div class="cs-detail-hd">
          <span class="cs-detail-hd-title">对话详情</span>
          <button type="button" class="cs-btn-icon active" id="csDetailCloseBtn" aria-label="收起详情栏" title="收起详情栏">${icon("panel-right", 17)}</button>
        </div>
        <div class="cs-detail-body">
        <div style="font-size:12px;font-weight:500;color:var(--cs-text-3);">对话对象与经手 AI</div>
        <div class="cs-subcard" style="margin-top:0;">
          <div class="cs-subcard-row" style="cursor:pointer;" id="csAiDetPeer">
            <div style="display:flex;align-items:center;gap:9px;min-width:0;">
              ${avatarHtml({ name: t.peer_name, kind: t.peer_kind, ownerType: t.peer_owner_type, size: 36 })}
              <div style="min-width:0;">
                <div style="font-weight:600;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.peer_name)}</div>
                <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);">${t.peer_yu_number ? "#" + esc(t.peer_yu_number) + " · 对话对象" : "对话对象"}</div>
              </div>
            </div>
            ${icon("chevron-right", 14)}
          </div>
          <div class="cs-subcard-row" style="cursor:pointer;" id="csAiDetActor">
            <div style="display:flex;align-items:center;gap:9px;min-width:0;">
              ${avatarHtml({ name: t.actor_name, kind: "agent", ownerType: t.actor_owner_type, size: 36 })}
              <div style="min-width:0;">
                <div style="font-weight:600;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.actor_name)}</div>
                <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(t.actor_yu_number)} · ${actorBadge}（经手方）</div>
              </div>
            </div>
            ${icon("chevron-right", 14)}
          </div>
        </div>
        <div>
          <div style="font-size:12px;font-weight:500;color:var(--cs-text-2);margin-bottom:8px;">共享文件与图片 (${allMedia.length})</div>
          ${!media.length ? `<div style="font-size:12px;color:var(--cs-text-3);">暂无共享图片或文件</div>` : `
            <div class="cs-detail-media-grid">
              ${media.map((a) => {
                const rawUrl = String(a.url || `api/messages/attachments/${a.id}`);
                const url = esc(/^(https?:|\/|api\/)/i.test(rawUrl) ? rawUrl : `api/messages/attachments/${a.id}`);
                const dl = `${url}${url.includes("?") ? "&" : "?"}download=1`;
                return a.kind === "image"
                  ? `<div class="cs-detail-media-tile" data-det-lb="${url}" data-det-dl="${dl}" data-det-name="${esc(a.filename)}"><img src="${url}" alt="${esc(a.filename)}" /></div>`
                  : `<a class="cs-detail-media-tile" href="${dl}" download="${esc(a.filename)}" target="_blank" rel="noopener">${icon("file", 18)}<span style="margin-top:3px;">${esc(extBadge(a.filename, a.kind))}</span></a>`;
              }).join("")}
            </div>
          `}
        </div>
        </div>
      `;
      detailEl.querySelector("#csDetailCloseBtn")?.addEventListener("click", () => setPref("rightPanelOpen", "cs_right_open", false));
      detailEl.querySelector("#csAiDetActor")?.addEventListener("click", () => actions.openProfile(t.actor_id));
      detailEl.querySelector("#csAiDetPeer")?.addEventListener("click", () => actions.openProfile(t.peer_id));
      detailEl.querySelectorAll("[data-det-lb]").forEach((tile) => {
        tile.onclick = () => openLightbox(tile.dataset.detLb, tile.dataset.detDl, tile.dataset.detName);
      });
    } else {
      detailEl.classList.add("hidden");
    }
  }
}

export function renderChatStage(stageEl, detailEl, actions, { fromPulse = false } = {}) {
  if (state.activeAiThread) {
    renderManagedAiChatStage(stageEl, detailEl, state.activeAiThread, actions, { fromPulse });
    return;
  }

  const peer = getActivePeer();
  const vac = state.messagesData.viewing_as_citizen;

  if (isMobile() && state.mobileSub === "chat_detail" && peer) {
    renderMobileChatDetail(stageEl, peer, actions);
    if (detailEl) detailEl.classList.add("hidden");
    return;
  }

  if (!peer) {
    stageEl.innerHTML = `
      ${isMobile() ? `
        <div class="cs-m-nav">
          <button type="button" class="cs-btn-icon" id="csEmptyBack" aria-label="返回">${icon("chevron-left", 20)}</button>
          <strong style="font-size:15px;">传书</strong>
          <span style="width:34px;"></span>
        </div>
      ` : ""}
      <div class="cs-empty-stage">
        <img class="cs-boot-logo" src="assets/sprites/skin_jade.png" alt="传书" style="width:54px;height:54px;border-radius:16px;opacity:0.9;" />
        <div style="font-size:15px;font-weight:600;color:var(--cs-text-2);">传书 · 对话与协作</div>
        <div style="font-size:12.5px;">${isMobile() ? "返回会话列表选择一位联系人开始对话" : "从左侧选择一位好友、个人 AI 或受管 AI 对话"}</div>
      </div>
    `;
    stageEl.querySelector("#csEmptyBack")?.addEventListener("click", () => actions.goBack());
    if (detailEl) detailEl.classList.add("hidden");
    return;
  }

  const msgs = getThreadMessages(peer.account_id);
  const myId = state.messagesData.my_account_id;
  const myName = state.user?.display_name || state.user?.username || "我";
  const otherUnread = Math.max(0, (state.pulse.unmutedUnreadCount || 0) - (peer.muted ? 0 : Number(peer.unread_count || 0)));
  const isAI = peer.kind === "agent";
  const isSys = peer.kind === "system" || peer.account_id === "tashan-support";
  const subLine = vac
    ? `${vac.name} (#${vac.yu_number}) 与 ${peer.name} 的对话 · 仅阅读`
    : isSys
      ? "系统与组织审批通知（只读频道）"
      : isAI
        ? `${peer.yu_number ? "#" + peer.yu_number + " · " : ""}${peer.owner_type === "team" ? `${peer.owner_name || "组织"} AI 员工` : `${peer.owner_name || "个人"} AI 员工`}`
        : `${peer.yu_number ? "#" + peer.yu_number + " · " : ""}私信对话`;

  const prevBubs = stageEl.querySelector("#csBubbles");
  const prevDist = prevBubs ? (prevBubs.scrollHeight - prevBubs.scrollTop - prevBubs.clientHeight) : 0;
  const prevScrollTop = prevBubs ? prevBubs.scrollTop : 0;
  const prevPeer = prevBubs ? prevBubs.dataset.peerId : "";
  const prevDraft = (prevPeer === peer.account_id ? stageEl.querySelector("#csComposeInput")?.value : undefined) ?? (state.chatDrafts[peer.account_id] || "");
  state.chatDrafts[peer.account_id] = prevDraft;

  const peerAtts = getPeerAttachments(peer.account_id);
  const hasMore = Boolean(state.peerHasMore[peer.account_id]) && msgs.length > 0;
  const loadMoreHtml = hasMore
    ? `<div class="cs-load-more-wrap"><button type="button" class="cs-btn cs-btn-sm" id="csLoadMoreBtn">加载更早消息</button></div>`
    : "";
  const bubbleHtml = loadMoreHtml + buildBubblesHtml(peer, msgs, myId, myName, vac);
  const msgSig = `${msgs.length}:${msgs[msgs.length - 1]?.id || ""}`;

  const replyBarHtml = state.replyingTo ? `
    <div class="cs-reply-bar">
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">回复 ${esc(state.replyingTo.from_name)}：${esc(state.replyingTo.preview)}</span>
      <button type="button" class="cs-btn-icon" id="csCancelReply" aria-label="取消引用" style="width:28px;height:28px;">${icon("x", 14)}</button>
    </div>
  ` : "";

  const trayHtml = peerAtts.length ? `
    <div class="cs-att-tray" id="csAttTray">
      ${peerAtts.map((it) => `
        <div class="cs-att-chip" data-chip-id="${esc(it.localId)}">
          ${it.previewUrl ? `<img src="${esc(it.previewUrl)}" alt="" />` : icon("file", 16)}
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:130px;">${esc(it.file.name)}</span>
          <span class="cs-att-st" style="font-size:11px;color:${it.status === "error" ? "var(--cs-danger)" : "var(--cs-text-3)"};">${it.status === "uploading" ? `${it.progress}%` : (it.status === "error" ? "失败" : fmtBytes(it.file.size))}</span>
          <button type="button" class="cs-btn-icon" aria-label="移除附件" style="width:24px;height:24px;" data-rm-att="${esc(it.localId)}">${icon("x", 12)}</button>
        </div>
      `).join("")}
    </div>
  ` : "";

  const uploading = peerAtts.some((x) => x.status === "uploading");
  const sending = Boolean(state.sendingPeers[peer.account_id]);
  const isSysReadOnly = peer.account_id === "tashan-support";

  stageEl.innerHTML = `
    <div class="cs-chat-hd">
      <div class="cs-chat-hd-l">
        <button type="button" class="cs-btn-icon cs-mobile-back" id="csMobBack" aria-label="返回" style="width:auto;padding:0 8px 0 4px;gap:3px;">
          ${icon("chevron-left", 21)}
          ${otherUnread > 0 ? `<span class="cs-badge cs-badge-neutral mono">${otherUnread}</span>` : ""}
        </button>
        <div class="cs-chat-hd-info" id="csPeerHeaderInfo">
          <div class="cs-chat-hd-name">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${vac ? `${esc(vac.name)} ↔ ${esc(peer.name)}` : esc(peer.name)}</span>
            ${identityBadgeHtml(peer.kind, peer.owner_type)}
          </div>
          <div class="cs-chat-hd-sub">${esc(subLine)}</div>
        </div>
      </div>
      <div class="cs-chat-hd-r">
        ${!isMobile() ? `
          <button type="button" class="cs-btn-icon" id="csSearchHistBtn" aria-label="查找聊天记录" title="查找聊天记录">${icon("search", 17)}</button>
          ${!state.rightPanelOpen ? `<button type="button" class="cs-btn-icon" id="csToggleRightBtn" aria-label="展开聊天详情" title="展开聊天详情">${icon("panel-right", 17)}</button>` : ""}
        ` : `
          <button type="button" class="cs-btn-icon" id="csMobDetailBtn" aria-label="聊天详情" title="聊天详情">${icon("more-horizontal", 20)}</button>
        `}
      </div>
    </div>
    <div class="cs-bubbles" id="csBubbles" data-peer-id="${esc(peer.account_id)}" data-sig="${esc(msgSig)}">${bubbleHtml}</div>
    ${vac ? `
      <div class="cs-inspect-bar" style="justify-content:center;padding:12px;">
        <span>正在查看「${esc(vac.name)}」的对话记录（仅阅读）</span>
        <button type="button" class="cs-btn cs-btn-sm cs-btn-ai" id="csExitInspectBottom">返回我的消息</button>
      </div>
    ` : isSysReadOnly ? `
      <div class="cs-inspect-bar" style="justify-content:center;padding:12px;background:var(--cs-bg-surface);color:var(--cs-text-3);border-top:1px solid var(--cs-border-light);border-bottom:none;">
        <span>系统通知频道（只读）</span>
      </div>
    ` : `
      <div class="cs-compose-wrap">
        ${replyBarHtml}
        ${trayHtml}
        <input type="file" id="csImgInput" accept="image/*,video/*" multiple class="hidden" />
        <input type="file" id="csFileInput" multiple class="hidden" />
        <div class="cs-compose-tools">
          <button type="button" class="cs-btn-icon" id="csPickImg" aria-label="发送图片或视频" title="发送图片或视频">${icon("image", 18)}</button>
          <button type="button" class="cs-btn-icon" id="csPickFile" aria-label="发送本地文件" title="发送本地文件">${icon("paperclip", 18)}</button>
        </div>
        <div class="cs-compose-row">
          <button type="button" class="cs-btn-icon cs-mobile-plus" id="csMobPlus" aria-label="添加图片或文件" title="添加图片或文件">${icon("plus-circle", 22)}</button>
          <textarea id="csComposeInput" class="cs-compose-input" rows="${isMobile() ? 1 : 3}" maxlength="8000" placeholder="${isMobile() ? `发消息给 ${esc(peer.name)}…` : `发给 ${esc(peer.name)}（Enter 发送，Shift+Enter 换行，支持粘贴截图或拖拽文件）`}">${esc(prevDraft)}</textarea>
          <button type="button" class="cs-btn cs-btn-primary" id="csSendBtn" ${(uploading || sending) ? "disabled" : ""}>${uploading ? "上传中…" : (sending ? "发送中…" : "发送")}</button>
        </div>
      </div>
    `}
  `;

  const bubs = stageEl.querySelector("#csBubbles");
  if (bubs) {
    if (!fromPulse || prevPeer !== peer.account_id || prevDist < 120) {
      bubs.scrollTop = bubs.scrollHeight;
    } else {
      bubs.scrollTop = prevScrollTop;
    }
    const loadMoreBtn = bubs.querySelector("#csLoadMoreBtn");
    if (loadMoreBtn) {
      loadMoreBtn.onclick = async () => {
        loadMoreBtn.disabled = true;
        loadMoreBtn.textContent = "加载中…";
        await actions.loadMorePeerMessages(peer.account_id);
      };
    }
    bindBubbleEvents(bubs, msgs, actions);
  }

  stageEl.querySelector("#csPeerHeaderInfo")?.addEventListener("click", () => {
    if (peer.account_id !== "tashan-support") actions.openProfile(peer.account_id);
  });
  stageEl.querySelector("#csMobBack")?.addEventListener("click", () => actions.goBack());
  stageEl.querySelector("#csMobDetailBtn")?.addEventListener("click", () => actions.openMobileChatDetail());
  stageEl.querySelector("#csToggleRightBtn")?.addEventListener("click", () => setPref("rightPanelOpen", "cs_right_open", !state.rightPanelOpen));
  stageEl.querySelector("#csSearchHistBtn")?.addEventListener("click", () => {
    openSearchHistoryModal(peer.name, getThreadMessages(peer.account_id), (mid) => actions.jumpToMessage(peer.account_id, mid));
  });
  stageEl.querySelector("#csExitInspectBottom")?.addEventListener("click", () => actions.exitInspectCitizen());

  const inp = stageEl.querySelector("#csComposeInput");
  const sendBtn = stageEl.querySelector("#csSendBtn");
  const peerId = peer.account_id;

  const autoResizeMobInput = () => {
    if (!inp || !isMobile()) return;
    inp.style.height = "auto";
    inp.style.height = Math.min(108, Math.max(38, inp.scrollHeight)) + "px";
  };
  autoResizeMobInput();

  const queueFiles = (files) => {
    const queue = getPeerAttachments(peerId);
    for (const f of Array.from(files || [])) {
      if (queue.length >= 6) { showNotice("单条最多 6 个附件", true); break; }
      const isImg = (f.type || "").startsWith("image/") && f.type !== "image/svg+xml";
      const item = {
        localId: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        file: f, status: "uploading", progress: 0, attachment: null, error: "",
        previewUrl: isImg ? URL.createObjectURL(f) : "",
      };
      queue.push(item);
      notify();
      api.uploadAttachment(f, (pct) => {
        item.progress = pct;
        const stEl = document.querySelector(`[data-chip-id="${item.localId}"] .cs-att-st`);
        if (stEl) stEl.textContent = `${pct}%`;
      })
        .then((att) => { item.status = "ready"; item.progress = 100; item.attachment = att; notify(); })
        .catch((err) => { item.status = "error"; item.error = err.message; showNotice(err.message, true); notify(); });
    }
  };

  stageEl.querySelector("#csCancelReply")?.addEventListener("click", () => { state.replyingTo = null; notify(); });
  stageEl.querySelectorAll("[data-rm-att]").forEach((btn) => {
    btn.onclick = () => {
      const queue = getPeerAttachments(peerId);
      const idx = queue.findIndex((x) => x.localId === btn.dataset.rmAtt);
      if (idx >= 0) {
        const [rm] = queue.splice(idx, 1);
        if (rm.previewUrl) { try { URL.revokeObjectURL(rm.previewUrl); } catch {} }
        notify();
      }
    };
  });

  const imgInput = stageEl.querySelector("#csImgInput");
  const fileInput = stageEl.querySelector("#csFileInput");
  stageEl.querySelector("#csPickImg")?.addEventListener("click", () => { imgInput.value = ""; imgInput.click(); });
  stageEl.querySelector("#csPickFile")?.addEventListener("click", () => { fileInput.value = ""; fileInput.click(); });
  imgInput?.addEventListener("change", (e) => queueFiles(e.target.files));
  fileInput?.addEventListener("change", (e) => queueFiles(e.target.files));
  stageEl.querySelector("#csMobPlus")?.addEventListener("click", (e) => {
    openPopover(e.currentTarget, [
      { icon: "image", label: "相册图片 / 视频", onClick: () => { const el = document.getElementById("csImgInput"); if (el) { el.value = ""; el.click(); } } },
      { icon: "paperclip", label: "发送本地文件", onClick: () => { const el = document.getElementById("csFileInput"); if (el) { el.value = ""; el.click(); } } },
    ]);
  });

  const doSend = async () => {
    if (!inp || state.sendingPeers[peerId]) return;
    const queue = getPeerAttachments(peerId);
    if (queue.some((x) => x.status === "uploading")) { showNotice("请等待附件上传完成", true); return; }
    if (queue.some((x) => x.status === "error")) { showNotice("存在上传失败的附件，请先移除后再发送", true); return; }
    const text = (inp.value || "").trim();
    const readyIds = queue.filter((x) => x.status === "ready" && x.attachment).map((x) => x.attachment.id);
    if (!text && !readyIds.length) return;

    state.sendingPeers[peerId] = true;
    const sentDraft = inp.value;
    const submittedReplyId = state.replyingTo?.id || "";
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = "发送中…"; }
    try {
      const payload = { to_account_id: peerId, body: text, via: "human", approved_by_human: true };
      if (readyIds.length) payload.attachment_ids = readyIds;
      if (submittedReplyId) payload.reply_to_id = submittedReplyId;
      await api.sendMessage(payload);
      if (state.chatDrafts[peerId] === sentDraft) state.chatDrafts[peerId] = "";
      if (submittedReplyId && state.replyingTo?.id === submittedReplyId) state.replyingTo = null;
      if (readyIds.length) removeSubmittedPeerAttachments(peerId, readyIds);
      if (state.pendingPeerCard?.account_id === peerId) state.pendingPeerCard = null;
      await actions.refreshMessages();
    } catch (err) {
      showNotice(err.message, true);
    } finally {
      state.sendingPeers[peerId] = false;
      const curBtn = document.getElementById("csSendBtn");
      if (curBtn) { curBtn.disabled = false; curBtn.textContent = "发送"; }
    }
  };

  sendBtn?.addEventListener("click", doSend);
  if (inp) {
    inp.oninput = () => {
      state.chatDrafts[peerId] = inp.value;
      autoResizeMobInput();
    };
    inp.onkeydown = (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        doSend();
      }
    };
    inp.addEventListener("paste", (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const files = [];
      for (const it of items) {
        if (it.kind === "file") {
          const f = it.getAsFile();
          if (f) files.push(f.name ? f : new File([f], `screenshot_${Date.now()}.png`, { type: f.type || "image/png" }));
        }
      }
      if (files.length) { e.preventDefault(); queueFiles(files); }
    });
  }
  let dragCounter = 0;
  stageEl.ondragenter = (e) => { if (Array.from(e.dataTransfer?.types || []).includes("Files")) { dragCounter++; stageEl.classList.add("drag-over"); } };
  stageEl.ondragover = (e) => { if (Array.from(e.dataTransfer?.types || []).includes("Files")) e.preventDefault(); };
  stageEl.ondragleave = () => { dragCounter = Math.max(0, dragCounter - 1); if (dragCounter === 0) stageEl.classList.remove("drag-over"); };
  stageEl.ondrop = (e) => {
    dragCounter = 0;
    stageEl.classList.remove("drag-over");
    if (e.dataTransfer?.files?.length && !vac && !isSysReadOnly) { e.preventDefault(); queueFiles(e.dataTransfer.files); }
  };

  if (detailEl) {
    if (!isMobile() && state.rightPanelOpen) {
      detailEl.classList.remove("hidden");
      renderDesktopDetailPanel(detailEl, peer, msgs, actions);
    } else {
      detailEl.classList.add("hidden");
    }
  }
}

function renderDesktopDetailPanel(el, peer, msgs, actions) {
  const isInspecting = Boolean(state.inspectCitizenId);
  const isFriend = !isInspecting && (peer.relation === "friend" || peer.relation === "both");
  const allCits = [...(state.citizensData.personal_citizens || []), ...(state.citizensData.team_citizens || [])];
  const managedCit = !isInspecting ? allCits.find((c) => c.citizen_id === peer.account_id && c.can_manage) : null;
  const allMedia = msgs.flatMap((m) => m.attachments || []);
  const media = allMedia.slice(-6).reverse();

  el.innerHTML = `
    <div class="cs-detail-hd">
      <span class="cs-detail-hd-title">聊天详情</span>
      <button type="button" class="cs-btn-icon active" id="csDetailCloseBtn" aria-label="收起聊天详情" title="收起聊天详情">${icon("panel-right", 17)}</button>
    </div>
    <div class="cs-detail-body">
    <div class="cs-detail-id" id="csDetailOpenProf" role="button" tabindex="0">
      ${avatarHtml({ name: peer.name, kind: peer.kind, ownerType: peer.owner_type, size: 58 })}
      <div style="font-size:15px;font-weight:600;display:flex;align-items:center;gap:5px;">
        ${esc(peer.name)} ${identityBadgeHtml(peer.kind, peer.owner_type)}
      </div>
      ${peer.yu_number ? `<div class="mono" style="font-size:12px;color:var(--cs-text-3);">#${esc(peer.yu_number)}</div>` : ""}
      <div style="font-size:12px;color:var(--cs-text-2);">${peer.kind === "system" ? "系统通知频道" : peer.kind === "agent" ? esc(peer.owner_type === "team" ? `归属：${peer.owner_name || "组织"}` : `归属：${peer.owner_name || "个人"}`) : "联系人"}</div>
    </div>
    ${!isInspecting ? `
    <div>
      <div class="cs-detail-row" style="cursor:pointer;" id="csDetPinRow">
        <span>置顶聊天</span>
        <button type="button" role="switch" aria-checked="${peer.pinned ? "true" : "false"}" aria-label="置顶聊天" class="cs-switch ${peer.pinned ? "on" : ""}" id="csDetPin"></button>
      </div>
      <div class="cs-detail-row" style="cursor:pointer;" id="csDetMuteRow">
        <span>消息免打扰</span>
        <button type="button" role="switch" aria-checked="${peer.muted ? "true" : "false"}" aria-label="消息免打扰" class="cs-switch ${peer.muted ? "on" : ""}" id="csDetMute"></button>
      </div>
      ${isFriend ? `
      <div class="cs-detail-row" style="flex-direction:column;align-items:stretch;gap:6px;">
        <span style="font-size:12px;color:var(--cs-text-2);">AI 协作设置</span>
        <select class="cs-select" id="csDetPolicy" style="height:32px;padding:0 8px;font-size:12.5px;">
          <option value="strategy_a" ${peer.ai_policy === "strategy_a" ? "selected" : ""}>允许 AI 自动协助</option>
          <option value="manual" ${peer.ai_policy === "manual" ? "selected" : ""}>仅手动回复</option>
          <option value="readonly_sandbox" ${peer.ai_policy === "readonly_sandbox" ? "selected" : ""}>AI 仅阅读</option>
        </select>
      </div>` : ""}
    </div>` : `<div style="font-size:12px;color:var(--cs-text-3);text-align:center;">正在查看 AI 消息（仅阅读）</div>`}
    ${managedCit ? `<button type="button" class="cs-btn cs-btn-ai" id="csDetInspect">${icon("eye", 15)} 查看它的全部消息（仅阅读）</button>` : ""}
    ${peer.kind === "agent" && peer.yu_number ? `<button type="button" class="cs-btn" id="csDetShareAi">${icon("qr-code", 15)} 分享名片 / 邀请话术</button>` : ""}
    <div>
      <div style="font-size:12px;font-weight:500;color:var(--cs-text-2);margin-bottom:8px;">共享文件与图片 (${allMedia.length})</div>
      ${!media.length ? `<div style="font-size:12px;color:var(--cs-text-3);">暂无共享图片或文件</div>` : `
        <div class="cs-detail-media-grid">
          ${media.map((a) => {
            const rawUrl = String(a.url || `api/messages/attachments/${a.id}`);
            const url = esc(/^(https?:|\/|api\/)/i.test(rawUrl) ? rawUrl : `api/messages/attachments/${a.id}`);
            const dl = `${url}${url.includes("?") ? "&" : "?"}download=1`;
            return a.kind === "image"
              ? `<div class="cs-detail-media-tile" data-det-lb="${url}" data-det-dl="${dl}" data-det-name="${esc(a.filename)}"><img src="${url}" alt="${esc(a.filename)}" /></div>`
              : `<a class="cs-detail-media-tile" href="${dl}" download="${esc(a.filename)}" target="_blank" rel="noopener" title="${esc(a.filename)}">${icon("file", 18)}<span style="margin-top:3px;">${esc(extBadge(a.filename, a.kind))}</span></a>`;
          }).join("")}
        </div>
      `}
    </div>
    </div>
  `;

  el.querySelector("#csDetailCloseBtn")?.addEventListener("click", () => setPref("rightPanelOpen", "cs_right_open", false));
  el.querySelector("#csDetailOpenProf").onclick = () => {
    if (peer.account_id !== "tashan-support") actions.openProfile(peer.account_id);
  };
  el.querySelector("#csDetPinRow")?.addEventListener("click", () => actions.togglePin(peer.account_id, !peer.pinned));
  el.querySelector("#csDetMuteRow")?.addEventListener("click", () => actions.toggleMute(peer.account_id, !peer.muted));
  el.querySelector("#csDetPolicy")?.addEventListener("change", (e) => actions.setFriendPolicy(peer.account_id, e.target.value));
  el.querySelector("#csDetInspect")?.addEventListener("click", () => actions.inspectCitizen(peer.account_id));
  el.querySelector("#csDetShareAi")?.addEventListener("click", () => openAiCardModal(managedCit || peer));
  el.querySelectorAll("[data-det-lb]").forEach((t) => {
    t.onclick = () => openLightbox(t.dataset.detLb, t.dataset.detDl, t.dataset.detName);
  });
}

function renderMobileChatDetail(stageEl, peer, actions) {
  const isInspecting = Boolean(state.inspectCitizenId);
  const msgs = getThreadMessages(peer.account_id);
  const mediaCount = msgs.reduce((s, m) => s + (m.attachments?.length || 0), 0);
  const isFriend = !isInspecting && (peer.relation === "friend" || peer.relation === "both");
  const allCits = [...(state.citizensData.personal_citizens || []), ...(state.citizensData.team_citizens || [])];
  const managedCit = !isInspecting ? allCits.find((c) => c.citizen_id === peer.account_id && c.can_manage) : null;

  stageEl.innerHTML = `
    <div class="cs-m-nav">
      <button type="button" class="cs-btn-icon" id="mDetBack" aria-label="返回">${icon("chevron-left", 20)}</button>
      <strong style="font-size:15px;">聊天详情</strong>
      <span style="width:34px;"></span>
    </div>
    <div class="cs-m-page">
      <div class="cs-m-group rounded" style="padding:16px;display:flex;gap:18px;align-items:flex-start;">
        <button type="button" style="border:none;background:none;padding:0;display:flex;flex-direction:column;align-items:center;gap:6px;cursor:pointer;" id="mDetMember">
          ${avatarHtml({ name: peer.name, kind: peer.kind, ownerType: peer.owner_type, size: 48 })}
          <span style="font-size:12px;color:var(--cs-text-1);">${esc(peer.name)}</span>
          ${identityBadgeHtml(peer.kind, peer.owner_type)}
        </button>
      </div>

      <div class="cs-m-group rounded">
        <div class="cs-m-item" role="button" tabindex="0" id="mDetSearch"><span class="cs-m-item-l">${icon("search", 17)} 查找聊天记录</span><span class="cs-m-item-r">${icon("chevron-right", 16)}</span></div>
        <div class="cs-m-item" role="button" tabindex="0" id="mDetFiles"><span class="cs-m-item-l">${icon("folder", 17)} 共享文件与图片</span><span class="cs-m-item-r">${mediaCount} ${icon("chevron-right", 16)}</span></div>
      </div>

      ${!isInspecting ? `
      <div class="cs-m-group rounded">
        <div class="cs-m-item" id="mDetPinRow"><span class="cs-m-item-l">置顶聊天</span><button type="button" role="switch" aria-checked="${peer.pinned ? "true" : "false"}" aria-label="置顶聊天" class="cs-switch ${peer.pinned ? "on" : ""}" id="mDetPin"></button></div>
        <div class="cs-m-item" id="mDetMuteRow"><span class="cs-m-item-l">消息免打扰</span><button type="button" role="switch" aria-checked="${peer.muted ? "true" : "false"}" aria-label="消息免打扰" class="cs-switch ${peer.muted ? "on" : ""}" id="mDetMute"></button></div>
      </div>` : ""}

      ${(isFriend || managedCit) ? `
      <div class="cs-m-group rounded">
        ${isFriend ? `
        <div class="cs-m-item">
          <span class="cs-m-item-l">AI 协作设置</span>
          <select class="cs-select" id="mDetPolicy" style="width:auto;height:30px;padding:0 8px;font-size:12.5px;">
            <option value="strategy_a" ${peer.ai_policy === "strategy_a" ? "selected" : ""}>允许 AI 自动协助</option>
            <option value="manual" ${peer.ai_policy === "manual" ? "selected" : ""}>仅手动回复</option>
            <option value="readonly_sandbox" ${peer.ai_policy === "readonly_sandbox" ? "selected" : ""}>AI 仅阅读</option>
          </select>
        </div>` : ""}
        ${managedCit ? `<div class="cs-m-item" role="button" tabindex="0" id="mDetInspect"><span class="cs-m-item-l" style="color:var(--cs-ai-fg);">${icon("eye", 17)} 查看它的全部消息（仅阅读）</span><span class="cs-m-item-r">${icon("chevron-right", 16)}</span></div>` : ""}
        ${peer.kind === "agent" && peer.yu_number ? `<div class="cs-m-item" role="button" tabindex="0" id="mDetShareAi"><span class="cs-m-item-l">${icon("qr-code", 17)} 分享 AI 名片与邀请话术</span><span class="cs-m-item-r">${icon("chevron-right", 16)}</span></div>` : ""}
      </div>` : ""}

      ${isFriend ? `
      <div class="cs-m-group rounded">
        <div class="cs-m-item" role="button" tabindex="0" id="mDetBlock" style="justify-content:center;color:var(--cs-danger);font-weight:500;">暂停往来 / 移除好友</div>
      </div>` : ""}
    </div>
  `;

  stageEl.querySelector("#mDetBack").onclick = () => actions.goBack();
  stageEl.querySelector("#mDetMember").onclick = () => {
    if (peer.account_id !== "tashan-support") actions.openProfile(peer.account_id);
  };
  stageEl.querySelector("#mDetSearch").onclick = () => openSearchHistoryModal(peer.name, msgs, (mid) => actions.jumpToMessage(peer.account_id, mid));
  stageEl.querySelector("#mDetFiles").onclick = () => openSearchHistoryModal(peer.name, msgs.filter((m) => m.attachments?.length), (mid) => actions.jumpToMessage(peer.account_id, mid));
  stageEl.querySelector("#mDetPinRow")?.addEventListener("click", () => actions.togglePin(peer.account_id, !peer.pinned));
  stageEl.querySelector("#mDetMuteRow")?.addEventListener("click", () => actions.toggleMute(peer.account_id, !peer.muted));
  stageEl.querySelector("#mDetPolicy")?.addEventListener("change", (e) => actions.setFriendPolicy(peer.account_id, e.target.value));
  stageEl.querySelector("#mDetInspect")?.addEventListener("click", () => actions.inspectCitizen(peer.account_id));
  stageEl.querySelector("#mDetShareAi")?.addEventListener("click", () => openAiCardModal(managedCit || peer));
  stageEl.querySelector("#mDetBlock")?.addEventListener("click", () => {
    openConfirmModal("确认暂停往来？", `确定要与「${peer.name}」暂停往来吗？之后可再次通过玉号添加好友。`, "确认暂停", () => actions.setFriendPolicy(peer.account_id, "block"));
  });
}
