import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path

import server


class MultiTeamPlazaTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data_dir = Path(self.tmp.name)
        self.secret = server.load_or_create_secret(self.data_dir / ".secret")

        # Seed a legacy admin user & device (pre-teams.json) to test automatic migration into 'tashan'
        salt, digest = server.hash_password("admin12345")
        server.atomic_write_json(self.data_dir / "users.json", {
            "users": {
                "boyuan": {
                    "display_name": "郑博元",
                    "role": "admin",
                    "account_id": "boyuan",
                    "salt": salt,
                    "password_hash": digest,
                    "updated_at": server.now_iso(),
                }
            }
        })
        server.atomic_write_json(self.data_dir / "registry.json", {
            "devices": {
                "boyuan-mac": {
                    "device_id": "boyuan-mac",
                    "device_name": "Mac 主力机",
                    "account_id": "boyuan",
                    "account_name": "郑博元",
                    "member_type": "human",
                    "ingest_token": "tq_boyuan_legacy",
                    "created_at": server.now_iso(),
                }
            }
        })
        server.load_invites(self.data_dir)

        handler_cls = server.make_handler(self.secret, self.data_dir, secure_cookie=False)
        self.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def req(self, method, path, body=None, cookie=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        headers = {"Host": f"127.0.0.1:{self.port}"}
        if cookie:
            headers["Cookie"] = cookie
        payload = None
        if body is not None:
            payload = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
            headers["Origin"] = f"http://127.0.0.1:{self.port}"
        conn.request(method, path, body=payload, headers=headers)
        resp = conn.getresponse()
        raw = resp.read().decode("utf-8", errors="replace")
        set_cookie = resp.getheader("Set-Cookie")
        conn.close()
        try:
            data = json.loads(raw)
        except Exception:
            data = raw
        return resp.status, data, set_cookie

    def test_legacy_migration_open_signup_multiteam_and_plaza(self):
        # 1. Legacy admin logs in -> auto-migrated into default 'tashan' team
        st, data, ck_admin = self.req("POST", "/api/login", {"username": "boyuan", "password": "admin12345"})
        self.assertEqual(st, 200)
        cookie_admin = ck_admin.split(";")[0]

        st, dash, _ = self.req("GET", "/api/dashboard", cookie=cookie_admin)
        self.assertEqual(st, 200)
        self.assertEqual(dash["active_team_id"], "tashan")
        self.assertEqual(dash["my_teams"][0]["name"], "他山")
        self.assertEqual(dash["my_teams"][0]["role"], "admin")
        tashan_code = dash["active_team"]["invites"][0]["code"]

        # 2. Open self-registration WITHOUT invite code -> 0 teams!
        st, reg, ck_alice = self.req("POST", "/api/register", {
            "username": "alice",
            "display_name": "林小满",
            "password": "password123",
        })
        self.assertEqual(st, 200)
        self.assertIsNone(reg["joined_team"])
        cookie_alice = ck_alice.split(";")[0]

        st, adash, _ = self.req("GET", "/api/dashboard", cookie=cookie_alice)
        self.assertEqual(st, 200)
        self.assertEqual(adash["my_teams"], [])
        self.assertEqual(adash["active_team_id"], "")
        # Privacy isolation: solo user does NOT see Tashan members
        self.assertNotIn("boyuan", [a["account_id"] for a in adash["accounts"]])

        # 3. Alice creates her own team ("量子小组"), becomes admin, gets invite code
        st, created, _ = self.req("POST", "/api/teams/create", {
            "name": "量子小组",
            "description": "一起读论文",
        }, cookie=cookie_alice)
        self.assertEqual(st, 200)
        lab_tid = created["team"]["id"]
        lab_code = created["invite_code"]
        self.assertEqual(created["team"]["role"], "admin")

        # 4. Alice ALSO joins Tashan using Tashan's invite code (requires real_name + admin approval by default)
        st, joined, _ = self.req("POST", "/api/teams/join", {
            "invite_code": tashan_code,
            "real_name": "林小爱",
            "note": "量子小组协作者",
        }, cookie=cookie_alice)
        self.assertEqual(st, 200)
        self.assertTrue(joined["pending_approval"])
        self.assertEqual(joined["team"]["id"], "tashan")
        req_id = joined["request"]["id"]

        # Admin Boyuan approves Alice's join request -> Alice becomes a member of Tashan (N:M)!
        st, rev, _ = self.req("POST", "/api/teams/requests/review", {
            "team_id": "tashan",
            "request_id": req_id,
            "action": "approve",
        }, cookie=cookie_admin)
        self.assertEqual(st, 200)
        self.assertEqual(rev["status"], "approved")

        st, my_teams, _ = self.req("GET", "/api/my/teams", cookie=cookie_alice)
        self.assertEqual(st, 200)
        tids = {t["id"] for t in my_teams["teams"]}
        self.assertEqual(tids, {"tashan", lab_tid})

        # Non-admin Alice cannot generate invites for Tashan (403)
        st, _, _ = self.req("POST", "/api/teams/invites", {"team_id": "tashan", "count": 1}, cookie=cookie_alice)
        self.assertEqual(st, 403)

        # Admin Alice CAN generate invites for her own team
        st, inv_res, _ = self.req("POST", "/api/teams/invites", {"team_id": lab_tid, "count": 2}, cookie=cookie_alice)
        self.assertEqual(st, 200)
        self.assertGreaterEqual(len(inv_res["invites"]), 3)

        # 5. Bob joins via /api/join WITHOUT invite_code (open AI-Native onboarding!)
        st, jbob, _ = self.req("POST", "/api/join", {
            "member_name": "陈远",
            "device_name": "Ubuntu 节点",
            "username": "chenyuan",
            "password": "password123",
            "public_opt_in": True,
        })
        self.assertEqual(st, 200)
        self.assertIsNone(jbob["joined_team"])

        # 6. Public Plaza / Leaderboard: default opt-out hides boyuan & alice; opting in shows them with org badge
        st, plaza0, _ = self.req("GET", "/api/plaza?scope=7d&sort=usage")
        self.assertEqual(st, 200)
        ids0 = [e["account_id"] for e in plaza0["entries"]]
        self.assertIn("chenyuan", ids0)
        self.assertNotIn("boyuan", ids0)

        # Boyuan opts in with org badge 'tashan'
        st, pub, _ = self.req("POST", "/api/my/public-profile", {
            "public_opt_in": True,
            "public_team_id": "tashan",
        }, cookie=cookie_admin)
        self.assertEqual(st, 200)
        st, plaza1, _ = self.req("GET", "/api/plaza?scope=7d&sort=usage")
        self.assertEqual(st, 200)
        b_entry = next((e for e in plaza1["entries"] if e["account_id"] == "boyuan"), None)
        self.assertIsNotNone(b_entry)
        self.assertEqual(b_entry["org_badge"], "他山")

        # 7. Alice leaves Tashan -> removed cleanly
        st, left, _ = self.req("POST", "/api/teams/leave", {"team_id": "tashan"}, cookie=cookie_alice)
        self.assertEqual(st, 200)
        st, my_teams2, _ = self.req("GET", "/api/my/teams", cookie=cookie_alice)
        self.assertEqual([t["id"] for t in my_teams2["teams"]], [lab_tid])


if __name__ == "__main__":
    unittest.main()
