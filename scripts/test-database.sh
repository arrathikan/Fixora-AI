#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

suffix=$(openssl rand -hex 6)
project="fixora-test-$suffix"
export FIXORA_POSTGRES_CONTAINER="$project-postgres"
export FIXORA_POSTGRES_DATABASE="fixora_test_$suffix"
export FIXORA_POSTGRES_PORT=0
export FIXORA_POSTGRES_USER=fixora_admin
export FIXORA_DB_USER=fixora_app
export FIXORA_MIGRATION_DB_USER=fixora_migrator
FIXORA_POSTGRES_PASSWORD=$(openssl rand -hex 24)
FIXORA_DB_PASSWORD=$(openssl rand -hex 24)
FIXORA_MIGRATION_DB_PASSWORD=$(openssl rand -hex 24)
export FIXORA_POSTGRES_PASSWORD FIXORA_DB_PASSWORD FIXORA_MIGRATION_DB_PASSWORD

compose() {
    docker compose --project-name "$project" --env-file /dev/null "$@"
}

get_port() {
    address=$(compose port postgres 5432)
    case "$address" in
        127.0.0.1:[1-9]*) printf '%s\n' "${address##*:}" ;;
        *) echo "Expected a dynamically allocated loopback port" >&2; return 1 ;;
    esac
}

cleanup() {
    result=$?
    trap - EXIT
    if ! compose down --volumes; then
        result=1
    fi
    exit "$result"
}

docker info --format 'Docker daemon {{.OSType}}/{{.Architecture}}'
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

compose up --build --wait --wait-timeout 90 postgres
port=$(get_port)

export FIXORA_DISPOSABLE_DATABASE="$FIXORA_POSTGRES_DATABASE"
export FIXORA_DB_HOST=127.0.0.1
export FIXORA_DB_PORT="$port"
export FIXORA_DB_DATABASE="$FIXORA_POSTGRES_DATABASE"
export FIXORA_DB_SSLMODE=disable
export FIXORA_MIGRATION_DB_HOST="$FIXORA_DB_HOST"
export FIXORA_MIGRATION_DB_PORT="$FIXORA_DB_PORT"
export FIXORA_MIGRATION_DB_DATABASE="$FIXORA_DB_DATABASE"
export FIXORA_MIGRATION_DB_SSLMODE=disable
export FIXORA_MIGRATION_DB_RUNTIME_ROLE="$FIXORA_DB_USER"

if [ "${1:-}" = "--evaluate" ]; then
    uv run --directory backend --locked pytest -s evaluation/test_retrieval.py
else
    uv run --directory backend --locked pytest integration_tests
fi
compose restart postgres
compose up --no-build --wait --wait-timeout 90 postgres
FIXORA_MIGRATION_DB_PORT=$(get_port)
revision=$(uv run --directory backend --locked alembic current)
if [ "$revision" != '0006 (head)' ]; then
    echo "The latest revision was not preserved across restart" >&2
    exit 1
fi

echo "PostgreSQL health and migration state persisted across restart."
compose exec -T postgres sh -c '
    psql -XAtq -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 \
        -c "SHOW server_version" \
        -c "SELECT extname, extversion FROM pg_extension ORDER BY extname"
'
docker stats --no-stream --format '{{.Name}}: {{.MemUsage}} memory, {{.CPUPerc}} CPU' \
    "$FIXORA_POSTGRES_CONTAINER"
