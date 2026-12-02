"""Durable release state machine. Its only mutation adapter is a synthetic sandbox."""

from contextlib import contextmanager
from dataclasses import asdict
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from time import monotonic

from .release import COMPONENTS, Rejected, expect, read_object, require_sha, sha256, unpack


MARKER = {"schema": 1, "mode": "cpren-simulation"}
FAILURES = ("prepare", "api", "rollback", "interrupt")
TRACE_ID = re.compile(r"[0-9a-f]{32}")


class Interrupted(BaseException):
    """Deterministic stand-in for termination after cutover and before confirmation."""


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def atomic_json(path, value):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                     prefix=".state-", delete=False) as stream:
        temp = Path(stream.name)
        json.dump(value, stream, ensure_ascii=True, sort_keys=True, indent=2)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())
    try:
        temp.replace(path)
        if os.name == "posix":
            fd = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
    finally:
        temp.unlink(missing_ok=True)


def fingerprints(generation):
    result = {}
    for component in COMPONENTS:
        for path in (generation / component).rglob("*"):
            expect(not path.is_symlink() and (path.is_dir() or path.is_file()),
                   "unexpected-generation-entry")
            if path.is_file():
                result[path.relative_to(generation).as_posix()] = sha256(path)
    return result


class Sandbox:
    def __init__(self, root):
        candidate = Path(root).absolute()
        expect(not candidate.is_symlink(), "invalid-sandbox")
        self.root = candidate.resolve()
        expect(self.root != self.root.parent and not self.root.is_relative_to(
            Path("/var/lib/cap-prenatal-deployments").resolve()), "invalid-sandbox")
        self.state_file = self.root / "state.json"
        self.pointer = self.root / "active.json"
        self.releases = self.root / "releases"
        self.staging = self.root / "staging"
        self.logs = self.root / "logs"

    def initialize(self, sha):
        require_sha(sha)
        expect(not self.root.exists() or (self.root.is_dir() and not any(self.root.iterdir())),
               "sandbox-must-be-empty")
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        for path in (self.releases, self.staging, self.logs):
            path.mkdir(mode=0o700)
        (self.root / "lock").write_bytes(b"0")
        initial = self.releases / sha
        (initial / "frontend").mkdir(parents=True)
        (initial / "backend").mkdir()
        (initial / "frontend/index.html").write_text("<title>CAP synthetic baseline</title>\n",
                                                     encoding="utf-8")
        atomic_json(initial / "backend/service.json", {"health": "ok"})
        self.record_generation(initial, sha)
        atomic_json(self.pointer, {"sha": sha})
        self.save({"active": sha, "cursor": sha, "failed": [], "pending": None})
        atomic_json(self.root / "sandbox.json", MARKER)

    def state(self):
        marker = self.root / "sandbox.json"
        expect(marker.is_file() and not marker.is_symlink() and read_object(marker) == MARKER,
               "not-a-simulation-sandbox")
        for path in (self.releases, self.staging, self.logs, self.state_file, self.pointer, self.root / "lock"):
            expect(path.exists() and not path.is_symlink(), "invalid-sandbox-layout")
        value = read_object(self.state_file)
        require_sha(value.get("active"))
        require_sha(value.get("cursor"))
        expect(isinstance(value.get("failed"), list), "invalid-sandbox-state")
        for item in value["failed"]:
            require_sha(item)
        active = self.served()
        pending = value.get("pending")
        expect(pending is None or isinstance(pending, dict), "invalid-sandbox-state")
        if pending is None:
            allowed = {value["active"]}
        else:
            old, new = require_sha(pending.get("old")), require_sha(pending.get("new"))
            trace = pending.get("trace_id")
            expect(old == value["active"] and old != new and isinstance(trace, str) and TRACE_ID.fullmatch(trace)
                   and pending.get("phase") in ("preparing", "publishing", "rollback-failed"),
                   "invalid-sandbox-journal")
            allowed = {old, new}
        expect(active in allowed, "unexpected-active-pointer")
        return value

    def save(self, data):
        atomic_json(self.state_file, data)

    def served(self):
        return require_sha(read_object(self.pointer).get("sha"))

    def record_generation(self, directory, sha):
        atomic_json(directory / "release.json", {"sha": sha, "files": fingerprints(directory)})

    def verify(self, sha):
        directory = self.releases / require_sha(sha)
        expect(directory.is_dir() and not directory.is_symlink()
               and all((directory / c).is_dir() and not (directory / c).is_symlink() for c in COMPONENTS),
               "generation-unavailable")
        manifest = directory / "release.json"
        expect(manifest.is_file() and not manifest.is_symlink(), "generation-manifest-unavailable")
        metadata = read_object(manifest)
        expect(metadata.get("sha") == sha and metadata.get("files") == fingerprints(directory),
               "generation-integrity-failed")
        expect((directory / "frontend/index.html").stat().st_size > 0, "frontend-unavailable")
        expect(read_object(directory / "backend/service.json").get("health") == "ok", "api-unhealthy")

    @contextmanager
    def locked(self):
        self.state()
        with (self.root / "lock").open("r+b") as stream:
            if os.name == "nt":
                import msvcrt
                stream.seek(0)
                lock = lambda: msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                unlock = lambda: msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                lock = lambda: fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
                unlock = lambda: fcntl.flock(stream, fcntl.LOCK_UN)
            try:
                lock()
            except OSError as error:
                raise Rejected("another-deployment-in-progress") from error
            try:
                yield
            finally:
                if os.name == "nt":
                    stream.seek(0)
                unlock()

    def plan(self, repo, approved):
        state = self.state()
        outcome = {"old_sha": state["active"], "target_sha": approved.sha,
                   "run_id": approved.run_id, "run_attempt": approved.attempt,
                   "artifact_id": approved.artifact_id}
        if state["pending"]:
            return {**outcome, "status": "recovery-required"}
        if (self.root / "STOP").exists() or (self.root / "STOP").is_symlink():
            return {**outcome, "status": "emergency-stop"}
        if approved.sha in state["failed"]:
            return {**outcome, "status": "failed-sha-blocked"}
        components, holds = repo.changes(state["active"], state["cursor"], approved)
        if approved.sha == state["cursor"]:
            decision = "already-processed"
        elif holds:
            decision = "manual-review"
        elif not components:
            decision = "no-publication"
        else:
            decision = "ready"
        return {**outcome, "status": decision, "components": components, "holds": holds}

    def event(self, trace, step):
        trace["steps"].append({"step": step, "time": timestamp()})
        atomic_json(self.logs / (trace["trace_id"] + ".json"), trace)

    def rollback(self, state, trace, simulate_failure=False):
        pending = state["pending"]
        old, new = pending["old"], pending["new"]
        self.verify(old)
        expect(not simulate_failure, "simulated-rollback-failure")
        if self.served() != old:
            atomic_json(self.pointer, {"sha": old})
        self.verify(old)
        self.event(trace, "rollback-verified")
        self.record_failure(state, new)

    def record_failure(self, state, sha):
        if sha not in state["failed"]:
            state["failed"].append(sha)
        state["pending"] = None
        self.save(state)

    def recover(self):
        with self.locked():
            state = self.state()
            expected = state["pending"]
            if expected is None:
                return {"status": "nothing-to-recover"}
            expect(expected["phase"] != "rollback-failed", "manual-recovery-required")
            trace = read_object(self.logs / (expected["trace_id"] + ".json"))
            try:
                self.rollback(state, trace)
            except (OSError, Rejected) as failure:
                expected["phase"] = "rollback-failed"
                self.save(state)
                trace["error"] = getattr(failure, "reason", "local-io-error")
                self.event(trace, "rollback-failed")
                return {"status": "rollback-failed"}
            trace["status"] = "recovered-after-interruption"
            trace["duration_seconds"] = round(
                (datetime.now(timezone.utc) - datetime.fromisoformat(trace["started"])).total_seconds(), 3
            )
            self.event(trace, "finished")
            return {"status": trace["status"], "active_sha": self.served()}

    def simulate(self, repo, approved, archive, failure=None):
        expect(failure is None or failure in FAILURES, "unknown-synthetic-fault")
        with self.locked():
            plan = self.plan(repo, approved)
            state = self.state()
            target = approved.sha
            if plan["status"] == "no-publication":
                state["cursor"] = target
                self.save(state)
                return plan
            if plan["status"] != "ready":
                return plan
            return self.publish(plan, state, approved, archive, failure)

    def publish(self, plan, state, approved, archive, failure):
        import uuid

        start = monotonic()
        target, old = approved.sha, state["active"]
        self.verify(old)
        expect(shutil.disk_usage(self.root).free >= 512 * 1024 * 1024, "insufficient-sandbox-space")
        expect(self.releases.stat().st_dev == self.staging.stat().st_dev == self.root.stat().st_dev,
               "sandbox-cross-filesystem")
        trace = {**plan, "trace_id": uuid.uuid4().hex, "started": timestamp(),
                 "approval": asdict(approved), "steps": [], "backup": f"releases/{old}"}
        self.event(trace, "preflight-verified")
        pending = {"old": old, "new": target, "phase": "preparing", "trace_id": trace["trace_id"]}
        state["pending"] = pending
        self.save(state)
        try:
            expect(failure != "prepare", "simulated-preparation-failure")
            final = self.releases / target
            expect(not final.exists() and not final.is_symlink(), "existing-release-directory")
            with tempfile.TemporaryDirectory(prefix="candidate-", dir=self.staging) as temp:
                ready = Path(temp) / "generation"
                ready.mkdir()
                unpack(archive, approved, ready, plan["components"])
                for component in COMPONENTS - set(plan["components"]):
                    shutil.copytree(self.releases / old / component, ready / component)
                self.record_generation(ready, target)
                ready.rename(final)
            self.verify(target)
            self.event(trace, "artifact-and-backup-verified")
            expect(not (self.root / "STOP").exists() and not (self.root / "STOP").is_symlink(),
                   "emergency-stop")
            pending["phase"] = "publishing"
            self.save(state)
            atomic_json(self.pointer, {"sha": target})
            self.event(trace, "synthetic-cutover")
            if failure == "interrupt":
                raise Interrupted()
            expect(failure not in {"api", "rollback"}, "synthetic-postpublication-api-failure")
            self.verify(self.served())
            self.event(trace, "postpublication-verified")
        except (OSError, Rejected) as error:
            trace["error"] = getattr(error, "reason", "local-io-error")
            if self.served() == target:
                try:
                    self.rollback(state, trace, simulate_failure=failure == "rollback")
                    trace["status"] = "rolled-back-in-simulation"
                except (OSError, Rejected) as recovery_error:
                    pending["phase"] = "rollback-failed"
                    self.save(state)
                    trace["recovery_error"] = getattr(recovery_error, "reason", "local-io-error")
                    trace["status"] = "rollback-failed"
            else:
                self.record_failure(state, target)
                trace["status"] = "failed-before-cutover"
        else:
            state["active"], state["cursor"], state["pending"] = target, target, None
            self.save(state)
            trace["status"] = "deployed-in-simulation"
        trace["duration_seconds"] = round(monotonic() - start, 3)
        self.event(trace, "finished")
        return trace


def retention(catalog, protected, keep=3):
    """Report candidates only. Do not infer completeness from directory names."""
    eligible = []
    for row in catalog:
        if row.get("recoverable") is True and row.get("verified") is True:
            require_sha(row.get("sha"))
            verified = datetime.fromisoformat(row["verified_at"])
            expect(verified.utcoffset() is not None, "retention-timezone-required")
            eligible.append((verified, row["sha"]))
    expect(len({sha for _, sha in eligible}) == len(eligible), "duplicate-retention-entry")
    order = [sha for _, sha in sorted(eligible, reverse=True)]
    preserved = set(order[:keep]) | {require_sha(sha) for sha in protected}
    return {"keep": sorted(preserved), "candidates_for_manual_review": [s for s in order if s not in preserved],
            "uncounted": sorted(row["sha"] for row in catalog if row["sha"] not in order)}
