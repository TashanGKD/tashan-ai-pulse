// 传书全站实时消息脉冲：零无故重绘、互斥防竞态、DND 静默、红点原地更新、提示音与桌面通知
import { api } from "./api.js";
import { avatarHtml, esc } from "./format.js";
import { icon } from "./icons.js";
import { isMobile, state } from "./store.js";

const BASE_TITLE = "传书 · AI 时代的协作与对话";
let pulseTimer = null;
let pulseInFlight = false;
let titleTimer = null;
let titleFlip = false;
let flashSender = "";
let onOpenPeerCallback = null;
let onRefreshMessagesCallback = null;
let onVersionSignalCallback = null;
const alertedMsgIds = new Set();
let syncChan = null;
try {
  if (typeof BroadcastChannel !== "undefined") {
    syncChan = new BroadcastChannel("xiaoyu_chuanshu_sync");
    syncChan.onmessage = (ev) => {
      if (ev?.data?.type === "alerted" && ev.data.id) alertedMsgIds.add(ev.data.id);
    };
  }
} catch {}

export function bindPulseCallbacks({ onOpenPeer, onRefreshMessages, onVersionSignal }) {
  onOpenPeerCallback = onOpenPeer;
  onRefreshMessagesCallback = onRefreshMessages;
  onVersionSignalCallback = onVersionSignal || null;
}

export function resetPulseState() {
  alertedMsgIds.clear();
  flashSender = "";
  pulseInFlight = false;
}

export function playChime() {
  if (!state.soundEnabled) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const now = ctx.currentTime;
    const tone = (freq, start, dur, peak) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };
    tone(1318.5, now, 0.11, 0.08);
    tone(1760.0, now + 0.095, 0.15, 0.085);
    setTimeout(() => { try { ctx.close(); } catch {} }, 420);
  } catch {}
}

export function showNotice(text, isWarn = false) {
  const host = document.getElementById("toastHost");
  if (!host) return;
  while (host.children.length >= 2) host.firstElementChild.remove();
  const el = document.createElement("div");
  el.className = `cs-toast ${isWarn ? "warn" : ""}`;
  el.innerHTML = `<span style="flex:1;">${esc(text)}</span>`;
  host.appendChild(el);
  setTimeout(() => { try { el.remove(); } catch {} }, 2600);
}

export function showMsgToast(msg) {
  const host = document.getElementById("toastHost");
  if (!host || !msg) return;
  while (host.children.length >= 2) host.firstElementChild.remove();
  const el = document.createElement("div");
  el.className = "cs-toast msg";
  el.innerHTML = `
    ${avatarHtml({ name: msg.from_name || msg.from_account_id, kind: msg.from_member_type === "agent" ? "agent" : "human", size: 36 })}
    <div style="flex:1;min-width:0;">
      <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;">
        <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(msg.from_name || msg.from_account_id)}</strong>
        <span style="font-size:10.5px;color:var(--cs-unread);font-weight:600;">新消息</span>
      </div>
      <div style="font-size:12px;color:var(--cs-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px;">${esc(msg.preview || "发来一条新消息")}</div>
    </div>
    <button type="button" class="cs-btn-icon" data-close aria-label="关闭通知">${icon("x", 15)}</button>
  `;
  const close = () => { try { el.remove(); } catch {} };
  el.onclick = (e) => {
    if (e.target.closest("[data-close]")) { close(); return; }
    close();
    if (onOpenPeerCallback) onOpenPeerCallback(msg.from_account_id);
  };
  host.appendChild(el);
  setTimeout(close, 5500);
}

export function updateBadgePillsInPlace() {
  const unread = state.pulse.unmutedUnreadCount || 0;
  const lbl = unread > 99 ? "99+" : String(unread);
  document.querySelectorAll('[data-nav="messages"], [data-mnav="messages"]').forEach((btn) => {
    let dot = btn.querySelector(".cs-red-dot");
    if (unread > 0) {
      if (!dot) {
        dot = document.createElement("span");
        dot.className = "cs-red-dot";
        dot.setAttribute("aria-hidden", "true");
        btn.appendChild(dot);
      }
      dot.textContent = lbl;
    } else if (dot) {
      dot.remove();
    }
  });
}

function syncDocumentTitle(unmutedCount, sender = "") {
  if (sender) flashSender = sender;
  if (unmutedCount > 0) {
    const lbl = unmutedCount > 99 ? "99+" : String(unmutedCount);
    if (!titleTimer) {
      titleFlip = true;
      document.title = `【新消息(${lbl})】${flashSender ? flashSender + " · " : ""}传书`;
      titleTimer = setInterval(() => {
        const n = state.pulse.unmutedUnreadCount;
        if (n <= 0) {
          clearInterval(titleTimer);
          titleTimer = null;
          document.title = BASE_TITLE;
          return;
        }
        titleFlip = !titleFlip;
        const c = n > 99 ? "99+" : String(n);
        document.title = titleFlip ? `【新消息(${c})】${flashSender ? flashSender + " · " : ""}传书` : `(${c}) 传书`;
      }, 1400);
    }
  } else {
    if (titleTimer) { clearInterval(titleTimer); titleTimer = null; }
    flashSender = "";
    document.title = BASE_TITLE;
  }
}

export function syncUnreadTitle(unmutedCount, sender = "") {
  state.pulse.unmutedUnreadCount = Math.max(0, Number(unmutedCount || 0));
  syncDocumentTitle(state.pulse.unmutedUnreadCount, sender);
  updateBadgePillsInPlace();
}

export async function pollPulseOnce() {
  if (!state.user || pulseInFlight) return;
  pulseInFlight = true;
  try {
    const d = await api.messagesPulse();
    if (!d.ok || !state.user) return;
    if (onVersionSignalCallback && (d.web_build || d.app_version)) {
      try {
        onVersionSignalCallback({ webBuild: d.web_build || "", appVersion: d.app_version || "" });
      } catch {}
    }
    const prevLatest = state.pulse.latestMsgId;
    const prevUnmuted = state.pulse.unmutedUnreadCount;
    const lu = d.latest_unread || null;
    const unreadTotal = Number(d.unread_count || 0);
    const unmutedCount = Number(d.unmuted_unread_count ?? unreadTotal);
    const isFresh = Boolean(
      state.pulse.initialized && lu && lu.id && !alertedMsgIds.has(lu.id) && lu.id !== prevLatest
    );

    state.pulse.latestMsgId = String(d.latest_msg_id || "");
    state.pulse.unreadCount = unreadTotal;
    state.pulse.unmutedUnreadCount = unmutedCount;

    if (!state.pulse.initialized) {
      state.pulse.initialized = true;
      if (lu && lu.id) alertedMsgIds.add(lu.id);
      syncUnreadTitle(unmutedCount, lu && !lu.muted ? lu.from_name : "");
      return;
    }

    const activelyViewing = Boolean(
      lu
      && !document.hidden
      && state.nav === "messages"
      && !state.inspectCitizenId
      && state.activePeerId === lu.from_account_id
      && (!isMobile() || state.mobileSub === "chat")
    );

    if (isFresh) {
      alertedMsgIds.add(lu.id);
      try { syncChan?.postMessage({ type: "alerted", id: lu.id }); } catch {}
      if (alertedMsgIds.size > 200) {
        const first = alertedMsgIds.values().next().value;
        alertedMsgIds.delete(first);
      }
      if (activelyViewing) {
        // 先 await 标已读再拉取消息，避免未读红点闪烁
        await api.markRead({ from_account_id: lu.from_account_id }).catch(() => {});
      } else if (!lu.muted) {
        playChime();
        showMsgToast(lu);
        if (document.hidden && typeof Notification !== "undefined" && Notification.permission === "granted") {
          try {
            const n = new Notification(`传书 · ${lu.from_name || lu.from_account_id}`, {
              body: lu.preview || "发来一条新消息",
              tag: `cs_${lu.from_account_id}`,
              renotify: true,
            });
            n.onclick = () => { window.focus(); if (onOpenPeerCallback) onOpenPeerCallback(lu.from_account_id); n.close(); };
          } catch {}
        }
      }
    }

    const hasChange = isFresh || state.pulse.latestMsgId !== prevLatest;
    const unreadChanged = unmutedCount !== prevUnmuted;
    if (hasChange || unreadChanged) {
      syncUnreadTitle(unmutedCount, lu && !lu.muted ? lu.from_name : "");
    }

    if (hasChange || unreadChanged) {
      if (state.nav === "messages") {
        if (onRefreshMessagesCallback) onRefreshMessagesCallback({ fromPulse: true });
      } else {
        // 其他 Tab 收到新消息或他端已读时打脏标，切回消息页时立即同步
        state.dirtyMessages = true;
      }
    }
    // 关键：无新消息时绝不调用 notify()，避免每 5 秒销毁重建页面 DOM！
  } catch {
  } finally {
    pulseInFlight = false;
  }
}

export function startPulse() {
  stopPulse();
  pollPulseOnce();
  const loop = () => {
    pulseTimer = setTimeout(async () => {
      await pollPulseOnce();
      if (state.user) loop();
    }, document.hidden ? 15000 : 5000);
  };
  loop();
}

export function stopPulse() {
  if (pulseTimer) { clearTimeout(pulseTimer); pulseTimer = null; }
  syncDocumentTitle(0);
}
