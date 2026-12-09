# CI/CD & Linux Server Deployment Guide

## Workflow Overview

1. **Pull Request → CI (`.github/workflows/ci.yml`)**
   - Opening or updating a PR targeting `main` automatically runs:
     - `npm ci`
     - `npm run lint` (`tsc --noEmit` + `eslint firestore.rules`)
     - `npm test` (unit tests)
     - `npm run build` (Vite production build)
2. **Manual Approval & Merge**
   - Review the PR and verify all CI checks are green, then merge into `main`.
   - *(Note: Native GitHub Branch Protection Rules and Environment Required Reviewers require GitHub Pro or a public repository; on a private GitHub Free repo, your manual PR merge into `main` serves as the approval gate.)*
3. **Merge to `main` → CD (`.github/workflows/deploy.yml`)**
   - Pushing/merging to `main` (or triggering **Actions → Deploy to Linux Server → Run workflow**) re-verifies lint, tests, and build, uploads the `dist/` artifact, and syncs `dist/` to your Linux server over SSH + `rsync`.

---

## Required GitHub Secrets

Configure these under **Settings → Secrets and variables → Actions** (or inside the **`production`** environment):

| Secret | Required | Description |
| --- | --- | --- |
| `DEPLOY_HOST` | Yes | Server IP address or domain (e.g. `203.0.113.10` or `finance.example.com`) |
| `DEPLOY_USER` | Yes | SSH username on the server (e.g. `deploy`) |
| `DEPLOY_SSH_KEY` | Yes | Private SSH key matching `~/.ssh/authorized_keys` on the server (dedicated Ed25519 deploy key recommended) |
| `DEPLOY_PATH` | Yes | Target web root directory on the server (e.g. `/var/www/patrimoine-eur`) |
| `DEPLOY_PORT` | No | SSH port (defaults to `22`) |
| `DEPLOY_KNOWN_HOSTS` | No | Output of `ssh-keyscan -H <host>` to pin host key verification (falls back to `ssh-keyscan` if omitted) |
| `DEPLOY_POST_CMD` | No | Optional remote command after `rsync` (e.g. `sudo systemctl reload nginx`) |

---

## Example Server Setup (Nginx SPA)

```nginx
server {
    listen 80;
    server_name finance.example.com;

    root /var/www/patrimoine-eur;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Ensure `rsync` is installed on the Linux server (`sudo apt-get install -y rsync`) and that `DEPLOY_USER` owns `DEPLOY_PATH`.
Remember to also deploy updated Firestore Security Rules via Firebase CLI whenever `firestore.rules` changes:

```bash
firebase deploy --only firestore:rules
```
