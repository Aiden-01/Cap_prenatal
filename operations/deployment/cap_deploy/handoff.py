"""Unprivileged inspector output crosses into root custody by bounded descriptor copies."""

from dataclasses import asdict
import os
from pathlib import Path
import re
import stat
import tempfile

from .github import Candidate, MAX_ENVELOPE, Policy, attest
from .linux_lab import sync_directory, sync_tree
from .promotion import hashes, trusted_key
from .release import Approval, BRANCH, MAX_COMPRESSED, expect, read_object, require_sha, unpack

KEY = re.compile(r"([0-9a-f]{40})-([1-9][0-9]{0,15})-([1-9][0-9]{0,5})")
PROOF_LIMIT = 8192
BUNDLE_LIMIT = 2 * 1024 * 1024


def open_dir(path, owner):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    info = os.fstat(fd)
    if info.st_uid != owner or stat.S_IMODE(info.st_mode) != 0o700:
        os.close(fd)
        expect(False, "unsafe-custody-directory")
    return fd


def transfer_file(source, name, destination, owner, limit):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=source)
    with os.fdopen(fd, "rb") as stream:
        initial = os.fstat(stream.fileno())
        expect(stat.S_ISREG(initial.st_mode) and initial.st_nlink == 1
               and initial.st_uid == owner and initial.st_mode & 0o077 == 0
               and 0 < initial.st_size <= limit, "unsafe-custody-file")
        with destination.open("xb") as target:
            pending = initial.st_size
            while pending:
                chunk = stream.read(min(pending, 128 * 1024))
                expect(bool(chunk), "custody-file-changed")
                target.write(chunk)
                pending -= len(chunk)
            info = os.fstat(stream.fileno())
            expect(not stream.read(1) and
                   (info.st_mtime_ns, info.st_ctime_ns, info.st_size) ==
                   (initial.st_mtime_ns, initial.st_ctime_ns, initial.st_size), "custody-file-changed")
        destination.chmod(0o400)


def verify(path, key, policy, roots):
    match = KEY.fullmatch(key)
    expect(match is not None, "invalid-candidate-key")
    sha, run, attempt = match.groups()
    require_sha(sha)
    archive = path / f"cap-{sha}.zip"
    outer, inner, _ = hashes(archive, path / "envelope.zip")
    record = read_object(path / "inspection.json")
    expect(set(record) == set(Approval.__dataclass_fields__) |
           {"schema", "verified_at", "envelope_sha256"} and
           record["schema"] == 2 and record["source_ref"] == BRANCH and
           all(type(record[field]) is int and record[field] > 0
               for field in ("run_id", "attempt", "artifact_id")) and
           (record["sha"], record["run_id"], record["attempt"], record["repository"],
            record["workflow_blob"], record["envelope_sha256"], record["artifact_sha256"]) ==
           (sha, int(run), int(attempt), policy.repository, policy.workflow_blob, outer, inner),
           "inspection-origin-mismatch")
    identity = Candidate(sha, int(run), int(attempt), record["artifact_id"], outer)
    proof = attest(policy, identity, archive, bundle=path / "bundle.jsonl", roots=trusted_key(roots))
    expect(asdict(proof) == {k: record[k] for k in asdict(proof)}, "inspection-proof-mismatch")
    unpack(archive, proof, path, (), mode="release-candidate")
    return proof, archive


def admit(inbox, destination, key, owner, policy_file, roots):
    """Call under the promoter's central lock. Destination and parent are root-controlled."""
    expect(os.getuid() == 0 and owner != 0, "handoff-requires-root")
    match = KEY.fullmatch(key)
    expect(match is not None, "invalid-candidate-key")
    policy = Policy.read(read_object(trusted_key(policy_file)))
    expect(destination.resolve(strict=True) == destination, "unsafe-custody-destination")
    directory = open_dir(destination, 0)
    os.close(directory)
    for parent in destination.parents:
        info = parent.lstat()
        expect(info.st_uid == 0 and info.st_mode & 0o022 == 0, "unsafe-custody-destination")
    approved = destination / key
    expect(not os.path.lexists(approved), "candidate-already-admitted")
    files = {"inspection.json": PROOF_LIMIT, "bundle.jsonl": BUNDLE_LIMIT,
             "envelope.zip": MAX_ENVELOPE, f"cap-{match[1]}.zip": MAX_COMPRESSED}
    root = open_dir(inbox, owner)
    try:
        source = os.open(key, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root)
        try:
            info = os.fstat(source)
            expect(info.st_uid == owner and stat.S_IMODE(info.st_mode) == 0o700,
                   "unsafe-custody-directory")
            with tempfile.TemporaryDirectory(prefix=".admission-", dir=destination) as temporary:
                stage = Path(temporary) / "receipt"
                stage.mkdir(mode=0o700)
                for name, maximum in files.items():
                    transfer_file(source, name, stage / name, owner, maximum)
                verify(stage, key, policy, roots)
                stage.chmod(0o500)
                sync_tree(stage)
                stage.rename(approved)
                sync_directory(destination)
        finally:
            os.close(source)
    finally:
        os.close(root)
    return approved
