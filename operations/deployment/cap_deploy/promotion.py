"""Single-use promotion authorization used by the isolated native adapter."""

from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import zipfile

from .github import MAX_ENVELOPE
from .release import MAX_COMPRESSED, Rejected, expect, object_json

PERMIT_LIMIT = 8192
MANIFEST_LIMIT = 2 * 1024 * 1024
MAX_VALIDITY = timedelta(minutes=15)
UTC_TIMESTAMP = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z")


def bounded_file(path, limit):
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, "rb") as source:
        expect(stat.S_ISREG(os.fstat(source.fileno()).st_mode), "invalid-promotion-input")
        data = source.read(limit + 1)
    expect(0 < len(data) <= limit, "invalid-promotion-input")
    return data


def trusted_key(path):
    expect(path.is_absolute() and path.resolve(strict=True) == path, "untrusted-promotion-key")
    for item in (path, *path.parents):
        info = item.lstat()
        expect(info.st_uid == 0 and info.st_mode & 0o022 == 0, "untrusted-promotion-key")
    expect(path.is_file(), "untrusted-promotion-key")
    return path


def signed_record(permit, signature, key, *, payload_limit=PERMIT_LIMIT):
    expect(permit is not None and signature is not None, "promotion-authorization-required")
    payload = bounded_file(permit, payload_limit)
    signature_bytes = bounded_file(signature, 64)
    expect(len(signature_bytes) == 64, "invalid-promotion-signature")
    with tempfile.TemporaryDirectory(prefix="cap-promotion-signature-") as folder:
        record_file = Path(folder) / "record"
        signature_file = Path(folder) / "signature"
        record_file.write_bytes(payload)
        signature_file.write_bytes(signature_bytes)
        result = subprocess.run(
            ["/usr/bin/openssl", "pkeyutl", "-verify", "-rawin", "-pubin",
             "-inkey", str(trusted_key(key)), "-in", str(record_file), "-sigfile", str(signature_file)],
            env={"PATH": "/usr/bin:/bin"}, capture_output=True, timeout=10, check=False,
        )
    expect(result.returncode == 0, "invalid-promotion-signature")
    return object_json(payload, "invalid-promotion-authorization")


def parse_time(value):
    expect(isinstance(value, str) and UTC_TIMESTAMP.fullmatch(value), "invalid-promotion-time")
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        raise Rejected("invalid-promotion-time") from None


def target_identity(root):
    machine = Path("/etc/machine-id").read_bytes().strip()
    expect(re.fullmatch(rb"[0-9a-f]{32}", machine), "invalid-promotion-destination")
    return hashlib.sha256(machine + b"\0" + os.fsencode(root)).hexdigest()


@contextmanager
def package_stream(path, limit):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(file.fileno())
        expect(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= limit,
               "invalid-promotion-package")
        yield file


def hashes(artifact, envelope):
    try:
        with package_stream(envelope, MAX_ENVELOPE) as outer_file, \
             package_stream(artifact, MAX_COMPRESSED) as inner_file:
            outer = hashlib.file_digest(outer_file, "sha256").hexdigest()
            inner = hashlib.file_digest(inner_file, "sha256").hexdigest()
            with zipfile.ZipFile(outer_file) as package:
                entries = package.infolist()
                expect(len(entries) == 1 and entries[0].filename == artifact.name
                       and entries[0].file_size <= MAX_COMPRESSED, "promotion-envelope-mismatch")
                with package.open(entries[0]) as source:
                    expect(hashlib.file_digest(source, "sha256").hexdigest() == inner,
                           "promotion-envelope-mismatch")
            with zipfile.ZipFile(inner_file) as package:
                manifests = [item for item in package.infolist() if item.filename == "manifest.json"]
                expect(len(manifests) == 1 and manifests[0].file_size <= MANIFEST_LIMIT,
                       "promotion-manifest-mismatch")
                manifest = hashlib.sha256(package.read(manifests[0])).hexdigest()
    except (zipfile.BadZipFile, RuntimeError, NotImplementedError):
        raise Rejected("invalid-promotion-package") from None
    return outer, inner, manifest


@dataclass(frozen=True)
class AuthorizedPromotion:
    permit_id: str
    expires: datetime
    ledger: Path

    def consume(self):
        expect(datetime.now(timezone.utc) < self.expires, "promotion-authorization-expired")
        directory = os.open(self.ledger, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            try:
                descriptor = os.open(self.permit_id, os.O_WRONLY | os.O_CREAT | os.O_EXCL |
                                     os.O_NOFOLLOW, 0o600, dir_fd=directory)
            except FileExistsError:
                raise Rejected("promotion-authorization-consumed") from None
            with os.fdopen(descriptor, "wb") as record:
                record.write(b"consumed\n")
                record.flush()
                os.fsync(record.fileno())
            os.fsync(directory)
        finally:
            os.close(directory)


def authorize(root, permit, signature, key, approved, artifact, envelope, *, previous=None, previous_digest=None, scope=None):
    record = signed_record(permit, signature, key)
    identity = {
        "schema": 1, "operation": "promote", "repository": approved.repository,
        "sha": approved.sha, "run_id": approved.run_id, "attempt": approved.attempt,
        "artifact_id": approved.artifact_id, "workflow_blob": approved.workflow_blob,
    }
    if previous is not None:
        expect(isinstance(previous_digest, str) and re.fullmatch(r"[0-9a-f]{64}", previous_digest)
               and scope in (["frontend"], ["backend"], ["backend", "frontend"]),
               "invalid-expected-state-or-scope")
        identity.update(schema=2, previous_sha=previous, previous_digest=previous_digest, scope=list(scope))
    expect(set(record) == set(identity) | {"permit_id", "issued_at", "expires_at", "destination",
                                          "outer_sha256", "inner_sha256", "manifest_sha256"}
           and all(type(record[k]) is type(v) and record[k] == v for k, v in identity.items()),
           "promotion-identity-mismatch")
    expect(record["destination"] == target_identity(root), "promotion-destination-mismatch")
    permit_id = record["permit_id"]
    expect(isinstance(permit_id, str) and re.fullmatch(r"[0-9a-f]{32}", permit_id),
           "invalid-promotion-id")
    issued, expires = (parse_time(record[k]) for k in ("issued_at", "expires_at"))
    now = datetime.now(timezone.utc)
    expect(issued <= now < expires and timedelta(0) < expires - issued <= MAX_VALIDITY,
           "promotion-authorization-expired")
    ledger = root / "consumed-promotions"
    info = ledger.lstat()
    expect(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
           and info.st_mode & 0o077 == 0, "invalid-promotion-ledger")
    expect(not os.path.lexists(ledger / permit_id), "promotion-authorization-consumed")
    outer, inner, manifest = hashes(artifact, envelope)
    expect((outer, inner, manifest) == tuple(record[k] for k in (
        "outer_sha256", "inner_sha256", "manifest_sha256"
    )) and inner == approved.artifact_sha256, "promotion-digest-mismatch")
    return AuthorizedPromotion(permit_id, expires, ledger)
