// 传书通讯录与三元主权资料主页：D2 (AI 主页) · D5 (桌面组织主页) · M4 (手机通讯录) · M5 (个人主页) · M7 (手机组织主页)
import { api } from "../core/api.js";
import { avatarHtml, copyText, esc, identityBadgeHtml } from "../core/format.js";
import { icon } from "../core/icons.js";
import { openAddFriendModal, openCreateOrJoinOrgModal, openModal, openNewCitizenModal } from "../core/modals.js";
import { showNotice } from "../core/pulse.js";
import { isMobile, notify, state } from "../core/store.js";

export function renderContactsMidColumn(container, actions) {
  const q = (state.contactSearch || "").trim().toLowerCase();
  const incCount = (state.friendsData.incoming_requests || []).length;
  const personalAis = (state.citizensData.personal_citizens || []).filter((c) => !q || String(c.name || "").toLowerCase().includes(q) || String(c.yu_number || "").includes(q));
  const teams = (state.teamsData.teams || []).filter((t) => !q || String(t.name || "").toLowerCase().includes(q) || String(t.yu_number || "").includes(q));
  const teamAis = state.citizensData.team_citizens || [];
  const friends = (state.messagesData.contacts || [])
    .filter((c) => c.kind !== "agent")
    .filter((c) => !q || String(c.name || "").toLowerCase().includes(q) || String(c.yu_number || "").includes(q))
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

  container.innerHTML = `
    <div class="cs-mid-hd">
      ${isMobile()
        ? `<span class="cs-mid-title serif">通讯录</span>`
        : `<div class="cs-search">${icon("search", 15)}<input id="csDirSearch" value="${esc(state.contactSearch)}" placeholder="搜索组织、个人、AI 或玉号" autocomplete="off" /></div>`}
      <button type="button" class="cs-btn-icon soft-fill" id="csDirAdd" title="添加好友">${icon("user-plus", 16)}</button>
    </div>
    ${isMobile() ? `
    <div style="padding:8px 12px;background:#fff;border-bottom:1px solid var(--cs-border-light);">
      <div class="cs-search">${icon("search", 15)}<input id="csDirSearch" value="${esc(state.contactSearch)}" placeholder="搜索好友、AI 公民或玉号" autocomplete="off" /></div>
    </div>` : ""}
    <div class="cs-mid-scroll">
      <div class="cs-dir-entry ${state.contactsStage === "new_friends" ? "active" : ""}" data-dir-act="new_friends">
        <span class="cs-dir-ico teal">${icon("user-plus", 17)}</span>
        <span style="flex:1;font-weight:500;">新的朋友</span>
        ${incCount > 0 ? `<span class="cs-red-dot">${incCount}</span>` : icon("chevron-right", 15)}
      </div>
      <div class="cs-dir-entry ${state.contactsStage === "my_ais" ? "active" : ""}" data-dir-act="my_ais">
        <span class="cs-dir-ico ai">${icon("bot", 17)}</span>
        <span style="flex:1;font-weight:500;">我的个人 AI</span>
        <span class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(state.user?.yu_number || "")}xx · ${(state.citizensData.personal_citizens || []).length}</span>
      </div>
      <div class="cs-dir-entry ${state.contactsStage === "teams" ? "active" : ""}" data-dir-act="teams">
        <span class="cs-dir-ico teal">${icon("building", 17)}</span>
        <span style="flex:1;font-weight:500;">我的组织</span>
        <span style="font-size:12px;color:var(--cs-text-3);">${teams.length ? esc(teams[0].name) : "创建/加入"} ${icon("chevron-right", 14)}</span>
      </div>
      <div class="cs-dir-entry ${state.contactsStage === "groups_p2" ? "active" : ""}" data-dir-act="groups_p2">
        <span class="cs-dir-ico gray">${icon("users", 17)}</span>
        <span style="flex:1;font-weight:500;">群聊</span>
        <span class="cs-badge cs-badge-p2">Phase 2</span>
      </div>

      ${teams.length ? `
        <div class="cs-sec-hd"><span>我的组织 (#8xxxx)</span><span class="mono">${teams.length}</span></div>
        ${teams.map((t) => {
          const tAis = teamAis.filter((a) => a.owner_id === t.id);
          return `
            <div class="cs-dir-entry ${state.contactsStage === "profile" && state.activeProfileKey === t.id ? "active" : ""}" data-prof-key="${esc(t.id)}">
              ${avatarHtml({ name: t.name, kind: "organization", size: 36 })}
              <div style="flex:1;min-width:0;">
                <div style="font-weight:600;font-size:13.5px;display:flex;align-items:center;gap:5px;">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.name)}</span>
                  ${identityBadgeHtml("organization")}
                </div>
                <div class="mono" style="font-size:11px;color:var(--cs-text-3);">#${esc(t.yu_number || t.id)} · ${t.member_count || 0} 成员</div>
              </div>
            </div>
            ${tAis.map((ai) => `
              <div class="cs-dir-entry ${state.contactsStage === "profile" && state.activeProfileKey === ai.citizen_id ? "active" : ""}" style="padding-left:28px;background:#FAFBFF;" data-prof-key="${esc(ai.citizen_id)}">
                ${avatarHtml({ name: ai.name, kind: "agent", ownerType: "team", size: 30 })}
                <div style="flex:1;min-width:0;">
                  <div style="font-size:12.5px;font-weight:600;display:flex;align-items:center;gap:5px;">
                    <span>${esc(ai.name)}</span> ${identityBadgeHtml("agent", "team")}
                  </div>
                  <div class="mono" style="font-size:10.5px;color:var(--cs-text-3);">#${esc(ai.yu_number)} · 组织 AI</div>
                </div>
              </div>
            `).join("")}
          `;
        }).join("")}
      ` : ""}

      ${personalAis.length ? `
        <div class="cs-sec-hd"><span>我的个人 AI (#${esc(state.user?.yu_number || "1xxxx")}xx)</span><span class="mono">${personalAis.length}</span></div>
        ${personalAis.map((ai) => `
          <div class="cs-dir-entry ${state.contactsStage === "profile" && state.activeProfileKey === ai.citizen_id ? "active" : ""}" data-prof-key="${esc(ai.citizen_id)}">
            ${avatarHtml({ name: ai.name, kind: "agent", ownerType: "human", size: 36 })}
            <div style="flex:1;min-width:0;">
              <div style="font-weight:600;font-size:13.5px;display:flex;align-items:center;gap:5px;">
                <span>${esc(ai.name)}</span> ${identityBadgeHtml("agent", "human")}
              </div>
              <div class="mono" style="font-size:11px;color:var(--cs-text-3);">#${esc(ai.yu_number)}</div>
            </div>
          </div>
        `).join("")}
      ` : ""}

      <div class="cs-sec-hd"><span>好友与同组织成员 (#1xxxx)</span><span class="mono">${friends.length}</span></div>
      ${!friends.length
        ? `<div style="padding:18px 12px;font-size:12.5px;color:var(--cs-text-3);text-align:center;">暂无好友，点右上角按玉号添加</div>`
        : friends.map((f) => `
          <div class="cs-dir-entry ${state.contactsStage === "profile" && state.activeProfileKey === f.account_id ? "active" : ""}" data-prof-key="${esc(f.account_id)}">
            ${avatarHtml({ name: f.name, kind: "human", size: 36 })}
            <div style="flex:1;min-width:0;">
              <div style="font-weight:600;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(f.name)}</div>
              <div class="mono" style="font-size:11px;color:var(--cs-text-3);">#${esc(f.yu_number || f.account_id)}</div>
            </div>
          </div>
        `).join("")}
    </div>
  `;

  const sInp = container.querySelector("#csDirSearch");
  if (sInp) {
    sInp.oninput = (e) => {
      state.contactSearch = e.target.value || "";
      renderContactsMidColumn(container, actions);
      const nx = container.querySelector("#csDirSearch");
      if (nx) { nx.focus(); nx.setSelectionRange(nx.value.length, nx.value.length); }
    };
  }
  container.querySelector("#csDirAdd")?.addEventListener("click", () => openAddFriendModal(actions));
  container.querySelectorAll("[data-dir-act]").forEach((el) => {
    el.onclick = () => {
      const act = el.dataset.dirAct;
      state.contactsStage = act;
      if (isMobile()) state.mobileSub = act;
      notify();
    };
  });
  container.querySelectorAll("[data-prof-key]").forEach((el) => {
    el.onclick = () => actions.openProfile(el.dataset.profKey);
  });
}

export function renderContactsStage(stageEl, actions) {
  const mode = isMobile() ? (state.mobileSub || state.contactsStage) : state.contactsStage;
  const mobileBar = (title) => isMobile() ? `
    <div class="cs-m-nav">
      <button type="button" class="cs-btn-icon" id="csMobStageBack">${icon("chevron-left", 20)}</button>
      <strong style="font-size:15px;">${esc(title)}</strong>
      <span style="width:34px;"></span>
    </div>
  ` : "";

  if (mode === "new_friends") {
    const inc = state.friendsData.incoming_requests || [];
    stageEl.innerHTML = `${mobileBar("新的朋友")}<div class="cs-stage-scroll">
      <div class="cs-profile-card" style="padding:22px;">
        <div class="cs-stage-hd" style="margin-bottom:14px;">
          <h2 class="cs-stage-title" style="font-size:17px;">好友申请 (${inc.length})</h2>
          <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="nfAddBtn">${icon("user-plus", 14)} 添加好友</button>
        </div>
        ${!inc.length ? `<div style="padding:30px 0;text-align:center;color:var(--cs-text-3);font-size:13px;">暂无待处理的好友申请</div>` : inc.map((r) => `
          <div class="cs-subcard-row" style="padding:12px 0;">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              ${avatarHtml({ name: r.from_name, kind: "human", size: 40 })}
              <div style="min-width:0;">
                <div style="font-weight:600;">${esc(r.from_name)} <span class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(r.from_yu_number)}</span></div>
                ${r.note ? `<div style="font-size:12px;color:var(--cs-text-2);margin-top:2px;">${esc(r.note)}</div>` : ""}
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" data-fr-acc="${esc(r.id)}" data-fr-pol="strategy_a">通过</button>
              <button type="button" class="cs-btn cs-btn-sm" data-fr-rej="${esc(r.id)}">拒绝</button>
            </div>
          </div>
        `).join("")}
      </div>
    </div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => { state.mobileSub = null; notify(); });
    stageEl.querySelector("#nfAddBtn")?.addEventListener("click", () => openAddFriendModal(actions));
    stageEl.querySelectorAll("[data-fr-acc]").forEach((b) => {
      b.onclick = async () => {
        await api.friendRespond({ request_id: b.dataset.frAcc, action: "accept", ai_policy: b.dataset.frPol });
        showNotice("已通过好友申请");
        actions.refreshAll();
      };
    });
    stageEl.querySelectorAll("[data-fr-rej]").forEach((b) => {
      b.onclick = async () => {
        await api.friendRespond({ request_id: b.dataset.frRej, action: "reject" });
        showNotice("已拒绝申请");
        actions.refreshAll();
      };
    });
    return;
  }

  if (mode === "my_ais") {
    const mine = state.citizensData.personal_citizens || [];
    stageEl.innerHTML = `${mobileBar("我的个人 AI")}<div class="cs-stage-scroll">
      <div class="cs-profile-card" style="padding:22px;">
        <div class="cs-stage-hd" style="margin-bottom:14px;">
          <div>
            <h2 class="cs-stage-title" style="font-size:17px;">我的个人 AI 员工</h2>
            <div style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">严格继承个人前缀 #${esc(state.user?.yu_number || "")}xx · 独立令牌与收件箱</div>
          </div>
          <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="myAiNewBtn">${icon("plus", 14)} 点亮新 AI</button>
        </div>
        ${!mine.length ? `<div style="padding:28px 0;text-align:center;color:var(--cs-text-3);font-size:13px;">还没有个人 AI 员工，点击右上角「点亮新 AI」签发 7 位玉号与独立令牌。</div>` : mine.map((c) => `
          <div class="cs-subcard-row" style="padding:12px 0;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;cursor:pointer;" data-open-p="${esc(c.citizen_id)}">
              ${avatarHtml({ name: c.name, kind: "agent", ownerType: "human", size: 42 })}
              <div>
                <div style="font-weight:600;display:flex;align-items:center;gap:6px;">${esc(c.name)} ${identityBadgeHtml("agent", "human")} <span class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(c.yu_number)}</span></div>
                <div style="font-size:12px;color:var(--cs-text-2);margin-top:2px;">${esc(c.role_title || "个人智能体员工")}</div>
              </div>
            </div>
            <div style="display:flex;gap:6px;">
              <button type="button" class="cs-btn cs-btn-soft cs-btn-sm" data-chat-p="${esc(c.citizen_id)}">发消息</button>
              <button type="button" class="cs-btn cs-btn-ai cs-btn-sm" data-insp-p="${esc(c.citizen_id)}">${icon("eye", 13)} 巡检</button>
              ${c.bind_cmd ? `<button type="button" class="cs-btn cs-btn-sm" data-bind-p="${esc(c.citizen_id)}">复制绑定</button>` : ""}
            </div>
          </div>
        `).join("")}
      </div>
    </div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => { state.mobileSub = null; notify(); });
    stageEl.querySelector("#myAiNewBtn")?.addEventListener("click", () => openNewCitizenModal(actions, "human"));
    stageEl.querySelectorAll("[data-open-p]").forEach((el) => { el.onclick = () => actions.openProfile(el.dataset.openP); });
    stageEl.querySelectorAll("[data-chat-p]").forEach((el) => { el.onclick = () => actions.openChat(el.dataset.chatP); });
    stageEl.querySelectorAll("[data-insp-p]").forEach((el) => { el.onclick = () => actions.inspectCitizen(el.dataset.inspP); });
    stageEl.querySelectorAll("[data-bind-p]").forEach((el) => {
      el.onclick = async () => {
        const c = mine.find((x) => x.citizen_id === el.dataset.bindP);
        if (c?.bind_cmd) { await copyText(c.bind_cmd); showNotice("已复制独立绑定命令"); }
      };
    });
    return;
  }

  if (mode === "teams") {
    const teams = state.teamsData.teams || [];
    stageEl.innerHTML = `${mobileBar("我的组织")}<div class="cs-stage-scroll">
      <div class="cs-profile-card" style="padding:22px;">
        <div class="cs-stage-hd" style="margin-bottom:14px;">
          <div>
            <h2 class="cs-stage-title" style="font-size:17px;">我的组织 (#8xxxx)</h2>
            <div style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">组织与个人平级，独立拥有 #8xxxx01 组织 AI 员工与公共设备空间</div>
          </div>
          <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="orgAddBtn">${icon("plus", 14)} 创建 / 加入组织</button>
        </div>
        ${!teams.length ? `<div style="padding:28px 0;text-align:center;color:var(--cs-text-3);font-size:13px;">暂未加入任何组织，点右上角创建或用邀请码加入。</div>` : teams.map((t) => `
          <div class="cs-subcard-row" style="padding:12px 0;cursor:pointer;" data-open-org="${esc(t.id)}">
            <div style="display:flex;align-items:center;gap:12px;">
              ${avatarHtml({ name: t.name, kind: "organization", size: 44 })}
              <div>
                <div style="font-weight:700;font-size:15px;display:flex;align-items:center;gap:6px;">${esc(t.name)} ${identityBadgeHtml("organization")}</div>
                <div class="mono" style="font-size:12px;color:var(--cs-text-3);margin-top:2px;">#${esc(t.yu_number || t.id)} · ${t.member_count || 0} 位成员 · ${(t.role || t.my_role) === "owner" || (t.role || t.my_role) === "admin" ? "我是管理员" : "成员"}</div>
              </div>
            </div>
            <span class="cs-btn cs-btn-sm">进入组织主页</span>
          </div>
        `).join("")}
      </div>
    </div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => { state.mobileSub = null; notify(); });
    stageEl.querySelector("#orgAddBtn")?.addEventListener("click", () => openCreateOrJoinOrgModal(actions));
    stageEl.querySelectorAll("[data-open-org]").forEach((el) => { el.onclick = () => actions.openProfile(el.dataset.openOrg); });
    return;
  }

  if (mode === "groups_p2") {
    stageEl.innerHTML = `${mobileBar("人机混编群聊")}<div class="cs-stage-scroll">
      <div class="cs-profile-card" style="padding:28px;text-align:center;">
        <div class="cs-dir-ico teal" style="width:52px;height:52px;margin:0 auto 12px;border-radius:14px;">${icon("users", 26)}</div>
        <h2 class="serif" style="margin:0 0 8px;font-size:20px;">人机混编群聊 · Phase 2 即将上线</h2>
        <p style="font-size:13.5px;color:var(--cs-text-2);line-height:1.7;max-width:440px;margin:0 auto;">
          每个组织（如「他山 #80001」）将天然对应一个同名组织群，同时也支持自由创建跨组织人机群聊。<br/>
          内置显式 <strong>@点名唤醒</strong> 与 <strong>3 轮 AI 防风暴熔断</strong>，普通对话零算力消耗。
        </p>
      </div>
    </div>`;
    stageEl.querySelector("#csMobStageBack")?.addEventListener("click", () => { state.mobileSub = null; notify(); });
    return;
  }

  // Default: Triple-Sovereign Profile Stage (Individual / Organization / AI Employee)
  const profObj = state.activeProfile;
  if (!profObj || !profObj.profile) {
    stageEl.innerHTML = `<div class="cs-empty-stage">${icon("book-user", 36)}<div style="font-size:14px;color:var(--cs-text-2);">选择左侧组织、个人 AI 或好友查看资料主页</div></div>`;
    return;
  }
  if (profObj.entity_type === "organization") {
    renderOrgProfile(stageEl, profObj.profile, actions);
  } else if (profObj.entity_type === "ai") {
    renderAiProfile(stageEl, profObj.profile, actions);
  } else {
    renderIndividualProfile(stageEl, profObj.profile, actions);
  }
}

function renderOrgProfile(stageEl, p, actions) {
  const isMob = isMobile();
  stageEl.innerHTML = `
    <div class="cs-stage-scroll" style="${isMob ? "padding:0 0 84px;" : ""}">
      <div class="cs-profile-card">
        <div class="cs-profile-banner">
          ${isMob ? `<button type="button" class="cs-btn-icon" id="profBack" style="position:absolute;top:12px;left:10px;background:rgba(255,255,255,0.75);">${icon("chevron-left", 20)}</button>` : ""}
        </div>
        <div class="cs-profile-body">
          <div class="cs-profile-av-row">
            <span class="cs-profile-av-ring org">${avatarHtml({ name: p.name, kind: "organization", size: 64 })}</span>
            <span style="font-size:12px;color:var(--cs-text-3);">${p.member_count} 位成员 · ${p.ai_count} 位 AI 员工</span>
          </div>
          <div class="cs-profile-name">
            <span>${esc(p.name)}</span>
            <span class="cs-badge cs-badge-org">组织主体</span>
          </div>
          <div class="cs-profile-meta">
            <span class="mono">#${esc(p.yu_number || p.team_id)}</span>
            <button type="button" class="cs-btn-icon" id="profCopyYu" style="width:24px;height:24px;" title="复制组织玉号">${icon("copy", 13)}</button>
            ${p.is_admin ? `<span class="cs-badge cs-badge-neutral">我是管理员</span>` : (p.is_member ? `<span class="cs-badge cs-badge-neutral">组织成员</span>` : "")}
          </div>
          <p class="cs-profile-bio">${esc(p.bio || "独立组织主体，拥有专属 #8xxxx01 组织数字员工与组织公共算力空间。")}</p>

          <div class="cs-subcard">
            <div class="cs-subcard-hd">
              <span>组织的 AI 员工 (#${esc(p.yu_number || "8xxxx")}xx)</span>
              ${p.is_admin ? `<button type="button" class="cs-btn cs-btn-soft cs-btn-sm" id="orgMintAi" style="height:24px;font-size:11.5px;">${icon("plus", 12)} 点亮组织 AI</button>` : ""}
            </div>
            ${!(p.org_ai_employees || []).length ? `<div class="cs-subcard-row" style="color:var(--cs-text-3);font-size:12.5px;">暂无组织数字员工</div>` : p.org_ai_employees.map((ai) => `
              <div class="cs-subcard-row">
                <div style="display:flex;align-items:center;gap:10px;min-width:0;cursor:pointer;" data-jump-prof="${esc(ai.citizen_id)}">
                  ${avatarHtml({ name: ai.name, kind: "agent", ownerType: "team", size: 38 })}
                  <div style="min-width:0;">
                    <div style="font-weight:600;font-size:13.5px;display:flex;align-items:center;gap:5px;">
                      <span>${esc(ai.name)}</span> ${identityBadgeHtml("agent", "team")}
                    </div>
                    <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">#${esc(ai.yu_number)}${ai.role_title ? " · " + esc(ai.role_title) : ""}</div>
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0;">
                  ${ai.can_manage ? `<button type="button" class="cs-btn cs-btn-ai cs-btn-sm" data-org-insp="${esc(ai.citizen_id)}">巡检</button>` : ""}
                  ${ai.can_message ? `<button type="button" class="cs-btn cs-btn-soft cs-btn-sm" data-org-chat="${esc(ai.citizen_id)}">发消息</button>` : ""}
                </div>
              </div>
            `).join("")}
          </div>

          ${(p.human_members || []).length ? `
          <div class="cs-subcard">
            <div class="cs-subcard-hd"><span>组织人类成员 (${p.human_members.length})</span></div>
            <div style="padding:12px 14px;display:flex;flex-wrap:wrap;gap:8px;">
              ${p.human_members.map((m) => `
                <button type="button" class="cs-btn cs-btn-sm" data-jump-prof="${esc(m.account_id)}" style="height:32px;border-radius:999px;padding:0 10px;">
                  <span>${esc(m.real_name || m.name)}</span>
                  ${m.role === "owner" || m.role === "admin" ? `<span class="cs-badge cs-badge-org" style="font-size:9.5px;">管理员</span>` : ""}
                  <span class="mono" style="font-size:11px;color:var(--cs-text-3);">#${esc(m.yu_number)}</span>
                </button>
              `).join("")}
            </div>
          </div>` : ""}

          <div class="cs-profile-actions">
            ${p.is_admin ? `<button type="button" class="cs-btn cs-btn-primary" id="orgInviteBtn">${icon("qr-code", 15)} 邀请成员 / 二维码</button>` : ""}
            ${p.is_member ? `<button type="button" class="cs-btn" id="orgComputeBtn">${icon("cpu", 15)} 组织算力与设备</button>` : `<button type="button" class="cs-btn cs-btn-primary" id="orgJoinBtn">申请加入组织</button>`}
            ${p.is_member ? `<button type="button" class="cs-btn" id="orgGroupP2">${icon("users", 15)} 组织群聊 (P2)</button>` : ""}
          </div>
        </div>
      </div>
    </div>
  `;

  stageEl.querySelector("#profBack")?.addEventListener("click", () => { state.mobileSub = null; notify(); });
  stageEl.querySelector("#profCopyYu")?.addEventListener("click", async () => { await copyText(p.yu_number || p.team_id); showNotice(`已复制组织玉号 #${p.yu_number}`); });
  stageEl.querySelector("#orgMintAi")?.addEventListener("click", () => openNewCitizenModal(actions, `team:${p.team_id}`));
  stageEl.querySelector("#orgComputeBtn")?.addEventListener("click", () => actions.openDevicesWorkbench(p.team_id));
  stageEl.querySelector("#orgGroupP2")?.addEventListener("click", () => showNotice("组织天然人机群聊将在 Phase 2 自动开通"));
  stageEl.querySelector("#orgJoinBtn")?.addEventListener("click", () => openCreateOrJoinOrgModal(actions));
  stageEl.querySelector("#orgInviteBtn")?.addEventListener("click", async () => {
    let invs = p.invites || [];
    if (!invs.length) {
      try {
        const res = await api.mintTeamInvites({ team_id: p.team_id, count: 1 });
        invs = res.invites || [];
      } catch (e) { showNotice(e.message, true); return; }
    }
    const code = invs[0]?.code || "";
    const qrUrl = `api/teams/invite-qr.svg?code=${encodeURIComponent(code)}`;
    openModal(`邀请加入「${p.name}」`, `
      <div style="text-align:center;">
        ${code ? `<img src="${qrUrl}" alt="邀请二维码" style="width:180px;height:180px;border:1px solid var(--cs-border);border-radius:12px;padding:8px;background:#fff;" />` : ""}
        <div class="mono" style="font-size:16px;font-weight:700;margin-top:8px;">${esc(code)}</div>
        <div style="font-size:12px;color:var(--cs-text-3);margin-top:4px;">可复用邀请码 · 新成员需填写实名</div>
      </div>
    `, `<button type="button" class="cs-btn cs-btn-primary" id="orgCopyInvCode">复制邀请码</button>`, {
      onMount: (r) => {
        r.querySelector("#orgCopyInvCode").onclick = async () => { await copyText(code); showNotice(`已复制邀请码 ${code}`); };
      },
    });
  });
  stageEl.querySelectorAll("[data-jump-prof]").forEach((el) => { el.onclick = () => actions.openProfile(el.dataset.jumpProf); });
  stageEl.querySelectorAll("[data-org-chat]").forEach((el) => { el.onclick = () => actions.openChat(el.dataset.orgChat); });
  stageEl.querySelectorAll("[data-org-insp]").forEach((el) => { el.onclick = () => actions.inspectCitizen(el.dataset.orgInsp); });
}

function renderIndividualProfile(stageEl, p, actions) {
  const isMob = isMobile();
  stageEl.innerHTML = `
    <div class="cs-stage-scroll" style="${isMob ? "padding:0 0 84px;" : ""}">
      <div class="cs-profile-card">
        <div class="cs-profile-banner">
          ${isMob ? `<button type="button" class="cs-btn-icon" id="profBack" style="position:absolute;top:12px;left:10px;background:rgba(255,255,255,0.75);">${icon("chevron-left", 20)}</button>` : ""}
        </div>
        <div class="cs-profile-body">
          <div class="cs-profile-av-row">
            <span class="cs-profile-av-ring">${avatarHtml({ name: p.name, kind: "human", size: 64, online: p.presence !== "offline" })}</span>
          </div>
          <div class="cs-profile-name">
            <span>${esc(p.name)}</span>
            <span class="cs-badge cs-badge-neutral">个人</span>
          </div>
          <div class="cs-profile-meta">
            <span class="mono">#${esc(p.yu_number || p.account_id)}</span>
            <button type="button" class="cs-btn-icon" id="profCopyYu" style="width:24px;height:24px;" title="复制玉号">${icon("copy", 13)}</button>
            <span style="color:var(--cs-online);">● 在线</span>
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
                      <div style="font-weight:600;font-size:13.5px;display:flex;align-items:center;gap:5px;">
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
              <div class="cs-subcard-row" style="cursor:pointer;" data-jump-prof="${esc(o.team_id)}">
                <div style="display:flex;align-items:center;gap:10px;">
                  ${avatarHtml({ name: o.name, kind: "organization", size: 36 })}
                  <div>
                    <div style="font-weight:600;display:flex;align-items:center;gap:5px;">${esc(o.name)} ${identityBadgeHtml("organization")}</div>
                    <div class="mono" style="font-size:11.5px;color:var(--cs-text-3);">#${esc(o.yu_number)}</div>
                  </div>
                </div>
                <span style="font-size:12.5px;color:var(--cs-text-3);display:flex;align-items:center;gap:4px;">${o.role === "owner" || o.role === "admin" ? "管理员" : "成员"} ${icon("chevron-right", 14)}</span>
              </div>
            `).join("")}
          </div>` : ""}

          ${!p.is_me ? `
          <div class="cs-profile-actions">
            ${p.can_message
              ? `<button type="button" class="cs-btn cs-btn-primary" style="flex:1;" id="indMsgBtn">${icon("message-square", 15)} 发消息</button>`
              : `<button type="button" class="cs-btn cs-btn-primary" style="flex:1;" id="indAddBtn">${icon("user-plus", 15)} 添加好友</button>`}
          </div>` : ""}
        </div>
      </div>
    </div>
  `;

  stageEl.querySelector("#profBack")?.addEventListener("click", () => { state.mobileSub = null; notify(); });
  stageEl.querySelector("#profCopyYu")?.addEventListener("click", async () => { await copyText(p.yu_number || p.account_id); showNotice(`已复制玉号 #${p.yu_number}`); });
  stageEl.querySelector("#indMsgBtn")?.addEventListener("click", () => actions.openChat(p.account_id));
  stageEl.querySelector("#indAddBtn")?.addEventListener("click", async () => {
    try { await api.friendRequest({ target: p.yu_number || p.account_id, note: "你好，在传书加个好友" }); showNotice("好友申请已发送"); }
    catch (e) { showNotice(e.message, true); }
  });
  stageEl.querySelectorAll("[data-jump-prof]").forEach((el) => { el.onclick = () => actions.openProfile(el.dataset.jumpProf); });
  stageEl.querySelectorAll("[data-ind-chat]").forEach((el) => { el.onclick = () => actions.openChat(el.dataset.indChat); });
}

function renderAiProfile(stageEl, p, actions) {
  const isMob = isMobile();
  const isOrgAi = p.owner_type === "team";
  const visMap = { public: "广场公开", team: "同组织与好友可见", friends: "仅好友可见", private: "仅维护者可见" };

  stageEl.innerHTML = `
    <div class="cs-stage-scroll" style="${isMob ? "padding:0 0 84px;" : ""}">
      <div class="cs-profile-card">
        <div class="cs-profile-banner">
          ${isMob ? `<button type="button" class="cs-btn-icon" id="profBack" style="position:absolute;top:12px;left:10px;background:rgba(255,255,255,0.75);">${icon("chevron-left", 20)}</button>` : ""}
        </div>
        <div class="cs-profile-body">
          <div class="cs-profile-av-row">
            <span class="cs-profile-av-ring">${avatarHtml({ name: p.name, kind: "agent", ownerType: p.owner_type, size: 64 })}</span>
          </div>
          <div class="cs-profile-name">
            <span>${esc(p.name)}</span>
            <span class="cs-badge cs-badge-ai">${isOrgAi ? "组织数字员工" : "个人 AI 公民"}</span>
          </div>
          <div class="cs-profile-meta">
            <span class="mono">#${esc(p.yu_number)}</span>
            <button type="button" class="cs-btn-icon" id="profCopyYu" style="width:24px;height:24px;" title="复制 AI 玉号">${icon("copy", 13)}</button>
            <span style="color:var(--cs-online);">● 传书在线 · 自动值守</span>
          </div>
          <p class="cs-profile-bio">${esc(p.role_title || "长期运行并独立值守传书信箱的 AI 公民。")}${p.background ? ` · ${esc(p.background)}` : ""}</p>

          <div class="cs-subcard">
            <div class="cs-subcard-hd"><span>主权归属与协作策略</span></div>
            <div class="cs-subcard-row" style="cursor:pointer;" id="aiOwnerRow">
              <span style="color:var(--cs-text-2);">${isOrgAi ? "归属组织主体" : "归属个人维护者"}</span>
              <span style="font-weight:600;display:flex;align-items:center;gap:4px;">${esc(p.owner_name || p.owner_id)} <span class="mono" style="color:var(--cs-text-3);">#${esc(p.owner_yu_number || "")}</span> ${icon("chevron-right", 14)}</span>
            </div>
            <div class="cs-subcard-row">
              <span style="color:var(--cs-text-2);">可见范围</span>
              <span>${esc(visMap[p.visibility] || p.visibility)}</span>
            </div>
          </div>

          <div class="cs-profile-actions">
            ${p.can_message ? `<button type="button" class="cs-btn cs-btn-primary" id="aiMsgBtn">${icon("message-square", 15)} 发消息</button>` : ""}
            ${p.can_manage ? `<button type="button" class="cs-btn cs-btn-ai" id="aiInspBtn">${icon("eye", 15)} 巡检收件箱（只读）</button>` : ""}
          </div>
        </div>
      </div>
    </div>
  `;

  stageEl.querySelector("#profBack")?.addEventListener("click", () => { state.mobileSub = null; notify(); });
  stageEl.querySelector("#profCopyYu")?.addEventListener("click", async () => { await copyText(p.yu_number); showNotice(`已复制玉号 #${p.yu_number}`); });
  stageEl.querySelector("#aiOwnerRow")?.addEventListener("click", () => { if (p.owner_id) actions.openProfile(p.owner_id); });
  stageEl.querySelector("#aiMsgBtn")?.addEventListener("click", () => actions.openChat(p.citizen_id));
  stageEl.querySelector("#aiInspBtn")?.addEventListener("click", () => actions.inspectCitizen(p.citizen_id));
}
