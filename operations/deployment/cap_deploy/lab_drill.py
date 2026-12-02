"""Exercise native Nginx, PostgreSQL and PM2 using generated, signed lab candidates."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

from .engine import atomic_json, retention
from .linux_lab import APP, ROOT, LinuxLab, take_lock
from .release import Approval, Checkout, Rejected, WORKFLOW_PATH, expect, sha256, unpack


FIXTURE = ROOT / "fixture"
REPO = FIXTURE / "repo"
ORIGIN = "https://github.com/fixture/cap.git"
LOCKFILES = ("package.json", "package-lock.json")
INDEX = """const express = require('express');
const { Pool } = require('pg');
const pool = new Pool({ host: '/var/run/postgresql', user: 'caplab',
    database: 'cpren_lab', max: 2, connectionTimeoutMillis: 1500 });
const fixture = require('./lab-service.json');
const app = express();
app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.status(fixture.good ? 200 : 503).json({
      status: fixture.good ? 'ok' : 'error', fixture: fixture.fixture, database: 'ok'
    });
  } catch { res.status(503).json({ status: 'error' }); }
});
app.listen(3316, '127.0.0.1');
"""


def command(*args):
    result = subprocess.run([str(x) for x in args], capture_output=True, timeout=25, check=False)
    expect(result.returncode == 0, "lab-command-failed")
    return result.stdout


def git(*args):
    return command("git", "-C", REPO, *args).decode().strip()


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def commit(front=None, back=None, missing=False, bad_api=False, migration=False):
    if front:
        resource = "missing.js" if missing else "demo.js"
        write(REPO / "frontend/index.html",
              f'<title>{front}</title><script src="/assets/{resource}"></script>\n')
        write(REPO / "frontend/public/assets/demo.js", f"// {front}\n")
    if back:
        write(REPO / "backend/src/lab-service.json",
              json.dumps({"fixture": back, "good": not bad_api}) + "\n")
    if migration:
        write(REPO / f"backend/src/db/migrations/{migration}.sql", "-- synthetic hold fixture\n")
    git("add", "--all")
    command("git", "-C", REPO, "commit", "-qm", "isolated synthetic release")
    sha = git("rev-parse", "HEAD")
    git("update-ref", "refs/remotes/origin/main", sha)
    return sha


def package(sha):
    path = FIXTURE / f"{sha}.zip"
    files = {}
    for part in ("frontend", "backend"):
        for file in (REPO / part).rglob("*"):
            if file.is_file():
                name = file.relative_to(REPO).as_posix()
                if name.startswith("frontend/public/"):
                    name = "frontend/" + name.removeprefix("frontend/public/")
                files[name] = file.read_bytes()
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, contents in sorted(files.items()):
            archive.writestr(name, contents)
        archive.writestr("manifest.json", json.dumps({"schema": 1, "sha": sha, "mode": "release-candidate",
            "files": {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}}))
    command("openssl", "pkeyutl", "-sign", "-rawin", "-inkey", FIXTURE / "private.pem",
            "-in", path, "-out", path.with_suffix(".sig"))
    return path


def verified(sha, path):
    # An independent ephemeral signing key belongs to the lab only. GitHub
    # candidates take the separate gh attestation path in the inspector.
    command("openssl", "pkeyutl", "-verify", "-rawin", "-pubin", "-inkey", FIXTURE / "public.pem",
            "-in", path, "-sigfile", path.with_suffix(".sig"))
    return Approval(sha, "fixture/cap", git("rev-parse", f"{sha}:{WORKFLOW_PATH}"),
                    701, 1, 702, sha256(path))


prepared = verified


def initialize(lab):
    FIXTURE.mkdir(mode=0o700)
    REPO.mkdir(mode=0o700)
    command("openssl", "genpkey", "-algorithm", "Ed25519", "-out", FIXTURE / "private.pem")
    command("openssl", "pkey", "-in", FIXTURE / "private.pem", "-pubout", "-out", FIXTURE / "public.pem")
    git("init", "-q")
    git("config", "user.name", "CAP Linux lab synthetic")
    git("config", "user.email", "synthetic@example.test")
    git("config", "commit.gpgsign", "false")
    git("remote", "add", "origin", ORIGIN)
    write(REPO / WORKFLOW_PATH, "# synthetic lab workflow identity\n")
    write(REPO / "backend/src/index.js", INDEX)
    for lock in LOCKFILES:
        shutil.copyfile(ROOT / "deps" / lock, REPO / "backend" / lock)
    baseline = commit(front="baseline", back="baseline")
    artifact = package(baseline)
    unpack(artifact, verified(baseline, artifact), lab.live, ("frontend", "backend"),
           mode="release-candidate")
    os.environ["NODE_PATH"] = str(ROOT / "deps/node_modules")
    lab.pm2("start", str(lab.live / "backend/src/index.js"), "--name", APP,
            "--cwd", str(lab.live / "backend"))
    lab.pm2("save")
    lab.bootstrap(baseline)
    return {"baseline": baseline}


def record(sha, path):
    atomic_json(FIXTURE / "interruption.json", {"sha": sha, "path": str(path)})


def launch_crash(sha, path):
    code = (
        "from cap_deploy.lab_drill import crash_now; import sys; "
        "crash_now(sys.argv[1])"
    )
    record(sha, path)
    run = subprocess.run([sys.executable, "-B", "-c", code, sha], timeout=40, check=False)
    expect(run.returncode == 73, "lab-interruption-not-observed")


def crash_now(sha):
    path = FIXTURE / (sha + ".zip")
    LinuxLab().publish(Checkout(REPO), prepared(sha, path), path, crash=True)


def drive(lab):
    checkout = Checkout(REPO)
    results = []

    def run(label, expected, **changes):
        sha = commit(**changes)
        path = package(sha)
        result = lab.publish(checkout, prepared(sha, path), path)
        expect(result["status"] == expected, f"lab-test-failed-{label}: {result}")
        results.append({"case": label, "status": expected, "sha": sha})
        return sha, path

    previous_pid = lab.pm2_identity()
    first, first_package = run("frontend-only", "published-in-ubuntu-lab", front="frontend-v1")
    expect(lab.pm2_identity() == previous_pid, "frontend-only-restarted-api")
    results[-1]["api_restarted"] = False
    second, _ = run("backend-and-frontend", "published-in-ubuntu-lab", front="frontend-v2", back="api-v2")
    expect(lab.pm2_identity() != previous_pid, "backend-cutover-did-not-restart-api")
    results[-1]["api_restarted"] = True
    expect(lab.state()["active"] == second, "two-candidates-not-in-order")
    try:
        lab.publish(checkout, prepared(first, first_package), first_package)
    except Rejected as rejection:
        expect(rejection.reason == "obsolete-or-divergent-target", "unexpected-obsolete-result")
        results.append({"case": "obsolete-after-two-candidates", "status": "rejected"})
    else:
        raise Rejected("obsolete-candidate-was-accepted")

    sha = commit(front="corrupt")
    path = package(sha)
    intact = prepared(sha, path)
    path.write_bytes(b"tampered synthetic data")
    try:
        prepared(sha, path)
    except Rejected:
        results.append({"case": "tampered-detached-lab-signature", "status": "rejected"})
    else:
        raise Rejected("tampered-artifact-was-accepted")
    bad = lab.publish(checkout, intact, path)
    expect(bad["status"] == "failed-before-cutover" and bad["error"] == "artifact-digest-mismatch",
           "corrupt-package-was-not-blocked")
    results.append({"case": "corrupt-artifact-preparation", "status": bad["status"]})
    expect(lab.publish(checkout, intact, path)["status"] == "failed-sha-blocked",
           "failed-sha-was-retried")
    results.append({"case": "failed-sha-redeployment", "status": "blocked"})

    sha = commit(front="missing-build")
    path = package(sha)
    proof = prepared(sha, path)
    path.unlink()
    bad = lab.publish(checkout, proof, path)
    expect(bad["status"] == "failed-before-cutover", "missing-build-was-not-blocked")
    results.append({"case": "build-artifact-unavailable", "status": bad["status"]})
    run("api-failure-and-rollback", "rolled-back", back="api-bad", bad_api=True)
    run("frontend-resource-failure-and-rollback", "rolled-back",
        front="asset-bad", back="api-v2", missing=True)
    run("restore-compatible-frontend", "published-in-ubuntu-lab", front="asset-ok", back="api-restored")
    sha = commit(front="process-interruption")
    path = package(sha)
    launch_crash(sha, path)
    expect(lab.recover()["status"] == "recovered-after-interruption", "interruption-not-recovered")
    results.append({"case": "process-exit-after-native-exchange", "status": "recovered"})

    sha = commit(front="stop-guard")
    path = package(sha)
    proof = prepared(sha, path)
    (ROOT / "STOP").touch(exist_ok=False)
    try:
        expect(lab.publish(checkout, proof, path)["status"] == "emergency-stop", "stop-ignored")
        results.append({"case": "emergency-stop", "status": "blocked"})
    finally:
        (ROOT / "STOP").unlink()

    with (ROOT / "lock").open("r+b") as stream:
        take_lock(stream)
        code = (
            "from cap_deploy.lab_drill import concurrent; import sys; "
            "concurrent(sys.argv[1])"
        )
        result = subprocess.run([sys.executable, "-B", "-c", code, sha], check=False, timeout=20)
        expect(result.returncode == 74, "concurrent-publication-not-blocked")
    results.append({"case": "simultaneous-publication", "status": "blocked"})

    stable = lab.state()["active"]
    manifest = lab.releases / stable / "release.json"
    source = manifest.read_bytes()
    sha = commit(front="broken-rollback", missing=True)
    path = package(sha)
    verify = lab.verify_live

    def damage_during_failure(current_sha):
        if current_sha == sha:
            try:
                verify(current_sha)
            except Rejected:
                manifest.write_bytes(b"{}")
                raise
        return verify(current_sha)

    lab.verify_live = damage_during_failure
    try:
        expect(lab.publish(checkout, prepared(sha, path), path)["status"] == "rollback-failed",
               "damaged-recovery-not-detected")
        expect(lab.publish(checkout, prepared(sha, path), path)["status"] == "recovery-required",
               "ordinary-publication-recovered-broken-journal")
        results.append({"case": "rollback-package-integrity-failure", "status": "manual-intervention-required"})
    finally:
        manifest.write_bytes(source)
        lab.verify_live = verify
    state = lab.state()
    state["pending"]["phase"] = "cutover"
    atomic_json(lab.state_file, state)
    expect(lab.recover()["status"] == "recovered-after-interruption", "lab-manual-repair-failed")
    lab.verify_live(stable)
    retained = lab.state()["stable"]
    catalog = []
    for item in retained:
        lab.verify_release(item)
        meta = json.loads((lab.releases / item / "release.json").read_text())
        catalog.append({"sha": item, "recoverable": True, "verified": True,
                        "verified_at": meta["verified_at"]})
    report = retention(catalog, [retained[0], stable])
    expect(set(retained) == set(report["keep"]), "lab-retention-unsafe")
    results.append({"case": "retention-protects-four", "status": "report-verified"})
    run("migration-without-approval", "manual-review", migration="999")
    atomic_json(FIXTURE / "results.json", {"cases": results, "active": lab.state()["active"]})
    return {"cases": results, "active": lab.state()["active"]}


def concurrent(sha):
    lab = LinuxLab()
    path = FIXTURE / (sha + ".zip")
    try:
        lab.publish(Checkout(REPO), prepared(sha, path), path)
    except Rejected as error:
        if error.reason == "another-deployment-in-progress":
            raise SystemExit(74)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("initialize", "exercise", "prepare-reboot", "after-reboot"))
    stage = parser.parse_args().stage
    os.umask(0o022)
    lab = LinuxLab()
    if stage == "initialize":
        result = initialize(lab)
    elif stage == "exercise":
        result = drive(lab)
    elif stage == "prepare-reboot":
        # Use a documentation-safe fixture commit after the migration hold.
        # Remove the unapproved migration in the fixture history before a
        # separate case; its final tree must match the currently deployed schema.
        for p in (REPO / "backend/src/db/migrations").glob("999.sql"):
            p.unlink()
        sha = commit(front="reboot-interruption")
        path = package(sha)
        launch_crash(sha, path)
        result = {"status": "pending-before-reboot", "sha": sha}
        atomic_json(FIXTURE / "boot-before.json",
                    {"boot": Path("/proc/sys/kernel/random/boot_id").read_text().strip()})
    else:
        prior = json.loads((FIXTURE / "boot-before.json").read_text())["boot"]
        current = Path("/proc/sys/kernel/random/boot_id").read_text().strip()
        expect(prior != current, "guest-has-not-rebooted")
        interrupted = json.loads((FIXTURE / "interruption.json").read_text())["sha"]
        trace = json.loads((lab.logs / (interrupted + ".json")).read_text())
        state = lab.state()
        expect(trace["status"] == "recovered-after-interruption" and state["pending"] is None
               and interrupted in state["failed"] and state["active"] == trace["old"],
               "reboot-recovery-failed")
        lab.verify_live(state["active"])
        result = {"status": trace["status"], "active": state["active"], "different_boot": True}
        atomic_json(FIXTURE / "reboot-result.json", result)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
