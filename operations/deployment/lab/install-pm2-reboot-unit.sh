#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" -eq 0
test "$(hostname)" = cpren140-lab
test "$(cat /etc/cap-cicd-lab)" = CPREN-140-ISOLATED-UBUNTU
test -s /var/lib/cap-cicd-lab/pm2/dump.pm2
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
install -d -m 0755 /opt/cpren-cicd-recovery/cap_deploy
for module in __init__.py linux_lab.py engine.py github.py release.py; do
    install -m 0644 "$here/../cap_deploy/$module" "/opt/cpren-cicd-recovery/cap_deploy/$module"
done
cat >/etc/systemd/system/cap-cicd-pm2-reboot.service <<'UNIT'
[Unit]
Description=Restore only the synthetic CAP API from its independent PM2 home
ConditionHost=cpren140-lab
ConditionPathExists=/etc/cap-cicd-lab
After=postgresql.service network.target

[Service]
Type=forking
User=caplab
Environment=PM2_HOME=/var/lib/cap-cicd-lab/pm2
Environment=PATH=/opt/cpren-node/bin:/usr/bin:/bin
PIDFile=/var/lib/cap-cicd-lab/pm2/pm2.pid
ExecStart=/opt/cpren-node/bin/pm2 resurrect
ExecStop=/opt/cpren-node/bin/pm2 kill
TimeoutStartSec=60

[Install]
WantedBy=multi-user.target
UNIT
cat >/etc/systemd/system/cap-cicd-recovery.service <<'UNIT'
[Unit]
Description=Recover interrupted publication in the isolated CAP lab
ConditionHost=cpren140-lab
ConditionPathExists=/etc/cap-cicd-lab
Requires=nginx.service cap-cicd-pm2-reboot.service
After=nginx.service cap-cicd-pm2-reboot.service

[Service]
Type=oneshot
RemainAfterExit=yes
User=caplab
WorkingDirectory=/opt/cpren-cicd-recovery
ExecStart=/usr/bin/python3 -B -m cap_deploy.linux_lab recover
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/cap-cicd-lab
CapabilityBoundingSet=
TimeoutStartSec=90

[Install]
WantedBy=multi-user.target
UNIT
systemd-analyze verify /etc/systemd/system/cap-cicd-{pm2-reboot,recovery}.service
systemctl daemon-reload
systemctl enable cap-cicd-pm2-reboot.service cap-cicd-recovery.service
