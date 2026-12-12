"""Explicit CPREN-131 cutover with independent admission and signed promotion."""

from contextlib import contextmanager
import argparse
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time

from .engine import atomic_json, fingerprints, timestamp
from .github import Policy
from .handoff import KEY, admit, verify
from .linux_lab import Assets, exchange, sync_directory, sync_tree, take_lock
from .promotion import authorize, signed_record, target_identity, trusted_key
from .release import (MAX_COMPRESSED, MAX_DESCRIPTOR, MAX_EXPANDED, Checkout, Rejected, expect,
                      read_object, require_sha, sha256, unpack)


class AWS:
    root = Path("/var/lib/cap-prenatal-deployments")
    policy_dir = Path("/etc/cap-prenatal-promoter")
    inbox = Path("/var/lib/cap-cicd-inspector")
    checkout = Path("/var/lib/cap-prenatal-deployments/checkout")
    frontend = Path("/srv/cap-prenatal/frontend/dist")
    backend = Path("/srv/cap-prenatal/backend/src")
    node = Path("/srv/cap-prenatal/runtime/node-v24.24.0-linux-x64/bin/node")
    service = "cap-prenatal-api.service"
    app_user = "cap-app"
    https = "https://prenatal.hercor-nexus.com"
    tls_resolve = "prenatal.hercor-nexus.com:443:127.0.0.1"
    direct_api = "http://127.0.0.1:3335/api/health"
    n8n_health = "http://127.0.0.1:5678/healthz"
    neighbours = ("pm2-ubuntu.service", "cap-prenatal-n8n.service", "postgresql@16-main.service")
    order = ("backend", "frontend")

    def __init__(self):
        expect(os.geteuid() == 0, "promoter-requires-admin")
        self.private(self.root, True)
        for name in ("releases", "archive", "staging", "logs", "consumed-promotions", "staging/admitted"):
            self.private(self.root / name, True)
        self.staging = self.root / "staging"
        self.admitted = self.staging / "admitted"
        self.state_file = self.root / "promotion-state.json"
        self.policy = self.policy_dir / "policy.json"
        self.roots = self.policy_dir / "trusted-root.json"
        self.signer = self.policy_dir / "authorization.pub.pem"

    def private(self, path, directory=False):
        expect(path.resolve(strict=True) == path, "promoter-unsafe-path")
        info = path.lstat()
        expect(info.st_uid == 0 and info.st_mode & 0o077 == 0
               and (stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
                    and info.st_nlink == 1), "promoter-unsafe-owner-or-mode")
        for ancestor in path.parents:
            self.public_path(ancestor)

    @staticmethod
    def public_path(path):
        info = path.lstat()
        expect(path.resolve(strict=True) == path and info.st_uid == 0 and info.st_mode & 0o022 == 0,
               "promoter-unprotected-live-ancestor")

    @contextmanager
    def locked(self):
        lock = self.root / "lock"
        self.private(lock)
        descriptor = os.open(lock, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(descriptor, "r+b") as stream:
            take_lock(stream)
            yield

    def check_enabled(self):
        expect(not os.path.lexists(self.root / "STOP"), "emergency-stop")
        expect(trusted_key(self.policy_dir / "READY").read_text().strip() == "CPREN-140-READY",
               "promoter-not-commissioned")

    def state(self):
        self.private(self.state_file)
        data = read_object(self.state_file)
        active = require_sha(data.get("active"))
        data.setdefault("cursor", active)
        require_sha(data["cursor"])
        recorded = data.setdefault("failures", [])
        expect(isinstance(recorded, list), "invalid-failure-history")
        for entry in recorded:
            expect(isinstance(entry, dict) and isinstance(entry.get("permit"), str)
                   and re.fullmatch(r"[0-9a-f]{32}", entry["permit"]), "invalid-failure-history")
            require_sha(entry.get("sha"))
        pending = data.get("pending")
        if pending is not None:
            expect(isinstance(pending, dict) and pending.get("old") == data["active"]
                   and pending.get("scope") in (["frontend"], ["backend"], ["backend", "frontend"])
                   and pending.get("phase") in ("cutover", "rollback-failed")
                   and isinstance(pending.get("permit"), str)
                   and re.fullmatch(r"[0-9a-f]{32}", pending["permit"]), "invalid-cutover-journal")
            require_sha(pending.get("new"))
        return data

    @staticmethod
    def run(command, *, maximum=MAX_COMPRESSED, seconds=15):
        result = subprocess.run(command, env={"PATH": "/usr/bin:/bin", "HOME": "/root",
                                              "LC_ALL": "C"}, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=seconds, check=False)
        expect(result.returncode == 0 and len(result.stdout) <= maximum, "promoter-probe-failed")
        return result.stdout

    def http(self, url, *, tls=False):
        command = ["/usr/bin/curl", "-q", "--silent", "--fail", "--max-time", "5", "--noproxy", "*",
                   "--max-filesize", str(MAX_COMPRESSED), "--write-out", "%{http_code}"]
        if tls:
            command.extend(("--resolve", self.tls_resolve))
        data = self.run([*command, "--", url])
        expect(data[-3:] == b"200", "promoter-http-unhealthy")
        return data[:-3]

    def restart_api(self):
        self.run(["/usr/bin/systemctl", "restart", self.service], seconds=30)

    def api_pid(self):
        pid = self.run(["/usr/bin/systemctl", "show", "--property=MainPID", "--value", self.service],
                       maximum=64).strip()
        expect(pid.isdigit() and int(pid) > 1, "inactive-cap-api")
        process = Path("/proc", pid.decode())
        arguments = (process / "cmdline").read_bytes().split(b"\x00")[:-1]
        expect(process.stat().st_uid == pwd.getpwnam(self.app_user).pw_uid
               and (process / "exe").resolve(strict=True) == self.node
               and (process / "cwd").resolve(strict=True) == self.backend.parent
               and arguments == [os.fsencode(self.node), b"--env-file=/run/credentials/"
                                 + self.service.encode() + b"/backend.env",
                                 os.fsencode(self.backend / "index.js")], "unexpected-cap-api-process")
        return int(pid)

    def neighbours_state(self):
        result = []
        self.http(self.n8n_health)
        for service in self.neighbours:
            identity = self.run(["/usr/bin/systemctl", "show", "--property=MainPID,InvocationID,ActiveState",
                                 service], maximum=4096).decode().splitlines()
            values = dict(field.split("=", 1) for field in identity)
            expect(values.get("ActiveState") == "active" and values.get("MainPID", "").isdigit()
                   and int(values["MainPID"]) > 1 and values.get("InvocationID"), "inactive-neighbour")
            result.append(values)
        return result

    def verify_runtime(self):
        for path in (self.frontend, self.backend, self.checkout, self.checkout / ".git", self.node):
            for component in (path, *path.parents):
                self.public_path(component)
        expect(self.node.is_file() and self.run([str(self.node), "--version"], maximum=100).strip() == b"v24.24.0",
               "missing-dedicated-node-runtime")
        expect(self.backend.stat().st_dev == self.frontend.stat().st_dev == self.staging.stat().st_dev
               == self.root.stat().st_dev, "promoter-filesystems-differ")
        dependencies = self.backend.parent / "node_modules"
        self.public_path(dependencies)
        for path in dependencies.rglob("*"):
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode):
                target = path.resolve(strict=True)
                expect(info.st_uid == 0 and target.is_relative_to(dependencies),
                       "unsafe-dependency-link")
                self.public_path(target)
            else:
                self.public_path(path)
                expect(stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink == 1),
                       "unsafe-dependency-entry")

    def live_files(self):
        result = {}
        for source, name in ((self.frontend, "frontend"), (self.backend, "backend/src")):
            self.public_path(source)
            for path in source.rglob("*"):
                self.public_path(path)
                info = path.lstat()
                if not stat.S_ISDIR(info.st_mode):
                    expect(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, "unexpected-live-file")
                    result[name + "/" + path.relative_to(source).as_posix()] = sha256(path)
        for name in ("package.json", "package-lock.json"):
            path = self.backend.parent / name
            self.public_path(path)
            result["backend/" + name] = sha256(path)
        return result

    def release(self, sha):
        package = self.root / "releases" / require_sha(sha)
        self.private(package, True)
        record = read_object(package / "release.json")
        expect(record.get("schema") == 1 and record.get("sha") == sha and
               record.get("files") == fingerprints(package), "stable-package-digest-mismatch")
        return package, record["files"]

    def check_live(self, expected, *, previous_pid=None, restarted=False):
        expect(self.live_files() == expected, "live-state-digest-mismatch")
        html = self.http(self.https + "/", tls=True)
        expect(hashlib.sha256(html).hexdigest() == expected.get("frontend/index.html"), "served-index-mismatch")
        assets = Assets()
        assets.feed(html.decode("utf-8"))
        expect(assets.files, "served-assets-missing")
        for asset in sorted(assets.files):
            served = self.http(self.https + "/" + asset, tls=True)
            expect(hashlib.sha256(served).hexdigest() == expected.get("frontend/" + asset), "served-asset-mismatch")
        for _ in range(12):
            try:
                pid = self.api_pid()
                expect(previous_pid is None or (pid != previous_pid) == restarted, "unexpected-cap-api-pid")
                for payload in (self.http(self.direct_api), self.http(self.https + "/api/health", tls=True)):
                    health = json.loads(payload)
                    expect(isinstance(health, dict) and health.get("status") == "ok", "unhealthy-cap-api")
                return pid
            except (Rejected, OSError, ValueError, subprocess.TimeoutExpired):
                time.sleep(0.5)
        raise Rejected("unhealthy-cap-api")

    def publish_release(self, staged, target):
        destination = self.root / "releases" / target
        if os.path.lexists(destination):
            existing, expected = self.release(target)
            expect(expected == fingerprints(staged), "existing-release-does-not-match")
            return existing, expected
        staged.chmod(0o700)
        atomic_json(staged / "release.json", {"schema": 1, "sha": target,
                                              "files": fingerprints(staged), "recorded_at": timestamp()})
        sync_tree(staged)
        staged.rename(destination)
        sync_directory(destination.parent)
        return self.release(target)

    def swap(self, package, scope, *, rollback=False):
        with tempfile.TemporaryDirectory(prefix="exchange-", dir=self.staging) as temp:
            work = Path(temp)
            for part in (reversed(self.order) if rollback else self.order):
                if part in scope:
                    live = self.backend if part == "backend" else self.frontend
                    candidate = package / ("backend/src" if part == "backend" else "frontend")
                    donor = work / part
                    shutil.copytree(candidate, donor)
                    for item in (donor, *donor.rglob("*")):
                        item.chmod(0o755 if item.is_dir() else 0o644)
                    sync_tree(donor)
                    exchange(live, donor)
                    sync_directory(live.parent)
                    sync_directory(work)

    @staticmethod
    def check_candidate(state, sha):
        expect(not any(entry["sha"] == sha and "clearance" not in entry
                       for entry in state["failures"]), "failed-sha-blocked")

    @staticmethod
    def check_backend(before, candidate):
        for name in ("backend/package.json", "backend/package-lock.json"):
            expect(candidate.get(name) == before[name], "dependency-change-requires-manual-review")
        prefixes = ("backend/src/db/", "backend/src/config/")
        expected = {name: digest for name, digest in before.items() if name.startswith(prefixes)}
        actual = {name: digest for name, digest in candidate.items() if name.startswith(prefixes)}
        expect(actual == expected, "schema-or-configuration-requires-manual-review")

    def administrative_change(self, action, state):
        expect(os.path.lexists(self.root / "STOP"), "administrative-change-requires-stop")
        expect(state["pending"] is None, "global-recovery-required")
        identity = self.policy_dir / action
        permit, signature = identity.with_suffix(".json"), identity.with_suffix(".sig")
        self.private(permit)
        self.private(signature)
        if action == "reconcile-infrastructure":
            record = signed_record(permit, signature, self.signer, payload_limit=MAX_DESCRIPTOR)
        else:
            record = signed_record(permit, signature, self.signer)
        policy = Policy.read(read_object(trusted_key(self.policy)))
        common = {"schema": 1, "operation": action, "destination": target_identity(self.root),
                  "repository": policy.repository}
        evidence = record.get("evidence")
        expect(all(record.get(key) == value for key, value in common.items())
               and isinstance(evidence, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,127}", evidence),
               "invalid-administrative-authorization")
        if action == "reconcile-infrastructure":
            fields = {"active", "cursor", "target", "workflow_blob", "changes"}
            expect(set(record) == set(common) | fields | {"evidence"}
                   and record["active"] == state["active"] and record["cursor"] == state["cursor"]
                   and record["workflow_blob"] == policy.workflow_blob, "infrastructure-review-state-mismatch")
            target = require_sha(record["target"])
            self.verify_runtime()
            checkout = Checkout(self.checkout)
            checkout.verify_target(target, policy.repository, policy.workflow_blob)
            expect(state["cursor"] != target and checkout.ancestor(state["cursor"], target),
                   "obsolete-or-divergent-target")
            checkout.reviewed_infrastructure(state["active"], target)
            expected = checkout.reviewed_infrastructure(state["cursor"], target)
            expect(expected and record["changes"] == expected, "infrastructure-review-diff-mismatch")
            _, files = self.release(state["active"])
            self.check_live(files)
            state["cursor"] = target
            audit_id = target
        else:
            expect(set(record) == set(common) | {"sha", "failed_permit", "evidence"},
                   "invalid-administrative-authorization")
            sha = require_sha(record["sha"])
            entry = next((row for row in state["failures"] if row["sha"] == sha
                          and row["permit"] == record["failed_permit"] and "clearance" not in row), None)
            expect(entry is not None, "failure-not-open")
            entry["clearance"] = {"evidence": evidence, "recorded_at": timestamp()}
            audit_id = entry["permit"]
        atomic_json(self.root / "logs" / f"{action}-{audit_id}.json",
                    {"authorization": record, "recorded_at": timestamp()})
        atomic_json(self.state_file, state)
        return {"status": action + "-recorded", "active": state["active"], "cursor": state["cursor"]}

    def restore(self, state):
        pending = state["pending"]
        expect(pending["phase"] == "cutover", "global-manual-reconciliation-required")
        if not any(entry["permit"] == pending["permit"] for entry in state["failures"]):
            state["failures"].append({"sha": pending["new"], "permit": pending["permit"],
                                      "recorded_at": timestamp()})
            atomic_json(self.state_file, state)
        try:
            self.verify_runtime()
            neighbours = self.neighbours_state()
            package, expected = self.release(pending["old"])
            self.swap(package, pending["scope"], rollback=True)
            if "backend" in pending["scope"]:
                self.restart_api()
            self.check_live(expected)
            expect(self.neighbours_state() == neighbours, "rollback-neighbour-state-changed")
        except (Rejected, OSError, ValueError, subprocess.TimeoutExpired) as error:
            pending["phase"] = "rollback-failed"
            atomic_json(self.state_file, state)
            return {"status": "rollback-failed", "reason": getattr(error, "reason", "recovery-io-error")}
        outcome = {"status": "rollback-verified", "active": state["active"]}
        atomic_json(self.root / "logs" / (pending["permit"] + "-recovery.json"),
                    {"pending": pending, "outcome": outcome, "recorded_at": timestamp()})
        state["pending"] = None
        atomic_json(self.state_file, state)
        return outcome

    def initialize(self):
        expect(os.path.lexists(self.root / "STOP") and not os.path.lexists(self.state_file),
               "baseline-requires-stop-and-empty-state")
        approval = read_object(trusted_key(self.policy_dir / "initial-state.json"))
        sha = require_sha(approval.get("sha"))
        self.verify_runtime()
        observed = self.live_files()
        expect(approval.get("files") == observed, "baseline-requires-independently-verified-files")
        self.check_live(observed)
        self.neighbours_state()
        with tempfile.TemporaryDirectory(prefix="baseline-", dir=self.staging) as temp:
            build = Path(temp) / "release"
            (build / "backend").mkdir(parents=True)
            shutil.copytree(self.backend, build / "backend/src")
            shutil.copytree(self.frontend, build / "frontend")
            for name in ("package.json", "package-lock.json"):
                shutil.copy2(self.backend.parent / name, build / "backend" / name)
            expect(fingerprints(build) == observed and self.live_files() == observed,
                   "baseline-state-changed")
            self.publish_release(build, sha)
        atomic_json(self.state_file, {"active": sha, "cursor": sha, "pending": None, "failures": []})
        return {"status": "baseline-recorded", "active": sha}

    def operate(self, action, candidate=None):
        with self.locked():
            expect(not os.path.lexists(self.root / "maintenance.pending"), "administrative-maintenance-pending")
            if action == "initialize":
                return self.initialize()
            if action == "recover":
                state = self.state()
                expect(state["pending"] is not None, "no-cutover-to-recover")
                return self.restore(state)
            if action in ("reconcile-infrastructure", "clear-failure"):
                return self.administrative_change(action, self.state())
            self.check_enabled()
            state = self.state()
            expect(state["pending"] is None, "global-recovery-required")
            if action == "admit":
                admit(self.inbox, self.admitted, candidate, pwd.getpwnam("cap-inspect").pw_uid,
                      self.policy, self.roots)
                return {"status": "admitted", "candidate": candidate}
            self.verify_runtime()
            receipt = self.admitted / candidate
            self.private(receipt, True)
            approved, archive = verify(receipt, candidate, Policy.read(read_object(trusted_key(self.policy))), self.roots)
            old = state["active"]
            self.check_candidate(state, approved.sha)
            scope, holds = Checkout(self.checkout).changes(old, state["cursor"], approved,
                                                           reconcile_infrastructure=True)
            expect(not holds and bool(scope), "cutover-requires-manual-review")
            old_package, expected = self.release(old)
            baseline = hashlib.sha256(json.dumps(expected, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
            permit_dir = self.policy_dir / "permits"
            self.private(permit_dir, True)
            authorization = authorize(self.root, permit_dir / (candidate + ".json"),
                                      permit_dir / (candidate + ".sig"), self.signer, approved, archive,
                                      receipt / "envelope.zip", previous=old, previous_digest=baseline, scope=scope)
            initial_pid = self.check_live(expected)
            neighbours = self.neighbours_state()
            expect(shutil.disk_usage(self.root).free >= 4 * MAX_EXPANDED + 512 * 1024 * 1024,
                   "insufficient-cutover-space")
            with tempfile.TemporaryDirectory(prefix="prepare-", dir=self.staging) as temp:
                build = Path(temp) / "release"
                build.mkdir()
                unpack(archive, approved, build, scope, mode="release-candidate")
                for part in set(self.order) - set(scope):
                    shutil.copytree(old_package / part, build / part)
                if "backend" in scope:
                    self.check_backend(expected, fingerprints(build))
                package, proposed = self.publish_release(build, approved.sha)
            self.check_enabled()
            expect(self.live_files() == expected and self.api_pid() == initial_pid
                   and self.neighbours_state() == neighbours, "prior-state-changed")
            authorization.consume()
            state["pending"] = {"old": old, "new": approved.sha, "scope": scope, "phase": "cutover",
                                "permit": authorization.permit_id, "api_pid": initial_pid, "neighbours": neighbours}
            journal = self.root / "logs" / (authorization.permit_id + ".json")
            atomic_json(journal, state["pending"])
            atomic_json(self.state_file, state)
            try:
                self.swap(package, scope)
                if "backend" in scope:
                    self.restart_api()
                pid = self.check_live(proposed, previous_pid=initial_pid, restarted="backend" in scope)
                expect(self.neighbours_state() == neighbours, "cutover-neighbour-state-changed")
            except (Rejected, OSError, ValueError, subprocess.TimeoutExpired) as error:
                outcome = self.restore(state)
                outcome["cutover_error"] = getattr(error, "reason", "cutover-io-error")
            else:
                state.update(active=approved.sha, cursor=approved.sha, pending=None)
                atomic_json(self.state_file, state)
                outcome = {"status": "promoted", "active": approved.sha, "api_pid": pid}
            atomic_json(journal, {"old": old, "target": approved.sha, "scope": scope,
                                  "outcome": outcome, "recorded_at": timestamp()})
            return outcome


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("initialize", "admit", "promote", "recover",
                                            "reconcile-infrastructure", "clear-failure"))
    parser.add_argument("candidate", nargs="?")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        expect((args.candidate is None if args.action not in ("admit", "promote") else
                args.candidate is not None and KEY.fullmatch(args.candidate)), "invalid-candidate-key")
        result = AWS().operate(args.action, args.candidate)
        print(json.dumps(result))
        return 0 if result["status"] in ("baseline-recorded", "admitted", "promoted", "rollback-verified",
                                         "reconcile-infrastructure-recorded", "clear-failure-recorded") else 2
    except (Rejected, OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        print(json.dumps({"status": "rejected", "reason": getattr(error, "reason", "promoter-local-error")}),
              file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
