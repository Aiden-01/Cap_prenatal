import copy
import hashlib
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
import zipfile

from cap_deploy.github import (
    LAB_BRANCH, LAB_WORKFLOW_PATH, Candidate, GitHub, Policy, attest, lab_grant_url, storage_url,
)
from cap_deploy.release import Checkout, Rejected, WORKFLOW_PATH


SHA = "1" * 40
BLOB = "2" * 40
REPO = {"id": 9, "full_name": "fixture/cap"}
JOBS = ["cap-ci-backend", "cap-ci-frontend", "cap-ci-deployment",
        "cap-ci-email-policy", "cap-ci-candidate"]


def policy():
    return Policy.read({"schema": 1, "repository": "fixture/cap", "repository_id": 9,
                        "workflow_id": 12, "workflow_blob": BLOB, "required_jobs": JOBS})


class GitHubTest(unittest.TestCase):
    def setUp(self):
        self.client = GitHub(policy(), "synthetic-lab-value")
        self.root = self.client.root
        self.run = {"id": 31, "run_attempt": 2, "head_sha": SHA, "head_branch": "main",
                    "event": "push", "workflow_id": 12, "status": "completed",
                    "conclusion": "success", "path": WORKFLOW_PATH,
                    "repository": REPO, "head_repository": REPO}
        self.jobs = [{"name": n, "run_id": 31, "head_sha": SHA, "status": "completed",
                      "conclusion": "success"} for n in JOBS]
        self.artifact = {"id": 64, "name": f"cap-{SHA}-attempt-2", "expired": False,
                         "size_in_bytes": 80, "digest": "sha256:" + "4" * 64,
                         "workflow_run": {"id": 31, "repository_id": 9, "head_repository_id": 9,
                                          "head_branch": "main", "head_sha": SHA}}
        self.blob = {"type": "file", "sha": BLOB, "path": WORKFLOW_PATH}

    def fake_json(self, path):
        workflow_path = self.client.policy.workflow_path
        query = urlencode({"branch": self.client.policy.branch, "status": "success", "per_page": 20})
        map_ = {self.root: {**REPO, "default_branch": "main"},
                self.root + "/actions/workflows/12": {"id": 12, "state": "active", "path": workflow_path},
                self.root + "/actions/workflows/12/runs?" + query:
                    {"workflow_runs": [self.run]},
                self.root + "/actions/runs/31": self.run,
                self.root + f"/contents/{workflow_path}?ref={SHA}": self.blob,
                self.root + "/actions/runs/31/attempts/2/jobs?per_page=100":
                    {"jobs": self.jobs, "total_count": len(self.jobs)},
                self.root + "/actions/runs/31/artifacts?per_page=100":
                    {"artifacts": [self.artifact], "total_count": 1}}
        return copy.deepcopy(map_[path])

    def test_direct_evidence_binds_workflow_attempt_and_sha(self):
        with patch.object(self.client, "json", side_effect=self.fake_json):
            self.assertEqual(self.client.discover(), [31])
            self.assertEqual(self.client.inspect(31, SHA), Candidate(SHA, 31, 2, 64, "4" * 64))
            with self.assertRaisesRegex(Rejected, "github-sha-mismatch"):
                self.client.inspect(31, "3" * 40)

    def test_probe_policy_verifies_exact_branch_and_is_ineligible_to_publish(self):
        probe = {"schema": 1, "repository": "fixture/cap", "repository_id": 9,
                 "workflow_id": 12, "workflow_blob": BLOB, "required_jobs": JOBS, "branch": LAB_BRANCH}
        with self.assertRaisesRegex(Rejected, "untrusted-github-branch"):
            Policy.read(probe)
        probe_policy = Policy.read(probe, allow_lab_probe=True)
        self.client = GitHub(probe_policy)
        with patch.object(self.client, "json", side_effect=self.fake_json):
            self.assertEqual(self.client.discover(), [31])
            with self.assertRaisesRegex(Rejected, "github-run-not-approved"):
                self.client.inspect(31)
            self.run["head_branch"] = LAB_BRANCH
            self.run["path"] = LAB_WORKFLOW_PATH
            self.blob["path"] = LAB_WORKFLOW_PATH
            self.artifact["workflow_run"]["head_branch"] = LAB_BRANCH
            candidate = self.client.inspect(31, SHA)
        with TemporaryDirectory() as root, patch("cap_deploy.github.subprocess.run") as run:
            path = Path(root) / "cap.zip"
            path.write_bytes(b"probe")
            run.return_value.returncode = 0
            proof = attest(probe_policy, candidate, path)
            self.assertEqual(proof.source_ref, "refs/heads/" + LAB_BRANCH)
            with self.assertRaisesRegex(Rejected, "release-source-ref-mismatch"):
                Checkout(root).changes(SHA, SHA, proof)

    def test_workflow_file_and_required_jobs_cannot_be_substituted(self):
        with patch.object(self.client, "json", side_effect=self.fake_json):
            self.blob["sha"] = "3" * 40
            with self.assertRaisesRegex(Rejected, "github-workflow-blob-mismatch"):
                self.client.inspect(31)
            self.blob["sha"] = BLOB
            self.jobs[0]["conclusion"] = "skipped"
            with self.assertRaisesRegex(Rejected, "github-required-check-missing-or-failed"):
                self.client.inspect(31)
        weak = {"schema": 1, "repository": "fixture/cap", "repository_id": 9,
                "workflow_id": 12, "workflow_blob": BLOB, "required_jobs": ["cap-ci-email-policy"]}
        with self.assertRaisesRegex(Rejected, "missing-mandatory-github-jobs"):
            Policy.read(weak)

    def test_fork_and_artifact_from_other_attempt_rejected(self):
        with patch.object(self.client, "json", side_effect=self.fake_json):
            self.run["head_repository"] = {"id": 555, "full_name": "other/cap"}
            with self.assertRaisesRegex(Rejected, "github-run-not-from-trusted-repository"):
                self.client.inspect(31)
            self.run["head_repository"] = REPO
            self.artifact["name"] = f"cap-{SHA}-attempt-1"
            with self.assertRaisesRegex(Rejected, "github-artifact-unavailable"):
                self.client.inspect(31)
            self.artifact["name"] = f"cap-{SHA}-attempt-2"
            self.artifact["digest"] = None
            with self.assertRaisesRegex(Rejected, "github-artifact-digest-required"):
                self.client.inspect(31)

    def test_download_checks_envelope_and_never_forwards_token(self):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr(f"cap-{SHA}.zip", b"the independently attestable inner zip")
        payload = buffer.getvalue()
        candidate = Candidate(SHA, 31, 2, 64, hashlib.sha256(payload).hexdigest())
        location = "https://results.blob.core.windows.net/path?signature=synthetic"
        requests = []

        def exchange(req, **_):
            requests.append(req)
            if req.full_url.startswith("https://api.github.com/"):
                raise HTTPError(req.full_url, 302, "redirect", {"Location": location}, None)
            return io.BytesIO(payload)

        with TemporaryDirectory() as root, patch.object(self.client.opener, "open", side_effect=exchange):
            archive = self.client.download(candidate, root)
            self.assertEqual(archive.read_bytes(), b"the independently attestable inner zip")
            self.assertIn(("Authorization", "Bearer synthetic-lab-value"), requests[0].header_items())
            self.assertNotIn("Authorization", dict(requests[1].header_items()))
            with self.assertRaisesRegex(Rejected, "github-envelope-digest-mismatch"):
                self.client.download(Candidate(SHA, 31, 2, 64, "5" * 64), root)

    def test_redirect_policy_and_connectivity(self):
        for url in ("http://results.blob.core.windows.net/archive",
                    "https://results.blob.core.windows.net.example.com/archive",
                    "https://user@results.blob.core.windows.net/archive",
                    "https://results.blob.core.windows.net:123/archive"):
            with self.subTest(url=url), self.assertRaisesRegex(Rejected, "untrusted-artifact-redirect"):
                storage_url(url)
        with patch.object(self.client.opener, "open", side_effect=URLError("network unavailable")):
            with self.assertRaisesRegex(Rejected, "github-unavailable"):
                self.client.discover()

    def test_delegated_grant_is_limited_to_read_only_lab_transport(self):
        path = "/files/00000000-0000-0000-0000-000000000000/raw?sp=r&sig=fixture"
        grant = "https://sdmnttest.oaiusercontent.com" + path
        self.assertEqual(lab_grant_url(grant), grant)
        for bad in (grant.replace("sp=r", "sp=rw"), grant.replace(".com/", ".com.example/"),
                    grant.replace("/raw?", "/elsewhere?"), grant.replace("https:", "http:")):
            with self.assertRaisesRegex(Rejected, "untrusted-lab-download-grant"):
                lab_grant_url(bad)
        with TemporaryDirectory() as root, self.assertRaisesRegex(Rejected, "lab-grant-outside-probe"):
            self.client.download(Candidate(SHA, 31, 2, 64, "4" * 64), root, grant=grant)

    def test_custom_trust_material_is_rejected_by_main_policy(self):
        with self.assertRaisesRegex(Rejected, "lab-bundle-outside-probe"):
            attest(policy(), Candidate(SHA, 31, 2, 64, "4" * 64), Path("synthetic.zip"),
                   bundle="bundle.jsonl", trusted_root="trusted-root.jsonl")

    def test_attestation_cli_is_pinned_to_repo_workflow_ref_and_sha(self):
        candidate = Candidate(SHA, 31, 2, 64, "4" * 64)
        with TemporaryDirectory() as root, patch("cap_deploy.github.subprocess.run") as run:
            path = Path(root) / "artifact.zip"
            path.write_bytes(b"fixture")
            run.return_value.returncode = 1
            with self.assertRaisesRegex(Rejected, "github-attestation-rejected"):
                attest(policy(), candidate, path)
            run.return_value.returncode = 0
            proof = attest(policy(), candidate, path)
            args = run.call_args.args[0]
            self.assertEqual(args[args.index("--signer-digest") + 1], SHA)
            self.assertEqual(args[args.index("--source-digest") + 1], SHA)
            self.assertEqual(args[args.index("--source-ref") + 1], "refs/heads/main")
            self.assertEqual(args[args.index("--signer-workflow") + 1], "fixture/cap/" + WORKFLOW_PATH)
            self.assertIn("--deny-self-hosted-runners", args)
            self.assertEqual(proof.run_id, 31)


if __name__ == "__main__":
    unittest.main()
