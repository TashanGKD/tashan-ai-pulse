"""传书附件存储、流式校验、权限隔离与自动清理模块（零外部依赖）。

特性：
- 仅使用 Python 标准库，数据独立落在 `<data_dir>/message_attachments/`
- 内容寻址（SHA-256）去重落盘，彻底杜绝路径穿越与重复占用
- 按魔数 + 扩展名区分 image / video / file，拦截常见可执行程序并防 SVG/HTML 同源 XSS
- 单张图片 ≤ 10 MB，单个视频 / 文件 ≤ 50 MB，单条消息最多 6 个附件
- 自动清理过期孤儿附件（24h）、超期附件（默认 30 天）及超出总磁盘配额（默认 2 GB）的最旧附件
- 支持 HTTP Range 分片读取，确保视频流畅拖动播放
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import time
from typing import Any, BinaryIO
from urllib.parse import quote

CST = timezone(timedelta(hours=8))

MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_VIDEO_BYTES = 50 * 1024 * 1024
MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_UPLOAD_BYTES = 50 * 1024 * 1024
MAX_ATTACHMENTS_PER_MSG = 6

DEFAULT_MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024  # 2 GB
DEFAULT_TTL_DAYS = 30
ORPHAN_TTL_SECONDS = 24 * 3600
MAX_MESSAGES_RETENTION = 5000

_ATT_ID_RE = re.compile(r"^att_[0-9]{14}_[0-9a-f]{8,16}$")

_BLOCKED_EXEC_EXTS = {
    ".exe", ".bat", ".cmd", ".com", ".msi", ".scr", ".pif",
    ".hta", ".vbs", ".vbe", ".jse", ".wsf", ".wsh", ".dll", ".cpl",
}

_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
_VIDEO_EXTS = {".mp4", ".m4v", ".webm", ".mov"}

_CHUNK_SIZE = 65536


def now_iso() -> str:
    return datetime.now(CST).isoformat(timespec="seconds")


def _att_root(data_dir: Path) -> Path:
    root = data_dir / "message_attachments"
    (root / "blobs").mkdir(parents=True, exist_ok=True)
    (root / "tmp").mkdir(parents=True, exist_ok=True)
    return root


def _index_path(data_dir: Path) -> Path:
    return _att_root(data_dir) / "index.json"


def blob_path(data_dir: Path, sha256_hex: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{64}", sha256_hex):
        raise ValueError("invalid_sha256")
    return _att_root(data_dir) / "blobs" / sha256_hex[:2] / sha256_hex


def read_index(data_dir: Path) -> dict[str, Any]:
    p = _index_path(data_dir)
    if not p.exists():
        return {"attachments": {}}
    try:
        obj = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(obj, dict) and isinstance(obj.get("attachments"), dict):
            return obj
    except Exception:
        pass
    return {"attachments": {}}


def write_index(data_dir: Path, data: dict[str, Any]) -> None:
    p = _index_path(data_dir)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".json.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, p)


def is_valid_attachment_id(att_id: str) -> bool:
    return bool(_ATT_ID_RE.fullmatch(str(att_id or "").strip()))


def clean_attachment_filename(raw_name: str) -> str:
    name = str(raw_name or "").replace("\\", "/").split("/")[-1].strip()
    name = re.sub(r'[\x00-\x1f\x7f:*?"<>|]+', "_", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    if not name:
        return "attachment"
    if len(name) > 120:
        stem, dot, ext = name.rpartition(".")
        if dot and len(ext) <= 12 and stem:
            name = stem[: 119 - len(ext)] + "." + ext
        else:
            name = name[:120]
    return name


def _detect_image_magic(header: bytes) -> tuple[str, str] | None:
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return ("image/png", ".png")
    if header.startswith(b"\xff\xd8\xff"):
        return ("image/jpeg", ".jpg")
    if header.startswith((b"GIF87a", b"GIF89a")):
        return ("image/gif", ".gif")
    if len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return ("image/webp", ".webp")
    return None


def _detect_video_magic(header: bytes, ext: str) -> str | None:
    if ext == ".webm" and header.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm"
    if ext in (".mp4", ".m4v") and len(header) >= 12 and header[4:8] == b"ftyp":
        return "video/mp4"
    if ext == ".mov" and len(header) >= 12 and header[4:8] in (b"ftyp", b"moov", b"wide", b"mdat", b"free"):
        return "video/quicktime"
    return None


def classify_attachment(filename: str, header: bytes, declared_mime: str = "") -> tuple[str, str, str]:
    """Return (kind, mime, normalized_filename). Raises ValueError on blocked types."""
    clean_name = clean_attachment_filename(filename)
    ext = Path(clean_name).suffix.lower()
    if ext in _BLOCKED_EXEC_EXTS:
        raise ValueError(f"出于安全考虑，不支持上传 {ext} 可执行程序文件")

    # 1. Image: verified by magic bytes (SVG is intentionally excluded from inline image)
    img_magic = _detect_image_magic(header)
    if img_magic and (ext in _IMAGE_EXTS or not ext or declared_mime.lower().startswith("image/")):
        mime, default_ext = img_magic
        if not ext:
            clean_name = clean_name + default_ext
        return ("image", mime, clean_name)

    # 2. Video: verified by extension + container magic bytes
    if ext in _VIDEO_EXTS:
        vid_mime = _detect_video_magic(header, ext)
        if vid_mime:
            return ("video", vid_mime, clean_name)

    # 3. General file (always downloaded as attachment with nosniff + sandbox)
    guessed, _ = mimetypes.guess_type(clean_name)
    safe_mime = guessed or (declared_mime.split(";")[0].strip().lower() if declared_mime else "") or "application/octet-stream"
    if safe_mime in ("text/html", "application/xhtml+xml", "image/svg+xml", "text/javascript", "application/javascript"):
        safe_mime = "application/octet-stream"
    return ("file", safe_mime, clean_name)


def size_limit_for_kind(kind: str) -> tuple[int, str]:
    if kind == "image":
        return MAX_IMAGE_BYTES, "单张图片不能超过 10 MB"
    if kind == "video":
        return MAX_VIDEO_BYTES, "单个视频不能超过 50 MB"
    return MAX_FILE_BYTES, "单个文件不能超过 50 MB"


def stream_to_temp_and_hash(
    rfile: BinaryIO,
    content_length: int,
    data_dir: Path,
) -> tuple[Path, int, str, bytes]:
    """Stream exact `content_length` bytes to a temp file, returning (tmp_path, size, sha256, header_64)."""
    if content_length <= 0:
        raise ValueError("不能上传空文件")
    if content_length > MAX_UPLOAD_BYTES:
        raise OverflowError("上传文件超过 50 MB 限制")

    tmp_dir = _att_root(data_dir) / "tmp"
    tmp_path = tmp_dir / f"up_{secrets.token_hex(12)}.part"
    hasher = hashlib.sha256()
    header = bytearray()
    total = 0
    remaining = content_length

    try:
        fd = os.open(tmp_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as out:
            while remaining > 0:
                chunk = rfile.read(min(_CHUNK_SIZE, remaining))
                if not chunk:
                    break
                out.write(chunk)
                hasher.update(chunk)
                if len(header) < 64:
                    header.extend(chunk[: 64 - len(header)])
                total += len(chunk)
                remaining -= len(chunk)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except Exception:
            pass
        raise

    if total <= 0:
        tmp_path.unlink(missing_ok=True)
        raise ValueError("不能上传空文件")
    if total != content_length:
        tmp_path.unlink(missing_ok=True)
        raise ValueError("上传中断，文件接收不完整，请重试")

    return tmp_path, total, hasher.hexdigest(), bytes(header)


def finalize_uploaded_attachment(
    data_dir: Path,
    tmp_path: Path,
    size: int,
    sha256_hex: str,
    header: bytes,
    raw_filename: str,
    declared_mime: str,
    uploader_id: str,
) -> dict[str, Any]:
    """Validate, deduplicate blob, record metadata, and prune old/excess attachments.

    Caller MUST hold `_STORE_LOCK`.
    """
    try:
        kind, mime, clean_name = classify_attachment(raw_filename, header, declared_mime)
        limit_bytes, limit_msg = size_limit_for_kind(kind)
        if size > limit_bytes:
            raise OverflowError(limit_msg)

        dst = blob_path(data_dir, sha256_hex)
        dst.parent.mkdir(parents=True, exist_ok=True)
        if dst.exists():
            tmp_path.unlink(missing_ok=True)
        else:
            os.replace(tmp_path, dst)
            try:
                os.chmod(dst, 0o600)
            except Exception:
                pass
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except Exception:
            pass
        raise

    now_ts = time.time()
    att_id = f"att_{datetime.now(CST).strftime('%Y%m%d%H%M%S')}_{secrets.token_hex(4)}"
    rec: dict[str, Any] = {
        "id": att_id,
        "uploader_id": uploader_id,
        "filename": clean_name,
        "kind": kind,
        "mime": mime,
        "size": size,
        "sha256": sha256_hex,
        "created_at": now_iso(),
        "created_ts": now_ts,
        "message_id": "",
        "peer_id": "",
    }

    idx = read_index(data_dir)
    atts: dict[str, dict[str, Any]] = idx.get("attachments") or {}
    atts[att_id] = rec
    idx["attachments"] = atts
    prune_attachments(data_dir, idx, now_ts=now_ts, protected_ids={att_id})
    write_index(data_dir, idx)
    return public_attachment_meta(rec)


def public_attachment_meta(rec: dict[str, Any]) -> dict[str, Any]:
    att_id = str(rec.get("id") or "")
    return {
        "id": att_id,
        "kind": str(rec.get("kind") or "file"),
        "filename": str(rec.get("filename") or "attachment"),
        "mime": str(rec.get("mime") or "application/octet-stream"),
        "size": int(rec.get("size") or 0),
        "url": f"api/messages/attachments/{att_id}",
    }


def bind_attachments_to_message(
    data_dir: Path,
    att_ids: list[str],
    uploader_id: str,
    peer_id: str,
    message_id: str,
) -> list[dict[str, Any]]:
    """Validate and bind uploaded attachments to a new message. Caller MUST hold `_STORE_LOCK`."""
    dedup: list[str] = []
    for raw in att_ids:
        aid = str(raw or "").strip()
        if aid and aid not in dedup:
            dedup.append(aid)
    if len(dedup) > MAX_ATTACHMENTS_PER_MSG:
        raise ValueError(f"单条传书最多附加 {MAX_ATTACHMENTS_PER_MSG} 个附件")
    if not dedup:
        return []

    idx = read_index(data_dir)
    atts: dict[str, dict[str, Any]] = idx.get("attachments") or {}
    bound: list[dict[str, Any]] = []
    for aid in dedup:
        if not is_valid_attachment_id(aid):
            raise ValueError(f"无效附件 ID：{aid}")
        rec = atts.get(aid)
        if not rec:
            raise ValueError(f"附件不存在或已过期：{aid}")
        if rec.get("uploader_id") != uploader_id:
            raise PermissionError("不能引用他人的附件")
        existing_msg = str(rec.get("message_id") or "")
        if existing_msg and existing_msg != message_id:
            raise ValueError("附件已绑定到其他传书，请重新上传")
        bp = blob_path(data_dir, str(rec.get("sha256") or ""))
        if not bp.is_file():
            raise ValueError(f"附件内容已缺失：{rec.get('filename') or aid}")

    for aid in dedup:
        rec = atts[aid]
        rec["message_id"] = message_id
        rec["peer_id"] = peer_id
        bound.append(public_attachment_meta(rec))

    idx["attachments"] = atts
    write_index(data_dir, idx)
    return bound


def prune_attachments(
    data_dir: Path,
    idx: dict[str, Any],
    *,
    now_ts: float | None = None,
    protected_ids: set[str] | None = None,
) -> int:
    """Remove expired orphans, TTL-expired attachments, and excess disk usage oldest-first."""
    now = now_ts if now_ts is not None else time.time()
    protected = protected_ids or set()
    ttl_days = max(1, int(os.environ.get("MESSAGE_ATTACHMENT_TTL_DAYS") or DEFAULT_TTL_DAYS))
    max_total = max(10 * 1024 * 1024, int(os.environ.get("MESSAGE_ATTACHMENT_MAX_TOTAL_BYTES") or DEFAULT_MAX_TOTAL_BYTES))
    ttl_sec = ttl_days * 86400

    atts: dict[str, dict[str, Any]] = idx.get("attachments") or {}
    removed = 0

    # 1. Remove expired orphans (>24h without message_id) and TTL-expired attachments
    for aid in list(atts.keys()):
        if aid in protected:
            continue
        rec = atts[aid]
        created = float(rec.get("created_ts") or 0)
        age = max(0.0, now - created) if created > 0 else 0.0
        is_orphan = not str(rec.get("message_id") or "")
        if (is_orphan and age > ORPHAN_TTL_SECONDS) or (age > ttl_sec):
            del atts[aid]
            removed += 1

    # 2. Enforce total unique blob storage cap (oldest attachment first)
    def _total_unique_bytes() -> int:
        seen_sha: dict[str, int] = {}
        for r in atts.values():
            sha = str(r.get("sha256") or "")
            if sha and sha not in seen_sha:
                seen_sha[sha] = int(r.get("size") or 0)
        return sum(seen_sha.values())

    if _total_unique_bytes() > max_total:
        oldest_ids = sorted(
            (aid for aid in atts.keys() if aid not in protected),
            key=lambda aid: float(atts[aid].get("created_ts") or 0),
        )
        for aid in oldest_ids:
            if _total_unique_bytes() <= max_total:
                break
            del atts[aid]
            removed += 1

    # 3. Garbage-collect unreferenced blob files + stale temp files (>2h)
    referenced_shas = {str(r.get("sha256") or "") for r in atts.values()}
    blobs_dir = _att_root(data_dir) / "blobs"
    if blobs_dir.exists():
        for sub in blobs_dir.iterdir():
            if not sub.is_dir():
                continue
            for bf in sub.iterdir():
                if bf.is_file() and bf.name not in referenced_shas:
                    try:
                        bf.unlink(missing_ok=True)
                    except Exception:
                        pass

    tmp_dir = _att_root(data_dir) / "tmp"
    if tmp_dir.exists():
        for tf in tmp_dir.iterdir():
            try:
                if tf.is_file() and (now - tf.stat().st_mtime) > 7200:
                    tf.unlink(missing_ok=True)
            except Exception:
                pass

    idx["attachments"] = atts
    return removed


def parse_http_range(range_header: str, file_size: int) -> tuple[int, int] | None:
    """Parse single HTTP bytes Range header -> inclusive (start, end), or None if no Range header.

    Raises ValueError if header is invalid or unsatisfiable.
    """
    hdr = str(range_header or "").strip()
    if not hdr:
        return None
    if not hdr.lower().startswith("bytes="):
        raise ValueError("unsupported_range_unit")
    spec = hdr[6:].split(",")[0].strip()
    if "-" not in spec:
        raise ValueError("invalid_range")
    start_s, end_s = spec.split("-", 1)
    start_s, end_s = start_s.strip(), end_s.strip()
    if file_size <= 0:
        raise ValueError("unsatisfiable_range")
    if start_s == "":
        # Suffix range: bytes=-500
        if not end_s.isdigit():
            raise ValueError("invalid_range")
        suffix = int(end_s)
        if suffix <= 0:
            raise ValueError("unsatisfiable_range")
        start = max(0, file_size - suffix)
        end = file_size - 1
    else:
        if not start_s.isdigit():
            raise ValueError("invalid_range")
        start = int(start_s)
        if start >= file_size:
            raise ValueError("unsatisfiable_range")
        if end_s == "":
            end = file_size - 1
        else:
            if not end_s.isdigit():
                raise ValueError("invalid_range")
            end = min(file_size - 1, int(end_s))
            if end < start:
                raise ValueError("unsatisfiable_range")
    return (start, end)


def content_disposition_header(kind: str, filename: str, force_download: bool = False) -> str:
    disp = "attachment" if (force_download or kind not in ("image", "video")) else "inline"
    ascii_fallback = re.sub(r"[^A-Za-z0-9._ -]+", "_", filename).strip() or "attachment"
    encoded = quote(filename, safe="")
    return f'{disp}; filename="{ascii_fallback}"; filename*=UTF-8\'\'{encoded}'


def format_attachment_summary(attachments: list[dict[str, Any]] | None) -> str:
    atts = [a for a in (attachments or []) if isinstance(a, dict)]
    if not atts:
        return ""
    kind_label = {"image": "图片", "video": "视频", "file": "文件"}
    if len(atts) == 1:
        a = atts[0]
        lbl = kind_label.get(str(a.get("kind") or "file"), "文件")
        fn = str(a.get("filename") or "").strip()
        return f"[{lbl}] {fn}" if fn else f"[{lbl}]"
    first = atts[0]
    lbl = kind_label.get(str(first.get("kind") or "file"), "文件")
    fn = str(first.get("filename") or "").strip()
    return f"[{len(atts)} 个附件：{lbl} {fn} 等]" if fn else f"[{len(atts)} 个附件]"
