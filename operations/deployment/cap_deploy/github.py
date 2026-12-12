"""Read-only GitHub candidate collector. No GitHub response can execute a command."""

from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import zipfile

from .release import (
    Approval, BRANCH, DIGEST, MAX_COMPRESSED, WORKFLOW_PATH,
    Rejected, expect, object_json, require_sha,
)


API = "https://api.github.com"
MAX_RESPONSE = 8 * 1024 * 1024
MAX_ENVELOPE = MAX_COMPRESSED + 1024 * 1024
MAIN_BRANCH = BRANCH.removeprefix("refs/heads/")
OIDC_ISSUER = "https://token.actions.githubusercontent.com"
PROVENANCE = "https://slsa.dev/provenance/v1"
BEARER_TOKEN = re.compile(r"[A-Za-z0-9._~+/-]{1,1024}={0,2}")


def valid_bearer_token(value):
    """Check bounded HTTP Bearer syntax while leaving the token opaque."""
    return isinstance(value, str) and BEARER_TOKEN.fullmatch(value) is not None


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


def positive(value, rejection="invalid-github-identity"):
    expect(type(value) is int and value > 0, rejection)
    return value


@dataclass(frozen=True)
class Policy:
    repository: str
    repository_id: int
    workflow_id: int
    workflow_blob: str
    required_jobs: tuple

    @classmethod
    def read(cls, raw):
        repo = raw.get("repository")
        expect(raw.get("schema") == 1 and isinstance(repo, str)
               and re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+", repo)
               and repo.split("/")[1] not in {".", ".."}, "invalid-github-policy")
        jobs = raw.get("required_jobs")
        expect(isinstance(jobs, list) and all(isinstance(x, str) for x in jobs)
               and len(jobs) == len(set(jobs)), "invalid-github-policy")
        # Requiring a superset is permitted. A policy cannot approve a run that
        # only tested email, nor omit production artifact generation.
        mandatory = {"cap-ci-backend", "cap-ci-frontend", "cap-ci-deployment",
                     "cap-ci-email-policy", "cap-ci-candidate"}
        expect(mandatory <= set(jobs), "missing-mandatory-github-jobs")
        expect(raw.get("branch", MAIN_BRANCH) == MAIN_BRANCH, "untrusted-github-branch")
        return cls(repo, positive(raw.get("repository_id")), positive(raw.get("workflow_id")),
                   require_sha(raw.get("workflow_blob")), tuple(jobs))


@dataclass(frozen=True)
class Candidate:
    sha: str
    run_id: int
    attempt: int
    artifact_id: int
    envelope_digest: str


def storage_url(value):
    try:
        part = urlsplit(value or "")
        host = part.hostname or ""
        expect(part.scheme == "https" and part.port in (None, 443) and not part.username
               and not part.password and not part.fragment and host.endswith((
                   ".blob.core.windows.net", ".actions.githubusercontent.com",
               )), "untrusted-artifact-redirect")
    except ValueError as error:
        raise Rejected("untrusted-artifact-redirect") from error
    return value


class GitHub:
    def __init__(self, policy, token=None):
        self.policy = policy
        self.opener = build_opener(NoRedirect)
        self.headers = {"Accept": "application/vnd.github+json", "User-Agent": "CAP-release-reader",
                        "X-GitHub-Api-Version": "2022-11-28"}
        if token:
            self.headers["Authorization"] = "Bearer " + token

    @property
    def root(self):
        return "/repos/" + self.policy.repository

    def request(self, path):
        expect(path.startswith(self.root + "/") or path == self.root, "invalid-github-path")
        return Request(API + path, headers=self.headers, method="GET")

    def json(self, path):
        try:
            with self.opener.open(self.request(path), timeout=15) as stream:
                data = stream.read(MAX_RESPONSE + 1)
            expect(len(data) <= MAX_RESPONSE, "github-response-too-large")
            return object_json(data, "invalid-github-response")
        except HTTPError as error:
            code = error.code
            error.close()
            raise Rejected(f"github-http-{code}") from None
        except (TimeoutError, OSError, URLError) as error:
            raise Rejected("github-unavailable") from None

    def discover(self):
        repo = self.json(self.root)
        expect(repo.get("id") == self.policy.repository_id and repo.get("full_name") == self.policy.repository
               and repo.get("default_branch") == MAIN_BRANCH, "github-repository-mismatch")
        workflow = self.json(f"{self.root}/actions/workflows/{self.policy.workflow_id}")
        expect(workflow.get("id") == self.policy.workflow_id
               and workflow.get("path") == WORKFLOW_PATH and workflow.get("state") == "active",
               "github-workflow-mismatch")
        query = urlencode({"branch": MAIN_BRANCH, "status": "success", "per_page": 20})
        data = self.json(f"{self.root}/actions/workflows/{self.policy.workflow_id}/runs?{query}")
        runs = data.get("workflow_runs")
        expect(isinstance(runs, list) and len(runs) <= 20, "invalid-github-run-list")
        # The release planner still checks ancestry of the selected SHA against
        # local main. Ordering here is only for discovery, not a trust decision.
        return [positive(row.get("id")) for row in runs if isinstance(row, dict)]

    def inspect(self, run_id, expected_sha=None):
        run_id = positive(run_id)
        run = self.json(f"{self.root}/actions/runs/{run_id}")
        sha = require_sha(run.get("head_sha"))
        if expected_sha is not None:
            expect(sha == require_sha(expected_sha), "github-sha-mismatch")
        repos = [run.get("repository"), run.get("head_repository")]
        expect(all(isinstance(r, dict) and r.get("id") == self.policy.repository_id
                   and r.get("full_name") == self.policy.repository for r in repos),
               "github-run-not-from-trusted-repository")
        expect(run.get("id") == run_id and run.get("workflow_id") == self.policy.workflow_id
               and run.get("head_branch") == MAIN_BRANCH and run.get("path") == WORKFLOW_PATH
               and run.get("event") in ("push", "workflow_dispatch")
               and run.get("status") == "completed" and run.get("conclusion") == "success",
               "github-run-not-approved")
        attempt = positive(run.get("run_attempt"))
        blob = self.json(f"{self.root}/contents/{WORKFLOW_PATH}?ref={sha}")
        expect(blob.get("type") == "file" and blob.get("path") == WORKFLOW_PATH
               and blob.get("sha") == self.policy.workflow_blob, "github-workflow-blob-mismatch")
        jobs = self.json(f"{self.root}/actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100")
        names = {}
        for row in complete_list(jobs, "jobs"):
            name = row.get("name")
            expect(isinstance(name, str) and name not in names and row.get("head_sha") == sha
                   and row.get("run_id") == run_id, "github-job-mismatch")
            names[name] = (row.get("status"), row.get("conclusion"))
        expect(all(names.get(name) == ("completed", "success") for name in self.policy.required_jobs),
               "github-required-check-missing-or-failed")
        artifacts = self.json(f"{self.root}/actions/runs/{run_id}/artifacts?per_page=100")
        key = f"cap-{sha}-attempt-{attempt}"
        matches = [item for item in complete_list(artifacts, "artifacts") if item.get("name") == key]
        expect(len(matches) == 1 and matches[0].get("expired") is False, "github-artifact-unavailable")
        artifact = matches[0]
        digest = artifact.get("digest")
        origin = artifact.get("workflow_run")
        expect(isinstance(origin, dict) and origin.get("id") == run_id
               and origin.get("repository_id") == self.policy.repository_id
               and origin.get("head_repository_id") == self.policy.repository_id
               and origin.get("head_sha") == sha and origin.get("head_branch") == MAIN_BRANCH,
               "github-artifact-origin-mismatch")
        expect(isinstance(digest, str) and digest.startswith("sha256:")
               and DIGEST.fullmatch(digest[7:]), "github-artifact-digest-required")
        expect(positive(artifact.get("size_in_bytes")) <= MAX_ENVELOPE, "github-artifact-too-large")
        return Candidate(sha, run_id, attempt, positive(artifact.get("id")), digest[7:])

    def download(self, candidate, directory, *, retain_envelope=False):
        # GitHub sends a signed URL. Explicit redirect handling ensures the API
        # Authorization header is never sent to blob storage or a second hop.
        path = f"{self.root}/actions/artifacts/{candidate.artifact_id}/zip"
        try:
            with self.opener.open(self.request(path), timeout=15):
                raise Rejected("github-artifact-redirect-required")
        except HTTPError as redirect:
            with redirect:
                expect(redirect.code in (302, 303), f"github-http-{redirect.code}")
                url = storage_url(redirect.headers.get("Location"))
        except (TimeoutError, OSError):
            raise Rejected("github-unavailable") from None
        directory = Path(directory).resolve(strict=True)
        with tempfile.TemporaryFile(dir=directory) as envelope:
            try:
                with self.opener.open(Request(url, method="GET"), timeout=30) as stream:
                    digest = copy_checked(stream, envelope, MAX_ENVELOPE)
            except (TimeoutError, OSError, URLError):
                raise Rejected("github-artifact-download-failed") from None
            expect(digest == candidate.envelope_digest, "github-envelope-digest-mismatch")
            envelope.seek(0)
            archive_path = directory / f"cap-{candidate.sha}.zip"
            try:
                with zipfile.ZipFile(envelope) as zipfile_:
                    entries = zipfile_.infolist()
                    expect(len(entries) == 1, "invalid-github-artifact-envelope")
                    entry = entries[0]
                    expect(entry.filename == archive_path.name and not entry.is_dir()
                           and stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
                           and entry.file_size <= MAX_COMPRESSED, "invalid-github-artifact-envelope")
                    with zipfile_.open(entry) as body, archive_path.open("xb") as output:
                        copy_checked(body, output, MAX_COMPRESSED)
            except (zipfile.BadZipFile, RuntimeError, NotImplementedError) as error:
                raise Rejected("invalid-github-artifact-envelope") from error
            if retain_envelope:
                envelope.seek(0)
                with (directory / "envelope.zip").open("xb") as output:
                    expect(copy_checked(envelope, output, MAX_ENVELOPE) == candidate.envelope_digest,
                           "github-envelope-digest-mismatch")
                    output.flush()
                    os.fsync(output.fileno())
            return archive_path


def complete_list(response, key):
    rows = response.get(key)
    expect(isinstance(rows, list) and all(isinstance(row, dict) for row in rows)
           and response.get("total_count") == len(rows) <= 100, "incomplete-github-evidence")
    return rows


def copy_checked(source, target, limit):
    digest = hashlib.sha256()
    total = 0
    while chunk := source.read(128 * 1024):
        total += len(chunk)
        expect(total <= limit, "github-artifact-too-large")
        digest.update(chunk)
        target.write(chunk)
    return digest.hexdigest()


def attest(policy, candidate, archive, token=None, *, bundle=None, roots=None):
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith(("GH_", "GITHUB_"))}
    if bundle is not None:
        env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/nonexistent", "LC_ALL": "C"}
    env.update(GH_HOST="github.com", GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1")
    repo_uri = f"https://github.com/{policy.repository}"
    # Require a version with the fixed literal SAN check.
    try:
        version = subprocess.run(["gh", "--version"], env=env, capture_output=True,
                                 timeout=5, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise Rejected("github-attestation-verifier-unavailable") from None
    match = re.match(rb"gh version (\d{1,3})\.(\d{1,3})\.(\d{1,3})(?: |\r?\n|$)",
                     version.stdout[:64])
    expect(version.returncode == 0 and match and tuple(map(int, match.groups())) >= (2, 106, 0),
           "github-attestation-verifier-version")
    version_label = ".".join(str(int(part)) for part in match.groups())
    expect((bundle is None) == (roots is None), "incomplete-offline-verification")
    if token:
        env = {**env, "GH_TOKEN": token}
    cmd = ["gh", "attestation", "verify", str(archive), "--repo", policy.repository,
           "--cert-identity", f"{repo_uri}/{WORKFLOW_PATH}@{BRANCH}",
           "--cert-oidc-issuer", OIDC_ISSUER, "--predicate-type", PROVENANCE,
           "--signer-digest", candidate.sha,
           "--source-ref", BRANCH, "--source-digest", candidate.sha,
           "--deny-self-hosted-runners", "--format", "json"]
    if bundle is not None:
        cmd.extend(["--bundle", str(bundle), "--custom-trusted-root", str(roots)])
    try:
        result = subprocess.run(cmd, env=env, capture_output=True, timeout=45, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise Rejected("github-attestation-verifier-unavailable") from None
    if result.returncode != 0:
        # Keep credentials, remote content and untrusted terminal escapes out of logs.
        reason = "sigstore" if b'Error: verifying with issuer "sigstore.dev"' in result.stderr[:4096] else "verify"
        raise Rejected(f"github-attestation-rejected-{reason}-gh-{version_label}-exit-{result.returncode}")
    invocation = f"{repo_uri}/actions/runs/{candidate.run_id}/attempts/{candidate.attempt}"
    verify_attestation_invocation(result.stdout, str(policy.repository_id), invocation)
    with Path(archive).open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return Approval(candidate.sha, policy.repository, policy.workflow_blob, candidate.run_id,
                    candidate.attempt, candidate.artifact_id, digest, BRANCH)


def verify_attestation_invocation(payload, repository_id, invocation):
    invalid = "invalid-github-attestation-result"
    expect(len(payload) <= MAX_RESPONSE, invalid)
    try:
        rows = json.loads(payload)
    except (ValueError, RecursionError):
        raise Rejected(invalid) from None
    expect(isinstance(rows, list) and bool(rows), invalid)
    for row in rows:
        try:
            certificate = row["verificationResult"]["signature"]["certificate"]
            if (certificate["sourceRepositoryIdentifier"] == repository_id
                    and certificate["runInvocationURI"] == invocation):
                return
        except (KeyError, TypeError):
            raise Rejected(invalid) from None
    raise Rejected("github-attestation-invocation-mismatch")
