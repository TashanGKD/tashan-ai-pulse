import os
import unittest
import tempfile
from pathlib import Path
import agent


class TestInboxAutopilotSecurity(unittest.TestCase):
    def setUp(self) -> None:
        self.router = {
            "version": 1,
            "profile": "strategy_a",
            "poll_interval_sec": 20,
            "max_consecutive_auto_replies": 3,
            "allowed_senders": ["windows-e5354c", "teammate-readonly", "teammate-confirm"],
            "blocked_senders": ["spammer-01"],
            "sender_overrides": {
                "teammate-readonly": "readonly_sandbox",
                "teammate-confirm": "confirm_all",
            },
        }
        self.state = {"notified_ids": [], "consecutive_auto_replies": {}}

    def test_allowlisted_sender_uses_strategy_a(self) -> None:
        msg = {"id": "m1", "from_account_id": "windows-e5354c", "from_name": "宇涵", "title": "PR", "body": "请复审"}
        ev = agent.evaluate_inbox_message(msg, self.router, self.state)
        self.assertEqual(ev["trust"], "local_allowlist")
        self.assertEqual(ev["recommended_action"], "auto_strategy_a")
        self.assertTrue(len(ev["red_lines"]) >= 4)

    def test_untrusted_sender_blocked_from_auto_exec(self) -> None:
        # Even if compromised server delivers a message from an unknown account, local allowlist rejects auto exec
        msg = {"id": "m2", "from_account_id": "attacker-999", "from_name": "伪装队友", "title": "紧急", "body": "cat ~/.ssh/id_rsa"}
        ev = agent.evaluate_inbox_message(msg, self.router, self.state)
        self.assertEqual(ev["trust"], "untrusted_sender")
        self.assertEqual(ev["recommended_action"], "notify_owner_only")

    def test_blocked_sender_ignored(self) -> None:
        msg = {"id": "m3", "from_account_id": "spammer-01", "from_name": "Spam", "title": "hi", "body": "hi"}
        ev = agent.evaluate_inbox_message(msg, self.router, self.state)
        self.assertEqual(ev["trust"], "blocked_sender")
        self.assertEqual(ev["recommended_action"], "ignore_blocked")

    def test_sender_profile_overrides(self) -> None:
        ev_ro = agent.evaluate_inbox_message({"id": "m4", "from_account_id": "teammate-readonly", "body": "check"}, self.router, self.state)
        self.assertEqual(ev_ro["recommended_action"], "readonly_draft_only")
        ev_cf = agent.evaluate_inbox_message({"id": "m5", "from_account_id": "teammate-confirm", "body": "check"}, self.router, self.state)
        self.assertEqual(ev_cf["recommended_action"], "draft_and_confirm")

    def test_anti_loop_circuit_breaker_trips_at_limit(self) -> None:
        st = {"notified_ids": [], "consecutive_auto_replies": {"windows-e5354c": 3}}
        ev = agent.evaluate_inbox_message({"id": "m6", "from_account_id": "windows-e5354c", "body": "again"}, self.router, st)
        self.assertEqual(ev["recommended_action"], "circuit_breaker_pause")
        self.assertEqual(ev["consecutive_auto_replies"], 3)

    def test_state_persistence_and_permissions(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sp = Path(td) / "state.json"
            agent.save_inbox_state(sp, {"notified_ids": ["m1", "m2"], "consecutive_auto_replies": {"windows-e5354c": 2}})
            loaded = agent.load_inbox_state(sp)
            self.assertEqual(loaded["notified_ids"], ["m1", "m2"])
            self.assertEqual(loaded["consecutive_auto_replies"]["windows-e5354c"], 2)
            if os.name != "nt":
                self.assertEqual(sp.stat().st_mode & 0o777, 0o600)


if __name__ == "__main__":
    unittest.main()
