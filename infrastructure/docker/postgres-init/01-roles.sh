#!/bin/sh
# Docker entrypoint hook: applies roles.sql with passwords from the container environment.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner_password="$CONSENTOS_OWNER_PASSWORD" -v app_password="$CONSENTOS_APP_PASSWORD" -v platform_reader_password="$CONSENTOS_PLATFORM_READER_PASSWORD" \
  -f /docker-entrypoint-initdb.d/roles.sql.in
