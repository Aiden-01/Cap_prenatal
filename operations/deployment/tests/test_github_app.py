from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from cap_deploy.github_app import PERMISSIONS, REPOSITORY, REPOSITORY_ID, installation_token, write_credential
from cap_deploy.release import Rejected


NOW = datetime(2026, 12, 2, tzinfo=timezone.utc)
TOKEN = "synthetic.installation-token"


class GitHubAppTest(unittest.TestCase):
    def setUp(self):
        self.token = {"token": TOKEN, "permissions": PERMISSIONS, "expires_at": "2026-12-02T01:00:00Z"}
        self.scope = {"total_count": 1, "repositories": [{"id": REPOSITORY_ID, "full_name": REPOSITORY}]}

    def test_issuer_checks_scope_before_atomic_credential_replacement(self):
        with patch("cap_deploy.github_app.api_json", side_effect=[self.token, self.scope]) as api:
            token, expires = installation_token(Mock(), 9, "jwt-fixture", NOW)
            self.assertEqual(expires.hour, 1)
            self.assertEqual(api.call_args_list[1].args[2], TOKEN)
        with TemporaryDirectory() as root:
            directory = Path(root)
            write_credential(directory, "previous-token-fixture")
            write_credential(directory, token)
            self.assertEqual([p.name for p in directory.iterdir()], ["github-read-token"])
            self.assertEqual((directory / "github-read-token").read_text(), TOKEN + "\n")

    def test_issuer_rejects_expired_broad_scope_and_write_permissions(self):
        cases = [
            ({**self.token, "token": "synthetic\nInjected: value"}, self.scope,
             "invalid-app-installation-token"),
            ({**self.token, "expires_at": "2026-12-01T23:59:00Z"}, self.scope, "invalid-app-token-expiry"),
            ({**self.token, "permissions": {**PERMISSIONS, "actions": "write"}}, self.scope,
             "unexpected-app-permissions"),
            (self.token, {"total_count": 2, "repositories": self.scope["repositories"]},
             "unexpected-app-repository-scope"),
        ]
        for token, scope, reason in cases:
            with self.subTest(reason=reason), patch("cap_deploy.github_app.api_json", side_effect=[token, scope]):
                with self.assertRaisesRegex(Rejected, reason):
                    installation_token(Mock(), 9, "jwt-fixture", NOW)
