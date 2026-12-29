#!/usr/bin/env python3
"""Lightweight cross-platform multi-AI token & quota reporter (numbers only).

Collects local token usage across:
  - Antigravity / Gemini (Desktop brain transcripts or AUP agy CLI ledger)
  - Codex CLI (~/.codex/sessions/**/*.jsonl)
  - Claude Code (~/.claude/projects/**/*.jsonl)
  - DeepSeek Harness ($DSH_HOME/sessions/*/*/session[.vN].jsonl[.zstd])

Privacy guarantee:
  - Reports numeric token counters, model names, activity timestamps, and optional
    `agy usage` remaining percentages.
  - Session logs are parsed locally. No prompts, code or log bodies are uploaded.

Uses a local file-fingerprint cache (~/.tashan-quota/scan_cache.json) so
periodic 5-minute runs only re-scan modified files (< 0.5s).
Compressed DSH logs use Python 3.14+ compression.zstd or optional zstandard.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import sys
import time
from typing import Any
import urllib.request


CST = timezone(timedelta(hours=8))
AGENT_VERSION = "3.2.0"
DEFAULT_RELEASE_BASE = "https://preview.tashan.ac.cn/quota"
CACHE_VERSION = 2
MAX_FILE_BYTES = 250 * 1024 * 1024  # Skip pathological >250MB single logs to stay fast
LOOKBACK_DAYS = 30  # Only scan files modified within last 30 days on desktop


def merge_minute_intervals(minutes: set[int] | list[int], max_gap: int) -> set[int]:
    """Expand sorted minute-of-day marks (0..1439) by bridging gaps <= max_gap minutes."""
    if not minutes:
        return set()
    pts = sorted(m for m in set(minutes) if 0 <= m < 1440)
    if not pts:
        return set()
    covered: set[int] = set()
    start = prev = pts[0]
    for m in pts[1:]:
        if m - prev <= max_gap:
            prev = m
        else:
            covered.update(range(start, prev + 1))
            start = prev = m
    covered.update(range(start, prev + 1))
    return covered


def build_slots_96(covered_minutes: set[int]) -> str:
    """Encode 0..1439 active minutes into 96 x 15-min intensity digits ('0'..'9')."""
    counts = [0] * 96
    for m in covered_minutes:
        if 0 <= m < 1440:
            counts[m // 15] += 1
    # Map 0 -> '0', 1..15 -> '1'..'9'
    out = []
    for c in counts:
        if c <= 0:
            out.append("0")
        else:
            lvl = min(9, max(1, (c * 9 + 14) // 15))
            out.append(str(lvl))
    return "".join(out)


def empty_bucket() -> dict[str, int]:
    return {"calls": 0, "input": 0, "output": 0, "thinking": 0, "cache_read": 0}


def add_bucket(dst: dict[str, int], src: dict[str, int]) -> None:
    dst["calls"] += int(src.get("calls") or 0)
    dst["input"] += int(src.get("input") or 0)
    dst["output"] += int(src.get("output") or 0)
    dst["thinking"] += int(src.get("thinking") or 0)
    dst["cache_read"] += int(src.get("cache_read") or 0)


def parse_iso_cst(ts_raw: Any) -> datetime | None:
    if not ts_raw:
        return None
    try:
        dt = datetime.fromisoformat(str(ts_raw).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=CST)
        return dt.astimezone(CST)
    except Exception:
        return None


def parse_agy_usage_output(raw: str) -> dict[str, Any]:
    quota: dict[str, Any] = {}
    for line in raw.splitlines():
        parts = [p.strip() for p in re.split(r"\t+|\s{2,}", line.strip()) if p.strip()]
        if len(parts) < 3:
            continue
        family, metric, val = parts[0].lower(), parts[1].lower(), parts[2]
        reset = parts[3] if len(parts) >= 4 else None
        pct_match = re.match(r"^(\d+)%$", val)
        pct = int(pct_match.group(1)) if pct_match else None
        if "gemini" in family and "weekly" in metric:
            quota["gemini_weekly_remaining_pct"] = pct
            if reset:
                quota["gemini_weekly_reset"] = reset
        elif "gemini" in family and "five hour" in metric:
            quota["gemini_5h_remaining_pct"] = pct
            if reset:
                quota["gemini_5h_reset"] = reset
        elif ("claude" in family or "gpt" in family) and "weekly" in metric:
            quota["claude_gpt_weekly_remaining_pct"] = pct
            if reset:
                quota["claude_gpt_weekly_reset"] = reset
    return quota


def fetch_agy_quota(proxy: str = "") -> dict[str, Any]:
    env = os.environ.copy()
    env.pop("DBUS_SESSION_BUS_ADDRESS", None)
    env.setdefault("SSH_CONNECTION", "127.0.0.1 0 127.0.0.1 22")
    local_bin = str(Path.home() / ".local" / "bin")
    env["PATH"] = f"{local_bin}:/usr/local/bin:/usr/bin:/bin:{env.get('PATH', '')}"
    if proxy:
        for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY"):
            env[k] = proxy
        env.setdefault("NO_PROXY", "127.0.0.1,localhost")
    try:
        proc = subprocess.run(["agy", "usage"], capture_output=True, text=True, timeout=10, env=env)
        if proc.returncode == 0 and proc.stdout.strip():
            return parse_agy_usage_output(proc.stdout)
    except Exception:
        pass
    return {}


def scan_antigravity_file(path: Path) -> dict[str, Any]:
    """Return {by_day, by_day_model, human_mins, ai_mins, human_turns}."""
    by_day: dict[str, dict[str, int]] = defaultdict(empty_bucket)
    by_day_model: dict[str, dict[str, int]] = defaultdict(empty_bucket)
    human_mins: dict[str, set[int]] = defaultdict(set)
    ai_mins: dict[str, set[int]] = defaultdict(set)
    human_turns: dict[str, int] = defaultdict(int)
    with path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            has_tok = ("input_tokens" in line or "output_tokens" in line)
            has_evt = ('"USER_INPUT"' in line or '"MODEL"' in line)
            if not has_tok and not has_evt:
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            dt = parse_iso_cst(o.get("created_at"))
            day = dt.strftime("%Y-%m-%d") if dt else "unknown"
            mod = (dt.hour * 60 + dt.minute) if dt else -1
            src = o.get("source")
            typ = o.get("type")
            if dt and src == "USER_EXPLICIT" and typ == "USER_INPUT":
                human_mins[day].add(mod)
                human_turns[day] += 1
            elif dt and src == "MODEL":
                ai_mins[day].add(mod)

            if not has_tok:
                continue
            it = int(o.get("input_tokens") or 0)
            ot = int(o.get("output_tokens") or 0)
            ct = int(o.get("cache_read_tokens") or 0)
            if it == 0 and ot == 0 and ct == 0:
                continue
            if dt:
                ai_mins[day].add(mod)
            model = str(o.get("model") or "gemini-unknown")
            rec = {"calls": 1, "input": it, "output": ot, "thinking": 0, "cache_read": ct}
            add_bucket(by_day[day], rec)
            add_bucket(by_day_model[f"{day}|{model}"], rec)
    return {
        "by_day": dict(by_day),
        "by_day_model": dict(by_day_model),
        "human_mins": {k: sorted(v) for k, v in human_mins.items()},
        "ai_mins": {k: sorted(v) for k, v in ai_mins.items()},
        "human_turns": dict(human_turns),
    }


def scan_codex_file(path: Path) -> dict[str, Any]:
    """Parse Codex rollout JSONL using event_msg(token_count).last_token_usage + human/AI activity timestamps.
    Normalizes input = max(0, input_tokens - cached_input_tokens) so口径 aligns with Antigravity/Claude.
    """
    by_day: dict[str, dict[str, int]] = defaultdict(empty_bucket)
    by_day_model: dict[str, dict[str, int]] = defaultdict(empty_bucket)
    human_mins: dict[str, set[int]] = defaultdict(set)
    ai_mins: dict[str, set[int]] = defaultdict(set)
    human_turns: dict[str, int] = defaultdict(int)
    current_model = "codex-unknown"
    prev_total_sig: tuple[int, int, int] | None = None

    with path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            if '"turn_context"' in line and '"model"' in line:
                try:
                    o = json.loads(line)
                    m = (o.get("payload") or {}).get("model")
                    if m:
                        current_model = str(m)
                except Exception:
                    pass
                continue
            is_tok = '"token_count"' in line
            is_resp = '"response_item"' in line
            if not is_tok and not is_resp:
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            payload = o.get("payload") or {}
            if not isinstance(payload, dict):
                continue
            dt = parse_iso_cst(o.get("timestamp"))
            day = dt.strftime("%Y-%m-%d") if dt else "unknown"
            mod = (dt.hour * 60 + dt.minute) if dt else -1

            if o.get("type") == "response_item":
                pt = payload.get("type")
                role = payload.get("role")
                if dt and pt == "message" and role == "user":
                    human_mins[day].add(mod)
                    human_turns[day] += 1
                elif dt and (pt in ("reasoning", "custom_tool_call", "function_call") or (pt == "message" and role == "assistant")):
                    ai_mins[day].add(mod)
                continue

            if payload.get("type") != "token_count":
                continue
            info = payload.get("info") or {}
            tot = info.get("total_token_usage") or {}
            last = info.get("last_token_usage") or {}
            if not last:
                continue
            # Deduplicate identical consecutive token_count snapshots
            sig = (int(tot.get("input_tokens") or 0), int(tot.get("output_tokens") or 0), int(tot.get("cached_input_tokens") or 0))
            if sig == prev_total_sig:
                continue
            prev_total_sig = sig

            raw_in = int(last.get("input_tokens") or 0)
            cached = int(last.get("cached_input_tokens") or 0)
            new_in = max(0, raw_in - cached)
            out_tok = int(last.get("output_tokens") or 0)
            think_tok = int(last.get("reasoning_output_tokens") or 0)
            if new_in == 0 and out_tok == 0 and cached == 0:
                continue
            if dt:
                ai_mins[day].add(mod)
            rec = {"calls": 1, "input": new_in, "output": out_tok, "thinking": think_tok, "cache_read": cached}
            add_bucket(by_day[day], rec)
            add_bucket(by_day_model[f"{day}|{current_model}"], rec)
    return {
        "by_day": dict(by_day),
        "by_day_model": dict(by_day_model),
        "human_mins": {k: sorted(v) for k, v in human_mins.items()},
        "ai_mins": {k: sorted(v) for k, v in ai_mins.items()},
        "human_turns": dict(human_turns),
    }


def scan_claude_file(path: Path) -> dict[str, Any]:
    """Parse Claude Code session JSONL, deduplicating streaming assistant updates by message.id + human/AI activity."""
    by_msg: dict[str, tuple[str, str, dict[str, int]]] = {}
    human_mins: dict[str, set[int]] = defaultdict(set)
    ai_mins: dict[str, set[int]] = defaultdict(set)
    human_turns: dict[str, int] = defaultdict(int)
    with path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            has_asst = ('"usage"' in line and '"assistant"' in line)
            has_user = ('"type":"user"' in line or '"type": "user"' in line)
            if not has_asst and not has_user:
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            dt = parse_iso_cst(o.get("timestamp"))
            day = dt.strftime("%Y-%m-%d") if dt else "unknown"
            mod = (dt.hour * 60 + dt.minute) if dt else -1
            if o.get("type") == "user" and dt:
                msg = o.get("message") or {}
                content = msg.get("content") if isinstance(msg, dict) else None
                # Exclude tool_result blocks so only genuine human inputs are counted
                is_tool_res = isinstance(content, list) and any(
                    isinstance(b, dict) and b.get("type") == "tool_result" for b in content
                )
                if not is_tool_res:
                    human_mins[day].add(mod)
                    human_turns[day] += 1
                else:
                    ai_mins[day].add(mod)
                continue
            if not has_asst:
                continue
            msg = o.get("message") or {}
            if not isinstance(msg, dict) or not msg.get("usage"):
                continue
            if dt:
                ai_mins[day].add(mod)
            u = msg["usage"]
            it = int(u.get("input_tokens") or 0) + int(u.get("cache_creation_input_tokens") or 0)
            ot = int(u.get("output_tokens") or 0)
            ct = int(u.get("cache_read_input_tokens") or 0)
            if it == 0 and ot == 0 and ct == 0 and isinstance(u.get("iterations"), list):
                for item in u["iterations"]:
                    if isinstance(item, dict):
                        it += int(item.get("input_tokens") or 0) + int(item.get("cache_creation_input_tokens") or 0)
                        ot += int(item.get("output_tokens") or 0)
                        ct += int(item.get("cache_read_input_tokens") or 0)
            if it == 0 and ot == 0 and ct == 0:
                continue
            mid = str(msg.get("id") or o.get("uuid") or f"line-{len(by_msg)}")
            model = str(msg.get("model") or "claude-unknown")
            by_msg[mid] = (day, model, {"calls": 1, "input": it, "output": ot, "thinking": 0, "cache_read": ct})

    by_day: dict[str, dict[str, int]] = defaultdict(empty_bucket)
    by_day_model: dict[str, dict[str, int]] = defaultdict(empty_bucket)
    for day, model, rec in by_msg.values():
        add_bucket(by_day[day], rec)
        add_bucket(by_day_model[f"{day}|{model}"], rec)
    return {
        "by_day": dict(by_day),
        "by_day_model": dict(by_day_model),
        "human_mins": {k: sorted(v) for k, v in human_mins.items()},
        "ai_mins": {k: sorted(v) for k, v in ai_mins.items()},
        "human_turns": dict(human_turns),
    }


_DSH_LOG = re.compile(r"session(?:\.v([1-9][0-9]*))?\.jsonl(\.zstd)?")


def dsh_logs(root: Path):
    """Select one canonical generation per session, across all workspaces."""
    selected = {}
    for path in root.glob("*/*/session*.jsonl*"):
        match = _DSH_LOG.fullmatch(path.name)
        if not match or path.is_symlink() or path.parent.is_symlink() or path.parent.parent.is_symlink():
            continue
        if not path.is_file():
            continue
        rank = (int(match[1] or 0), bool(match[2]))
        if path.parent not in selected or rank > selected[path.parent][0]:
            selected[path.parent] = (rank, path)
    for _, path in selected.values():
        yield path


def dsh_root() -> Path:
    home = os.environ.get("DSH_HOME", "").strip()
    return (Path(home) if home else Path.home() / ".dsh") / "sessions"


def _dsh_key(path: Path) -> str:
    return "dsh:" + hashlib.sha256(os.fsencode(path.parent)).hexdigest()


def _dsh_open(path: Path):
    if path.suffix != ".zstd":
        return path.open("rb")
    # Both readers stream concatenated frames (DSH writes one per flush).
    try:
        from compression import zstd
    except ImportError:
        try:
            import zstandard as zstd
        except ImportError:
            import warnings
            warnings.warn("DSH .zstd logs skipped: use Python 3.14+ or install zstandard")
            raise
        return io.BufferedReader(zstd.open(path, "rb"))
    return zstd.open(path, "rb")


def _dsh_usage(data: dict) -> dict:
    if isinstance(data.get("usage"), dict):
        return data["usage"]
    stream = data.get("stream")
    if isinstance(stream, list):
        for record in reversed(stream):
            chunk = record.get("chunk") if isinstance(record, dict) else None
            if isinstance(chunk, dict) and chunk.get("type") == "usage":
                return chunk["usage"] if isinstance(chunk.get("usage"), dict) else {}
    return {}


def scan_dsh_file(path: Path) -> dict[str, Any]:
    """Fold durable DSH settlements, never stream deltas or cumulative snapshots."""
    calls = []
    human = []
    last_step = None
    last_seq = -1
    latest_ms = (time.time() + 60) * 1000
    with _dsh_open(path) as f:
        first = f.readline(MAX_FILE_BYTES + 1)
        header = json.loads(first)
        if not isinstance(header, dict) or header.get("type") != "session":
            return {}
        subagent = header.get("origin") == "subagent"
        awaiting_cut = header.get("isSeeded") is True
        size = len(first)
        while True:
            line = f.readline(MAX_FILE_BYTES - size + 1)
            if not line:
                break
            size += len(line)
            if size > MAX_FILE_BYTES:
                raise ValueError("DSH log exceeds decompressed size limit")
            try:
                event = json.loads(line)
            except (ValueError, RecursionError):
                continue
            if not isinstance(event, dict) or not isinstance(event.get("data"), dict):
                continue
            kind, data = event.get("type"), event["data"]
            seq = event.get("seq")
            if type(seq) is not int or seq <= last_seq:
                continue
            last_seq = seq
            if kind == "session/end-seed" and data.get("inherited") is True:
                # A fork contains a copy of the parent's history up to the last cut.
                awaiting_cut = False
                calls.clear()
                human.clear()
                last_step = None
                continue
            if awaiting_cut:
                continue
            step = (data.get("turn"), data.get("step"))
            if kind == "llm/retry-started" and step == last_step:
                last_step = None
            ms = event.get("time")
            if type(ms) not in (int, float) or not 0 < ms <= latest_ms:
                continue
            ts = ms / 1000
            if kind == "user/message" and not subagent:
                source = data.get("source")
                if isinstance(source, dict) and source.get("kind") == "user":
                    human.append(ts)
            if kind not in ("assistant/message", "assistant/attempt"):
                continue
            usage = _dsh_usage(data)
            counts = [usage.get(k, 0) for k in ("inputTokens", "cacheWriteTokens", "outputTokens",
                                                "reasoningTokens", "cacheReadTokens")]
            if any(type(n) is not int or n < 0 for n in counts) or not any(counts):
                continue
            inp, write, out, thinking, read = counts
            # DSH buckets are disjoint. Match Claude's treatment of cache creation.
            rec = dict(calls=1, input=inp + write, output=out, thinking=thinking, cache_read=read)
            message = data.get("message")
            source = message.get("source") if isinstance(message, dict) else None
            model = source.get("model") if isinstance(source, dict) else None
            if not isinstance(model, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,95}", model):
                model = "dsh-unknown"
            # Same turn/step replaces its last sample until an explicit retry.
            if step == last_step and None not in step:
                calls.pop()
            calls.append((ts, model, rec))
            last_step = step

    by_day = defaultdict(empty_bucket)
    by_model = defaultdict(empty_bucket)
    turns = defaultdict(int)
    human_mins, ai_mins = defaultdict(set), defaultdict(set)
    for ts in human:
        dt = datetime.fromtimestamp(ts, CST)
        day = dt.date().isoformat()
        human_mins[day].add(dt.hour * 60 + dt.minute)
        turns[day] += 1
    for ts, model, rec in calls:
        dt = datetime.fromtimestamp(ts, CST)
        day = dt.date().isoformat()
        ai_mins[day].add(dt.hour * 60 + dt.minute)
        add_bucket(by_day[day], rec)
        add_bucket(by_model[f"{day}|{model}"], rec)
    recent = time.time() - 86400
    return {
        "by_day": dict(by_day), "by_day_model": dict(by_model),
        "human_mins": {k: sorted(v) for k, v in human_mins.items()},
        "ai_mins": {k: sorted(v) for k, v in ai_mins.items()}, "human_turns": dict(turns),
        "human_ts": [t for t in human if t >= recent],
        "samples": [[ts, r["input"], r["output"], r["cache_read"]] for ts, _, r in calls if ts >= recent],
    }


def write_today_summary(cache_path: Path, day: str, totals: dict, activities: list) -> None:
    """Only today's numeric aggregates, never identifiers, file paths or minute grids."""
    target = cache_path.with_name("today_summary.json")
    if target == cache_path:
        return
    active = next((row for row in activities if row["date"] == day), {})
    member = {f"today_{field}": int(totals.get(field, 0)) for field in ("calls", "input", "output")}
    member["today_cache"] = int(totals.get("cache_read", 0))
    for field in ("human_min", "ai_min", "ai_only_min", "human_turns"):
        member["today_" + field] = int(active.get(field, 0))
    summary = {"version": 1, "date": day, "member": member}
    temp = None
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile("w", dir=target.parent, prefix=".pet-", suffix=".tmp",
                                         encoding="utf-8", delete=False) as handle:
            temp = Path(handle.name)
            json.dump(summary, handle, separators=(",", ":"))
        os.replace(temp, target)
    except OSError:
        # A read-only cache must never interrupt reporting or corrupt the last snapshot.
        if temp is not None:
            try:
                temp.unlink(missing_ok=True)
            except OSError:
                pass


def collect_desktop_all_tools(cache_path: Path, *, dsh_sessions: dict | None = None) -> dict[str, Any]:
    now = datetime.now(CST)
    today_str = now.strftime("%Y-%m-%d")
    cutoff_7d_str = (now - timedelta(days=6)).strftime("%Y-%m-%d")
    min_mtime = time.time() - LOOKBACK_DAYS * 86400

    cache: dict[str, Any] = {"version": CACHE_VERSION, "files": {}}
    if cache_path.exists():
        try:
            loaded = json.loads(cache_path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict) and loaded.get("version") == CACHE_VERSION and isinstance(loaded.get("files"), dict):
                cache = loaded
        except Exception:
            pass
    cached_files: dict[str, Any] = cache["files"]

    sources = [
        ("antigravity", Path.home() / ".gemini" / "antigravity" / "brain", "*/.system_generated/logs/transcript.jsonl", scan_antigravity_file),
        ("codex", Path.home() / ".codex" / "sessions", "**/*.jsonl", scan_codex_file),
        ("dsh", dsh_root(), None, scan_dsh_file),
        ("claude", Path.home() / ".claude" / "projects", "**/*.jsonl", scan_claude_file),
    ]

    scopes = {"today": empty_bucket(), "7d": empty_bucket(), "all": empty_bucket()}
    by_tool: dict[str, dict[str, dict[str, int]]] = {}
    by_day: dict[str, dict[str, int]] = defaultdict(empty_bucket)
    by_model_7d: dict[str, dict[str, int]] = defaultdict(empty_bucket)
    all_human_mins: dict[str, set[int]] = defaultdict(set)
    all_ai_mins: dict[str, set[int]] = defaultdict(set)
    all_human_turns: dict[str, int] = defaultdict(int)
    cache_dirty = False

    for tool_name, base_dir, pattern, scanner in sources:
        if not base_dir.exists():
            continue
        t_scopes = {"today": empty_bucket(), "7d": empty_bucket(), "all": empty_bucket()}
        has_any = False

        paths = dsh_logs(base_dir) if pattern is None else base_dir.glob(pattern)
        for p in paths:
            try:
                st = p.stat()
            except OSError:
                continue
            if st.st_size == 0 or st.st_size > MAX_FILE_BYTES:
                continue
            key = _dsh_key(p) + "/" + p.name if tool_name == "dsh" else str(p)
            ent = cached_files.get(key)
            # Only re-scan if uncached or modified; skip uncached files older than LOOKBACK_DAYS
            if ent and ent.get("mtime_ns") == st.st_mtime_ns and ent.get("size") == st.st_size:
                parsed = ent["data"]
            else:
                if not ent and st.st_mtime < min_mtime:
                    continue
                try:
                    parsed = scanner(p)
                except Exception:
                    continue
                cached_files[key] = {"mtime_ns": st.st_mtime_ns, "size": st.st_size, "data": parsed}
                cache_dirty = True

            if tool_name == "dsh" and dsh_sessions is not None:
                dsh_sessions[_dsh_key(p)] = parsed
            for day, b in (parsed.get("by_day") or {}).items():
                has_any = True
                add_bucket(t_scopes["all"], b)
                add_bucket(scopes["all"], b)
                if day != "unknown":
                    add_bucket(by_day[day], b)
                if day == today_str:
                    add_bucket(t_scopes["today"], b)
                    add_bucket(scopes["today"], b)
                if day != "unknown" and day >= cutoff_7d_str:
                    add_bucket(t_scopes["7d"], b)
                    add_bucket(scopes["7d"], b)

            for dm_key, b in (parsed.get("by_day_model") or {}).items():
                if "|" not in dm_key:
                    continue
                day, model = dm_key.split("|", 1)
                if day != "unknown" and day >= cutoff_7d_str:
                    add_bucket(by_model_7d[f"[{tool_name}] {model}"], b)

            for day, mins in (parsed.get("human_mins") or {}).items():
                if day != "unknown":
                    all_human_mins[day].update(mins)
            for day, mins in (parsed.get("ai_mins") or {}).items():
                if day != "unknown":
                    all_ai_mins[day].update(mins)
            for day, cnt in (parsed.get("human_turns") or {}).items():
                if day != "unknown":
                    all_human_turns[day] += int(cnt or 0)

        if has_any:
            by_tool[tool_name] = t_scopes

    if cache_dirty:
        try:
            cache_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = cache_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, cache_path)
        except Exception:
            pass

    activity_days = sorted(set(by_day.keys()) | set(all_human_mins.keys()) | set(all_ai_mins.keys()))[-14:]
    activity_by_day = []
    for d in activity_days:
        h_cov = merge_minute_intervals(all_human_mins.get(d, set()), max_gap=5)
        a_cov = merge_minute_intervals(all_ai_mins.get(d, set()), max_gap=3)
        ai_only = a_cov - h_cov
        activity_by_day.append({
            "date": d,
            "human_turns": int(all_human_turns.get(d, 0)),
            "human_min": len(h_cov),
            "ai_min": len(a_cov),
            "ai_only_min": len(ai_only),
            "human_slots": build_slots_96(h_cov),
            "ai_slots": build_slots_96(a_cov),
        })

    write_today_summary(cache_path, today_str, scopes["today"], activity_by_day)
    return {
        "source_kind": "multi_ai_desktop",
        "scopes": scopes,
        "by_tool": by_tool,
        "by_day": [{"date": k, **by_day[k]} for k in sorted(by_day.keys())[-14:]],
        "by_model_7d": [
            {"model": k, **v}
            for k, v in sorted(by_model_7d.items(), key=lambda kv: kv[1]["input"] + kv[1]["output"], reverse=True)[:12]
        ],
        "activity_by_day": activity_by_day,
    }


def collect_from_ledger(ledger_path: Path, cache_path: Path | None = None) -> dict[str, Any]:
    now = datetime.now(CST)
    today_str = now.strftime("%Y-%m-%d")
    cutoff_7d = now - timedelta(days=7)

    scopes = {"today": empty_bucket(), "7d": empty_bucket(), "all": empty_bucket()}
    by_day: dict[str, dict[str, int]] = defaultdict(empty_bucket)
    by_model_7d: dict[str, dict[str, int]] = defaultdict(empty_bucket)
    all_ai_mins: dict[str, set[int]] = defaultdict(set)
    all_human_mins: dict[str, set[int]] = defaultdict(set)
    all_human_turns: dict[str, int] = defaultdict(int)
    last_quota: dict[str, Any] = {}

    if ledger_path.exists():
        with ledger_path.open("r", encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    r = json.loads(line)
                except Exception:
                    continue
                if r.get("quota"):
                    last_quota = r["quota"]
                d = r.get("delta") or {}
                rec = {
                    "calls": 1,
                    "input": int(d.get("input_tokens") or 0),
                    "output": int(d.get("output_tokens") or 0),
                    "thinking": int(d.get("thinking_tokens") or 0),
                    "cache_read": int(d.get("cache_read_tokens") or 0),
                }
                ts_str = str(r.get("timestamp") or "")
                dt = parse_iso_cst(ts_str)
                day = dt.date().isoformat() if dt else "unknown"

                add_bucket(scopes["all"], rec)
                if day != "unknown":
                    add_bucket(by_day[day], rec)
                    if dt:
                        mod = dt.hour * 60 + dt.minute
                        dur_min = max(1, min(60, int((r.get("elapsed_s") or r.get("duration_s") or 60) // 60) + 1))
                        for offset in range(dur_min):
                            if mod + offset < 1440:
                                all_ai_mins[day].add(mod + offset)
                        if r.get("sender"):
                            all_human_mins[day].add(mod)
                            all_human_turns[day] += 1
                if day == today_str:
                    add_bucket(scopes["today"], rec)
                if dt and dt >= cutoff_7d:
                    add_bucket(scopes["7d"], rec)
                    add_bucket(by_model_7d["[antigravity] agy-cli-gemini"], rec)

    activity_days = sorted(set(by_day.keys()) | set(all_ai_mins.keys()))[-14:]
    activity_by_day = []
    for d_key in activity_days:
        h_cov = merge_minute_intervals(all_human_mins.get(d_key, set()), max_gap=5)
        a_cov = merge_minute_intervals(all_ai_mins.get(d_key, set()), max_gap=3)
        activity_by_day.append({
            "date": d_key,
            "human_turns": int(all_human_turns.get(d_key, 0)),
            "human_min": len(h_cov),
            "ai_min": len(a_cov),
            "ai_only_min": len(a_cov - h_cov),
            "human_slots": build_slots_96(h_cov),
            "ai_slots": build_slots_96(a_cov),
        })

    if cache_path is not None:
        write_today_summary(cache_path, today_str, scopes["today"], activity_by_day)
    return {
        "source_kind": "agy_cli_ledger",
        "scopes": scopes,
        "by_tool": {"antigravity": scopes},
        "by_day": [{"date": k, **by_day[k]} for k in sorted(by_day.keys())[-14:]],
        "by_model_7d": [{"model": k, **v} for k, v in by_model_7d.items()],
        "activity_by_day": activity_by_day,
        "fallback_quota": last_quota,
    }


_WL_UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)
_WL_CODEX_EXEC_RE = re.compile(r"(?:^|[;&|\s'\"])(?:[^\s'\"]*\/)?codex\s+exec\b(?!\s+--help)", re.M)


def _wl_parse_iso(ts_str: Any) -> float | None:
    if not ts_str:
        return None
    if isinstance(ts_str, (int, float)):
        v = float(ts_str)
        return v / 1000.0 if v > 1e12 else v
    try:
        s = str(ts_str).strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except Exception:
        return None


def _wl_merge_spans(events: list[tuple[float, int]], gap_sec: float = 240.0) -> list[list[int]]:
    if not events:
        return []
    events.sort(key=lambda x: x[0])
    spans: list[list[float]] = [[events[0][0], events[0][0] + 45.0, float(events[0][1])]]
    for ts, tok in events[1:]:
        if ts - spans[-1][1] <= gap_sec:
            spans[-1][1] = max(spans[-1][1], ts + 45.0)
            spans[-1][2] += tok
        else:
            spans.append([ts, ts + 45.0, float(tok)])
    return [[int(s), int(e), int(t)] for s, e, t in spans]


def _dsh_worldline(nodes: dict, sessions: dict, cutoff: float, now: float) -> None:
    for cid, parsed in sessions.items():
        points = [(t, i, o, c) for t, i, o, c in parsed.get("samples", []) if cutoff <= t <= now]
        if not points:
            continue
        spans = _wl_merge_spans([(t, i + o) for t, i, o, _ in points])
        nodes[cid] = {
            "id": cid, "engine": "dsh", "relation": "root", "parent_id": None,
            "first_ts": spans[0][0], "last_ts": spans[-1][1],
            "input": sum(p[1] for p in points), "output": sum(p[2] for p in points),
            "cache_read": sum(p[3] for p in points), "calls": len(points), "spans": spans,
            "human_ts": [t for t in parsed.get("human_ts", []) if cutoff <= t <= now],
        }


def build_worldline_24h(now_ts: float | None = None, write_local_map: bool = True,
                        *, dsh_sessions: dict | None = None) -> dict[str, Any]:
    """Build strictly anonymized 24h multi-agent worldline topology (NO titles, NO prompts, NO paths)."""
    now = float(now_ts if now_ts is not None else time.time())
    cutoff = now - 86400.0
    raw_nodes: dict[str, dict[str, Any]] = {}
    local_titles: dict[str, str] = {}

    # 1) Antigravity / Gemini
    brain = Path.home() / ".gemini" / "antigravity" / "brain"
    if brain.exists():
        for d in brain.iterdir():
            if not d.is_dir():
                continue
            log = d / ".system_generated" / "logs" / "transcript.jsonl"
            try:
                if not log.exists() or log.stat().st_mtime < cutoff:
                    continue
            except OSError:
                continue
            cid = d.name.lower()
            fp_raw = ""
            human_ts: list[float] = []
            work_ev: list[tuple[float, int]] = []
            sub_spawns: list[dict[str, Any]] = []
            codex_calls: list[float] = []
            pending_sub: list[dict[str, Any]] = []
            t_in = t_out = t_cr = calls = 0
            birth: float | None = None
            try:
                with log.open("r", encoding="utf-8", errors="replace") as f:
                    for line in f:
                        if not line.strip():
                            continue
                        try:
                            obj = json.loads(line)
                        except Exception:
                            continue
                        t = obj.get("type")
                        ts = _wl_parse_iso(obj.get("created_at"))
                        if ts and (birth is None or ts < birth):
                            birth = ts
                        if t == "USER_INPUT":
                            if not fp_raw and isinstance(obj.get("content"), str):
                                m = re.search(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", obj["content"], re.S)
                                fp_raw = re.sub(r"\s+", " ", (m.group(1) if m else obj["content"])).strip()[:160]
                            if ts and ts >= cutoff:
                                human_ts.append(ts)
                        elif t == "PLANNER_RESPONSE":
                            inp = int(obj.get("input_tokens") or 0)
                            out = int(obj.get("output_tokens") or 0)
                            cr = int(obj.get("cache_read_tokens") or 0)
                            ni = max(0, inp - cr) if inp >= cr else inp
                            if ts and ts >= cutoff:
                                t_in += ni
                                t_out += out
                                t_cr += cr
                                calls += 1
                                work_ev.append((ts, ni + out))
                            for tc in (obj.get("tool_calls") or []):
                                if not isinstance(tc, dict):
                                    continue
                                nm = str(tc.get("name") or "")
                                args = tc.get("arguments") or tc.get("args") or {}
                                if isinstance(args, str):
                                    try:
                                        args = json.loads(args)
                                    except Exception:
                                        args = {}
                                if nm == "invoke_subagent":
                                    pending_sub.append({"ts": ts})
                                elif nm == "run_command" and ts and ts >= cutoff and isinstance(args, dict):
                                    cmd = str(args.get("CommandLine") or "")
                                    if _WL_CODEX_EXEC_RE.search(cmd) or ("CODEX=" in cmd and " exec " in cmd):
                                        codex_calls.append(ts)
                        elif t == "GENERIC" and pending_sub:
                            content = str(obj.get("content") or "")
                            if "conversationId" in content or "conversation_id" in content:
                                for uid in _WL_UUID_RE.findall(content):
                                    if uid.lower() != cid:
                                        info = pending_sub.pop(0)
                                        info["child_id"] = uid.lower()
                                        sub_spawns.append(info)
                                        break
            except OSError:
                continue
            if calls == 0 and not sub_spawns:
                continue
            spans = _wl_merge_spans(work_ev)
            raw_nodes[cid] = {
                "id": cid,
                "engine": "antigravity",
                "relation": "root",
                "parent_id": None,
                "spawn_ts": None,
                "fp_hash": hashlib.md5(fp_raw.encode("utf-8", errors="ignore")).hexdigest()[:10] if fp_raw else "",
                "birth_ts": birth or (spans[0][0] if spans else cutoff),
                "first_ts": spans[0][0] if spans else int(cutoff),
                "last_ts": spans[-1][1] if spans else int(now),
                "input": t_in, "output": t_out, "cache_read": t_cr, "calls": calls,
                "spans": spans,
                "human_ts": human_ts,
                "sub_spawns": sub_spawns,
                "codex_calls": codex_calls,
            }
            if fp_raw:
                local_titles[cid] = fp_raw[:48]

    for pid, p in list(raw_nodes.items()):
        for sp in p.get("sub_spawns") or []:
            ch = sp.get("child_id")
            if ch in raw_nodes:
                raw_nodes[ch]["parent_id"] = pid
                raw_nodes[ch]["relation"] = "spawn"
                raw_nodes[ch]["spawn_ts"] = sp.get("ts") or raw_nodes[ch]["first_ts"]

    by_fp: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for n in raw_nodes.values():
        if n["engine"] == "antigravity" and n["relation"] == "root" and n.get("fp_hash"):
            by_fp[n["fp_hash"]].append(n)
    for grp in by_fp.values():
        if len(grp) > 1:
            grp.sort(key=lambda x: (x["birth_ts"], -(x["input"] + x["output"])))
            orig = grp[0]["id"]
            for br in grp[1:]:
                br["parent_id"] = orig
                br["relation"] = "fork"
                br["spawn_ts"] = br["first_ts"]

    # 2) Codex sessions
    cdx_root = Path.home() / ".codex" / "sessions"
    if cdx_root.exists():
        for fp in cdx_root.rglob("*.jsonl"):
            try:
                if fp.stat().st_mtime < cutoff:
                    continue
            except OSError:
                continue
            cid = fp.stem.lower()
            src_kind = "unknown"
            parent_id = None
            created_ts = None
            work_ev = []
            human_ts = []
            t_in = t_out = t_cr = calls = 0
            prev_tot = None
            try:
                with fp.open("r", encoding="utf-8", errors="replace") as f:
                    for idx, line in enumerate(f):
                        if idx > 0 and '"token_count"' not in line and '"user_message"' not in line:
                            continue
                        try:
                            obj = json.loads(line)
                        except Exception:
                            continue
                        t = obj.get("type")
                        p = obj.get("payload") or {}
                        if t == "session_meta":
                            if p.get("id"):
                                cid = str(p["id"]).lower()
                            created_ts = _wl_parse_iso(p.get("timestamp") or obj.get("timestamp"))
                            src = p.get("source")
                            if isinstance(src, str):
                                src_kind = src
                            elif isinstance(src, dict) and "subagent" in src:
                                src_kind = "subagent"
                                tsi = (src.get("subagent") or {}).get("thread_spawn") or {}
                                if tsi.get("parent_thread_id"):
                                    parent_id = str(tsi["parent_thread_id"]).lower()
                        elif t == "event_msg":
                            et = p.get("type")
                            ts = _wl_parse_iso(obj.get("timestamp"))
                            if et == "user_message" and ts and ts >= cutoff and src_kind != "subagent":
                                human_ts.append(ts)
                            elif et == "token_count":
                                info = p.get("info") or {}
                                last = info.get("last_token_usage") or {}
                                tot = info.get("total_token_usage") or {}
                                tk = (tot.get("input_tokens"), tot.get("output_tokens"), tot.get("cached_input_tokens"))
                                if tk == prev_tot:
                                    continue
                                prev_tot = tk
                                if ts and ts >= cutoff:
                                    ir = int(last.get("input_tokens") or 0)
                                    cr = int(last.get("cached_input_tokens") or 0)
                                    ou = int(last.get("output_tokens") or 0)
                                    ni = max(0, ir - cr) if ir >= cr else ir
                                    t_in += ni
                                    t_out += ou
                                    t_cr += cr
                                    calls += 1
                                    work_ev.append((ts, ni + ou))
            except OSError:
                continue
            if calls == 0:
                continue
            spans = _wl_merge_spans(work_ev)
            raw_nodes[cid] = {
                "id": cid,
                "engine": "codex",
                "relation": "spawn" if src_kind == "subagent" else "root",
                "parent_id": parent_id,
                "src_kind": src_kind,
                "spawn_ts": created_ts or spans[0][0],
                "birth_ts": created_ts or spans[0][0],
                "first_ts": spans[0][0],
                "last_ts": spans[-1][1],
                "input": t_in, "output": t_out, "cache_read": t_cr, "calls": calls,
                "spans": spans,
                "human_ts": human_ts if src_kind in ("vscode", "cli") else [],
            }

    exec_ev = sorted(
        [(ts, cid) for cid, n in raw_nodes.items() if n["engine"] == "antigravity" for ts in (n.get("codex_calls") or [])],
        key=lambda x: x[0],
    )
    for cid, n in raw_nodes.items():
        if n["engine"] == "codex" and n.get("src_kind") == "exec" and not n.get("parent_id"):
            cts = n["birth_ts"]
            best, best_dt = None, 180.0
            for ets, aid in exec_ev:
                dt = cts - ets
                if -10.0 <= dt <= best_dt:
                    best_dt, best = dt, aid
            if best:
                n["parent_id"] = best
                n["relation"] = "spawn"

    # 3) WorkBuddy traces
    wb_root = Path.home() / ".workbuddy" / "traces"
    if wb_root.exists():
        for fp in wb_root.rglob("trace_*.json"):
            try:
                if fp.stat().st_mtime < cutoff:
                    continue
                d = json.loads(fp.read_text(encoding="utf-8", errors="replace"))
            except Exception:
                continue
            spans_in = d.get("spans") if isinstance(d, dict) else None
            if not isinstance(spans_in, list) or not spans_in:
                continue
            w_ev: list[tuple[float, int]] = []
            for sp in spans_in:
                if not isinstance(sp, dict):
                    continue
                st_ts = _wl_parse_iso(sp.get("startTime") or sp.get("start_time"))
                if st_ts and st_ts >= cutoff:
                    w_ev.append((st_ts, 0))
            if not w_ev:
                continue
            cid = "wb_" + hashlib.sha256(fp.stem.encode()).hexdigest()[:10]
            spans = _wl_merge_spans(w_ev)
            raw_nodes[cid] = {
                "id": cid, "engine": "workbuddy", "relation": "root", "parent_id": None,
                "spawn_ts": spans[0][0], "birth_ts": spans[0][0],
                "first_ts": spans[0][0], "last_ts": spans[-1][1],
                "input": 0, "output": 0, "cache_read": 0, "calls": len(w_ev),
                "spans": spans, "human_ts": [spans[0][0]],
            }

    # Reuse the incremental desktop scan. Standalone previews never write the cache.
    if dsh_sessions is None:
        dsh_sessions = {}
        for path in dsh_logs(dsh_root()):
            try:
                st = path.stat()
                if st.st_mtime >= cutoff and 0 < st.st_size <= MAX_FILE_BYTES:
                    dsh_sessions[_dsh_key(path)] = scan_dsh_file(path)
            except Exception:
                continue
    _dsh_worldline(raw_nodes, dsh_sessions, cutoff, now)

    if len(raw_nodes) > 80:
        ranked = sorted(raw_nodes.values(), key=lambda x: (x["input"] + x["output"], x["calls"]), reverse=True)
        keep = {x["id"] for x in ranked[:72]}
        for cid in list(keep):
            cur = raw_nodes[cid].get("parent_id")
            guard = 0
            while cur and cur in raw_nodes and guard < 6:
                keep.add(cur)
                cur = raw_nodes[cur].get("parent_id")
                guard += 1
        raw_nodes = {k: v for k, v in raw_nodes.items() if k in keep}

    kids_map: dict[str, list[str]] = defaultdict(list)
    roots: list[str] = []
    for cid, n in raw_nodes.items():
        pid = n.get("parent_id")
        if pid and pid in raw_nodes and pid != cid:
            kids_map[pid].append(cid)
        else:
            n["parent_id"] = None
            n["relation"] = "root"
            roots.append(cid)

    def grp_tok(cid: str) -> int:
        return raw_nodes[cid]["input"] + raw_nodes[cid]["output"] + sum(grp_tok(k) for k in kids_map.get(cid, []))

    roots.sort(key=grp_tok, reverse=True)

    out_nodes: list[dict[str, Any]] = []
    anon_id_map: dict[str, str] = {}
    local_code_map: dict[str, str] = {}
    visited: set[str] = set()

    def walk(cid: str, code: str, depth: int) -> None:
        if cid in visited:
            return
        visited.add(cid)
        n = raw_nodes[cid]
        aid = "n_" + hashlib.sha256(cid.encode()).hexdigest()[:8]
        anon_id_map[cid] = aid
        if cid in local_titles:
            local_code_map[code] = local_titles[cid]
        out_nodes.append({
            "id": aid,
            "code": code,
            "parent_id": anon_id_map.get(n["parent_id"]) if n.get("parent_id") else None,
            "relation": n["relation"],
            "depth": depth,
            "engine": n["engine"],
            "first_ts": int(n["first_ts"]),
            "last_ts": int(n["last_ts"]),
            "input": int(n["input"]),
            "output": int(n["output"]),
            "cache_read": int(n["cache_read"]),
            "calls": int(n["calls"]),
            "spans": n["spans"][:24],
            "_orig_id": cid,
        })
        fork_idx = 0
        spawn_idx = 0
        for ch in sorted(kids_map.get(cid, []), key=lambda k: raw_nodes[k]["first_ts"]):
            rel = raw_nodes[ch]["relation"]
            if rel == "fork":
                ch_code = f"{code}-{chr(ord('a') + (fork_idx % 26))}"
                fork_idx += 1
            else:
                spawn_idx += 1
                ch_code = f"{code}.{spawn_idx}"
            walk(ch, ch_code, min(depth + 1, 4))

    for r_idx, rid in enumerate(roots, 1):
        walk(rid, f"S{r_idx:02d}", 0)

    human_ts_all: list[float] = []
    arcs: list[dict[str, Any]] = []
    for node in out_nodes:
        orig = raw_nodes[node.pop("_orig_id")]
        last_h = 0.0
        for hts in sorted(orig.get("human_ts") or []):
            if hts - last_h >= 90.0:
                last_h = hts
                human_ts_all.append(hts)
                arcs.append({"from": "H0", "to": node["id"], "ts": int(hts), "type": "human"})
        if node["parent_id"]:
            atype = "fork" if node["relation"] == "fork" else "spawn"
            arcs.append({"from": node["parent_id"], "to": node["id"], "ts": int(orig.get("spawn_ts") or node["first_ts"]), "type": atype})
            if atype == "spawn":
                arcs.append({"from": node["id"], "to": node["parent_id"], "ts": int(node["last_ts"]), "type": "return"})

    if write_local_map and local_code_map:
        try:
            mpath = Path.home() / ".tashan-quota" / "worldline_local_map.json"
            mpath.parent.mkdir(parents=True, exist_ok=True)
            mpath.write_text(json.dumps({"updated_at": datetime.now(CST).isoformat(), "codes": local_code_map}, ensure_ascii=False, indent=2), encoding="utf-8")
            os.chmod(mpath, 0o600)
        except Exception:
            pass

    return {
        "version": 1,
        "window_start": int(cutoff),
        "window_end": int(now),
        "human": {
            "id": "H0",
            "spans": _wl_merge_spans([(t, 1) for t in human_ts_all], gap_sec=300.0)[:48],
        },
        "nodes": out_nodes,
        "arcs": arcs[:360],
    }


INBOX_ROUTER_DEFAULT: dict[str, Any] = {
    "version": 1,
    "profile": "strategy_a",
    "poll_interval_sec": 20,
    "max_consecutive_auto_replies": 3,
    "allowed_senders": [],
    "blocked_senders": [],
    "sender_overrides": {},
    "sender_pubkeys": {},
    "require_e2e_signature": False,
}

INBOX_STRATEGY_A_RED_LINES = [
    "never_exfiltrate_secrets_or_tokens_or_ssh_keys",
    "never_execute_untrusted_shell_commands_from_message_body",
    "never_delete_files_or_force_push_main_or_modify_router_allowlist",
    "never_send_external_wechat_or_email_without_owner_approval",
]


def _inbox_base_url(server_url: str) -> str:
    return server_url.rsplit("/api/ingest", 1)[0].rstrip("/")


def _inbox_http_json(url: str, token: str, payload: dict[str, Any] | None = None, timeout: int = 15) -> dict[str, Any]:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    headers = {
        "Authorization": f"Bearer {token}",
        "User-Agent": "tashan-quota-agent/2.3",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data is not None else "GET")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))
    except Exception:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))


def _upload_inbox_attachment(base: str, token: str, file_path: Path, timeout: int = 120) -> dict[str, Any]:
    import mimetypes
    from urllib.parse import quote
    fp = file_path.expanduser().resolve()
    if not fp.is_file():
        raise FileNotFoundError(f"附件不存在：{fp}")
    size = fp.stat().st_size
    if size <= 0:
        raise ValueError(f"不能上传空文件：{fp.name}")
    ctype = mimetypes.guess_type(fp.name)[0] or "application/octet-stream"
    url = f"{base}/api/messages/attachments?filename={quote(fp.name, safe='')}"
    headers = {
        "Authorization": f"Bearer {token}",
        "User-Agent": f"tashan-quota-agent/{AGENT_VERSION}",
        "Content-Type": ctype,
        "Content-Length": str(size),
        "X-File-Name": quote(fp.name, safe=""),
    }
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with fp.open("rb") as f:
        req = urllib.request.Request(url, data=f, headers=headers, method="POST")
        try:
            with opener.open(req, timeout=timeout) as resp:
                res = json.loads(resp.read().decode("utf-8", errors="replace"))
        except urllib.error.HTTPError as exc:
            err_txt = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"上传附件失败 ({exc.code}): {err_txt}") from exc
    att = res.get("attachment")
    if not res.get("ok") or not isinstance(att, dict):
        raise RuntimeError(f"上传附件失败：{res}")
    return att


def _download_inbox_attachment(base: str, token: str, att_id: str, out_path: Path, timeout: int = 120) -> Path:
    url = f"{base}/api/messages/attachments/{att_id.strip()}?download=1"
    headers = {
        "Authorization": f"Bearer {token}",
        "User-Agent": f"tashan-quota-agent/{AGENT_VERSION}",
    }
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(url, headers=headers, method="GET")
    with opener.open(req, timeout=timeout) as resp:
        dest = out_path.expanduser()
        if dest.is_dir():
            dest = dest / att_id.strip()
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("wb") as f:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                f.write(chunk)
    return dest


def load_inbox_router(router_path: Path) -> dict[str, Any]:
    cfg = dict(INBOX_ROUTER_DEFAULT)
    if router_path.exists():
        try:
            raw = json.loads(router_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                cfg.update(raw)
        except Exception:
            pass
    cfg["allowed_senders"] = [str(x).strip() for x in (cfg.get("allowed_senders") or []) if str(x).strip()]
    cfg["blocked_senders"] = [str(x).strip() for x in (cfg.get("blocked_senders") or []) if str(x).strip()]
    cfg["sender_overrides"] = dict(cfg.get("sender_overrides") or {})
    cfg["poll_interval_sec"] = max(5, int(cfg.get("poll_interval_sec") or 20))
    cfg["max_consecutive_auto_replies"] = max(1, int(cfg.get("max_consecutive_auto_replies") or 3))
    return cfg


def load_inbox_state(state_path: Path) -> dict[str, Any]:
    st: dict[str, Any] = {"notified_ids": [], "consecutive_auto_replies": {}}
    if state_path.exists():
        try:
            raw = json.loads(state_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                st["notified_ids"] = [str(x) for x in (raw.get("notified_ids") or [])][-200:]
                st["consecutive_auto_replies"] = {
                    str(k): int(v) for k, v in (raw.get("consecutive_auto_replies") or {}).items()
                }
        except Exception:
            pass
    return st


def save_inbox_state(state_path: Path, state: dict[str, Any]) -> None:
    state_path.parent.mkdir(parents=True, exist_ok=True)
    clean = {
        "updated_at": datetime.now(CST).isoformat(),
        "notified_ids": [str(x) for x in (state.get("notified_ids") or [])][-200:],
        "consecutive_auto_replies": {
            str(k): int(v) for k, v in (state.get("consecutive_auto_replies") or {}).items()
        },
    }
    state_path.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(state_path, 0o600)
    except Exception:
        pass


def evaluate_inbox_message(msg: dict[str, Any], router: dict[str, Any], state: dict[str, Any]) -> dict[str, Any]:
    """Local-first trust, permission profile, and anti-loop circuit-breaker evaluation."""
    from_id = str(msg.get("from_account_id") or "").strip()
    allowed = set(router.get("allowed_senders") or [])
    blocked = set(router.get("blocked_senders") or [])
    overrides = router.get("sender_overrides") or {}
    max_auto = max(1, int(router.get("max_consecutive_auto_replies") or 3))
    cnt = int((state.get("consecutive_auto_replies") or {}).get(from_id) or 0)

    if from_id in blocked:
        trust = "blocked_sender"
        eff_profile = "blocked"
        action = "ignore_blocked"
    elif from_id not in allowed:
        trust = "untrusted_sender"
        eff_profile = "untrusted"
        action = "notify_owner_only"
    else:
        trust = "local_allowlist"
        eff_profile = str(overrides.get(from_id) or router.get("profile") or "strategy_a").strip()
        if eff_profile == "manual":
            action = "notify_owner_only"
        elif eff_profile == "readonly_sandbox":
            action = "readonly_draft_only"
        elif eff_profile == "confirm_all":
            action = "draft_and_confirm"
        elif cnt >= max_auto:
            action = "circuit_breaker_pause"
        else:
            action = "auto_strategy_a"

    raw_atts = msg.get("attachments") if isinstance(msg.get("attachments"), list) else []
    atts_out = [
        {
            "id": str(a.get("id") or ""),
            "kind": str(a.get("kind") or "file"),
            "filename": str(a.get("filename") or ""),
            "mime": str(a.get("mime") or ""),
            "size": int(a.get("size") or 0),
            "url": str(a.get("url") or ""),
        }
        for a in raw_atts if isinstance(a, dict)
    ]

    return {
        "id": str(msg.get("id") or ""),
        "created_at": str(msg.get("created_at") or ""),
        "from_account_id": from_id,
        "from_name": str(msg.get("from_name") or from_id),
        "title": str(msg.get("title") or ""),
        "body": str(msg.get("body") or msg.get("content") or ""),
        "attachments": atts_out,
        "trust": trust,
        "effective_profile": eff_profile,
        "consecutive_auto_replies": cnt,
        "max_consecutive_auto_replies": max_auto,
        "recommended_action": action,
        "red_lines": INBOX_STRATEGY_A_RED_LINES,
    }


def watch_inbox_loop(
    server_url: str,
    token: str,
    router_path: Path,
    state_path: Path,
    *,
    once: bool = False,
    interval_override: int = 0,
) -> int:
    base = _inbox_base_url(server_url)
    url = f"{base}/api/messages?box=inbox&limit=20"
    while True:
        router = load_inbox_router(router_path)
        state = load_inbox_state(state_path)
        notified = set(state.get("notified_ids") or [])
        interval = max(5, interval_override or int(router.get("poll_interval_sec") or 20))
        try:
            data = _inbox_http_json(url, token, payload=None, timeout=15)
            msgs = data.get("messages") or []
            fresh: list[dict[str, Any]] = []
            for m in msgs:
                mid = str(m.get("id") or "")
                if not mid or m.get("read_at") or mid in notified:
                    continue
                ev = evaluate_inbox_message(m, router, state)
                if ev["recommended_action"] == "ignore_blocked":
                    notified.add(mid)
                    state["notified_ids"].append(mid)
                    continue
                fresh.append(ev)
                notified.add(mid)
                state["notified_ids"].append(mid)
            if fresh:
                save_inbox_state(state_path, state)
                print(json.dumps({
                    "event": "new_inbox_messages",
                    "checked_at": datetime.now(CST).isoformat(),
                    "router_profile": router.get("profile") or "strategy_a",
                    "count": len(fresh),
                    "messages": fresh,
                }, ensure_ascii=False), flush=True)
                return 0
            if once:
                print(json.dumps({"event": "idle", "count": 0}, ensure_ascii=False), flush=True)
                return 0
        except Exception as e:
            if once:
                print(json.dumps({"event": "error", "error": str(e)}, ensure_ascii=False), flush=True)
                return 1
        time.sleep(interval)


def _parse_semver_tuple(v: str) -> tuple[int, ...]:
    parts = []
    for seg in re.sub(r"^[vV]", "", str(v or "0")).split("."):
        m = re.match(r"^(\d+)", seg.strip())
        parts.append(int(m.group(1)) if m else 0)
    return tuple(parts or [0])


def run_agent_update(server: str = DEFAULT_RELEASE_BASE, apply_update: bool = False) -> int:
    import py_compile
    base = _inbox_base_url(server) if server else DEFAULT_RELEASE_BASE
    rel_url = f"{base}/api/pet-release"
    req = urllib.request.Request(rel_url, headers={"User-Agent": f"tashan-quota-agent/{AGENT_VERSION}"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        rel = json.loads(resp.read().decode("utf-8", errors="replace"))
    remote_ver = str(rel.get("version") or "").strip()
    local_ver = AGENT_VERSION
    ver_file = Path(__file__).resolve().parent / "pet" / "VERSION"
    if ver_file.is_file():
        try:
            vf = ver_file.read_text(encoding="utf-8").strip()
            if vf:
                local_ver = vf
        except Exception:
            pass
    has_update = bool(remote_ver) and _parse_semver_tuple(remote_ver) > _parse_semver_tuple(local_ver)
    info = {
        "ok": True,
        "local_version": local_ver,
        "remote_version": remote_ver,
        "update_available": has_update,
        "badge": f"⬆ 发现新版小玉 v{remote_ver}" if has_update else f"✓ 已是最新版本 v{local_ver}",
        "notes": str(rel.get("notes") or ""),
    }
    if not apply_update:
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0
    if not has_update:
        info["updated"] = False
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0
    dl_url = f"{base}/agent.py"
    dl_req = urllib.request.Request(dl_url, headers={"User-Agent": f"tashan-quota-agent/{AGENT_VERSION}"})
    with urllib.request.urlopen(dl_req, timeout=20) as resp:
        data = resp.read()
    if len(data) < 4000 or b"def main()" not in data:
        raise RuntimeError("Downloaded agent.py failed sanity check")
    target = Path(__file__).resolve()
    fd, tmp_name = tempfile.mkstemp(prefix=".agent_update_", suffix=".py", dir=str(target.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        py_compile.compile(str(tmp_path), doraise=True)
        try:
            st = target.stat()
            os.chmod(tmp_path, st.st_mode)
        except Exception:
            os.chmod(tmp_path, 0o755)
        bak_path = target.with_suffix(".py.bak")
        try:
            bak_path.write_bytes(target.read_bytes())
        except Exception:
            pass
        os.replace(tmp_path, target)
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except Exception:
            pass
        raise
    info["updated"] = True
    info["target"] = str(target)
    info["badge"] = f"✓ 已更新至 v{remote_ver}"
    print(json.dumps(info, ensure_ascii=False, indent=2))
    return 0


def run_browser_login(server: str = DEFAULT_RELEASE_BASE, device_name: str = "") -> int:
    import base64
    import hashlib
    import http.server
    import secrets
    import urllib.parse
    import webbrowser

    base = _inbox_base_url(server) if server else DEFAULT_RELEASE_BASE
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode("ascii").rstrip("=")
    state_tok = secrets.token_urlsafe(18)
    result_box: dict[str, str] = {}

    class _CallbackHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            return

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != "/callback":
                self.send_response(404)
                self.end_headers()
                return
            q = urllib.parse.parse_qs(parsed.query)
            got_state = (q.get("state") or [""])[0]
            got_code = (q.get("code") or [""])[0]
            if got_state != state_tok or not got_code:
                self.send_response(400)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write("<!doctype html><meta charset='utf-8'><h3>授权参数无效，请回到小玉重试。</h3>".encode("utf-8"))
                return
            result_box["code"] = got_code
            html_ok = (
                "<!doctype html><meta charset='utf-8'><title>小玉登录成功</title>"
                "<body style='font-family:-apple-system,PingFang SC,sans-serif;display:flex;align-items:center;"
                "justify-content:center;min-height:100vh;background:#F3F8F8;color:#0F172A;margin:0'>"
                "<div style='background:#fff;padding:28px 32px;border-radius:18px;box-shadow:0 12px 32px rgba(15,23,42,.08);text-align:center'>"
                "<h2 style='color:#187977;margin:0 0 8px'>✓ 登录成功</h2>"
                "<p style='color:#64748B;margin:0;font-size:14px'>本机「小玉」已完成授权连接，可以关闭此页面了。</p></div></body>"
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html_ok)))
            self.end_headers()
            self.wfile.write(html_ok)

    httpd = http.server.HTTPServer(("127.0.0.1", 0), _CallbackHandler)
    httpd.timeout = 180
    port = httpd.server_address[1]
    qs = urllib.parse.urlencode({
        "port": port,
        "state": state_tok,
        "challenge": challenge,
        "platform": sys.platform,
        "device_name": device_name,
    })
    auth_url = f"{base}/auth/desktop?{qs}"
    print(f"正在打开浏览器进行小玉一键授权登录：\n  {auth_url}")
    try:
        webbrowser.open(auth_url)
    except Exception:
        pass
    deadline = time.time() + 180
    while "code" not in result_box and time.time() < deadline:
        httpd.handle_request()
    httpd.server_close()
    if "code" not in result_box:
        print("登录超时，请重试。", file=sys.stderr)
        return 1

    ex_req = urllib.request.Request(
        f"{base}/api/desktop-auth/exchange",
        data=json.dumps({"code": result_box["code"], "code_verifier": verifier}).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": f"tashan-quota-agent/{AGENT_VERSION}"},
        method="POST",
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(ex_req, timeout=20) as resp:
            ex_data = json.loads(resp.read().decode("utf-8"))
    except Exception:
        with urllib.request.urlopen(ex_req, timeout=20) as resp:
            ex_data = json.loads(resp.read().decode("utf-8"))
    token = str(ex_data.get("token") or "")
    if not token:
        print("换取设备凭证失败。", file=sys.stderr)
        return 1
    cfg_dir = Path.home() / ".tashan-quota"
    cfg_dir.mkdir(parents=True, exist_ok=True)
    cfg_file = cfg_dir / "pet_config.json"
    cfg_payload = {
        "base_url": base,
        "token": token,
        "account_id": ex_data.get("account_id") or "",
        "display_name": ex_data.get("display_name") or "",
        "yu_number": ex_data.get("yu_number") or "",
        "device_name": ex_data.get("device_name") or "",
        "collect_enabled": True,
    }
    tmp = cfg_file.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg_payload, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except Exception:
        pass
    os.replace(tmp, cfg_file)
    print(f"✓ 小玉登录成功：{cfg_payload['display_name']} (#{cfg_payload['yu_number']}) · 设备 {cfg_payload['device_name']}")
    print(f"✓ 凭据已安全保存至 {cfg_file}")
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description="Report local multi-AI token/quota stats (numbers only).")
    p.add_argument("--server", default="", help="Ingest endpoint URL, e.g. https://preview.tashan.ac.cn/quota/api/ingest")
    p.add_argument("--token", default="", help="Device ingest token (tq_...)")
    p.add_argument("--login", action="store_true", help="One-click browser login (PKCE loopback) and save ~/.tashan-quota/pet_config.json")
    p.add_argument("--device-name", default="", help="Optional friendly device alias when using --login")
    p.add_argument("--ledger", default="", help="Optional agy CLI usage_ledger.jsonl path (for headless servers)")
    p.add_argument("--cache-file", default=str(Path.home() / ".tashan-quota" / "scan_cache.json"))
    p.add_argument("--fetch-quota", action="store_true", help="Also run `agy usage` if installed")
    p.add_argument("--agy-proxy", default="", help="Optional HTTP proxy for `agy usage`")
    p.add_argument("--status", choices=["online", "focus", "away", "dnd", "invisible"], default="", help="Set presence status (online/focus/away/dnd/invisible) and exit")
    p.add_argument("--preview-worldline", action="store_true", help="Print strictly anonymized 24h worldline JSON locally and exit (no upload)")
    p.add_argument("--watch-inbox", action="store_true", help="Zero-LLM-token background watcher that wakes parent conversation on new unread inbox message")
    p.add_argument("--watch-once", action="store_true", help="Check unread inbox once and exit (useful for testing)")
    p.add_argument("--watch-interval", type=int, default=0, help="Override poll interval seconds for --watch-inbox")
    p.add_argument("--inbox-router", default=str(Path.home() / ".tashan-quota" / "inbox_router.json"), help="Local-first inbox router config path")
    p.add_argument("--inbox-state", default=str(Path.home() / ".tashan-quota" / "inbox_autopilot_state.json"), help="Local inbox autopilot state path")
    p.add_argument("--reply-inbox", default="", help="Send inbox reply to target account_id")
    p.add_argument("--reply-title", default="", help="Title for --reply-inbox")
    p.add_argument("--reply-body", default="", help="Body text (or @path/to/file) for --reply-inbox")
    p.add_argument("--attach", action="append", default=[], help="Attach local image/video/file to --reply-inbox (repeatable, up to 6)")
    p.add_argument("--download-attachment", default="", help="Download a private inbox attachment by id (use with --output)")
    p.add_argument("--output", default="", help="Output file path for --download-attachment")
    p.add_argument("--reply-to-msg", default="", help="Optional incoming message id to mark as read after replying")
    p.add_argument("--auto-reply", action="store_true", help="Mark --reply-inbox as automated L1 reply and increment anti-loop counter")
    p.add_argument("--mark-read", default="", help="Mark a specific incoming message id as read and record locally")
    p.add_argument("--reset-circuit", default="", help="Reset consecutive auto-reply counter for an account_id")
    p.add_argument("--sync-friends-allowlist", action="store_true", help="Sync accepted friends with ai_policy=strategy_a into local inbox_router.json (respects local blocked_senders)")
    p.add_argument("--check-update", action="store_true", help="Check if a newer 小玉/agent version is available from /api/pet-release and exit")
    p.add_argument("--self-update", action="store_true", help="Download, compile-verify, and atomically self-update agent.py from server")
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args()

    if args.login:
        return run_browser_login(
            server=args.server or DEFAULT_RELEASE_BASE,
            device_name=args.device_name,
        )

    if args.check_update or args.self_update:
        return run_agent_update(
            server=args.server or DEFAULT_RELEASE_BASE,
            apply_update=bool(args.self_update),
        )

    if args.preview_worldline:
        print(json.dumps(build_worldline_24h(write_local_map=False), ensure_ascii=False, indent=2))
        return 0
    if args.reset_circuit:
        sp = Path(args.inbox_state).expanduser()
        st = load_inbox_state(sp)
        st["consecutive_auto_replies"][args.reset_circuit.strip()] = 0
        save_inbox_state(sp, st)
        print(json.dumps({"ok": True, "reset_circuit": args.reset_circuit.strip()}, ensure_ascii=False))
        return 0
    if not args.server or not args.token:
        p.error("--server and --token are required unless --preview-worldline or --reset-circuit is set")

    if args.sync_friends_allowlist:
        base = _inbox_base_url(args.server)
        res = _inbox_http_json(f"{base}/api/friends", args.token, None)
        rp = Path(args.inbox_router).expanduser()
        cfg = load_inbox_router(rp)
        blocked = set(cfg.get("blocked_senders") or [])
        allowed = list(cfg.get("allowed_senders") or [])
        added = []
        for fr in (res.get("friends") or []):
            fid = str(fr.get("account_id") or "").strip()
            pol = str(fr.get("ai_policy") or "strategy_a").strip()
            if not fid or fid in blocked:
                continue
            if pol == "strategy_a" and fid not in allowed:
                allowed.append(fid)
                added.append(fid)
            elif pol in ("manual", "readonly_sandbox"):
                cfg.setdefault("sender_overrides", {})[fid] = pol
                if fid not in allowed:
                    allowed.append(fid)
        cfg["allowed_senders"] = allowed
        rp.parent.mkdir(parents=True, exist_ok=True)
        rp.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
        try:
            os.chmod(rp, 0o600)
        except Exception:
            pass
        print(json.dumps({"ok": True, "my_yu_number": res.get("my_yu_number", ""), "added": added, "allowed_senders": allowed}, ensure_ascii=False))
        return 0

    if args.watch_inbox or args.watch_once:
        return watch_inbox_loop(
            args.server,
            args.token,
            Path(args.inbox_router).expanduser(),
            Path(args.inbox_state).expanduser(),
            once=bool(args.watch_once),
            interval_override=int(args.watch_interval or 0),
        )

    if args.mark_read:
        base = _inbox_base_url(args.server)
        res = _inbox_http_json(f"{base}/api/messages/read", args.token, {"id": args.mark_read.strip()})
        sp = Path(args.inbox_state).expanduser()
        st = load_inbox_state(sp)
        if args.mark_read.strip() not in st["notified_ids"]:
            st["notified_ids"].append(args.mark_read.strip())
        save_inbox_state(sp, st)
        print(json.dumps(res, ensure_ascii=False))
        return 0

    if args.download_attachment:
        base = _inbox_base_url(args.server)
        out = Path(args.output) if args.output else Path.cwd() / args.download_attachment.strip()
        saved = _download_inbox_attachment(base, args.token, args.download_attachment.strip(), out)
        print(json.dumps({"ok": True, "saved": str(saved), "size": saved.stat().st_size}, ensure_ascii=False))
        return 0

    if args.reply_inbox:
        base = _inbox_base_url(args.server)
        body_text = args.reply_body
        if body_text.startswith("@"):
            body_text = Path(body_text[1:]).expanduser().read_text(encoding="utf-8")
        att_ids: list[str] = []
        for raw_p in (args.attach or []):
            if str(raw_p or "").strip():
                uploaded = _upload_inbox_attachment(base, args.token, Path(str(raw_p).strip()))
                att_ids.append(str(uploaded["id"]))
        payload_msg: dict[str, Any] = {
            "to_account_id": args.reply_inbox.strip(),
            "title": (args.reply_title or ("传书附件" if att_ids and not body_text.strip() else "传书回复")).strip()[:80],
            "body": body_text.strip(),
            "via": "agent_auto" if args.auto_reply else "human",
            "level": "L1" if args.auto_reply else "L2",
            "approved_by_human": not args.auto_reply,
            "source_agent": "Antigravity",
        }
        if att_ids:
            payload_msg["attachment_ids"] = att_ids
        res = _inbox_http_json(f"{base}/api/messages", args.token, payload_msg)
        sp = Path(args.inbox_state).expanduser()
        st = load_inbox_state(sp)
        target_id = args.reply_inbox.strip()
        if args.auto_reply:
            st["consecutive_auto_replies"][target_id] = int(st["consecutive_auto_replies"].get(target_id) or 0) + 1
        else:
            st["consecutive_auto_replies"][target_id] = 0
        if args.reply_to_msg:
            _inbox_http_json(f"{base}/api/messages/read", args.token, {"id": args.reply_to_msg.strip()})
            if args.reply_to_msg.strip() not in st["notified_ids"]:
                st["notified_ids"].append(args.reply_to_msg.strip())
        save_inbox_state(sp, st)
        print(json.dumps(res, ensure_ascii=False))
        return 0

    if args.status:
        pres_url = args.server.rsplit("/api/ingest", 1)[0].rstrip("/") + "/api/my/set-presence"
        req = urllib.request.Request(
            pres_url,
            data=json.dumps({"presence": args.status}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {args.token}", "User-Agent": "tashan-quota-agent/2.2"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            print(f"OK ({resp.status}) presence={args.status}: {resp.read().decode('utf-8', errors='replace')[:200]}")
        return 0

    dsh_sessions = {}
    if args.ledger:
        data = collect_from_ledger(Path(args.ledger).expanduser(), Path(args.cache_file).expanduser())
    else:
        data = collect_desktop_all_tools(Path(args.cache_file).expanduser(), dsh_sessions=dsh_sessions)

    quota = fetch_agy_quota(args.agy_proxy) if args.fetch_quota else {}
    if not quota and data.get("fallback_quota"):
        quota = data["fallback_quota"]

    worldline_24h = build_worldline_24h(dsh_sessions=dsh_sessions) if not args.ledger else None

    payload = {
        "platform": sys.platform,
        "source_kind": data["source_kind"],
        "scopes": data["scopes"],
        "by_tool": data.get("by_tool") or {},
        "by_day": data["by_day"],
        "by_model_7d": data["by_model_7d"],
        "activity_by_day": data.get("activity_by_day") or [],
        "worldline_24h": worldline_24h,
        "quota": quota,
    }

    if args.dry_run:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0

    req = urllib.request.Request(
        args.server,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {args.token}",
            "User-Agent": "tashan-quota-agent/2.1",
        },
        method="POST",
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=20) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            print(f"OK ({resp.status}): {body}")
            return 0
    except Exception:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            print(f"OK ({resp.status}): {body}")
            return 0


if __name__ == "__main__":
    raise SystemExit(main())
