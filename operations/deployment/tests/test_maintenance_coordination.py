"""Regression tests for exclusive administrative maintenance and promotion barriers."""

from contextlib import contextmanager
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from cap_deploy.release import Rejected


@unittest.skipUnless(os.name == "posix", "requires the Linux promoter")
class MaintenanceCoordination(unittest.TestCase):
    def setUp(self):
        from cap_deploy.aws_adapter import AWS

        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.aws = object.__new__(AWS)
        self.aws.root = self.root
        self.aws.locked = self.locked
        self.aws.check_enabled = Mock()
        self.aws.state = Mock(return_value={"pending": None})
        self.aws.restore = Mock()
        self.acquired = False

    @contextmanager
    def locked(self):
        self.acquired = True
        try:
            yield
        finally:
            self.acquired = False

    def test_marker_blocks_every_promoter_entry_including_dangling_symlink(self):
        marker = self.root / "maintenance.pending"
        marker.symlink_to(self.root / "missing")
        for operation in ("initialize", "admit", "promote", "recover",
                          "clear-failure", "reconcile-infrastructure"):
            with self.subTest(operation=operation), self.assertRaisesRegex(
                    Rejected, "administrative-maintenance-pending"):
                self.aws.operate(operation)
        self.aws.state.assert_not_called()
        self.aws.restore.assert_not_called()

    def test_promotion_recovery_requires_its_journal_and_holds_lock(self):
        pending = {"pending": {"phase": "cutover"}}
        self.aws.state.return_value = pending
        self.aws.restore.side_effect = lambda state: (self.acquired, state)
        self.assertEqual(self.aws.operate("recover"), (True, pending))


@unittest.skipUnless(os.name == "posix" and os.geteuid() == 0, "requires root journal custody on Linux")
class ShellMaintenanceCoordination(unittest.TestCase):
    def test_missing_pending_malformed_and_clear_promotion_state(self):
        library = Path(__file__).resolve().parents[1] / "admin/cap-cpren131-lock.sh"
        with TemporaryDirectory() as work:
            root = Path(work)
            fixture = root / "lib.sh"
            fixture.write_text(library.read_text().replace("/var/lib/cap-prenatal-deployments", work))
            journal = root / "promotion-state.json"
            lock = root / "lock"
            lock.touch(mode=0o600)
            command = ["/usr/bin/bash", "-ec", 'source "$1"; cpren131_acquire; cpren131_require_clear',
                       "fixture", str(fixture)]
            for state, expected in [(None, True), ("{", False),
                                    ('{"active":"' + "a" * 40 + '","pending":{}}', False),
                                    ('{"active":"' + "a" * 40 + '","pending":null}', True)]:
                with self.subTest(state=state):
                    if state is not None:
                        journal.write_text(state)
                        journal.chmod(0o600)
                    result = subprocess.run(command, capture_output=True, check=False)
                    self.assertEqual(result.returncode == 0, expected, result.stderr)
