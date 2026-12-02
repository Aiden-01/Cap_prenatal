#!/usr/bin/env bash
# Provision only the fresh CPREN-140 Ubuntu guest. No production values.
set -euo pipefail
test "$(id -u)" -eq 0
test "$(hostname)" = cpren140-lab
test "$(cat /etc/cap-cicd-lab)" = CPREN-140-ISOLATED-UBUNTU
umask 022
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends curl ca-certificates xz-utils git nginx postgresql-16 openssl
root=/var/lib/cap-cicd-lab
install -d -o caplab -g caplab -m 0755 "$root"
for dir in live releases archive staging logs deps pm2; do
    install -d -o caplab -g caplab -m 0755 "$root/$dir"
done
install -d -o caplab -g caplab -m 0755 "$root/live/frontend" "$root/live/backend"
if ! test -e "$root/lock"; then install -o caplab -g caplab -m 0600 /dev/null "$root/lock"; fi
work=$(mktemp -d)
trap 'rm -f -- "$work/SHASUMS256.txt" "$work/node-v22.23.5-linux-x64.tar.xz"; rmdir -- "$work"' EXIT
node_file=node-v22.23.5-linux-x64.tar.xz
node_origin=https://nodejs.org/dist/v22.23.5
curl --proto '=https' -fsS --retry 2 --max-time 120 "$node_origin/SHASUMS256.txt" -o "$work/SHASUMS256.txt"
curl --proto '=https' -fsS --retry 2 --max-time 180 "$node_origin/$node_file" -o "$work/$node_file"
(cd "$work"; awk -v wanted="$node_file" '$2==wanted {print; count++} END {if(count!=1)exit 1}' SHASUMS256.txt | sha256sum --strict -c -)
install -d -m 0755 /opt/cpren-node
tar -xJf "$work/$node_file" -C /opt/cpren-node --strip-components=1 --no-same-owner
export PATH=/opt/cpren-node/bin:/usr/sbin:/usr/bin:/sbin:/bin
test "$(node --version)" = v22.23.5
npm install --global --prefix /opt/cpren-node --ignore-scripts --no-audit --no-fund pm2@6.0.14
pg_isready -q
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'CREATE ROLE caplab LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='caplab')\gexec
SELECT 'CREATE DATABASE cpren_lab OWNER caplab' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname='cpren_lab')\gexec
SQL
cat >/etc/nginx/sites-available/cpren-lab <<'NGINX'
server {
    listen 8086;
    server_name _;
    root /var/lib/cap-cicd-lab/live/frontend;
    index index.html;
    location /api/ {
        proxy_pass http://127.0.0.1:3316;
    }
    location /assets/ {
        try_files $uri =404;
    }
    location / {
        try_files $uri $uri/ /index.html;
    }
}
NGINX
ln -sfn /etc/nginx/sites-available/cpren-lab /etc/nginx/sites-enabled/cpren-lab
nginx -t
systemctl reload nginx
printf '%s\n' 'LAB_BASE_READY'
node --version
npm --version
nginx -v
psql --version
