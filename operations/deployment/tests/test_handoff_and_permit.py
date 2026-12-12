"""Regressions at the Linux handoff and production permit boundaries."""

import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

if os.name == "posix":
    from cap_deploy.aws_adapter import AWS
    from cap_deploy.handoff import open_dir, transfer_file
from cap_deploy.promotion import authorize
from cap_deploy.release import Approval, Rejected


@unittest.skipUnless(os.name == "posix", "requires Linux descriptor semantics")
class HandoffTests(unittest.TestCase):
    def test_private_copy_has_independent_inode_and_rejects_aliases_and_public_modes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "proof"
            destination = root / "verified"
            source.write_bytes(b"inspection payload")
            source.chmod(0o600)
            fd = open_dir(root, os.getuid())
            try:
                transfer_file(fd, "proof", destination, os.getuid(), 100)
                self.assertEqual(destination.stat().st_mode & 0o777, 0o400)
                source.write_bytes(b"modified")
                self.assertEqual(destination.read_bytes(), b"inspection payload")
                for mode in (0o644, 0o660):
                    source.chmod(mode)
                    with self.assertRaisesRegex(Rejected, "unsafe-custody-file"):
                        transfer_file(fd, "proof", root / "rejected", os.getuid(), 100)
                source.chmod(0o600)
                (root / "sym").symlink_to(source)
                with self.assertRaises(OSError):
                    transfer_file(fd, "sym", root / "rejected", os.getuid(), 100)
                os.link(source, root / "alias")
                with self.assertRaisesRegex(Rejected, "unsafe-custody-file"):
                    transfer_file(fd, "alias", root / "rejected", os.getuid(), 100)
            finally:
                os.close(fd)

    def test_root_only_stop_blocks_even_without_ready_or_when_stop_is_a_broken_link(self):
        with tempfile.TemporaryDirectory() as directory:
            promoter = object.__new__(AWS)
            promoter.root = Path(directory)
            promoter.policy_dir = promoter.root
            stop = promoter.root / "STOP"
            stop.symlink_to(promoter.root / "missing")
            with self.assertRaisesRegex(Rejected, "emergency-stop"):
                promoter.check_enabled()
            stop.unlink()
            with self.assertRaises(FileNotFoundError):
                promoter.check_enabled()


@unittest.skipUnless(os.name == "posix", "requires the Linux promotion ledger")
class PermitTests(unittest.TestCase):
    def test_prior_digest_scope_and_single_use(self):
        from datetime import datetime, timedelta, timezone

        now = datetime.now(timezone.utc).replace(microsecond=0)
        approved = Approval("a" * 40, "fixture/cap", "1" * 40, 10, 1, 11, "b" * 64)
        record = {
            "schema": 2, "operation": "promote", "repository": approved.repository,
            "sha": approved.sha, "workflow_blob": approved.workflow_blob, "run_id": 10,
            "attempt": 1, "artifact_id": 11, "destination": "c" * 64,
            "previous_sha": "d" * 40, "previous_digest": "e" * 64, "scope": ["frontend"],
            "permit_id": "1" * 32, "outer_sha256": "2" * 64, "inner_sha256": "b" * 64,
            "manifest_sha256": "3" * 64, "issued_at": (now - timedelta(seconds=2)).strftime("%FT%TZ"),
            "expires_at": (now + timedelta(minutes=2)).strftime("%FT%TZ"),
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "consumed-promotions").mkdir(mode=0o700)
            with (patch("cap_deploy.promotion.signed_record", return_value=record),
                  patch("cap_deploy.promotion.target_identity", return_value=record["destination"]),
                  patch("cap_deploy.promotion.hashes", return_value=("2" * 64, "b" * 64, "3" * 64))):
                for previous_digest, scope in (("f" * 64, ["frontend"]), ("e" * 64, ["backend"])):
                    with self.assertRaisesRegex(Rejected, "promotion-identity-mismatch"):
                        authorize(root, None, None, None, approved, None, None, previous="d" * 40,
                                  previous_digest=previous_digest, scope=scope)
                permit = authorize(root, None, None, None, approved, None, None, previous="d" * 40,
                                   previous_digest="e" * 64, scope=["frontend"])
                permit.consume()
                with self.assertRaisesRegex(Rejected, "promotion-authorization-consumed"):
                    authorize(root, None, None, None, approved, None, None, previous="d" * 40,
                              previous_digest="e" * 64, scope=["frontend"])


if __name__ == "__main__":
    unittest.main()
