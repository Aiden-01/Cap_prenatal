import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from cap_deploy import engine
from cap_deploy.engine import Interrupted, Sandbox, retention
from cap_deploy.pack import prepare
from cap_deploy.release import Checkout, Rejected, WORKFLOW_PATH, approval, sha256, unpack


class DeploymentTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.repo = self.root / "git"
        self.repo.mkdir()
        self.git("init", "-q")
        self.git("config", "user.name", "CAP synthetic fixture")
        self.git("config", "user.email", "ci@example.test")
        self.git("config", "commit.gpgsign", "false")
        self.git("remote", "add", "origin", "https://github.com/fixture/cap.git")
        self.baseline = self.commit({WORKFLOW_PATH: "trusted synthetic workflow\n",
                                     "frontend/src/App.jsx": "baseline UI\n",
                                     "backend/src/index.js": "baseline API\n"})
        self.policy = {"schema": 1, "repository": "fixture/cap", "repository_id": 700,
                       "workflow_id": 800, "workflow_blob": self.git("rev-parse", f"HEAD:{WORKFLOW_PATH}"),
                       "required_jobs": ["backend", "frontend"]}
        self.box = Sandbox(self.root / "simulation")
        self.box.initialize(self.baseline)
        self.checkout = Checkout(self.repo)

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.repo), *args], text=True,
                                       stderr=subprocess.PIPE, timeout=10).strip()

    def commit(self, files):
        for name, data in files.items():
            path = self.repo / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(data, encoding="utf-8")
        self.git("add", "--all")
        self.git("commit", "-qm", "synthetic release")
        target = self.git("rev-parse", "HEAD")
        self.git("update-ref", "refs/remotes/origin/main", target)
        return target

    def artifact(self, target, files=None, manifest_sha=None):
        files = files if files is not None else {
            "frontend/index.html": b"<title>CAP synthetic update</title>",
            "frontend/assets/app.js": b"// synthetic assets",
            "backend/service.json": b'{"health":"ok","fixture":"updated"}',
        }
        archive_path = self.root / f"{target}.zip"
        with zipfile.ZipFile(archive_path, "w") as archive:
            for name, contents in files.items():
                archive.writestr(name, contents)
            archive.writestr("manifest.json", json.dumps(
                {"schema": 1, "mode": "simulation", "sha": manifest_sha or target,
                 "files": {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}}
            ))
        return archive_path

    def evidence(self, target, artifact):
        return {"schema": 1, "source": "synthetic-fixture", "repository": "fixture/cap",
                "repository_id": 700, "workflow_id": 800, "workflow_path": WORKFLOW_PATH,
                "workflow_blob": self.policy["workflow_blob"], "ref": "refs/heads/main",
                "event": "push", "head_sha": target, "status": "completed",
                "conclusion": "success", "run_id": 901, "run_attempt": 1,
                "jobs": {"backend": "success", "frontend": "success"},
                "artifact": {"name": f"cap-{target}", "id": 502, "expired": False,
                             "sha256": sha256(artifact)}}

    def ready(self, changed=None):
        target = self.commit(changed or {"frontend/src/App.jsx": "update UI\n"})
        path = self.artifact(target)
        return target, path, approval(self.policy, self.evidence(target, path), target)

    def run_release(self, changed=None, failure=None):
        target, path, record = self.ready(changed)
        return target, self.box.simulate(self.checkout, record, path, failure)

    def test_frontend_only_and_dry_run_nonmutating(self):
        target, path, record = self.ready()
        before = {p.relative_to(self.box.root): p.read_bytes() for p in self.box.root.rglob("*") if p.is_file()}
        self.assertEqual(self.box.plan(self.checkout, record)["components"], ["frontend"])
        self.assertEqual(before, {p.relative_to(self.box.root): p.read_bytes()
                                  for p in self.box.root.rglob("*") if p.is_file()})
        report = self.box.simulate(self.checkout, record, path)
        self.assertEqual(report["status"], "deployed-in-simulation")
        self.assertEqual(self.box.served(), target)
        self.assertEqual(report["backup"], f"releases/{self.baseline}")
        self.assertEqual(self.box.plan(self.checkout, record)["status"], "already-processed")
        self.assertEqual((self.box.releases / target / "backend/service.json").read_bytes(),
                         (self.box.releases / self.baseline / "backend/service.json").read_bytes())

    def test_backend_only_keeps_old_frontend(self):
        target, report = self.run_release({"backend/src/index.js": "update API\n"})
        self.assertEqual(report["components"], ["backend"])
        self.assertEqual(self.box.served(), target)
        self.assertEqual((self.box.releases / target / "frontend/index.html").read_bytes(),
                         (self.box.releases / self.baseline / "frontend/index.html").read_bytes())

    def test_documentation_advances_cursor_without_cutover(self):
        target, report = self.run_release({"docs/change.md": "document only\n"})
        self.assertEqual(report["status"], "no-publication")
        self.assertEqual(self.box.served(), self.baseline)
        self.assertEqual(self.box.state()["cursor"], target)

    def test_two_consecutive_releases_use_exact_approved_sha(self):
        first, first_zip, first_proof = self.ready()
        second, second_zip, second_proof = self.ready({"backend/src/index.js": "update API\n"})
        self.assertNotEqual(first, second)
        self.assertEqual(self.box.simulate(self.checkout, first_proof, first_zip)["target_sha"], first)
        self.assertEqual(self.box.served(), first)
        self.assertEqual(self.box.simulate(self.checkout, second_proof, second_zip)["components"], ["backend"])
        self.assertEqual(self.box.served(), second)
        with self.assertRaisesRegex(Rejected, "obsolete-or-divergent-target"):
            self.box.plan(self.checkout, first_proof)

    def test_commit_not_in_origin_main_rejected(self):
        target, _, proof = self.ready()
        self.git("update-ref", "refs/remotes/origin/main", self.baseline, target)
        with self.assertRaisesRegex(Rejected, "target-not-in-origin-main"):
            self.box.plan(self.checkout, proof)

    def test_invalid_or_failed_ci_and_altered_workflow(self):
        sha, path, _ = self.ready()
        for update, reason in [
            ({"conclusion": "failure"}, "ci-not-successful"),
            ({"jobs": {"backend": "success", "frontend": "skipped"}}, "required-check-not-successful"),
            ({"ref": "refs/heads/experiment"}, "approval-identity-mismatch"),
            ({"workflow_id": 3}, "approval-identity-mismatch"),
            ({"head_sha": self.baseline}, "approval-identity-mismatch"),
            ({"source": "claimed-production"}, "untrusted-evidence-source"),
        ]:
            with self.subTest(update=update):
                with self.assertRaisesRegex(Rejected, reason):
                    approval(self.policy, {**self.evidence(sha, path), **update}, sha)
        sha, path, record = self.ready({WORKFLOW_PATH: "new and unapproved workflow\n"})
        with self.assertRaisesRegex(Rejected, "workflow-blob-mismatch"):
            self.box.plan(self.checkout, record)

    def test_dirty_checkout_rejected(self):
        _, _, proof = self.ready()
        (self.repo / "unexpected.tmp").touch()
        with self.assertRaisesRegex(Rejected, "checkout-not-clean"):
            self.box.plan(self.checkout, proof)

    def test_checkout_identity_is_compared_with_policy(self):
        _, _, proof = self.ready()
        self.git("remote", "set-url", "origin", "https://github.com/fixture/other.git")
        with self.assertRaisesRegex(Rejected, "checkout-origin-mismatch"):
            self.box.plan(self.checkout, proof)

    def test_candidate_package_is_reproducible_and_simulator_refuses_it(self):
        target = self.commit({"backend/package.json": '{"name":"fixture"}',
                              "backend/package-lock.json": "{}",
                              ".gitignore": "/frontend/dist/"})
        front = self.repo / "frontend/dist"
        front.mkdir()
        (front / "index.html").write_bytes(b"<title>synthetic candidate</title>")
        first = self.root / "first.zip"
        second = self.root / "second.zip"
        self.assertEqual(prepare(self.checkout, target, first)["mode"], "release-candidate")
        prepare(self.checkout, target, second)
        self.assertEqual(first.read_bytes(), second.read_bytes())
        proof = approval(self.policy, self.evidence(target, first), target)
        with self.assertRaisesRegex(Rejected, "artifact-manifest-identity"):
            unpack(first, proof, self.root / "candidate-forbidden", ["frontend"])
        source = self.repo / "backend/src/index.js"
        source.write_text("uncommitted change", encoding="utf-8")
        with self.assertRaisesRegex(Rejected, "tracked-build-input-changed"):
            prepare(self.checkout, target, self.root / "rejected.zip")

    def test_migration_and_dependencies_require_review(self):
        _, result = self.run_release({"backend/src/db/migrations/999_sample.sql": "-- synthetic\n",
                                      "frontend/package-lock.json": "{}\n"})
        self.assertEqual(result["status"], "manual-review")
        self.assertEqual(result["holds"], ["database-review", "dependencies-review"])
        self.assertEqual(self.box.served(), self.baseline)

    def test_preparation_failure_blocks_same_sha(self):
        target, report = self.run_release(failure="prepare")
        self.assertEqual(report["status"], "failed-before-cutover")
        self.assertEqual(self.box.served(), self.baseline)
        self.assertIn(target, self.box.state()["failed"])

    def test_artifact_unavailable_and_corrupt(self):
        for case in ("unavailable", "corrupt"):
            with self.subTest(case=case):
                target, path, record = self.ready({f"frontend/src/{case}.jsx": "synthetic\n"})
                if case == "unavailable":
                    path.unlink()
                else:
                    path.write_bytes(b"corrupt")
                report = self.box.simulate(self.checkout, record, path)
                self.assertEqual(report["status"], "failed-before-cutover")
                self.assertEqual(self.box.served(), self.baseline)
                self.assertIn(target, self.box.state()["failed"])

    def test_artifact_path_traversal_blocked(self):
        target = self.commit({"frontend/src/App.jsx": "new\n"})
        archive = self.artifact(target, {"frontend/index.html": b"synthetic",
                                         "frontend/../../outside": b"blocked"})
        record = approval(self.policy, self.evidence(target, archive), target)
        report = self.box.simulate(self.checkout, record, archive)
        self.assertEqual(report["error"], "unsafe-artifact-path")
        self.assertEqual(self.box.served(), self.baseline)
        self.assertFalse((self.box.root / "outside").exists())

    def test_artifact_with_wrong_inner_sha_rejected(self):
        target = self.commit({"frontend/src/App.jsx": "new\n"})
        archive = self.artifact(target, manifest_sha=self.baseline)
        record = approval(self.policy, self.evidence(target, archive), target)
        self.assertEqual(self.box.simulate(self.checkout, record, archive)["error"],
                         "artifact-manifest-identity")

    def test_postpublication_api_failure_rolls_back_without_retries(self):
        target, path, record = self.ready()
        report = self.box.simulate(self.checkout, record, path, "api")
        self.assertEqual(report["status"], "rolled-back-in-simulation")
        self.assertEqual(self.box.served(), self.baseline)
        self.assertIn(target, self.box.state()["failed"])
        self.assertEqual(self.box.simulate(self.checkout, record, path)["status"], "failed-sha-blocked")

    def test_failed_rollback_blocks_new_publication_and_requires_human(self):
        target, report = self.run_release(failure="rollback")
        self.assertEqual(report["status"], "rollback-failed")
        self.assertEqual(self.box.served(), target)
        next_sha, path, record = self.ready({"frontend/src/Second.jsx": "new\n"})
        self.assertNotEqual(target, next_sha)
        self.assertEqual(self.box.simulate(self.checkout, record, path)["status"], "recovery-required")
        with self.assertRaisesRegex(Rejected, "manual-recovery-required"):
            self.box.recover()

    def test_interruption_is_recovered_on_explicit_retry(self):
        target, path, record = self.ready()
        with self.assertRaises(Interrupted):
            self.box.simulate(self.checkout, record, path, "interrupt")
        self.assertEqual(self.box.served(), target)
        self.assertEqual(self.box.plan(self.checkout, record)["status"], "recovery-required")
        self.assertEqual(self.box.recover()["status"], "recovered-after-interruption")
        self.assertEqual(self.box.served(), self.baseline)
        self.assertIn(target, self.box.state()["failed"])
        self.assertEqual(self.box.recover()["status"], "nothing-to-recover")

    def test_corrupt_journal_path_is_rejected(self):
        target, path, record = self.ready()
        with self.assertRaises(Interrupted):
            self.box.simulate(self.checkout, record, path, "interrupt")
        corrupt = self.box.state()
        corrupt["pending"]["trace_id"] = "../other"
        self.box.save(corrupt)
        with self.assertRaisesRegex(Rejected, "invalid-sandbox-journal"):
            self.box.recover()

    def test_process_exit_after_cutover_leaves_recoverable_journal(self):
        target, path, _ = self.ready()
        policy = self.root / "policy.json"
        proof = self.root / "approval.json"
        policy.write_text(json.dumps(self.policy), encoding="utf-8")
        proof.write_text(json.dumps(self.evidence(target, path)), encoding="utf-8")
        code = """
import os
import sys
from cap_deploy.engine import Sandbox
from cap_deploy.release import Checkout, approval, read_object

root, repo, policy, proof, target, artifact = sys.argv[1:]
box = Sandbox(root)
event = box.event
def terminate(trace, step):
    if step == 'synthetic-cutover':
        os._exit(73)
    event(trace, step)
box.event = terminate
box.simulate(Checkout(repo), approval(read_object(policy), read_object(proof), target), artifact)
"""
        result = subprocess.run([sys.executable, "-B", "-c", code, str(self.box.root), str(self.repo),
                                 str(policy), str(proof), target, str(path)], check=False, timeout=15)
        self.assertEqual(result.returncode, 73)
        self.assertEqual(self.box.served(), target)
        self.assertEqual(self.box.recover()["status"], "recovered-after-interruption")
        self.assertEqual(self.box.served(), self.baseline)

    def test_emergency_stop_before_and_during_preparation(self):
        target, path, record = self.ready()
        stop = self.box.root / "STOP"
        stop.touch()
        self.assertEqual(self.box.simulate(self.checkout, record, path)["status"], "emergency-stop")
        self.assertEqual(self.box.served(), self.baseline)
        stop.unlink()
        read_artifact = engine.unpack

        def deliver_then_stop(*args):
            read_artifact(*args)
            stop.touch()

        with patch("cap_deploy.engine.unpack", side_effect=deliver_then_stop):
            self.assertEqual(self.box.simulate(self.checkout, record, path)["error"], "emergency-stop")
        self.assertEqual(self.box.served(), self.baseline)
        self.assertIn(target, self.box.state()["failed"])

    def test_concurrent_process_cannot_take_lock(self):
        code = (
            "import sys; from cap_deploy.engine import Sandbox, Rejected; "
            "exec('try:\\n with Sandbox(sys.argv[1]).locked(): print(\"acquired\")\\n"
            "except Rejected as e: print(e.reason)')"
        )
        with self.box.locked():
            result = subprocess.check_output([sys.executable, "-B", "-c", code, str(self.box.root)],
                                             text=True, timeout=10).strip()
        self.assertEqual(result, "another-deployment-in-progress")

    def test_retention_protects_three_verified_plus_stable_and_excludes_partial(self):
        ids = [str(i) * 40 for i in range(1, 7)]
        rows = [{"sha": sha, "verified": i != 5, "recoverable": i != 6,
                 "verified_at": f"2026-11-{i:02}T00:00:00+00:00"}
                for i, sha in enumerate(ids, 1)]
        report = retention(rows, [ids[0]])
        self.assertEqual(set(report["keep"]), set(ids[:4]))
        self.assertEqual(report["uncounted"], ids[4:])
        self.assertEqual(report["candidates_for_manual_review"], [])
        self.assertEqual(retention(rows, [])["candidates_for_manual_review"], [ids[0]])


if __name__ == "__main__":
    unittest.main()
