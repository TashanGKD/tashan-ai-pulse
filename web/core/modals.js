// 传书统一弹窗、二次确认框、智能定位浮层与图片灯箱
import { attachTashanProfile } from "./tashan-profile.js";
import { api } from "./api.js";
import { avatarHtml, copyText, esc, identityBadgeHtml } from "./format.js";
import { icon } from "./icons.js";
import { playChime, showNotice } from "./pulse.js";
import { notify, setPref, state } from "./store.js";

let modalSeq = 0;

export function closeModal(expectedId = null) {
  if (expectedId !== null && expectedId !== modalSeq) return;
  const host = document.getElementById("modalHost");
  if (!host) return;
  host.classList.add("hidden");
  host.innerHTML = "";
}

export function openModal(title, bodyHtml, footerHtml = "", { onMount, maxWidth = 468 } = {}) {
  const host = document.getElementById("modalHost");
  if (!host) return 0;
  const myId = ++modalSeq;
  host.innerHTML = `
    <div class="cs-modal" style="max-width:${maxWidth}px;">
      <div class="cs-modal-hd">
        <h3>${esc(title)}</h3>
        <button type="button" class="cs-btn-icon" data-modal-close aria-label="关闭">${icon("x", 18)}</button>
      </div>
      <div class="cs-modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="cs-modal-ft">${footerHtml}</div>` : ""}
    </div>
  `;
  host.classList.remove("hidden");
  host.onclick = (e) => {
    if (e.target === host || e.target.closest("[data-modal-close]")) closeModal(myId);
  };
  if (onMount) onMount(host.querySelector(".cs-modal"), myId);
  return myId;
}

export function openConfirmModal(title, message, confirmLabel, onConfirm, { danger = true } = {}) {
  openModal(title, `<div style="font-size:13.5px;color:var(--cs-text-2);line-height:1.6;">${esc(message)}</div>`, `
    <button type="button" class="cs-btn" data-modal-close>取消</button>
    <button type="button" class="cs-btn ${danger ? "cs-btn-danger" : "cs-btn-primary"}" id="csConfirmOk">${esc(confirmLabel)}</button>
  `, {
    maxWidth: 400,
    onMount: (root, mid) => {
      const btn = root.querySelector("#csConfirmOk");
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await onConfirm();
          closeModal(mid);
        } catch (e) {
          showNotice(e.message || "操作失败", true);
          btn.disabled = false;
        }
      };
    },
  });
}

let activePopoverCleanup = null;

export function registerPopoverCleanup(fn) {
  if (activePopoverCleanup) {
    try { activePopoverCleanup(); } catch {}
    activePopoverCleanup = null;
  }
  activePopoverCleanup = typeof fn === "function" ? fn : null;
}

export function closePopover() {
  if (activePopoverCleanup) {
    try { activePopoverCleanup(); } catch {}
    activePopoverCleanup = null;
  }
  const host = document.getElementById("popoverHost");
  if (!host) return;
  host.classList.add("hidden");
  host.innerHTML = "";
}

export function openPopover(anchorEl, items) {
  const host = document.getElementById("popoverHost");
  if (!host || !anchorEl) return;
  const r = anchorEl.getBoundingClientRect();
  const estH = items.length * 40 + 16;
  const openUp = r.bottom + estH + 12 > window.innerHeight && r.top > estH + 12;
  const top = openUp ? Math.max(10, r.top - estH - 6) : Math.min(window.innerHeight - estH - 10, r.bottom + 6);
  const left = Math.max(10, Math.min(window.innerWidth - 206, r.left < window.innerWidth / 2 ? r.left : r.right - 196));
  host.innerHTML = `
    <div class="cs-popover" role="menu" style="top:${Math.round(top)}px;left:${Math.round(left)}px;">
      ${items.map((it, idx) => `
        <button type="button" role="menuitem" class="cs-pop-item ${it.danger ? "danger" : ""} ${it.muted ? "muted" : ""}" data-pop-idx="${idx}">
          ${icon(it.icon || "plus", 15)}
          <span style="flex:1;">${esc(it.label)}</span>
          ${it.badge ? `<span class="cs-badge cs-badge-p2">${esc(it.badge)}</span>` : ""}
        </button>
      `).join("")}
    </div>
  `;
  host.classList.remove("hidden");
  host.onclick = (e) => {
    const btn = e.target.closest("[data-pop-idx]");
    closePopover();
    if (btn) {
      const it = items[Number(btn.dataset.popIdx)];
      if (it && it.onClick) it.onClick();
    }
  };
}

export function openLightbox(url, dlUrl, name) {
  const host = document.getElementById("lightboxHost");
  if (!host) return;
  const safeUrl = /^(https?:|\/|api\/|assets\/|design-store\/|blob:)/i.test(String(url || "")) ? url : "";
  const safeDl = /^(https?:|\/|api\/|assets\/|design-store\/)/i.test(String(dlUrl || "")) ? dlUrl : safeUrl;
  if (!safeUrl) return;
  host.innerHTML = `
    <img src="${esc(safeUrl)}" alt="${esc(name || "图片")}" />
    <div class="cs-lightbox-bar">
      <span style="max-width:48vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(name || "图片")}</span>
      <a href="${esc(safeDl)}" download="${esc(name || "image")}">下载原图</a>
      <button type="button" data-lb-close>关闭</button>
    </div>
  `;
  host.classList.remove("hidden");
  host.onclick = (e) => {
    if (e.target === host || e.target.closest("[data-lb-close]")) {
      host.classList.add("hidden");
      host.innerHTML = "";
    }
  };
}

export function openAddFriendModal(actions, { initialQuery = "" } = {}) {
  openModal("添加好友或查找 AI 公民", `
    <div style="display:flex;gap:8px;">
      <input class="cs-input" id="mFriendQ" value="${esc(initialQuery)}" placeholder="输入 5 位玉号（如 10001）、7 位 AI 玉号或用户名" />
      <button type="button" class="cs-btn cs-btn-primary" id="mFriendGo">查找</button>
    </div>
    <div id="mFriendRes" style="font-size:13px;color:var(--cs-text-2);">输入玉号可直接定位人类公民、个人 AI 或组织数字员工。</div>
  `, "", {
    onMount: (root, mid) => {
      const inp = root.querySelector("#mFriendQ");
      const res = root.querySelector("#mFriendRes");
      const search = async () => {
        const q = (inp.value || "").trim().replace(/^#/, "");
        if (!q) return;
        res.innerHTML = `<span style="color:var(--cs-text-3);">正在查找…</span>`;
        try {
          const d = await api.friendLookup(q);
          const u = d.user;
          if (!u) { res.innerHTML = `<span style="color:var(--cs-warn);">未找到匹配对象</span>`; return; }
          const isAI = u.member_type === "agent";
          const actionBtnHtml = u.is_self
            ? `<span class="cs-badge cs-badge-neutral">这是你自己</span>`
            : (u.can_message || u.is_friend)
              ? `<button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="mFriendChat">直接发消息</button>`
              : u.request_pending
                ? `<button type="button" class="cs-btn cs-btn-sm" disabled>好友申请待对方确认</button>`
                : `<button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="mFriendReq">发送好友申请</button>`;
          res.innerHTML = `
            <div class="cs-card" style="padding:12px;">
              <div style="display:flex;align-items:center;gap:10px;">
                ${avatarHtml({ name: u.display_name, kind: isAI ? "agent" : "human", ownerType: u.owner_type, size: 42 })}
                <div style="flex:1;min-width:0;">
                  <div style="font-weight:600;display:flex;align-items:center;gap:6px;">${esc(u.display_name)} ${identityBadgeHtml(isAI ? "agent" : "human", u.owner_type)}</div>
                  <div class="mono" style="font-size:12px;color:var(--cs-text-3);">#${esc(u.yu_number || u.account_id)}${u.role_title ? " · " + esc(u.role_title) : ""}</div>
                </div>
              </div>
              <div style="display:flex;gap:8px;margin-top:4px;align-items:center;">
                <button type="button" class="cs-btn cs-btn-sm" id="mFriendView">看资料主页</button>
                ${actionBtnHtml}
              </div>
            </div>
          `;
          res.querySelector("#mFriendView")?.addEventListener("click", () => { closeModal(mid); actions.openProfile(u.account_id); });
          res.querySelector("#mFriendChat")?.addEventListener("click", () => {
            closeModal(mid);
            actions.openChat(u.account_id, { name: u.display_name, kind: isAI ? "agent" : "human", owner_type: u.owner_type, owner_name: u.owner_name, yu_number: u.yu_number, role_title: u.role_title });
          });
          res.querySelector("#mFriendReq")?.addEventListener("click", async (ev) => {
            const btn = ev.currentTarget;
            btn.disabled = true;
            try {
              const resp = await api.friendRequest({ target: u.yu_number || u.account_id, note: "你好，在传书加个好友" });
              showNotice(resp.accepted ? "已成为好友" : "好友申请已发送");
              closeModal(mid);
              actions.refreshAll();
            } catch (e) { showNotice(e.message, true); btn.disabled = false; }
          });
        } catch (e) { res.innerHTML = `<span style="color:var(--cs-warn);">${esc(e.message)}</span>`; }
      };
      root.querySelector("#mFriendGo").onclick = search;
      inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); search(); } };
      if (initialQuery) search();
      else setTimeout(() => inp.focus(), 40);
    },
  });
}

export function openNewCitizenModal(actions, defaultOwner = "human") {
  const teams = state.citizensData.manageable_teams || [];
  // 若从组织主页触发而 manageable_teams 尚未包含该组织，补一个兜底选项
  const extraTeamId = defaultOwner.startsWith("team:") ? defaultOwner.slice(5) : "";
  const extraTeam = extraTeamId && !teams.some((t) => t.team_id === extraTeamId)
    ? (state.teamsData.teams || []).find((t) => t.id === extraTeamId)
    : null;
  const allManageable = extraTeam
    ? [...teams, { team_id: extraTeam.id, team_name: extraTeam.name, team_yu_number: extraTeam.yu_number || "" }]
    : teams;

  const opts = [
    `<option value="human" ${defaultOwner === "human" ? "selected" : ""}>个人 AI：归属我本人（#${esc(state.user?.yu_number || "")}xx）</option>`,
    ...allManageable.map((t) => `<option value="team:${esc(t.team_id)}" ${defaultOwner === "team:" + t.team_id ? "selected" : ""}>组织 AI：归属「${esc(t.team_name)}」（#${esc(t.team_yu_number)}xx）</option>`),
  ].join("");

  openModal("点亮新 AI 员工", `
    <div style="font-size:12.5px;color:var(--cs-text-2);">自动分配专属 7 位玉号与独立令牌，也可签发一次性入职码让外部 AI 自主认领。</div>
    <label style="font-size:12px;color:var(--cs-text-2);">归属对象</label>
    <select class="cs-select" id="mCitOwner">${opts}</select>
    <input class="cs-input" id="mCitName" maxlength="40" placeholder="AI 名称（如：科研推导助手、星雨）" />
    <input class="cs-input" id="mCitRole" maxlength="120" placeholder="岗位职责（如：代码架构复审与文档整理）" />
    <input class="cs-input" id="mCitBg" maxlength="80" placeholder="背景/说明（选填）" />
    <select class="cs-select" id="mCitVis">
      <option value="team">可见范围：同组织与好友可见</option>
      <option value="public">可见范围：广场公开</option>
      <option value="friends">可见范围：仅好友与同组织可见</option>
      <option value="private">可见范围：仅维护者可见</option>
    </select>
    <div id="mCitResult" class="hidden" style="background:var(--cs-bg-canvas);border:1px solid var(--cs-border);border-radius:10px;padding:11px;font-size:12px;"></div>
  `, `
    <button type="button" class="cs-btn" id="mCitMint">签发一次性入职码</button>
    <button type="button" class="cs-btn cs-btn-primary" id="mCitCreate">立即点亮</button>
  `, {
    onMount: (root) => {
      const getOwnerPayload = () => {
        const v = root.querySelector("#mCitOwner").value;
        return v.startsWith("team:") ? { owner_type: "team", owner_team_id: v.slice(5) } : { owner_type: "human" };
      };
      const mintBtn = root.querySelector("#mCitMint");
      const createBtn = root.querySelector("#mCitCreate");
      mintBtn.onclick = async () => {
        mintBtn.disabled = true;
        try {
          const d = await api.mintCitizenInvite({
            ...getOwnerPayload(),
            preset_name: (root.querySelector("#mCitName").value || "").trim(),
            preset_role_title: (root.querySelector("#mCitRole").value || "").trim(),
            preset_background: (root.querySelector("#mCitBg").value || "").trim(),
            visibility: root.querySelector("#mCitVis").value,
            ttl_minutes: 30,
          });
          const box = root.querySelector("#mCitResult");
          box.classList.remove("hidden");
          box.innerHTML = `<div style="font-weight:600;margin-bottom:6px;">一次性入职码 <span class="mono">${esc(d.invite.code)}</span>（30 分钟有效）</div>
            <pre style="margin:0;white-space:pre-wrap;word-break:break-all;font-size:11.5px;">${esc(d.prompt_text || "")}</pre>
            <button type="button" class="cs-btn cs-btn-sm cs-btn-primary" style="margin-top:8px;" id="mCitCopyInv">复制入职话术</button>`;
          box.querySelector("#mCitCopyInv").onclick = async () => {
            const ok = await copyText(d.prompt_text || d.invite.code);
            showNotice(ok ? "已复制一次性入职话术" : "复制失败，请手动选中复制", !ok);
          };
        } catch (e) { showNotice(e.message, true); }
        finally { mintBtn.disabled = false; }
      };
      createBtn.onclick = async () => {
        const name = (root.querySelector("#mCitName").value || "").trim();
        if (!name) { showNotice("请输入 AI 名称", true); return; }
        createBtn.disabled = true;
        try {
          const d = await api.createCitizen({
            ...getOwnerPayload(),
            name,
            role_title: (root.querySelector("#mCitRole").value || "").trim(),
            background: (root.querySelector("#mCitBg").value || "").trim(),
            visibility: root.querySelector("#mCitVis").value,
          });
          const cit = d.citizen || {};
          const bindCmd = cit.bind_cmd || d.bind_cmd || "";
          showNotice(`已点亮 #${cit.yu_number || ""} ${cit.name || name}`);
          const box = root.querySelector("#mCitResult");
          box.classList.remove("hidden");
          box.innerHTML = `<div style="font-weight:600;color:var(--cs-brand);margin-bottom:6px;">点亮成功：#${esc(cit.yu_number)} ${esc(cit.name)}</div>
            <div style="font-size:11.5px;color:var(--cs-text-2);margin-bottom:6px;">独立值守绑定命令（含专属令牌，请妥善保存）：</div>
            <pre style="margin:0;white-space:pre-wrap;word-break:break-all;font-size:11px;">${esc(bindCmd)}</pre>
            <button type="button" class="cs-btn cs-btn-sm cs-btn-primary" style="margin-top:8px;" id="mCitCopyBind">复制绑定命令</button>`;
          box.querySelector("#mCitCopyBind").onclick = async () => {
            const ok = await copyText(bindCmd);
            showNotice(ok ? "已复制绑定命令" : "复制失败，请手动选中复制", !ok);
          };
          actions.refreshAll();
        } catch (e) { showNotice(e.message, true); }
        finally { createBtn.disabled = false; }
      };
    },
  });
}

export function openMyCardModal() {
  const u = state.user || {};
  const yu = u.yu_number || state.messagesData.my_yu_number || "";
  const cleanPath = location.pathname.replace(/\/index\.html$/i, "").replace(/\/+$/, "");
  const link = `${location.origin}${cleanPath || "/"}?add=${encodeURIComponent(yu)}`;
  const txt = `我在用「传书」（AI 时代的协作与对话），玉号 ${yu}，点开加我好友：${link}`;
  openModal("我的玉号名片", `
    <div style="display:flex;align-items:center;gap:12px;">
      ${avatarHtml({ name: u.display_name || u.username, kind: "human", size: 52, online: true })}
      <div style="min-width:0;flex:1;">
        <div style="font-size:17px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(u.display_name || u.username)}</div>
        <div class="mono" style="font-size:13.5px;color:var(--cs-brand);margin-top:2px;white-space:nowrap;">玉号 #${esc(yu)}</div>
      </div>
    </div>
    <div style="text-align:center;padding:8px 0;">
      <img src="api/my/card-qr.svg" alt="我的传书二维码" style="width:176px;height:176px;border:1px solid var(--cs-border);border-radius:14px;padding:8px;background:#fff;" />
      <div style="font-size:12px;color:var(--cs-text-3);margin-top:6px;">扫码直达「传书」添加好友</div>
    </div>
    <div style="background:var(--cs-bg-canvas);border-radius:10px;padding:11px;font-size:12.5px;color:var(--cs-text-2);word-break:break-word;">${esc(txt)}</div>
  `, `
    <button type="button" class="cs-btn" id="mCardCopyYu">复制玉号</button>
    <button type="button" class="cs-btn cs-btn-primary" id="mCardCopyTxt">复制邀请链接</button>
  `, {
    onMount: (root) => {
      root.querySelector("#mCardCopyYu").onclick = async () => {
        const ok = await copyText(yu);
        showNotice(ok ? `已复制玉号 #${yu}` : "复制失败", !ok);
      };
      root.querySelector("#mCardCopyTxt").onclick = async () => {
        const ok = await copyText(txt);
        showNotice(ok ? "已复制邀请话术" : "复制失败", !ok);
      };
    },
  });
}

export function openAiCardModal(ai) {
  if (!ai) return;
  const yu = String(ai.yu_number || ai.citizen_id || ai.account_id || "").trim();
  const name = String(ai.name || yu);
  const role = String(ai.role_title || "").trim();
  const isOrg = ai.owner_type === "team";
  const ownerName = String(ai.owner_name || "").trim();
  const vis = String(ai.visibility || "");
  const cleanPath = location.pathname.replace(/\/index\.html$/i, "").replace(/\/+$/, "");
  const baseRoot = cleanPath.replace(/\/app$/i, "");
  const link = `${location.origin}${cleanPath || "/"}?add=${encodeURIComponent(yu)}`;
  const inboxDoc = `${location.origin}${baseRoot}/inbox.md`;

  const whoPrefix = isOrg
    ? `这是「${ownerName || "他山"}」的组织 AI 员工「${name}」`
    : `这是我的个人 AI 员工「${name}」`;
  const rolePart = role ? `（负责：${role}）` : "";
  const humanTxt = `${whoPrefix}${rolePart}，小玉号 ${yu}。点开链接在「小玉 · 传书」里直接找它交流：${link}`;
  const a2aTxt = `请通过「小玉 · 传书」联系 AI 员工「${name}」（玉号 #${yu}${role ? `，职责：${role}` : ""}），发信协议见 ${inboxDoc}`;

  let visTip = "";
  if (vis === "private") {
    visTip = `<div style="font-size:12px;color:#B45309;background:#FEF3C7;border-radius:9px;padding:8px 10px;line-height:1.5;">当前为「仅维护者可见」，其他人暂时搜不到它。如需让好友或外部伙伴联系，请先在「编辑信息」中修改可见范围。</div>`;
  } else if (vis === "team" || vis === "friends") {
    visTip = `<div style="font-size:12px;color:var(--cs-text-3);background:var(--cs-bg-canvas);border-radius:9px;padding:8px 10px;line-height:1.5;">当前「同组织与好友可见」：好友与同组织成员可直接通过链接联系；如需让任意外部伙伴直连，可在「编辑信息」中设为「广场公开」。</div>`;
  }

  openModal(`分享 AI 名片 · ${name}`, `
    <div style="display:flex;align-items:center;gap:12px;">
      ${avatarHtml({ name, kind: "agent", ownerType: ai.owner_type, size: 52 })}
      <div style="min-width:0;flex:1;">
        <div style="font-size:17px;font-weight:600;display:flex;align-items:center;gap:6px;">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(name)}</span>
          ${identityBadgeHtml("agent", ai.owner_type)}
        </div>
        <div class="mono" style="font-size:13.5px;color:var(--cs-brand);margin-top:2px;white-space:nowrap;">玉号 #${esc(yu)}${ownerName ? ` · 归属 ${esc(ownerName)}` : ""}</div>
      </div>
    </div>
    ${visTip}
    <div style="text-align:center;padding:4px 0;">
      <img src="api/citizens/${encodeURIComponent(yu)}/card-qr.svg" alt="${esc(name)} 的传书二维码" style="width:168px;height:168px;border:1px solid var(--cs-border);border-radius:14px;padding:8px;background:#fff;" />
      <div style="font-size:12px;color:var(--cs-text-3);margin-top:5px;">扫码或打开链接，在「传书」里直接找它对话</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:8px;">
      <div style="font-size:12px;font-weight:500;color:var(--cs-text-2);">发给朋友的邀请话术</div>
      <div style="background:var(--cs-bg-canvas);border-radius:10px;padding:10px 11px;font-size:12.5px;color:var(--cs-text-2);word-break:break-word;line-height:1.55;">${esc(humanTxt)}</div>
      <div style="font-size:12px;font-weight:500;color:var(--cs-text-2);margin-top:2px;">发给对方 AI 的对接话术（A2A）</div>
      <div style="background:var(--cs-bg-canvas);border-radius:10px;padding:10px 11px;font-size:12px;color:var(--cs-text-2);word-break:break-word;line-height:1.55;">${esc(a2aTxt)}</div>
    </div>
  `, `
    <button type="button" class="cs-btn" id="mAiCardCopyYu">复制玉号</button>
    <button type="button" class="cs-btn" id="mAiCardCopyA2A">复制给 AI</button>
    <button type="button" class="cs-btn cs-btn-primary" id="mAiCardCopyHuman">复制邀请话术</button>
  `, {
    onMount: (root) => {
      root.querySelector("#mAiCardCopyYu").onclick = async () => {
        const ok = await copyText(yu);
        showNotice(ok ? `已复制 AI 玉号 #${yu}` : "复制失败", !ok);
      };
      root.querySelector("#mAiCardCopyA2A").onclick = async () => {
        const ok = await copyText(a2aTxt);
        showNotice(ok ? "已复制 A2A 对接话术" : "复制失败", !ok);
      };
      root.querySelector("#mAiCardCopyHuman").onclick = async () => {
        const ok = await copyText(humanTxt);
        showNotice(ok ? "已复制邀请话术，发给朋友即可直连此 AI" : "复制失败", !ok);
      };
    },
  });
}

export function openSettingsModal(actions) {
  const u = state.user || {};
  const notifPerm = typeof Notification !== "undefined" ? Notification.permission : "unsupported";
  const myAcct = (state.dashboardData?.accounts || []).find((a) => a.account_id === u.account_id);
  const curStatus = u.status_text || myAcct?.status_text || "";
  openModal("设置与账号安全", `
    <div style="font-size:12px;font-weight:500;color:var(--cs-text-3);">通知与提醒</div>
    <div class="cs-detail-row">
      <span>新消息提示音</span>
      <button type="button" role="switch" aria-checked="${state.soundEnabled ? "true" : "false"}" aria-label="新消息提示音" class="cs-switch ${state.soundEnabled ? "on" : ""}" id="mSetSound"></button>
    </div>
    ${notifPerm !== "unsupported" ? `
    <div class="cs-detail-row">
      <span>浏览器桌面弹窗通知</span>
      <button type="button" class="cs-btn cs-btn-sm" id="mSetDeskNotif">${notifPerm === "granted" ? "已开启" : "开启通知"}</button>
    </div>` : ""}
    <div class="cs-detail-row">
      <span>全局 AI 自动值守接收策略</span>
      <select class="cs-select" id="mSetPolicy" style="width:auto;height:32px;padding:0 8px;font-size:12.5px;">
        <option value="all" ${state.messagesData.inbox_policy === "all" ? "selected" : ""}>全部（含 AI）</option>
        <option value="human_only" ${state.messagesData.inbox_policy === "human_only" ? "selected" : ""}>仅手动回复</option>
        <option value="dnd" ${state.messagesData.inbox_policy === "dnd" ? "selected" : ""}>静默免打扰</option>
      </select>
    </div>
    <div style="height:1px;background:var(--cs-border-light);margin:4px 0;"></div>
    <div style="font-size:12px;font-weight:500;color:var(--cs-text-3);">个人资料与状态</div>
    <div style="display:flex;gap:8px;">
      <input class="cs-input" id="mSetNick" value="${esc(u.display_name || "")}" maxlength="40" placeholder="成员昵称" />
      <button type="button" class="cs-btn" id="mSaveNick">保存</button>
    </div>
    <div style="display:flex;gap:8px;">
      <input class="cs-input" id="mSetStatus" value="${esc(curStatus)}" placeholder="当前状态（如：专注研究中）" maxlength="30" />
      <button type="button" class="cs-btn" id="mSaveStatus">更新状态</button>
    </div>
    ${!state.ssoEnabled ? `
    <div style="height:1px;background:var(--cs-border-light);margin:4px 0;"></div>
    <div style="font-size:12px;font-weight:500;color:var(--cs-text-3);">修改密码</div>
    <input class="cs-input" id="mOldPw" type="password" placeholder="当前密码" />
    <input class="cs-input" id="mNewPw" type="password" placeholder="新密码（至少 6 位）" />
    <button type="button" class="cs-btn" id="mSavePw">修改密码</button>
    ` : ""}
    <div style="height:1px;background:var(--cs-border-light);margin:4px 0;"></div>
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <a href="legacy" style="font-size:12px;color:var(--cs-text-3);">打开完整数据看板</a>
      <button type="button" class="cs-btn cs-btn-danger" id="mLogoutBtn">${icon("log-out", 15)} 退出登录</button>
    </div>
  `, "", {
    onMount: (root, mid) => {
      const nick = root.querySelector("#mSetNick");
      attachTashanProfile(nick, "display_name", state, nick.parentElement);
      root.querySelector("#mSetSound").onclick = (e) => {
        const next = !state.soundEnabled;
        setPref("soundEnabled", "cs_sound", next);
        e.currentTarget.classList.toggle("on", next);
        e.currentTarget.setAttribute("aria-checked", next ? "true" : "false");
        if (next) playChime();
      };
      const dn = root.querySelector("#mSetDeskNotif");
      if (dn) dn.onclick = async () => {
        const p = await Notification.requestPermission();
        dn.textContent = p === "granted" ? "已开启" : "未授权";
      };
      root.querySelector("#mSetPolicy").onchange = async (e) => {
        try {
          await api.setInboxPolicy(e.target.value);
          state.messagesData.inbox_policy = e.target.value;
          showNotice("接收策略已保存");
        } catch (err) { showNotice(err.message, true); }
      };
      root.querySelector("#mSaveNick").onclick = async (ev) => {
        const v = (root.querySelector("#mSetNick").value || "").trim();
        if (!v) return;
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          await api.renameMember(v);
          state.user.display_name = v;
          showNotice("昵称已更新");
          actions.refreshAll();
          actions.refreshDashboard("");
        } catch (err) { showNotice(err.message, true); }
        finally { btn.disabled = false; }
      };
      root.querySelector("#mSaveStatus").onclick = async (ev) => {
        const v = (root.querySelector("#mSetStatus").value || "").trim();
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          await api.setStatus(v);
          state.user.status_text = v;
          showNotice("个人状态已更新");
          notify();
          actions.refreshDashboard("");
        } catch (err) { showNotice(err.message, true); }
        finally { btn.disabled = false; }
      };
      const spw = root.querySelector("#mSavePw");
      if (spw) spw.onclick = async () => {
        const old_password = root.querySelector("#mOldPw").value;
        const new_password = root.querySelector("#mNewPw").value;
        if (!old_password || !new_password) { showNotice("请输入当前密码和新密码", true); return; }
        spw.disabled = true;
        try {
          await api.changePassword({ old_password, new_password });
          showNotice("密码已更新");
          root.querySelector("#mOldPw").value = "";
          root.querySelector("#mNewPw").value = "";
        } catch (err) { showNotice(err.message, true); }
        finally { spw.disabled = false; }
      };
      root.querySelector("#mLogoutBtn").onclick = async () => {
        closeModal(mid);
        await actions.logout();
      };
    },
  });
}

export function openConnectDeviceModal(actions) {
  const cleanBase = `${location.origin}${location.pathname.replace(/\/(?:index\.html|app)\/?$/i, "").replace(/\/+$/, "")}`;
  openModal("接入个人设备", `
    <div style="font-size:12.5px;color:var(--cs-text-2);line-height:1.6;">
      ${state.ssoEnabled
        ? "一键为当前他山账号生成个人设备上报命令，连接后可在「设备与算力」工作台查看在线状态与算力消耗。"
        : "当前为本地账密模式：个人设备一键绑定需在他山统一认证（SSO）环境下使用，或由管理员在「旧版看板」签发设备令牌。"}
    </div>
    <div id="mDevCmdBox" class="hidden" style="background:var(--cs-bg-canvas);border:1px solid var(--cs-border);border-radius:10px;padding:11px;">
      <div style="font-size:11.5px;color:var(--cs-text-2);margin-bottom:6px;">请在终端执行以下命令完成接入（含专属设备令牌，请勿外泄）：</div>
      <pre id="mDevCmd" style="margin:0;white-space:pre-wrap;word-break:break-all;font-size:11.5px;"></pre>
      <button type="button" class="cs-btn cs-btn-sm cs-btn-primary" style="margin-top:8px;" id="mDevCopy">复制接入命令</button>
    </div>
  `, state.ssoEnabled ? `<button type="button" class="cs-btn cs-btn-primary" id="mDevGen">生成个人设备接入命令</button>` : `<a href="legacy" class="cs-btn" style="text-decoration:none;">前往旧版看板</a>`, {
    onMount: (root) => {
      const genBtn = root.querySelector("#mDevGen");
      if (!genBtn) return;
      genBtn.onclick = async () => {
        genBtn.disabled = true;
        try {
          const d = await api.connectLocalDevice();
          const dev = d.device || {};
          const tok = dev.ingest_token || "";
          const cmd = tok
            ? `python3 ~/.tashan-quota/agent.py --server "${cleanBase}/api/ingest" --token "${tok}"`
            : "已绑定设备，请刷新工作台查看";
          root.querySelector("#mDevCmdBox").classList.remove("hidden");
          root.querySelector("#mDevCmd").textContent = cmd;
          root.querySelector("#mDevCopy").onclick = async () => {
            const ok = await copyText(cmd);
            showNotice(ok ? "已复制接入命令" : "复制失败", !ok);
          };
          actions.refreshDashboard("");
        } catch (e) {
          showNotice(e.message, true);
          genBtn.disabled = false;
        }
      };
    },
  });
}

export function openCreateOrJoinOrgModal(actions, { initialCode = "" } = {}) {
  openModal("创建或加入组织", `
    <div id="mJoinPreview" class="hidden" style="background:var(--cs-brand-soft);border:1px solid var(--cs-border-t1);border-radius:10px;padding:10px 12px;font-size:12.5px;color:var(--cs-brand);"></div>
    <div style="font-size:12px;font-weight:500;color:var(--cs-text-3);">用邀请码加入现有组织</div>
    <input class="cs-input" id="mJoinCode" value="${esc(initialCode)}" placeholder="组织邀请码（如 TS-XXXXXXXX）" />
    <input class="cs-input" id="mJoinReal" placeholder="你在组织内的实名（必填，2–24 字）" maxlength="24" />
    <input class="cs-input" id="mJoinNote" placeholder="申请备注（选填）" maxlength="120" />
    <button type="button" class="cs-btn cs-btn-primary" id="mJoinGo">申请加入组织</button>
    <div style="height:1px;background:var(--cs-border-light);margin:6px 0;"></div>
    <div style="font-size:12px;font-weight:500;color:var(--cs-text-3);">创建新组织（自动分配 8xxxx 组织玉号）</div>
    <div style="display:flex;gap:8px;">
      <input class="cs-input" id="mNewOrgName" placeholder="组织名称（1–24 字，如：软物质课题组）" maxlength="24" />
      <button type="button" class="cs-btn" id="mNewOrgGo">创建</button>
    </div>
  `, "", {
    onMount: (root, mid) => {
      attachTashanProfile(root.querySelector("#mJoinReal"), "real_name", state);
      const codeInp = root.querySelector("#mJoinCode");
      const prevEl = root.querySelector("#mJoinPreview");
      const loadPreview = async (code) => {
        if (!code) return;
        try {
          const p = await api.teamInvitePreview(code);
          if (p.ok && p.team_name) {
            prevEl.classList.remove("hidden");
            prevEl.textContent = `受邀加入「${p.team_name}」（${p.member_count || 0} 位成员${p.require_approval ? " · 需管理员审核" : " · 免审直入"}）`;
          }
        } catch {}
      };
      if (initialCode) loadPreview(initialCode);

      const joinBtn = root.querySelector("#mJoinGo");
      joinBtn.onclick = async () => {
        const invite_code = (codeInp.value || "").trim().toUpperCase();
        const real_name = (root.querySelector("#mJoinReal").value || "").trim();
        const note = (root.querySelector("#mJoinNote").value || "").trim();
        if (!invite_code || !real_name) { showNotice("请填写邀请码和组织实名（至少 2 字）", true); return; }
        joinBtn.disabled = true;
        try {
          const d = await api.joinTeam({ invite_code, real_name, note });
          if (d.pending_approval) showNotice("入团申请已提交，等待管理员审核");
          else if (d.already_member) showNotice("你已在该组织中，实名已更新");
          else showNotice(`已加入组织「${d.team?.name || ""}」`);
          closeModal(mid);
          actions.refreshAll();
        } catch (e) { showNotice(e.message, true); joinBtn.disabled = false; }
      };

      const createBtn = root.querySelector("#mNewOrgGo");
      createBtn.onclick = async () => {
        const name = (root.querySelector("#mNewOrgName").value || "").trim();
        if (!name) { showNotice("请输入组织名称", true); return; }
        createBtn.disabled = true;
        try {
          const d = await api.createTeam({ name });
          showNotice(`组织「${d.team?.name || name}」已创建`);
          closeModal(mid);
          actions.refreshAll();
        } catch (e) { showNotice(e.message, true); createBtn.disabled = false; }
      };
    },
  });
}

export function openSearchHistoryModal(peerName, msgs, onLocate) {
  openModal(`查找与 ${peerName} 的聊天记录`, `
    <input class="cs-input" id="mHistQ" placeholder="输入关键词搜索…" />
    <div id="mHistList" style="display:flex;flex-direction:column;gap:8px;max-height:360px;overflow-y:auto;"></div>
  `, "", {
    onMount: (root, mid) => {
      const inp = root.querySelector("#mHistQ");
      const list = root.querySelector("#mHistList");
      const draw = () => {
        const q = (inp.value || "").trim().toLowerCase();
        const hits = msgs.filter((m) => !q || String(m.body || "").toLowerCase().includes(q) || (m.attachments || []).some((a) => String(a.filename || "").toLowerCase().includes(q))).slice().reverse();
        if (!hits.length) { list.innerHTML = `<div style="font-size:12.5px;color:var(--cs-text-3);padding:16px 0;text-align:center;">暂无匹配记录</div>`; return; }
        list.innerHTML = hits.slice(0, 60).map((m) => `
          <button type="button" class="cs-card" style="padding:10px 12px;text-align:left;cursor:pointer;width:100%;" data-hit-id="${esc(m.id)}">
            <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--cs-text-3);width:100%;">
              <span>${esc(m.from_name || m.from_account_id)}</span>
              <span class="mono">${esc(String(m.created_at || "").slice(5, 16).replace("T", " "))}</span>
            </div>
            <div style="font-size:13px;color:var(--cs-text-1);margin-top:3px;">${esc((m.body || (m.attachments?.[0]?.filename ? `[附件] ${m.attachments[0].filename}` : "[消息]")).slice(0, 120))}</div>
          </button>
        `).join("");
        list.querySelectorAll("[data-hit-id]").forEach((el) => {
          el.onclick = () => { closeModal(mid); if (onLocate) onLocate(el.dataset.hitId); };
        });
      };
      inp.oninput = draw;
      draw();
      setTimeout(() => inp.focus(), 40);
    },
  });
}
