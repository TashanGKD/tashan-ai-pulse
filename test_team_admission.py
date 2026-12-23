import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path

import server


class TeamAdmissionTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.data_dir = Path(self._tmp.name)
        self.secret = server.load_or_create_secret(self.data_dir / "session_secret.key")
        # Seed Boyuan (admin) + Tashan team first, then add new users Alice & Bob outside Tashan
        salt, digest = server.hash_password("pass1234")
        server.atomic_write_json(self.data_dir / "users.json", {"users": {
            "boyuan": {"username": "boyuan", "account_id": "boyuan", "display_name": "猪肉八元一斤", "role": "admin", "salt": salt, "password_hash": digest},
        }})
        server.add_member_to_team(self.data_dir, "tashan", "boyuan", role="admin", real_name="郑博元")
        self.code = server.add_invites(self.data_dir, count=1, label="测试多用码", team_id="tashan")[0]["code"]
        server.atomic_write_json(self.data_dir / "users.json", {"users": {
            "boyuan": {"username": "boyuan", "account_id": "boyuan", "display_name": "猪肉八元一斤", "role": "admin", "salt": salt, "password_hash": digest},
            "alice": {"username": "alice", "account_id": "alice", "display_name": "小爱", "role": "viewer", "salt": salt, "password_hash": digest},
            "bob": {"username": "bob", "account_id": "bob", "display_name": "阿宝", "role": "viewer", "salt": salt, "password_hash": digest},
        }})

        handler_cls = server.make_handler(self.secret, self.data_dir, secure_cookie=False)
        self.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
        self.port = self.httpd.server_address[1]
        self._thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self._thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self._tmp.cleanup()

    def req(self, method, path, body=None, cookie=""):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {}
        if cookie:
            headers["Cookie"] = cookie
        raw = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            raw = json.dumps(body).encode("utf-8")
        conn.request(method, path, raw, headers)
        res = conn.getresponse()
        data = res.read()
        sc = res.getheader("Set-Cookie") or ""
        ctype = res.getheader("Content-Type") or ""
        conn.close()
        if "application/json" in ctype:
            return res.status, json.loads(data.decode("utf-8")), sc
        return res.status, data.decode("utf-8", errors="replace"), sc

    def login(self, username, password):
        st, _, sc = self.req("POST", "/api/login", {"username": username, "password": password})
        self.assertEqual(st, 200)
        return sc.split(";", 1)[0]

    def test_preview_qr_realname_approval_and_open_toggle(self):
        # 1. Public invite preview & QR SVG (valid vs invalid code)
        st, prev, _ = self.req("GET", f"/api/teams/invite-preview?code={self.code}")
        self.assertEqual(st, 200)
        self.assertEqual(prev["team_id"], "tashan")
        self.assertTrue(prev["require_approval"])
        self.assertNotIn("members", prev)

        st, svg, _ = self.req("GET", f"/api/teams/invite-qr.svg?code={self.code}")
        self.assertEqual(st, 200)
        self.assertIn("<svg", svg)
        self.assertIn("<path", svg)

        st, _, _ = self.req("GET", "/api/teams/invite-qr.svg?code=TS-INVALID99")
        self.assertEqual(st, 404)

        cookie_boyuan = self.login("boyuan", "pass1234")
        cookie_alice = self.login("alice", "pass1234")
        cookie_bob = self.login("bob", "pass1234")

        # 2. Missing/too-short real_name rejected
        st, err, _ = self.req("POST", "/api/teams/join", {"invite_code": self.code, "real_name": ""}, cookie=cookie_alice)
        self.assertEqual(st, 400)
        self.assertIn("真实姓名", err["error"])

        # 3. Default require_approval=True -> creates pending request + notifies admin + hides team data before approval
        st, j1, _ = self.req("POST", "/api/teams/join", {
            "invite_code": self.code, "real_name": "李明", "note": "软物质方向"
        }, cookie=cookie_alice)
        self.assertEqual(st, 200)
        self.assertTrue(j1["pending_approval"])
        req_id = j1["request"]["id"]

        # Duplicate submit is idempotent (updates note in place, does not duplicate)
        st, j2, _ = self.req("POST", "/api/teams/join", {
            "invite_code": self.code, "real_name": "李明", "note": "软物质方向，博元推荐"
        }, cookie=cookie_alice)
        self.assertEqual(st, 200)
        self.assertEqual(j2["request"]["id"], req_id)

        # Before approval, Alice cannot see Tashan in her dashboard
        st, adash, _ = self.req("GET", "/api/dashboard", cookie=cookie_alice)
        self.assertEqual(st, 200)
        self.assertEqual(adash["my_teams"], [])
        self.assertEqual(len(adash["my_pending_team_requests"]), 1)

        # Admin Boyuan sees exactly 1 pending request in dashboard
        st, bdash, _ = self.req("GET", "/api/dashboard?team_id=tashan", cookie=cookie_boyuan)
        self.assertEqual(st, 200)
        self.assertEqual(len(bdash["active_team"]["pending_requests"]), 1)
        self.assertEqual(bdash["active_team"]["pending_requests"][0]["note"], "软物质方向，博元推荐")

        # Non-admin cannot approve
        st, _, _ = self.req("POST", "/api/teams/requests/review", {
            "team_id": "tashan", "request_id": req_id, "action": "approve"
        }, cookie=cookie_alice)
        self.assertEqual(st, 403)

        # Admin approves -> Alice joins with team_real_name="李明"
        st, rev, _ = self.req("POST", "/api/teams/requests/review", {
            "team_id": "tashan", "request_id": req_id, "action": "approve"
        }, cookie=cookie_boyuan)
        self.assertEqual(st, 200)
        self.assertEqual(rev["status"], "approved")

        # Check Alice's real name appears in team dashboard
        st, adash2, _ = self.req("GET", "/api/dashboard?team_id=tashan", cookie=cookie_alice)
        self.assertEqual(st, 200)
        self.assertEqual(adash2["active_team"]["my_real_name"], "李明")

        # 4. Admin toggles require_approval=False -> Bob joins IMMEDIATELY using the SAME multi-use invite code!
        st, sres, _ = self.req("POST", "/api/teams/settings", {
            "team_id": "tashan", "require_approval": False
        }, cookie=cookie_boyuan)
        self.assertEqual(st, 200)
        self.assertFalse(sres["require_approval"])

        st, jbob, _ = self.req("POST", "/api/teams/join", {
            "invite_code": self.code, "real_name": "王强", "note": ""
        }, cookie=cookie_bob)
        self.assertEqual(st, 200)
        self.assertFalse(jbob["pending_approval"])
        self.assertEqual(jbob["team"]["id"], "tashan")

        # 5. Member updates own per-team real name
        st, rn_res, _ = self.req("POST", "/api/teams/my-real-name", {
            "team_id": "tashan", "real_name": "王强博士"
        }, cookie=cookie_bob)
        self.assertEqual(st, 200)
        self.assertEqual(rn_res["real_name"], "王强博士")


if __name__ == "__main__":
    unittest.main()
