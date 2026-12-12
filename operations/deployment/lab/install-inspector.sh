#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" -eq 0
test "$(hostname)" = cpren140-lab
test "$(cat /etc/cap-cicd-lab)" = CPREN-140-ISOLATED-UBUNTU
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
if ! id cap-inspect >/dev/null 2>&1; then
    useradd --system --user-group --no-create-home --shell /usr/sbin/nologin cap-inspect
fi
install -d -m 0755 /opt/cpren-cicd-inspector /opt/cpren-cicd-inspector/cap_deploy /etc/cap-cicd-inspector
if [[ ! -e /etc/cap-cicd-inspector/STOP && ! -L /etc/cap-cicd-inspector/STOP ]]; then
    install -o root -g root -m 0644 /dev/null /etc/cap-cicd-inspector/STOP
fi
systemctl disable --now cap-cicd-inspector.timer 2>/dev/null || {
    if systemctl is-enabled --quiet cap-cicd-inspector.timer || systemctl is-active --quiet cap-cicd-inspector.timer; then
        exit 1
    fi
}
install -d -m 0700 -o cap-inspect -g cap-inspect /var/lib/cap-cicd-inspector
for module in __init__.py agent.py github.py engine.py release.py; do
    install -m 0644 "$here/../cap_deploy/$module" "/opt/cpren-cicd-inspector/cap_deploy/$module"
done
# A known, public workflow with the wrong identity is useful to measure real
# egress and refusal. The accepted workflow is intentionally absent remotely.
cat >/etc/cap-cicd-inspector/policy.json <<'JSON'
{"schema":1,"repository":"Aiden-01/Cap_prenatal","repository_id":1221043298,
 "workflow_id":390993741,"workflow_blob":"0000000000000000000000000000000000000000",
 "required_jobs":["cap-ci-backend","cap-ci-frontend","cap-ci-deployment","cap-ci-email-policy","cap-ci-candidate"]}
JSON
chmod 0644 /etc/cap-cicd-inspector/policy.json
install -m 0644 "$here/cap-cicd-inspector.service" /etc/systemd/system/cap-cicd-inspector.service
install -m 0644 "$here/cap-cicd-inspector.timer" /etc/systemd/system/cap-cicd-inspector.timer
systemd-analyze verify /etc/systemd/system/cap-cicd-inspector.service /etc/systemd/system/cap-cicd-inspector.timer
install -d -m 0755 /etc/systemd/system/cap-cicd-inspector.timer.d
cat >/etc/systemd/system/cap-cicd-inspector.timer.d/10-lab-first-fire.conf <<'UNIT'
[Timer]
OnActiveSec=12s
UNIT
systemctl daemon-reload
test "$(systemctl is-enabled cap-cicd-inspector.timer || true)" = disabled
! systemctl is-active --quiet cap-cicd-inspector.timer
