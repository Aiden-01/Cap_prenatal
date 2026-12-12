"""CPREN-130 frontend recovery for the dedicated CAP perimeter."""

import argparse
import fcntl
import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import tempfile
from urllib.parse import quote

from .aws_adapter import AWS
from .linux_lab import Assets, exchange, sync_directory, sync_tree
from .release import Rejected, expect, sha256


PACKAGE = "20261201T032107Z-CPREN-130-9aabeae24e78"
PACKAGE_MANIFEST = "c7f47ce9c2f02c6ddaa7b8f99ceb285e0d73e5018040acfd4876de7d3fb73971"


def manifest(path):
    entries = {}
    for line in path.read_text().splitlines():
        match = re.fullmatch(r"([0-9a-f]{64}) [ *](.+)", line)
        expect(match is not None, "invalid-historical-manifest-line")
        name = match[2].removeprefix("./")
        relative = PurePosixPath(name)
        expect(relative.parts and not relative.is_absolute() and relative.as_posix() == name
               and ".." not in relative.parts and name not in entries, "invalid-historical-manifest-path")
        entries[name] = match[1]
    expect("index.html" in entries, "missing-historical-index")
    return entries


def inventory(tree):
    expect(stat.S_ISDIR(tree.lstat().st_mode), "unsafe-historical-tree")
    entries = {}
    for path in tree.rglob("*"):
        info = path.lstat()
        if not stat.S_ISDIR(info.st_mode):
            expect(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, "unsafe-historical-tree-entry")
            entries[path.relative_to(tree).as_posix()] = sha256(path)
    return entries


def seal(source, incoming):
    # Copy bytes only. In particular, the historic ACL and owner never reach the live tree.
    shutil.copytree(source, incoming, copy_function=shutil.copyfile)
    for path in (incoming, *incoming.rglob("*")):
        info = path.lstat()
        expect(stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink == 1),
               "unsafe-incoming-tree-entry")
        for attribute in ("system.posix_acl_access", "system.posix_acl_default"):
            if attribute in os.listxattr(path):
                os.removexattr(path, attribute)
        os.chown(path, 0, 0)
        path.chmod(0o755 if stat.S_ISDIR(info.st_mode) else 0o644)


def recover(aws, package):
    source = package / "dist-backup"
    before = manifest(package / "dist-before.sha256")
    after = manifest(package / "dist-after.sha256")
    expect(inventory(source) == before, "historical-frontend-digest-mismatch")
    live = aws.frontend
    expect(inventory(live) == after, "unexpected-live-frontend")
    for path in (live, *live.parents):
        aws.public_path(path)
    # Use the same staging mount as the promoter. A process interruption leaves the swapped-out
    # tree there and the shared administrative marker set for explicit reconciliation.
    work = Path(tempfile.mkdtemp(prefix="cpren130-frontend-", dir=aws.staging))
    incoming = work / "incoming"
    seal(source, incoming)
    expect(inventory(incoming) == before, "incoming-frontend-digest-mismatch")
    for path in (incoming, *incoming.rglob("*")):
        aws.public_path(path)
        expect(not any(attr.startswith("system.posix_acl_") for attr in os.listxattr(path)),
               "unexpected-incoming-frontend-acl")
    for principal in (aws.app_user, "ubuntu", "www-data"):
        # The principal must not be able to replace the live tree from its parent.
        aws.run(["/usr/sbin/runuser", "-u", principal, "--", "/usr/bin/test", "!", "-w", str(live.parent)],
                maximum=16)
    # Linux permits relative lookup from inherited cwd while staging itself remains private.

    paths = [Path("."), *(path.relative_to(incoming) for path in incoming.rglob("*"))]
    for principal in (aws.app_user, "ubuntu", "www-data"):
        probe = ("import os,sys; sys.exit(any(os.access(p, os.W_OK) "
                 "or not os.access(p, os.R_OK) for p in sys.argv[1:]))")
        result = subprocess.run(["/usr/sbin/runuser", "-u", principal, "--", "/usr/bin/python3", "-I",
                                 "-c", probe, *map(str, paths)], cwd=incoming, timeout=10, check=False)
        expect(result.returncode == 0, "incoming-frontend-effective-access")
    sync_tree(incoming)
    expect(live.stat().st_dev == incoming.stat().st_dev, "rollback-filesystems-differ")
    pid = aws.api_pid()
    neighbours = aws.neighbours_state()
    exchange(live, incoming)
    sync_directory(live.parent)
    sync_directory(work)
    try:
        expect(inventory(live) == before, "rollback-live-digest-mismatch")
        verify_served(aws, before, pid, neighbours)
    except (Rejected, OSError, ValueError, subprocess.TimeoutExpired):
        exchange(live, incoming)
        sync_directory(live.parent)
        sync_directory(work)
        expect(inventory(live) == after, "rollback-reversal-digest-mismatch")
        verify_served(aws, after, pid, neighbours)
        raise
    return len(before)


def verify_served(aws, expected, pid, neighbours):
    index = aws.http(aws.https + "/", tls=True)
    expect(hashlib.sha256(index).hexdigest() == expected["index.html"], "rollback-served-index-digest-mismatch")
    assets = Assets()
    assets.feed(index.decode())
    expect(assets.files, "rollback-served-assets-missing")
    for name in sorted(assets.files):
        served = aws.http(aws.https + "/" + quote(name), tls=True)
        expect(hashlib.sha256(served).hexdigest() == expected.get(name), "rollback-served-asset-digest-mismatch")
    for url, tls in ((aws.direct_api, False), (aws.https + "/api/health", True)):
        aws.http(url, tls=tls)
    expect(aws.api_pid() == pid and aws.neighbours_state() == neighbours, "rollback-process-state-changed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("check", "preflight", "apply"))
    parser.add_argument("descriptor", type=int)
    args = parser.parse_args()
    aws = AWS()
    lock = aws.root / "lock"
    fd = os.fstat(args.descriptor)
    expected_lock = lock.lstat()
    expect((fd.st_dev, fd.st_ino) == (expected_lock.st_dev, expected_lock.st_ino), "wrong-maintenance-lock")
    fcntl.flock(args.descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
    package = aws.root / "releases" / PACKAGE
    aws.private(package, True)
    package_manifest = package / "package.sha256"
    aws.private(package_manifest)
    expect(sha256(package_manifest) == PACKAGE_MANIFEST, "historical-package-manifest-mismatch")
    aws.run(["/usr/bin/bash", "-c", 'cd -- "$1" && /usr/bin/sha256sum --check --strict --quiet package.sha256',
             "verify-cpren130", str(package)], seconds=120)
    before = manifest(package / "dist-before.sha256")
    expect(inventory(package / "dist-backup") == before, "historical-frontend-digest-mismatch")
    if args.action == "check":
        print(f"canonical_frontend_verified={len(before)}")
        return
    if os.path.lexists(aws.state_file):
        state = aws.state()
        expect(state["pending"] is None and os.path.lexists(aws.root / "STOP"), "rollback-requires-promoter-stop")
        _, wanted = aws.release(state["active"])
        expect({f"frontend/{name}": digest for name, digest in before.items()}
               == {name: digest for name, digest in wanted.items() if name.startswith("frontend/")},
               "historical-rollback-requires-explicit-baseline-reconciliation")
    expect(inventory(aws.frontend) == manifest(package / "dist-after.sha256"), "unexpected-live-frontend")
    if args.action == "preflight":
        return
    pending = aws.root / "maintenance.pending"
    aws.private(pending)
    expect(pending.read_text().startswith("cpren130-frontend "), "missing-recovery-marker")
    print(f"frontend_recovery_verified={recover(aws, package)}")


if __name__ == "__main__":
    try:
        main()
    except (Rejected, OSError, ValueError, subprocess.TimeoutExpired) as error:
        raise SystemExit(getattr(error, "reason", "historical-recovery-local-error")) from None
