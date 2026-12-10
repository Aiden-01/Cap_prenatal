import copy
from dataclasses import replace
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
import zipfile

from cap_deploy.github import Candidate, GitHub, Policy, attest, storage_url
from cap_deploy.release import BRANCH, Checkout, Rejected, WORKFLOW_PATH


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
        query = urlencode({"branch": "main", "status": "success", "per_page": 20})
        map_ = {self.root: {**REPO, "default_branch": "main"},
                self.root + "/actions/workflows/12": {"id": 12, "state": "active", "path": WORKFLOW_PATH},
                self.root + "/actions/workflows/12/runs?" + query:
                    {"workflow_runs": [self.run]},
                self.root + "/actions/runs/31": self.run,
                self.root + f"/contents/{WORKFLOW_PATH}?ref={SHA}": self.blob,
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

    def test_policy_and_run_are_restricted_to_main(self):
        raw = {"schema": 1, "repository": "fixture/cap", "repository_id": 9,
               "workflow_id": 12, "workflow_blob": BLOB, "required_jobs": JOBS, "branch": "feature/candidate"}
        with self.assertRaisesRegex(Rejected, "untrusted-github-branch"):
            Policy.read(raw)
        with patch.object(self.client, "json", side_effect=self.fake_json):
            for fields in ({"head_branch": "feature/candidate"}, {"event": "pull_request"},
                           {"path": ".github/workflows/other.yml"}):
                original = self.run.copy()
                self.run.update(fields)
                with self.subTest(fields=fields), self.assertRaisesRegex(Rejected, "github-run-not-approved"):
                    self.client.inspect(31)
                self.run = original
            self.run["event"] = "workflow_dispatch"
            self.assertEqual(self.client.inspect(31, SHA).sha, SHA)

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

    def test_attestation_cli_is_pinned_to_repo_workflow_ref_and_sha(self):
        candidate = Candidate(SHA, 31, 2, 64, "4" * 64)
        with TemporaryDirectory() as root, patch("cap_deploy.github.subprocess.run") as run:
            path = Path(root) / "artifact.zip"
            path.write_bytes(b"fixture")
            version = Mock(returncode=0, stdout=b"gh version 2.106.0 (2026-11-25)")
            certificate = {"sourceRepositoryIdentifier": "9",
                           "runInvocationURI": "https://github.com/fixture/cap/actions/runs/31/attempts/2"}
            result = Mock(returncode=0, stdout=json.dumps([{
                "verificationResult": {"signature": {"certificate": certificate}}
            }]).encode())
            run.side_effect = [version, result]
            proof = attest(policy(), candidate, path)
            args = run.call_args.args[0]
            self.assertEqual(args[args.index("--signer-digest") + 1], SHA)
            self.assertEqual(args[args.index("--source-digest") + 1], SHA)
            self.assertEqual(args[args.index("--source-ref") + 1], BRANCH)
            self.assertEqual(args[args.index("--cert-identity") + 1],
                             f"https://github.com/fixture/cap/{WORKFLOW_PATH}@{BRANCH}")
            self.assertEqual(args[args.index("--cert-oidc-issuer") + 1], "https://token.actions.githubusercontent.com")
            self.assertEqual(args[args.index("--predicate-type") + 1], "https://slsa.dev/provenance/v1")
            self.assertIn("--deny-self-hosted-runners", args)
            self.assertEqual(proof.run_id, 31)
            self.assertEqual(proof.source_ref, BRANCH)
            with self.assertRaisesRegex(Rejected, "release-source-ref-mismatch"):
                Checkout(root).changes(SHA, SHA, replace(proof, source_ref="refs/heads/feature/candidate"))

    def test_attestation_rejects_other_run_attempt_repository_and_invalid_result(self):
        candidate = Candidate(SHA, 31, 2, 64, "4" * 64)
        version = Mock(returncode=0, stdout=b"gh version 2.106.0 (2026-11-25)")
        for run_id, attempt, repository in ((30, 2, "9"), (31, 1, "9"), (31, 2, "15")):
            certificate = {"sourceRepositoryIdentifier": repository,
                           "runInvocationURI": f"https://github.com/fixture/cap/actions/runs/{run_id}/attempts/{attempt}"}
            result = Mock(returncode=0, stdout=json.dumps([{
                "verificationResult": {"signature": {"certificate": certificate}}
            }]).encode())
            with self.subTest(run=run_id, attempt=attempt, repository=repository), patch(
                "cap_deploy.github.subprocess.run", side_effect=[version, result]
            ), self.assertRaisesRegex(Rejected, "github-attestation-invocation-mismatch"):
                attest(policy(), candidate, "artifact.zip")
        with patch("cap_deploy.github.subprocess.run", side_effect=[
            version, Mock(returncode=0, stdout=b"[{}]")
        ]), self.assertRaisesRegex(Rejected, "invalid-github-attestation-result"):
            attest(policy(), candidate, "artifact.zip")

    def test_attestation_verifier_error_discloses_only_fixed_diagnostic_and_exit_code(self):
        candidate = Candidate(SHA, 31, 2, 64, "4" * 64)
        version = Mock(returncode=0, stdout=b"gh version 2.106.0")
        failed = Mock(returncode=1, stderr=b'sensitive\nError: verifying with issuer "sigstore.dev"')
        with patch("cap_deploy.github.subprocess.run", side_effect=[version, failed]) as run:
            with self.assertRaisesRegex(Rejected, "^github-attestation-rejected-sigstore-gh-2.106.0-exit-1$"):
                attest(policy(), candidate, "artifact.zip", "synthetic-token")
            self.assertNotIn("GH_TOKEN", run.call_args_list[0].kwargs["env"])
            self.assertEqual(run.call_args.kwargs["env"]["GH_TOKEN"], "synthetic-token")
            self.assertNotIn("synthetic-token", run.call_args.args[0])
        with patch("cap_deploy.github.subprocess.run", return_value=Mock(
            returncode=0, stdout=b"gh version 2.96.0"
        )), self.assertRaisesRegex(Rejected, "github-attestation-verifier-version"):
            attest(policy(), candidate, "artifact.zip")


@unittest.skipUnless(os.environ.get("CAP_SIGSTORE_FIXTURE_DIR"), "requires the conserved bundles and ZIP")
class SigstoreEncodingRegression(unittest.TestCase):
    def test_official_bundle_verifies_and_mojibake_checkpoint_is_rejected(self):
        fixture = Path(os.environ["CAP_SIGSTORE_FIXTURE_DIR"]).resolve(strict=True)
        sha = "f25307a6d08cf57c974b27928851e2fbce658b51"
        archive = fixture / f"cap-{sha}.zip"
        official = fixture / "candidate-from-official-api.sigstore.json"
        corrupted = fixture / "candidate.sigstore.json"
        with archive.open("rb") as stream:
            self.assertEqual(hashlib.file_digest(stream, "sha256").hexdigest(),
                             "dc8951105a75d599f9819b94c8ad2fa1ac89ff774cd7b02600f0dc119447642b")

        def checkpoint_marker(data):
            entry, = json.loads(data)["verificationMaterial"]["tlogEntries"]
            note = entry["inclusionProof"]["checkpoint"]["envelope"]
            return note.split("\n\n", 1)[1].split(" ", 1)[0]

        original = {path: path.read_bytes() for path in (official, corrupted)}
        self.assertEqual(checkpoint_marker(original[official]), "\u2014")
        self.assertEqual(checkpoint_marker(original[corrupted]), "\u00e2\u20ac\u201d")
        repository = "Aiden-01/Cap_prenatal"
        cmd = ["gh", "attestation", "verify", str(archive), "--repo", repository,
               "--cert-identity", f"https://github.com/{repository}/{WORKFLOW_PATH}@{BRANCH}",
               "--cert-oidc-issuer", "https://token.actions.githubusercontent.com",
               "--predicate-type", "https://slsa.dev/provenance/v1",
               "--source-ref", BRANCH, "--source-digest", sha, "--signer-digest", sha,
               "--deny-self-hosted-runners"]
        env = {key: value for key, value in os.environ.items()
               if not key.upper().startswith(("GH_", "GITHUB_"))}
        env.update(GH_HOST="github.com", GH_PROMPT_DISABLED="1")
        for path, accepted in ((official, True), (corrupted, False)):
            with self.subTest(bundle=path.name):
                result = subprocess.run([*cmd, "--bundle", str(path)], env=env,
                                        capture_output=True, timeout=60, check=False)
                if accepted:
                    self.assertEqual(result.returncode, 0, "official bundle must verify against the same ZIP")
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(b'Error: verifying with issuer "sigstore.dev"', result.stderr)
                self.assertEqual(path.read_bytes(), original[path])


if __name__ == "__main__":
    unittest.main()
