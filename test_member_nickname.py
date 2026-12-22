"""Run from the patched tree: python -B -m unittest -v test_member_nickname"""
import concurrent.futures
import http.client
import importlib.util
import json
import os
from pathlib import Path
import secrets
import tempfile
import threading
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("tashan", Path(__file__).with_name("server.py"))
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)
ROUTE = "/api/my/rename-member"


class MemberNicknameTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.profiles = self.root / "profiles.json"
        self.users = self.root / "users.json"
        self.registry = self.root / "registry.json"
        self.secret = secrets.token_bytes(32)
        self.password = secrets.token_urlsafe(16)
        salt, password_hash = app.hash_password(self.password)
        people = {n: dict(display_name=n, role="viewer", account_id=n, salt=salt, password_hash=password_hash)
                  for n in ("a", "b", "unlinked")}
        del people["unlinked"]["account_id"]
        app.atomic_write_json(self.users, {"users":people})
        self.token = secrets.token_urlsafe(24)
        devices = {d: dict(device_id=d, device_name=d, account_id=a, account_name=a,
                        ingest_token=self.token if d=="one" else secrets.token_urlsafe(24))
                   for d,a in [("one","a"),("two","a"),("three","b")]}
        app.atomic_write_json(self.registry, {"devices":devices})
        app.atomic_write_json(self.root / "reports" / "one.json", {"scopes":{"today":{"calls":8,"input":222}}})
        app.atomic_write_json(self.profiles, {"profiles":{"a":{"status_text":"科研","pet_prefs":{"name":"石头"}},
                                                         "b":{"display_name":"同伴"}}})
        self.http = app.ThreadingHTTPServer(("127.0.0.1",0),app.make_handler(self.secret,self.root,False))
        self.http.RequestHandlerClass.log_message = lambda *args: None
        self.origin = "http://127.0.0.1:%d" % self.http.server_port
        env = patch.dict(os.environ, {"PUBLIC_BASE_URL": self.origin+"/quota/"})
        env.start()
        self.addCleanup(env.stop)
        threading.Thread(target=self.http.serve_forever, args=(0.02,),daemon=True).start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)
        self.cookie = self.login()[2]

    def req(self, path=ROUTE, body=None, cookie=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1",self.http.server_port,timeout=5)
        h = {"Cookie":self.cookie if cookie is None else cookie, "Content-Type":"application/json",
             "Origin":self.origin}
        h.update(headers or {})
        try:
            conn.request("POST" if body is not None else "GET", path,
                         json.dumps(body).encode() if body is not None else None,h)
            r=conn.getresponse()
            return r.status,json.loads(r.read()),r.getheader("Set-Cookie","").split(";")[0]
        finally:
            conn.close()

    def login(self, username="a"):
        return self.req("/api/login",{"username":username,"password":self.password},cookie="")

    def test_profile_persists_and_all_views_agree(self):
        files=[self.users,self.registry,self.root/"reports"/"one.json"]
        before=[f.read_bytes() for f in files]
        name="试验组一号"
        code,response,_=self.req(body={"display_name":" "+name+" "})
        self.assertEqual((code,response),(200,{"ok":True,"display_name":name}))
        stored=self.profiles.read_bytes()
        self.assertEqual(self.req(body={"display_name":name})[0],200)
        self.assertEqual(self.profiles.read_bytes(),stored)
        self.assertEqual(self.req("/api/me")[1]["display_name"],name)
        self.assertEqual(self.login()[1]["display_name"],name)
        dash=self.req("/api/dashboard")[1]
        a,b=[next(x for x in dash["accounts"] if x["account_id"]==k) for k in ("a","b")]
        self.assertEqual(a["account_name"],name)
        self.assertEqual({d["account_name"] for d in a["devices"]},{name})
        self.assertEqual({d["device_name"] for d in a["devices"]},{"one","two"})
        self.assertEqual(a["scopes"]["today"]["input"],222)
        self.assertEqual(b["account_name"],"同伴")
        self.assertEqual(a["status_text"],"科研")
        self.assertEqual(a["pet_prefs"]["name"],"石头")
        pet=self.req("/api/pet-summary",cookie="",headers={"Authorization":"Bearer "+self.token})[1]
        self.assertEqual(pet["member"]["display_name"],name)
        self.assertEqual([f.read_bytes() for f in files],before)

    def test_login_and_link_required(self):
        n={"display_name":"测试"}
        before=self.profiles.read_bytes()
        self.assertEqual(self.req(body=n,cookie="")[0],401)
        self.assertEqual(self.req(body=n,cookie="",headers={"Authorization":"Bearer "+self.token})[0],401)
        self.assertEqual(self.req(body=n,cookie=self.login("unlinked")[2])[0],403)
        self.assertEqual(self.req(body=dict(n,account_id="b"))[0],400)
        self.assertEqual(self.req(body=dict(n,username="b"))[0],400)
        self.assertEqual(self.profiles.read_bytes(),before)

    def test_same_origin_and_content_type(self):
        for hdr,expected in [({"Origin":"https://other.invalid"},403),({"Sec-Fetch-Site":"cross-site"},403),
                             ({"Content-Type":"text/plain"},415)]:
            self.assertEqual(self.req(body={"display_name":"测试"},headers=hdr)[0],expected)

    def test_all_my_writes_reject_foreign_origins(self):
        before = self.profiles.read_bytes()
        for route in ("pet-prefs", "set-status", "rename-device", "set-quota-source", "rename-member", "revoke-device", "inbox-policy"):
            with self.subTest(route=route):
                path = "/api/my/" + route
                self.assertEqual(self.req(path, {}, headers={"Origin":"https://other.invalid"})[0], 403)
                self.assertEqual(self.req(path, {}, headers={"Sec-Fetch-Site":"cross-site"})[0], 403)
                self.assertEqual(self.req(path, {}, headers={"Content-Type":"text/plain"})[0], 415)
        for path in ("/api/messages", "/api/messages/read"):
            self.assertEqual(self.req(path, {}, headers={"Origin": "https://other.invalid"})[0], 403)
        self.assertEqual(self.profiles.read_bytes(), before)

    def test_xiaoqi_preferences_sync_per_member(self):
        path = "/api/my/pet-prefs"
        headers = {"Authorization": "Bearer " + self.token}
        self.assertEqual(self.req(path, {"skin": "xiaoqi_none"}, cookie="")[0], 401)
        self.assertEqual(self.req(path, {"skin": "xiaoqi_unknown"})[0], 400)
        partner = self.login("b")[2]
        self.assertEqual(self.req(path, {"skin": "jade"}, cookie=partner)[0], 200)
        for skin in ("xiaoqi_none", "xiaoqi_robot", "xiaoqi_jade", "xiaoqi_robot_jade"):
            with self.subTest(skin=skin):
                self.assertEqual(self.req(path, {"skin": skin})[0], 200)
                summary = self.req("/api/pet-summary", cookie="", headers=headers)[1]
                self.assertEqual(summary["pet_prefs"]["skin"], skin)
                self.assertEqual(summary["pet_prefs"]["name"], "石头")
                other = self.req("/api/pet-summary", cookie=partner)[1]
                self.assertEqual(other["pet_prefs"]["skin"], "jade")
        self.assertEqual(self.req(path, {"skin": "auto"}, cookie="", headers=headers)[0], 200)
        account = next(item for item in self.req("/api/dashboard")[1]["accounts"] if item["account_id"] == "a")
        self.assertEqual(account["pet_prefs"]["skin"], "auto")

    def test_pet_default_unicode_limits_and_isolation(self):
        path = "/api/my/pet-prefs"
        self.assertEqual(self.req(path, {"name": ""})[1]["pet_prefs"]["name"], "小玉")
        for name in ("玉" * 14, "💎" * 7):
            self.assertEqual(self.req(path, {"name": name})[1]["pet_prefs"]["name"], name)
        for name in ("玉" * 15, "💎" * 8, "a\n", 12, "\ud800"):
            self.assertEqual(self.req(path, {"name": name})[0], 400)
        headers = {"Authorization": "Bearer " + self.token}
        code, result, _ = self.req(path, {"skin": "lapis"}, cookie="", headers=headers)
        self.assertEqual(code, 200)
        self.assertEqual(result["pet_prefs"]["name"], "💎" * 7)
        self.assertEqual(self.req("/api/me")[1]["display_name"], "a")

    def test_mail_recipient_does_not_follow_nickname_collisions(self):
        self.assertEqual(self.req(body={"display_name":"b"})[0], 200)
        payload = {"to_member":"b", "body":"模拟正文"}
        for consent in ({}, {"approved_by_human":"false"}, {"approved_by_human":False}):
            self.assertEqual(self.req("/api/messages", dict(payload, **consent))[0], 400)
        payload["approved_by_human"] = True
        code, result, _ = self.req("/api/messages", payload)
        self.assertEqual(code, 201)
        self.assertEqual(result["message"]["to_account_id"], "b")
        # Unique member nickname is now enforced at rename time (409 on collision with b's "同伴")
        self.assertEqual(self.req(body={"display_name":"同伴"})[0], 409)
        # Even if legacy data on disk contains colliding names, /api/messages still fails closed
        pf = json.loads(self.profiles.read_bytes())
        pf["profiles"]["a"]["display_name"] = "同伴"
        app.atomic_write_json(self.profiles, pf)
        self.assertEqual(self.req("/api/messages", dict(payload, to_member="同伴"))[0], 409)
        self.assertEqual(self.req("/api/messages", dict(payload, to_account_id="同伴"))[0], 404)
        self.assertEqual(self.req("/api/messages", dict(payload, to_account_id="b"))[0], 201)

    def test_validation(self):
        for bad in ("","   ","   \u3000","a"*41, "b\n", "a\u202eb", "<x>", "\x00", "\u200b", "\ud800", [],12,True,None):
            self.assertEqual(self.req(body={"display_name":bad})[0],400,repr(bad))
        self.assertEqual(self.req(body=["bad"])[0],400)
        self.assertEqual(self.req(body={"display_name":"玉"*40})[0],200)
        self.assertEqual(self.req(body={"display_name":"  e\u0301  "})[1]["display_name"],"é")

    def test_no_overwrite_on_corruption_or_deleted_login(self):
        self.profiles.write_bytes(b"invalid")
        self.assertEqual(self.req(body={"display_name":"新名字"})[0],500)
        self.assertEqual(self.profiles.read_bytes(),b"invalid")
        app.atomic_write_json(self.users,{"users":{}})
        self.assertEqual(self.req(body={"display_name":"新名字"})[0],401)

    def test_new_profiles_and_parallel_edits(self):
        # Only synthetic fixtures in TemporaryDirectory are used.
        with tempfile.TemporaryDirectory() as fresh:
            self.profiles.replace(Path(fresh)/"saved")
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            ops=[pool.submit(self.req,p,v) for p,v in [(ROUTE,{"display_name":"青石"}),
                ("/api/my/set-status",{"status_text":"绘画"}),("/api/my/pet-prefs",{"name":"小青"})]]
            self.assertEqual([x.result()[0] for x in ops],[200]*3)
        pf=json.loads(self.profiles.read_bytes())["profiles"]["a"]
        self.assertEqual((pf["display_name"],pf["status_text"],pf["pet_prefs"]["name"]),("青石","绘画","小青"))

    def test_ambiguous_owner_fails_closed(self):
        u=json.loads(self.users.read_bytes())
        u["users"]["b"]["account_id"]="a"
        app.atomic_write_json(self.users,u)
        self.assertEqual(self.req(body={"display_name":"共同"})[0],409)


if __name__ == "__main__":
    unittest.main(verbosity=2)
