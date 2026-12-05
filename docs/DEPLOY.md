# Automated Single-Binary Deployment Guide

OrigoDrop includes a GitHub Actions workflow ([`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml)) that compiles a static Linux Go binary with embedded frontend assets, uploads it over SSH, restarts the `systemd` service, verifies `/healthz`, and rolls back automatically if startup or health checks fail.

## 1. Trigger Conditions

Deployment runs only on:
- **Version tag push**: `v*` (e.g. `git tag v1.1.0 && git push origin v1.1.0`, or publishing a GitHub Release).
- **Manual trigger**: `Actions → Deploy Binary → Run workflow`.

Regular pushes to `main` and Pull Requests run [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) only and do not touch production.

If deploy secrets are not configured:
- Tag pushes emit a warning, record a notice in the job summary, and skip deployment cleanly.
- Manual `workflow_dispatch` runs fail immediately so misconfigurations are never silently ignored.

## 2. GitHub Repository Configuration

### Required Secrets (`Settings → Secrets and variables → Actions → Secrets`)

| Secret | Description |
| --- | --- |
| `SERVER_HOST` | Target server hostname or IP address |
| `SERVER_USER` | SSH login user (dedicated non-root user recommended; `root` also supported) |
| `SERVER_SSH_KEY` | Private SSH key authorized on the server |
| `SERVER_KNOWN_HOSTS` | Host public key entry for strict host verification (`StrictHostKeyChecking=yes`) |

Generate `SERVER_KNOWN_HOSTS` from a trusted machine:

```bash
ssh-keyscan -H -p 22 your.server.example
```

Replace `22` with your SSH port if customized, and paste the output into `SERVER_KNOWN_HOSTS`.

### Optional Secrets (`Settings → Secrets and variables → Actions → Secrets`)

Store custom local ports or public URLs as **Secrets** (not Variables) so they are masked in Actions logs and never exposed in the public repository:

| Secret | Default | Description |
| --- | --- | --- |
| `APP_PORT` | `8080` | Private local listen port (`1–65535`); automatically used for `http://127.0.0.1:<APP_PORT>/healthz`. **Must match the port configured in your server env file** (otherwise healthcheck will fail and trigger rollback) |
| `HEALTHCHECK_URL` | `http://127.0.0.1:<APP_PORT>/healthz` | Optional override for the local `/healthz` URL probed on the server after restart |
| `PUBLIC_HEALTHCHECK_URL` | *(empty — skipped)* | Optional public `/healthz` URL probed from the runner after restart to verify reverse proxy / tunnel reachability |

### Optional Variables (`Settings → Secrets and variables → Actions → Variables`)

| Variable | Default | Description |
| --- | --- | --- |
| `DEPLOY_DIR` | `/opt/origodrop` | Absolute deployment directory on the server (no `..` segments) |
| `SERVICE_NAME` | `origodrop` | `systemd` service name to restart |
| `SERVER_ARCH` | `amd64` | Target Go architecture (`amd64` or `arm64`) |
| `SERVER_PORT` | `22` | SSH port (`1–65535`) |
| `VITE_APP_VERSION` | *(tag name or `v1.2.4`)* | Optional override for the frontend footer version |

### Production Approval Gate (Strongly Recommended)

Because `workflow_dispatch` can be triggered from any branch, always protect the `production` environment with manual approval:
1. Open `Settings → Environments → production`.
2. Enable **Required reviewers** and add yourself or your maintainers.

## 3. One-Time Server Setup

### Option A: Fresh Server (One-Command Init Script)

Run [`scripts/init-server.sh`](../scripts/init-server.sh) once on a new Linux server as `root`:

```bash
sudo bash scripts/init-server.sh
```

The interactive script creates the unprivileged `origodrop` system user, optional `deploy` SSH user + `authorized_keys`, `/opt/origodrop/data`, `origodrop.env` (never overwriting an existing file), a hardened `systemd` unit, and the minimal `sudoers` restart rule.

### Option B: Already-Deployed Server

Skip creating `origodrop.env` and `origodrop.service`. If `SERVER_USER` is not `root`, only grant write access to `/opt/origodrop` (without changing ownership of `data/` or `origodrop.env`) and passwordless `sudo` strictly for restarting `origodrop`:

```bash
sudo chown <deploy_user>:origodrop /opt/origodrop
sudo chmod 755 /opt/origodrop
echo "<deploy_user> ALL=(root) NOPASSWD: $(command -v systemctl) restart origodrop" | sudo tee /etc/sudoers.d/origodrop-deploy
sudo chmod 440 /etc/sudoers.d/origodrop-deploy
```

Make sure either `curl` or `wget` is installed on the target host for the post-restart `/healthz` check.
