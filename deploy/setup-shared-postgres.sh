#!/usr/bin/env bash
# Sets up a single shared native PostgreSQL server on Ubuntu/Debian and creates
# an isolated database + least-privilege user for an application.
#
# Usage:
#   sudo ./deploy/setup-shared-postgres.sh [db_name] [db_user]
# Example (finance-tracker):
#   sudo ./deploy/setup-shared-postgres.sh finance_tracker finance_tracker
# Example (future app on the same shared PostgreSQL server):
#   sudo ./deploy/setup-shared-postgres.sh another_app another_app

set -euo pipefail

DB_NAME="${1:-finance_tracker}"
DB_USER="${2:-finance_tracker}"

if [[ ! "$DB_NAME" =~ ^[a-z][a-z0-9_]{0,62}$ ]]; then
  echo "Error: db_name must match ^[a-z][a-z0-9_]{0,62}$" >&2
  exit 1
fi
if [[ ! "$DB_USER" =~ ^[a-z][a-z0-9_]{0,62}$ ]]; then
  echo "Error: db_user must match ^[a-z][a-z0-9_]{0,62}$" >&2
  exit 1
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "Installing PostgreSQL..."
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql postgresql-contrib
fi

systemctl enable --now postgresql

DB_PASSWORD="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 32)"

ROLE_EXISTS="$(su - postgres -c "psql -tAc \"SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'\"")"
if [ "$ROLE_EXISTS" = "1" ]; then
  echo "Role '${DB_USER}' already exists; skipping password creation."
  EXISTING_ROLE=1
else
  su - postgres -c "psql -v ON_ERROR_STOP=1 -c \"CREATE ROLE ${DB_USER} WITH LOGIN PASSWORD '${DB_PASSWORD}';\""
  EXISTING_ROLE=0
fi

DB_EXISTS="$(su - postgres -c "psql -tAc \"SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'\"")"
if [ "$DB_EXISTS" != "1" ]; then
  su - postgres -c "psql -v ON_ERROR_STOP=1 -c \"CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};\""
fi

# Isolate the database so other app users on this shared Postgres instance cannot connect to it
su - postgres -c "psql -v ON_ERROR_STOP=1 -c \"REVOKE ALL ON DATABASE ${DB_NAME} FROM PUBLIC;\""
su - postgres -c "psql -v ON_ERROR_STOP=1 -c \"GRANT ALL PRIVILEGES ON DATABASE ${DB_NAME} TO ${DB_USER};\""

echo ""
echo "Shared PostgreSQL database '${DB_NAME}' is ready."
if [ "$EXISTING_ROLE" = "0" ]; then
  echo "Add this to your app's .env file:"
  echo "DATABASE_URL=\"postgres://${DB_USER}:${DB_PASSWORD}@127.0.0.1:5432/${DB_NAME}\""
else
  echo "Role '${DB_USER}' already existed; use its existing password in DATABASE_URL."
fi
