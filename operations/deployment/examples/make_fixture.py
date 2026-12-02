"""Create a disposable Git release fixture without external dependencies."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import zipfile


def main(destination):
    root = Path(destination).resolve()
    root.mkdir()
    repo = root / "repo"
    repo.mkdir()

    def git(*args):
        return subprocess.check_output(["git", "-C", str(repo), *args], text=True,
                                       stderr=subprocess.PIPE, timeout=10).strip()

    def write(path, text):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def save(name, obj):
        write(root / name, json.dumps(obj, indent=2) + "\n")

    workflow = ".github/workflows/cap-release.yml"
    git("init", "-q")
    git("config", "user.name", "CAP synthetic example")
    git("config", "user.email", "cap@example.test")
    git("config", "commit.gpgsign", "false")
    git("remote", "add", "origin", "https://github.com/fixture/cap.git")
    write(repo / workflow, "# synthetic workflow\n")
    write(repo / "frontend/src/example.txt", "previous\n")
    git("add", "--all")
    git("commit", "-qm", "synthetic baseline")
    old = git("rev-parse", "HEAD")
    write(repo / "frontend/src/example.txt", "next\n")
    git("add", "--all")
    git("commit", "-qm", "synthetic frontend update")
    target = git("rev-parse", "HEAD")
    git("update-ref", "refs/remotes/origin/main", target)
    blob = git("rev-parse", f"{target}:{workflow}")
    payload = b"<title>CAP synthetic update</title>\n"
    package = root / "artifact.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("frontend/index.html", payload)
        archive.writestr("manifest.json", json.dumps({"schema": 1, "mode": "simulation", "sha": target,
            "files": {"frontend/index.html": hashlib.sha256(payload).hexdigest()}}))
    fixture = {"schema": 1, "repository": "fixture/cap", "repository_id": 10,
               "workflow_id": 20, "workflow_blob": blob}
    save("policy.json", {**fixture, "required_jobs": ["backend", "frontend"]})
    save("approval.json", {**fixture, "source": "synthetic-fixture", "workflow_path": workflow,
        "ref": "refs/heads/main", "event": "push", "head_sha": target, "status": "completed",
        "conclusion": "success", "run_id": 30, "run_attempt": 1,
        "jobs": {"backend": "success", "frontend": "success"},
        "artifact": {"id": 40, "name": f"cap-{target}", "expired": False,
                     "sha256": hashlib.sha256(package.read_bytes()).hexdigest()}})
    save("versions.json", {"baseline": old, "target": target})
    print(json.dumps({"directory": str(root), "baseline": old, "target": target}))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python examples/make_fixture.py NEW_DIRECTORY")
    main(sys.argv[1])
