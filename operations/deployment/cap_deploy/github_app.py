"""Issue a repository-scoped, read-only GitHub App installation credential."""

import argparse
import base64
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.request import Request, build_opener

from .github import API, NoRedirect, positive
from .release import Rejected, expect, object_json


PERMISSIONS = dict.fromkeys(("actions", "contents", "attestations", "metadata"), "read")
REPOSITORY_ID = 1221043298
REPOSITORY = "Aiden-01/Cap_prenatal"


def base64url(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=")


def app_jwt(client_id, key, now):
    expect(re.fullmatch(r"[A-Za-z0-9_]{1,80}", client_id), "invalid-app-client-id")
    epoch = int(now.timestamp())
    claims = json.dumps({"iat": epoch - 60, "exp": epoch + 480, "iss": client_id}).encode("ascii")
    signing_input = b".".join((base64url(b'{"alg":"RS256","typ":"JWT"}'), base64url(claims)))
    result = subprocess.run(["/usr/bin/openssl", "dgst", "-sha256", "-sign", str(key)],
                            input=signing_input, capture_output=True, timeout=10, check=False)
    expect(result.returncode == 0 and bool(result.stdout), "app-jwt-signing-failed")
    return b".".join((signing_input, base64url(result.stdout))).decode("ascii")


def api_json(opener, path, credential, body=None):
    request = Request(API + path, data=body, headers={
        "Authorization": f"Bearer {credential}",
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "cap-prenatal-github-read-credential",
    })
    with opener.open(request, timeout=15) as response:
        payload = response.read(65537)
    expect(len(payload) <= 65536, "app-api-response-too-large")
    return object_json(payload, "invalid-app-api-response")


def installation_token(opener, installation_id, jwt, now):
    body = json.dumps({"repository_ids": [REPOSITORY_ID], "permissions": PERMISSIONS}).encode("ascii")
    issued = api_json(opener, f"/app/installations/{installation_id}/access_tokens", jwt, body)
    token = issued.get("token")
    expect(isinstance(token, str) and re.fullmatch(r"[A-Za-z0-9._~+/-]{1,1024}={0,2}", token),
           "invalid-app-installation-token")
    expect(issued.get("permissions") == PERMISSIONS, "unexpected-app-permissions")
    expires = datetime.fromisoformat(issued["expires_at"])
    expect(expires.tzinfo is not None and timedelta(minutes=5) <= expires - now <= timedelta(minutes=65),
           "invalid-app-token-expiry")
    scope = api_json(opener, "/installation/repositories?per_page=2", token)
    repositories = scope.get("repositories")
    expect(scope.get("total_count") == 1 and isinstance(repositories, list)
           and len(repositories) == 1 and isinstance(repositories[0], dict)
           and repositories[0].get("id") == REPOSITORY_ID and repositories[0].get("full_name") == REPOSITORY,
           "unexpected-app-repository-scope")
    return token, expires


def write_credential(directory, token):
    stream = tempfile.NamedTemporaryFile(dir=directory, prefix=".github-read-", delete=False)
    temporary = Path(stream.name)
    try:
        with stream:
            stream.write(token.encode("ascii") + b"\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, directory / "github-read-token")
    finally:
        temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("client_id")
    parser.add_argument("installation_id", type=int)
    args = parser.parse_args()
    try:
        now = datetime.now(timezone.utc)
        key = Path(os.environ["CREDENTIALS_DIRECTORY"]) / "github-app-key"
        directory = Path(os.environ["RUNTIME_DIRECTORY"])
        opener = build_opener(NoRedirect())
        jwt = app_jwt(args.client_id, key, now)
        token, expires = installation_token(opener, positive(args.installation_id), jwt, now)
        write_credential(directory, token)
        print(f"github-read-credential-ready expires={expires.isoformat()}")
        return 0
    except (Rejected, OSError, ValueError, TypeError, KeyError, subprocess.TimeoutExpired) as error:
        reason = error.reason if isinstance(error, Rejected) else "github-app-credential-unavailable"
        print(reason, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
