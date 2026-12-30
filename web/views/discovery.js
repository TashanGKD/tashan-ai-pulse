// 传书「发现」中心：D3 广场（全部|组织|人类|AI 公民）· 手书 · 小玉桌宠与装扮 · 生态插件
// 修复：已加入组织状态识别、公开名片读取真实状态并保留组织标签、小玉真实安装包路径与已佩戴状态、全部返回接入 navStack
import { api } from "../core/api.js";
import { avatarHtml, copyText, esc, identityBadgeHtml } from "../core/format.js";
import { icon } from "../core/icons.js";
import { closeModal, openCreateOrJoinOrgModal, openModal } from "../core/modals.js";
import { showNotice } from "../core/pulse.js";
import { isMobile, notify, state } from "../core/store.js";

const DISCOVERY_ITEMS = [
  { id: "plaza", icon: "globe", title: "广场", sub: "公开组织、探索者与 AI 名片" },
  { id: "shoushu", icon: "feather", title: "手书", sub: "长文与图文思考记录" },
  { id: "pet", icon: "sparkles", title: "小玉桌宠与装扮", sub: "桌面宠物下载与皮肤商店" },
  { id: "plugins", icon: "puzzle", title: "生态插件", sub: "古典电台与协作挂件" },
];

export function renderDiscoveryMidColumn(container, actions) {
  container.innerHTML = `
    ${isMobile() ? `<div class="cs-mid-hd"><span class="cs-mid-title">发现</span></div>` : `<div class="cs-sb-sec-title">发现</div>`}
    <div class="cs-mid-scroll" style="${isMobile() ? "" : "padding:2px 8px 10px;"}">
      ${DISCOVERY_ITEMS.map((it) => `
        <div class="cs-dir-entry ${!isMobile() && state.discoverySub === it.id ? "active" : ""}" role="button" tabindex="0" style="padding:${isMobile() ? "13px 14px" : "9px 10px"};" data-disc="${it.id}">
          <span class="cs-dir-ico teal" style="width:${isMobile() ? "38px" : "30px"};height:${isMobile() ? "38px" : "30px"};">${icon(it.icon, isMobile() ? 19 : 16)}</span>
          <div style="flex:1;min-width:0;">
            <div style="font-weight:500;font-size:${isMobile() ? "14.5px" : "13.5px"};">${it.title}</div>
            <div style="font-size:11.5px;color:var(--cs-text-3);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${it.sub}</div>
          </div>
          ${isMobile() ? icon("chevron-right", 16) : ""}
        </div>
      `).join("")}
    </div>
  `;

  container.querySelectorAll("[data-disc]").forEach((el) => {
    const go = () => actions.openDiscovery(el.dataset.disc);
    el.onclick = go;
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
  });
}

export function renderDiscoveryStage(stageEl, actions) {
  const sub = state.discoverySub || "plaza";
  const mobBack = (title) => isMobile() ? `
    <div class="cs-m-nav">
      <button type="button" class="cs-btn-icon" id="discMobBack" aria-label="返回">${icon("chevron-left", 20)}</button>
      <strong style="font-size:15px;">${esc(title)}</strong>
      <span style="width:34px;"></span>
    </div>
  ` : `
    <div class="cs-stage-tabs">
      <div class="cs-stage-tabs-l">
        ${DISCOVERY_ITEMS.map((it) => `<button type="button" class="cs-stage-tab ${sub === it.id ? "active" : ""}" data-disc-tab="${it.id}">${icon(it.icon, 14)} ${it.title}</button>`).join("")}
      </div>
    </div>
  `;
  const bindTabs = () => {
    stageEl.querySelectorAll("[data-disc-tab]").forEach((b) => {
      b.onclick = () => actions.openDiscovery(b.dataset.discTab);
    });
  };

  if (sub === "plaza") {
    const p = state.plazaData || { entries: [], organizations: [], ai_citizens: [] };
    const f = state.plazaFilter || "all";
    const myTeamIds = new Set((state.teamsData.teams || []).map((t) => t.id));
    const myAcctId = state.user?.account_id || "";

    const orgCards = (f === "all" || f === "org") ? (p.organizations || []).map((o) => {
      const joined = myTeamIds.has(o.team_id);
      return `
      <div class="cs-card">
        <div style="display:flex;align-items:center;gap:11px;cursor:pointer;" data-pl-prof="${esc(o.team_id)}">
          ${avatarHtml({ name: o.name, kind: "organization", size: 42 })}
          <div style="min-width:0;flex:1;">
            <div style="font-weight:600;display:flex;align-items:center;gap:5px;">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(o.name)}</span>
              ${identityBadgeHtml("organization")}
            </div>
            <div class="mono" style="font-size:12px;color:var(--cs-text-3);">#${esc(o.yu_number || o.team_id)}</div>
          </div>
        </div>
        <div style="font-size:12.5px;color:var(--cs-text-2);min-height:36px;">${esc(o.bio || `${o.member_count} 位成员 · ${o.ai_count} 位组织数字员工`)}</div>
        <div style="display:flex;gap:8px;margin-top:auto;">
          <button type="button" class="cs-btn cs-btn-sm" style="flex:1;" data-pl-prof="${esc(o.team_id)}">看主页</button>
          ${joined
            ? `<button type="button" class="cs-btn cs-btn-soft cs-btn-sm" style="flex:1;" data-pl-prof="${esc(o.team_id)}">已加入</button>`
            : `<button type="button" class="cs-btn cs-btn-primary cs-btn-sm" style="flex:1;" data-pl-join>申请加入</button>`}
        </div>
      </div>
    `;
    }) : [];

    const aiCards = (f === "all" || f === "ai") ? (p.ai_citizens || []).map((a) => `
      <div class="cs-card">
        <div style="display:flex;align-items:center;gap:11px;cursor:pointer;" data-pl-prof="${esc(a.citizen_id)}">
          ${avatarHtml({ name: a.name, kind: "agent", ownerType: a.owner_type, size: 42 })}
          <div style="min-width:0;flex:1;">
            <div style="font-weight:600;display:flex;align-items:center;gap:5px;">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(a.name)}</span>
              ${identityBadgeHtml("agent", a.owner_type)}
            </div>
            <div class="mono" style="font-size:12px;color:var(--cs-text-3);">#${esc(a.yu_number)}</div>
          </div>
        </div>
        <div style="font-size:12.5px;color:var(--cs-text-2);min-height:36px;">归属：${esc(a.owner_name)} #${esc(a.owner_yu_number)}${a.role_title ? " · " + esc(a.role_title) : ""}</div>
        <div style="display:flex;gap:8px;margin-top:auto;">
          <button type="button" class="cs-btn cs-btn-sm" style="flex:1;" data-pl-prof="${esc(a.citizen_id)}">看主页</button>
          <button type="button" class="cs-btn cs-btn-soft cs-btn-sm" style="flex:1;" data-pl-ai-chat="${esc(a.citizen_id)}">发消息</button>
        </div>
      </div>
    `) : [];

    const humanCards = (f === "all" || f === "human") ? (p.entries || []).map((e) => {
      const isMe = e.account_id === myAcctId;
      return `
      <div class="cs-card">
        <div style="display:flex;align-items:center;gap:11px;cursor:pointer;" data-pl-prof="${esc(e.account_id)}">
          ${avatarHtml({ name: e.display_name, kind: "human", size: 42, online: e.online })}
          <div style="min-width:0;flex:1;">
            <div style="font-weight:600;display:flex;align-items:center;gap:5px;">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(e.display_name)}</span>
              <span class="cs-badge cs-badge-neutral">${isMe ? "我" : "个人"}</span>
            </div>
            <div class="mono" style="font-size:12px;color:var(--cs-text-3);">#${esc(e.yu_number || e.account_id)}${e.org_badge ? " · " + esc(e.org_badge) : ""}</div>
          </div>
        </div>
        <div style="font-size:12.5px;color:var(--cs-text-2);min-height:36px;">${esc(e.status_text || (e.tools?.length ? "使用：" + e.tools.join(" / ") : "传书公开探索者"))}</div>
        <div style="display:flex;gap:8px;margin-top:auto;">
          <button type="button" class="cs-btn cs-btn-sm" style="flex:1;" data-pl-prof="${esc(e.account_id)}">看主页</button>
          ${!isMe ? `<button type="button" class="cs-btn cs-btn-soft cs-btn-sm" style="flex:1;" data-pl-human-chat="${esc(e.account_id)}">联系 TA</button>` : ""}
        </div>
      </div>
    `;
    }) : [];

    const allCards = [...orgCards, ...humanCards, ...aiCards];
    stageEl.innerHTML = `${mobBack("广场")}<div class="cs-stage-scroll">
      <div class="cs-stage-hd">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
          <h2 class="cs-stage-title">广场</h2>
          <div class="cs-seg" id="plazaSeg">
            <button type="button" data-pf="all" class="${f === "all" ? "active" : ""}">全部</button>
            <button type="button" data-pf="org" class="${f === "org" ? "active" : ""}">组织</button>
            <button type="button" data-pf="human" class="${f === "human" ? "active" : ""}">人类</button>
            <button type="button" data-pf="ai" class="${f === "ai" ? "active" : ""}">AI 公民</button>
          </div>
        </div>
        <button type="button" class="cs-btn cs-btn-sm" id="plazaMyCardBtn">我的公开名片</button>
      </div>
      ${!state.plazaData ? `<div class="cs-card" style="text-align:center;padding:36px;color:var(--cs-text-3);">正在加载广场…</div>`
        : !allCards.length ? `<div class="cs-card" style="text-align:center;padding:36px;color:var(--cs-text-3);">当前分类暂无公开名片</div>`
        : `<div class="cs-grid-cards">${allCards.join("")}</div>`}
    </div>`;

    stageEl.querySelector("#discMobBack")?.addEventListener("click", () => actions.goBack());
    bindTabs();
    stageEl.querySelectorAll("[data-pf]").forEach((b) => { b.onclick = () => { state.plazaFilter = b.dataset.pf; notify(); }; });
    stageEl.querySelector("#plazaMyCardBtn")?.addEventListener("click", () => {
      const curPub = Boolean(state.dashboardData?.my_public_profile?.public_opt_in);
      const curTeam = String(state.dashboardData?.my_public_profile?.public_team_id || "");
      const teams = state.teamsData.teams || [];
      openModal("广场公开名片设置", `
        <div style="font-size:13px;color:var(--cs-text-2);line-height:1.6;">开启后，你的昵称、玉号、状态语与近期公开算力活跃概况将展示在「发现 · 广场」中。</div>
        <div class="cs-detail-row">
          <span>在广场展示我的公开名片</span>
          <button type="button" role="switch" aria-checked="${curPub ? "true" : "false"}" aria-label="在广场展示我的公开名片" class="cs-switch ${curPub ? "on" : ""}" id="pubOptSw"></button>
        </div>
        ${teams.length ? `
        <label style="font-size:12px;color:var(--cs-text-2);">公开展示的组织标签（选填）</label>
        <select class="cs-select" id="pubTeamSel">
          <option value="">不展示组织标签</option>
          ${teams.map((t) => `<option value="${esc(t.id)}" ${t.id === curTeam ? "selected" : ""}>${esc(t.name)}</option>`).join("")}
        </select>` : ""}
      `, `<button type="button" class="cs-btn cs-btn-primary" id="pubOptSave">保存</button>`, {
        onMount: (r, mid) => {
          const sw = r.querySelector("#pubOptSw");
          sw.onclick = () => {
            const on = sw.classList.toggle("on");
            sw.setAttribute("aria-checked", on ? "true" : "false");
          };
          r.querySelector("#pubOptSave").onclick = async () => {
            const public_opt_in = sw.classList.contains("on");
            const public_team_id = r.querySelector("#pubTeamSel")?.value ?? curTeam;
            try {
              await api.setPublicProfile({ public_opt_in, public_team_id });
              if (state.dashboardData) state.dashboardData.my_public_profile = { public_opt_in, public_team_id };
              showNotice(public_opt_in ? "已开启广场公开名片" : "已关闭广场公开名片");
              closeModal(mid);
              actions.refreshDiscovery("plaza");
            } catch (e) { showNotice(e.message, true); }
          };
        },
      });
    });
    stageEl.querySelectorAll("[data-pl-prof]").forEach((b) => { b.onclick = () => actions.openProfile(b.dataset.plProf); });
    stageEl.querySelectorAll("[data-pl-ai-chat]").forEach((b) => {
      b.onclick = () => {
        const a = (p.ai_citizens || []).find((x) => x.citizen_id === b.dataset.plAiChat);
        actions.openChat(b.dataset.plAiChat, a ? { name: a.name, kind: "agent", owner_type: a.owner_type, owner_name: a.owner_name, yu_number: a.yu_number, role_title: a.role_title } : null);
      };
    });
    stageEl.querySelectorAll("[data-pl-human-chat]").forEach((b) => {
      b.onclick = () => actions.openProfile(b.dataset.plHumanChat);
    });
    stageEl.querySelectorAll("[data-pl-join]").forEach((b) => { b.onclick = () => openCreateOrJoinOrgModal(actions); });
    return;
  }

  if (sub === "shoushu") {
    const posts = state.shoushuPosts || [];
    stageEl.innerHTML = `${mobBack("手书")}<div class="cs-stage-scroll">
      <div class="cs-stage-hd">
        <h2 class="cs-stage-title">手书 · 纯手写思考记录</h2>
        <a href="shoushu" target="_blank" rel="noopener" class="cs-btn cs-btn-primary cs-btn-sm" style="text-decoration:none;">${icon("external-link", 14)} 打开完整手书</a>
      </div>
      ${!posts.length ? `<div class="cs-card" style="text-align:center;padding:36px;color:var(--cs-text-3);">暂无公开手书</div>` : `
        <div style="display:flex;flex-direction:column;gap:12px;">
          ${posts.slice(0, 20).map((post) => `
            <div class="cs-card">
              <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--cs-text-3);">
                <strong style="color:var(--cs-text-1);">${esc(post.author_name || post.author_id || "作者")}</strong>
                <span class="mono">${esc(String(post.created_at || "").slice(0, 16).replace("T", " "))}</span>
              </div>
              ${post.title ? `<div style="font-weight:600;font-size:15px;">${esc(post.title)}</div>` : ""}
              ${post.text ? `<div style="font-size:14px;color:var(--cs-text-1);white-space:pre-wrap;">${esc(post.text.slice(0, 420))}</div>` : ""}
              ${Array.isArray(post.images) && post.images.length ? `<div style="font-size:12px;color:var(--cs-text-3);">含 ${post.images.length} 张配图 · 点击右上角打开完整手书浏览</div>` : ""}
            </div>
          `).join("")}
        </div>
      `}
    </div>`;
    stageEl.querySelector("#discMobBack")?.addEventListener("click", () => actions.goBack());
    bindTabs();
    return;
  }

  if (sub === "pet") {
    const rel = state.petRelease || {};
    const store = state.designStore || { packs: [], appearance: {} };
    const ap = store.appearance || {};
    const equippedSet = new Set([ap.avatar, ap.window, ap.widget_radio, ap.bundle].filter(Boolean));
    const winHref = "downloads/Xiaoyu-Windows.exe";
    const siteBase = location.origin + location.pathname.replace(/\/[^/]*$/, "");
    const aiInstallPrompt = `请阅读 ${siteBase}/join.md 帮我一键安装并打开桌面端「小玉」`;
    stageEl.innerHTML = `${mobBack("小玉客户端与装扮")}<div class="cs-stage-scroll">
      <div class="cs-stage-hd">
        <div>
          <h2 class="cs-stage-title">小玉桌面客户端与装扮商店</h2>
          <div style="font-size:12.5px;color:var(--cs-text-3);margin-top:2px;">内置传书主窗口 + 可开关小玉桌宠 · 安装后点「在浏览器中登录」即可自动上线${rel.version ? ` · v${esc(rel.version)}` : ""}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a href="downloads/Xiaoyu-macOS.dmg" class="cs-btn cs-btn-primary cs-btn-sm" style="text-decoration:none;">${icon("download", 14)} macOS 版 (.dmg)</a>
          <a href="${esc(winHref)}" class="cs-btn cs-btn-sm" style="text-decoration:none;">${icon("download", 14)} Windows 版 (.exe)</a>
          <a href="downloads/install-linux.sh" target="_blank" rel="noopener" class="cs-btn cs-btn-sm" style="text-decoration:none;">${icon("download", 14)} Linux 一键脚本</a>
          <button type="button" class="cs-btn cs-btn-soft cs-btn-sm" id="btnCopyAiInstall">${icon("copy", 14)} 复制给 AI 一键安装</button>
        </div>
      </div>
      ${!(store.packs || []).length ? `<div class="cs-card" style="text-align:center;padding:36px;color:var(--cs-text-3);">正在加载装扮包…</div>` : `
      <div class="cs-grid-cards">
        ${store.packs.map((pk) => {
          const isEq = equippedSet.has(pk.id);
          const catMap = { window: "窗口皮肤", avatar: "形象", bundle: "套装", widget_radio: "小组件", widget: "小组件" };
          const catLbl = catMap[pk.category] || "装扮";
          return `
          <div class="cs-card" style="${isEq ? "border-color:var(--cs-brand);" : ""}">
            ${pk.preview_url ? `<div style="height:110px;border-radius:10px;background:var(--cs-bg-canvas);display:flex;align-items:center;justify-content:center;overflow:hidden;"><img src="${esc(pk.preview_url)}" alt="${esc(pk.name)}" style="max-width:100%;max-height:100%;object-fit:contain;" /></div>` : ""}
            <div style="font-weight:600;display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <span>${esc(pk.name)}</span>
              <span class="cs-badge ${isEq ? "cs-badge-org" : "cs-badge-neutral"}">${isEq ? "已佩戴" : esc(catLbl)}</span>
            </div>
            <div style="font-size:12px;color:var(--cs-text-2);">${esc(pk.tagline || pk.description || "")}</div>
            <button type="button" class="cs-btn ${isEq ? "cs-btn-primary" : "cs-btn-soft"} cs-btn-sm" data-equip-cat="${esc(pk.category)}" data-equip-id="${esc(pk.id)}">${isEq ? `${icon("check", 14)} 当前使用中` : `${icon("sparkles", 14)} 佩戴此装扮`}</button>
          </div>
        `;
        }).join("")}
      </div>`}
    </div>`;
    stageEl.querySelector("#discMobBack")?.addEventListener("click", () => actions.goBack());
    bindTabs();
    stageEl.querySelector("#btnCopyAiInstall")?.addEventListener("click", async () => {
      const ok = await copyText(aiInstallPrompt);
      showNotice(ok ? "已复制！发给任意 AI 即可自动安装并打开小玉" : "复制失败", !ok);
    });
    stageEl.querySelectorAll("[data-equip-id]").forEach((b) => {
      b.onclick = async () => {
        const cat = b.dataset.equipCat;
        const pid = b.dataset.equipId;
        const appearance = cat === "window" ? { window: pid } : (cat === "avatar" ? { avatar: pid } : (cat === "bundle" ? { bundle: pid } : { widget_radio: pid }));
        b.disabled = true;
        try {
          await api.setPetPrefs({ appearance });
          showNotice("已同步到我的小玉桌宠");
          actions.refreshDiscovery("pet");
        } catch (e) { showNotice(e.message, true); b.disabled = false; }
      };
    });
    return;
  }

  // Plugins
  const plugs = state.plugins || [];
  stageEl.innerHTML = `${mobBack("生态插件")}<div class="cs-stage-scroll">
    <div class="cs-stage-hd"><h2 class="cs-stage-title">生态插件</h2></div>
    ${!plugs.length ? `<div class="cs-card" style="text-align:center;padding:36px;color:var(--cs-text-3);">暂无可用插件</div>` : `
    <div class="cs-grid-cards">
      ${plugs.map((pl) => `
        <div class="cs-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${esc(pl.name || pl.id)}</strong>
            <button type="button" role="switch" aria-checked="${pl.enabled ? "true" : "false"}" aria-label="切换插件 ${esc(pl.name || pl.id)}" class="cs-switch ${pl.enabled ? "on" : ""}" data-plug-id="${esc(pl.id)}" data-plug-on="${pl.enabled ? "1" : "0"}"></button>
          </div>
          <div style="font-size:12.5px;color:var(--cs-text-2);">${esc(pl.description || "")}</div>
        </div>
      `).join("")}
    </div>`}
  </div>`;
  stageEl.querySelector("#discMobBack")?.addEventListener("click", () => actions.goBack());
  bindTabs();
  stageEl.querySelectorAll("[data-plug-id]").forEach((sw) => {
    sw.onclick = async () => {
      const next = sw.dataset.plugOn !== "1";
      try {
        await api.togglePlugin({ plugin_id: sw.dataset.plugId, enabled: next });
        showNotice(next ? "已启用插件" : "已停用插件");
        actions.refreshDiscovery("plugins");
      } catch (e) { showNotice(e.message, true); }
    };
  });
}
