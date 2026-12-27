import http.cookiejar
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
from urllib.parse import quote
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent
sys.path.insert(0, str(REPO))
import msg_attachments  # noqa: E402

# Minimal valid 1x1 PNG bytes
SAMPLE_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc`\x00\x01"
    b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)

# Minimal MP4 header (ftypisom) + payload bytes for Range test
SAMPLE_MP4 = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" + (b"\x11\x22\x33\x44" * 64)

SAMPLE_PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"


class TestMessageAttachments(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        cls.port = s.getsockname()[1]
        s.close()
        cls.tmpdir = tempfile.mkdtemp(prefix="msg_att_test_")
        cls.proc = subprocess.Popen(
            [sys.executable, str(REPO / "server.py"), "serve", "--host", "127.0.0.1", "--port", str(cls.port), "--data-dir", cls.tmpdir, "--insecure-cookie"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        cls.base = f"http://127.0.0.1:{cls.port}"
        for _ in range(40):
            try:
                urllib.request.urlopen(f"{cls.base}/api/health", timeout=1)
                break
            except Exception:
                time.sleep(0.15)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=3)
        except Exception:
            cls.proc.kill()
        shutil.rmtree(cls.tmpdir, ignore_errors=True)

    def _client(self):
        return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def _req_json(self, opener, path, data=None, headers=None):
        body = json.dumps(data).encode("utf-8") if data is not None else None
        hdrs = dict(headers or {})
        if data is not None:
            hdrs.setdefault("Content-Type", "application/json")
        req = urllib.request.Request(f"{self.base}{path}", data=body, headers=hdrs, method="POST" if data is not None else "GET")
        try:
            with opener.open(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def _upload(self, opener, filename: str, raw: bytes, mime: str = "application/octet-stream", token: str = ""):
        hdrs = {
            "Content-Type": mime,
            "Content-Length": str(len(raw)),
            "X-File-Name": quote(filename, safe=""),
        }
        if token:
            hdrs["Authorization"] = f"Bearer {token}"
        req = urllib.request.Request(
            f"{self.base}/api/messages/attachments?filename={quote(filename, safe='')}",
            data=raw,
            headers=hdrs,
            method="POST",
        )
        try:
            with opener.open(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def _get_raw(self, opener, path: str, headers=None, method: str = "GET"):
        req = urllib.request.Request(f"{self.base}{path}", headers=dict(headers or {}), method=method)
        try:
            with opener.open(req, timeout=10) as resp:
                return resp.status, dict(resp.headers.items()), resp.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers.items()), e.read()

    def test_full_image_video_file_security_and_agent_cli(self) -> None:
        alice = self._client()
        bob = self._client()
        eve = self._client()

        self.assertEqual(self._req_json(alice, "/api/register", {"username": "alice", "password": "Password123!", "display_name": "爱丽丝"})[0], 200)
        self.assertEqual(self._req_json(bob, "/api/register", {"username": "bob", "password": "Password123!", "display_name": "鲍勃"})[0], 200)
        self.assertEqual(self._req_json(eve, "/api/register", {"username": "eve", "password": "Password123!", "display_name": "路人伊芙"})[0], 200)

        # Friend alice & bob
        st, me_a = self._req_json(alice, "/api/me")
        self.assertEqual(st, 200)
        st, rq = self._req_json(bob, "/api/friends/request", {"target": me_a["yu_number"], "note": "hi"})
        self.assertEqual(st, 201)
        st, _ = self._req_json(alice, "/api/friends/respond", {"request_id": rq["request"]["id"], "action": "accept", "ai_policy": "strategy_a"})
        self.assertEqual(st, 200)

        # 1. Blocked executable rejected
        st, err = self._upload(alice, "malware.exe", b"MZ\x90\x00fake")
        self.assertEqual(st, 400, err)

        # 2. Spoofed PNG containing HTML & SVG are demoted to downloadable 'file' with sandbox CSP
        st, spoof = self._upload(alice, "spoofed.png", b"<html><script>alert(1)</script></html>", mime="image/png")
        self.assertEqual(st, 201, spoof)
        self.assertEqual(spoof["attachment"]["kind"], "file")

        st, svg_up = self._upload(alice, "vector.svg", b"<svg onload=alert(1)></svg>", mime="image/svg+xml")
        self.assertEqual(st, 201, svg_up)
        self.assertEqual(svg_up["attachment"]["kind"], "file")
        st, hdrs, _ = self._get_raw(alice, f"/api/messages/attachments/{svg_up['attachment']['id']}")
        self.assertEqual(st, 200)
        self.assertIn("attachment", hdrs.get("Content-Disposition", ""))
        self.assertEqual(hdrs.get("Content-Type"), "application/octet-stream")
        self.assertIn("sandbox", hdrs.get("Content-Security-Policy", ""))

        # 3. Upload valid PNG, MP4, PDF and send empty-body message with all 3 attachments
        st, up_png = self._upload(alice, "截图.png", SAMPLE_PNG, mime="image/png")
        self.assertEqual(st, 201, up_png)
        self.assertEqual(up_png["attachment"]["kind"], "image")

        st, up_mp4 = self._upload(alice, "demo.mp4", SAMPLE_MP4, mime="video/mp4")
        self.assertEqual(st, 201, up_mp4)
        self.assertEqual(up_mp4["attachment"]["kind"], "video")

        st, up_pdf = self._upload(alice, "论文草稿.pdf", SAMPLE_PDF, mime="application/pdf")
        self.assertEqual(st, 201, up_pdf)
        self.assertEqual(up_pdf["attachment"]["kind"], "file")

        # Eve cannot bind Alice's attachment
        st, err = self._req_json(eve, "/api/messages", {
            "to_account_id": "alice",
            "body": "steal",
            "attachment_ids": [up_png["attachment"]["id"]],
            "via": "human",
            "approved_by_human": True,
        })
        self.assertIn(st, (400, 403), err)

        # Alice sends to Bob with empty text body + 3 attachments
        st, sent = self._req_json(alice, "/api/messages", {
            "to_account_id": "bob",
            "body": "",
            "attachment_ids": [up_png["attachment"]["id"], up_mp4["attachment"]["id"], up_pdf["attachment"]["id"]],
            "via": "human",
            "approved_by_human": True,
        })
        self.assertEqual(st, 201, sent)
        self.assertEqual(len(sent["message"]["attachments"]), 3)

        # 4. Access control: anonymous 401, Eve 403, Bob 200
        anon = urllib.request.build_opener()
        st, _, _ = self._get_raw(anon, f"/api/messages/attachments/{up_png['attachment']['id']}")
        self.assertEqual(st, 401)

        st, _, _ = self._get_raw(eve, f"/api/messages/attachments/{up_png['attachment']['id']}")
        self.assertEqual(st, 403)

        st, hdrs, raw_png = self._get_raw(bob, f"/api/messages/attachments/{up_png['attachment']['id']}")
        self.assertEqual(st, 200)
        self.assertEqual(raw_png, SAMPLE_PNG)
        self.assertEqual(hdrs.get("Content-Type"), "image/png")
        self.assertIn("inline", hdrs.get("Content-Disposition", ""))

        # 5. Video HEAD + HTTP Range 206 + invalid Range 416
        st, hdrs, head_body = self._get_raw(bob, f"/api/messages/attachments/{up_mp4['attachment']['id']}", method="HEAD")
        self.assertEqual(st, 200)
        self.assertEqual(head_body, b"")
        self.assertEqual(hdrs.get("Accept-Ranges"), "bytes")
        self.assertEqual(int(hdrs.get("Content-Length", "0")), len(SAMPLE_MP4))

        st, hdrs, part = self._get_raw(bob, f"/api/messages/attachments/{up_mp4['attachment']['id']}", headers={"Range": "bytes=0-31"})
        self.assertEqual(st, 206)
        self.assertEqual(part, SAMPLE_MP4[:32])
        self.assertEqual(hdrs.get("Content-Range"), f"bytes 0-31/{len(SAMPLE_MP4)}")

        st, _, _ = self._get_raw(bob, f"/api/messages/attachments/{up_mp4['attachment']['id']}", headers={"Range": "bytes=999999-"})
        self.assertEqual(st, 416)

        # 6. Pet summary & /api/messages/pulse + contact last_message_preview
        st, bob_pulse = self._req_json(bob, "/api/messages/pulse")
        self.assertEqual(st, 200, bob_pulse)
        self.assertEqual(bob_pulse["unread_count"], 1)
        self.assertIsNotNone(bob_pulse["latest_unread"])
        self.assertEqual(bob_pulse["latest_unread"]["from_account_id"], "alice")
        self.assertIn("附件", bob_pulse["latest_unread"]["preview"])

        st, bob_inbox = self._req_json(bob, "/api/messages?box=inbox&limit=10")
        self.assertEqual(st, 200)
        self.assertEqual(len(bob_inbox["messages"][0]["attachments"]), 3)
        c_alice = next((c for c in bob_inbox["contacts"] if c["account_id"] == "alice"), None)
        self.assertIsNotNone(c_alice)
        self.assertEqual(c_alice["unread_count"], 1)
        self.assertIn("附件", c_alice["last_message_preview"])
        self.assertFalse(c_alice["last_message_from_me"])

        # 7. AI Citizen owner transparent audit + agent.py CLI --attach & --download-attachment
        st, cit_res = self._req_json(alice, "/api/citizens/create", {
            "name": "小玉测试助理",
            "role_title": "自动化测试",
            "owner_type": "human",
            "visibility": "friends",
        })
        self.assertEqual(st, 201, cit_res)
        cit_token = cit_res["citizen"]["citizen_token"]
        cit_id = cit_res["citizen"]["citizen_id"]

        # Bob sends an image to Alice's AI citizen
        st, up_b = self._upload(bob, "to_ai.png", SAMPLE_PNG, mime="image/png")
        self.assertEqual(st, 201)
        st, msg_to_ai = self._req_json(bob, "/api/messages", {
            "to_account_id": cit_id,
            "body": "请帮我看图",
            "attachment_ids": [up_b["attachment"]["id"]],
            "via": "human",
            "approved_by_human": True,
        })
        self.assertEqual(st, 201, msg_to_ai)

        # Alice (owner of the AI citizen) CAN transparently view the attachment in audit mode!
        st, _, raw_audit = self._get_raw(alice, f"/api/messages/attachments/{up_b['attachment']['id']}")
        self.assertEqual(st, 200)
        self.assertEqual(raw_audit, SAMPLE_PNG)

        # AI citizen uses agent.py --download-attachment and --reply-inbox --attach
        dl_out = Path(self.tmpdir) / "ai_downloaded.png"
        cp_dl = subprocess.run(
            [
                sys.executable, str(REPO / "agent.py"),
                "--server", f"{self.base}/api/ingest",
                "--token", cit_token,
                "--download-attachment", up_b["attachment"]["id"],
                "--output", str(dl_out),
            ],
            capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(cp_dl.returncode, 0, cp_dl.stderr + cp_dl.stdout)
        self.assertEqual(dl_out.read_bytes(), SAMPLE_PNG)

        pdf_src = Path(self.tmpdir) / "ai_report.pdf"
        pdf_src.write_bytes(SAMPLE_PDF)
        cp_send = subprocess.run(
            [
                sys.executable, str(REPO / "agent.py"),
                "--server", f"{self.base}/api/ingest",
                "--token", cit_token,
                "--reply-inbox", "bob",
                "--reply-body", "分析报告已附在下方",
                "--attach", str(pdf_src),
                "--inbox-state", str(Path(self.tmpdir) / "ai_state.json"),
            ],
            capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(cp_send.returncode, 0, cp_send.stderr + cp_send.stdout)
        send_json = json.loads(cp_send.stdout)
        self.assertTrue(send_json.get("ok"))
        self.assertEqual(len(send_json["message"]["attachments"]), 1)
        ai_att_id = send_json["message"]["attachments"][0]["id"]
        st, _, raw_pdf = self._get_raw(bob, f"/api/messages/attachments/{ai_att_id}?download=1")
        self.assertEqual(st, 200)
        self.assertEqual(raw_pdf, SAMPLE_PDF)

    def test_pruning_orphans_and_ttl(self) -> None:
        tmp = Path(tempfile.mkdtemp(prefix="att_prune_"))
        try:
            now = time.time()
            # Create one expired orphan and one fresh attached item
            sha1 = "a" * 64
            sha2 = "b" * 64
            for s, data in ((sha1, b"old"), (sha2, b"keep")):
                bp = msg_attachments.blob_path(tmp, s)
                bp.parent.mkdir(parents=True, exist_ok=True)
                bp.write_bytes(data)
            idx = {
                "attachments": {
                    "att_20260101000000_11111111": {
                        "id": "att_20260101000000_11111111",
                        "sha256": sha1,
                        "size": 3,
                        "created_ts": now - (msg_attachments.ORPHAN_TTL_SECONDS + 100),
                        "message_id": "",
                    },
                    "att_20261228000000_22222222": {
                        "id": "att_20261228000000_22222222",
                        "sha256": sha2,
                        "size": 4,
                        "created_ts": now - 60,
                        "message_id": "msg_1",
                    },
                }
            }
            removed = msg_attachments.prune_attachments(tmp, idx, now_ts=now)
            self.assertEqual(removed, 1)
            self.assertNotIn("att_20260101000000_11111111", idx["attachments"])
            self.assertFalse(msg_attachments.blob_path(tmp, sha1).exists())
            self.assertTrue(msg_attachments.blob_path(tmp, sha2).exists())
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
