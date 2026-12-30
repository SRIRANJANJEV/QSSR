#!/usr/bin/env bash
# Installs or updates QSSR on Debian 12+ or Ubuntu 22.04+, with HTTPS, a firewall and automatic start.
#
#   sudo bash deploy/install.sh --domain rooms.example.org --email you@example.org
#
# Before you run it: the domain must point to this server, and ports 80 and 443 must reach it.
# Run it again after downloading a newer version to update; settings and team accounts are kept.
#
# Giving --email also accepts the Let's Encrypt terms (https://letsencrypt.org/repository/).
#
#   --self-signed    test certificate instead of a real one (browsers will warn; no domain needed)
#   --no-firewall    leave the firewall alone
#   --members-only   refuse guests (SIGN_IN=required); only used on the first installation
set -Eeuo pipefail

APP=/opt/qssr
NODE_MAJOR=22
DOMAIN='' EMAIL='' SELF_SIGNED=0 FIREWALL=1 SIGN_IN=optional

say()  { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mStopped: %s\033[0m\n' "$*" >&2; exit 1; }
trap 'fail "the command on line $LINENO did not work. Nothing after it was done; fix the cause and run this again."' ERR

while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --email) EMAIL="${2:-}"; shift 2 ;;
    --self-signed) SELF_SIGNED=1; shift ;;
    --no-firewall) FIREWALL=0; shift ;;
    --members-only) SIGN_IN=required; shift ;;
    *) fail "unknown option $1" ;;
  esac
done

[ "$(id -u)" = 0 ] || fail 'run this with sudo.'
[[ "$DOMAIN" =~ ^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$ ]] || fail 'give your address with --domain, for example --domain rooms.example.org'
DOMAIN="${DOMAIN,,}"
[ "$SELF_SIGNED" = 1 ] || [[ "$EMAIL" == ?*@?*.?* ]] || fail "give --email. Let's Encrypt uses it to warn you about certificate problems."
command -v apt-get >/dev/null || fail 'this installer supports Debian and Ubuntu.'
case "$(uname -m)" in
  x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;;
  *) fail "this processor ($(uname -m)) is not supported. A 64-bit system is needed." ;;
esac
exec 3<&0 </dev/null # only the login questions below may read the keyboard
SOURCE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$SOURCE/package-lock.json" ] || fail 'run this from the downloaded QSSR_Demo folder.'
[ "$SOURCE" != "$APP" ] || fail "run this from your download, not from $APP."

say 'Installing system packages'
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq nginx curl ca-certificates xz-utils openssl >/dev/null
[ "$SELF_SIGNED" = 1 ] || apt-get install -y -qq certbot >/dev/null
[ "$FIREWALL" = 0 ] || apt-get install -y -qq ufw >/dev/null

say 'Checking Node.js'
NODE=/opt/qssr-node/bin/node
if ! { [ -x "$NODE" ] && "$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)'; }; then
  base="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
  tmp="$(mktemp -d)"
  curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/sums"
  file="$(grep -oE "node-v[0-9.]+-linux-$ARCH\.tar\.xz" "$tmp/sums" | head -n1)"
  curl -fsSL "$base/$file" -o "$tmp/$file"
  (cd "$tmp" && grep " $file\$" sums | sha256sum -c --quiet -)
  rm -rf /opt/qssr-node && mkdir /opt/qssr-node
  tar -xJf "$tmp/$file" -C /opt/qssr-node --strip-components=1
  rm -rf "$tmp"
fi
export PATH="/opt/qssr-node/bin:$PATH"
echo "Node.js $("$NODE" --version)"

say 'Building QSSR'
id qssr >/dev/null 2>&1 || useradd --system --home-dir "$APP" --shell /usr/sbin/nologin qssr
# Build next to the running version, so a failed build changes nothing.
rm -rf "$APP.new" && mkdir "$APP.new"
tar -C "$SOURCE" --exclude=./node_modules --exclude=./dist --exclude=./dist-server --exclude=./data --exclude=./.env --exclude=./docs --exclude=./.git -cf - . | tar -C "$APP.new" -xf -
(cd "$APP.new" && npm ci --no-audit --no-fund --loglevel=error && npm run build --silent >/dev/null && npm prune --omit=dev --no-audit --no-fund --loglevel=error)
if [ -f "$APP/.env" ]; then cp -p "$APP/.env" "$APP.new/.env"; else
  sed -e 's/^HOST=.*/HOST=127.0.0.1/' -e 's/^TRUST_PROXY=.*/TRUST_PROXY=true/' -e "s|^PUBLIC_URL=.*|PUBLIC_URL=https://$DOMAIN|" -e "s/^SIGN_IN=.*/SIGN_IN=$SIGN_IN/" "$APP.new/.env.example" > "$APP.new/.env"
fi
grep -q "^PUBLIC_URL=https://$DOMAIN\$" "$APP.new/.env" || fail "$APP/.env has another PUBLIC_URL. Passkeys belong to one address: change it there on purpose, then run this again."
if ! grep -q '^ADMIN_PASSWORD_HASH=scrypt:' "$APP.new/.env"; then
  say 'Choose the administrator login for the control center'
  (cd "$APP.new" && "$NODE" dist-server/server/admin-setup.js <&3)
fi
mkdir -p "$APP.new/data"
[ ! -d "$APP/data" ] || cp -a "$APP/data/." "$APP.new/data/"
chown -R root:qssr "$APP.new" && chmod -R g+rX,o-rwx "$APP.new"
chown -R qssr:qssr "$APP.new/data" && chmod 700 "$APP.new/data"
chmod 640 "$APP.new/.env"

say 'Setting up HTTPS'
install -d -m 755 /var/www/qssr-acme
rm -f /etc/nginx/sites-enabled/default
if [ "$SELF_SIGNED" = 1 ]; then
  CERT=/etc/ssl/qssr
  if [ ! -f "$CERT/fullchain.pem" ]; then
    install -d -m 700 "$CERT"
    openssl req -x509 -newkey rsa:2048 -nodes -days 90 -subj "/CN=$DOMAIN" -addext "subjectAltName=DNS:$DOMAIN" -keyout "$CERT/privkey.pem" -out "$CERT/fullchain.pem" 2>/dev/null
  fi
else
  CERT="/etc/letsencrypt/live/$DOMAIN"
  if [ ! -f "$CERT/fullchain.pem" ]; then
    printf 'server { listen 80; listen [::]:80; server_name %s; location /.well-known/acme-challenge/ { root /var/www/qssr-acme; } }\n' "$DOMAIN" > /etc/nginx/sites-available/qssr
    ln -sf ../sites-available/qssr /etc/nginx/sites-enabled/qssr
    nginx -t -q && systemctl reload-or-restart nginx
    [ "$FIREWALL" = 0 ] || ! ufw status | grep '^Status: active' >/dev/null || { ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; }
    certbot certonly --webroot -w /var/www/qssr-acme -d "$DOMAIN" -m "$EMAIL" --agree-tos --non-interactive --deploy-hook 'systemctl reload nginx' \
      || fail "no certificate. Check that $DOMAIN points to this server and that port 80 reaches it from the Internet (router forwarding, no CGNAT)."
  fi
fi
sed -e "s/rooms\.example\.org/$DOMAIN/g" -e "s|/etc/letsencrypt/live/$DOMAIN|$CERT|g" "$SOURCE/deploy/nginx-qssr.conf" > /etc/nginx/sites-available/qssr
ln -sf ../sites-available/qssr /etc/nginx/sites-enabled/qssr
nginx -t -q

say 'Starting QSSR'
install -m 644 "$SOURCE/deploy/qssr.service" /etc/systemd/system/qssr.service
systemctl daemon-reload
if [ -d "$APP" ]; then systemctl stop qssr 2>/dev/null || true
  [ ! -d "$APP/data" ] || cp -a "$APP/data/." "$APP.new/data/" # accounts changed while building
  rm -rf "$APP.previous" && mv "$APP" "$APP.previous"
fi
mv "$APP.new" "$APP"
systemctl enable -q qssr
systemctl restart qssr
systemctl enable -q nginx
systemctl reload-or-restart nginx

if [ "$FIREWALL" = 1 ]; then
  say 'Setting up the firewall'
  # Keep whatever SSH port is in use, so this never locks you out.
  for p in $( (sshd -T 2>/dev/null || /usr/sbin/sshd -T 2>/dev/null || true) | awk '$1=="port"{print $2}'); do ufw allow "$p/tcp" >/dev/null; done
  ufw allow OpenSSH >/dev/null 2>&1 || ufw allow 22/tcp >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
  systemctl enable -q --now ufw # otherwise the service only becomes active after a reboot
fi

say 'Checking'
extra=(); [ "$SELF_SIGNED" = 0 ] || extra=(--cacert "$CERT/fullchain.pem")
answers() {
  local _
  for _ in $(seq 1 45); do
    if curl -fsS "${extra[@]}" --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health" 2>/dev/null | grep '"service":"qssr"' >/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
if ! answers; then
  journalctl -u qssr -n 20 --no-pager >&2 || true
  [ -d "$APP.previous" ] || fail 'QSSR did not start. The log above says why.'
  systemctl stop qssr || true
  rm -rf "$APP.failed" && mv "$APP" "$APP.failed" && mv "$APP.previous" "$APP"
  systemctl reset-failed qssr || true
  systemctl restart qssr || true
  if answers; then fail 'the new version did not start (the log above says why). The previous version is running again.'; fi
  fail "neither the new nor the previous version starts. The log above is from the new one, in $APP.failed."
fi
echo 'QSSR answers over HTTPS on this server.'

cat <<EOF

Done.
  Rooms:           https://$DOMAIN
  Control center:  on your own computer run
                       ssh -L 3002:127.0.0.1:3002 $(logname 2>/dev/null || echo user)@$DOMAIN
                   and open http://localhost:3002
  Settings:        $APP/.env   (then: sudo systemctl restart qssr)
  Log:             sudo journalctl -u qssr -f
  Back up:         $APP/data and $APP/.env

Now open https://$DOMAIN from a phone on mobile data. This script cannot check that it is reachable from outside.
EOF
