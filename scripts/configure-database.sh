#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
set -C

for file in .env backend/.env.database backend/.env.migrations; do
    if [ -e "$file" ] || [ -L "$file" ]; then
        echo "$file already exists. Preserve it and configure the credentials using docs/DATABASE.md." >&2
        exit 1
    fi
done

admin_password=$(openssl rand -hex 24)
app_password=$(openssl rand -hex 24)
migration_password=$(openssl rand -hex 24)

{
    sed '/_PASSWORD=$/d' .env.example
    printf 'FIXORA_POSTGRES_PASSWORD=%s\n' "$admin_password"
    printf 'FIXORA_DB_PASSWORD=%s\n' "$app_password"
    printf 'FIXORA_MIGRATION_DB_PASSWORD=%s\n' "$migration_password"
} > .env
{
    cat backend/.env.database.example
    printf 'FIXORA_DB_PASSWORD=%s\n' "$app_password"
} > backend/.env.database
{
    cat backend/.env.migrations.example
    printf 'FIXORA_MIGRATION_DB_PASSWORD=%s\n' "$migration_password"
} > backend/.env.migrations

echo "Created private local database settings in .env, backend/.env.database and backend/.env.migrations."
