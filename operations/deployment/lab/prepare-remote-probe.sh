#!/usr/bin/env bash
set -euo pipefail
test "$(hostname)" = cpren140-lab
test "$(cat /etc/cap-cicd-lab)" = CPREN-140-ISOLATED-UBUNTU
test "$(id -un)" = caplab
umask 077
export PATH=/opt/cpren-node/bin:/usr/bin:/bin
test "$(node --version)" = v22.23.5
here=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
source=$(cd -- "$1" && pwd -P)
test "$(git -C "$source" rev-parse HEAD)" = 9aabeae24e78c428395f7e7839255ba568e62f53
test -d "$source/backend/node_modules"
root=/var/lib/cap-cicd-lab/probe
mkdir "$root"
mkdir -p "$root"/{live/backend,live/frontend,releases,archive,staging,logs,pm2}
touch "$root/lock"
cd "$here"
python3 -B -m cap_deploy.remote_probe extract-baseline --source "$2"

password=$(openssl rand -hex 32)
database="cpren_release_probe_$(openssl rand -hex 4)"
{
    printf "CREATE ROLE %s LOGIN PASSWORD '%s';\n" "$database" "$password"
    printf 'CREATE DATABASE %s OWNER %s;\n' "$database" "$database"
} | sudo -n -u postgres psql -X -v ON_ERROR_STOP=1 >"$root/logs/db-init.log"
export DATABASE_URL="postgresql://$database:$password@127.0.0.1:5432/$database"
unset password
export NODE_PATH="$source/backend/node_modules"
export NODE_ENV=development DB_SSL=false PORT=3317 FRONTEND_URL=http://127.0.0.1:8087 COOKIE_SAMESITE=lax
export JWT_SECRET="$(openssl rand -hex 32)"
export ACCOUNT_EMAIL_ENABLED=false N8N_INTEGRATION_ENABLED=false N8N_INTEGRATION_LOCAL_ENABLED=false
node "$root/live/backend/src/db/migrate.js" >"$root/logs/migrate.log" 2>&1
export PM2_HOME="$root/pm2"
pm2 start "$root/live/backend/src/index.js" --name cap-cicd-probe-api --cwd "$root/live/backend" >"$root/logs/pm2-start.log"

cat >"$root/nginx.conf" <<NGINX
pid $root/nginx.pid;
error_log $root/logs/nginx-error.log;
events {}
http {
    include /etc/nginx/mime.types;
    access_log $root/logs/nginx-access.log;
    client_body_temp_path $root/staging/client-body;
    proxy_temp_path $root/staging/proxy;
    fastcgi_temp_path $root/staging/fastcgi;
    uwsgi_temp_path $root/staging/uwsgi;
    scgi_temp_path $root/staging/scgi;
    server {
        listen 127.0.0.1:8087;
        root $root/live/frontend;
        location /api/ { proxy_pass http://127.0.0.1:3317; }
        location /assets/ { try_files \$uri =404; }
        location / { try_files \$uri \$uri/ /index.html; }
    }
}
NGINX
/usr/sbin/nginx -p "$root" -c "$root/nginx.conf"
python3 -B -m cap_deploy.remote_probe bootstrap
