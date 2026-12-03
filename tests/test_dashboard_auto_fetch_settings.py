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
            cf4_settings={},
        )

    def test_settings_endpoint_does_not_return_automatic_fetch_settings(self):
        with patch("server.current_user", return_value=self.user), patch(
            "server.get_or_create_user_settings", return_value=self.settings
        ):
            response = self.client.get("/api/settings")

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertNotIn("auto_fetch_claim_analytics", payload)
        self.assertNotIn("login_session_id", payload)

    def test_settings_endpoint_ignores_legacy_auto_fetch_setting(self):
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
        self.assertNotIn("auto_fetch_claim_analytics", response.get_json())


if __name__ == "__main__":
    unittest.main()
