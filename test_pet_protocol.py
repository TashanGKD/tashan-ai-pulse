"""Offline snapshot and shared pet settings, using only synthetic local fixtures."""
import json
import re
import struct
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import agent
import server

ROOT = Path(__file__).resolve().parent


class PetProtocolTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name)
        self.cache = self.home / ".tashan-quota" / "scan_cache.json"
        self.summary = self.cache.with_name("today_summary.json")
        self.day = datetime.now(agent.CST).date().isoformat()

    def test_manifest_matches_assets_and_web(self):
        manifest = json.loads((ROOT / "pet/manifest.json").read_bytes())
        self.assertEqual(manifest["version"], 1)
        self.assertEqual(manifest["nickname_limit"], server.PET_NAME_LIMIT)
        self.assertEqual(manifest["default_name"], server.DEFAULT_PET_NAME)
        self.assertEqual(manifest["refresh_seconds"], 30)
        self.assertEqual(manifest["thresholds"]["collab_period_minutes"], 3)
        page = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertRegex(page, rf'id="webPetName"[^>]*maxlength="{server.PET_NAME_LIMIT}"')
        ids = [skin["id"] for skin in manifest["skins"]]
        self.assertEqual(ids[0], "auto")
        web = page.split("const WEB_PET_SKINS = [", 1)[1].split("];", 1)[0]
        self.assertEqual(ids, re.findall(r'id:\s*"([^"]+)"', web))
        self.assertEqual(set(ids), server.PET_SKIN_IDS)
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(set(manifest["motion"]), set(manifest["poses"]) | {"received", "yay", "like", "roam", "drag", "stretch"})
        self.assertEqual(set(manifest["motion"].values()), set(manifest["frame_counts"]))
        self.assertEqual(set(manifest["frame_counts"]), set(manifest["frame_delays"]))
        for skin in manifest["skins"]:
            self.assertRegex(skin["color"], "^#[A-Fa-f0-9]{6}$")
            if not skin.get("pose_prefix"):
                continue
            for action, count in manifest["frame_counts"].items():
                self.assertGreater(count, 1)
                self.assertGreaterEqual(manifest["frame_delays"][action], 20)
                sheet = ROOT / "pet/assets/sprites" / f"{skin['pose_prefix']}{action}.png"
                with sheet.open("rb") as source:
                    header = source.read(26)
                self.assertEqual(header[:8], b"\x89PNG\r\n\x1a\n", sheet.name)
                self.assertEqual(struct.unpack(">IIBB", header[16:]), (240*count, 320, 8, 6), sheet.name)
        for name in ["skin_" + s for s in ids[1:]] + ["pose_" + p for p in manifest["poses"]]:
            self.assertTrue((ROOT / "pet/assets/sprites" / (name + ".png")).is_file(), name)

    def test_local_snapshot_matches_desktop_totals_and_has_no_metadata(self):
        self.cache.parent.mkdir()
        source = self.home / ".codex" / "sessions" / "private-path.jsonl"
        source.parent.mkdir(parents=True)
        source.write_bytes(b"synthetic")
        st = source.stat()
        values = {"by_day": {self.day: dict(input=12, output=5, cache_read=70, calls=4),
                             "2000-01-01": dict(input=900, output=100, calls=1)},
                  "by_day_model": {self.day + "|private-model": dict(calls=4)},
                  "human_mins": {self.day: [1, 6, 20]}, "human_turns": {self.day: 3},
                  "ai_mins": {self.day: [5, 8, 12, 15]}}
        cache = {"version": agent.CACHE_VERSION,
                 "files": {str(source): dict(mtime_ns=st.st_mtime_ns, size=st.st_size, data=values)}}
        self.cache.write_text(json.dumps(cache), encoding="utf-8")
        with patch.object(Path, "home", return_value=self.home):
            data = agent.collect_desktop_all_tools(self.cache)
        daily = json.loads(self.summary.read_bytes())
        self.assertEqual(daily, {"version": 1, "date": self.day, "member": {
            "today_input": 12, "today_output": 5, "today_cache": 70, "today_calls": 4,
            "today_human_turns": 3, "today_human_min": 7, "today_ai_min": 8, "today_ai_only_min": 6}})
        self.assertEqual(data["scopes"]["today"]["input"], daily["member"]["today_input"])
        self.assertEqual(data["activity_by_day"][-1]["ai_min"], daily["member"]["today_ai_min"])
        self.assertNotIn("member", data)
        self.assertNotIn("today_summary", data)
        self.assertLess(self.summary.stat().st_size, 1024)

    def test_empty_day_and_atomic_write_failure(self):
        with patch.object(Path, "home", return_value=self.home):
            agent.collect_desktop_all_tools(self.cache)
        before = self.summary.read_bytes()
        self.assertEqual(set(json.loads(before)["member"].values()), {0})
        with patch.object(agent.os, "replace", side_effect=PermissionError):
            agent.write_today_summary(self.cache, self.day, {"calls": 9}, [])
        self.assertEqual(self.summary.read_bytes(), before)
        self.assertEqual(list(self.summary.parent.glob(".pet-*.tmp")), [])

    def test_ledger_uses_beijing_day_across_utc_midnight(self):
        midnight = datetime.fromisoformat(self.day).replace(tzinfo=agent.CST)
        event = {"timestamp": midnight.astimezone(timezone.utc).isoformat(), "sender": "synthetic",
                 "delta": {"input_tokens": 10, "output_tokens": 20, "cache_read_tokens": 600}}
        ledger = self.home / "test-ledger.jsonl"
        ledger.write_text(json.dumps(event), encoding="utf-8")
        data = agent.collect_from_ledger(ledger, self.cache)
        self.assertEqual(data["scopes"]["today"]["input"], 10)
        daily = json.loads(self.summary.read_bytes())
        self.assertEqual(daily["date"], self.day)
        self.assertEqual(daily["member"]["today_cache"], 600)
        self.assertEqual(daily["member"]["today_human_turns"], 1)


if __name__ == "__main__":
    unittest.main()
