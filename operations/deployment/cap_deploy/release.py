"""Validate CI release identity, classify Git changes, and verify package contents."""

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import zipfile


class Rejected(Exception):
    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"[0-9a-f]{64}")
COMPONENTS = frozenset({"frontend", "backend"})
WORKFLOW_PATH = ".github/workflows/cap-release.yml"
BRANCH = "refs/heads/main"
MAX_ENTRIES = 5000
MAX_EXPANDED = 256 * 1024 * 1024
MAX_COMPRESSED = 128 * 1024 * 1024
MAX_DESCRIPTOR = 1024 * 1024
FORBIDDEN = re.compile(r"(?:^\.env(?:\.|$)|\.(?:pem|key|pfx|p12|dump|sqlite|backup|log)$)", re.I)


def expect(condition, reason):
    if not condition:
        raise Rejected(reason)


def require_sha(value):
    expect(isinstance(value, str) and SHA.fullmatch(value), "invalid-sha")
    return value


def object_json(payload, reason):
    def unique(pairs):
        result = dict(pairs)
        expect(len(pairs) == len(result), reason)
        return result

    try:
        parsed = json.loads(payload, object_pairs_hook=unique)
    except (ValueError, UnicodeError, RecursionError) as error:
        raise Rejected(reason) from error
    expect(isinstance(parsed, dict), reason)
    return parsed


def read_object(path):
    with Path(path).open("rb") as stream:
        payload = stream.read(MAX_DESCRIPTOR + 1)
    expect(len(payload) <= MAX_DESCRIPTOR, "descriptor-too-large")
    return object_json(payload, "invalid-descriptor")


def sha256(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


@dataclass(frozen=True)
class Approval:
    sha: str
    repository: str
    workflow_blob: str
    run_id: int
    attempt: int
    artifact_id: int
    artifact_sha256: str
    source_ref: str = BRANCH


def approval(policy, record, requested_sha):
    require_sha(requested_sha)
    # The installer must independently provision the policy. The simulator accepts
    # only explicitly synthetic evidence and has no production mutation adapter.
    expect(policy.get("schema") == 1 and record.get("source") == "synthetic-fixture",
           "untrusted-evidence-source")
    jobs = policy.get("required_jobs")
    expect(isinstance(jobs, list) and all(isinstance(job, str) and job for job in jobs)
           and jobs and len(set(jobs)) == len(jobs), "invalid-policy-jobs")
    expect(all(type(policy.get(key)) is int and policy[key] > 0 for key in ("repository_id", "workflow_id")),
           "invalid-policy-identity")
    expect(isinstance(policy.get("repository"), str)
           and policy["repository"].count("/") == 1, "invalid-policy-repository")
    require_sha(policy.get("workflow_blob"))
    expect(record.get("schema") == 1 and record.get("repository") == policy["repository"]
           and record.get("repository_id") == policy["repository_id"]
           and record.get("workflow_id") == policy["workflow_id"]
           and record.get("workflow_path") == WORKFLOW_PATH
           and record.get("workflow_blob") == policy["workflow_blob"]
           and record.get("ref") == BRANCH and record.get("event") in ("push", "workflow_dispatch")
           and record.get("head_sha") == requested_sha, "approval-identity-mismatch")
    expect(record.get("status") == "completed" and record.get("conclusion") == "success",
           "ci-not-successful")
    proof_jobs = record.get("jobs")
    expect(isinstance(proof_jobs, dict) and set(proof_jobs) == set(jobs)
           and all(proof_jobs[job] == "success" for job in jobs), "required-check-not-successful")
    artifact = record.get("artifact")
    expect(isinstance(artifact, dict) and artifact.get("name") == f"cap-{requested_sha}"
           and artifact.get("expired") is False and isinstance(artifact.get("sha256"), str)
           and DIGEST.fullmatch(artifact["sha256"]), "invalid-artifact-identity")
    for value in (record.get("run_id"), record.get("run_attempt"), artifact.get("id")):
        expect(type(value) is int and value > 0, "invalid-run-or-artifact-id")
    return Approval(requested_sha, policy["repository"], policy["workflow_blob"], record["run_id"],
                    record["run_attempt"], artifact["id"], artifact["sha256"])


class Checkout:
    def __init__(self, path):
        self.path = Path(path).resolve(strict=True)

    def git(self, *args, allowed=(0,)):
        import os

        # Do not let a Git environment variable redirect the operator's checkout.
        env = {key: value for key, value in os.environ.items() if not key.upper().startswith("GIT_")}
        env.update(GIT_OPTIONAL_LOCKS="0", GIT_NO_REPLACE_OBJECTS="1", GIT_TERMINAL_PROMPT="0")
        try:
            result = subprocess.run(["git", "-c", "core.fsmonitor=false", "-C", str(self.path), *args], env=env,
                                    capture_output=True, check=False, timeout=15)
        except (OSError, subprocess.TimeoutExpired) as error:
            raise Rejected("git-unavailable") from error
        expect(result.returncode in allowed, "git-verification-failed")
        return result

    def ancestor(self, older, newer):
        return self.git("merge-base", "--is-ancestor", require_sha(older), require_sha(newer),
                        allowed=(0, 1)).returncode == 0

    def verify_target(self, target, repository, workflow_blob):
        origin = self.git("config", "--local", "--get", "remote.origin.url").stdout.decode().strip()
        expected_origin = f"https://github.com/{repository}"
        expect(origin in (expected_origin, expected_origin + ".git"), "checkout-origin-mismatch")
        self.git("cat-file", "-e", target + "^{commit}")
        main = self.git("rev-parse", "--verify", "refs/remotes/origin/main^{commit}").stdout.decode().strip()
        expect(not self.git("status", "--porcelain", "--untracked-files=all").stdout,
               "checkout-not-clean")
        expect(self.ancestor(target, main), "target-not-in-origin-main")
        blob = self.git("rev-parse", f"{target}:{WORKFLOW_PATH}").stdout.decode().strip()
        expect(blob == workflow_blob, "workflow-blob-mismatch")

    def changed_paths(self, older, newer):
        delta = self.git("diff", "--no-ext-diff", "--no-renames", "--name-only", "-z",
                         older, newer, "--").stdout
        try:
            return set(delta.decode("utf-8").split("\0")) - {""}
        except UnicodeError as error:
            raise Rejected("unrecognized-repository-path") from error

    def reviewed_infrastructure(self, active, target):
        expect(self.ancestor(active, target), "inconsistent-deployment-cursor")
        diff = self.git("diff", "--raw", "--abbrev=40", "--no-ext-diff", "--no-renames", "-z",
                        active, target, "--").stdout.rstrip(b"\0")
        entries = diff.split(b"\0") if diff else []
        changes = []
        for header, raw_path in zip(entries[::2], entries[1::2], strict=True):
            path = raw_path.decode("utf-8")
            if classify([path]) == ([], []):
                continue
            old_mode, new_mode, old_blob, new_blob, _ = header[1:].decode("ascii").split()
            name = PurePosixPath(path).name
            deployment = path.startswith("operations/deployment/") and (
                (path.endswith((".py", ".sh", ".md", ".example", ".service", ".timer"))
                 or path == "operations/deployment/admin/cap-cpren130-rollback")
                and not FORBIDDEN.search(name))
            ci = path in {WORKFLOW_PATH, ".github/CODEOWNERS", ".github/workflows/n8n-email-policy.yml"}
            expect((deployment or ci) and all(mode in {"000000", "100644", "100755"}
                                              for mode in (old_mode, new_mode)),
                   "infrastructure-reconciliation-out-of-scope")
            changes.append([path, old_mode, require_sha(old_blob), new_mode, require_sha(new_blob)])
        return sorted(changes)

    def changes(self, active, cursor, approved, *, reconcile_infrastructure=False):
        target = approved.sha
        expect(approved.source_ref == BRANCH, "release-source-ref-mismatch")
        self.verify_target(target, approved.repository, approved.workflow_blob)
        expect(self.ancestor(active, cursor), "inconsistent-deployment-cursor")
        expect(self.ancestor(cursor, target), "obsolete-or-divergent-target")
        paths = self.changed_paths(active, target)
        if reconcile_infrastructure and active != cursor:
            reviewed = {entry[0] for entry in self.reviewed_infrastructure(active, cursor)}
            # Include all changes after the review, even a reversion to the active tree.
            paths = (paths - reviewed) | self.changed_paths(cursor, target)
        return classify(paths)


def classify(paths):
    changed = set()
    reasons = set()
    for path in paths:
        name = PurePosixPath(path).name
        if name.startswith((".env", "vite.config.")) or name == ".npmrc" or path.startswith(
            (".github/", "deploy/", "operations/", "n8n/", "backend/src/config/")
        ):
            reasons.add("configuration")
        elif path.startswith("backend/src/db/"):
            reasons.add("database-review")
        elif path.startswith("docs/") or name.endswith(".md") or path.startswith(
            ("backend/test/", "frontend/test/", "frontend/test-dom/")
        ):
            continue
        elif path in {"frontend/package.json", "frontend/package-lock.json",
                      "backend/package.json", "backend/package-lock.json"}:
            changed.add(path.split("/", 1)[0])
            reasons.add("dependencies-review")
        elif path.startswith(("frontend/src/", "frontend/public/")) or path == "frontend/index.html":
            changed.add("frontend")
        elif path.startswith("backend/src/"):
            changed.add("backend")
        else:
            reasons.add("unclassified-change")
    return sorted(changed), sorted(reasons)


def package_path(name):
    expect(isinstance(name, str) and len(name) <= 240 and not any(
        char in name for char in "\\:\x00\n\r"), "unsafe-artifact-path")
    path = PurePosixPath(name)
    expect(name == path.as_posix() and len(path.parts) >= 2 and path.parts[0] in COMPONENTS
           and all(part not in {".", "..", "node_modules"} and not part.startswith(".")
                   and not part.endswith((" ", ".")) and not FORBIDDEN.search(part)
                   and not re.fullmatch(r"(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?", part, re.I)
                   for part in path.parts),
           "unsafe-artifact-path")
    return path


def unpack(archive_path, approved, destination, components, *, mode="simulation"):
    """Validate every member before extracting to a newly prepared sandbox directory."""
    archive_path = Path(archive_path)
    expect(archive_path.is_file() and archive_path.stat().st_size <= MAX_COMPRESSED,
           "artifact-not-available")
    # The hash and extraction use the same open handle.
    with archive_path.open("rb") as stream:
        expect(hashlib.file_digest(stream, "sha256").hexdigest() == approved.artifact_sha256,
               "artifact-digest-mismatch")
        stream.seek(0)
        try:
            with zipfile.ZipFile(stream) as archive:
                members = archive.infolist()
                names = {member.filename.casefold() for member in members}
                expect(len(members) <= MAX_ENTRIES and len(names) == len(members)
                       and "manifest.json" in names
                       and sum(member.file_size for member in members) <= MAX_EXPANDED,
                       "artifact-package-limits")
                descriptor = archive.getinfo("manifest.json")
                expect(descriptor.file_size <= MAX_DESCRIPTOR, "descriptor-too-large")
                manifest = object_json(archive.read(descriptor), "invalid-artifact-manifest")
                expect(manifest.get("schema") == 1 and manifest.get("sha") == approved.sha
                       and manifest.get("mode") == mode
                       and isinstance(manifest.get("files"), dict),
                       "artifact-manifest-identity")
                expected = manifest["files"]
                expect(set(expected) == {item.filename for item in members} - {"manifest.json"},
                       "artifact-manifest-coverage")
                paths = [package_path(name) for name in expected]
                spellings = {}
                for path in paths:
                    for part in (path, *path.parents):
                        spelling = part.as_posix()
                        expect(spellings.setdefault(spelling.casefold(), spelling) == spelling,
                               "ambiguous-artifact-path")
                present = {path.parts[0] for path in paths}
                expect(set(components) <= present, "missing-artifact-component")
                expect("frontend" not in present or "frontend/index.html" in expected,
                       "missing-frontend-index")
                backend_entry = "backend/service.json" if mode == "simulation" else "backend/src/index.js"
                expect("backend" not in present or backend_entry in expected, "missing-backend-entrypoint")
                for item in members:
                    mode = stat.S_IFMT(item.external_attr >> 16)
                    expect(mode in (0, stat.S_IFREG) and not item.is_dir() and not item.flag_bits & 1,
                           "unsafe-artifact-member")
                    if item.filename == "manifest.json":
                        continue
                    path = package_path(item.filename)
                    fingerprint = expected[item.filename]
                    expect(isinstance(fingerprint, str) and DIGEST.fullmatch(fingerprint),
                           "invalid-file-digest")
                    expect(not any(parent.as_posix().casefold() in names for parent in path.parents),
                           "artifact-file-directory-conflict")
                    if path.parts[0] not in components:
                        with archive.open(item) as unused:
                            expect(hashlib.file_digest(unused, "sha256").hexdigest() == fingerprint,
                                   "artifact-file-digest-mismatch")
                        continue
                    product = destination.joinpath(*path.parts)
                    product.parent.mkdir(parents=True, exist_ok=True)
                    with archive.open(item) as source, product.open("xb") as output:
                        shutil.copyfileobj(source, output, length=128 * 1024)
                    expect(sha256(product) == fingerprint, "artifact-file-digest-mismatch")
        except (zipfile.BadZipFile, KeyError, RuntimeError, NotImplementedError) as error:
            raise Rejected("invalid-zip-artifact") from error
