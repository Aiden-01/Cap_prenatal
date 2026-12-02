#!/usr/bin/env bash
set -euo pipefail
test "$(hostname)" = cpren140-lab
test "$(cat /etc/cap-cicd-lab)" = CPREN-140-ISOLATED-UBUNTU
test "$(id -un)" = caplab
umask 077
export PATH=/opt/cpren-node/bin:/usr/bin:/bin
repo=$(cd -- "$1" && pwd -P)
root=/var/lib/cap-cicd-lab
evidence="$root/logs/smoke-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir "$evidence"
test -s "$repo/frontend/dist/index.html"
test ! -e "$repo/backend/.env"

# The application smoke database is separate from the cutover fixture.
password=$(openssl rand -hex 32)
database="cpren_app_lab_$(openssl rand -hex 4)"
{
    printf "CREATE ROLE %s LOGIN PASSWORD '%s';\n" "$database" "$password"
    printf 'CREATE DATABASE %s OWNER %s;\n' "$database" "$database"
} | sudo -n -u postgres psql -X -v ON_ERROR_STOP=1 >"$evidence/database.log"
export DATABASE_URL="postgresql://$database:$password@127.0.0.1:5432/$database"
unset password
export NODE_ENV=development DB_SSL=false PORT=3317 FRONTEND_URL=http://127.0.0.1:8087 COOKIE_SAMESITE=lax
export JWT_SECRET="$(openssl rand -hex 32)"
export ACCOUNT_EMAIL_ENABLED=false N8N_INTEGRATION_ENABLED=false N8N_INTEGRATION_LOCAL_ENABLED=false
cd "$repo/backend"
npm run db:migrate >"$evidence/migrate.log" 2>&1
RUN_POSTGRES_INTEGRATION=1 NODE_ENV=test node --test \
    test/auditHistoryPostgresIntegration.test.js test/sessionActivityPostgres.test.js \
    test/vacunasPostgresIntegration.test.js >"$evidence/postgres-test.log" 2>&1

node src/index.js >"$evidence/backend.log" 2>&1 &
backend=$!
trap 'kill "$backend" 2>/dev/null || true; wait "$backend" || true' EXIT
for _ in {1..30}; do
    kill -0 "$backend"
    if curl --silent --fail --max-time 2 http://127.0.0.1:3317/api/health >/dev/null; then break; fi
    sleep 1
done

# Use a separate unprivileged Nginx instance and directory for the app check.
mkdir -m 0755 "$evidence/web"
cp -R "$repo/frontend/dist/." "$evidence/web/"
cat >"$evidence/nginx.conf" <<NGINX
pid $evidence/nginx.pid;
error_log $evidence/nginx.log;
events {}
http {
    include /etc/nginx/mime.types;
    access_log $evidence/access.log;
    client_body_temp_path $evidence/client-body;
    proxy_temp_path $evidence/proxy;
    fastcgi_temp_path $evidence/fastcgi;
    uwsgi_temp_path $evidence/uwsgi;
    scgi_temp_path $evidence/scgi;
    server {
        listen 127.0.0.1:8087;
        root $evidence/web;
        location /api/ { proxy_pass http://127.0.0.1:3317; }
        location /assets/ { try_files \$uri =404; }
        location / { try_files \$uri \$uri/ /index.html; }
    }
}
NGINX
nginx=/usr/sbin/nginx
"$nginx" -p "$evidence" -c "$evidence/nginx.conf" -g 'daemon off;' >"$evidence/nginx-start.log" 2>&1 &
proxy=$!
trap 'kill "$backend" "$proxy" 2>/dev/null || true; wait "$backend" "$proxy" || true' EXIT
for _ in {1..15}; do
    kill -0 "$proxy"
    if curl --silent --fail --max-time 2 http://127.0.0.1:8087/ -o "$evidence/served.html"; then break; fi
    sleep 1
done
cmp "$repo/frontend/dist/index.html" "$evidence/served.html"
while IFS= read -r asset; do
    curl -fsS --max-time 10 "http://127.0.0.1:8087/$asset" -o "$evidence/served.asset"
    cmp "$repo/frontend/dist/$asset" "$evidence/served.asset"
done < <(grep -oE 'assets/[A-Za-z0-9_.-]+\.(js|css)' "$evidence/served.html" | sort -u)
curl -fsS --max-time 10 http://127.0.0.1:8087/api/health -o "$evidence/health.json"
node -e 'if (JSON.parse(require("node:fs").readFileSync(process.argv[1])).status !== "ok") process.exit(1)' "$evidence/health.json"
code=$(curl -sS --max-time 10 -w '%{http_code}' -o /dev/null http://127.0.0.1:8087/api/usuarios)
test "$code" = 401
printf 'APP_SMOKE_PASS %s\n' "$evidence"
