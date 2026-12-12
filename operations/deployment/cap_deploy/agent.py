"""Outbound GitHub inspection and explicit staging, with no publication entry point."""

import argparse
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile

from .engine import atomic_json, timestamp
from .github import GitHub, Policy, attest, valid_bearer_token
from .release import Rejected, expect, read_object, require_sha


CUSTODY = Path("/var/lib/cap-cicd-inspector")
STOP = Path("/etc/cap-cicd-inspector/STOP")
READY = STOP.with_name("READY")
MAX_CREDENTIAL_BYTES = 4096


def trusted_policy(path):
    path = Path(path)
    expect(path.is_file() and path.resolve() == path and path.stat().st_uid == 0
           and path.stat().st_mode & 0o022 == 0, "untrusted-inspector-policy-file")
    return Policy.read(read_object(path))


def systemd_read_token():
    directory = Path(os.environ.get("CREDENTIALS_DIRECTORY", ""))
    path = directory / "github-read-token"
    unavailable = "unavailable-systemd-read-credential"
    try:
        expect(directory.is_absolute() and directory.resolve(strict=True) == directory, unavailable)
        # Validate the opened file and reject symlinks and pipes without blocking.
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            # systemd can expose a root-owned LoadCredential file with mode 0440.
            trusted_group = not (info.st_mode & 0o040) or info.st_uid == info.st_gid == 0
            expect(stat.S_ISREG(info.st_mode) and info.st_mode & 0o037 == 0 and trusted_group
                   and 0 < info.st_size <= MAX_CREDENTIAL_BYTES, unavailable)
            payload = stream.read(MAX_CREDENTIAL_BYTES + 1)
            expect(0 < len(payload) <= MAX_CREDENTIAL_BYTES, unavailable)
    except (OSError, RuntimeError):
        raise Rejected(unavailable) from None
    token = payload.removesuffix(b"\n").decode("ascii", errors="replace")
    expect(valid_bearer_token(token), "invalid-systemd-read-credential")
    return token


def download_bundle(repository, archive, token, directory):
    env = {key: value for key, value in os.environ.items()
           if not key.upper().startswith(("GH_", "GITHUB_"))}
    env.update(GH_HOST="github.com", GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1")
    if token:
        env["GH_TOKEN"] = token
    try:
        result = subprocess.run(["gh", "attestation", "download", str(archive), "--repo", repository],
                                cwd=directory, env=env, capture_output=True, timeout=45, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise Rejected("github-bundle-download-unavailable") from None
    files = list(directory.glob("*.jsonl"))
    expect(result.returncode == 0 and len(files) == 1 and files[0].is_file()
           and files[0].stat().st_size <= 2 * 1024 * 1024, "github-bundle-download-rejected")
    return files[0]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--policy", type=Path, required=True)
    parser.add_argument("--sha", help="Inspect only this exact approved SHA")
    parser.add_argument("--stage-run", type=int, help="Explicitly stage a matching GitHub run")
    parser.add_argument("--production-read-only", action="store_true",
                        help="Require a main policy and a systemd read credential")
    args = parser.parse_args(argv)
    try:
        if STOP.exists() or STOP.is_symlink():
            print(json.dumps({"status": "emergency-stop"}))
            return 0
        expect(os.name == "posix" and os.getuid() != 0, "inspector-requires-unprivileged-linux")
        policy = trusted_policy(args.policy)
        if args.production_read_only:
            expect(READY.is_file() and READY.resolve() == READY and READY.stat().st_uid == 0
                   and READY.stat().st_mode & 0o022 == 0, "inspector-not-commissioned")
            token = systemd_read_token()
        else:
            token = os.environ.get("CAP_GITHUB_READ_TOKEN")
        github = GitHub(policy, token)
        run_ids = github.discover()
        if args.stage_run is not None:
            expected = require_sha(args.sha)
            expect(args.stage_run in run_ids, "github-run-not-in-discovery")
            candidate = github.inspect(args.stage_run, expected)
            expect(CUSTODY.is_dir() and CUSTODY.resolve() == CUSTODY
                   and CUSTODY.stat().st_uid == os.getuid(), "invalid-inspector-spool")
            with tempfile.TemporaryDirectory(prefix="candidate-", dir=CUSTODY) as work:
                temp = Path(work)
                archive = github.download(candidate, temp, retain_envelope=True)
                proof = attest(policy, candidate, archive, token)
                bundle = download_bundle(policy.repository, archive, token, temp)
                atomic_json(temp / "inspection.json", {
                    "schema": 2, "verified_at": timestamp(), "envelope_sha256": candidate.envelope_digest,
                    **vars(proof),
                })
                expect(not STOP.exists() and not STOP.is_symlink(), "emergency-stop")
                staged = CUSTODY / f"{proof.sha}-{proof.run_id}-{proof.attempt}"
                expect(not staged.exists() and not staged.is_symlink(), "candidate-already-staged")
                inbox = temp / "payload"
                inbox.mkdir(mode=0o700)
                archive.rename(inbox / archive.name)
                (temp / "inspection.json").rename(inbox / "inspection.json")
                (temp / "envelope.zip").rename(inbox / "envelope.zip")
                bundle.rename(inbox / "bundle.jsonl")
                for item in inbox.iterdir():
                    item.chmod(0o600)
                    with item.open("rb") as contents:
                        os.fsync(contents.fileno())
                for path in (inbox, CUSTODY):
                    fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW)
                    try:
                        if path == CUSTODY:
                            inbox.rename(staged)
                        os.fsync(fd)
                    finally:
                        os.close(fd)
            print(json.dumps({"status": "verified-staged", "sha": candidate.sha,
                              "run": candidate.run_id, "attempt": candidate.attempt}))
            return 0
        candidates = []
        rejected = {}
        for run in run_ids:
            try:
                item = github.inspect(run, args.sha)
                candidates.append({"sha": item.sha, "run": item.run_id, "attempt": item.attempt})
            except Rejected as error:
                if error.reason == "github-unavailable":
                    raise
                rejected[error.reason] = rejected.get(error.reason, 0) + 1
        print(json.dumps({"status": "inspected", "candidates": candidates, "rejected": rejected}))
        return 0
    except (Rejected, OSError, ValueError) as error:
        print(json.dumps({"status": "rejected", "reason": getattr(error, "reason", "inspector-local-error")}),
              file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
