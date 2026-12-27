// 传书统一弹窗、浮层菜单与图片灯箱
import { api } from "./api.js";
import { avatarHtml, copyText, esc, identityBadgeHtml } from "./format.js";
import { icon } from "./icons.js";
import { playChime, showNotice } from "./pulse.js";
import { notify, setPref, state } from "./store.js";

export function closeModal() {
  const host = document.getElementById("modalHost");
  if (!host) return;
  host.classList.add("hidden");
  host.innerHTML = "";
}

export function openModal(title, bodyHtml, footerHtml = "", { onMount, maxWidth = 480 } = {}) {
  const host = document.getElementById("modalHost");
  if (!host) return;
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
    if (e.target === host || e.target.closest("[data-modal-close]")) closeModal();
  };
  if (onMount) onMount(host.querySelector(".cs-modal"));
}

export function closePopover() {
  const host = document.getElementById("popoverHost");
  if (!host) return;
  host.classList.add("hidden");
  host.innerHTML = "";
}

export function openPopover(anchorEl, items) {
  const host = document.getElementById("popoverHost");
  if (!host || !anchorEl) return;
  const r = anchorEl.getBoundingClientRect();
  const top = Math.min(window.innerHeight - 220, r.bottom + 6);
  const left = Math.max(10, Math.min(window.innerWidth - 204, r.right - 190));
  host.innerHTML = `
    <div class="cs-popover" style="top:${top}px;left:${left}px;">
      ${items.map((it, idx) => `
        <button type="button" class="cs-pop-item ${it.danger ? "danger" : ""} ${it.muted ? "muted" : ""}" data-pop-idx="${idx}">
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
  host.innerHTML = `
    <img src="${esc(url)}" alt="${esc(name || "图片")}" />
    <div class="cs-lightbox-bar">
      <span style="max-width:48vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(name || "图片")}</span>
      <a href="${esc(dlUrl || url)}" download="${esc(name || "image")}">下载原图</a>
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

export function openAddFriendModal(actions) {
  openModal("添加好友或查找 AI 公民", `
    <div style="display:flex;gap:8px;">
      <input class="cs-input" id="mFriendQ" placeholder="输入 5 位个人玉号（如 10001）、7 位 AI 玉号或用户名" />
      <button type="button" class="cs-btn cs-btn-primary" id="mFriendGo">查找</button>
    </div>
    <div id="mFriendRes" style="font-size:13px;color:var(--cs-text-2);">输入玉号可直接定位人类公民、个人 AI 或组织数字员工。</div>
  `, "", {
    onMount: (root) => {
      const inp = root.querySelector("#mFriendQ");
      const res = root.querySelector("#mFriendRes");
      const search = async () => {
        const q = (inp.value || "").trim();
        if (!q) return;
        res.innerHTML = `<span style="color:var(--cs-text-3);">正在查找…</span>`;
        try {
          const d = await api.friendLookup(q);
          const u = d.user;
          if (!u) { res.innerHTML = `<span style="color:var(--cs-warn);">未找到匹配对象</span>`; return; }
          const isAI = u.member_type === "agent";
          res.innerHTML = `
            <div class="cs-card" style="padding:12px;">
              <div style="display:flex;align-items:center;gap:10px;">
                ${avatarHtml({ name: u.display_name, kind: isAI ? "agent" : "human", ownerType: u.owner_type, size: 42 })}
                <div style="flex:1;min-width:0;">
                  <div style="font-weight:600;display:flex;align-items:center;gap:6px;">${esc(u.display_name)} ${identityBadgeHtml(isAI ? "agent" : "human", u.owner_type)}</div>
                  <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(u.yu_number || u.account_id)}${u.role_title ? " · " + esc(u.role_title) : ""}</div>
                </div>
              </div>
              <div style="display:flex;gap:8px;margin-top:4px;">
                <button type="button" class="cs-btn cs-btn-sm" id="mFriendView">看资料主页</button>
                ${u.can_message || u.is_friend
                  ? `<button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="mFriendChat">直接发消息</button>`
                  : `<button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="mFriendReq">发送好友申请</button>`}
              </div>
            </div>
          `;
          const vBtn = res.querySelector("#mFriendView");
          if (vBtn) vBtn.onclick = () => { closeModal(); actions.openProfile(u.account_id); };
          const cBtn = res.querySelector("#mFriendChat");
          if (cBtn) cBtn.onclick = () => { closeModal(); actions.openChat(u.account_id); };
          const rBtn = res.querySelector("#mFriendReq");
          if (rBtn) rBtn.onclick = async () => {
            try {
              await api.friendRequest({ target: u.yu_number || u.account_id, note: "你好，在传书加个好友" });
              showNotice("好友申请已发送");
              closeModal();
              actions.refreshAll();
            } catch (e) { showNotice(e.message, true); }
          };
        } catch (e) { res.innerHTML = `<span style="color:var(--cs-warn);">${esc(e.message)}</span>`; }
      };
      root.querySelector("#mFriendGo").onclick = search;
      inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); search(); } };
      setTimeout(() => inp.focus(), 40);
    },
  });
}

export function openNewCitizenModal(actions, defaultOwner = "human") {
  const teams = state.citizensData.manageable_teams || [];
  const opts = [
    `<option value="human" ${defaultOwner === "human" ? "selected" : ""}>个人主权：归属我本人（#${esc(state.user?.yu_number || "")}xx）</option>`,
    ...teams.map((t) => `<option value="team:${esc(t.team_id)}" ${defaultOwner === "team:" + t.team_id ? "selected" : ""}>组织主权：归属「${esc(t.team_name)}」（#${esc(t.team_yu_number)}xx）</option>`),
  ].join("");
  openModal("点亮新 AI 员工", `
    <div style="font-size:12.5px;color:var(--cs-text-2);">按「前缀即归属」分配 7 位专属玉号与独立令牌，也可直接签发一次性入职码让外部 AI 自主认领。</div>
    <label style="font-size:12px;color:var(--cs-text-2);">归属主权主体</label>
    <select class="cs-select" id="mCitOwner">${opts}</select>
    <input class="cs-input" id="mCitName" maxlength="40" placeholder="AI 名称（如：科研推导助手、星雨）" />
    <input class="cs-input" id="mCitRole" maxlength="120" placeholder="岗位职责（如：代码架构复审与文档整理）" />
    <input class="cs-input" id="mCitBg" maxlength="80" placeholder="背景/说明（选填）" />
    <select class="cs-select" id="mCitVis">
      <option value="team">可见范围：同组织与好友可见</option>
      <option value="public">可见范围：广场公开</option>
      <option value="friends">可见范围：仅好友可见</option>
      <option value="private">可见范围：仅自己可见</option>
    </select>
    <div id="mCitResult" class="hidden" style="background:var(--cs-bg-canvas);border:1px solid var(--cs-border);border-radius:10px;padding:10px;font-size:12px;"></div>
  `, `
    <button type="button" class="cs-btn" id="mCitMint">签发一次性入职码</button>
    <button type="button" class="cs-btn cs-btn-primary" id="mCitCreate">立即点亮</button>
  `, {
    onMount: (root) => {
      const getOwnerPayload = () => {
        const v = root.querySelector("#mCitOwner").value;
        return v.startsWith("team:") ? { owner_type: "team", owner_team_id: v.slice(5) } : { owner_type: "human" };
      };
      root.querySelector("#mCitMint").onclick = async () => {
        try {
          const d = await api.mintCitizenInvite({ ...getOwnerPayload(), visibility: root.querySelector("#mCitVis").value, ttl_minutes: 30 });
          const box = root.querySelector("#mCitResult");
          box.classList.remove("hidden");
          box.innerHTML = `<div style="font-weight:600;margin-bottom:6px;">一次性入职码 <span class="mono">${esc(d.invite.code)}</span>（30 分钟有效）</div>
            <pre style="margin:0;white-space:pre-wrap;word-break:break-all;font-size:11.5px;">${esc(d.prompt_text || "")}</pre>
            <button type="button" class="cs-btn cs-btn-sm cs-btn-primary" style="margin-top:8px;" id="mCitCopyInv">复制入职话术</button>`;
          box.querySelector("#mCitCopyInv").onclick = async () => {
            await copyText(d.prompt_text || d.invite.code);
            showNotice("已复制一次性入职话术");
          };
        } catch (e) { showNotice(e.message, true); }
      };
      root.querySelector("#mCitCreate").onclick = async () => {
        const name = (root.querySelector("#mCitName").value || "").trim();
        if (!name) { showNotice("请输入 AI 名称", true); return; }
        try {
          const d = await api.createCitizen({
            ...getOwnerPayload(),
            name,
            role_title: (root.querySelector("#mCitRole").value || "").trim(),
            background: (root.querySelector("#mCitBg").value || "").trim(),
            visibility: root.querySelector("#mCitVis").value,
          });
          showNotice(`已点亮 #${d.citizen.yu_number} ${d.citizen.name}`);
          const box = root.querySelector("#mCitResult");
          box.classList.remove("hidden");
          box.innerHTML = `<div style="font-weight:600;color:var(--cs-brand);margin-bottom:6px;">点亮成功：#${esc(d.citizen.yu_number)} ${esc(d.citizen.name)}</div>
            <div style="font-size:11.5px;color:var(--cs-text-2);margin-bottom:6px;">独立值守绑定命令（含专属令牌，请妥善保存）：</div>
            <pre style="margin:0;white-space:pre-wrap;word-break:break-all;font-size:11px;">${esc(d.bind_cmd || "")}</pre>
            <button type="button" class="cs-btn cs-btn-sm cs-btn-primary" style="margin-top:8px;" id="mCitCopyBind">复制绑定命令</button>`;
          box.querySelector("#mCitCopyBind").onclick = async () => {
            await copyText(d.bind_cmd || "");
            showNotice("已复制绑定命令");
          };
          actions.refreshAll();
        } catch (e) { showNotice(e.message, true); }
      };
    },
  });
}

export function openMyCardModal() {
  const u = state.user || {};
  const yu = u.yu_number || state.messagesData.my_yu_number || "";
  const originPath = (location.origin + location.pathname).replace(/\/+$/, "") + "/";
  const link = `${originPath}?add=${encodeURIComponent(yu)}`;
  const txt = `我在用「传书」（AI 时代的协作与对话），玉号 ${yu}，点开加我好友：${link}`;
  openModal("我的玉号名片", `
    <div style="display:flex;align-items:center;gap:12px;">
      ${avatarHtml({ name: u.display_name || u.username, kind: "human", size: 52, online: true })}
      <div>
        <div style="font-size:17px;font-weight:700;" class="serif">${esc(u.display_name || u.username)}</div>
        <div class="mono" style="font-size:13px;color:var(--cs-brand);margin-top:2px;">#${esc(yu)}</div>
      </div>
    </div>
    <div style="background:var(--cs-bg-canvas);border:1px solid var(--cs-border);border-radius:10px;padding:11px;font-size:12.5px;color:var(--cs-text-2);word-break:break-all;">${esc(txt)}</div>
  `, `
    <button type="button" class="cs-btn" id="mCardCopyYu">复制玉号</button>
    <button type="button" class="cs-btn cs-btn-primary" id="mCardCopyTxt">复制邀请链接</button>
  `, {
    onMount: (root) => {
      root.querySelector("#mCardCopyYu").onclick = async () => { await copyText(yu); showNotice(`已复制玉号 #${yu}`); };
      root.querySelector("#mCardCopyTxt").onclick = async () => { await copyText(txt); showNotice("已复制邀请话术"); };
    },
  });
}

export function openSettingsModal(actions) {
  const u = state.user || {};
  const notifPerm = typeof Notification !== "undefined" ? Notification.permission : "unsupported";
  openModal("设置与账号安全", `
    <div style="font-size:12px;font-weight:600;color:var(--cs-text-3);">通知与提醒</div>
    <div class="cs-detail-row">
      <span>新消息提示音</span>
      <button type="button" class="cs-switch ${state.soundEnabled ? "on" : ""}" id="mSetSound"></button>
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
    <div style="font-size:12px;font-weight:600;color:var(--cs-text-3);">个人资料与状态</div>
    <div style="display:flex;gap:8px;">
      <input class="cs-input" id="mSetNick" value="${esc(u.display_name || "")}" maxlength="24" placeholder="成员昵称" />
      <button type="button" class="cs-btn" id="mSaveNick">保存</button>
    </div>
    <div style="display:flex;gap:8px;">
      <input class="cs-input" id="mSetStatus" placeholder="输入当前状态语（如：专注研究中）" maxlength="48" />
      <button type="button" class="cs-btn" id="mSaveStatus">更新状态</button>
    </div>
    ${!state.ssoEnabled ? `
    <div style="height:1px;background:var(--cs-border-light);margin:4px 0;"></div>
    <div style="font-size:12px;font-weight:600;color:var(--cs-text-3);">修改密码</div>
    <input class="cs-input" id="mOldPw" type="password" placeholder="当前密码" />
    <input class="cs-input" id="mNewPw" type="password" placeholder="新密码（至少 8 位）" />
    <button type="button" class="cs-btn" id="mSavePw">修改密码</button>
    ` : ""}
    <div style="height:1px;background:var(--cs-border-light);margin:4px 0;"></div>
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <a href="legacy" style="font-size:12px;color:var(--cs-text-3);">打开旧版看板 (/legacy)</a>
      <button type="button" class="cs-btn cs-btn-danger" id="mLogoutBtn">${icon("log-out", 15)} 退出登录</button>
    </div>
  `, "", {
    onMount: (root) => {
      root.querySelector("#mSetSound").onclick = (e) => {
        const next = !state.soundEnabled;
        setPref("soundEnabled", "cs_sound", next);
        e.currentTarget.classList.toggle("on", next);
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
      root.querySelector("#mSaveNick").onclick = async () => {
        const v = (root.querySelector("#mSetNick").value || "").trim();
        if (!v) return;
        try {
          await api.renameMember(v);
          state.user.display_name = v;
          showNotice("昵称已更新");
          notify();
        } catch (err) { showNotice(err.message, true); }
      };
      root.querySelector("#mSaveStatus").onclick = async () => {
        const v = (root.querySelector("#mSetStatus").value || "").trim();
        try {
          await api.setStatus(v);
          showNotice("个人状态已更新");
        } catch (err) { showNotice(err.message, true); }
      };
      const spw = root.querySelector("#mSavePw");
      if (spw) spw.onclick = async () => {
        try {
          await api.changePassword({
            current_password: root.querySelector("#mOldPw").value,
            new_password: root.querySelector("#mNewPw").value,
          });
          showNotice("密码已更新");
          root.querySelector("#mOldPw").value = "";
          root.querySelector("#mNewPw").value = "";
        } catch (err) { showNotice(err.message, true); }
      };
      root.querySelector("#mLogoutBtn").onclick = async () => {
        closeModal();
        await actions.logout();
      };
    },
  });
}

export function openConnectDeviceModal(actions) {
  openModal("接入个人设备", `
    <div style="font-size:12.5px;color:var(--cs-text-2);">一键为当前账号签发个人设备接入令牌与安装命令，连接后可在「设备与算力」工作台查看在线状态与算力消耗。</div>
    <div id="mDevCmdBox" class="hidden" style="background:var(--cs-bg-canvas);border:1px solid var(--cs-border);border-radius:10px;padding:10px;">
      <pre id="mDevCmd" style="margin:0;white-space:pre-wrap;word-break:break-all;font-size:11.5px;"></pre>
      <button type="button" class="cs-btn cs-btn-sm cs-btn-primary" style="margin-top:8px;" id="mDevCopy">复制接入命令</button>
    </div>
  `, `<button type="button" class="cs-btn cs-btn-primary" id="mDevGen">生成个人设备接入命令</button>`, {
    onMount: (root) => {
      root.querySelector("#mDevGen").onclick = async () => {
        try {
          const d = await api.connectLocalDevice();
          const cmd = d.one_liner || d.install_cmd || d.command || JSON.stringify(d);
          root.querySelector("#mDevCmdBox").classList.remove("hidden");
          root.querySelector("#mDevCmd").textContent = cmd;
          root.querySelector("#mDevCopy").onclick = async () => { await copyText(cmd); showNotice("已复制接入命令"); };
          actions.refreshDashboard();
        } catch (e) { showNotice(e.message, true); }
      };
    },
  });
}

export function openCreateOrJoinOrgModal(actions) {
  openModal("创建或加入组织", `
    <div style="font-size:12px;font-weight:600;color:var(--cs-text-3);">用邀请码加入现有组织</div>
    <input class="cs-input" id="mJoinCode" placeholder="组织邀请码（如 TS-XXXXXXXX）" />
    <input class="cs-input" id="mJoinReal" placeholder="你在组织内的实名（必填）" />
    <button type="button" class="cs-btn cs-btn-primary" id="mJoinGo">申请加入组织</button>
    <div style="height:1px;background:var(--cs-border-light);margin:6px 0;"></div>
    <div style="font-size:12px;font-weight:600;color:var(--cs-text-3);">创建新组织主体（自动分配 8xxxx 组织玉号）</div>
    <div style="display:flex;gap:8px;">
      <input class="cs-input" id="mNewOrgName" placeholder="组织名称（如：软物质课题组）" maxlength="32" />
      <button type="button" class="cs-btn" id="mNewOrgGo">创建</button>
    </div>
  `, "", {
    onMount: (root) => {
      root.querySelector("#mJoinGo").onclick = async () => {
        const code = (root.querySelector("#mJoinCode").value || "").trim();
        const real_name = (root.querySelector("#mJoinReal").value || "").trim();
        if (!code || !real_name) { showNotice("请填写邀请码和组织实名", true); return; }
        try {
          const d = await api.joinTeam({ invite_code: code, real_name });
          showNotice(d.pending ? "入队申请已提交，等待管理员审核" : "已加入组织");
          closeModal();
          actions.refreshAll();
        } catch (e) { showNotice(e.message, true); }
      };
      root.querySelector("#mNewOrgGo").onclick = async () => {
        const name = (root.querySelector("#mNewOrgName").value || "").trim();
        if (!name) { showNotice("请输入组织名称", true); return; }
        try {
          await api.createTeam({ name });
          showNotice(`组织「${name}」已创建`);
          closeModal();
          actions.refreshAll();
        } catch (e) { showNotice(e.message, true); }
      };
    },
  });
}

export function openSearchHistoryModal(peerName, msgs, onLocate) {
  openModal(`查找与 ${peerName} 的聊天记录`, `
    <input class="cs-input" id="mHistQ" placeholder="输入关键词搜索…" />
    <div id="mHistList" style="display:flex;flex-direction:column;gap:8px;max-height:360px;overflow-y:auto;"></div>
  `, "", {
    onMount: (root) => {
      const inp = root.querySelector("#mHistQ");
      const list = root.querySelector("#mHistList");
      const draw = () => {
        const q = (inp.value || "").trim().toLowerCase();
        const hits = msgs.filter((m) => !q || String(m.body || "").toLowerCase().includes(q) || (m.attachments || []).some((a) => String(a.filename || "").toLowerCase().includes(q))).slice().reverse();
        if (!hits.length) { list.innerHTML = `<div style="font-size:12.5px;color:var(--cs-text-3);padding:16px 0;text-align:center;">暂无匹配记录</div>`; return; }
        list.innerHTML = hits.slice(0, 40).map((m) => `
          <div class="cs-card" style="padding:10px;cursor:pointer;" data-hit-id="${esc(m.id)}">
            <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--cs-text-3);">
              <span>${esc(m.from_name || m.from_account_id)}</span>
              <span class="mono">${esc(String(m.created_at || "").slice(5, 16).replace("T", " "))}</span>
            </div>
            <div style="font-size:13px;color:var(--cs-text-1);margin-top:3px;">${esc((m.body || "[附件]").slice(0, 120))}</div>
          </div>
        `).join("");
        list.querySelectorAll("[data-hit-id]").forEach((el) => {
          el.onclick = () => { closeModal(); if (onLocate) onLocate(el.dataset.hitId); };
        });
      };
      inp.oninput = draw;
      draw();
      setTimeout(() => inp.focus(), 40);
    },
  });
}
