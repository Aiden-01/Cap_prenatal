"""Outbound GitHub inspection and explicit staging, with no publication entry point."""

import argparse
import json
import os
from pathlib import Path
import sys
import tempfile

from .engine import atomic_json, timestamp
from .github import LAB_BRANCH, GitHub, Policy, attest
from .release import Rejected, expect, read_object, require_sha


CUSTODY = Path("/var/lib/cap-cicd-inspector")
STOP = Path("/etc/cap-cicd-inspector/STOP")


def trusted_file(path):
    path = Path(path)
    expect(path.is_file() and path.resolve() == path and path.stat().st_uid == 0
           and path.stat().st_mode & 0o022 == 0, "untrusted-inspector-policy-file")
    return path


def trusted_policy(path):
    path = trusted_file(path)
    raw = read_object(path)
    if raw.get("branch", "main") == "main":
        return Policy.read(raw)
    boundary = Path("/etc/cap-cicd-lab")
    expect(os.uname().nodename == "cpren140-lab" and boundary.is_file()
           and not boundary.is_symlink() and boundary.stat().st_uid == 0
           and boundary.stat().st_mode & 0o222 == 0
           and boundary.read_text().strip() == "CPREN-140-ISOLATED-UBUNTU", "lab-branch-outside-cpren-lab")
    return Policy.read(raw, allow_lab_probe=True)


def lab_material(path, policy):
    expect(policy.branch == LAB_BRANCH and path.parent == Path("/etc/cap-cicd-inspector")
           and path.is_dir() and path.resolve() == path and path.stat().st_uid == 0
           and path.stat().st_mode & 0o022 == 0, "untrusted-lab-material")
    return [trusted_file(path / name) for name in ("grant", "trusted-root.jsonl")]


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


def production_token(policy, lab_inputs):
    expect(policy.branch == "main" and not lab_inputs, "production-main-policy-required")
    return systemd_read_token()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--policy", type=Path, required=True)
    parser.add_argument("--sha", help="Inspect only this exact approved SHA")
    parser.add_argument("--stage-run", type=int, help="Explicitly stage a matching GitHub run")
    parser.add_argument("--lab-material", type=Path, help="Lab-only download grant and offline verification inputs")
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
            token = production_token(policy, args.lab_material)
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
                if args.lab_material:
                    grant, root = lab_material(args.lab_material, policy)
                    archive = github.download(candidate, temp, grant=grant.read_text().strip())
                    bundle = github.public_bundle(archive, temp / "bundle.jsonl")
                    proof = attest(policy, candidate, archive, bundle=bundle, trusted_root=root)
                else:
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
                if args.lab_material:
                    bundle.rename(inbox / "bundle.jsonl")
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
