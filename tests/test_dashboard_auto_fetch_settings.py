import unittest
from types import SimpleNamespace
from unittest.mock import patch

import server


class DashboardAutoFetchSettingsTests(unittest.TestCase):
    def setUp(self):
        server.app.config["TESTING"] = True
        self.client = server.app.test_client()
        self.user = SimpleNamespace(id=1, is_active=True)
        self.settings = SimpleNamespace(
            beacon_username="",
            beacon_password_encrypted=None,
            beacon_user_id=None,
            beacon_validated_at=None,
            server="s4",
            auto_fetch_claim_analytics=False,
            cf4_settings={},
        )

    def test_settings_endpoint_returns_auto_fetch_preference_and_login_id(self):
        with patch("server.current_user", return_value=self.user), patch(
            "server.get_or_create_user_settings", return_value=self.settings
        ):
            response = self.client.get("/api/settings")

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertFalse(payload["auto_fetch_claim_analytics"])
        self.assertTrue(payload["login_session_id"])

    def test_settings_endpoint_saves_disabled_auto_fetch_preference(self):
        with server.app.app_context(), \
             patch("server.current_user", return_value=self.user), \
             patch("server.get_or_create_user_settings", return_value=self.settings), \
             patch("server.decrypt_user_settings", return_value={}), \
             patch("server.browser_session.auth_context_key", return_value="test-auth"), \
             patch.object(server.db.session, "commit"):
            response = self.client.post(
                "/api/settings",
                json={"auto_fetch_claim_analytics": False},
            )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(self.settings.auto_fetch_claim_analytics)
        self.assertFalse(response.get_json()["auto_fetch_claim_analytics"])

    def test_settings_endpoint_rejects_non_boolean_auto_fetch_value(self):
        with patch("server.current_user", return_value=self.user):
            response = self.client.post(
                "/api/settings",
                json={"auto_fetch_claim_analytics": "false"},
            )

        self.assertEqual(response.status_code, 400)


if __name__ == "__main__":
    unittest.main()
