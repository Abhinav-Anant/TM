# Single-server deploy (Ubuntu 22.04 or 24.04)

One box runs MongoDB (local only), the Node app (serves the API and the built web app on port 8000) and nginx (HTTPS in front).
About 2 GB of RAM is enough; the script adds 1 GB of swap.

Point your domain's A record at the server, then as root:

```bash
curl -fsSLO https://raw.githubusercontent.com/Abhinav-Anant/TM/main/deploy/server/install.sh
DOMAIN=tm.example.com bash install.sh
```

It enables the firewall (SSH, 80, 443), installs Node 22, MongoDB 8, nginx and a Let's Encrypt certificate, writes
`/opt/taskmanager/.env` with a random `JWT_SECRET` (only on the first run) and starts the `taskmanager` service.
Open `https://<domain>` and create the first account: it becomes the admin.

| Task | Command |
|---|---|
| Update to the latest code | re-run the same command (keeps `.env` and the database) |
| Logs | `journalctl -u taskmanager -f` |
| Restart after editing `.env` | `systemctl restart taskmanager` |
| Also answer on `http://<server ip>` (DNS trouble) | re-run with `IP_ACCESS=true` (plain http; `IP_ACCESS=false` turns it off) |
| Publish a new Android APK | from your PC: `scp task-manager.apk root@<server>:/opt/taskmanager/download/` (create the folder once with `mkdir -p`); served at `/download/task-manager.apk` |
| Back up now | `bash /opt/taskmanager/deploy/server/backup.sh` (also runs every night, keeps 14 in `/var/backups/taskmanager`) |
| Put a backup back | `bash /opt/taskmanager/deploy/server/restore.sh /var/backups/taskmanager/<folder>` (replaces the data; saves the current data first) |

Backups hold the database, `server/uploads` and `.env`. They are on the same disk, so copy that folder to another
machine or drive. Files kept in S3 (`STORAGE_DRIVER=s3`) are not included.

## A firm's own server

One firm, one server, one database. For a jewellery firm add `EDITION=jewellery` to the first install.

- **On the firm's premises:** `LOCAL=true bash install.sh` serves `http://<machine address>` on the shop's network with no
  domain or certificate. Traffic is not encrypted, so do not open that machine to the internet.
- **Without GitHub access:** run `bash scripts/package.sh` here, copy the file and `install.sh` over, then
  `PACKAGE=/root/taskmanager-<version>.tar.gz LOCAL=true EDITION=jewellery bash install.sh`. Updating is the same command
  with the new file. The machine still needs the internet for Ubuntu, Node and MongoDB packages.
- **AI:** add that firm's own `ANTHROPIC_API_KEY` to `.env`, so its use and cost are its own.
- **Jewellery settings:** after signing in, set the shop's name, address and GSTIN (Billing, Shop details) and the day's
  rate. `.env` can set `GST_RATE` (default 3) and `REPAIR_GST_RATE` (default 5).
- **Phone app:** `EDITION=jewellery EXPO_PUBLIC_API_URL=https://<their domain> eas build -p android` in `mobile/`.
Optional settings (email, WhatsApp, S3) are described in `.env.example`.

No domain yet? Use the server's IP through sslip.io, which resolves `<ip with dashes>.sslip.io` to that IP and can
get a certificate, e.g. for 203.0.113.5: `DOMAIN=203-0-113-5.sslip.io IP_ACCESS=true bash install.sh`.
