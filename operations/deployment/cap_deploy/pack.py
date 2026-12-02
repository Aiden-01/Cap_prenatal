"""Create a deterministic release candidate from an exact Git SHA and a CI build."""

import argparse
import hashlib
import io
import json
from pathlib import Path
import stat
import sys
import tarfile
import zipfile

from .release import Checkout, MAX_COMPRESSED, MAX_ENTRIES, MAX_EXPANDED, Rejected, expect, package_path, require_sha


def prepare(checkout, sha, output):
    require_sha(sha)
    expect(checkout.git("rev-parse", "HEAD").stdout.decode().strip() == sha,
           "build-checkout-sha-mismatch")
    expect(not checkout.git("status", "--porcelain", "--untracked-files=no").stdout,
           "tracked-build-input-changed")
    frontend = checkout.path / "frontend/dist"
    expect(frontend.is_dir() and frontend == frontend.resolve(), "missing-ci-frontend")
    output = Path(output).absolute()
    output = output.parent.resolve(strict=True) / output.name
    expect(not output.is_relative_to(checkout.path), "candidate-output-inside-checkout")
    sources = {}
    for path in sorted(frontend.rglob("*")):
        expect(not path.is_symlink(), "unexpected-frontend-symlink")
        if path.is_file():
            name = "frontend/" + path.relative_to(frontend).as_posix()
            package_path(name)
            sources[name] = path.read_bytes()
    expect("frontend/index.html" in sources and bool(sources["frontend/index.html"]),
           "missing-frontend-index")
    payload = checkout.git("archive", "--format=tar", sha, "--", "backend/src",
                           "backend/package.json", "backend/package-lock.json").stdout
    with tarfile.open(fileobj=io.BytesIO(payload), mode="r:") as archive:
        for member in archive:
            if member.isdir():
                continue
            expect(member.isfile(), "unexpected-backend-member")
            package_path(member.name)
            expect(member.name not in sources, "duplicate-backend-member")
            with archive.extractfile(member) as body:
                sources[member.name] = body.read()
    expect("backend/src/index.js" in sources and "backend/package-lock.json" in sources,
           "incomplete-backend-bundle")
    expect(len(sources) + 1 <= MAX_ENTRIES and sum(map(len, sources.values())) <= MAX_EXPANDED
           and len({name.casefold() for name in sources}) == len(sources), "candidate-package-limits")
    manifest = {"schema": 1, "sha": sha, "mode": "release-candidate",
                "files": {name: hashlib.sha256(data).hexdigest() for name, data in sources.items()}}
    sources["manifest.json"] = (json.dumps(manifest, sort_keys=True, separators=(",", ":")) + "\n").encode()
    with output.open("xb") as product:
        try:
            with zipfile.ZipFile(product, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as candidate:
                for name, data in sorted(sources.items()):
                    info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                    info.create_system = 3
                    info.external_attr = (stat.S_IFREG | 0o644) << 16
                    candidate.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
            expect(product.tell() <= MAX_COMPRESSED, "candidate-package-limits")
        except BaseException:
            product.close()
            output.unlink(missing_ok=True)
            raise
    return {"sha": sha, "files": len(manifest["files"]), "mode": manifest["mode"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for parameter in ("checkout", "sha", "output"):
        parser.add_argument("--" + parameter, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(prepare(Checkout(args.checkout), args.sha, args.output)))
    except (Rejected, OSError, ValueError, tarfile.TarError) as failure:
        print(json.dumps({"status": "rejected", "reason": getattr(failure, "reason", "candidate-io-error")}),
              file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
