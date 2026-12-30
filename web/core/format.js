import { icon } from "./icons.js";

export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function fmtNum(n) {
  const v = Number(n || 0);
  if (v >= 1_000_000_000) return (v / 1_000_000_000).toFixed(2) + "B";
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(2) + "M";
  if (v >= 10_000) return (v / 1_000).toFixed(1) + "K";
  return v.toLocaleString("en-US");
}

export function fmtBytes(n) {
  const b = Number(n || 0);
  if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(1) + " MB";
  if (b >= 1024) return (b / 1024).toFixed(1) + " KB";
  return b + " B";
}

export function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(5, 16).replace("T", " ");
  const now = new Date();
  const pad = (x) => String(x).padStart(2, "0");
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.getFullYear() === yest.getFullYear() && d.getMonth() === yest.getMonth() && d.getDate() === yest.getDate()) {
    return "昨天";
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtDividerTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(5, 16).replace("T", " ");
  const now = new Date();
  const pad = (x) => String(x).padStart(2, "0");
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `今天 ${hm}`;
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.getFullYear() === yest.getFullYear() && d.getMonth() === yest.getMonth() && d.getDate() === yest.getDate()) {
    return `昨天 ${hm}`;
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}

const HUMAN_COLORS = [
  "linear-gradient(135deg, #2B9B98 0%, #1C7C7A 100%)",
  "linear-gradient(135deg, #4F8DF5 0%, #2E6DE0 100%)",
  "linear-gradient(135deg, #38A3A5 0%, #227C7E 100%)",
  "linear-gradient(135deg, #38BDF8 0%, #0284C7 100%)",
  "linear-gradient(135deg, #64748B 0%, #475569 100%)",
  "linear-gradient(135deg, #34D399 0%, #059669 100%)",
  "linear-gradient(135deg, #818CF8 0%, #4F46E5 100%)",
];

export function avatarColor(name) {
  const s = String(name || "?");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return HUMAN_COLORS[h % HUMAN_COLORS.length];
}

export function avatarHtml({ name = "?", kind = "human", ownerType = "", size = 40, online = false, square = false } = {}) {
  const clean = String(name || "?").trim();
  const ch = Array.from(clean)[0] || "?";
  const onlineDot = online ? `<span class="cs-online-dot"></span>` : "";
  if (kind === "system") {
    return `<span class="cs-av cs-av-sys" style="width:${size}px;height:${size}px;">${icon("bell", Math.round(size * 0.5))}${onlineDot}</span>`;
  }
  if (kind === "organization") {
    return `<span class="cs-av cs-av-org" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.44)}px;">${esc(ch)}${onlineDot}</span>`;
  }
  if (kind === "agent") {
    const isTeam = ownerType === "team";
    return `<span class="cs-av cs-av-ai ${isTeam ? "is-team" : ""}" style="width:${size}px;height:${size}px;">${icon("bot", Math.round(size * 0.52))}${onlineDot}</span>`;
  }
  const bg = avatarColor(clean);
  const rad = square ? "10px" : "50%";
  return `<span class="cs-av cs-av-human" style="width:${size}px;height:${size}px;border-radius:${rad};background:${bg};font-size:${Math.round(size * 0.4)}px;">${esc(ch)}${onlineDot}</span>`;
}

export function identityBadgeHtml(kind, ownerType = "") {
  if (kind === "system") return `<span class="cs-badge cs-badge-neutral">系统通知</span>`;
  if (kind === "organization") return `<span class="cs-badge cs-badge-org">组织</span>`;
  if (kind === "agent") {
    return ownerType === "team"
      ? `<span class="cs-badge cs-badge-ai">组织 AI</span>`
      : `<span class="cs-badge cs-badge-ai">AI</span>`;
  }
  return "";
}

export function extBadge(filename, kind) {
  const parts = String(filename || "").split(".");
  if (parts.length > 1 && parts[parts.length - 1].length <= 5) return parts[parts.length - 1].toUpperCase();
  return kind === "video" ? "视频" : kind === "image" ? "图片" : "文件";
}

export async function copyText(txt) {
  try {
    await navigator.clipboard.writeText(String(txt || ""));
    return true;
  } catch {
    return false;
  }
}
