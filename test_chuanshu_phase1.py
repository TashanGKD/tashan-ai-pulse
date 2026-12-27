import http.cookiejar
import json
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent


class TestChuanshuPhase1(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        cls.port = s.getsockname()[1]
        s.close()
        cls.tmpdir = tempfile.mkdtemp(prefix="chuanshu_p1_test_")
        cls.proc = subprocess.Popen(
            [
                sys.executable,
                str(REPO / "server.py"),
                "serve",
                "--host",
                "127.0.0.1",
                "--port",
                str(cls.port),
                "--data-dir",
                cls.tmpdir,
                "--insecure-cookie",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        cls.base = f"http://127.0.0.1:{cls.port}"
        for _ in range(50):
            try:
                urllib.request.urlopen(f"{cls.base}/api/me", timeout=1)
                break
            except urllib.error.HTTPError:
                break
            except Exception:
                time.sleep(0.15)
        else:
            raise RuntimeError("test server did not start in time")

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
            hdrs.setdefault("Origin", self.base)
        req = urllib.request.Request(f"{self.base}{path}", data=body, headers=hdrs)
        try:
            with opener.open(req, timeout=8) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", errors="replace")
            try:
                return e.code, json.loads(raw)
            except Exception:
                return e.code, {"raw": raw}

    def _req_raw(self, opener, path):
        req = urllib.request.Request(f"{self.base}{path}")
        try:
            with opener.open(req, timeout=8) as resp:
                return resp.status, dict(resp.headers.items()), resp.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers.items()), e.read()

    def _register(self, opener, username, password, display_name, invite_code=""):
        st, d = self._req_json(
            opener,
            "/api/register",
            {
                "username": username,
                "password": password,
                "display_name": display_name,
                "invite_code": invite_code,
            },
        )
        self.assertEqual(st, 200, f"register failed: {d}")
        return d

    def test_01_static_web_shell_and_legacy_fallback(self):
        c = self._client()
        st, hdrs, body = self._req_raw(c, "/")
        self.assertEqual(st, 200)
        text = body.decode("utf-8")
        self.assertIn("<title>传书", text)
        self.assertIn("web/main.js", text)

        st_js, hdrs_js, body_js = self._req_raw(c, "/web/main.js")
        self.assertEqual(st_js, 200)
        self.assertIn("javascript", str(hdrs_js.get("Content-Type", "")).lower())
        self.assertIn("bootstrapUser", body_js.decode("utf-8"))

        st_css, hdrs_css, _ = self._req_raw(c, "/web/styles/tokens.css")
        self.assertEqual(st_css, 200)
        self.assertIn("css", str(hdrs_css.get("Content-Type", "")).lower())

        # Path traversal must be blocked
        st_trav, _, _ = self._req_raw(c, "/web/../server.py")
        self.assertIn(st_trav, (400, 404))

        # Legacy fallback route stays intact
        st_leg, _, body_leg = self._req_raw(c, "/legacy")
        self.assertEqual(st_leg, 200)
        self.assertIn('id="webPetName"', body_leg.decode("utf-8"))

        # Purged dead do_POST block regression: POST to GET-only attachment path must return 404 (never 500)
        st_dead, _ = self._req_json(c, "/api/messages/attachments/nonexistent", {})
        self.assertEqual(st_dead, 404)

    def test_03_privacy_isolation_contracts_dnd_csrf_and_peer_history(self):
        owner = self._client()
        member = self._client()
        outsider = self._client()

        self._register(owner, "sec_owner", "OldPass123!", "安全测试主")
        self._register(member, "sec_member", "Pass123456!", "组织成员")
        self._register(outsider, "sec_outsider", "Pass123456!", "外部路人")

        _, o_me = self._req_json(owner, "/api/me")
        _, m_me = self._req_json(member, "/api/me")
        o_id, m_id = o_me["account_id"], m_me["account_id"]

        # 1. Personal QR card SVG works when logged in
        st_qr, hdrs_qr, body_qr = self._req_raw(owner, "/api/my/card-qr.svg")
        self.assertEqual(st_qr, 200)
        self.assertIn("svg", str(hdrs_qr.get("Content-Type", "")).lower())
        self.assertIn(b"<svg", body_qr)

        # 2. Password change contract (old_password -> 200) & CSRF block on cross-origin
        st_csrf, _ = self._req_json(
            owner,
            "/api/change-password",
            {"old_password": "OldPass123!", "new_password": "NewPass123!"},
            headers={"Origin": "https://evil.example"},
        )
        self.assertEqual(st_csrf, 403)
        st_pw, pw_res = self._req_json(
            owner,
            "/api/change-password",
            {"old_password": "OldPass123!", "new_password": "NewPass123!"},
        )
        self.assertEqual(st_pw, 200, pw_res)

        # 3. Default org approval flow + system notification contact + bio/real_name/invites on org profile
        st_ct, ct = self._req_json(owner, "/api/teams/create", {"name": "保密实验室", "description": "独立科研组织简介"})
        self.assertEqual(st_ct, 200, ct)
        org_id = ct["team"]["id"]
        inv_code = ct["invite_code"]
        self.assertTrue(inv_code)

        # Member applies -> pending_approval=True
        st_jn, jn = self._req_json(member, "/api/teams/join", {"invite_code": inv_code, "real_name": "张三丰", "note": "申请加入"})
        self.assertEqual(st_jn, 200, jn)
        self.assertTrue(jn.get("pending_approval"))
        req_id = jn["request"]["id"]

        # Admin gets clickable tashan-support contact in /api/messages
        st_oms, oms = self._req_json(owner, "/api/messages?box=all&limit=50")
        self.assertEqual(st_oms, 200)
        self.assertTrue(any(c["account_id"] == "tashan-support" for c in oms["contacts"]))

        # Org profile exposes bio (from description), existing invites (no empty list!), and pending_requests
        st_op, op = self._req_json(owner, f"/api/profile/{org_id}")
        self.assertEqual(st_op, 200, op)
        self.assertEqual(op["profile"]["bio"], "独立科研组织简介")
        self.assertTrue(len(op["profile"]["invites"]) >= 1)
        self.assertEqual(len(op["profile"]["pending_requests"]), 1)

        # Approve member -> real_name appears in org profile human_members
        st_rv, rv = self._req_json(owner, "/api/teams/requests/review", {"team_id": org_id, "request_id": req_id, "action": "approve"})
        self.assertEqual(st_rv, 200, rv)
        _, op2 = self._req_json(owner, f"/api/profile/{org_id}")
        m_row = next((x for x in op2["profile"]["human_members"] if x["account_id"] == m_id), None)
        self.assertIsNotNone(m_row)
        self.assertEqual(m_row["real_name"], "张三丰")

        # 4. Private AI strict visibility isolation across /api/profile, /api/friends/lookup, /api/messages, /api/citizens
        st_pa, pa = self._req_json(
            owner,
            "/api/citizens/create",
            {"owner_type": "human", "name": "绝密个人AI", "role_title": "私密草稿", "visibility": "private"},
        )
        self.assertIn(st_pa, (200, 201), pa)
        pa_id, pa_yu = pa["citizen"]["citizen_id"], pa["citizen"]["yu_number"]
        self.assertTrue(pa["citizen"].get("bind_cmd"))

        st_oa, oa = self._req_json(
            owner,
            "/api/citizens/create",
            {"owner_type": "team", "owner_team_id": org_id, "name": "绝密组织AI", "role_title": "仅管理员", "visibility": "private"},
        )
        self.assertIn(st_oa, (200, 201), oa)
        oa_id, oa_yu = oa["citizen"]["citizen_id"], oa["citizen"]["yu_number"]

        # Outsider & non-admin member CANNOT view private AI profiles or lookup them
        self.assertEqual(self._req_json(outsider, f"/api/profile/{pa_yu}")[0], 403)
        self.assertEqual(self._req_json(member, f"/api/profile/{oa_yu}")[0], 403)
        self.assertEqual(self._req_json(outsider, f"/api/friends/lookup?q={pa_yu}")[0], 404)
        self.assertEqual(self._req_json(member, f"/api/friends/lookup?q={oa_yu}")[0], 404)
        # Non-admin member does NOT see private org AI in /api/citizens or org profile or /api/messages members
        _, m_cits = self._req_json(member, "/api/citizens")
        self.assertFalse(any(x["citizen_id"] == oa_id for x in m_cits.get("team_citizens", [])))
        _, m_orgp = self._req_json(member, f"/api/profile/{org_id}")
        self.assertFalse(any(x["citizen_id"] == oa_id for x in m_orgp["profile"]["org_ai_employees"]))
        _, out_msgs = self._req_json(outsider, "/api/messages?box=all&limit=20")
        self.assertFalse(any(x["account_id"] == pa_id for x in out_msgs.get("members", [])))

        # 5. Global DND silences pulse unmuted_unread_count + peer-scoped /api/messages?peer=
        st_dnd, _ = self._req_json(member, "/api/my/inbox-policy", {"inbox_policy": "dnd"})
        self.assertEqual(st_dnd, 200)
        st_dm, _ = self._req_json(owner, "/api/messages", {"to_account_id": m_id, "body": "免打扰测试消息", "approved_by_human": True})
        self.assertIn(st_dm, (200, 201))
        _, m_pulse = self._req_json(member, "/api/messages/pulse")
        self.assertEqual(m_pulse["unmuted_unread_count"], 0)
        self.assertTrue(m_pulse["latest_unread"]["muted"])

        # Peer-filtered fetch returns strictly that thread
        st_pf, pf = self._req_json(member, f"/api/messages?box=all&peer={o_id}&limit=50")
        self.assertEqual(st_pf, 200)
        self.assertTrue(any(m["body"] == "免打扰测试消息" for m in pf["messages"]))

    def test_02_dual_sovereign_profiles_pin_mute_and_reply_to(self):
        alice = self._client()
        bob = self._client()
        carol = self._client()

        self._register(alice, "alice_p1", "Pass123456!", "郑博元")
        self._register(bob, "bob_p1", "Pass123456!", "徐喆")
        self._register(carol, "carol_p1", "Pass123456!", "孙宇涵")

        _, a_me = self._req_json(alice, "/api/me")
        _, b_me = self._req_json(bob, "/api/me")
        _, c_me = self._req_json(carol, "/api/me")
        a_id, a_yu = a_me["account_id"], a_me["yu_number"]
        b_id, b_yu = b_me["account_id"], b_me["yu_number"]
        c_id, c_yu = c_me["account_id"], c_me["yu_number"]

        # Alice creates a Sovereign Organization (#8xxxx), toggles open join, mints invite, and Bob & Carol join
        st_ct, ct = self._req_json(alice, "/api/teams/create", {"name": "他山研究院", "description": "跨学科科研协作"})
        self.assertIn(st_ct, (200, 201), ct)
        org_id = ct["team"]["id"]
        st_ts, _ = self._req_json(alice, "/api/teams/settings", {"team_id": org_id, "require_approval": False})
        self.assertEqual(st_ts, 200)
        st_inv, inv = self._req_json(alice, "/api/teams/invites", {"team_id": org_id, "count": 1})
        self.assertIn(st_inv, (200, 201), inv)
        inv_code = (inv.get("invites") or [{}])[0].get("code", "")
        self.assertTrue(inv_code, inv)

        st_jb, jb = self._req_json(bob, "/api/teams/join", {"invite_code": inv_code, "real_name": "徐喆"})
        self.assertIn(st_jb, (200, 201), jb)
        st_jc, jc = self._req_json(carol, "/api/teams/join", {"invite_code": inv_code, "real_name": "孙宇涵"})
        self.assertIn(st_jc, (200, 201), jc)

        # Verify /api/my/teams exposes org yu_number (#8xxxx)
        st_t, tdata = self._req_json(alice, "/api/my/teams")
        self.assertEqual(st_t, 200)
        org_row = next((t for t in tdata.get("teams", []) if t["id"] == org_id), None)
        self.assertIsNotNone(org_row)
        self.assertTrue(str(org_row.get("yu_number", "")).startswith("8"), org_row)

        # Create 1 personal AI (#1xxxx01) and 1 org AI (#8xxxx01) both managed by Alice
        st_pai, pai = self._req_json(
            alice,
            "/api/citizens/create",
            {"owner_type": "human", "name": "小玉研发助手", "role_title": "架构与代码", "visibility": "public"},
        )
        self.assertIn(st_pai, (200, 201), pai)
        pai_id = pai["citizen"]["citizen_id"]
        pai_yu = pai["citizen"]["yu_number"]
        self.assertTrue(pai_yu.startswith(a_yu), f"personal AI yu {pai_yu} must inherit {a_yu}")

        st_oai, oai = self._req_json(
            alice,
            "/api/citizens/create",
            {"owner_type": "team", "owner_team_id": org_id, "name": "吾愿", "role_title": "社区大管家", "visibility": "public"},
        )
        self.assertIn(st_oai, (200, 201), oai)
        oai_id = oai["citizen"]["citizen_id"]
        oai_yu = oai["citizen"]["yu_number"]
        self.assertTrue(oai_yu.startswith(org_row["yu_number"]), f"org AI yu {oai_yu} must inherit {org_row['yu_number']}")

        # 1. Dual-Sovereign Profile Axiom Check: Individual profile MUST NOT mix org AI into personal_ai_employees
        st_p, p_alice = self._req_json(bob, f"/api/profile/{a_yu}")
        self.assertEqual(st_p, 200, p_alice)
        self.assertEqual(p_alice["entity_type"], "individual")
        personal_ids = [x["citizen_id"] for x in p_alice["profile"]["personal_ai_employees"]]
        self.assertIn(pai_id, personal_ids)
        self.assertNotIn(oai_id, personal_ids, "Organization AI must NEVER appear under individual personal_ai_employees!")
        org_ids = [o["team_id"] for o in p_alice["profile"]["organizations"]]
        self.assertIn(org_id, org_ids)

        # 2. Organization Profile Check (by team_id AND by 8xxxx yu_number)
        for key in (org_id, org_row["yu_number"]):
            st_op, p_org = self._req_json(bob, f"/api/profile/{key}")
            self.assertEqual(st_op, 200, p_org)
            self.assertEqual(p_org["entity_type"], "organization")
            org_ai_ids = [x["citizen_id"] for x in p_org["profile"]["org_ai_employees"]]
            self.assertIn(oai_id, org_ai_ids)
            self.assertNotIn(pai_id, org_ai_ids)

        # 3. AI Profile Check
        st_ap, p_oai = self._req_json(bob, f"/api/profile/{oai_yu}")
        self.assertEqual(st_ap, 200, p_oai)
        self.assertEqual(p_oai["entity_type"], "ai")
        self.assertEqual(p_oai["profile"]["owner_type"], "team")
        self.assertEqual(p_oai["profile"]["owner_yu_number"], org_row["yu_number"])

        # 4. Plaza returns organizations + public AI citizens
        st_pl, plaza = self._req_json(bob, "/api/plaza")
        self.assertEqual(st_pl, 200, plaza)
        self.assertTrue(any(o["team_id"] == org_id for o in plaza.get("organizations", [])))
        self.assertTrue(any(x["citizen_id"] == oai_id for x in plaza.get("ai_citizens", [])))

        # 5. Quote-Reply (reply_to_id) + cross-thread spoof protection
        st_m1, m1 = self._req_json(bob, "/api/messages", {"to_account_id": a_id, "body": "你好博元，这是第一条消息", "approved_by_human": True})
        self.assertIn(st_m1, (200, 201), m1)
        m1_id = m1["message"]["id"]

        st_mc, mc = self._req_json(carol, "/api/messages", {"to_account_id": b_id, "body": "这是一条 Carol 给 Bob 的私密消息", "approved_by_human": True})
        self.assertIn(st_mc, (200, 201), mc)
        mc_id = mc["message"]["id"]

        # Valid same-thread reply
        st_m2, m2 = self._req_json(
            alice,
            "/api/messages",
            {"to_account_id": b_id, "body": "收到，我引用回复你", "reply_to_id": m1_id, "approved_by_human": True},
        )
        self.assertIn(st_m2, (200, 201), m2)
        rt = m2["message"].get("reply_to")
        self.assertIsInstance(rt, dict)
        self.assertEqual(rt["id"], m1_id)
        self.assertIn("第一条消息", rt["preview"])

        # Cross-thread spoofed reply_to_id must be ignored (Alice cannot leak Carol->Bob message)
        st_m3, m3 = self._req_json(
            alice,
            "/api/messages",
            {"to_account_id": b_id, "body": "试图越权引用", "reply_to_id": mc_id, "approved_by_human": True},
        )
        self.assertIn(st_m3, (200, 201), m3)
        self.assertIsNone(m3["message"].get("reply_to"))

        # 6. Pin & Mute Preferences + Pulse unmuted_unread_count
        # Bob has 2 unread messages from Alice + 1 unread from Carol = 3 unread
        st_p1, pulse1 = self._req_json(bob, "/api/messages/pulse")
        self.assertEqual(st_p1, 200, pulse1)
        self.assertGreaterEqual(pulse1["unread_count"], 3)
        self.assertEqual(pulse1["unmuted_unread_count"], pulse1["unread_count"])

        # Bob mutes Alice and pins Carol
        st_pr1, pr1 = self._req_json(bob, "/api/messages/preferences", {"peer_id": a_id, "muted": True})
        self.assertEqual(st_pr1, 200, pr1)
        st_pr2, pr2 = self._req_json(bob, "/api/messages/preferences", {"peer_id": c_id, "pinned": True})
        self.assertEqual(st_pr2, 200, pr2)

        # Pulse excludes Alice's 2 unread messages from unmuted_unread_count
        st_p2, pulse2 = self._req_json(bob, "/api/messages/pulse")
        self.assertEqual(st_p2, 200, pulse2)
        self.assertEqual(pulse2["unmuted_unread_count"], pulse1["unread_count"] - 2)
        self.assertIn(a_id, pulse2["muted_peers"])

        # GET /api/messages lists pinned Carol at top and exposes pinned/muted flags
        st_ms, ms = self._req_json(bob, "/api/messages?box=all&limit=50")
        self.assertEqual(st_ms, 200, ms)
        contacts = ms["contacts"]
        self.assertEqual(contacts[0]["account_id"], c_id)
        self.assertTrue(contacts[0]["pinned"])
        alice_row = next(x for x in contacts if x["account_id"] == a_id)
        self.assertTrue(alice_row["muted"])


if __name__ == "__main__":
    unittest.main()
