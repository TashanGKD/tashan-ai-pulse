import base64
import hashlib
import http.cookiejar
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
from urllib.parse import parse_qs, urlparse
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class TestTashanSSOAndConfirmPassword(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        # 1. Start mock Tashan SSO upstream server
        cls.upstream_state = {
            "codes": {},
            "sessions": {},
            "revoked": [],
            "client_id": "tashan-stone",
            "client_secret": "s" * 40,
        }
        state = cls.upstream_state

        class MockSSO(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(n).decode("utf-8")) if n else {}
                if body.get("client_id") != state["client_id"] or body.get("client_secret") != state["client_secret"]:
                    self.send_response(403); self.end_headers(); return
                if self.path == "/api/auth/sso/token":
                    code = body.get("code")
                    verifier = body.get("code_verifier") or ""
                    rec = state["codes"].pop(code, None)
                    if not rec:
                        self.send_response(400); self.end_headers(); return
                    chal = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode("ascii").rstrip("=")
                    if chal != rec["challenge"] or body.get("redirect_uri") != rec["redirect_uri"]:
                        self.send_response(400); self.end_headers(); return
                    st = "up_sess_" + os.urandom(16).hex()
                    exp = int(time.time()) + 3600
                    resp = {
                        "session_token": st,
                        "expires_at": exp,
                        "recheck_seconds": 5,
                        "user": {
                            "user_id": rec.get("user_id", 42),
                            "username": "boyuan_sso",
                            "is_guest": False,
                            "profile": {"version": 1, "display_name": "郑博元（他山）"},
                        },
                    }
                    state["sessions"][st] = {"active": True, "expires_at": exp, "user": resp["user"]}
                    out = json.dumps(resp).encode("utf-8")
                    self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(out))); self.end_headers(); self.wfile.write(out)
                    return
                if self.path == "/api/auth/sso/session/check":
                    st = body.get("session_token")
                    rec = state["sessions"].get(st) or {"active": False}
                    out = json.dumps(rec).encode("utf-8")
                    self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(out))); self.end_headers(); self.wfile.write(out)
                    return
                if self.path == "/api/auth/sso/session/revoke":
                    st = body.get("session_token")
                    state["revoked"].append(st)
                    if st in state["sessions"]:
                        state["sessions"][st]["active"] = False
                    out = b'{"ok":true}'
                    self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(out))); self.end_headers(); self.wfile.write(out)
                    return
                self.send_response(404); self.end_headers()

        cls.mock_srv = HTTPServer(("127.0.0.1", 0), MockSSO)
        cls.mock_port = cls.mock_srv.server_address[1]
        cls.mock_thread = threading.Thread(target=cls.mock_srv.serve_forever, daemon=True)
        cls.mock_thread.start()

        # Start in local mode to provision legacy data before enabling SSO.
        s = socket.socket(); s.bind(("127.0.0.1", 0)); cls.port = s.getsockname()[1]; s.close()
        cls.tmpdir = tempfile.mkdtemp(prefix="tashan_sso_")
        cls.site_cfg = {
            "loginUrl": f"http://127.0.0.1:{cls.mock_port}/sso/login",
            "apiBase": f"http://127.0.0.1:{cls.mock_port}/api",
            "origin": f"http://127.0.0.1:{cls.port}",
            "basePath": "/quota",
            "redirectUri": f"http://127.0.0.1:{cls.port}/auth/callback",
            "clientId": state["client_id"],
            "clientSecret": state["client_secret"],
            "demo": True,
        }
        cls.cfg_file = Path(cls.tmpdir, "tashan_sso_site.json")
        cls.proc = subprocess.Popen(
            [sys.executable, str(REPO / "server.py"), "serve", "--host", "127.0.0.1", "--port", str(cls.port), "--data-dir", cls.tmpdir, "--insecure-cookie"],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env={**os.environ, "TASHAN_SSO_CONFIG": ""},
        )
        cls.base = f"http://127.0.0.1:{cls.port}"
        for _ in range(40):
            try:
                urllib.request.urlopen(f"{cls.base}/healthz", timeout=1).close()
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
        cls.mock_srv.shutdown()
        cls.mock_srv.server_close()
        shutil.rmtree(cls.tmpdir, ignore_errors=True)

    def _client(self):
        cj = http.cookiejar.CookieJar()
        return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj), _NoRedirect)

    def _req(self, op, path, data=None):
        b = json.dumps(data).encode("utf-8") if data is not None else None
        h = {"Content-Type": "application/json"} if data is not None else {}
        req = urllib.request.Request(f"{self.base}{path}", data=b, headers=h, method="POST" if data is not None else "GET")
        try:
            with op.open(req, timeout=5) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, (json.loads(raw) if raw.startswith("{") else raw), resp.headers
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8")
            return e.code, (json.loads(raw) if raw.startswith("{") else raw), e.headers

    def _login_sso(self, client, uid=42):
        # 3. GET /auth/login redirects to Tashan SSO with PKCE S256
        st, _, hdrs = self._req(client, "/auth/login")
        self.assertEqual(st, 302)
        loc = hdrs.get("Location") or ""
        qs = parse_qs(urlparse(loc).query)
        self.assertEqual(qs["sso_client"][0], "tashan-stone")
        self.assertEqual(qs["sso_code_challenge_method"][0], "S256")
        self.assertEqual(qs["sso_redirect"], [self.base + "/auth/callback"])
        self.upstream_state["codes"]["code_xyz"] = {
            "user_id": uid,
            "challenge": qs["sso_code_challenge"][0],
            "redirect_uri": qs["sso_redirect"][0],
        }

        # 4. GET /auth/callback exchanges code+verifier & establishes session
        st, _, hdrs = self._req(client, f"/auth/callback?code=code_xyz&state={qs['sso_state'][0]}")
        self.assertEqual(st, 302)
        self.assertEqual(hdrs.get("Location"), "/quota/#workspace")

    def test_confirm_password_mismatch_and_full_pkce_sso_flow(self) -> None:
        # 1. Confirm password mismatch rejected
        c_reg = self._client()
        st, body, _ = self._req(c_reg, "/api/register", {
            "username": "boyuan", "display_name": "郑博元", "password": "Password123!", "password_confirm": "Mismatch999!"
        })
        self.assertEqual(st, 400)
        self.assertIn("不一致", body.get("error", ""))

        # Register legacy 'boyuan' (gets Yu-Number 10001)
        st, _, _ = self._req(c_reg, "/api/register", {
            "username": "boyuan", "display_name": "郑博元", "password": "Password123!", "password_confirm": "Password123!"
        })
        self.assertEqual(st, 200)

        self.assertFalse(self._req(c_reg, "/api/me")[1]["sso_enabled"])
        self.assertEqual(self._req(c_reg, "/api/login", {"username": "boyuan", "password": "Password123!"})[0], 200)

        # Preserve a distinct legacy username, business ID and admin role.
        users_file = Path(self.tmpdir, "users.json")
        store = json.loads(users_file.read_text())
        users = store["users"]
        users["legacy"] = users.pop("boyuan")
        users["legacy"]["role"] = "admin"
        users["ts_43"] = {**users["legacy"], "account_id": "ts_43"}
        users_file.write_text(json.dumps(store))
        original = users_file.read_bytes()
        self.cfg_file.write_text("{")
        self.assertEqual(self._req(c_reg, "/api/me")[0], 401)
        self.assertEqual(self._req(c_reg, "/auth/login")[0], 503)
        self.assertEqual(self._req(c_reg, "/api/register", {})[0], 403)
        self.cfg_file.write_text(json.dumps(self.site_cfg))
        self.assertEqual(self._req(c_reg, "/api/me")[0], 401)
        old = {"username": "legacy", "password": "Password123!"}
        for path in ("/api/register", "/api/login", "/api/change-password", "/api/join"):
            with self.subTest(path=path):
                st, body, _ = self._req(c_reg, path, old)
                self.assertEqual(st, 403)
                self.assertTrue(body["sso_enabled"])
        result = subprocess.run([sys.executable, str(REPO / "server.py"), "set-user", "--data-dir", self.tmpdir,
                                 "--username", "new", "--password", "Password123!"], capture_output=True)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(users_file.read_bytes(), original)
        self.assertFalse(Path(self.tmpdir, "registry.json").exists())
        st, guide, _ = self._req(c_reg, "/join.md")
        self.assertEqual(st, 200)
        self.assertIn(self.base + "/quota/", guide)
        self.assertNotIn("api/join", guide)

        # 2. Unauthenticated /api/me reports sso_enabled=True
        c_sso = self._client()
        st, me0, _ = self._req(c_sso, "/api/me")
        self.assertEqual(st, 401)
        self.assertTrue(me0.get("sso_enabled"))

        self._login_sso(c_sso)
        st, me1, _ = self._req(c_sso, "/api/me")
        self.assertEqual(st, 200)
        self.assertEqual(me1["sso_sub"], "topiclab:42")
        self.assertEqual(me1["account_id"], "ts_42")

        profile_url = "/api/my/tashan-profile?field="
        self.assertEqual(self._req(self._client(), profile_url + "real_name")[0], 401)
        for invalid in ("phone", "email", "real_name&field=display_name", "real_name&user_id=43"):
            self.assertEqual(self._req(c_sso, profile_url + invalid)[0], 400)
        upstream = next(reversed(self.upstream_state["sessions"].values()))
        shared = upstream["user"]["profile"]
        self.assertEqual(self._req(c_sso, profile_url + "real_name")[1]["value"], "")
        shared.update(display_name="最新昵称", real_name="非公开实名", email="private@example.invalid")
        for field in ("display_name", "real_name"):
            status, data, headers = self._req(c_sso, profile_url + field)
            self.assertEqual(status, 200)
            self.assertEqual(data, {"sso_sub": me1["sso_sub"], "value": shared[field]})
            self.assertEqual(headers.get("Cache-Control"), "no-store")
        self.assertEqual(self._req(c_sso, "/api/me")[1], me1)
        for file in Path(self.tmpdir).glob("*.json"):
            self.assertNotIn(shared["real_name"], str(json.loads(file.read_text())))
            self.assertNotIn(shared["email"], file.read_text())

        self.assertTrue(me1["can_claim_legacy"])
        stale = self._client()
        self._login_sso(stale)
        self.assertEqual(self._req(c_sso, "/api/my/claim-legacy", {**old, "password": "wrong"})[0], 403)
        # 5. Claim legacy 'boyuan' account -> inherits Yu-Number 10001!
        st, cl, _ = self._req(c_sso, "/api/my/claim-legacy", old)
        self.assertEqual(st, 200, cl)
        self.assertEqual(cl["account_id"], "boyuan")
        self.assertEqual(cl["yu_number"], "10001")

        st, me2, _ = self._req(c_sso, "/api/me")
        self.assertEqual(st, 200)
        self.assertEqual(me2["account_id"], "boyuan")
        self.assertEqual(me2["yu_number"], "10001")

        self.assertEqual(me2["role"], "admin")
        self.assertEqual(me2["username"], "legacy")
        self.assertFalse(me2["can_claim_legacy"])
        self.assertEqual(self._req(stale, "/api/me")[0], 401)
        self.assertEqual(self._req(c_sso, "/api/my/claim-legacy", {**old, "username": "ts_43"})[0], 409)

        # A matching legacy username is not proof of ownership.
        other = self._client()
        self._login_sso(other, uid=43)
        me3 = self._req(other, "/api/me")[1]
        self.assertNotEqual(me3["account_id"], "ts_43")
        self.assertEqual(me3["role"], "viewer")
        self.assertEqual(self._req(other, "/api/my/claim-legacy", old)[0], 409)
        self.assertEqual(json.loads(users_file.read_text())["users"]["ts_43"], users["ts_43"])

        # 6. Logout revokes upstream session
        st, _, _ = self._req(c_sso, "/api/logout", {})
        self.assertEqual(st, 200)
        self.assertTrue(len(self.upstream_state["revoked"]) >= 1)
        self.assertEqual(self._req(c_sso, "/api/me")[0], 401)
        self._login_sso(c_sso)
        self.assertEqual(self._req(c_sso, "/api/me")[1], me2)
        connect = "/api/my/connect-local-device"
        self.assertEqual(self._req(self._client(), connect, {})[0], 401)
        self.assertEqual(self._req(c_sso, connect, {"account_id": "another"})[0], 400)
        before = users_file.read_bytes()
        st, result, _ = self._req(c_sso, connect, {})
        self.assertEqual(st, 200)
        device = result["device"]
        self.assertEqual(device["account_id"], me2["account_id"])
        self.assertTrue(device["ingest_token"].startswith("tq_"))
        self.assertEqual(users_file.read_bytes(), before)
        for invalid in ("subject", "guest", "expired", "revoked"):
            self._login_sso(c_sso)
            upstream = next(reversed(self.upstream_state["sessions"].values()))
            if invalid == "subject":
                upstream["user"]["user_id"] = 43
            elif invalid == "guest":
                upstream["user"]["is_guest"] = True
            elif invalid == "expired":
                upstream["expires_at"] = int(time.time()) - 1
            else:
                upstream["active"] = False
            self.assertEqual(self._req(c_sso, profile_url + "real_name")[0], 401)
            self.assertEqual(self._req(c_sso, "/api/me")[0], 401)
        self.proc.terminate()
        logs, _ = self.proc.communicate(timeout=3)
        self.assertNotIn(b"code_xyz", logs)


if __name__ == "__main__":
    unittest.main()
