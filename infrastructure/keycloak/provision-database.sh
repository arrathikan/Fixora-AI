#!/bin/sh
set -eu

: "${FIXORA_KC_DB_PASSWORD:?Set the Keycloak database password}"
: "${FIXORA_KC_ADMIN_PASSWORD:?Set the Keycloak bootstrap admin password}"
: "${FIXORA_WEB_CLIENT_SECRET:?Set the confidential web client secret}"
if [ "$FIXORA_KC_DB_USER" = "$POSTGRES_USER" ] ||
   [ "$FIXORA_KC_DB_USER" = "$FIXORA_DB_USER" ] ||
   [ "$FIXORA_KC_DB_USER" = "$FIXORA_MIGRATION_DB_USER" ] ||
   [ "$FIXORA_KC_DATABASE" = "$POSTGRES_DB" ] ||
   [ "$FIXORA_KC_DATABASE" = postgres ] || [ "$FIXORA_KC_DATABASE" = template0 ] ||
   [ "$FIXORA_KC_DATABASE" = template1 ]; then
    echo "Keycloak requires its own database and database role" >&2
    exit 1
fi

export PGPASSWORD="$POSTGRES_PASSWORD"
psql -h postgres -U "$POSTGRES_USER" -d postgres -Xq --set=ON_ERROR_STOP=1 \
    --set=VERBOSITY=terse <<'SQL'
\getenv identity_database FIXORA_KC_DATABASE
\getenv identity_owner FIXORA_KC_DB_USER
\getenv identity_password FIXORA_KC_DB_PASSWORD
\getenv application_database POSTGRES_DB
\getenv app_user FIXORA_DB_USER
\getenv migration_user FIXORA_MIGRATION_DB_USER

SET log_min_error_statement = 'panic';
-- A session advisory lock serializes provisioning for this local cluster.
SELECT pg_advisory_lock(281350429);
SELECT format(
    'CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L',
    :'identity_owner', :'identity_password'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'identity_owner')
\gexec

-- Refuse unexpected pre-existing privileges or ownership rather than modifying a foreign role.
SELECT (NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
        AND NOT rolbypassrls AND rolcanlogin AND NOT rolinherit
        AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid)) AS role_ok
FROM pg_roles WHERE rolname = :'identity_owner'
\gset
\if :role_ok
\else
    \echo 'Existing identity role is not the expected restricted login'
    SELECT 1 / 0;
\endif

SELECT format('CREATE DATABASE %I OWNER %I', :'identity_database', :'identity_owner')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'identity_database')
\gexec
SELECT (pg_get_userbyid(datdba) = :'identity_owner') AS owner_ok
FROM pg_database WHERE datname = :'identity_database'
\gset
\if :owner_ok
\else
    \echo 'Existing identity database has an unexpected owner'
    SELECT 1 / 0;
\endif

REVOKE ALL ON DATABASE :"identity_database" FROM PUBLIC, :"app_user", :"migration_user";
REVOKE ALL ON DATABASE :"application_database" FROM :"identity_owner";
SELECT pg_advisory_unlock(281350429);
SQL

# Check existing credentials too; initialization never silently rotates an existing login.
PGPASSWORD="$FIXORA_KC_DB_PASSWORD" psql -h postgres -U "$FIXORA_KC_DB_USER" \
    -d "$FIXORA_KC_DATABASE" -XAtq --set=ON_ERROR_STOP=1 -c 'SELECT 1' >/dev/null
echo "Keycloak database and role are ready."
