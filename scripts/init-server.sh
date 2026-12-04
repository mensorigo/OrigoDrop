#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run as root (e.g. sudo bash scripts/init-server.sh)" >&2
  exit 1
fi

DEPLOY_DIR="${DEPLOY_DIR:-/opt/origodrop}"
SERVICE_NAME="${SERVICE_NAME:-origodrop}"
ENV_FILE_NAME="${ENV_FILE_NAME:-origodrop.env}"
APP_PORT="${APP_PORT:-}"
APP_BIND_ALL="${APP_BIND_ALL:-}"
ALLOWED_ORIGINS="${ALLOWED_ORIGINS:-}"
DEPLOY_USER="${DEPLOY_USER:-}"
DEPLOY_SSH_PUBKEY="${DEPLOY_SSH_PUBKEY:-}"

if [ -t 0 ]; then
  read -r -p "Deploy directory [${DEPLOY_DIR}]: " input && DEPLOY_DIR="${input:-$DEPLOY_DIR}"
  read -r -p "Systemd service name [${SERVICE_NAME}]: " input && SERVICE_NAME="${input:-$SERVICE_NAME}"
  read -r -p "Listen port [${APP_PORT:-8080}]: " input && APP_PORT="${input:-${APP_PORT:-8080}}"
  read -r -p "Bind all interfaces (:<port>) instead of 127.0.0.1? [y/N]: " input
  if [[ "${input:-n}" =~ ^[Yy]$ ]]; then APP_BIND_ALL="true"; else APP_BIND_ALL="${APP_BIND_ALL:-false}"; fi
  read -r -p "Allowed origins (comma-separated, e.g. https://drop.example.com): " input && ALLOWED_ORIGINS="${input:-$ALLOWED_ORIGINS}"
  read -r -p "Dedicated SSH deploy user (enter 'root' to skip) [${DEPLOY_USER:-deploy}]: " input && DEPLOY_USER="${input:-${DEPLOY_USER:-deploy}}"
  if [ -n "${DEPLOY_USER}" ] && [ "${DEPLOY_USER}" != "root" ] && [ -z "${DEPLOY_SSH_PUBKEY}" ]; then
    read -r -p "Public SSH key for ${DEPLOY_USER} (optional, paste ssh-ed25519 ...): " input && DEPLOY_SSH_PUBKEY="${input:-}"
  fi
else
  APP_PORT="${APP_PORT:-8080}"
  APP_BIND_ALL="${APP_BIND_ALL:-false}"
  ALLOWED_ORIGINS="${ALLOWED_ORIGINS:-https://your-domain.example}"
fi

if ! [[ "$DEPLOY_DIR" =~ ^/[a-zA-Z0-9._/-]+$ ]] || [[ "/${DEPLOY_DIR}/" == *"/../"* ]]; then
  echo "Invalid DEPLOY_DIR: must be a safe absolute path without '..' segments" >&2
  exit 1
fi
if ! [[ "$SERVICE_NAME" =~ ^[a-zA-Z0-9._@-]+$ ]]; then
  echo "Invalid SERVICE_NAME: ${SERVICE_NAME}" >&2
  exit 1
fi
if ! [[ "$ENV_FILE_NAME" =~ ^[a-zA-Z0-9._-]+$ ]] || [ "$ENV_FILE_NAME" = "." ] || [ "$ENV_FILE_NAME" = ".." ]; then
  echo "Invalid ENV_FILE_NAME: ${ENV_FILE_NAME}" >&2
  exit 1
fi
if [ -n "${DEPLOY_USER}" ] && ! [[ "$DEPLOY_USER" =~ ^[A-Za-z0-9_][A-Za-z0-9._-]*$ ]]; then
  echo "Invalid DEPLOY_USER: ${DEPLOY_USER}" >&2
  exit 1
fi
if [ -n "${DEPLOY_SSH_PUBKEY}" ]; then
  DEPLOY_SSH_PUBKEY="$(printf '%s' "${DEPLOY_SSH_PUBKEY}" | tr -d '\r')"
  if [[ "$DEPLOY_SSH_PUBKEY" == *$'\n'* ]]; then
    echo "Invalid DEPLOY_SSH_PUBKEY: must be a single line" >&2
    exit 1
  fi
fi
if ! [[ "$APP_PORT" =~ ^[0-9]+$ ]] || [ "$APP_PORT" -lt 1 ] || [ "$APP_PORT" -gt 65535 ]; then
  echo "Invalid APP_PORT: ${APP_PORT}" >&2
  exit 1
fi

if [ "$APP_BIND_ALL" = "true" ]; then
  LISTEN_ADDR=":${APP_PORT}"
else
  LISTEN_ADDR="127.0.0.1:${APP_PORT}"
fi

if ! id -u origodrop >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin origodrop
fi

if [ -n "${DEPLOY_USER}" ] && [ "${DEPLOY_USER}" != "root" ]; then
  if ! id -u "${DEPLOY_USER}" >/dev/null 2>&1; then
    useradd --create-home --shell /bin/bash "${DEPLOY_USER}"
  fi
  if [ -n "${DEPLOY_SSH_PUBKEY}" ]; then
    DEPLOY_HOME="$(getent passwd "${DEPLOY_USER}" | cut -d: -f6)"
    mkdir -p "${DEPLOY_HOME}/.ssh"
    chmod 700 "${DEPLOY_HOME}/.ssh"
    touch "${DEPLOY_HOME}/.ssh/authorized_keys"
    if ! grep -qxF "${DEPLOY_SSH_PUBKEY}" "${DEPLOY_HOME}/.ssh/authorized_keys"; then
      printf '%s\n' "${DEPLOY_SSH_PUBKEY}" >> "${DEPLOY_HOME}/.ssh/authorized_keys"
    fi
    chmod 600 "${DEPLOY_HOME}/.ssh/authorized_keys"
    chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "${DEPLOY_HOME}/.ssh"
  fi
fi

mkdir -p "${DEPLOY_DIR}/data"
chown origodrop:origodrop "${DEPLOY_DIR}/data"
chmod 750 "${DEPLOY_DIR}/data"

ENV_FILE="${DEPLOY_DIR}/${ENV_FILE_NAME}"
if [ ! -f "${ENV_FILE}" ]; then
  cat > "${ENV_FILE}" <<EOF
SERVER_ADDR=${LISTEN_ADDR}
ALLOWED_ORIGINS=${ALLOWED_ORIGINS:-https://your-domain.example}
TRUSTED_PROXIES=127.0.0.1/32,::1/128
ENABLE_RELAY=true
DRAIN_TIMEOUT=5m
STATS_FILE=${DEPLOY_DIR}/data/stats.json
NOTICES_FILE=${DEPLOY_DIR}/data/notices.json
ADMIN_TOKEN=
EOF
  chown root:origodrop "${ENV_FILE}"
  chmod 640 "${ENV_FILE}"
  echo "Created ${ENV_FILE}"
else
  echo "Keeping existing ${ENV_FILE}"
fi

if [ -n "${DEPLOY_USER}" ] && [ "${DEPLOY_USER}" != "root" ]; then
  chown "${DEPLOY_USER}:origodrop" "${DEPLOY_DIR}"
  chmod 755 "${DEPLOY_DIR}"
  SYSTEMCTL_BIN="$(readlink -f "$(command -v systemctl)")"
  SUDOERS_FILE="/etc/sudoers.d/${SERVICE_NAME}-deploy"
  TMP_SUDOERS="$(mktemp)"
  trap 'rm -f "${TMP_SUDOERS}"' EXIT
  printf '%s ALL=(root) NOPASSWD: %s restart %s\n' "${DEPLOY_USER}" "${SYSTEMCTL_BIN}" "${SERVICE_NAME}" \
    > "${TMP_SUDOERS}"
  chmod 440 "${TMP_SUDOERS}"
  if command -v visudo >/dev/null 2>&1; then
    visudo -cf "${TMP_SUDOERS}" >/dev/null
  fi
  mv -f "${TMP_SUDOERS}" "${SUDOERS_FILE}"
  trap - EXIT
else
  chown root:origodrop "${DEPLOY_DIR}"
  chmod 755 "${DEPLOY_DIR}"
fi

cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=OrigoDrop E2EE Transfer Service
After=network.target

[Service]
Type=simple
User=origodrop
Group=origodrop
WorkingDirectory=${DEPLOY_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=${DEPLOY_DIR}/origodrop
Restart=on-failure
RestartSec=5s
TimeoutStopSec=310
KillSignal=SIGTERM
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=${DEPLOY_DIR}/data
CapabilityBoundingSet=
AmbientCapabilities=

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}"

echo ""
echo "Server initialized successfully!"
echo "Next steps:"
echo "  1. Review ${ENV_FILE} if needed."
echo "  2. Configure GitHub Secrets for deploy.yml: SERVER_HOST, SERVER_USER, SERVER_SSH_KEY, SERVER_KNOWN_HOSTS, APP_PORT"
echo "  3. Trigger 'Actions -> Deploy Binary -> Run workflow' or push a v* tag."
