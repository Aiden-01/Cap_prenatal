import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from cap_deploy import agent
from cap_deploy.release import Rejected


class ProductionInspectorTest(unittest.TestCase):
    def test_production_requires_main_without_lab_material(self):
        for branch, material in [("feature/cpren-cicd-autodeploy", None), ("main", Path("lab"))]:
            with self.subTest(branch=branch, material=material):
                with self.assertRaisesRegex(Rejected, "production-main-policy-required"):
                    agent.production_token(SimpleNamespace(branch=branch), material)

    def test_production_cannot_fall_back_to_environment_token(self):
        with patch.dict(os.environ, {"CAP_GITHUB_READ_TOKEN": "synthetic"}, clear=True):
            with self.assertRaisesRegex(Rejected, "unavailable-systemd-read-credential"):
                agent.production_token(SimpleNamespace(branch="main"), None)

    @unittest.skipUnless(os.name == "posix", "systemd credential mode is POSIX")
    def test_production_accepts_protected_systemd_credential_only(self):
        with TemporaryDirectory() as work:
            directory = Path(work).resolve()
            path = directory / "github-read-token"
            path.write_text("fixture_value\n", encoding="utf-8")
            path.chmod(0o400)
            with patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": str(directory)}):
                self.assertEqual(agent.production_token(SimpleNamespace(branch="main"), None), "fixture_value")
                path.chmod(0o622)
                with self.assertRaisesRegex(Rejected, "unavailable-systemd-read-credential"):
                    agent.production_token(SimpleNamespace(branch="main"), None)


if __name__ == "__main__":
    unittest.main()
