#!/usr/bin/env bash
set -euo pipefail
test "$(hostname)" = cpren140-lab
test "$(cat /etc/cap-cicd-lab)" = CPREN-140-ISOLATED-UBUNTU
test "$(id -un)" = caplab
export PATH=/opt/cpren-node/bin:/usr/bin:/bin
test "$(node --version)" = v22.23.5
repo=$(cd -- "$1" && pwd -P)
lab=/var/lib/cap-cicd-lab
evidence="$lab/logs/app-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir "$evidence"
export NODE_ENV=development
export ACCOUNT_EMAIL_ENABLED=false N8N_INTEGRATION_ENABLED=false N8N_INTEGRATION_LOCAL_ENABLED=false
export PUPPETEER_SKIP_DOWNLOAD=true
phase() {
    local name=$1
    shift
    if "$@" >"$evidence/$name.log" 2>&1; then
        printf '%s\n' "$name PASS"
        grep -E '(^# (tests|pass|fail|skipped)|Test Files|Tests .*passed|built in)' "$evidence/$name.log" | tail -8 || true
    else
        code=$?
        printf '%s FAIL (%s) %s\n' "$name" "$code" "$evidence/$name.log"
        grep -E '(^not ok|^# (tests|pass|fail)| FAIL | ERR!| error )' "$evidence/$name.log" | tail -12 || true
        return "$code"
    fi
}
result=0
cd "$repo/backend"
if phase backend-npm-ci npm ci --no-audit --no-fund; then
    cp package.json package-lock.json "$lab/deps/"
    if ! test -e "$lab/deps/node_modules"; then ln -s "$repo/backend/node_modules" "$lab/deps/node_modules"; fi
    (
        export NODE_ENV=test DATABASE_URL=postgresql://lab:synthetic@127.0.0.1:1/cap_fixture
        phase backend-tests npm test -- --test-reporter=tap
    ) || result=1
else
    result=1
fi
cd "$repo/frontend"
if phase frontend-npm-ci npm ci --no-audit --no-fund; then
    phase frontend-tests npm test || result=1
    phase frontend-lint npm run lint || result=1
    NODE_ENV=production VITE_API_URL=/api phase frontend-build npm run build || result=1
else
    result=1
fi
printf 'EVIDENCE %s\n' "$evidence"
exit "$result"
