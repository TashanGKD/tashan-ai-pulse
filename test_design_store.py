import http.cookiejar
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

import server


class DesignStoreTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.data_dir = Path(self.tmp.name)
        salt, pw_hash = server.hash_password("pass1234")
        server.atomic_write_json(self.data_dir / "registry.json", {
            "devices": {
                "dev-1": {
                    "device_id": "dev-1",
                    "device_name": "MacBook",
                    "account_id": "boyuan",
                    "account_name": "郑博元",
                    "member_type": "human",
                    "ingest_token": "tok_boyuan_ds",
                },
            }
        })
        server.atomic_write_json(self.data_dir / "users.json", {
            "users": {
                "boyuan": {
                    "username": "boyuan",
                    "display_name": "郑博元",
                    "role": "admin",
                    "account_id": "boyuan",
                    "salt": salt,
                    "password_hash": pw_hash,
                },
            }
        })
        server.ensure_teams_store(self.data_dir)
        server.ensure_yu_numbers(self.data_dir)
        server.ensure_ai_citizens(self.data_dir)
        secret = server.load_or_create_secret(self.data_dir / "session_secret.key")
        self.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.make_handler(secret, self.data_dir, secure_cookie=False))
        self.port = self.httpd.server_address[1]
        self.base = f"http://127.0.0.1:{self.port}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def _req(self, op, path: str, data=None, token: str = ""):
        h = {"Origin": self.base}
        if token:
            h["Authorization"] = f"Bearer {token}"
        raw = None
        if data is not None:
            raw = json.dumps(data).encode("utf-8")
            h["Content-Type"] = "application/json"
        req = urllib.request.Request(self.base + path, data=raw, headers=h, method="POST" if data is not None else "GET")
        try:
            with op.open(req, timeout=5) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def test_catalog_traversal_appearance_and_pet_summary(self) -> None:
        op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        st, raw = self._req(op, "/api/design-store/catalog")
        self.assertEqual(st, 200)
        cat = json.loads(raw.decode("utf-8"))
        ids = {p["id"] for p in cat["packs"]}
        for expected in ("window_emerald_moon", "window_jade_pure", "window_midnight_vinyl", "xiaoqi_none", "xiaoqi_robot_jade", "widget_vinyl_dark", "bundle_emerald_xiaoqi"):
            self.assertIn(expected, ids)
        for p in cat["packs"]:
            self.assertTrue(len(p["sha256"]) == 64)
            self.assertGreater(p["size_bytes"], 0)

        # Static preview OK, path traversal blocked
        st, _ = self._req(op, "/design-store/packs/window_emerald_moon/preview.svg")
        self.assertEqual(st, 200)
        st, _ = self._req(op, "/design-store/../server.py")
        self.assertEqual(st, 404)

        # Login & apply bundle_emerald_xiaoqi
        self.assertEqual(self._req(op, "/api/login", {"username": "boyuan", "password": "pass1234"})[0], 200)
        st, raw = self._req(op, "/api/my/pet-prefs", {"appearance": {"bundle": "bundle_emerald_xiaoqi"}})
        self.assertEqual(st, 200)
        prefs = json.loads(raw.decode("utf-8"))["pet_prefs"]
        self.assertEqual(prefs["appearance"]["avatar"], "xiaoqi_robot_jade")
        self.assertEqual(prefs["appearance"]["window"], "window_emerald_moon")
        self.assertEqual(prefs["appearance"]["widget_radio"], "widget_vinyl_dark")

        # Unknown pack rejected with 400
        self.assertEqual(self._req(op, "/api/my/pet-prefs", {"appearance": {"window": "nonexistent_skin"}})[0], 400)

        # /api/pet-summary returns active_packs metadata for hot-switching
        st, raw = self._req(urllib.request.build_opener(), "/api/pet-summary", token="tok_boyuan_ds")
        self.assertEqual(st, 200)
        ps = json.loads(raw.decode("utf-8"))
        self.assertEqual(ps["active_packs"]["window"]["id"], "window_emerald_moon")
        self.assertEqual(ps["active_packs"]["avatar"]["id"], "xiaoqi_robot_jade")


if __name__ == "__main__":
    unittest.main()
