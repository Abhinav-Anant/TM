#!/usr/bin/env bash
# One-box install on Ubuntu 22.04 or 24.04: firewall, swap, Node 22, MongoDB 8 (local only), nginx, HTTPS.
# Safe to re-run; a second run updates the code and keeps .env and the database.
#   sudo DOMAIN=tm.example.com bash install.sh
# Optional: REPO=<git url>  BRANCH=<branch>
#           SUPERADMIN_PASSWORD=<password> on the FIRST install gives this server its own superadmin password
#           EDITION=jewellery on the FIRST install makes this a jewellery server (default: isp)
#           LOCAL=true for a machine on the firm's own premises: no domain or certificate, http://<its address>
#           PACKAGE=<file.tar.gz> installs from scripts/package.sh output instead of GitHub
#           IP_ACCESS=true also serves the app on http://<server ip> (stays on until IP_ACCESS=false)
set -euo pipefail

LOCAL=${LOCAL:-false}
if [ "$LOCAL" = true ]; then
    DOMAIN=${DOMAIN:-$(hostname -I | awk '{print $1}')}
    IP_ACCESS=true
    URL="http://$DOMAIN"
else
    DOMAIN=${DOMAIN:?set DOMAIN, e.g. DOMAIN=tm.example.com (or LOCAL=true on the premises)}
    URL="https://$DOMAIN"
fi
REPO=${REPO:-https://github.com/Abhinav-Anant/TM.git}
BRANCH=${BRANCH:-main}
APP=/opt/taskmanager
export DEBIAN_FRONTEND=noninteractive

echo "== firewall (SSH first, so this can never lock you out)"
ufw allow OpenSSH
ufw allow 'Nginx Full' 2>/dev/null || { ufw allow 80/tcp; ufw allow 443/tcp; }
ufw --force enable

echo "== swap"
if ! swapon --show | grep -q .; then
    fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "== packages"
apt-get update -q
apt-get install -yq curl gnupg git nginx certbot python3-certbot-nginx

if ! command -v node >/dev/null || [[ $(node -v) != v22.* ]]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -yq nodejs
fi

if ! command -v mongod >/dev/null; then
    curl -fsSL https://www.mongodb.org/static/pgp/server-8.0.asc | gpg --dearmor -o /usr/share/keyrings/mongodb-server-8.0.gpg
    echo "deb [ signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] https://repo.mongodb.org/apt/ubuntu $(. /etc/os-release; echo "$VERSION_CODENAME")/mongodb-org/8.0 multiverse" \
        > /etc/apt/sources.list.d/mongodb-org-8.0.list
    apt-get update -q
    apt-get install -yq mongodb-org
fi
# Default config listens on 127.0.0.1 only; keep the cache small on a 2 GB box.
grep -q 'cacheSizeGB' /etc/mongod.conf || sed -i 's/^storage:/storage:\n  wiredTiger:\n    engineConfig:\n      cacheSizeGB: 0.4/' /etc/mongod.conf
systemctl enable --now mongod

echo "== app"
id tm >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin tm
git config --global --add safe.directory "$APP"
if [ -n "${PACKAGE:-}" ]; then
    mkdir -p "$APP" && tar -xzf "$PACKAGE" -C "$APP"
elif [ -d "$APP/.git" ]; then
    git -C "$APP" fetch -q origin "$BRANCH" && git -C "$APP" checkout -q -B "$BRANCH" FETCH_HEAD
else
    git clone -q --branch "$BRANCH" "$REPO" "$APP"
fi
cd "$APP"
npm ci --omit=dev --no-audit --no-fund
npm ci --prefix client --no-audit --no-fund
# Build beside the live files and swap at the end, so a failed build leaves the running site alone. The larger
# memory limit is for small servers, where Node's default is too little for this build.
NODE_OPTIONS=--max-old-space-size=2048 npm run build --prefix client -- --outDir dist-new
rm -rf client/dist && mv client/dist-new client/dist

if [ ! -f .env ]; then
    cat > .env <<EOF
MONGO_URI=mongodb://127.0.0.1:27017/taskmanager
JWT_SECRET=$(openssl rand -hex 48)
PORT=8000
CLIENT_URL=$URL
CORS_ORIGINS=
COOKIE_SECURE=true
ALLOW_SIGNUP=false
STORAGE_DRIVER=local
DEFAULT_COUNTRY_CODE=91
EDITION=${EDITION:-isp}
EOF
    # Only the hash is kept, and it is read once, when the account is first created.
    if [ -n "${SUPERADMIN_PASSWORD:-}" ]; then
        echo "SUPERADMIN_PASSWORD_HASH=$(P="$SUPERADMIN_PASSWORD" node -e 'require("bcryptjs").hash(process.env.P, 12).then((h) => console.log(h))')" >> .env
    else
        echo "warning: no SUPERADMIN_PASSWORD given, this server uses the shared superadmin password"
    fi
fi
chmod 600 .env
mkdir -p server/uploads
chown -R tm:tm "$APP"

install -m 644 deploy/server/taskmanager.service /etc/systemd/system/taskmanager.service
systemctl daemon-reload
systemctl enable taskmanager
systemctl restart taskmanager

echo "== nightly backup"
install -m 755 /dev/stdin /etc/cron.daily/taskmanager-backup <<EOF
#!/bin/sh
APP=$APP bash $APP/deploy/server/backup.sh >> /var/log/taskmanager-backup.log 2>&1
EOF

echo "== nginx + HTTPS"
if [ ! -f /etc/nginx/sites-available/taskmanager ]; then
    sed "s/tm.example.com/$DOMAIN/" deploy/server/nginx-taskmanager.conf > /etc/nginx/sites-available/taskmanager
fi
ln -sf /etc/nginx/sites-available/taskmanager /etc/nginx/sites-enabled/taskmanager
rm -f /etc/nginx/sites-enabled/default
if [ "${IP_ACCESS:-}" = true ]; then
    install -m 644 deploy/server/nginx-ip-access.conf /etc/nginx/sites-available/taskmanager-ip
    ln -sf /etc/nginx/sites-available/taskmanager-ip /etc/nginx/sites-enabled/taskmanager-ip
elif [ "${IP_ACCESS:-}" = false ]; then
    rm -f /etc/nginx/sites-enabled/taskmanager-ip
fi
nginx -t && systemctl reload nginx
if [ "$LOCAL" != true ]; then
    certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect
fi

echo "== done: $URL (sign in as the superadmin, then add the firm's admins on the Team page)"
