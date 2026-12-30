#!/usr/bin/env bash
# Installs QSSR on a throwaway Linux machine and checks the result. NEVER run this on a real server:
# it creates a random administrator login and restarts services. Used by .github/workflows/ci.yml.
set -Eeuo pipefail
[ "${CI:-}" = true ] || { echo 'For throwaway test machines only.' >&2; exit 1; }
# GitHub shows ::error and ::notice lines on the run's summary page.
oneline() { sed -e 's/%/%25/g' -e 's/\r//g' | awk '{printf "%s%%0A", $0}'; }
report() {
  trap - ERR; set +e # a failure in here must not call this again
  echo "::error title=Installation check line $1::$( { sed -n "${1}p" "$0"; tail -n 25 /tmp/install.log /tmp/update.log /tmp/load.log 2>/dev/null; sudo journalctl -u qssr -n 15 --no-pager; } | oneline)"
  exit 1
}
trap 'report $LINENO' ERR
ok() { echo "ok  $*"; }
# "! command" does not stop a script under set -e, so checks that something must fail go through here.
refuse() { if "$@" >/dev/null 2>&1; then echo "should have failed: $1 ${2:-}" >&2; return 1; fi; }
DOMAIN="${DOMAIN:-rooms.qssr.test}" CA=/tmp/qssr-ca.pem
echo "127.0.0.1 $DOMAIN" | sudo tee -a /etc/hosts >/dev/null
PASSWORD="$(openssl rand -hex 12)"

printf 'admin\n%s\n%s\n' "$PASSWORD" "$PASSWORD" | sudo bash deploy/install.sh --domain "$DOMAIN" --self-signed >/tmp/install.log 2>&1 || { cat /tmp/install.log; false; }
sudo cat /etc/ssl/qssr/fullchain.pem > "$CA"
ok 'installer finished'
export PATH="/opt/qssr-node/bin:$PATH" # test with the same Node.js the server uses

get() { curl -sS --cacert "$CA" -o /dev/null -w '%{http_code}' "$@"; }
[ "$(get "https://$DOMAIN/")" = 200 ]; [ "$(get "https://$DOMAIN/join")" = 200 ]
[ "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "http://$DOMAIN/join")" = "301 https://$DOMAIN/join" ]
curl -sSI --cacert "$CA" "https://$DOMAIN/" | tr -d '\r' > /tmp/headers
grep -qi '^strict-transport-security: max-age=31536000' /tmp/headers; grep -qi '^content-security-policy:' /tmp/headers
ok 'HTTPS works, HTTP is redirected, security headers are present'
refuse curl -sk --tls-max 1.1 "https://$DOMAIN/" -o /dev/null
ok 'outdated TLS versions are refused'

[ "$(get "https://$DOMAIN/api/admin/snapshot")" = 404 ]; [ "$(get "https://$DOMAIN/admin.html")" = 404 ]
sudo ss -ltnH | awk '{print $4}' > /tmp/listen
grep -q '^127.0.0.1:3001$' /tmp/listen; grep -q '^127.0.0.1:3002$' /tmp/listen
refuse grep -E '^(0\.0\.0\.0|\*|\[::\]):300[12]$' /tmp/listen
ok 'control center and backend listen on this machine only'

sudo ufw status > /tmp/ufw; grep -q 'Status: active' /tmp/ufw; grep -qE '^443/tcp +ALLOW' /tmp/ufw; refuse grep -qE '^300[12]' /tmp/ufw
ok 'firewall is on; only SSH, 80 and 443 are open'

[ "$(ps -o user= -p "$(systemctl show -p MainPID --value qssr)")" = qssr ]
[ "$(sudo stat -c '%a %U' /opt/qssr/.env)" = '640 root' ]; refuse sudo -u nobody cat /opt/qssr/.env
refuse sudo grep -q "$PASSWORD" /opt/qssr/.env
ok 'service runs without root rights; settings are not readable by others'

npm ci --no-audit --no-fund --loglevel=error
NODE_EXTRA_CA_CERTS="$CA" npm run load -- --url "https://$DOMAIN" --seconds "${LOAD_SECONDS:-40}" 2>&1 | tee /tmp/load.log
echo "::notice title=Load test over HTTPS::$(tail -n 9 /tmp/load.log | oneline)"
ok '20 people over HTTPS and secure WebSocket through Nginx'

J=/tmp/jar A=http://127.0.0.1:3002/api/admin
post() { curl -sS -b $J -c $J -H 'Content-Type: application/json' -H 'X-QSSR-Admin: 1' -d "$2" "$A/$1"; }
post login "{\"username\":\"admin\",\"password\":\"$PASSWORD\"}" | grep '"ok":true' >/dev/null
curl -sS -b $J $A/snapshot > /tmp/snap.json
node -e 'const s=require("/tmp/snap.json");const a=require("assert");a.equal(s.status.firewall.state,"online");a.ok(s.system.netTxPerSec!==null&&s.system.diskTotal>0&&s.totals.relayedEnvelopes>=20);console.log("::notice title=Server process memory::"+Math.round(s.system.process.rssBytes/1048576)+" MB")'
ok 'dashboard measures this Linux server'
post action "{\"action\":\"account_invite\",\"name\":\"Test Member\",\"role\":\"Legal\",\"password\":\"$PASSWORD\"}" | grep "https://$DOMAIN/enroll#" >/dev/null
sudo test -s /opt/qssr/data/accounts.json
ok 'team accounts are saved and invitations use the public address'

alive() { for _ in $(seq 1 20); do [ "$(get "https://$DOMAIN/api/health" || true)" = 200 ] && return 0; sleep 1; done; return 1; }
pid=$(systemctl show -p MainPID --value qssr)
post action "{\"action\":\"restart\",\"password\":\"$PASSWORD\"}" | grep '"ok":true' >/dev/null
sleep 3; alive; [ "$(systemctl show -p MainPID --value qssr)" != "$pid" ]
sudo kill -9 "$(systemctl show -p MainPID --value qssr)"; sleep 3; alive
ok 'comes back after a dashboard restart and after a crash'

sudo bash deploy/install.sh --domain "$DOMAIN" --self-signed >/tmp/update.log 2>&1 || { cat /tmp/update.log; false; }
alive; sudo grep -q 'Test Member' /opt/qssr/data/accounts.json; sudo grep -q '^ADMIN_PASSWORD_HASH=scrypt:' /opt/qssr/.env
ok 'updating keeps accounts and settings'

cp -R . /tmp/broken; sed -i '1i throw new Error("deliberately broken");' /tmp/broken/server/index.ts
refuse sudo bash /tmp/broken/deploy/install.sh --domain "$DOMAIN" --self-signed
[ "$(get "https://$DOMAIN/api/health")" = 200 ]; sudo grep -q 'Test Member' /opt/qssr/data/accounts.json
refuse sudo grep -q 'deliberately broken' /opt/qssr/dist-server/server/index.js
ok 'an update that cannot start is undone, and accounts stay'

rm -f $J; post login "{\"username\":\"admin\",\"password\":\"$PASSWORD\"}" | grep '"ok":true' >/dev/null
post action "{\"action\":\"stop\",\"password\":\"$PASSWORD\"}" | grep '"ok":true' >/dev/null
sleep 4; [ "$(systemctl is-active qssr || true)" = inactive ]
ok 'stop from the dashboard stays stopped'
echo 'All installation checks passed.'
