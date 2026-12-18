#!/bin/sh
set -eu

if [ "$POSTGRES_USER" = "$FIXORA_DB_USER" ] ||
   [ "$POSTGRES_USER" = "$FIXORA_MIGRATION_DB_USER" ] ||
   [ "$FIXORA_DB_USER" = "$FIXORA_MIGRATION_DB_USER" ]; then
    echo "PostgreSQL bootstrap, migration and runtime users must be different" >&2
    exit 1
fi
if [ "$POSTGRES_PASSWORD" = "$FIXORA_DB_PASSWORD" ] ||
   [ "$POSTGRES_PASSWORD" = "$FIXORA_MIGRATION_DB_PASSWORD" ] ||
   [ "$FIXORA_DB_PASSWORD" = "$FIXORA_MIGRATION_DB_PASSWORD" ]; then
    echo "Use a different password for each PostgreSQL role" >&2
    exit 1
fi

psql --no-psqlrc --set=ON_ERROR_STOP=1 --set=VERBOSITY=terse \
    --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv database POSTGRES_DB
\getenv runtime_user FIXORA_DB_USER
\getenv runtime_password FIXORA_DB_PASSWORD
\getenv migration_user FIXORA_MIGRATION_DB_USER
\getenv migration_password FIXORA_MIGRATION_DB_PASSWORD

BEGIN;
SET LOCAL log_min_error_statement = 'panic';
CREATE ROLE :"migration_user" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD :'migration_password';
CREATE ROLE :"runtime_user" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD :'runtime_password';

REVOKE CONNECT, TEMPORARY ON DATABASE postgres, template1 FROM PUBLIC;
REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"database" TO :"migration_user", :"runtime_user";
REVOKE ALL ON SCHEMA public FROM PUBLIC;

CREATE SCHEMA extensions;
CREATE EXTENSION vector WITH SCHEMA extensions;
CREATE EXTENSION postgis WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO :"migration_user", :"runtime_user";
GRANT SELECT ON extensions.spatial_ref_sys TO :"migration_user", :"runtime_user";

CREATE SCHEMA fixora AUTHORIZATION :"migration_user";
CREATE SCHEMA fixora_migrations AUTHORIZATION :"migration_user";
ALTER ROLE :"runtime_user" IN DATABASE :"database" SET search_path TO fixora, extensions;
ALTER ROLE :"migration_user" IN DATABASE :"database" SET search_path TO extensions;
COMMIT;
SQL
