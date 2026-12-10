# Self-Hosted PostgreSQL & CI/CD Deployment Guide

## Architecture (Low-Storage Multi-App Linux Server)

- **One shared native PostgreSQL server** hosts all of your apps, with each app isolated in its own database and least-privilege role (no Docker image overhead).
- **One lightweight Node.js 22 process (`systemd`)** serves both `/api/*` and the pre-built React `dist/` bundle.
- **Minimal disk footprint on the server**: CI compiles `dist/` and `dist-server/`, and the server installs only production dependencies (`npm ci --omit=dev` — just `express` and `pg`, ~4 MB total).
- **Automatic SQL migrations**: On startup, the server applies pending migrations in `server/migrations/` automatically.

---

## 1. One-Time Shared PostgreSQL Setup on Your Linux Server

Install Node.js 22, `rsync`, and run the reusable shared PostgreSQL setup script:

```bash
sudo apt-get update && sudo apt-get install -y rsync
sudo bash deploy/setup-shared-postgres.sh finance_tracker finance_tracker
```

The script installs native PostgreSQL (if needed), creates database `finance_tracker` + role `finance_tracker`, revokes `PUBLIC` access so other apps can't read it, and prints the `DATABASE_URL` to place in `.env`.

> **Adding another app later on the same shared PostgreSQL server:**
> ```bash
> sudo bash deploy/setup-shared-postgres.sh my_second_app my_second_app
> ```

---

## 2. Configure App Environment & `systemd` Service

Create `/var/www/patrimoine-eur/.env` (owned by the service user, `chmod 600`):

```bash
sudo mkdir -p /var/www/patrimoine-eur
sudo cp .env.example /var/www/patrimoine-eur/.env
sudo chmod 600 /var/www/patrimoine-eur/.env
# Edit /var/www/patrimoine-eur/.env and paste DATABASE_URL (plus optional GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)
```

Install and enable the `systemd` service:

```bash
sudo cp deploy/patrimoine-eur.service /etc/systemd/system/patrimoine-eur.service
# Adjust User/Group/WorkingDirectory in the unit if different from www-data / /var/www/patrimoine-eur
sudo systemctl daemon-reload
sudo systemctl enable --now patrimoine-eur
```

To allow GitHub Actions (`DEPLOY_USER`) to restart the service without a password, add a narrow sudoers rule (`sudo visudo -f /etc/sudoers.d/patrimoine-eur`):

```text
deploy ALL=(root) NOPASSWD: /bin/systemctl restart patrimoine-eur
```

---

## 3. Reverse Proxy Example (Nginx)

```nginx
server {
    listen 80;
    server_name finance.example.com;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable HTTPS with Certbot (`sudo certbot --nginx -d finance.example.com`) so session cookies are transmitted securely over TLS.

---

## 4. Optional Google Sign-In Setup

Email & Password authentication works out of the box (the very first user who registers automatically becomes the approved Admin).

To also enable **Continue with Google**:
1. In Google Cloud Console → **APIs & Services → Credentials**, create an **OAuth 2.0 Client ID** (Web application).
2. Add Authorized Redirect URI: `https://finance.example.com/api/auth/google/callback` (matching `APP_URL`).
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `APP_URL` in `/var/www/patrimoine-eur/.env` and restart the service.

---

## 5. GitHub Actions CI/CD Secrets

Configure under **Settings → Secrets and variables → Actions** (or the **`production`** environment):

| Secret | Required | Description |
| --- | --- | --- |
| `DEPLOY_HOST` | Yes | Server IP address or domain |
| `DEPLOY_USER` | Yes | SSH username on the server |
| `DEPLOY_SSH_KEY` | Yes | Private SSH key matching `~/.ssh/authorized_keys` |
| `DEPLOY_PATH` | Yes | Target directory (e.g. `/var/www/patrimoine-eur`) |
| `DEPLOY_PORT` | No | SSH port (defaults to `22`) |
| `DEPLOY_KNOWN_HOSTS` | No | Output of `ssh-keyscan -H <host>` |
| `DEPLOY_POST_CMD` | No | Remote restart hook (e.g. `sudo systemctl restart patrimoine-eur`) |

---

## 6. Automated GitHub Releases

After every successful deployment to `main`, `.github/workflows/deploy.yml` automatically creates a new semantic-version Git tag and **GitHub Release** with generated release notes:
- Starts from `package.json` (`v2.0.0`) if no release tags exist yet.
- Automatically bumps **major** (`BREAKING CHANGE:` or `!:`), **minor** (`feat:`), or **patch** (fixes/refactors/chores) based on commits since the previous tag.
- Skips duplicate releases if the same commit is manually re-deployed, and supports manual bump overrides (`auto` / `patch` / `minor` / `major`) via **Actions → Deploy to Linux Server → Run workflow**.

---

## 7. Lightweight Daily PostgreSQL Backup

Add a root cron job (`sudo crontab -e`) to keep compressed nightly backups of all databases on your shared Postgres server (tiny — typically a few KB):

```cron
0 3 * * * sudo -u postgres pg_dumpall | gzip > /var/backups/postgres-all-$(date +\%F).sql.gz && find /var/backups -name 'postgres-all-*.sql.gz' -mtime +14 -delete
```
