"""Outbound GitHub inspection and explicit staging, with no publication entry point."""

import argparse
import json
import os
from pathlib import Path
import sys
import tempfile

from .engine import atomic_json, timestamp
from .github import GitHub, Policy, attest
from .release import Rejected, expect, read_object, require_sha


CUSTODY = Path("/var/lib/cap-cicd-inspector")
STOP = Path("/etc/cap-cicd-inspector/STOP")


def trusted_policy(path):
    path = Path(path)
    expect(path.is_file() and path.resolve() == path and path.stat().st_uid == 0
           and path.stat().st_mode & 0o022 == 0, "untrusted-inspector-policy-file")
    return Policy.read(read_object(path))


def systemd_read_token():
    directory = Path(os.environ.get("CREDENTIALS_DIRECTORY", ""))
    path = directory / "github-read-token"
    expect(directory.is_absolute() and path.resolve() == path and path.is_file()
           and path.stat().st_mode & 0o022 == 0 and 0 < path.stat().st_size <= 4096,
           "unavailable-systemd-read-credential")
    token = path.read_text(encoding="utf-8").strip()
    expect(token and all(c.isascii() and (c.isalnum() or c == "_") for c in token),
           "invalid-systemd-read-credential")
    return token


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
                archive = github.download(candidate, temp)
                proof = attest(policy, candidate, archive, token)
                atomic_json(temp / "inspection.json", {"verified_at": timestamp(), **vars(proof)})
                expect(not STOP.exists() and not STOP.is_symlink(), "emergency-stop")
                staged = CUSTODY / f"{proof.sha}-{proof.run_id}-{proof.attempt}"
                expect(not staged.exists() and not staged.is_symlink(), "candidate-already-staged")
                inbox = temp / "payload"
                inbox.mkdir(mode=0o700)
                archive.rename(inbox / archive.name)
                (temp / "inspection.json").rename(inbox / "inspection.json")
                inbox.rename(staged)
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
