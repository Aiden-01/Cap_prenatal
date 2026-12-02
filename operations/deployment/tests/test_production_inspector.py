import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from cap_deploy import agent
from cap_deploy.release import Rejected


class ProductionInspectorTest(unittest.TestCase):
    def test_production_cannot_fall_back_to_environment_token(self):
        with patch.dict(os.environ, {"CAP_GITHUB_READ_TOKEN": "synthetic"}, clear=True):
            with self.assertRaisesRegex(Rejected, "unavailable-systemd-read-credential"):
                agent.systemd_read_token()

    @unittest.skipUnless(os.name == "posix", "systemd credential mode is POSIX")
    def test_production_accepts_protected_systemd_credential_only(self):
        with TemporaryDirectory() as work:
            directory = Path(work).resolve()
            path = directory / "github-read-token"
            path.write_text("fixture_value\n", encoding="utf-8")
            path.chmod(0o400)
            with patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": str(directory)}):
                self.assertEqual(agent.systemd_read_token(), "fixture_value")
                path.chmod(0o622)
                with self.assertRaisesRegex(Rejected, "unavailable-systemd-read-credential"):
                    agent.systemd_read_token()


if __name__ == "__main__":
    unittest.main()
