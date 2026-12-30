// 传书「设备与算力」工作台（D4）· 手机「我」中心（M6）· 管理员控制台
// 修复：组织算力读取正确 summary.totals、不泄露成员0个人世界线、手机端支持全部多组织切换、管理员控制台真实设备列表与邀请码回显、全返回接 navStack
import { api } from "../core/api.js";
import { avatarHtml, copyText, esc, fmtNum } from "../core/format.js";
import { icon } from "../core/icons.js";
import { closeModal, openConfirmModal, openConnectDeviceModal, openModal, openMyCardModal, openSettingsModal } from "../core/modals.js";
import { openUpdateModal } from "./settings.js";
import { showNotice } from "../core/pulse.js";
import { isMobile, notify, state } from "../core/store.js";

function extractQuotaPct(quota) {
  if (!quota || typeof quota !== "object") return null;
  if (typeof quota.gemini_weekly_remaining_pct === "number") return quota.gemini_weekly_remaining_pct;
  if (typeof quota.weekly_remaining_pct === "number") return quota.weekly_remaining_pct;
  if (typeof quota.remaining_pct === "number") return quota.remaining_pct;
  const nums = [];
  for (const v of Object.values(quota)) {
    if (v && typeof v === "object") {
      if (typeof v.remaining_pct === "number") nums.push(v.remaining_pct);
      else if (typeof v.remaining === "number" && v.remaining <= 100) nums.push(v.remaining);
      else if (typeof v.remainingFraction === "number") nums.push(v.remainingFraction * 100);
    }
  }
  return nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
}

function renderWorldlineMini(activityRow) {
  const hs = String(activityRow?.human_slots || "").padEnd(96, "0").slice(0, 96);
  const as = String(activityRow?.ai_slots || "").padEnd(96, "0").slice(0, 96);
  const drawRow = (str, cls) => Array.from(str).map((c) => `<span class="cs-wl-slot ${c !== "0" ? cls : ""}"></span>`).join("");
  return `
    <div class="cs-wl-track"><span style="font-size:11.5px;color:var(--cs-text-2);">人交互</span><div class="cs-wl-slots">${drawRow(hs, "h")}</div></div>
    <div class="cs-wl-track"><span style="font-size:11.5px;color:var(--cs-text-2);">AI 执行</span><div class="cs-wl-slots">${drawRow(as, "a")}</div></div>
    <div class="mono" style="display:flex;justify-content:space-between;font-size:11px;color:var(--cs-text-3);margin-top:6px;padding-left:66px;">
      <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
    </div>
  `;
}

export function renderDevicesMidColumn(container, actions) {
  const u = state.user || {};
  const teams = state.teamsData.teams || [];
  // 若当前 devicesSpace 指向不属于用户的组织，安全回落到 personal
  if (state.devicesSpace !== "personal" && !teams.some((t) => t.id === state.devicesSpace)) {
    state.devicesSpace = "personal";
  }
  const isPersonal = state.devicesSpace === "personal";
  const dash = state.dashboardData || { accounts: [] };
  const myAcct = (dash.accounts || []).find((a) => a.account_id === u.account_id);
  const personalDevs = myAcct?.devices || [];
  const personalAis = state.citizensData.personal_citizens || [];
  const activeOrg = teams.find((t) => t.id === state.devicesSpace) || teams[0];
  const orgAis = activeOrg ? (state.citizensData.team_citizens || []).filter((c) => c.owner_id === activeOrg.id) : [];

  container.innerHTML = `
    <div class="cs-mid-hd" style="height:auto;padding:12px;">
      <div class="cs-seg light" style="width:100%;display:grid;grid-template-columns:1fr ${teams.length ? "1fr" : ""};">
        <button type="button" data-dspace="personal" class="${isPersonal ? "active" : ""}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          <div style="font-size:12.5px;overflow:hidden;text-overflow:ellipsis;">个人空间</div>
          <div class="mono" style="font-size:10.5px;opacity:0.72;">#${esc(u.yu_number || "")}</div>
        </button>
        ${teams.length ? `
          <button type="button" data-dspace="${esc(activeOrg.id)}" class="${!isPersonal ? "active" : ""}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            <div style="font-size:12.5px;overflow:hidden;text-overflow:ellipsis;">${esc(activeOrg.name)}</div>
            <div class="mono" style="font-size:10.5px;opacity:0.72;">#${esc(activeOrg.yu_number || "")}</div>
          </button>
        ` : ""}
      </div>
    </div>
    <div class="cs-mid-scroll" style="padding:10px 12px;display:flex;flex-direction:column;gap:10px;">
      ${isPersonal ? `
        <button type="button" class="cs-btn" id="csConnDevBtn" style="width:100%;">${icon("plus", 15)} 接入个人设备</button>
        <div style="font-size:11.5px;font-weight:500;color:var(--cs-text-3);margin-top:4px;">个人设备与个人 AI 员工</div>
        ${!personalDevs.length ? `<div style="font-size:12.5px;color:var(--cs-text-3);padding:8px 2px;">尚未接入个人设备</div>` : personalDevs.map((d) => `
          <div style="padding:9px 11px;border-radius:10px;background:var(--cs-bg-canvas);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:13px;font-weight:500;">
              <span style="display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${icon("laptop", 15)} ${esc(d.device_name || d.device_id)}</span>
              <span style="width:8px;height:8px;border-radius:50%;background:${d.online ? "var(--cs-online)" : "var(--cs-muted)"};flex-shrink:0;"></span>
            </div>
            <div style="font-size:11.5px;color:var(--cs-text-3);margin-top:2px;">${esc(d.platform || "Desktop")} · ${d.online ? "在线" : "离线"}</div>
          </div>
        `).join("")}
        ${personalAis.length ? `
          <div style="font-size:11.5px;font-weight:500;color:var(--cs-text-3);margin-top:6px;">我的个人 AI 员工</div>
          ${personalAis.map((ai) => `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:7px 10px;border-radius:9px;background:#FAFBFF;border:1px solid var(--cs-ai-bd);cursor:pointer;" data-dev-prof="${esc(ai.citizen_id)}">
              <span style="font-size:13px;font-weight:500;">${esc(ai.name)}</span>
              <span class="mono" style="font-size:11.5px;color:var(--cs-ai-fg);">#${esc(ai.yu_number)}</span>
            </div>
          `).join("")}
        ` : ""}
      ` : `
        ${teams.length > 1 ? `
          <select class="cs-select" id="csOrgSpaceSel" style="height:34px;padding:0 10px;font-size:13px;">
            ${teams.map((t) => `<option value="${esc(t.id)}" ${t.id === state.devicesSpace ? "selected" : ""}>${esc(t.name)} (#${esc(t.yu_number || "")})</option>`).join("")}
          </select>
        ` : ""}
        <div style="font-size:11.5px;font-weight:500;color:var(--cs-text-3);">组织数字员工 (#${esc(activeOrg?.yu_number || "8xxxx")}xx)</div>
        ${!orgAis.length ? `<div style="font-size:12.5px;color:var(--cs-text-3);">暂无组织数字员工</div>` : orgAis.map((ai) => `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-radius:10px;background:#FAFBFF;border:1px solid var(--cs-ai-bd);cursor:pointer;" data-dev-prof="${esc(ai.citizen_id)}">
            <span style="font-size:13px;font-weight:500;">${esc(ai.name)}</span>
            <span class="cs-badge cs-badge-ai">#${esc(ai.yu_number)}</span>
          </div>
        `).join("")}
      `}
    </div>
    ${isPersonal && teams.length ? `
      <div class="cs-mid-footer" id="csJumpOrgSpace">切换到「${esc(activeOrg.name)}」组织算力空间 ›</div>
    ` : ""}
  `;

  container.querySelectorAll("[data-dspace]").forEach((b) => {
    b.onclick = () => actions.switchDevicesSpace(b.dataset.dspace);
  });
  container.querySelector("#csJumpOrgSpace")?.addEventListener("click", () => actions.switchDevicesSpace(activeOrg.id));
  container.querySelector("#csOrgSpaceSel")?.addEventListener("change", (e) => actions.switchDevicesSpace(e.target.value));
  container.querySelector("#csConnDevBtn")?.addEventListener("click", () => openConnectDeviceModal(actions));
  container.querySelectorAll("[data-dev-prof]").forEach((el) => { el.onclick = () => actions.openProfile(el.dataset.devProf); });
}

export function renderDevicesStage(stageEl, actions) {
  const u = state.user || {};
  const teams = state.teamsData.teams || [];
  if (state.devicesSpace !== "personal" && !teams.some((t) => t.id === state.devicesSpace)) {
    state.devicesSpace = "personal";
  }
  const isPersonal = state.devicesSpace === "personal";
  const scope = state.devicesScope || "today";
  const dash = state.dashboardData || { accounts: [], summary: { totals: {} }, totals: {} };
  const activeOrg = teams.find((t) => t.id === state.devicesSpace);

  const myAcct = (dash.accounts || []).find((a) => a.account_id === u.account_id);
  const targetAccounts = isPersonal ? (myAcct ? [myAcct] : []) : (dash.accounts || []);
  const summaryTotals = dash.summary?.totals || dash.totals || {};
  const scopeBucket = isPersonal
    ? ((myAcct?.scopes || {})[scope] || {})
    : (summaryTotals[scope] || {});
  const totalTokens = Number(scopeBucket.input || 0) + Number(scopeBucket.output || 0);
  const onlineCount = targetAccounts.reduce((s, a) => s + Number(a.online_devices || 0), 0);
  const totalDevs = targetAccounts.reduce((s, a) => s + (a.devices?.length || 0), 0);
  const aiCount = isPersonal
    ? (state.citizensData.personal_citizens || []).length
    : (state.citizensData.team_citizens || []).filter((c) => c.owner_id === state.devicesSpace).length;
  // 组织空间绝不借用个人额度或个人世界线
  const quotaPct = isPersonal ? extractQuotaPct(myAcct?.quota) : null;
  const todayAct = isPersonal ? myAcct?.activity_today : null;

  stageEl.innerHTML = `
    ${isMobile() ? `
      <div class="cs-m-nav">
        <button type="button" class="cs-btn-icon" id="devMobBack" aria-label="返回">${icon("chevron-left", 20)}</button>
        <strong style="font-size:15px;">设备与算力</strong>
        <button type="button" class="cs-btn-icon" id="devMobAdd" aria-label="接入个人设备">${icon("plus", 18)}</button>
      </div>
    ` : ""}
    <div class="cs-stage-scroll">
      <div class="cs-stage-hd">
        <div>
          <h2 class="cs-stage-title">${isPersonal ? `个人设备与算力 · ${esc(u.display_name || "")} #${esc(u.yu_number || "")}` : `组织设备与算力 · ${esc(activeOrg?.name || "组织")} #${esc(activeOrg?.yu_number || "")}`}</h2>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          ${isMobile() && teams.length ? `
            <div class="cs-seg light" style="max-width:100%;overflow-x:auto;">
              <button type="button" data-ms="personal" class="${isPersonal ? "active" : ""}">个人</button>
              ${teams.map((t) => `<button type="button" data-ms="${esc(t.id)}" class="${state.devicesSpace === t.id ? "active" : ""}">${esc(t.name)}</button>`).join("")}
            </div>
          ` : ""}
          <div class="cs-seg" id="devScopeSeg">
            <button type="button" data-sc="today" class="${scope === "today" ? "active" : ""}">今日</button>
            <button type="button" data-sc="7d" class="${scope === "7d" ? "active" : ""}">7 天</button>
            <button type="button" data-sc="all" class="${scope === "all" ? "active" : ""}">全部</button>
          </div>
        </div>
      </div>

      <div class="cs-kpi-grid">
        <div class="cs-kpi"><div class="cs-kpi-lbl">${isPersonal ? "个人在线设备" : "组织在线设备"}</div><div class="cs-kpi-val">${onlineCount} / ${totalDevs}</div></div>
        <div class="cs-kpi"><div class="cs-kpi-lbl">${isPersonal ? "个人 AI 员工" : "组织数字员工"}</div><div class="cs-kpi-val">${aiCount}</div></div>
        <div class="cs-kpi"><div class="cs-kpi-lbl">总模型用量</div><div class="cs-kpi-val">${fmtNum(totalTokens)}</div></div>
        <div class="cs-kpi">
          <div class="cs-kpi-lbl">${isPersonal ? "额度余量" : "活跃成员"}</div>
          <div class="cs-kpi-val">${isPersonal ? (quotaPct !== null ? `${Math.round(quotaPct)}%` : "—") : targetAccounts.length}</div>
          ${isPersonal && quotaPct !== null ? `<div class="cs-prog"><span style="width:${Math.max(0, Math.min(100, quotaPct))}%"></span></div>` : ""}
        </div>
      </div>

      <div class="cs-grid-cards" style="margin-bottom:16px;">
        ${!targetAccounts.length ? `<div class="cs-card" style="color:var(--cs-text-3);">${isPersonal ? "暂无个人设备上报记录，点击「接入个人设备」即可开始同步。" : "当前组织空间暂无公开设备上报记录。"}</div>` : targetAccounts.map((a) => {
          const b = (a.scopes || {})[scope] || {};
          return `
            <div class="cs-card">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <div style="display:flex;align-items:center;gap:9px;min-width:0;">
                  ${avatarHtml({ name: a.team_real_name || a.account_name, kind: a.member_type === "agent" ? "agent" : "human", size: 36, online: a.online_devices > 0 })}
                  <div style="min-width:0;">
                    <div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(a.team_real_name || a.account_name)}</div>
                    <div style="font-size:11.5px;color:var(--cs-text-3);">${a.online_devices || 0} / ${(a.devices || []).length} 台在线</div>
                  </div>
                </div>
                <span class="mono" style="font-weight:600;color:var(--cs-brand);">${fmtNum((b.input || 0) + (b.output || 0))}</span>
              </div>
              <div style="display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--cs-text-2);">
                ${(a.devices || []).map((d) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;border-radius:7px;background:var(--cs-bg-canvas);">
                    <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${d.online ? "●" : "○"} ${esc(d.device_name || d.device_id)} ${d.platform ? `(${esc(d.platform)})` : ""}</span>
                    <span style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                      <span class="mono">${fmtNum(((d.scopes || {})[scope]?.input || 0) + ((d.scopes || {})[scope]?.output || 0))}</span>
                      ${isPersonal && a.account_id === u.account_id ? `
                        <button type="button" class="cs-btn cs-btn-sm" style="height:24px;padding:0 7px;font-size:11px;" data-ren-dev="${esc(d.device_id)}" data-ren-name="${esc(d.device_name || "")}">改名</button>
                        <button type="button" class="cs-btn cs-btn-danger cs-btn-sm" style="height:24px;padding:0 7px;font-size:11px;" data-rev-dev="${esc(d.device_id)}" data-rev-name="${esc(d.device_name || d.device_id)}">解绑</button>
                      ` : ""}
                    </span>
                  </div>
                `).join("")}
              </div>
            </div>
          `;
        }).join("")}
      </div>

      ${isPersonal ? `
      <div class="cs-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:14px;">今日个人人机时空世界线</strong>
          <a href="legacy" class="cs-btn cs-btn-sm" style="text-decoration:none;">${icon("maximize", 13)} 完整看板</a>
        </div>
        ${renderWorldlineMini(todayAct)}
      </div>` : ""}
    </div>
  `;

  stageEl.querySelector("#devMobBack")?.addEventListener("click", () => actions.goBack());
  stageEl.querySelector("#devMobAdd")?.addEventListener("click", () => openConnectDeviceModal(actions));
  stageEl.querySelectorAll("[data-sc]").forEach((b) => { b.onclick = () => { state.devicesScope = b.dataset.sc; notify(); }; });
  stageEl.querySelectorAll("[data-ms]").forEach((b) => { b.onclick = () => actions.switchDevicesSpace(b.dataset.ms); });
  stageEl.querySelectorAll("[data-ren-dev]").forEach((b) => {
    b.onclick = () => {
      const devId = b.dataset.renDev;
      const curNm = b.dataset.renName || "";
      openModal("重命名本机设备", `<input class="cs-input" id="mRenDevInp" value="${esc(curNm)}" maxlength="32" placeholder="如：实验室 MacBook" />`, `<button type="button" class="cs-btn cs-btn-primary" id="mRenDevSave">保存</button>`, {
        onMount: (r, mid) => {
          r.querySelector("#mRenDevSave").onclick = async () => {
            const nn = (r.querySelector("#mRenDevInp").value || "").trim();
            if (!nn) return;
            try {
              await api.renameDevice({ device_id: devId, device_name: nn });
              showNotice("设备名称已更新");
              closeModal(mid);
              actions.refreshDashboard("");
            } catch (e) { showNotice(e.message || "改名失败", true); }
          };
        },
      });
    };
  });
  stageEl.querySelectorAll("[data-rev-dev]").forEach((b) => {
    b.onclick = () => {
      const devId = b.dataset.revDev;
      const nm = b.dataset.revName || devId;
      openConfirmModal("解绑设备？", `确认解绑设备「${nm}」吗？该设备的上报凭证将立即失效，如需恢复可重新登录小玉。`, "确认解绑", async () => {
        try {
          await api.revokeDevice({ device_id: devId });
          showNotice("设备已解绑");
          actions.refreshDashboard("");
        } catch (e) { showNotice(e.message || "解绑失败", true); }
      });
    };
  });
}

export function renderMobileMeColumn(container, actions) {
  const u = state.user || {};
  const dash = state.dashboardData || { accounts: [] };
  const myAcct = (dash.accounts || []).find((a) => a.account_id === u.account_id);
  const onlineDevs = myAcct ? Number(myAcct.online_devices || 0) : 0;
  const personalAis = (state.citizensData.personal_citizens || []).length;
  const quotaPct = extractQuotaPct(myAcct?.quota);
  const statusStr = u.status_text || myAcct?.status_text || "传书协作者";

  container.innerHTML = `
    <div class="cs-m-page">
      <div style="background:#fff;padding:20px 16px;border-bottom:1px solid var(--cs-border-light);display:flex;align-items:center;gap:14px;cursor:pointer;" id="meCardTap">
        ${avatarHtml({ name: u.display_name || u.username, kind: "human", size: 58, online: true })}
        <div style="flex:1;min-width:0;">
          <div style="font-size:18px;font-weight:600;display:flex;align-items:center;gap:8px;">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(u.display_name || u.username)}</span>
            <span class="mono" style="font-size:12.5px;color:var(--cs-text-3);font-weight:500;white-space:nowrap;">#${esc(u.yu_number || "")}</span>
          </div>
          <div style="margin-top:5px;"><span class="cs-badge cs-badge-neutral" style="color:var(--cs-brand);">● ${esc(statusStr)}</span></div>
        </div>
        <button type="button" class="cs-btn-icon" id="meQrBtn" aria-label="我的玉号二维码">${icon("qr-code", 20)}</button>
        ${icon("chevron-right", 16)}
      </div>

      <div class="cs-m-compute-card" role="button" tabindex="0" id="meComputeCard">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
          <span style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:15px;color:var(--cs-text-1);">
            <span style="color:var(--cs-brand);">${icon("cpu", 19)}</span> 我的设备与算力
          </span>
          <span style="font-size:12.5px;color:var(--cs-text-2);display:flex;align-items:center;gap:2px;">工作台 ${icon("chevron-right", 14)}</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
          <div><div class="mono" style="font-size:18px;font-weight:600;">${onlineDevs} 台</div><div style="font-size:11.5px;color:var(--cs-text-2);">个人在线设备</div></div>
          <div><div class="mono" style="font-size:18px;font-weight:600;">${personalAis} 个</div><div style="font-size:11.5px;color:var(--cs-text-2);">个人 AI 员工</div></div>
          <div><div class="mono" style="font-size:18px;font-weight:600;color:var(--cs-brand);">${quotaPct !== null ? `${Math.round(quotaPct)}%` : "—"}</div><div style="font-size:11.5px;color:var(--cs-text-2);">额度余量</div></div>
        </div>
        <div class="cs-prog"><span style="width:${quotaPct !== null ? Math.max(5, Math.min(100, quotaPct)) : 0}%"></span></div>
      </div>

      <div class="cs-m-group rounded">
        <div class="cs-m-item" role="button" tabindex="0" id="meMyAis"><span class="cs-m-item-l"><span style="color:var(--cs-ai-fg);">${icon("bot", 18)}</span> 我的个人 AI</span><span class="cs-m-item-r">${personalAis} ${icon("chevron-right", 16)}</span></div>
        <div class="cs-m-item" role="button" tabindex="0" id="mePolicy"><span class="cs-m-item-l">${icon("sliders", 18)} AI 自动值守策略</span><span class="cs-m-item-r">${icon("chevron-right", 16)}</span></div>
      </div>

      <div class="cs-m-group rounded">
        <div class="cs-m-item" role="button" tabindex="0" id="meSound"><span class="cs-m-item-l">${icon("bell", 18)} 通知与提示音</span><span class="cs-m-item-r">${state.soundEnabled ? "已开启" : "已静音"} ${icon("chevron-right", 16)}</span></div>
        <div class="cs-m-item" role="button" tabindex="0" id="meUpdate"><span class="cs-m-item-l">${icon("download", 18)} 关于与检查更新</span><span class="cs-m-item-r">${state.updateInfo?.hasUpdate ? `<span class="cs-upd-pill">新版</span> ` : ""}${icon("chevron-right", 16)}</span></div>
        ${u.role === "admin" ? `<div class="cs-m-item" role="button" tabindex="0" id="meAdmin"><span class="cs-m-item-l">${icon("shield-check", 18)} 管理员控制台</span><span class="cs-m-item-r">${icon("chevron-right", 16)}</span></div>` : ""}
        <div class="cs-m-item" role="button" tabindex="0" id="meSec"><span class="cs-m-item-l">${icon("lock", 18)} 账号安全与退出</span><span class="cs-m-item-r">${icon("chevron-right", 16)}</span></div>
      </div>
    </div>
  `;

  container.querySelector("#meCardTap").onclick = (e) => {
    if (e.target.closest("#meQrBtn")) { openMyCardModal(); return; }
    actions.openProfile(u.account_id);
  };
  container.querySelector("#meComputeCard").onclick = () => actions.openDevicesWorkbench("personal");
  container.querySelector("#meMyAis").onclick = () => actions.openContactsSub("my_ais");
  container.querySelector("#mePolicy").onclick = () => openSettingsModal(actions);
  container.querySelector("#meSound").onclick = () => openSettingsModal(actions);
  container.querySelector("#meUpdate").onclick = () => {
    if (state.updateInfo?.hasUpdate) openUpdateModal(actions);
    else actions.checkForUpdates(true);
  };
  container.querySelector("#meSec").onclick = () => openSettingsModal(actions);
  container.querySelector("#meAdmin")?.addEventListener("click", () => actions.openAdminConsole());
}

export function renderAdminStage(stageEl, actions) {
  const dash = state.dashboardData || { accounts: [], invite_codes: [] };
  const allDevs = (dash.accounts || []).flatMap((a) => (a.devices || []).map((d) => ({ ...d, account_name: a.account_name || d.account_name })));
  const invs = dash.invite_codes || [];

  stageEl.innerHTML = `
    ${isMobile() ? `<div class="cs-m-nav"><button type="button" class="cs-btn-icon" id="admBack" aria-label="返回">${icon("chevron-left", 20)}</button><strong>管理员控制台</strong><span style="width:34px;"></span></div>` : ""}
    <div class="cs-stage-scroll">
      <div class="cs-stage-hd">
        <h2 class="cs-stage-title">管理员控制台</h2>
        <button type="button" class="cs-btn cs-btn-primary cs-btn-sm" id="admMintInv">${icon("plus", 14)} 生成站点邀请码</button>
      </div>
      <div id="admInvResult" class="cs-card hidden" style="margin-bottom:14px;border-color:var(--cs-border-t1);background:var(--cs-brand-soft);"></div>
      ${invs.length ? `
      <div class="cs-card" style="margin-bottom:14px;">
        <strong>有效邀请码 (${invs.length})</strong>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          ${invs.slice(0, 12).map((e) => `<button type="button" class="cs-btn cs-btn-sm mono" data-copy-inv="${esc(e.code)}">${esc(e.code)}</button>`).join("")}
        </div>
      </div>` : ""}
      <div class="cs-card">
        <strong>已接入设备 (${allDevs.length})</strong>
        ${!allDevs.length ? `<div style="color:var(--cs-text-3);font-size:13px;">暂无已注册设备</div>` : allDevs.map((d) => `
          <div class="cs-subcard-row" style="padding:10px 0;">
            <div>
              <div style="font-weight:500;">${esc(d.device_name || d.device_id)}</div>
              <div style="font-size:12px;color:var(--cs-text-3);">${esc(d.account_name || d.account_id)} · ${esc(d.platform || "")} · ${d.online ? "在线" : "离线"}</div>
            </div>
            <button type="button" class="cs-btn cs-btn-danger cs-btn-sm" data-adm-del="${esc(d.device_id)}" data-adm-name="${esc(d.device_name || d.device_id)}">移除</button>
          </div>
        `).join("")}
      </div>
    </div>
  `;
  stageEl.querySelector("#admBack")?.addEventListener("click", () => actions.goBack());
  stageEl.querySelectorAll("[data-copy-inv]").forEach((b) => {
    b.onclick = async () => {
      const ok = await copyText(b.dataset.copyInv);
      showNotice(ok ? `已复制邀请码 ${b.dataset.copyInv}` : "复制失败", !ok);
    };
  });
  stageEl.querySelector("#admMintInv")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const d = await api.adminAddInvite({ count: 1 });
      const codes = (d.created || []).map((x) => x.code || x).filter(Boolean);
      const box = stageEl.querySelector("#admInvResult");
      if (box && codes.length) {
        box.classList.remove("hidden");
        box.innerHTML = `<div style="font-size:13px;font-weight:600;color:var(--cs-brand);">新生成邀请码：<span class="mono">${esc(codes.join(" / "))}</span></div>`;
      }
      showNotice(codes.length ? `已生成邀请码：${codes[0]}` : "已生成邀请码");
      actions.refreshDashboard("");
    } catch (e) { showNotice(e.message, true); }
    finally { btn.disabled = false; }
  });
  stageEl.querySelectorAll("[data-adm-del]").forEach((b) => {
    b.onclick = () => {
      openConfirmModal("确认移除设备？", `移除设备「${b.dataset.admName}」后，该设备上报令牌将立即失效且历史记录会被清理。`, "确认移除", async () => {
        await api.adminDeleteDevice(b.dataset.admDel);
        showNotice("已移除设备");
        actions.refreshDashboard("");
      });
    };
  });
}
