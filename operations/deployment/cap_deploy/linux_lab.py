"""Native publication adapter restricted to the dedicated CAP Ubuntu lab."""

import ctypes
import fcntl
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import build_opener

from .engine import atomic_json, fingerprints, timestamp
from .github import NoRedirect
from .promotion import authorize
from .release import COMPONENTS, MAX_COMPRESSED, Rejected, expect, read_object, require_sha, unpack


ROOT = Path("/var/lib/cap-cicd-lab")
SENTINEL = Path("/etc/cap-cicd-lab")
PM2 = Path("/opt/cpren-node/bin/pm2")
APP = "cap-cicd-lab-api"
ORIGIN = "http://127.0.0.1:8086"
ORDER = ("backend", "frontend")


def assert_lab():
    expect(os.name == "posix" and os.uname().sysname == "Linux"
           and os.uname().nodename == "cpren140-lab" and os.getuid() != 0,
           "not-the-unprivileged-cpren-lab")
    expect(SENTINEL.is_file() and not SENTINEL.is_symlink() and SENTINEL.stat().st_uid == 0
           and SENTINEL.stat().st_mode & 0o222 == 0
           and SENTINEL.read_text().strip() == "CPREN-140-ISOLATED-UBUNTU"
           and ROOT.is_dir() and ROOT.resolve() == ROOT and ROOT.stat().st_uid == os.getuid(),
           "invalid-cpren-lab-boundary")


def exchange(left, right):
    expect(left.is_dir() and right.is_dir() and left.resolve() == left and right.resolve() == right
           and left != right and left.stat().st_dev == right.stat().st_dev, "invalid-exchange-paths")
    libc = ctypes.CDLL(None, use_errno=True)
    function = libc.renameat2
    function.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    function.restype = ctypes.c_int
    if function(-100, os.fsencode(left), -100, os.fsencode(right), 2):
        raise OSError(ctypes.get_errno(), "renameat2(RENAME_EXCHANGE)")
    for path in {left.parent, right.parent}:
        sync_directory(path)


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def sync_tree(directory):
    for path, _, files in os.walk(directory, topdown=False):
        for name in files:
            with (Path(path) / name).open("rb") as data:
                os.fsync(data.fileno())
        sync_directory(path)


def http(path, origin=ORIGIN, status=200):
    expect(path.startswith("/") and not path.startswith("//"), "invalid-lab-health-path")
    try:
        with build_opener(NoRedirect).open(origin + path, timeout=5) as response:
            expect(response.geturl() == origin + path and response.status == status, "lab-http-unhealthy")
            data = response.read(MAX_COMPRESSED + 1)
            expect(len(data) <= MAX_COMPRESSED, "lab-response-too-large")
            return data
    except HTTPError as error:
        with error:
            expect(error.geturl() == origin + path and error.code == status, "lab-http-unhealthy")
        return b""
    except (OSError, TimeoutError, URLError):
        raise Rejected("lab-http-unhealthy") from None


class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.files = set()

    def handle_starttag(self, tag, attributes):
        values = dict(attributes)
        path = values.get("src") if tag == "script" else values.get("href") if tag == "link" else None
        if path:
            url = urlsplit(path)
            if not url.scheme and not url.netloc and url.path.startswith("/assets/"):
                self.files.add(url.path.removeprefix("/"))


class LinuxLab:
    root = ROOT
    app = APP
    origin = ORIGIN

    def __init__(self):
        assert_lab()
        expect(self.root == ROOT and self.root.resolve() == self.root
               and self.root.is_dir() and self.root.stat().st_uid == os.getuid()
               and self.root.stat().st_dev == ROOT.stat().st_dev, "invalid-lab-root")
        self.live = self.root / "live"
        self.releases = self.root / "releases"
        self.staging = self.root / "staging"
        self.logs = self.root / "logs"
        for path in (self.live, self.releases, self.staging, self.logs, self.root / "archive"):
            expect(path.is_dir() and path.resolve() == path and path.stat().st_dev == ROOT.stat().st_dev,
                   "invalid-lab-layout")
        self.state_file = self.root / "state.json"

    def state(self):
        data = read_object(self.state_file)
        require_sha(data.get("active"))
        require_sha(data.get("cursor"))
        expect(isinstance(data.get("failed"), list) and isinstance(data.get("stable"), list),
               "invalid-lab-state")
        for sha in data["failed"] + data["stable"]:
            require_sha(sha)
        pending = data.get("pending")
        if pending is not None:
            expect(isinstance(pending, dict) and pending.get("old") == data["active"]
                   and pending.get("phase") in ("preparing", "cutover", "rollback-failed")
                   and pending.get("parts") in (["frontend"], ["backend"], ["backend", "frontend"]),
                   "invalid-lab-journal")
            require_sha(pending.get("new"))
        return data

    def stopped(self):
        path = self.root / "STOP"
        return path.exists() or path.is_symlink()

    def pm2(self, *args):
        env = {**os.environ, "PM2_HOME": str(self.root / "pm2"), "PATH": "/opt/cpren-node/bin:/usr/bin:/bin"}
        try:
            result = subprocess.run([str(PM2), *args], env=env,
                                    capture_output=True, timeout=20, check=False)
        except (OSError, subprocess.TimeoutExpired):
            raise Rejected("lab-pm2-unavailable") from None
        expect(result.returncode == 0, "lab-pm2-failed")
        return result.stdout

    def pm2_identity(self, online=True):
        processes = [app for app in json.loads(self.pm2("jlist")) if app.get("name") == self.app]
        expect(len(processes) == 1, "lab-pm2-identity-mismatch")
        data = processes[0]["pm2_env"]
        expect(data.get("pm_cwd") == str(self.live / "backend") and
               data.get("pm_exec_path") == str(self.live / "backend/src/index.js") and
               (not online or data.get("status") == "online"), "lab-pm2-identity-mismatch")
        return processes[0].get("pid")

    def restart_api(self):
        self.pm2_identity(online=False)
        self.pm2("restart", self.app)

    def verify_release(self, sha):
        package = self.releases / require_sha(sha)
        expect(package.is_dir() and package.resolve() == package, "lab-backup-missing")
        metadata = read_object(package / "release.json")
        expect(metadata.get("sha") == sha and metadata.get("files") == fingerprints(package),
               "lab-backup-manifest-mismatch")
        return metadata["files"]

    def verify_api(self, package):
        last = None
        for _ in range(12):
            try:
                self.pm2_identity()
                service = read_object(package / "backend/src/lab-service.json")
                response = json.loads(http("/api/health", self.origin))
                expect(response.get("status") == "ok" and response.get("fixture") == service.get("fixture")
                       and response.get("database") == "ok", "lab-api-version-or-database-mismatch")
                return
            except (Rejected, ValueError) as error:
                last = error
                time.sleep(0.5)
        raise Rejected(getattr(last, "reason", "lab-api-invalid")) from last

    def verify_live(self, sha):
        expected = self.verify_release(sha)
        expect(fingerprints(self.live) == expected, "lab-live-manifest-mismatch")
        html = http("/", self.origin).decode("utf-8")
        expect(hashlib.sha256(html.encode()).hexdigest() == expected.get("frontend/index.html"),
               "lab-served-index-mismatch")
        assets = Assets()
        assets.feed(html)
        for name in sorted(assets.files):
            contents = http("/" + name, self.origin)
            expect(hashlib.sha256(contents).hexdigest() == expected.get("frontend/" + name),
                   "lab-served-asset-mismatch")
        self.verify_api(self.releases / sha)

    def snapshot(self, source, sha):
        package = self.releases / require_sha(sha)
        expect(not package.exists() and not package.is_symlink(), "lab-release-already-exists")
        with tempfile.TemporaryDirectory(prefix="snapshot-", dir=self.staging) as work:
            candidate = Path(work) / "package"
            candidate.mkdir()
            for part in COMPONENTS:
                shutil.copytree(source / part, candidate / part)
            atomic_json(candidate / "release.json", {"sha": sha, "files": fingerprints(candidate),
                                                   "verified_at": timestamp()})
            sync_tree(candidate)
            candidate.rename(package)
            sync_directory(self.releases)
        self.verify_release(sha)

    def bootstrap(self, sha):
        require_sha(sha)
        expect(not self.state_file.exists(), "lab-already-initialized")
        self.pm2_identity()
        self.snapshot(self.live, sha)
        self.verify_live(sha)
        atomic_json(self.state_file, {"active": sha, "cursor": sha, "failed": [],
                                      "stable": [sha], "pending": None})

    def trace(self, trace, step):
        trace["steps"].append({"step": step, "time": timestamp()})
        atomic_json(self.logs / (trace["target"] + ".json"), trace)

    def rollback(self, state, trace):
        pending = state["pending"]
        old, new = pending["old"], pending["new"]
        previous = self.verify_release(old)
        with tempfile.TemporaryDirectory(prefix="rollback-", dir=self.staging) as work:
            for part in reversed(ORDER):
                if part not in pending["parts"]:
                    continue
                current = fingerprints(self.live)
                expected = {p: h for p, h in previous.items() if p.startswith(part + "/")}
                if {p: h for p, h in current.items() if p.startswith(part + "/")} != expected:
                    donor = Path(work) / part
                    shutil.copytree(self.releases / old / part, donor)
                    sync_tree(donor)
                    exchange(self.live / part, donor)
            # A crash can occur after directory exchange but before restarting
            # Node, or after exchange back. Restart only a touched API.
            if "backend" in pending["parts"] and pending["phase"] != "preparing":
                self.restart_api()
        self.verify_live(old)
        self.clean_cutover(pending)
        if new not in state["failed"]:
            state["failed"].append(new)
        state["pending"] = None
        atomic_json(self.state_file, state)
        self.trace(trace, "rollback-verified")

    def clean_cutover(self, pending):
        name = pending.get("scratch")
        if name is None:
            return
        expect(isinstance(name, str) and re.fullmatch(r"cutover-[a-z0-9_]+", name),
               "invalid-lab-staging-path")
        path = self.staging / name
        if path.exists() or path.is_symlink():
            expect(path.is_dir() and path.resolve() == path and path.stat().st_uid == os.getuid(),
                   "invalid-lab-staging-path")
            shutil.rmtree(path)

    def recover(self):
        with (self.root / "lock").open("r+b") as lock:
            take_lock(lock)
            state = self.state()
            pending = state["pending"]
            if pending is None:
                return {"status": "nothing-to-recover"}
            expect(pending["phase"] != "rollback-failed", "manual-recovery-required")
            trace = read_object(self.logs / (pending["new"] + ".json"))
            return self.try_rollback(state, trace, "recovered-after-interruption")

    def try_rollback(self, state, trace, success):
        pending = state["pending"]
        try:
            self.rollback(state, trace)
            trace["status"] = success
        except (Rejected, OSError, ValueError) as error:
            pending["phase"] = "rollback-failed"
            state["pending"] = pending
            atomic_json(self.state_file, state)
            trace["status"] = "rollback-failed"
            trace["recovery_error"] = getattr(error, "reason", "lab-recovery-io-error")
        self.trace(trace, "finished")
        return trace

    def publish_authorized(self, checkout, approved, artifact, *, permit, signature,
                           key, envelope, crash=False):
        return self.publish(checkout, approved, artifact, crash=crash,
                            _authorize=lambda: authorize(self.root, permit, signature, key,
                                                         approved, artifact, envelope))

    def publish(self, checkout, approved, artifact, *, crash=False, _authorize=None):
        """Exercise synthetic publication. Authorized drills use publish_authorized."""
        expect(_authorize is not None or approved.repository == "fixture/cap",
               "promotion-authorization-required")
        with (self.root / "lock").open("r+b") as lock:
            take_lock(lock)
            state = self.state()
            if state["pending"]:
                return {"status": "recovery-required"}
            if self.stopped():
                return {"status": "emergency-stop"}
            authorization = _authorize() if _authorize is not None else None
            target, old = approved.sha, state["active"]
            if target in state["failed"]:
                return {"status": "failed-sha-blocked"}
            parts, holds = checkout.changes(old, state["cursor"], approved)
            if target == state["cursor"]:
                return {"status": "already-processed"}
            if holds:
                return {"status": "manual-review", "holds": holds}
            if not parts:
                state["cursor"] = target
                atomic_json(self.state_file, state)
                return {"status": "no-publication"}
            self.verify_live(old)
            expect(shutil.disk_usage(self.root).free >= 512 * 1024 * 1024, "insufficient-lab-space")
            trace = {"old": old, "target": target, "parts": parts, "steps": [],
                     "backup": f"releases/{old}", "run": approved.run_id, "attempt": approved.attempt}
            pending = {"old": old, "new": target, "parts": parts, "phase": "preparing"}
            start = time.monotonic()
            if authorization is not None:
                authorization.consume()
                trace["promotion_permit"] = authorization.permit_id
            self.trace(trace, "verified-old-release")
            state["pending"] = pending
            atomic_json(self.state_file, state)
            try:
                with tempfile.TemporaryDirectory(prefix="cutover-", dir=self.staging) as work:
                    donor = Path(work)
                    pending["scratch"] = donor.name
                    atomic_json(self.state_file, state)
                    unpack(artifact, approved, donor, parts, mode="release-candidate")
                    self.complete_candidate(donor, old, parts)
                    sync_tree(donor)
                    self.snapshot(donor, target)
                    expect(not self.stopped(), "emergency-stop")
                    pending["phase"] = "cutover"
                    atomic_json(self.state_file, state)
                    for part in ORDER:
                        if part not in parts:
                            continue
                        exchange(self.live / part, donor / part)
                        self.trace(trace, f"exchanged-{part}")
                        if crash:
                            os._exit(73)
                        if part == "backend":
                            self.restart_api()
                            self.verify_api(self.releases / target)
                    self.verify_live(target)
            except (Rejected, OSError, ValueError) as error:
                trace["error"] = getattr(error, "reason", "lab-preparation-or-io-error")
                trace["duration_seconds"] = round(time.monotonic() - start, 3)
                return self.try_rollback(state, trace, "rolled-back" if pending["phase"] == "cutover"
                                         else "failed-before-cutover")
            state["active"], state["cursor"], state["pending"] = target, target, None
            state["stable"].append(target)
            atomic_json(self.state_file, state)
            trace["status"] = "published-in-ubuntu-lab"
            trace["duration_seconds"] = round(time.monotonic() - start, 3)
            self.trace(trace, "postpublication-verified")
            return trace

    def complete_candidate(self, donor, old, parts):
        for part in COMPONENTS - set(parts):
            shutil.copytree(self.releases / old / part, donor / part)
        if "backend" in parts:
            baseline = self.verify_release(old)
            updated = fingerprints(donor)
            for name in ("backend/package.json", "backend/package-lock.json"):
                expect(name in updated and updated[name] == baseline.get(name), "lab-dependencies-review")
            def guarded(files):
                return {k: v for k, v in files.items() if k.startswith(
                    ("backend/src/db/", "backend/src/config/"))}
            expect(guarded(updated) == guarded(baseline), "lab-schema-or-configuration-review")


def take_lock(stream):
    try:
        fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        raise Rejected("another-deployment-in-progress") from None


if __name__ == "__main__":
    try:
        expect(sys.argv[1:] == ["recover"], "unsupported-lab-command")
        result = LinuxLab().recover()
        print(json.dumps(result))
        raise SystemExit(2 if result["status"] == "rollback-failed" else 0)
    except (Rejected, OSError, ValueError) as error:
        print(json.dumps({"status": "rejected", "reason": getattr(error, "reason", "lab-io-error")}))
        raise SystemExit(2) from None
