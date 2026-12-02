"""Publish attested CAP artifacts only in the reserved Ubuntu probe site."""

import argparse
from dataclasses import asdict
import json
from pathlib import Path
import time

from .agent import STOP, lab_material, trusted_policy
from .github import LAB_BRANCH, GitHub, attest
from .linux_lab import ROOT, LinuxLab, http
from .release import Approval, Checkout, Rejected, expect, read_object, require_sha, unpack


BASELINE = "9aabeae24e78c428395f7e7839255ba568e62f53"
BASELINE_DIGEST = "959329b28fe3bf14fd47b6821b8ca33ec40ab4dc555256b0c63a213594270720"


class ProbeCheckout(Checkout):
    def __init__(self, path, policy):
        super().__init__(path)
        self.policy = policy

    def changes(self, active, cursor, approved):
        policy = self.policy
        target = require_sha(approved.sha)
        expect(policy.branch == LAB_BRANCH and approved.source_ref == policy.ref
               and approved.repository == policy.repository
               and approved.workflow_blob == policy.workflow_blob, "probe-approval-mismatch")
        origin = self.git("config", "--local", "--get", "remote.origin.url").stdout.decode().strip()
        url = f"https://github.com/{policy.repository}"
        expect(origin in (url, url + ".git"), "checkout-origin-mismatch")
        tip = self.git("rev-parse", f"refs/remotes/origin/{LAB_BRANCH}").stdout.decode().strip()
        expect(target == require_sha(tip) and self.ancestor(active, cursor)
               and self.ancestor(cursor, target) and self.ancestor(BASELINE, active),
               "obsolete-or-divergent-probe")
        expect(not self.git("status", "--porcelain", "--untracked-files=all").stdout,
               "checkout-not-clean")
        blob = self.git("rev-parse", f"{target}:{policy.workflow_path}").stdout.decode().strip()
        expect(blob == policy.workflow_blob, "workflow-blob-mismatch")
        delta = self.git("diff", "--no-ext-diff", "--no-renames", "--name-only", "-z",
                         BASELINE, target, "--").stdout.decode("utf-8").split("\0")
        expect(all(not path or path == policy.workflow_path or
                   path.startswith(("docs/", "operations/deployment/")) for path in delta),
               "probe-application-source-changed")
        # The probe intentionally exchanges the real package even when only
        # deployment tooling changed. The regular main planner has no exception.
        return ["backend", "frontend"], []


class RemoteProbe(LinuxLab):
    root = ROOT / "probe"
    app = "cap-cicd-probe-api"
    origin = "http://127.0.0.1:8087"

    def __init__(self, fail_target=None):
        super().__init__()
        self.fail_target = fail_target

    def stopped(self):
        return super().stopped() or STOP.exists() or STOP.is_symlink()

    def verify_api(self, package):
        for _ in range(12):
            try:
                self.pm2_identity()
                response = json.loads(http("/api/health", self.origin))
                expect(response.get("status") == "ok" and response.get("sistema") ==
                       "CAP El Chal - Expedientes Prenatales", "probe-api-unhealthy")
                http("/api/usuarios", self.origin, status=401)
                return
            except (Rejected, ValueError):
                time.sleep(0.5)
        raise Rejected("probe-api-unhealthy")

    def verify_live(self, sha):
        super().verify_live(sha)
        if sha == self.fail_target:
            http("/assets/__cpren140-injected-absent__.js", self.origin, status=404)
            raise Rejected("probe-injected-postpublication-http-404")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("extract-baseline", "bootstrap", "publish", "verify"))
    parser.add_argument("--source", type=Path)
    parser.add_argument("--policy", type=Path)
    parser.add_argument("--material", type=Path)
    parser.add_argument("--inbox", type=Path)
    parser.add_argument("--run", type=int)
    parser.add_argument("--sha")
    parser.add_argument("--inject-failure", action="store_true")
    args = parser.parse_args()
    try:
        lab = RemoteProbe(require_sha(args.sha) if args.inject_failure else None)
        if args.action == "extract-baseline":
            expect(not lab.state_file.exists(), "lab-already-initialized")
            unpack(args.source, Approval(BASELINE, "baseline", BASELINE, 0, 0, 0, BASELINE_DIGEST),
                   lab.live, ("backend", "frontend"), mode="release-candidate")
            result = {"status": "baseline-extracted", "sha": BASELINE}
        elif args.action == "bootstrap":
            lab.bootstrap(BASELINE)
            result = {"status": "baseline-verified", "sha": BASELINE}
        elif args.action == "verify":
            state = lab.state()
            lab.verify_live(state["active"])
            result = {"status": "manifest-and-http-verified", "state": state, "pid": lab.pm2_identity()}
        else:
            sha = require_sha(args.sha)
            policy = trusted_policy(args.policy)
            _, root = lab_material(args.material, policy)
            gh = GitHub(policy)
            expect(args.run in gh.discover(), "github-run-not-in-discovery")
            candidate = gh.inspect(args.run, sha)
            archive = args.inbox / f"cap-{sha}.zip"
            previous = read_object(args.inbox / "inspection.json")
            proof = attest(policy, candidate, archive, bundle=args.inbox / "bundle.jsonl", trusted_root=root)
            expect(all(previous.get(key) == value for key, value in asdict(proof).items()),
                   "probe-custody-proof-mismatch")
            result = lab.publish(ProbeCheckout(args.source, policy), proof, archive)
        print(json.dumps(result))
        return 0
    except (Rejected, OSError, ValueError) as error:
        print(json.dumps({"status": "rejected", "reason": getattr(error, "reason", "probe-io-error")}))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
