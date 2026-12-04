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
| `APP_PORT` | `8080` | Private local listen port (`1–65535`). Automatically drives `SERVER_ADDR=127.0.0.1:<APP_PORT>` in `bootstrap.yml` and `http://127.0.0.1:<APP_PORT>/healthz` in both workflows |
| `HEALTHCHECK_URL` | `http://127.0.0.1:<APP_PORT>/healthz` | Optional override for the local `/healthz` URL probed on the server after restart |
| `PUBLIC_HEALTHCHECK_URL` | *(empty — skipped)* | Optional public `/healthz` URL probed from the runner after restart to verify reverse proxy / tunnel reachability |
| `ALLOWED_ORIGINS` | `https://your-domain.example` | Used by `bootstrap.yml` when generating `origodrop.env` (ignored if `BOOTSTRAP_ENV` is provided) |
| `ADMIN_TOKEN` | *(empty)* | Optional admin notice token written by `bootstrap.yml` (ignored if `BOOTSTRAP_ENV` is provided) |
| `BOOTSTRAP_ENV` | *(empty)* | Optional full `origodrop.env` content for `bootstrap.yml` (transferred via `scp` temp file, never passed on command line) |

### Optional Variables (`Settings → Secrets and variables → Actions → Variables`)

| Variable | Default | Description |
| --- | --- | --- |
| `DEPLOY_DIR` | `/opt/origodrop` | Absolute deployment directory on the server (no `..` segments) |
| `SERVICE_NAME` | `origodrop` | `systemd` service name to restart |
| `ENV_FILE_NAME` | `origodrop.env` | Env filename inside `DEPLOY_DIR` used by `bootstrap.yml` (e.g. `.env`) |
| `APP_BIND_ALL` | `false` | Set `true` in `bootstrap.yml` to bind `:<APP_PORT>` instead of `127.0.0.1:<APP_PORT>` |
| `SERVER_ARCH` | `amd64` | Target Go architecture (`amd64` or `arm64`) |
| `SERVER_PORT` | `22` | SSH port (`1–65535`) |
| `VITE_APP_VERSION` | *(tag name or `v1.1`)* | Optional override for the frontend footer version |

### Production Approval Gate (Recommended)

The deploy job targets `environment: production`. To require manual approval before deploying:
1. Open `Settings → Environments → production`.
2. Enable **Required reviewers** and add yourself or your maintainers.

## 3. One-Time Server Setup

> **Prefer automated provisioning?** Use the manual-only workflow [`.github/workflows/bootstrap.yml`](../.github/workflows/bootstrap.yml) (`Actions → Bootstrap New Server → Run workflow`) to automatically create the `origodrop` user, optional `deploy` user + `authorized_keys`, directory permissions, `origodrop.env`, hardened `systemd` unit, `sudoers` rule, and initial binary deployment. Configure temporary `BOOTSTRAP_USER` and `BOOTSTRAP_SSH_KEY` secrets (plus optional `BOOTSTRAP_ENV` and `DEPLOY_SSH_PUBKEY` secrets so sensitive ports/tokens stay masked), run it once, then delete `BOOTSTRAP_SSH_KEY` afterward.
>
> **Already running OrigoDrop on this server?** Skip creating `origodrop.env` and `origodrop.service` below, and only apply the **Non-Root Deploy User Permissions** section if `SERVER_USER` is not `root`.

Create a dedicated unprivileged system user `origodrop` to run the service (separate from your SSH deploy user), then create the deployment directory and environment file (`.env` files are not read by the Go binary directly; `systemd` loads `EnvironmentFile`):

```bash
sudo useradd --system --no-create-home --shell /usr/sbin/nologin origodrop
sudo mkdir -p /opt/origodrop/data
sudo tee /opt/origodrop/origodrop.env >/dev/null <<'EOF'
SERVER_ADDR=127.0.0.1:8080
ALLOWED_ORIGINS=https://your-domain.example
TRUSTED_PROXIES=127.0.0.1/32,::1/128
ENABLE_RELAY=true
DRAIN_TIMEOUT=5m
STATS_FILE=/opt/origodrop/data/stats.json
NOTICES_FILE=/opt/origodrop/data/notices.json
ADMIN_TOKEN=
EOF
sudo chown root:origodrop /opt/origodrop/origodrop.env
sudo chmod 640 /opt/origodrop/origodrop.env
sudo chown origodrop:origodrop /opt/origodrop/data
sudo chmod 750 /opt/origodrop/data
```

Create `/etc/systemd/system/origodrop.service`:

```ini
[Unit]
Description=OrigoDrop E2EE Transfer Service
After=network.target

[Service]
Type=simple
User=origodrop
Group=origodrop
WorkingDirectory=/opt/origodrop
EnvironmentFile=/opt/origodrop/origodrop.env
ExecStart=/opt/origodrop/origodrop
Restart=always
RestartSec=2
TimeoutStopSec=310
KillSignal=SIGTERM
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/origodrop/data
CapabilityBoundingSet=
AmbientCapabilities=

[Install]
WantedBy=multi-user.target
```

Enable the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable origodrop
```

### Non-Root Deploy User Permissions

If `SERVER_USER` is not `root`, grant write access to `/opt/origodrop` (without changing ownership of `data/` or `origodrop.env`) and passwordless `sudo` strictly for restarting `origodrop`:

```bash
sudo chown <deploy_user>:origodrop /opt/origodrop
sudo chmod 755 /opt/origodrop
echo "<deploy_user> ALL=(root) NOPASSWD: $(command -v systemctl) restart origodrop" | sudo tee /etc/sudoers.d/origodrop-deploy
sudo chmod 440 /etc/sudoers.d/origodrop-deploy
```

Make sure either `curl` or `wget` is installed on the target host for the post-restart `/healthz` check.
