"""Exercise the signed authorization boundary with real, isolated lab services."""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid
import zipfile

from cap_deploy import lab_drill as fixture, linux_lab
from cap_deploy.promotion import hashes, target_identity
from cap_deploy.release import Checkout, Rejected


def exercise(root, key, database):
    assert linux_lab.ROOT in root.parents and root.name.startswith("authorized-drill-")
    assert re.fullmatch(r"cpren_prom_[0-9a-f]{8}", database)
    linux_lab.ROOT = root
    linux_lab.LinuxLab.root = root
    linux_lab.LinuxLab.origin = "http://127.0.0.1:18908"
    fixture.ROOT = root
    fixture.FIXTURE = root / "fixture"
    fixture.REPO = fixture.FIXTURE / "repo"
    fixture.INDEX = fixture.INDEX.replace("'cpren_lab'", f"'{database}'").replace("listen(3316", "listen(3319")
    lab = linux_lab.LinuxLab()
    fixture.initialize(lab)
    checkout = Checkout(fixture.REPO)

    def build(**changes):
        sha = fixture.commit(**changes)
        artifact = fixture.package(sha)
        envelope = artifact.with_suffix(".envelope")
        with zipfile.ZipFile(envelope, "x") as wrapper:
            wrapper.write(artifact, artifact.name)
        return fixture.verified(sha, artifact), artifact, envelope

    def permit(candidate, **changes):
        approved, artifact, envelope = candidate
        now = datetime.now(timezone.utc).replace(microsecond=0)
        outer, inner, manifest = hashes(artifact, envelope)
        record = {
            "schema": 1, "operation": "promote", "repository": approved.repository,
            "sha": approved.sha, "run_id": approved.run_id, "attempt": approved.attempt,
            "artifact_id": approved.artifact_id, "workflow_blob": approved.workflow_blob,
            "destination": target_identity(root), "outer_sha256": outer,
            "inner_sha256": inner, "manifest_sha256": manifest, "permit_id": uuid.uuid4().hex,
            "issued_at": (now - timedelta(seconds=1)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "expires_at": (now + timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            **changes,
        }
        document = root / "permits" / (record["permit_id"] + ".json")
        signature = document.with_suffix(".sig")
        document.write_text(json.dumps(record, sort_keys=True))
        raw = subprocess.run(
            ["sudo", "-n", "/usr/bin/openssl", "pkeyutl", "-sign", "-rawin", "-inkey",
             str(key.with_name("private.pem")), "-in", str(document)],
            capture_output=True, check=True, timeout=10,
        )
        signature.write_bytes(raw.stdout)
        return document, signature

    def promote(candidate, authorization=(None, None), crash=False):
        approved, artifact, envelope = candidate
        return lab.publish_authorized(checkout, approved, artifact, permit=authorization[0],
                                      signature=authorization[1], key=key, envelope=envelope, crash=crash)

    def rejects(case, why, candidate, auth=(None, None)):
        try:
            promote(candidate, auth)
        except Rejected as error:
            assert error.reason == why, (case, error.reason)
            print(case, error.reason)
        else:
            raise AssertionError(case)

    def passed(case, result, expected):
        assert result["status"] == expected, (case, result)
        print(case, expected, result.get("duration_seconds", ""), flush=True)

    initial = lab.state()["active"]
    first = build(front="Autorización frontend")
    rejects("missing", "promotion-authorization-required", first)
    rejects("wrong-destination", "promotion-destination-mismatch", first,
            permit(first, destination="0" * 64))
    now = datetime.now(timezone.utc)
    rejects("expired", "promotion-authorization-expired", first, permit(
        first, issued_at=(now - timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        expires_at=(now - timedelta(minutes=1)).strftime("%Y-%m-%dT%H:%M:%SZ"),
    ))
    rejects("wrong-run", "promotion-identity-mismatch", first, permit(first, run_id=999))
    rejects("wrong-digest", "promotion-digest-mismatch", first, permit(first, outer_sha256="0" * 64))
    rejects("wrong-manifest", "promotion-digest-mismatch", first, permit(first, manifest_sha256="0" * 64))
    tampered = permit(first)
    tampered[0].write_bytes(tampered[0].read_bytes() + b" ")
    rejects("altered-evidence", "invalid-promotion-signature", first, tampered)
    assert lab.state()["active"] == initial
    (root / "STOP").touch()
    passed("STOP", promote(first, permit(first)), "emergency-stop")
    (root / "STOP").unlink()
    before = lab.pm2_identity()
    authorized = permit(first)
    result = promote(first, authorized)
    passed("authorized-frontend", result, "published-in-ubuntu-lab")
    assert result["promotion_permit"] and result["parts"] == ["frontend"] and lab.pm2_identity() == before
    rejects("reused", "promotion-authorization-consumed", first, authorized)

    backend = build(back="authorized-backend")
    passed("authorized-backend", promote(backend, permit(backend)), "published-in-ubuntu-lab")
    assert lab.pm2_identity() != before
    stable = lab.state()["active"]

    unhealthy = build(back="unhealthy-backend", bad_api=True)
    passed("health-failure-and-rollback", promote(unhealthy, permit(unhealthy)), "rolled-back")
    lab.verify_live(stable)
    passed("failed-sha", promote(unhealthy, permit(unhealthy)), "failed-sha-blocked")

    interrupted = build(front="Interrupted fixture", back="authorized-backend")
    interrupt_auth = permit(interrupted)
    pid = os.fork()
    if pid == 0:
        promote(interrupted, interrupt_auth, crash=True)
        os._exit(99)
    assert os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]) == 73
    assert lab.state()["pending"]["new"] == interrupted[0].sha
    passed("interruption-and-recovery", lab.recover(), "recovered-after-interruption")
    lab.verify_live(stable)

    bad_asset = build(front="Missing asset", missing=True)
    original_rollback = lab.try_rollback

    def corrupt_rollback(state, trace, success):
        (lab.releases / stable / "frontend" / "index.html").write_text("synthetic corruption")
        return original_rollback(state, trace, success)

    lab.try_rollback = corrupt_rollback
    passed("failed-rollback", promote(bad_asset, permit(bad_asset)), "rollback-failed")
    next_candidate = build(front="Independent cut blocked by journal")
    assert next_candidate[0].sha != bad_asset[0].sha
    passed("different-sha-cut-blocked", promote(next_candidate, permit(next_candidate)), "recovery-required")
    (root / "STOP").touch()
    assert Path("/etc/cap-cicd-inspector/STOP").is_file()
    print("global-STOP-preserved", flush=True)


if __name__ == "__main__":
    exercise(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
