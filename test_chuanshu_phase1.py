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
        st_home, _, body_home = self._req_raw(c, "/")
        self.assertEqual(st_home, 200)
        home_text = body_home.decode("utf-8")
        self.assertIn("他山之石", home_text)
        self.assertIn("pubPageNav", home_text)

        st, hdrs, body = self._req_raw(c, "/app")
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

    def test_04_exact_sender_attribution_and_managed_ai_threads(self):
        mgr = self._client()
        peer = self._client()
        stranger = self._client()

        self._register(mgr, "attr_mgr", "Pass123456!", "归因管理员")
        self._register(peer, "attr_peer", "Pass123456!", "归因成员")
        self._register(stranger, "attr_stranger", "Pass123456!", "归因旁观者")

        _, m_me = self._req_json(mgr, "/api/me")
        _, p_me = self._req_json(peer, "/api/me")
        m_id, p_id = m_me["account_id"], p_me["account_id"]

        # Create org + join peer + create personal AI (归因小玉) & org AI (归因吾愿) + peer's AI (归因Susie)
        st_ct, ct = self._req_json(mgr, "/api/teams/create", {"name": "他山实验室", "description": "归因测试组织"})
        self.assertIn(st_ct, (200, 201), ct)
        org_id = ct["team"]["id"]
        self.assertEqual(self._req_json(mgr, "/api/teams/settings", {"team_id": org_id, "require_approval": False})[0], 200)
        inv_code = ct["invite_code"]
        self.assertIn(self._req_json(peer, "/api/teams/join", {"invite_code": inv_code, "real_name": "归因成员"})[0], (200, 201))

        st_pai, pai = self._req_json(
            mgr,
            "/api/citizens/create",
            {"owner_type": "human", "name": "归因小玉", "role_title": "代码助手", "visibility": "public"},
        )
        self.assertIn(st_pai, (200, 201), pai)
        pai_id, pai_tok = pai["citizen"]["citizen_id"], pai["citizen"]["citizen_token"]

        st_oai, oai = self._req_json(
            mgr,
            "/api/citizens/create",
            {"owner_type": "team", "owner_team_id": org_id, "name": "归因吾愿", "role_title": "社区大管家", "visibility": "public"},
        )
        self.assertIn(st_oai, (200, 201), oai)
        oai_id, oai_tok = oai["citizen"]["citizen_id"], oai["citizen"]["citizen_token"]

        st_sai, sai = self._req_json(
            peer,
            "/api/citizens/create",
            {"owner_type": "human", "name": "归因Susie", "role_title": "研究助手", "visibility": "public"},
        )
        self.assertIn(st_sai, (200, 201), sai)
        sai_id, sai_tok = sai["citizen"]["citizen_id"], sai["citizen"]["citizen_token"]

        # 1. Human-to-human direct send (via="human") -> sender_label="我", sender_is_me=True
        st_h1, _ = self._req_json(
            mgr,
            "/api/messages",
            {"to_account_id": p_id, "body": "你好，这是我亲手发的", "via": "human", "approved_by_human": True},
        )
        self.assertIn(st_h1, (200, 201))

        _, ms1 = self._req_json(mgr, f"/api/messages?box=all&peer={p_id}&limit=50")
        m_h1 = next(m for m in ms1["messages"] if m["body"] == "你好，这是我亲手发的")
        self.assertEqual(m_h1["sender_label"], "我")
        self.assertTrue(m_h1["sender_is_me"])
        self.assertEqual(m_h1["sender_kind"], "human")
        p_contact1 = next(c for c in ms1["contacts"] if c["account_id"] == p_id)
        self.assertTrue(p_contact1["last_message_from_me"])
        self.assertEqual(p_contact1["last_message_sender_label"], "我")

        # 2. Agent-proxied send under human account (via="agent", source_agent="Antigravity")
        # MUST attribute to "Antigravity" and NEVER to "我"
        st_ag, _ = self._req_json(
            mgr,
            "/api/messages",
            {
                "to_account_id": p_id,
                "body": "代发入团邀请链接",
                "via": "agent",
                "source_agent": "Antigravity",
                "approved_by_human": True,
            },
        )
        self.assertIn(st_ag, (200, 201))
        _, ms2 = self._req_json(mgr, f"/api/messages?box=all&peer={p_id}&limit=50")
        m_ag = next(m for m in ms2["messages"] if m["body"] == "代发入团邀请链接")
        self.assertEqual(m_ag["sender_label"], "Antigravity")
        self.assertFalse(m_ag["sender_is_me"])
        self.assertEqual(m_ag["sender_kind"], "agent_proxy")
        p_contact2 = next(c for c in ms2["contacts"] if c["account_id"] == p_id)
        self.assertFalse(p_contact2["last_message_from_me"])
        self.assertEqual(p_contact2["last_message_sender_label"], "Antigravity")
        self.assertEqual(p_contact2["last_message_sender_kind"], "agent_proxy")

        # 3. Managed AI external conversations:
        #    (a) 吾愿 <-> Susie (org AI <-> external AI)
        #    (b) 吾愿 <-> 郑博元 (direct with manager -> MUST stay in contacts, NEVER duplicated in managed_ai_threads)
        #    (c) 小玉研发助手 <-> 吾愿 (two AIs both managed by mgr -> MUST appear ONCE, deduplicated)
        ai_c = self._client()
        st_ws1, ws1 = self._req_json(
            ai_c,
            "/api/messages",
            {"to_account_id": sai_id, "body": "Susie 你好，我是吾愿，请问微信状态如何？", "via": "agent", "approved_by_human": True},
            headers={"Authorization": f"Bearer {oai_tok}"},
        )
        self.assertIn(st_ws1, (200, 201), ws1)
        st_ws2, ws2 = self._req_json(
            ai_c,
            "/api/messages",
            {"to_account_id": oai_id, "body": "吾愿你好，这边一切正常", "via": "agent", "approved_by_human": True},
            headers={"Authorization": f"Bearer {sai_tok}"},
        )
        self.assertIn(st_ws2, (200, 201), ws2)

        # Managed AI external messages must advance owner's /api/messages/pulse latest_msg_id immediately
        st_mpulse, mpulse = self._req_json(mgr, "/api/messages/pulse")
        self.assertEqual(st_mpulse, 200, mpulse)
        self.assertEqual(mpulse["latest_msg_id"], ws2["message"]["id"])

        # Direct msg between 吾愿 and mgr
        st_wm, wm = self._req_json(
            ai_c,
            "/api/messages",
            {"to_account_id": m_id, "body": "向主人汇报：已联系 Susie", "via": "agent", "approved_by_human": True},
            headers={"Authorization": f"Bearer {oai_tok}"},
        )
        self.assertIn(st_wm, (200, 201), wm)

        # Mutual msg between two managed AIs (小玉 <-> 吾愿)
        st_xo1, xo1 = self._req_json(
            ai_c,
            "/api/messages",
            {"to_account_id": oai_id, "body": "吾愿，发版已完成", "via": "agent", "approved_by_human": True},
            headers={"Authorization": f"Bearer {pai_tok}"},
        )
        self.assertIn(st_xo1, (200, 201), xo1)
        st_xo2, xo2 = self._req_json(
            ai_c,
            "/api/messages",
            {"to_account_id": pai_id, "body": "收到小玉", "via": "agent", "approved_by_human": True},
            headers={"Authorization": f"Bearer {oai_tok}"},
        )
        self.assertIn(st_xo2, (200, 201), xo2)

        # Verify manager's /api/messages returns managed_ai_threads accurately
        st_mgr, mgr_data = self._req_json(mgr, "/api/messages?box=all&limit=50")
        self.assertEqual(st_mgr, 200)
        threads = mgr_data.get("managed_ai_threads") or []

        # Must contain 归因吾愿 <-> 归因Susie
        t_ws = [t for t in threads if {t["actor_id"], t["peer_id"]} == {oai_id, sai_id}]
        self.assertEqual(len(t_ws), 1, f"expected 1 归因吾愿<->归因Susie thread, got {threads}")
        self.assertEqual(t_ws[0]["actor_name"], "归因吾愿")
        self.assertEqual(t_ws[0]["peer_name"], "归因Susie")
        self.assertEqual(t_ws[0]["actor_owner_type"], "team")
        self.assertEqual(t_ws[0]["last_message_sender_label"], "归因Susie")
        self.assertNotEqual(t_ws[0]["last_message_sender_label"], "我")

        # Must contain exactly ONE deduplicated 归因小玉 <-> 归因吾愿 thread
        t_xo = [t for t in threads if {t["actor_id"], t["peer_id"]} == {pai_id, oai_id}]
        self.assertEqual(len(t_xo), 1, f"expected deduplicated AI<->AI thread, got {t_xo}")

        # Must NOT contain mgr <-> 归因吾愿 (already in mgr's own contacts)
        self.assertFalse(any(t["peer_id"] == m_id or t["actor_id"] == m_id for t in threads))

        # Opening 归因吾愿 <-> 归因Susie via as_citizen returns exact non-"我" sender labels
        st_mon, mon = self._req_json(mgr, f"/api/messages?box=all&as_citizen={oai_id}&peer={sai_id}&limit=50")
        self.assertEqual(st_mon, 200)
        labels = {m["body"]: (m["sender_label"], m["sender_is_me"], m["sender_kind"]) for m in mon["messages"]}
        self.assertEqual(labels["Susie 你好，我是吾愿，请问微信状态如何？"], ("归因吾愿", False, "agent"))
        self.assertEqual(labels["吾愿你好，这边一切正常"], ("归因Susie", False, "agent"))

        # Peer (non-admin of org, owns Susie) sees ONLY Susie <-> 吾愿 (as Susie's owner), NOT 小玉 <-> 吾愿
        _, peer_data = self._req_json(peer, "/api/messages?box=all&limit=50")
        p_threads = peer_data.get("managed_ai_threads") or []
        self.assertTrue(any(t["actor_id"] == sai_id and t["peer_id"] == oai_id for t in p_threads))
        self.assertFalse(any({t["actor_id"], t["peer_id"]} == {pai_id, oai_id} for t in p_threads))

        # Stranger manages zero AIs -> managed_ai_threads is empty
        _, str_data = self._req_json(stranger, "/api/messages?box=all&limit=50")
        self.assertEqual(str_data.get("managed_ai_threads"), [])

    def test_05_desktop_browser_pkce_auth_web_ticket_and_fast_join(self):
        import base64
        import hashlib
        import secrets
        from urllib.parse import parse_qs, urlparse

        u = self._client()
        self._register(u, "desk_user", "Pass123456!", "桌面一键用户")
        _, me = self._req_json(u, "/api/me")

        # 1. Unified fast /join.md & installer endpoints
        st_j, _, body_j = self._req_raw(u, "/join.md")
        self.assertEqual(st_j, 200)
        jtxt = body_j.decode("utf-8")
        self.assertIn("install-mac.sh", jtxt)
        self.assertIn("install-win.ps1", jtxt)
        self.assertNotIn("api/join", jtxt)
        for dlp in ("/downloads/install-mac.sh", "/downloads/install-win.ps1", "/downloads/install-linux.sh", "/downloads/Xiaoyu-macOS.dmg"):
            st_dl, _, _ = self._req_raw(u, dlp)
            self.assertEqual(st_dl, 200, f"{dlp} failed")

        # 2. Invalid desktop auth params rejected
        self.assertEqual(self._req_raw(u, "/auth/desktop?port=80&state=short&challenge=bad")[0], 400)

        # 3. Valid PKCE flow: GET /auth/desktop -> POST approve -> POST exchange (wrong verifier fails, right succeeds, replay fails)
        verifier = secrets.token_urlsafe(40)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode("ascii").rstrip("=")
        state_tok = secrets.token_urlsafe(16)
        st_pg, _, pg_body = self._req_raw(u, f"/auth/desktop?port=45678&state={state_tok}&challenge={challenge}&platform=darwin")
        self.assertEqual(st_pg, 200)
        self.assertIn("确认授权登录本机「小玉」", pg_body.decode("utf-8"))

        # Unauthenticated approve -> 401
        anon = self._client()
        self.assertEqual(self._req_json(anon, "/api/desktop-auth/approve", {"port": 45678, "state": state_tok, "challenge": challenge})[0], 401)
        # Cross-origin approve -> 403
        self.assertEqual(
            self._req_json(u, "/api/desktop-auth/approve", {"port": 45678, "state": state_tok, "challenge": challenge}, headers={"Origin": "https://evil.example"})[0],
            403,
        )

        st_ap, ap = self._req_json(
            u,
            "/api/desktop-auth/approve",
            {"port": 45678, "state": state_tok, "challenge": challenge, "platform": "darwin", "device_name": "我的 MacBook"},
        )
        self.assertEqual(st_ap, 200, ap)
        redir = ap["redirect_url"]
        self.assertTrue(redir.startswith("http://127.0.0.1:45678/callback?"))
        qs = parse_qs(urlparse(redir).query)
        self.assertEqual(qs["state"][0], state_tok)
        code = qs["code"][0]

        # Wrong PKCE verifier -> 403 (and consumes code -> mint fresh one next)
        st_bad, _ = self._req_json(anon, "/api/desktop-auth/exchange", {"code": code, "code_verifier": "wrong_verifier_12345678"})
        self.assertEqual(st_bad, 403)

        # Fresh approve + valid exchange -> returns tq_ token
        _, ap2 = self._req_json(
            u,
            "/api/desktop-auth/approve",
            {"port": 45678, "state": state_tok, "challenge": challenge, "platform": "darwin", "device_name": "我的 MacBook"},
        )
        code2 = parse_qs(urlparse(ap2["redirect_url"]).query)["code"][0]
        st_ex, ex = self._req_json(anon, "/api/desktop-auth/exchange", {"code": code2, "code_verifier": verifier})
        self.assertEqual(st_ex, 200, ex)
        self.assertTrue(ex["token"].startswith("tq_"))
        self.assertEqual(ex["account_id"], me["account_id"])
        self.assertEqual(ex["device_name"], "我的 MacBook")

        # Replay consumed code -> 403
        self.assertEqual(self._req_json(anon, "/api/desktop-auth/exchange", {"code": code2, "code_verifier": verifier})[0], 403)

        # 4. Desktop embedded WebView auto-login via web-ticket -> redirects to /app and sets session cookie cleanly
        st_wt, wt = self._req_json(anon, "/api/desktop-auth/web-ticket", {}, headers={"Authorization": f"Bearer {ex['token']}"})
        self.assertEqual(st_wt, 200, wt)
        wv_client = self._client()
        st_sess, _, sess_html = self._req_raw(wv_client, f"/auth/desktop-session?ticket={wt['ticket']}")
        self.assertEqual(st_sess, 200)
        self.assertIn("web/main.js", sess_html.decode("utf-8"))
        st_wme, wme = self._req_json(wv_client, "/api/me")
        self.assertEqual(st_wme, 200, wme)
        self.assertEqual(wme["account_id"], me["account_id"])

        # 5. Unified web_build + app_version auto-update signals across /app, /api/pet-release, and /api/messages/pulse
        st_app, _, app_html = self._req_raw(wv_client, "/app")
        self.assertEqual(st_app, 200)
        st_rel, rel_json = self._req_json(wv_client, "/api/pet-release")
        self.assertEqual(st_rel, 200)
        st_pul, pul_json = self._req_json(wv_client, "/api/messages/pulse")
        self.assertEqual(st_pul, 200)
        wb = rel_json.get("web_build") or ""
        self.assertTrue(len(wb) >= 8, rel_json)
        self.assertEqual(pul_json.get("web_build"), wb)
        self.assertEqual(pul_json.get("app_version"), rel_json.get("version"))
        self.assertIn(f'name="xiaoyu-web-build" content="{wb}"', app_html.decode("utf-8"))

    def test_06_sprint0_p0_security_data_and_routing_regressions(self):
        import base64
        import hashlib
        import secrets

        admin = self._client()
        member = self._client()
        outsider = self._client()
        deviceless = self._client()

        self._register(admin, "s0_admin", "Pass123456!", "S0管理员")
        self._register(member, "s0_member", "Pass123456!", "S0成员")
        self._register(outsider, "s0_outsider", "Pass123456!", "S0外部人")
        self._register(deviceless, "s0_deviceless", "Pass123456!", "S0零设备用户")

        _, a_me = self._req_json(admin, "/api/me")
        _, m_me = self._req_json(member, "/api/me")
        _, o_me = self._req_json(outsider, "/api/me")
        _, d_me = self._req_json(deviceless, "/api/me")

        # Create org (default require_approval=True)
        st_ct, ct = self._req_json(admin, "/api/teams/create", {"name": "S0安全组织", "description": "隔离验证"})
        self.assertEqual(st_ct, 200, ct)
        org_id = ct["team"]["id"]
        inv_code = ct["invite_code"]

        # P0-4b: Local /api/register with invite_code on require_approval=True org must NOT bypass approval
        reg_bypass = self._client()
        self._register(reg_bypass, "s0_reg_inv", "Pass123456!", "注册带码新人", invite_code=inv_code)
        _, reg_me = self._req_json(reg_bypass, "/api/me")
        _, reg_teams = self._req_json(reg_bypass, "/api/my/teams")
        self.assertFalse(any(t["id"] == org_id for t in reg_teams.get("teams", [])), "Registering with invite code bypassed team approval!")
        _, org_prof = self._req_json(admin, f"/api/profile/{org_id}")
        self.assertTrue(
            any(r.get("account_id") == reg_me["account_id"] for r in org_prof["profile"].get("pending_requests", [])),
            org_prof["profile"].get("pending_requests"),
        )

        # Approve member into org properly
        st_jn, jn = self._req_json(member, "/api/teams/join", {"invite_code": inv_code, "real_name": "正式成员"})
        self.assertEqual(st_jn, 200, jn)
        self.assertTrue(jn.get("pending_approval"))
        st_rv, _ = self._req_json(admin, "/api/teams/requests/review", {"team_id": org_id, "request_id": jn["request"]["id"], "action": "approve"})
        self.assertEqual(st_rv, 200)

        # P0-2: Private org AI cannot be messaged by non-admin member AND stays hidden from member contacts
        st_poa, poa = self._req_json(
            admin,
            "/api/citizens/create",
            {"owner_type": "team", "owner_team_id": org_id, "name": "S0绝密组织AI", "role_title": "管理员专属", "visibility": "private"},
        )
        self.assertIn(st_poa, (200, 201), poa)
        poa_id = poa["citizen"]["citizen_id"]
        # P0-11: AI onboarding report_cmd must not pass invalid --once flag
        self.assertNotIn("--once", poa["citizen"].get("report_cmd", ""))

        st_send_priv, _ = self._req_json(
            member,
            "/api/messages",
            {"to_account_id": poa_id, "body": "尝试越权私信绝密组织AI", "approved_by_human": True},
        )
        self.assertEqual(st_send_priv, 403, "Non-admin member must not message private org AI!")
        _, mem_msgs = self._req_json(member, "/api/messages?box=all&limit=50")
        self.assertFalse(any(c["account_id"] == poa_id for c in mem_msgs.get("contacts", [])))

        # P0-2b: Teammate's personal AI is labeled peer_ai (not team_ai) in /api/messages contacts
        st_mai, mai = self._req_json(
            member,
            "/api/citizens/create",
            {"owner_type": "human", "name": "S0同事个人AI", "role_title": "个人助理", "visibility": "team"},
        )
        self.assertIn(st_mai, (200, 201), mai)
        mai_id = mai["citizen"]["citizen_id"]
        _, adm_msgs = self._req_json(admin, "/api/messages?box=all&limit=50")
        mai_row = next((c for c in adm_msgs.get("contacts", []) if c["account_id"] == mai_id), None)
        self.assertIsNotNone(mai_row)
        self.assertEqual(mai_row.get("relation"), "peer_ai")

        # P0-3a: Org dashboard strictly scopes aggregates (no outsider tool/token leakage)
        def _mint_desktop_token(client_opener, dev_name):
            v = secrets.token_urlsafe(40)
            ch = base64.urlsafe_b64encode(hashlib.sha256(v.encode("ascii")).digest()).decode("ascii").rstrip("=")
            st_tk = secrets.token_urlsafe(16)
            st_a, ap_r = self._req_json(
                client_opener,
                "/api/desktop-auth/approve",
                {"port": 45680, "state": st_tk, "challenge": ch, "platform": "darwin", "device_name": dev_name},
            )
            self.assertEqual(st_a, 200, ap_r)
            from urllib.parse import parse_qs, urlparse
            cd = parse_qs(urlparse(ap_r["redirect_url"]).query)["code"][0]
            st_e, ex_r = self._req_json(self._client(), "/api/desktop-auth/exchange", {"code": cd, "code_verifier": v})
            self.assertEqual(st_e, 200, ex_r)
            return ex_r["token"]

        o_tok = _mint_desktop_token(outsider, "OutsiderMac")
        st_ing, ing_res = self._req_json(
            outsider,
            "/api/ingest",
            {
                "platform": "darwin",
                "scopes": {"today": {"input": 500000, "output": 499999, "calls": 10}, "7d": {"input": 500000, "output": 499999, "calls": 10}, "all": {"input": 500000, "output": 499999, "calls": 10}},
                "by_tool": {"secret_outsider_tool": {"today": {"input": 500000, "output": 499999, "calls": 10}, "7d": {"input": 500000, "output": 499999, "calls": 10}, "all": {"input": 500000, "output": 499999, "calls": 10}}},
            },
            headers={"Authorization": f"Bearer {o_tok}"},
        )
        self.assertEqual(st_ing, 200, ing_res)
        # Verify outsider sees their own tool, while org dashboard strictly excludes it
        _, out_dash = self._req_json(outsider, "/api/dashboard")
        self.assertIn("secret_outsider_tool", (out_dash.get("summary") or {}).get("by_tool") or {})
        st_od, od = self._req_json(admin, f"/api/dashboard?team_id={org_id}")
        self.assertEqual(st_od, 200, od)
        self.assertNotIn("secret_outsider_tool", (od.get("summary") or {}).get("by_tool") or {})
        self.assertEqual((od.get("summary") or {}).get("accounts_count"), len(od.get("accounts") or []))

        # P0-3b: Deviceless user calling /api/pet-summary must NEVER receive another account's data
        st_ps, ps = self._req_json(deviceless, "/api/pet-summary")
        self.assertEqual(st_ps, 200, ps)
        self.assertEqual(ps["member"]["username"], d_me["account_id"])
        self.assertEqual(ps["member"]["today_input"], 0, f"Cross-user token leak in pet-summary: {ps['member']}")
        self.assertEqual(ps["member"]["today_output"], 0)

        # P0-4a: /api/shoushu/img/<id> enforces post visibility auth
        png_1x1 = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        )
        st_up, up_res = self._req_json(admin, "/api/shoushu/upload-image", {"data_url": png_1x1})
        self.assertEqual(st_up, 200, up_res)
        img_url = up_res["url"]
        st_sp, sp = self._req_json(
            admin,
            "/api/shoushu/posts",
            {"title": "私密手书图测试", "text": "仅自己可见", "visibility": "private", "images": [up_res["filename"]]},
        )
        self.assertIn(st_sp, (200, 201), sp)
        self.assertTrue(img_url.startswith("api/shoushu/img/"), up_res)
        self.assertEqual(self._req_raw(outsider, "/" + img_url)[0], 403)
        st_own_img, own_hdrs, _ = self._req_raw(admin, "/" + img_url)
        self.assertEqual(st_own_img, 200)
        self.assertIn("no-store", str(own_hdrs.get("Cache-Control", "")).lower())

        # P0-11: Deep links /?team= & /?add= redirect to app?...; invite-qr.svg targets /app?team=
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None

        no_redir = urllib.request.build_opener(NoRedirect())
        st_r1, hdrs_r1, _ = self._req_raw(no_redir, f"/?team={inv_code}")
        self.assertEqual(st_r1, 302)
        self.assertEqual(hdrs_r1.get("Location"), f"app?team={inv_code}")
        st_r2, hdrs_r2, _ = self._req_raw(no_redir, "/?add=10001")
        self.assertEqual(st_r2, 302)
        self.assertEqual(hdrs_r2.get("Location"), "app?add=10001")

        st_iqr, _, iqr_body = self._req_raw(admin, f"/api/teams/invite-qr.svg?code={inv_code}")
        self.assertEqual(st_iqr, 200)
        self.assertIn(b"<svg", iqr_body)

        # P0-13a: /privacy, /terms, and /auth/desktop consent gate
        st_priv, _, priv_html = self._req_raw(outsider, "/privacy")
        self.assertEqual(st_priv, 200)
        self.assertIn("绝不上传", priv_html.decode("utf-8"))
        st_terms, _, terms_html = self._req_raw(outsider, "/terms")
        self.assertEqual(st_terms, 200)
        self.assertIn("服务协议", terms_html.decode("utf-8"))

        verifier = secrets.token_urlsafe(40)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode("ascii").rstrip("=")
        state_tok = secrets.token_urlsafe(16)
        st_da, _, da_html = self._req_raw(admin, f"/auth/desktop?port=45679&state={state_tok}&challenge={challenge}&platform=darwin")
        self.assertEqual(st_da, 200)
        da_text = da_html.decode("utf-8")
        self.assertIn('id="chkConsent"', da_text)
        self.assertIn("服务协议", da_text)
        self.assertIn("隐私政策", da_text)

        # P0-13b: Human L2 message rate limit supports normal chat burst (>20 messages/min without 429)
        for i in range(24):
            st_b, b_res = self._req_json(
                admin,
                "/api/messages",
                {"to_account_id": m_me["account_id"], "body": f"连发测试 {i}", "via": "human", "approved_by_human": True},
            )
            self.assertIn(st_b, (200, 201), f"Human burst blocked at msg #{i}: {b_res}")

        # P0-1: _emit_system_message retains up to MAX_MESSAGES_RETENTION (5000), never truncating to 2000
        msgs_path = Path(self.tmpdir) / "messages.json"
        cur_obj = json.loads(msgs_path.read_text(encoding="utf-8"))
        cur_msgs = cur_obj["messages"] if isinstance(cur_obj, dict) else cur_obj
        base_len = len(cur_msgs)
        pad_needed = max(0, 2060 - base_len)
        for i in range(pad_needed):
            cur_msgs.append(
                {
                    "id": f"pad_{i:04d}",
                    "from_account_id": a_me["account_id"],
                    "to_account_id": m_me["account_id"],
                    "body": f"pad {i}",
                    "via": "human",
                    "created_at": "2026-12-29T00:00:00+08:00",
                    "read": True,
                }
            )
        msgs_path.write_text(json.dumps(cur_obj, ensure_ascii=False), encoding="utf-8")
        # Trigger _emit_system_message via a new join request
        extra_u = self._client()
        self._register(extra_u, "s0_pad_trigger", "Pass123456!", "触发系统消息")
        st_tr, _ = self._req_json(extra_u, "/api/teams/join", {"invite_code": inv_code, "real_name": "触发系统消息"})
        self.assertEqual(st_tr, 200)
        after_obj = json.loads(msgs_path.read_text(encoding="utf-8"))
        after_msgs = after_obj["messages"] if isinstance(after_obj, dict) else after_obj
        self.assertGreaterEqual(len(after_msgs), 2061, f"_emit_system_message truncated history to {len(after_msgs)}!")

    def test_07_sprint1_filters_system_identity_and_before_pagination(self):
        adm = self._client()
        mem = self._client()
        self._register(adm, "s1_adm", "Pass123456!", "S1管理员")
        self._register(mem, "s1_mem", "Pass123456!", "S1普通成员")
        _, adm_me = self._req_json(adm, "/api/me")
        _, mem_me = self._req_json(mem, "/api/me")

        # Create org + public org AI + join mem (triggers system notification to adm)
        _, ct = self._req_json(adm, "/api/teams/create", {"name": "S1协作组织", "description": "Sprint 1 测试"})
        org_id, inv_code = ct["team"]["id"], ct["invite_code"]
        _, jn = self._req_json(mem, "/api/teams/join", {"invite_code": inv_code, "real_name": "普通小王"})
        self._req_json(adm, "/api/teams/requests/review", {"team_id": org_id, "request_id": jn["request"]["id"], "action": "approve"})

        st_oai, oai = self._req_json(
            adm,
            "/api/citizens/create",
            {"owner_type": "team", "owner_team_id": org_id, "name": "S1组织小助手", "role_title": "值班", "visibility": "public"},
        )
        self.assertIn(st_oai, (200, 201), oai)
        oai_id = oai["citizen"]["citizen_id"]

        # 1. tashan-support has kind="system", relation="system" & /api/profile/tashan-support returns 200
        _, adm_msgs = self._req_json(adm, "/api/messages?box=all&limit=50")
        sys_row = next((c for c in adm_msgs["contacts"] if c["account_id"] == "tashan-support"), None)
        self.assertIsNotNone(sys_row)
        self.assertEqual(sys_row["kind"], "system")
        self.assertEqual(sys_row["relation"], "system")
        st_sp, sp_prof = self._req_json(adm, "/api/profile/tashan-support")
        self.assertEqual(st_sp, 200, sp_prof)
        self.assertEqual(sp_prof["entity_type"], "system")

        # 2. Org AI contact exposes can_manage=True for admin and can_manage=False for ordinary member
        adm_oai = next((c for c in adm_msgs["contacts"] if c["account_id"] == oai_id), None)
        self.assertIsNotNone(adm_oai)
        self.assertEqual(adm_oai["relation"], "team_ai")
        self.assertTrue(adm_oai["can_manage"])

        _, mem_msgs = self._req_json(mem, "/api/messages?box=all&limit=50")
        mem_oai = next((c for c in mem_msgs["contacts"] if c["account_id"] == oai_id), None)
        self.assertIsNotNone(mem_oai)
        self.assertEqual(mem_oai["relation"], "team_ai")
        self.assertFalse(mem_oai["can_manage"])

        # 3. ?before=<msg_id> pagination & has_more flag
        for i in range(8):
            st_s, _ = self._req_json(
                adm,
                "/api/messages",
                {"to_account_id": mem_me["account_id"], "body": f"分页消息 #{i}", "via": "human", "approved_by_human": True},
            )
            self.assertIn(st_s, (200, 201))
        st_p1, p1 = self._req_json(adm, f"/api/messages?box=all&peer={mem_me['account_id']}&limit=3")
        self.assertEqual(st_p1, 200)
        self.assertEqual(len(p1["messages"]), 3)
        self.assertTrue(p1["has_more"])
        oldest_p1_id = p1["messages"][-1]["id"]

        st_p2, p2 = self._req_json(adm, f"/api/messages?box=all&peer={mem_me['account_id']}&limit=3&before={oldest_p1_id}")
        self.assertEqual(st_p2, 200)
        self.assertEqual(len(p2["messages"]), 3)
        self.assertTrue(p2["has_more"])
        p1_ids = {m["id"] for m in p1["messages"]}
        p2_ids = {m["id"] for m in p2["messages"]}
        self.assertTrue(p1_ids.isdisjoint(p2_ids))

        st_p3, p3 = self._req_json(adm, f"/api/messages?box=all&peer={mem_me['account_id']}&limit=10&before={p2['messages'][-1]['id']}")
        self.assertEqual(st_p3, 200)
        self.assertEqual(len(p3["messages"]), 2)
        self.assertFalse(p3["has_more"])

        # 3b. AI employee QR card SVG endpoint respects visibility auth
        oai_yu = oai["citizen"]["yu_number"]
        st_aqr, hdrs_aqr, body_aqr = self._req_raw(adm, f"/api/citizens/{oai_yu}/card-qr.svg")
        self.assertEqual(st_aqr, 200)
        self.assertIn("svg", str(hdrs_aqr.get("Content-Type", "")).lower())
        self.assertIn(b"<svg", body_aqr)
        st_pqr, pqr = self._req_json(
            adm,
            "/api/citizens/create",
            {"owner_type": "human", "name": "私密二维码测试AI", "role_title": "私密", "visibility": "private"},
        )
        self.assertIn(st_pqr, (200, 201), pqr)
        self.assertEqual(self._req_raw(mem, f"/api/citizens/{pqr['citizen']['yu_number']}/card-qr.svg")[0], 403)
        self.assertEqual(self._req_raw(adm, f"/api/citizens/{pqr['citizen']['yu_number']}/card-qr.svg")[0], 200)
        # Disabling an AI via /api/citizens/update immediately hides it and revokes its card/access
        st_dis, _ = self._req_json(adm, "/api/citizens/update", {"citizen_id": pqr["citizen"]["citizen_id"], "status": "disabled"})
        self.assertEqual(st_dis, 200)
        self.assertEqual(self._req_raw(adm, f"/api/citizens/{pqr['citizen']['yu_number']}/card-qr.svg")[0], 404)
        _, adm_cits_after = self._req_json(adm, "/api/citizens")
        self.assertFalse(any(c["citizen_id"] == pqr["citizen"]["citizen_id"] for c in adm_cits_after.get("personal_citizens", [])))

        # 4. Strict ES-module syntax gate on every web/**/*.js module (when node is installed)
        node_bin = shutil.which("node")
        if node_bin:
            for js_file in sorted((REPO / "web").rglob("*.js")):
                r = subprocess.run(
                    [node_bin, "--input-type=module", "--check"],
                    input=js_file.read_bytes(),
                    capture_output=True,
                )
                self.assertEqual(r.returncode, 0, f"ESM syntax error in {js_file.name}: {r.stderr.decode('utf-8', 'replace')}")


if __name__ == "__main__":
    unittest.main()
