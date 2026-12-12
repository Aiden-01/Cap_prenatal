"""Focused regressions for the AWS administrative review and failure ledger."""

import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from cap_deploy.engine import atomic_json
from cap_deploy.release import Approval, Checkout, Rejected, WORKFLOW_PATH

if os.name == "posix":
    from cap_deploy.aws_adapter import AWS


REPO = "fixture/cpren140"


class GraphFixture(unittest.TestCase):
    def setUp(self):
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.path = Path(work.name)
        self.checkout = Checkout(self.path)
        self.git("init", "-q")
        self.git("config", "user.name", "CAP integration fixture")
        self.git("config", "user.email", "synthetic@example.invalid")
        self.git("remote", "add", "origin", f"https://github.com/{REPO}")
        self.active = self.commit({"frontend/src/App.jsx": "old"}, "active")
        self.infra = self.commit({WORKFLOW_PATH: "workflow",
                                  "operations/deployment/cap_deploy/deploy.py": "installed"}, "infrastructure")
        self.workflow = self.git("rev-parse", f"{self.infra}:{WORKFLOW_PATH}")
        self.pilot = self.commit({"frontend/src/App.jsx": "pilot"}, "pilot")

    def git(self, *args):
        return self.checkout.git(*args).stdout.decode().strip()

    def commit(self, files, name):
        for path, value in files.items():
            file = self.path / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(value)
        self.git("add", ".")
        self.git("commit", "-qm", name)
        sha = self.git("rev-parse", "HEAD")
        self.git("update-ref", "refs/remotes/origin/main", sha)
        return sha

    def approval(self, sha):
        return Approval(sha, REPO, self.workflow, 1, 1, 1, "a" * 64)



class ReviewGraph(GraphFixture):
    def test_review_preserves_pilot_scope_and_later_infrastructure_holds(self):
        self.assertEqual(self.checkout.changes(self.active, self.active, self.approval(self.pilot)),
                         (["frontend"], ["configuration"]))
        self.assertEqual(self.checkout.changes(self.active, self.infra, self.approval(self.pilot),
                                               reconcile_infrastructure=True), (["frontend"], []))
        later = self.commit({"operations/deployment/cap_deploy/deploy.py": "updated"}, "later")
        self.assertEqual(self.checkout.changes(self.active, self.infra, self.approval(later),
                                               reconcile_infrastructure=True), (["frontend"], ["configuration"]))
        (self.path / "operations/deployment/cap_deploy/deploy.py").unlink()
        reverted = self.commit({}, "revert")
        self.assertEqual(self.checkout.changes(self.active, self.infra, self.approval(reverted),
                                               reconcile_infrastructure=True), (["frontend"], ["configuration"]))
        with self.assertRaisesRegex(Rejected, "obsolete-or-divergent-target"):
            self.checkout.changes(self.active, self.pilot, self.approval(self.infra),
                                  reconcile_infrastructure=True)

    def test_only_named_extensionless_admin_entry_is_reviewable(self):
        self.git("checkout", "--detach", self.infra)
        wrapper = "operations/deployment/admin/cap-cpren130-rollback"
        approved = self.commit({wrapper: "# reviewed recovery"}, "reviewed recovery")
        rows = self.checkout.reviewed_infrastructure(self.infra, approved)
        self.assertEqual([row[0] for row in rows], [wrapper])
        unknown = self.commit({wrapper + "-other": "# unknown entry"}, "unknown entry")
        with self.assertRaisesRegex(Rejected, "infrastructure-reconciliation-out-of-scope"):
            self.checkout.reviewed_infrastructure(self.infra, unknown)

    def test_review_cannot_advance_over_pending_application_or_config(self):
        guarded = self.commit({"backend/src/db/query.js": "synthetic query",
                               "backend/src/config/app.js": "synthetic config",
                               "backend/package-lock.json": "synthetic lock"}, "held")
        for target in (self.pilot, guarded):
            with self.assertRaisesRegex(Rejected, "infrastructure-reconciliation-out-of-scope"):
                self.checkout.reviewed_infrastructure(self.active, target)
        self.assertEqual(self.checkout.changes(self.active, self.infra, self.approval(guarded),
                                               reconcile_infrastructure=True),
                         (["backend", "frontend"], ["configuration", "database-review", "dependencies-review"]))


@unittest.skipUnless(os.name == "posix", "requires Linux AWS adapter and OpenSSL")
class AdministrativeReview(GraphFixture):
    # Inherit graph helpers while keeping the same topology for signed reviews.
    def setUp(self):
        super().setUp()
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.aws = object.__new__(AWS)
        self.aws.root = self.aws.policy_dir = root
        self.aws.state_file = root / "state.json"
        self.aws.policy = root / "policy.json"
        self.aws.signer = root / "signer.pem"
        self.aws.checkout = self.path
        self.aws.private = Mock()
        self.aws.verify_runtime = Mock()
        self.aws.release = Mock(return_value=(root, {"stable": True}))
        self.aws.check_live = Mock()
        self.aws.neighbours_state = Mock(return_value=[])
        (root / "logs").mkdir()
        (root / "STOP").touch()
        self.key = root / "fixture-signing.key"
        self.openssl("genpkey", "-algorithm", "Ed25519", "-out", str(self.key))
        self.openssl("pkey", "-in", str(self.key), "-pubout", "-out", str(self.aws.signer))
        atomic_json(self.aws.policy, {"schema": 1, "repository": REPO, "repository_id": 1,
            "workflow_id": 1, "workflow_blob": self.workflow, "required_jobs": [
            "cap-ci-backend", "cap-ci-frontend", "cap-ci-deployment", "cap-ci-email-policy", "cap-ci-candidate"]})
        atomic_json(self.aws.state_file, {"active": self.active, "pending": None})

    @staticmethod
    def openssl(*args):
        subprocess.run(["/usr/bin/openssl", *args], check=True, capture_output=True)

    def sign(self, action, **fields):
        from cap_deploy.promotion import target_identity
        permit = self.aws.policy_dir / f"{action}.json"
        atomic_json(permit, {"schema": 1, "operation": action, "destination": target_identity(self.aws.root),
                            "repository": REPO, "evidence": "CPREN-140/fixture", **fields})
        self.openssl("pkeyutl", "-sign", "-rawin", "-inkey", str(self.key), "-in", str(permit),
                     "-out", str(permit.with_suffix(".sig")))
        return permit

    def admin(self, action):
        with patch("cap_deploy.promotion.trusted_key", return_value=self.aws.signer), \
             patch("cap_deploy.aws_adapter.trusted_key", return_value=self.aws.policy):
            return self.aws.administrative_change(action, self.aws.state())

    def test_signed_review_is_exact_and_does_not_change_active(self):
        action = "reconcile-infrastructure"
        with self.assertRaises(FileNotFoundError):
            self.admin(action)
        rows = self.checkout.reviewed_infrastructure(self.active, self.infra)
        fields = dict(active=self.active, cursor=self.active, target=self.infra, workflow_blob=self.workflow)
        document = self.sign(action, changes=rows, **fields)
        document.write_bytes(document.read_bytes() + b"\n")
        with self.assertRaisesRegex(Rejected, "invalid-promotion-signature"):
            self.admin(action)
        self.sign(action, changes=rows[:-1], **fields)
        with self.assertRaisesRegex(Rejected, "infrastructure-review-diff-mismatch"):
            self.admin(action)
        altered = [row.copy() for row in rows]
        altered[0][-1] = "f" * 40
        self.sign(action, changes=altered, **fields)
        with self.assertRaisesRegex(Rejected, "infrastructure-review-diff-mismatch"):
            self.admin(action)
        self.sign(action, changes=rows, **fields)
        self.assertEqual(self.admin(action)["cursor"], self.infra)
        self.assertEqual(self.aws.state()["active"], self.active)
        self.assertTrue((self.aws.root / "logs" / f"{action}-{self.infra}.json").is_file())
        with self.assertRaisesRegex(Rejected, "infrastructure-review-state-mismatch"):
            self.admin(action)

    def test_large_inventory_does_not_expand_the_promotion_permit_limit(self):
        from cap_deploy.promotion import PERMIT_LIMIT, signed_record

        action = "reconcile-infrastructure"
        self.git("checkout", "--detach", self.infra)
        infrastructure = self.commit(
            {f"operations/deployment/cap_deploy/fixture_{i:02}.py": "# synthetic"
             for i in range(50)}, "reviewable inventory")
        rows = self.checkout.reviewed_infrastructure(self.active, infrastructure)
        permit = self.sign(action, active=self.active, cursor=self.active, target=infrastructure,
                           workflow_blob=self.workflow, changes=rows)
        self.assertGreater(permit.stat().st_size, PERMIT_LIMIT)
        with self.assertRaisesRegex(Rejected, "invalid-promotion-input"):
            signed_record(permit, permit.with_suffix(".sig"), self.aws.signer)
        self.assertEqual(self.admin(action)["cursor"], infrastructure)

    def test_rollback_retains_failure_until_signed_clearance(self):
        permit = "f" * 32
        state = self.aws.state()
        state["pending"] = {"old": self.active, "new": self.pilot, "scope": ["frontend"],
                            "permit": permit, "phase": "cutover"}
        self.aws.swap = Mock()
        self.assertEqual(self.aws.restore(state)["status"], "rollback-verified")
        backed = self.aws.state()
        self.assertIsNone(backed["pending"])
        with self.assertRaisesRegex(Rejected, "failed-sha-blocked"):
            self.aws.check_candidate(backed, self.pilot)
        self.sign("clear-failure", sha=self.pilot, failed_permit="c" * 32)
        with self.assertRaisesRegex(Rejected, "failure-not-open"):
            self.admin("clear-failure")
        self.sign("clear-failure", sha=self.pilot, failed_permit=permit)
        self.admin("clear-failure")
        recorded = self.aws.state()
        self.aws.check_candidate(recorded, self.pilot)
        self.assertEqual(recorded["failures"][0]["permit"], permit)
        self.assertIn("clearance", recorded["failures"][0])

    def test_failed_rollback_keeps_global_block(self):
        state = self.aws.state()
        state["pending"] = {"old": self.active, "new": self.pilot, "scope": ["frontend"],
                            "permit": "d" * 32, "phase": "cutover"}
        self.aws.swap = Mock(side_effect=OSError("fixture rollback failed"))
        self.assertEqual(self.aws.restore(state)["status"], "rollback-failed")
        self.assertEqual(self.aws.state()["pending"]["phase"], "rollback-failed")
        with self.assertRaisesRegex(Rejected, "global-recovery-required"):
            self.admin("clear-failure")
        with self.assertRaisesRegex(Rejected, "global-manual-reconciliation-required"):
            self.aws.restore(self.aws.state())

    def test_backend_receipt_cannot_change_protected_files(self):
        baseline = {"backend/package.json": "a", "backend/package-lock.json": "b",
                    "backend/src/db/init.js": "c", "backend/src/config/app.js": "d"}
        self.aws.check_backend(baseline, dict(baseline, **{"backend/src/index.js": "e"}))
        for path in ("backend/src/db/init.js", "backend/src/config/app.js"):
            with self.assertRaisesRegex(Rejected, "schema-or-configuration-requires-manual-review"):
                self.aws.check_backend(baseline, dict(baseline, **{path: "changed"}))
        with self.assertRaisesRegex(Rejected, "dependency-change-requires-manual-review"):
            self.aws.check_backend(baseline, dict(baseline, **{"backend/package-lock.json": "changed"}))


if __name__ == "__main__":
    unittest.main()
