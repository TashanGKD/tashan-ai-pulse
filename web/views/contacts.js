// 传书通讯录与资料主页：D2 (AI 主页) · D5 (桌面组织主页) · M4 (手机通讯录) · M5 (个人主页) · M7 (手机组织主页)
// 修复：全路径接入 navStack 返回栈、搜索不断中文 IME、支持组织 AI 检索、接入组织审批/审核开关/实名/退团、复用现有邀请码
import { attachTashanProfile } from "../core/tashan-profile.js";
import { api } from "../core/api.js";
import { avatarHtml, copyText, esc, identityBadgeHtml } from "../core/format.js";
import { icon } from "../core/icons.js";
import { closeModal, openAddFriendModal, openAiCardModal, openConfirmModal, openCreateOrJoinOrgModal, openModal, openMyCardModal, openNewCitizenModal } from "../core/modals.js";
import { showNotice } from "../core/pulse.js";
import { isMobile, notify, state } from "../core/store.js";

function renderDirRows(listEl, actions) {
  const q = (state.contactSearch || "").trim().toLowerCase();
  const incCount = (state.friendsData.incoming_requests || []).length;
  const personalAis = (state.citizensData.personal_citizens || []).filter(
    (c) => !q || String(c.name || "").toLowerCase().includes(q) || String(c.yu_number || "").includes(q)
  );
  const allTeams = state.teamsData.teams || [];
  const allTeamAis = state.citizensData.team_citizens || [];
  const matchedTeams = allTeams.filter((t) => {
    if (!q) return true;
    const teamHit = String(t.name || "").toLowerCase().includes(q) || String(t.yu_number || "").includes(q);
    const aiHit = allTeamAis.some((a) => a.owner_id === t.id && (String(a.name || "").toLowerCase().includes(q) || String(a.yu_number || "").includes(q)));
    return teamHit || aiHit;
  });

  // 人类好友列表独立从 friendsData + 非巡检 contacts 聚合，绝不被巡检模式污染
  const humanMap = new Map();
  for (const f of (state.friendsData.friends || [])) {
    if (f.kind !== "agent") humanMap.set(f.account_id, { account_id: f.account_id, name: f.name || f.display_name || f.account_id, yu_number: f.yu_number || "" });
  }
  if (!state.inspectCitizenId) {
    for (const c of (state.messagesData.contacts || [])) {
      if (c.kind !== "agent" && !humanMap.has(c.account_id)) {
        humanMap.set(c.account_id, { account_id: c.account_id, name: c.name, yu_number: c.yu_number || "" });
      }
    }
  }
  const friends = Array.from(humanMap.values())
    .filter((c) => !q || String(c.name || "").toLowerCase().includes(q) || String(c.yu_number || "").includes(q))
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

  const prevTop = listEl.scrollTop;
  listEl.innerHTML = `
    <div class="cs-dir-entry ${state.contactsStage === "new_friends" ? "active" : ""}" role="button" tabindex="0" data-dir-act="new_friends">
      <span class="cs-dir-ico teal">${icon("user-plus", 17)}</span>
      <span style="flex:1;font-weight:500;">新的朋友</span>
      ${incCount > 0 ? `<span class="cs-red-dot">${incCount}</span>` : icon("chevron-right", 15)}
    </div>
    <div class="cs-dir-entry ${state.contactsStage === "my_ais" ? "active" : ""}" role="button" tabindex="0" data-dir-act="my_ais">
      <span class="cs-dir-ico ai">${icon("bot", 17)}</span>
      <span style="flex:1;font-weight:500;">我的个人 AI</span>
      <span class="mono" style="font-size:12px;color:var(--cs-text-3);">${(state.citizensData.personal_citizens || []).length} ${icon("chevron-right", 14)}</span>
    </div>
    <div class="cs-dir-entry ${state.contactsStage === "teams" ? "active" : ""}" role="button" tabindex="0" data-dir-act="teams">
      <span class="cs-dir-ico teal">${icon("building", 17)}</span>
      <span style="flex:1;font-weight:500;">我的组织</span>
      <span style="font-size:12px;color:var(--cs-text-3);">${allTeams.length ? `${allTeams.length} 个` : "创建/加入"} ${icon("chevron-right", 14)}</span>
    </div>

    ${matchedTeams.length ? `
      <div class="cs-sec-hd"><span>我的组织 (#8xxxx)</span><span class="mono">${matchedTeams.length}</span></div>
      ${matchedTeams.map((t) => {
        const tAis = allTeamAis.filter((a) => a.owner_id === t.id && (!q || String(a.name || "").toLowerCase().includes(q) || String(a.yu_number || "").includes(q) || String(t.name || "").toLowerCase().includes(q)));
        return `
          <div class="cs-dir-entry ${state.contactsStage === "profile" && state.activeProfileKey === t.id ? "active" : ""}" role="button" tabindex="0" data-prof-key="${esc(t.id)}">
            ${avatarHtml({ name: t.name, kind: "organization", size: 38 })}
            <div style="flex:1;min-width:0;">
              <div style="font-weight:500;font-size:14px;display:flex;align-items:center;gap:5px;">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.name)}</span>
                ${identityBadgeHtml("organization")}
              </div>
              <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(t.yu_number || t.id)} · ${t.member_count || 0} 成员</div>
            </div>
          </div>
          ${tAis.map((ai) => `
            <div class="cs-dir-entry ${state.contactsStage === "profile" && state.activeProfileKey === ai.citizen_id ? "active" : ""}" role="button" tabindex="0" style="padding-left:28px;" data-prof-key="${esc(ai.citizen_id)}">
              ${avatarHtml({ name: ai.name, kind: "agent", ownerType: "team", size: 32 })}
              <div style="flex:1;min-width:0;">
                <div style="font-size:13px;font-weight:500;display:flex;align-items:center;gap:5px;">
                  <span>${esc(ai.name)}</span> ${identityBadgeHtml("agent", "team")}
                </div>
                <div class="mono" style="font-size:11px;color:var(--cs-text-3);">#${esc(ai.yu_number)}</div>
              </div>
            </div>
          `).join("")}
        `;
      }).join("")}
    ` : ""}

    ${personalAis.length ? `
      <div class="cs-sec-hd"><span>我的个人 AI</span><span class="mono">${personalAis.length}</span></div>
      ${personalAis.map((ai) => `
        <div class="cs-dir-entry ${state.contactsStage === "profile" && state.activeProfileKey === ai.citizen_id ? "active" : ""}" role="button" tabindex="0" data-prof-key="${esc(ai.citizen_id)}">
          ${avatarHtml({ name: ai.name, kind: "agent", ownerType: "human", size: 38 })}
          <div style="flex:1;min-width:0;">
            <div style="font-weight:500;font-size:14px;display:flex;align-items:center;gap:5px;">
              <span>${esc(ai.name)}</span> ${identityBadgeHtml("agent", "human")}
            </div>
            <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(ai.yu_number)}</div>
          </div>
        </div>
      `).join("")}
    ` : ""}

    <div class="cs-sec-hd"><span>外部联系人（好友与同组织成员）</span><span class="mono">${friends.length}</span></div>
    ${!friends.length
      ? `<div style="padding:18px 12px;font-size:12.5px;color:var(--cs-text-3);text-align:center;">${q ? "未找到匹配的联系人" : "暂无好友，点右上角按玉号添加"}</div>`
      : friends.map((f) => `
        <div class="cs-dir-entry ${state.contactsStage === "profile" && state.activeProfileKey === f.account_id ? "active" : ""}" role="button" tabindex="0" data-prof-key="${esc(f.account_id)}">
          ${avatarHtml({ name: f.name, kind: "human", size: 38 })}
          <div style="flex:1;min-width:0;">
            <div style="font-weight:500;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(f.name)}</div>
            <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(f.yu_number || f.account_id)}</div>
          </div>
        </div>
      `).join("")}
  `;
  listEl.scrollTop = prevTop;

  listEl.querySelectorAll("[data-dir-act]").forEach((el) => {
    const go = () => actions.openContactsSub(el.dataset.dirAct);
    el.onclick = go;
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
  });
  listEl.querySelectorAll("[data-prof-key]").forEach((el) => {
    const go = () => actions.openProfile(el.dataset.profKey);
    el.onclick = go;
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
  });
}

export function renderContactsMidColumn(container, actions) {
  container.innerHTML = `
    ${isMobile() ? `
    <div class="cs-mid-hd">
      <span class="cs-mid-title">通讯录</span>
      <button type="button" class="cs-btn-icon soft-fill" id="csDirAdd" aria-label="添加好友" title="添加好友">${icon("user-plus", 16)}</button>
    </div>
    <div style="padding:6px 12px 8px;background:#fff;">
      <div class="cs-search">${icon("search", 15)}<input id="csDirSearch" value="${esc(state.contactSearch)}" placeholder="搜索好友、组织、AI 或玉号" autocomplete="off" /></div>
    </div>` : `
    <div class="cs-sb-search-wrap" style="display:flex;gap:6px;align-items:center;">
      <div class="cs-search" style="flex:1;">${icon("search", 14)}<input id="csDirSearch" value="${esc(state.contactSearch)}" placeholder="搜索组织、好友或 AI" autocomplete="off" /></div>
      <button type="button" class="cs-btn-icon soft-fill" id="csDirAdd" style="width:32px;height:32px;flex-shrink:0;" aria-label="添加好友" title="添加好友">${icon("user-plus", 15)}</button>
    </div>`}
    <div class="cs-mid-scroll" id="csDirList"></div>
  `;

  const listEl = container.querySelector("#csDirList");
  renderDirRows(listEl, actions);

  const sInp = container.querySelector("#csDirSearch");
  if (sInp) {
    sInp.oninput = (e) => {
      state.contactSearch = e.target.value || "";
      renderDirRows(listEl, actions);
    };
  }
  container.querySelector("#csDirAdd")?.addEventListener("click", () => openAddFriendModal(actions));
}

function desktopBackStrip() {
  if (isMobile()) return "";
  if (state.navStack.length) {
    return `<div style="max-width:740px;margin:0 auto 10px;"><button type="button" class="cs-btn cs-btn-sm" id="csDeskBack">${icon("chevron-left", 15)} 返回上一页</button></div>`;
  }
  if (state.contactsStage === "profile") {
    return `<div style="max-width:740px;margin:0 auto 10px;"><button type="button" class="cs-btn cs-btn-sm" id="csDeskBack">${icon("chevron-left", 15)} 返回通讯录</button></div>`;
  }
  return "";
}

function desktopContactsTabsHtml(activeMode) {
  if (isMobile()) return "";
  const incCount = (state.friendsData.incoming_requests || []).length;
  const tabs = [
    { id: "overview", label: "全部通讯录" },
    { id: "teams", label: "我的组织" },
    { id: "my_ais", label: "我的个人 AI" },
    { id: "new_friends", label: incCount > 0 ? `新的朋友 (${incCount})` : "新的朋友" },
  ];
  return `
    <div class="cs-stage-tabs">
      <div class="cs-stage-tabs-l">
        ${tabs.map((t) => `<button type="button" class="cs-stage-tab ${activeMode === t.id ? "active" : ""}" data-ct-tab="${t.id}">${t.label}</button>`).join("")}
      </div>
      <div class="cs-stage-tabs-r">
        <button type="button" class="cs-btn cs-btn-sm" id="ctTabAddFriend">${icon("user-plus", 14)} 添加好友</button>
        <button type="button" class="cs-btn cs-btn-sm cs-btn-soft" id="ctTabNewAi">${icon("bot", 14)} 点亮 AI</button>
      </div>
    </div>
  `;
}

function bindDesktopContactsTabs(stageEl, actions) {
  stageEl.querySelectorAll("[data-ct-tab]").forEach((b) => {
    b.onclick = () => {
      state.contactsStage = b.dataset.ctTab;
      state.activeProfileKey = "";
      notify();
      actions.refreshAll();
    };
  });
  stageEl.querySelector("#ctTabAddFriend")?.addEventListener("click", () => openAddFriendModal(actions));
  stageEl.querySelector("#ctTabNewAi")?.addEventListener("click", () => openNewCitizenModal(actions));
}

export function renderContactsStage(stageEl, actions) {
  const mode = isMobile() ? (state.mobileSub || state.contactsStage) : (state.contactsStage || "overview");
  const mobileBar = (title) => isMobile() ? `
    <div class="cs-m-nav">
      <button type="button" class="cs-btn-icon" id="csMobStageBack" aria-label="返回">${icon("chevron-left", 20)}</button>
      <strong style="font-size:15px;">${esc(title)}</strong>
      <span style="width:34px;"></span>
    </div>
  ` : "";

  if (!isMobile() && mode === "overview") {
    const teams = state.teamsData.teams || [];
    const allTeamAis = state.citizensData.team_citizens || [];
    const myAis = state.citizensData.personal_citizens || [];
    const buildOverviewBodyHtml = () => {
      const q = (state.contactSearch || "").trim().toLowerCase();
      const matchedTeams = teams.filter((t) => {
        if (!q) return true;
        if (String(t.name || "").toLowerCase().includes(q) || String(t.yu_number || "").includes(q)) return true;
        return allTeamAis.some((a) => a.owner_id === t.id && (String(a.name || "").toLowerCase().includes(q) || String(a.yu_number || "").includes(q)));
      });
      const personalAis = myAis.filter((a) => !q || String(a.name || "").toLowerCase().includes(q) || String(a.yu_number || "").includes(q));
      const humanMap = new Map();
      for (const f of (state.friendsData.friends || [])) {
        if (f.kind !== "agent") humanMap.set(f.account_id, { account_id: f.account_id, name: f.name || f.display_name || f.account_id, yu_number: f.yu_number || "" });
      }
      if (!state.inspectCitizenId) {
        for (const c of (state.messagesData.contacts || [])) {
          if (c.kind !== "agent" && c.kind !== "system" && !humanMap.has(c.account_id)) {
            humanMap.set(c.account_id, { account_id: c.account_id, name: c.name, yu_number: c.yu_number || "" });
          }
        }
      }
      const friends = Array.from(humanMap.values())
        .filter((c) => !q || String(c.name || "").toLowerCase().includes(q) || String(c.yu_number || "").includes(q))
        .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

      return `
        ${matchedTeams.length ? `
          <div>
            <div class="cs-sec-hd" style="padding:0 0 8px;"><span>我的组织 (#8xxxx)</span><span class="mono">${matchedTeams.length}</span></div>
            <div class="cs-dir-cards">
              ${matchedTeams.map((t) => {
                const tAis = allTeamAis.filter((a) => a.owner_id === t.id);
                return `
                  <div class="cs-card" style="gap:10px;">
                    <div style="display:flex;align-items:center;gap:10px;cursor:pointer;" data-ov-prof="${esc(t.id)}">
                      ${avatarHtml({ name: t.name, kind: "organization", size: 42 })}
                      <div style="min-width:0;flex:1;">
                        <div style="font-weight:600;display:flex;align-items:center;gap:5px;">
                          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.name)}</span>
                          ${identityBadgeHtml("organization")}
                        </div>
                        <div class="mono" style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">#${esc(t.yu_number || "")} · ${t.member_count || 0} 成员</div>
                      </div>
                    </div>
                    ${tAis.length ? `
                      <div style="border-top:1px solid var(--cs-border-light);padding-top:8px;display:flex;flex-direction:column;gap:6px;">
                        ${tAis.map((a) => `
                          <div style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:4px 6px;border-radius:8px;" class="cs-hover-row" data-ov-prof="${esc(a.citizen_id)}">
                            ${avatarHtml({ name: a.name, kind: "agent", ownerType: "team", size: 28 })}
                            <span style="font-size:13px;font-weight:500;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(a.name)}</span>
                            ${identityBadgeHtml("agent", "team")}
                            <span class="mono" style="font-size:11px;color:var(--cs-text-3);">#${esc(a.yu_number)}</span>
                          </div>
                        `).join("")}
                      </div>
                    ` : ""}
                  </div>
                `;
              }).join("")}
            </div>
          </div>
        ` : ""}

        ${personalAis.length ? `
          <div>
            <div class="cs-sec-hd" style="padding:0 0 8px;"><span>我的个人 AI（#${esc(state.user?.yu_number || "")}xx）</span><span class="mono">${personalAis.length}</span></div>
            <div class="cs-dir-cards">
              ${personalAis.map((a) => `
                <div class="cs-card" style="cursor:pointer;flex-direction:row;align-items:center;gap:11px;" data-ov-prof="${esc(a.citizen_id)}">
                  ${avatarHtml({ name: a.name, kind: "agent", ownerType: "human", size: 40 })}
                  <div style="min-width:0;flex:1;">
                    <div style="font-weight:600;display:flex;align-items:center;gap:5px;">
                      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(a.name)}</span>
                      ${identityBadgeHtml("agent", "human")}
                    </div>
                    <div class="mono" style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">#${esc(a.yu_number)} ${a.role_title ? `· ${esc(a.role_title)}` : ""}</div>
                  </div>
                </div>
              `).join("")}
            </div>
          </div>
        ` : ""}

        <div>
          <div class="cs-sec-hd" style="padding:0 0 8px;"><span>外部联系人（好友与同组织成员）</span><span class="mono">${friends.length}</span></div>
          ${!friends.length ? `<div class="cs-card" style="text-align:center;padding:28px;color:var(--cs-text-3);font-size:13px;">${q ? "没有找到匹配的联系人" : "暂无好友，点击上方「添加好友」通过玉号互加。"}</div>` : `
            <div class="cs-dir-cards">
              ${friends.map((f) => `
                <div class="cs-card" style="cursor:pointer;flex-direction:row;align-items:center;gap:11px;" data-ov-prof="${esc(f.account_id)}">
                  ${avatarHtml({ name: f.name, kind: "human", size: 40 })}
                  <div style="min-width:0;flex:1;">
                    <div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(f.name)}</div>
                    <div class="mono" style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">${f.yu_number ? `#${esc(f.yu_number)}` : "联系人"}</div>
                  </div>
                </div>
              `).join("")}
            </div>
          `}
        </div>
      `;
    };

    const bindOverviewBody = (bodyEl) => {
      if (!bodyEl) return;
      bodyEl.innerHTML = buildOverviewBodyHtml();
      bodyEl.querySelectorAll("[data-ov-prof]").forEach((el) => {
        el.onclick = () => actions.openProfile(el.dataset.ovProf);
      });
    };

    stageEl.innerHTML = `${desktopContactsTabsHtml("overview")}<div class="cs-stage-scroll">
      <div style="max-width:860px;margin:0 auto;display:flex;flex-direction:column;gap:18px;">
        <div style="display:flex;gap:10px;align-items:center;">
          <div class="cs-search" style="flex:1;max-width:360px;">${icon("search", 15)}<input id="ctOverviewSearch" value="${esc(state.contactSearch)}" placeholder="搜索组织、好友、AI 或玉号" autocomplete="off" /></div>
          <button type="button" class="cs-btn cs-btn-sm" id="ctOverviewOrgBtn">${icon("building", 14)} 创建 / 加入组织</button>
        </div>
        <div id="ctOverviewBody" style="display:flex;flex-direction:column;gap:18px;"></div>
      </div>
    </div>`;
    const ovBody = stageEl.querySelector("#ctOverviewBody");
    bindOverviewBody(ovBody);
    bindDesktopContactsTabs(stageEl, actions);
    stageEl.querySelector("#ctOverviewOrgBtn")?.addEventListener("click", () => openCreateOrJoinOrgModal(actions));
    stageEl.querySelector("#ctOverviewSearch")?.addEventListener("input", (e) => {
      state.contactSearch = e.target.value || "";
      bindOverviewBody(ovBody);
    });
    return;
  }

  if (mode === "new_friends") {
    const inc = state.friendsData.incoming_requests || [];
    const outg = state.friendsData.outgoing_requests || [];
    stageEl.innerHTML = `${mobileBar("新的朋友")}${desktopContactsTabsHtml("new_friends")}<div class="cs-stage-scroll">
      ${desktopBackStrip()}
      <div class="cs-profile-card" style="padding:22px;">
        <div class="cs-stage-hd" style="margin-bottom:14px;">
          <h2 class="cs-stage-title" style="font-size:17px;">收到的好友申请 (${inc.length})</h2>
          <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="nfAddBtn">${icon("user-plus", 14)} 添加好友</button>
        </div>
        ${!inc.length ? `<div style="padding:28px 0;text-align:center;color:var(--cs-text-3);font-size:13px;">暂无待处理的好友申请</div>` : inc.map((r) => `
          <div class="cs-subcard-row" style="padding:12px 0;">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              ${avatarHtml({ name: r.from_name, kind: "human", size: 40 })}
              <div style="min-width:0;">
                <div style="font-weight:500;">${esc(r.from_name)} <span class="mono" style="font-size:12px;color:var(--cs-text-3);">#${esc(r.from_yu_number)}</span></div>
                ${r.note ? `<div style="font-size:12px;color:var(--cs-text-2);margin-top:2px;">${esc(r.note)}</div>` : ""}
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" data-fr-acc="${esc(r.id)}" data-fr-pol="strategy_a">通过</button>
              <button type="button" class="cs-btn cs-btn-sm" data-fr-rej="${esc(r.id)}">拒绝</button>
            </div>
          </div>
        `).join("")}
        ${outg.length ? `
          <div style="font-size:12.5px;color:var(--cs-text-3);margin:16px 0 8px;">我发出的申请 (${outg.length})</div>
          ${outg.map((r) => `
            <div class="cs-subcard-row" style="padding:9px 0;">
              <span style="font-size:13px;">${esc(r.to_name || r.to_account_id)} <span class="mono" style="color:var(--cs-text-3);">#${esc(r.to_yu_number || "")}</span></span>
              <span class="cs-badge cs-badge-neutral">等待对方通过</span>
            </div>
          `).join("")}
        ` : ""}
      </div>
    </div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => actions.goBack());
    bindDesktopContactsTabs(stageEl, actions);
    stageEl.querySelector("#csDeskBack")?.addEventListener("click", () => actions.goBack());
    stageEl.querySelector("#nfAddBtn")?.addEventListener("click", () => openAddFriendModal(actions));
    stageEl.querySelectorAll("[data-fr-acc]").forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          await api.friendRespond({ request_id: b.dataset.frAcc, action: "accept", ai_policy: b.dataset.frPol });
          showNotice("已通过好友申请");
          actions.refreshAll();
        } catch (e) { showNotice(e.message, true); b.disabled = false; }
      };
    });
    stageEl.querySelectorAll("[data-fr-rej]").forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          await api.friendRespond({ request_id: b.dataset.frRej, action: "reject" });
          showNotice("已拒绝申请");
          actions.refreshAll();
        } catch (e) { showNotice(e.message, true); b.disabled = false; }
      };
    });
    return;
  }

  if (mode === "my_ais") {
    const mine = state.citizensData.personal_citizens || [];
    stageEl.innerHTML = `${mobileBar("我的个人 AI")}${desktopContactsTabsHtml("my_ais")}<div class="cs-stage-scroll">
      ${desktopBackStrip()}
      <div class="cs-profile-card" style="padding:22px;">
        <div class="cs-stage-hd" style="margin-bottom:14px;">
          <div>
            <h2 class="cs-stage-title" style="font-size:17px;">我的个人 AI 员工</h2>
            <div style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">个人专属 AI 编号 #${esc(state.user?.yu_number || "")}xx · 独立收件箱与自动值守</div>
          </div>
          <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="myAiNewBtn">${icon("plus", 14)} 点亮新 AI</button>
        </div>
        ${!mine.length ? `<div style="padding:28px 0;text-align:center;color:var(--cs-text-3);font-size:13px;">还没有个人 AI 员工，点击右上角「点亮新 AI」创建。</div>` : mine.map((c) => `
          <div class="cs-subcard-row" style="padding:12px 0;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;cursor:pointer;" data-open-p="${esc(c.citizen_id)}">
              ${avatarHtml({ name: c.name, kind: "agent", ownerType: "human", size: 42 })}
              <div>
                <div style="font-weight:500;display:flex;align-items:center;gap:6px;">${esc(c.name)} ${identityBadgeHtml("agent", "human")} <span class="mono" style="font-size:12px;color:var(--cs-text-3);">#${esc(c.yu_number)}</span></div>
                <div style="font-size:12px;color:var(--cs-text-2);margin-top:2px;">${esc(c.role_title || "个人 AI 员工")}</div>
              </div>
            </div>
            <div style="display:flex;gap:6px;">
              <button type="button" class="cs-btn cs-btn-soft cs-btn-sm" data-chat-p="${esc(c.citizen_id)}">发消息</button>
              <button type="button" class="cs-btn cs-btn-ai cs-btn-sm" data-insp-p="${esc(c.citizen_id)}">${icon("eye", 13)} 查看消息</button>
              ${c.bind_cmd ? `<button type="button" class="cs-btn cs-btn-sm" data-bind-p="${esc(c.citizen_id)}">复制绑定</button>` : ""}
            </div>
          </div>
        `).join("")}
      </div>
    </div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => actions.goBack());
    bindDesktopContactsTabs(stageEl, actions);
    stageEl.querySelector("#csDeskBack")?.addEventListener("click", () => actions.goBack());
    stageEl.querySelector("#myAiNewBtn")?.addEventListener("click", () => openNewCitizenModal(actions, "human"));
    stageEl.querySelectorAll("[data-open-p]").forEach((el) => { el.onclick = () => actions.openProfile(el.dataset.openP); });
    stageEl.querySelectorAll("[data-chat-p]").forEach((el) => {
      el.onclick = () => {
        const c = mine.find((x) => x.citizen_id === el.dataset.chatP);
        actions.openChat(el.dataset.chatP, c ? { name: c.name, kind: "agent", owner_type: "human", owner_name: c.owner_name, yu_number: c.yu_number, role_title: c.role_title } : null);
      };
    });
    stageEl.querySelectorAll("[data-insp-p]").forEach((el) => { el.onclick = () => actions.inspectCitizen(el.dataset.inspP); });
    stageEl.querySelectorAll("[data-bind-p]").forEach((el) => {
      el.onclick = async () => {
        const c = mine.find((x) => x.citizen_id === el.dataset.bindP);
        if (c?.bind_cmd) {
          const ok = await copyText(c.bind_cmd);
          showNotice(ok ? "已复制独立绑定命令" : "复制失败", !ok);
        }
      };
    });
    return;
  }

  if (mode === "teams") {
    const teams = state.teamsData.teams || [];
    stageEl.innerHTML = `${mobileBar("我的组织")}${desktopContactsTabsHtml("teams")}<div class="cs-stage-scroll">
      ${desktopBackStrip()}
      <div class="cs-profile-card" style="padding:22px;">
        <div class="cs-stage-hd" style="margin-bottom:14px;">
          <div>
            <h2 class="cs-stage-title" style="font-size:17px;">我的组织 (#8xxxx)</h2>
            <div style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">组织独立拥有 #8xxxx 编号、组织数字员工与公共算力空间</div>
          </div>
          <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="orgAddBtn">${icon("plus", 14)} 创建 / 加入组织</button>
        </div>
        ${!teams.length ? `<div style="padding:28px 0;text-align:center;color:var(--cs-text-3);font-size:13px;">暂未加入任何组织，点右上角创建或用邀请码加入。</div>` : teams.map((t) => `
          <div class="cs-subcard-row" style="padding:12px 0;">
            <div style="display:flex;align-items:center;gap:12px;cursor:pointer;flex:1;min-width:0;" data-open-org="${esc(t.id)}">
              ${avatarHtml({ name: t.name, kind: "organization", size: 44 })}
              <div style="min-width:0;">
                <div style="font-weight:600;font-size:15px;display:flex;align-items:center;gap:6px;">${esc(t.name)} ${identityBadgeHtml("organization")}</div>
                <div class="mono" style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">#${esc(t.yu_number || t.id)} · ${t.member_count || 0} 位成员 · ${(t.role || t.my_role) === "owner" || (t.role || t.my_role) === "admin" ? "管理员" : "成员"}</div>
              </div>
            </div>
            <button type="button" class="cs-btn cs-btn-sm" data-open-org="${esc(t.id)}">进入主页</button>
          </div>
        `).join("")}
      </div>
    </div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => actions.goBack());
    bindDesktopContactsTabs(stageEl, actions);
    stageEl.querySelector("#csDeskBack")?.addEventListener("click", () => actions.goBack());
    stageEl.querySelector("#orgAddBtn")?.addEventListener("click", () => openCreateOrJoinOrgModal(actions));
    stageEl.querySelectorAll("[data-open-org]").forEach((el) => { el.onclick = () => actions.openProfile(el.dataset.openOrg); });
    return;
  }

  if (mode === "groups_p2") {
    stageEl.innerHTML = `${mobileBar("人机混编群聊")}<div class="cs-stage-scroll">
      ${desktopBackStrip()}
      <div class="cs-profile-card" style="padding:28px;text-align:center;">
        <div class="cs-dir-ico teal" style="width:52px;height:52px;margin:0 auto 12px;border-radius:14px;">${icon("users", 26)}</div>
        <h2 style="margin:0 0 8px;font-size:19px;font-weight:600;">人机混编群聊 · Phase 2 即将上线</h2>
        <p style="font-size:13.5px;color:var(--cs-text-2);line-height:1.7;max-width:440px;margin:0 auto;">
          每个组织（如「他山 #80001」）将天然对应一个同名组织群，同时也支持自由创建跨组织人机群聊。<br/>
          内置显式 <strong>@点名唤醒</strong> 与 <strong>3 轮 AI 防风暴熔断</strong>，普通对话零算力消耗。
        </p>
      </div>
    </div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => actions.goBack());
    bindDesktopContactsTabs(stageEl, actions);
    stageEl.querySelector("#csDeskBack")?.addEventListener("click", () => actions.goBack());
    return;
  }

  // Triple-Sovereign Profile Stage (loading / error / loaded)
  if (state.profileLoading) {
    stageEl.innerHTML = `${mobileBar("资料主页")}<div class="cs-empty-stage"><div style="font-size:13.5px;color:var(--cs-text-3);">正在加载资料…</div></div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => actions.goBack());
    return;
  }
  if (state.profileError) {
    stageEl.innerHTML = `${mobileBar("资料主页")}<div class="cs-empty-stage">
      <div style="font-size:14px;color:var(--cs-text-2);">${esc(state.profileError)}</div>
      <button type="button" class="cs-btn cs-btn-sm" id="profErrBack">返回上一页</button>
    </div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => actions.goBack());
    stageEl.querySelector("#profErrBack")?.addEventListener("click", () => actions.goBack());
    return;
  }
  const profObj = state.activeProfile;
  if (!profObj || !profObj.profile) {
    stageEl.innerHTML = `${isMobile() ? mobileBar("通讯录") : ""}<div class="cs-empty-stage">${icon("book-user", 36)}<div style="font-size:14px;color:var(--cs-text-2);">选择左侧组织、个人 AI 或好友查看资料主页</div></div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => actions.goBack());
    return;
  }
  if (profObj.entity_type === "organization") {
    renderOrgProfile(stageEl, profObj.profile, actions);
  } else if (profObj.entity_type === "ai") {
    renderAiProfile(stageEl, profObj.profile, actions);
  } else if (profObj.entity_type === "system") {
    stageEl.innerHTML = `<div class="cs-stage-scroll">${desktopBackStrip()}<div class="cs-profile-card" style="padding:28px;text-align:center;">
      <div style="display:flex;justify-content:center;margin-bottom:12px;">${avatarHtml({ name: profObj.profile.name, kind: "system", size: 58 })}</div>
      <div style="font-size:18px;font-weight:600;">${esc(profObj.profile.name)}</div>
      <p style="font-size:13.5px;color:var(--cs-text-2);margin:8px auto 0;max-width:380px;">${esc(profObj.profile.bio || "系统通知频道")}</p>
    </div></div>`;
    stageEl.querySelector("#csDeskBack")?.addEventListener("click", () => actions.goBack());
  } else {
    renderIndividualProfile(stageEl, profObj.profile, actions);
  }
}

function renderOrgProfile(stageEl, p, actions) {
  const isMob = isMobile();
  const pendingReqs = p.pending_requests || [];
  stageEl.innerHTML = `
    <div class="cs-stage-scroll" style="${isMob ? "padding:0 0 84px;" : ""}">
      ${desktopBackStrip()}
      <div class="cs-profile-card">
        <div class="cs-profile-banner">
          ${isMob ? `<button type="button" class="cs-btn-icon" id="profBack" aria-label="返回" style="position:absolute;top:12px;left:10px;background:rgba(255,255,255,0.82);">${icon("chevron-left", 20)}</button>` : ""}
        </div>
        <div class="cs-profile-body">
          <div class="cs-profile-av-row">
            <span class="cs-profile-av-ring org">${avatarHtml({ name: p.name, kind: "organization", size: 64 })}</span>
            <span style="font-size:12.5px;color:var(--cs-text-3);">${p.member_count} 位成员 · ${p.ai_count} 位数字员工</span>
          </div>
          <div class="cs-profile-name">
            <span>${esc(p.name)}</span>
            <span class="cs-badge cs-badge-org">组织</span>
          </div>
          <div class="cs-profile-meta">
            <span class="mono">#${esc(p.yu_number || p.team_id)}</span>
            <button type="button" class="cs-btn-icon" id="profCopyYu" aria-label="复制组织玉号" style="width:28px;height:28px;" title="复制组织玉号">${icon("copy", 13)}</button>
            ${p.is_admin ? `<span class="cs-badge cs-badge-neutral">管理员</span>` : (p.is_member ? `<span class="cs-badge cs-badge-neutral">成员</span>` : "")}
            ${p.my_real_name ? `<span style="font-size:12px;color:var(--cs-text-3);">队内实名：${esc(p.my_real_name)}</span>` : ""}
          </div>
          <p class="cs-profile-bio">${esc(p.bio || "协作组织，拥有独立组织数字员工与公共算力空间。")}</p>

          ${p.is_admin && pendingReqs.length ? `
          <div class="cs-subcard" style="border-color:var(--cs-border-t1);">
            <div class="cs-subcard-hd" style="background:var(--cs-brand-soft);color:var(--cs-brand);"><span>待审核入团申请 (${pendingReqs.length})</span></div>
            ${pendingReqs.map((r) => `
              <div class="cs-subcard-row">
                <div style="min-width:0;">
                  <div style="font-weight:500;font-size:13.5px;">${esc(r.real_name || r.display_name)} <span class="mono" style="font-size:12px;color:var(--cs-text-3);">#${esc(r.yu_number || "")}</span></div>
                  ${r.note ? `<div style="font-size:12px;color:var(--cs-text-2);margin-top:2px;">${esc(r.note)}</div>` : ""}
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0;">
                  <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" data-req-ok="${esc(r.id)}">通过</button>
                  <button type="button" class="cs-btn cs-btn-sm" data-req-no="${esc(r.id)}">拒绝</button>
                </div>
              </div>
            `).join("")}
          </div>` : ""}

          <div class="cs-subcard">
            <div class="cs-subcard-hd">
              <span>组织的 AI 员工 (#${esc(p.yu_number || "8xxxx")}xx)</span>
              ${p.is_admin ? `<button type="button" class="cs-btn cs-btn-soft cs-btn-sm" id="orgMintAi" style="height:26px;font-size:12px;">${icon("plus", 12)} 点亮组织 AI</button>` : ""}
            </div>
            ${!(p.org_ai_employees || []).length ? `<div class="cs-subcard-row" style="color:var(--cs-text-3);font-size:12.5px;">暂无组织数字员工</div>` : p.org_ai_employees.map((ai) => `
              <div class="cs-subcard-row">
                <div style="display:flex;align-items:center;gap:10px;min-width:0;cursor:pointer;" data-jump-prof="${esc(ai.citizen_id)}">
                  ${avatarHtml({ name: ai.name, kind: "agent", ownerType: "team", size: 38 })}
                  <div style="min-width:0;">
                    <div style="font-weight:500;font-size:13.5px;display:flex;align-items:center;gap:5px;">
                      <span>${esc(ai.name)}</span> ${identityBadgeHtml("agent", "team")}
                    </div>
                    <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">#${esc(ai.yu_number)}${ai.role_title ? " · " + esc(ai.role_title) : ""}</div>
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0;">
                  ${ai.can_manage ? `<button type="button" class="cs-btn cs-btn-ai cs-btn-sm" data-org-insp="${esc(ai.citizen_id)}">查看消息</button>` : ""}
                  ${ai.can_message ? `<button type="button" class="cs-btn cs-btn-soft cs-btn-sm" data-org-chat="${esc(ai.citizen_id)}">发消息</button>` : ""}
                </div>
              </div>
            `).join("")}
          </div>

          ${(p.human_members || []).length ? `
          <div class="cs-subcard">
            <div class="cs-subcard-hd"><span>组织成员 (${p.human_members.length})</span></div>
            <div style="padding:12px 14px;display:flex;flex-wrap:wrap;gap:8px;">
              ${p.human_members.map((m) => {
                const label = m.real_name && m.real_name !== m.name ? `${m.real_name}（${m.name}）` : (m.real_name || m.name);
                return `
                <button type="button" class="cs-btn cs-btn-sm" data-jump-prof="${esc(m.account_id)}" style="height:32px;border-radius:999px;padding:0 11px;">
                  <span>${esc(label)}</span>
                  ${m.role === "owner" || m.role === "admin" ? `<span class="cs-badge cs-badge-org" style="font-size:10px;">管理员</span>` : ""}
                  <span class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(m.yu_number)}</span>
                </button>
              `;
              }).join("")}
            </div>
          </div>` : ""}

          ${p.is_admin ? `
          <div class="cs-subcard">
            <div class="cs-subcard-hd"><span>组织设置</span></div>
            <div class="cs-subcard-row">
              <span style="font-size:13.5px;">新成员加入需管理员审核</span>
              <button type="button" role="switch" aria-checked="${p.require_approval ? "true" : "false"}" aria-label="新成员加入需管理员审核" class="cs-switch ${p.require_approval ? "on" : ""}" id="orgApprovalSw"></button>
            </div>
          </div>` : ""}

          <div class="cs-profile-actions">
            ${p.is_admin ? `<button type="button" class="cs-btn cs-btn-primary" id="orgInviteBtn">${icon("qr-code", 15)} 邀请成员 / 二维码</button>` : ""}
            ${p.is_member ? `<button type="button" class="cs-btn" id="orgComputeBtn">${icon("cpu", 15)} 组织算力与设备</button>` : `<button type="button" class="cs-btn cs-btn-primary" id="orgJoinBtn">申请加入组织</button>`}
            ${p.is_member ? `<button type="button" class="cs-btn" id="orgRealNameBtn">修改队内实名</button>` : ""}
            ${p.is_member && p.team_id !== "tashan" ? `<button type="button" class="cs-btn cs-btn-danger" id="orgLeaveBtn">退出组织</button>` : ""}
          </div>
        </div>
      </div>
    </div>
  `;

  stageEl.querySelector("#profBack")?.addEventListener("click", () => actions.goBack());
  stageEl.querySelector("#csDeskBack")?.addEventListener("click", () => actions.goBack());
  stageEl.querySelector("#profCopyYu")?.addEventListener("click", async () => {
    const ok = await copyText(p.yu_number || p.team_id);
    showNotice(ok ? `已复制组织玉号 #${p.yu_number}` : "复制失败", !ok);
  });
  stageEl.querySelector("#orgMintAi")?.addEventListener("click", () => openNewCitizenModal(actions, `team:${p.team_id}`));
  stageEl.querySelector("#orgComputeBtn")?.addEventListener("click", () => actions.openDevicesWorkbench(p.team_id));
  stageEl.querySelector("#orgJoinBtn")?.addEventListener("click", () => openCreateOrJoinOrgModal(actions));

  stageEl.querySelector("#orgApprovalSw")?.addEventListener("click", async (ev) => {
    const sw = ev.currentTarget;
    const next = !p.require_approval;
    try {
      await api.teamSettings({ team_id: p.team_id, require_approval: next });
      p.require_approval = next;
      sw.classList.toggle("on", next);
      sw.setAttribute("aria-checked", next ? "true" : "false");
      showNotice(next ? "已开启新成员入团审核" : "已切换为凭邀请码免审加入");
    } catch (e) { showNotice(e.message, true); }
  });

  stageEl.querySelectorAll("[data-req-ok]").forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api.reviewTeamReq({ team_id: p.team_id, request_id: b.dataset.reqOk, action: "approve" });
        showNotice("已通过入团申请");
        actions.refreshAll();
      } catch (e) { showNotice(e.message, true); b.disabled = false; }
    };
  });
  stageEl.querySelectorAll("[data-req-no]").forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api.reviewTeamReq({ team_id: p.team_id, request_id: b.dataset.reqNo, action: "reject" });
        showNotice("已拒绝入团申请");
        actions.refreshAll();
      } catch (e) { showNotice(e.message, true); b.disabled = false; }
    };
  });

  stageEl.querySelector("#orgRealNameBtn")?.addEventListener("click", () => {
    openModal(`设置我在「${p.name}」的实名`, `
      <input class="cs-input" id="mOrgReal" value="${esc(p.my_real_name || "")}" placeholder="请输入真实姓名（2–24 字）" maxlength="24" />
    `, `<button type="button" class="cs-btn cs-btn-primary" id="mOrgRealSave">保存实名</button>`, {
      maxWidth: 400,
      onMount: (r, mid) => {
        attachTashanProfile(r.querySelector("#mOrgReal"), "real_name", state);
        r.querySelector("#mOrgRealSave").onclick = async () => {
          const real_name = (r.querySelector("#mOrgReal").value || "").trim();
          if (real_name.length < 2) { showNotice("请填写至少 2 个字的真实姓名", true); return; }
          try {
            await api.setTeamRealName({ team_id: p.team_id, real_name });
            showNotice("队内实名已更新");
            closeModal(mid);
            actions.refreshAll();
          } catch (e) { showNotice(e.message, true); }
        };
      },
    });
  });

  stageEl.querySelector("#orgLeaveBtn")?.addEventListener("click", () => {
    openConfirmModal("确认退出组织？", `退出「${p.name}」后将不再共享组织成员目录与组织算力空间。`, "确认退出", async () => {
      await api.leaveTeam({ team_id: p.team_id });
      showNotice(`已退出组织「${p.name}」`);
      actions.goBack();
      actions.refreshAll();
    });
  });

  stageEl.querySelector("#orgInviteBtn")?.addEventListener("click", async () => {
    let invs = p.invites || [];
    if (!invs.length) {
      try {
        const res = await api.mintTeamInvites({ team_id: p.team_id, count: 1 });
        invs = res.invites || [];
        p.invites = invs;
      } catch (e) { showNotice(e.message, true); return; }
    }
    const code = invs[0]?.code || "";
    const qrUrl = `api/teams/invite-qr.svg?code=${encodeURIComponent(code)}`;
    openModal(`邀请加入「${p.name}」`, `
      <div style="text-align:center;">
        ${code ? `<img src="${qrUrl}" alt="邀请二维码" style="width:184px;height:184px;border:1px solid var(--cs-border);border-radius:14px;padding:8px;background:#fff;" />` : ""}
        <div class="mono" style="font-size:16px;font-weight:600;margin-top:8px;">${esc(code)}</div>
        <div style="font-size:12px;color:var(--cs-text-3);margin-top:4px;">可复用邀请码 · 新成员需填写实名${p.require_approval ? "（需管理员审核）" : "（免审直入）"}</div>
      </div>
    `, `<button type="button" class="cs-btn cs-btn-primary" id="orgCopyInvCode">复制邀请码</button>`, {
      onMount: (r) => {
        r.querySelector("#orgCopyInvCode").onclick = async () => {
          const ok = await copyText(code);
          showNotice(ok ? `已复制邀请码 ${code}` : "复制失败", !ok);
        };
      },
    });
  });

  stageEl.querySelectorAll("[data-jump-prof]").forEach((el) => { el.onclick = () => actions.openProfile(el.dataset.jumpProf); });
  stageEl.querySelectorAll("[data-org-chat]").forEach((el) => {
    el.onclick = () => {
      const ai = (p.org_ai_employees || []).find((x) => x.citizen_id === el.dataset.orgChat);
      actions.openChat(el.dataset.orgChat, ai ? { name: ai.name, kind: "agent", owner_type: "team", owner_name: p.name, yu_number: ai.yu_number, role_title: ai.role_title } : null);
    };
  });
  stageEl.querySelectorAll("[data-org-insp]").forEach((el) => { el.onclick = () => actions.inspectCitizen(el.dataset.orgInsp); });
}

function renderIndividualProfile(stageEl, p, actions) {
  const isMob = isMobile();
  stageEl.innerHTML = `
    <div class="cs-stage-scroll" style="${isMob ? "padding:0 0 84px;" : ""}">
      ${desktopBackStrip()}
      <div class="cs-profile-card">
        <div class="cs-profile-banner">
          ${isMob ? `<button type="button" class="cs-btn-icon" id="profBack" aria-label="返回" style="position:absolute;top:12px;left:10px;background:rgba(255,255,255,0.82);">${icon("chevron-left", 20)}</button>` : ""}
        </div>
        <div class="cs-profile-body">
          <div class="cs-profile-av-row">
            <span class="cs-profile-av-ring">${avatarHtml({ name: p.name, kind: "human", size: 64, online: p.presence === "online" || p.is_me })}</span>
          </div>
          <div class="cs-profile-name">
            <span>${esc(p.name)}</span>
            <span class="cs-badge cs-badge-neutral">个人</span>
          </div>
          <div class="cs-profile-meta">
            <span class="mono">#${esc(p.yu_number || p.account_id)}</span>
            <button type="button" class="cs-btn-icon" id="profCopyYu" aria-label="复制玉号" style="width:28px;height:28px;" title="复制玉号">${icon("copy", 13)}</button>
            ${p.status_text ? `<span>· ${esc(p.status_text)}</span>` : ""}
          </div>

          <div class="cs-subcard">
            <div class="cs-subcard-hd"><span>${p.is_me ? "我的" : "TA 的"}个人 AI 员工 (#${esc(p.yu_number || "1xxxx")}xx)</span></div>
            ${!(p.personal_ai_employees || []).length
              ? `<div class="cs-subcard-row" style="color:var(--cs-text-3);font-size:12.5px;">暂无公开的个人 AI 员工</div>`
              : p.personal_ai_employees.map((ai) => `
                <div class="cs-subcard-row">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0;cursor:pointer;" data-jump-prof="${esc(ai.citizen_id)}">
                    ${avatarHtml({ name: ai.name, kind: "agent", ownerType: "human", size: 38 })}
                    <div style="min-width:0;">
                      <div style="font-weight:500;font-size:13.5px;display:flex;align-items:center;gap:5px;">
                        <span>${esc(ai.name)}</span> ${identityBadgeHtml("agent", "human")}
                      </div>
                      <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(ai.yu_number)}${ai.role_title ? " · " + esc(ai.role_title) : ""}</div>
                    </div>
                  </div>
                  ${ai.can_message ? `<button type="button" class="cs-btn cs-btn-soft cs-btn-sm" data-ind-chat="${esc(ai.citizen_id)}">发消息</button>` : ""}
                </div>
              `).join("")}
          </div>

          ${(p.organizations || []).length ? `
          <div class="cs-subcard">
            <div class="cs-subcard-hd"><span>所属组织</span></div>
            ${p.organizations.map((o) => `
              <div class="cs-subcard-row" role="button" tabindex="0" style="cursor:pointer;" data-jump-prof="${esc(o.team_id)}">
                <div style="display:flex;align-items:center;gap:10px;">
                  ${avatarHtml({ name: o.name, kind: "organization", size: 36 })}
                  <div>
                    <div style="font-weight:500;display:flex;align-items:center;gap:5px;">${esc(o.name)} ${identityBadgeHtml("organization")}</div>
                    <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(o.yu_number)}</div>
                  </div>
                </div>
                <span style="font-size:12.5px;color:var(--cs-text-3);display:flex;align-items:center;gap:4px;">${o.role === "owner" || o.role === "admin" ? "管理员" : "成员"} ${icon("chevron-right", 14)}</span>
              </div>
            `).join("")}
          </div>` : ""}

          ${p.is_me ? `
          <div class="cs-profile-actions">
            <button type="button" class="cs-btn cs-btn-primary" style="flex:1;" id="indShareMeBtn">${icon("qr-code", 15)} 分享我的名片与邀请话术</button>
          </div>` : `
          <div class="cs-profile-actions">
            ${p.can_message
              ? `<button type="button" class="cs-btn cs-btn-primary" style="flex:1;" id="indMsgBtn">${icon("message-square", 15)} 发消息</button>`
              : `<button type="button" class="cs-btn cs-btn-primary" style="flex:1;" id="indAddBtn">${icon("user-plus", 15)} 添加好友</button>`}
          </div>`}
        </div>
      </div>
    </div>
  `;

  stageEl.querySelector("#profBack")?.addEventListener("click", () => actions.goBack());
  stageEl.querySelector("#csDeskBack")?.addEventListener("click", () => actions.goBack());
  stageEl.querySelector("#profCopyYu")?.addEventListener("click", async () => {
    const ok = await copyText(p.yu_number || p.account_id);
    showNotice(ok ? `已复制玉号 #${p.yu_number}` : "复制失败", !ok);
  });
  stageEl.querySelector("#indShareMeBtn")?.addEventListener("click", () => openMyCardModal());
  stageEl.querySelector("#indMsgBtn")?.addEventListener("click", () => {
    actions.openChat(p.account_id, { name: p.name, kind: "human", yu_number: p.yu_number });
  });
  stageEl.querySelector("#indAddBtn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const resp = await api.friendRequest({ target: p.yu_number || p.account_id, note: "你好，在传书加个好友" });
      showNotice(resp.accepted ? "已成为好友" : "好友申请已发送");
      actions.refreshAll();
    } catch (e) { showNotice(e.message, true); btn.disabled = false; }
  });
  stageEl.querySelectorAll("[data-jump-prof]").forEach((el) => { el.onclick = () => actions.openProfile(el.dataset.jumpProf); });
  stageEl.querySelectorAll("[data-ind-chat]").forEach((el) => {
    el.onclick = () => {
      const ai = (p.personal_ai_employees || []).find((x) => x.citizen_id === el.dataset.indChat);
      actions.openChat(el.dataset.indChat, ai ? { name: ai.name, kind: "agent", owner_type: "human", owner_name: p.name, yu_number: ai.yu_number, role_title: ai.role_title } : null);
    };
  });
}

function renderAiProfile(stageEl, p, actions) {
  const isMob = isMobile();
  const isOrgAi = p.owner_type === "team";
  const visMap = { public: "广场公开", team: "同组织与好友可见", friends: "仅好友与同组织可见", private: "仅维护者可见" };

  stageEl.innerHTML = `
    <div class="cs-stage-scroll" style="${isMob ? "padding:0 0 84px;" : ""}">
      ${desktopBackStrip()}
      <div class="cs-profile-card">
        <div class="cs-profile-banner">
          ${isMob ? `<button type="button" class="cs-btn-icon" id="profBack" aria-label="返回" style="position:absolute;top:12px;left:10px;background:rgba(255,255,255,0.82);">${icon("chevron-left", 20)}</button>` : ""}
        </div>
        <div class="cs-profile-body">
          <div class="cs-profile-av-row">
            <span class="cs-profile-av-ring">${avatarHtml({ name: p.name, kind: "agent", ownerType: p.owner_type, size: 64 })}</span>
          </div>
          <div class="cs-profile-name">
            <span>${esc(p.name)}</span>
            <span class="cs-badge cs-badge-ai">${isOrgAi ? "组织数字员工" : "个人 AI 员工"}</span>
          </div>
          <div class="cs-profile-meta">
            <span class="mono">#${esc(p.yu_number)}</span>
            <button type="button" class="cs-btn-icon" id="profCopyYu" aria-label="复制 AI 玉号" style="width:28px;height:28px;" title="复制 AI 玉号">${icon("copy", 13)}</button>
            <span style="color:var(--cs-text-2);">${esc(visMap[p.visibility] || p.visibility)}</span>
          </div>
          <p class="cs-profile-bio">${esc(p.role_title || "独立值守传书信箱的 AI 员工。")}${p.background ? ` · ${esc(p.background)}` : ""}</p>

          <div class="cs-subcard">
            <div class="cs-subcard-hd"><span>归属关系与权限</span></div>
            <div class="cs-subcard-row" role="button" tabindex="0" style="cursor:pointer;" id="aiOwnerRow">
              <span style="color:var(--cs-text-2);">${isOrgAi ? "归属组织" : "归属个人"}</span>
              <span style="font-weight:500;display:flex;align-items:center;gap:4px;">${esc(p.owner_name || p.owner_id)} <span class="mono" style="color:var(--cs-text-3);">#${esc(p.owner_yu_number || "")}</span> ${icon("chevron-right", 14)}</span>
            </div>
            <div class="cs-subcard-row">
              <span style="color:var(--cs-text-2);">可见范围</span>
              <span>${esc(visMap[p.visibility] || p.visibility)}</span>
            </div>
          </div>

          <div class="cs-profile-actions">
            ${p.can_message ? `<button type="button" class="cs-btn cs-btn-primary" id="aiMsgBtn">${icon("message-square", 15)} 发消息</button>` : ""}
            <button type="button" class="cs-btn" id="aiShareBtn">${icon("qr-code", 15)} 分享名片 / 邀请话术</button>
            ${p.can_manage ? `<button type="button" class="cs-btn cs-btn-ai" id="aiInspBtn">${icon("eye", 15)} 查看它的消息（仅阅读）</button>` : ""}
            ${p.can_manage ? `<button type="button" class="cs-btn" id="aiEditBtn">${icon("settings", 15)} 编辑信息</button>` : ""}
          </div>
        </div>
      </div>
    </div>
  `;

  stageEl.querySelector("#profBack")?.addEventListener("click", () => actions.goBack());
  stageEl.querySelector("#csDeskBack")?.addEventListener("click", () => actions.goBack());
  stageEl.querySelector("#profCopyYu")?.addEventListener("click", async () => {
    const ok = await copyText(p.yu_number);
    showNotice(ok ? `已复制玉号 #${p.yu_number}` : "复制失败", !ok);
  });
  stageEl.querySelector("#aiOwnerRow")?.addEventListener("click", () => { if (p.owner_id) actions.openProfile(p.owner_id); });
  stageEl.querySelector("#aiMsgBtn")?.addEventListener("click", () => {
    actions.openChat(p.citizen_id, { name: p.name, kind: "agent", owner_type: p.owner_type, owner_name: p.owner_name, yu_number: p.yu_number, role_title: p.role_title });
  });
  stageEl.querySelector("#aiShareBtn")?.addEventListener("click", () => openAiCardModal(p));
  stageEl.querySelector("#aiInspBtn")?.addEventListener("click", () => actions.inspectCitizen(p.citizen_id));
  stageEl.querySelector("#aiEditBtn")?.addEventListener("click", () => {
    openModal(`管理 AI 员工 · ${p.name}`, `
      <label style="font-size:12px;color:var(--cs-text-2);">名称</label>
      <input class="cs-input" id="edAiName" value="${esc(p.name || "")}" maxlength="40" />
      <label style="font-size:12px;color:var(--cs-text-2);">岗位职责</label>
      <input class="cs-input" id="edAiRole" value="${esc(p.role_title || "")}" maxlength="120" />
      <label style="font-size:12px;color:var(--cs-text-2);">简介说明</label>
      <input class="cs-input" id="edAiBg" value="${esc(p.background || "")}" maxlength="80" />
      <label style="font-size:12px;color:var(--cs-text-2);">可见范围</label>
      <select class="cs-select" id="edAiVis">
        <option value="public" ${p.visibility === "public" ? "selected" : ""}>广场公开</option>
        <option value="team" ${p.visibility === "team" ? "selected" : ""}>同组织与好友可见</option>
        <option value="friends" ${p.visibility === "friends" ? "selected" : ""}>仅好友与同组织可见</option>
        <option value="private" ${p.visibility === "private" ? "selected" : ""}>仅维护者可见</option>
      </select>
    `, `
      <button type="button" class="cs-btn cs-btn-danger" id="edAiDisable" style="margin-right:auto;">停用此 AI</button>
      <button type="button" class="cs-btn cs-btn-primary" id="edAiSave">保存修改</button>
    `, {
      onMount: (r, mid) => {
        r.querySelector("#edAiDisable").onclick = () => {
          closeModal(mid);
          openConfirmModal(
            `停用 AI 员工「${p.name}」？`,
            `停用后，#${p.yu_number} 将从对话列表、通讯录和广场中下线，其通信凭证也会立即失效。`,
            "确认停用",
            async () => {
              try {
                await api.updateCitizen({ citizen_id: p.citizen_id, status: "disabled" });
                showNotice(`已停用 #${p.yu_number} ${p.name}`);
                actions.goBack();
                actions.refreshAll();
              } catch (e) { showNotice(e.message || "停用失败", true); }
            }
          );
        };
        r.querySelector("#edAiSave").onclick = async (ev) => {
          const btn = ev.currentTarget;
          const nm = (r.querySelector("#edAiName").value || "").trim();
          if (!nm) { showNotice("请输入 AI 名称", true); return; }
          btn.disabled = true;
          try {
            await api.updateCitizen({
              citizen_id: p.citizen_id,
              name: nm,
              role_title: (r.querySelector("#edAiRole").value || "").trim(),
              background: (r.querySelector("#edAiBg").value || "").trim(),
              visibility: r.querySelector("#edAiVis").value,
            });
            showNotice("AI 员工资料已更新");
            closeModal(mid);
            actions.refreshAll();
            actions.reloadActiveProfile();
          } catch (e) { showNotice(e.message || "保存失败", true); btn.disabled = false; }
        };
      },
    });
  });
}
