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
            path.write_text("fixture.value-with_symbols\n", encoding="utf-8")
            path.chmod(0o400)
            with patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": str(directory)}):
                self.assertEqual(agent.systemd_read_token(), "fixture.value-with_symbols")
                for mode in (0o622, 0o460, 0o404):
                    with self.subTest(mode=oct(mode)):
                        path.chmod(mode)
                        with self.assertRaisesRegex(Rejected, "unavailable-systemd-read-credential"):
                            agent.systemd_read_token()

    @unittest.skipUnless(os.name == "posix", "systemd credential mode is POSIX")
    def test_production_rejects_empty_oversized_and_malformed_credentials(self):
        with TemporaryDirectory() as work, patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": work}):
            path = Path(work) / "github-read-token"
            for payload, reason in (
                (b"", "unavailable"),
                (b"a" * 4097, "unavailable"),
                (b"a" * 1025, "invalid"),
                (b"valid\nInjected-Header: foo", "invalid"),
                (b"valid\r\n", "invalid"),
                (b"valid\n\n", "invalid"),
                (b"bad value", "invalid"),
                (b"bad\x00value", "invalid"),
                (b"\xff", "invalid"),
            ):
                with self.subTest(payload=payload[:32]):
                    if path.exists():
                        path.chmod(0o600)
                    path.write_bytes(payload)
                    path.chmod(0o400)
                    with self.assertRaisesRegex(Rejected, f"{reason}-systemd-read-credential"):
                        agent.systemd_read_token()

    @unittest.skipUnless(os.name == "posix", "systemd credential mode is POSIX")
    def test_production_rejects_symlinks_and_non_regular_files(self):
        with TemporaryDirectory() as work, patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": work}):
            directory = Path(work)
            path = directory / "github-read-token"
            target = directory / "fixture"
            target.write_text("synthetic.fixture", encoding="ascii")
            target.chmod(0o400)
            path.symlink_to(target)
            with self.assertRaisesRegex(Rejected, "unavailable-systemd-read-credential"):
                agent.systemd_read_token()
            path.unlink()
            os.mkfifo(path, 0o400)
            with self.assertRaisesRegex(Rejected, "unavailable-systemd-read-credential"):
                agent.systemd_read_token()


if __name__ == "__main__":
    unittest.main()
