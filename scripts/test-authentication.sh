#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

suffix=$(openssl rand -hex 6)
project="fixora-auth-test-$suffix"
test_dir=$(mktemp -d)
chmod 700 "$test_dir"
backend_pid=
worker_pid=
web_pid=
resource_pid=

# Use checked ports below the common Docker/OS dynamic port range, so Compose's
# dynamically allocated database and mail ports cannot consume a selected service port.
# Hold sockets together while choosing distinct ports. Compose rejects any later collision.
ports=$(python3 - <<'PY'
import secrets
import socket
ports = []
for _ in range(200):
    candidate = socket.socket()
    try:
        candidate.bind(("127.0.0.1", 15000 + secrets.randbelow(15000)))
    except OSError:
        candidate.close()
        continue
    ports.append(candidate)
    if len(ports) == 3:
        print(" ".join(str(port.getsockname()[1]) for port in ports))
        break
else:
    raise SystemExit("Unable to allocate distinct local integration ports")
PY
)
set -- "${1:-}" $ports
mode=$1
export FIXORA_KC_PORT=$2
export FIXORA_PORT=$3
web_port=$4

export FIXORA_POSTGRES_CONTAINER="$project-postgres"
export FIXORA_POSTGRES_DATABASE="fixora_auth_test_$suffix"
export FIXORA_POSTGRES_PORT=0
export FIXORA_POSTGRES_USER=fixora_admin FIXORA_DB_USER=fixora_app
export FIXORA_MIGRATION_DB_USER=fixora_migrator
export FIXORA_KC_CONTAINER="$project-keycloak" FIXORA_MAIL_CONTAINER="$project-mailpit"
export FIXORA_PROXY_CONTAINER="$project-proxy"
export FIXORA_KC_DATABASE="fixora_identity_test_$suffix" FIXORA_KC_DB_USER=fixora_keycloak
export FIXORA_KC_ADMIN_USER=fixora_owner
export FIXORA_MAIL_PORT=0 FIXORA_KC_LAN_PORT=0 FIXORA_KC_LAN_BIND=127.0.0.1
FIXORA_POSTGRES_PASSWORD=$(openssl rand -hex 24)
FIXORA_DB_PASSWORD=$(openssl rand -hex 24)
FIXORA_MIGRATION_DB_PASSWORD=$(openssl rand -hex 24)
FIXORA_KC_DB_PASSWORD=$(openssl rand -hex 24)
FIXORA_KC_ADMIN_PASSWORD=$(openssl rand -hex 24)
FIXORA_WEB_CLIENT_SECRET=$(openssl rand -hex 32)
export FIXORA_POSTGRES_PASSWORD FIXORA_DB_PASSWORD FIXORA_MIGRATION_DB_PASSWORD
export FIXORA_KC_DB_PASSWORD FIXORA_KC_ADMIN_PASSWORD FIXORA_WEB_CLIENT_SECRET
export FIXORA_KC_ORIGIN="http://localhost:$FIXORA_KC_PORT"
export FIXORA_KC_ADMIN_ORIGIN="$FIXORA_KC_ORIGIN"
export FIXORA_OIDC_ISSUER="$FIXORA_KC_ORIGIN/realms/fixora"
export FIXORA_WEB_ORIGIN="http://localhost:$web_port"
export FIXORA_WEB_ALLOW_INSECURE_HTTP=true
export FIXORA_KC_SMTP_HOST=mailpit FIXORA_KC_SMTP_PORT=1025 FIXORA_KC_SMTP_FROM=fixora@example.test
export FIXORA_KC_SMTP_AUTH=false FIXORA_KC_SMTP_USER= FIXORA_KC_SMTP_PASSWORD=
export FIXORA_KC_SMTP_STARTTLS=false FIXORA_KC_SMTP_SSL=false

compose() {
    docker compose --project-name "$project" --env-file /dev/null "$@"
}
cleanup() {
    result=$?
    trap - EXIT
    if [ -n "$resource_pid" ]; then kill "$resource_pid" 2>/dev/null || true; wait "$resource_pid" 2>/dev/null || true; fi
    if [ "$result" -ne 0 ] && [ -f "$test_dir/web.log" ]; then
        # These messages use fixed categories and contain no provider response or query data.
        awk '/^Web authentication (failed|rejected): / { print }' "$test_dir/web.log"
    fi
    if [ "$result" -ne 0 ] && [ -f "$test_dir/backend.log" ]; then
        awk '/"event": "auth_rejected"/ { print }' "$test_dir/backend.log"
    fi
    if [ -n "$web_pid" ]; then kill "$web_pid" 2>/dev/null || true; wait "$web_pid" 2>/dev/null || true; fi
    if [ -n "$worker_pid" ]; then kill "$worker_pid" 2>/dev/null || true; wait "$worker_pid" 2>/dev/null || true; fi
    if [ -n "$backend_pid" ]; then kill "$backend_pid" 2>/dev/null || true; wait "$backend_pid" 2>/dev/null || true; fi
    if ! compose --profile auth --profile auth-mail --profile mobile-lan down --volumes; then
        result=1
    fi
    rm -f "$test_dir/backend.log" "$test_dir/web.log" "$test_dir/worker.log"
    rmdir "$test_dir"
    exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

compose --profile auth --profile auth-mail --profile mobile-lan up --build --wait \
    --wait-timeout 240 keycloak mailpit keycloak-mobile-proxy
kc_discovery="$FIXORA_OIDC_ISSUER/.well-known/openid-configuration"
curl -fsS "$kc_discovery" -o /dev/null
proxy_address=$(compose port keycloak-mobile-proxy 8080)
test "$(curl -sS -o /dev/null -w '%{http_code}' "http://$proxy_address/admin/")" = 404
test "$(curl -sS -o /dev/null -w '%{http_code}' "http://$proxy_address/realms/master/")" = 404
curl -fsS "http://$proxy_address/realms/fixora/.well-known/openid-configuration" -o /dev/null
access=$(compose exec -T postgres psql -XAtq -U "$FIXORA_POSTGRES_USER" -d postgres \
    -v ON_ERROR_STOP=1 -v identity_database="$FIXORA_KC_DATABASE" <<'SQL'
SELECT has_database_privilege('fixora_app', :'identity_database', 'CONNECT');
SQL
)
test "$access" = f
echo "Keycloak discovery and restricted mobile proxy passed."

if [ "$mode" = "--identity-only" ]; then
    docker stats --no-stream --format '{{.Name}}: {{.MemUsage}}, {{.CPUPerc}} CPU' "$FIXORA_KC_CONTAINER" "$FIXORA_POSTGRES_CONTAINER"
    exit 0
fi
if [ -n "$mode" ]; then
    echo "Unknown test option" >&2
    exit 1
fi

db_address=$(compose port postgres 5432)
export FIXORA_DB_HOST=127.0.0.1 FIXORA_DB_PORT="${db_address##*:}" FIXORA_DB_DATABASE="$FIXORA_POSTGRES_DATABASE"
export FIXORA_DB_SSLMODE=disable
export FIXORA_MIGRATION_DB_HOST="$FIXORA_DB_HOST" FIXORA_MIGRATION_DB_PORT="$FIXORA_DB_PORT"
export FIXORA_MIGRATION_DB_DATABASE="$FIXORA_DB_DATABASE" FIXORA_MIGRATION_DB_SSLMODE=disable
export FIXORA_MIGRATION_DB_RUNTIME_ROLE="$FIXORA_DB_USER"
export FIXORA_ENV=test FIXORA_HOST=127.0.0.1
# Never connect to a paid or external AI provider during the integration suite.
export FIXORA_GEMINI_LIVE_ENABLED=false OPENROUTER_API_KEY=
export FIXORA_KNOWLEDGE_EMBEDDER=local
export FIXORA_AI_E2E="${FIXORA_AI_E2E:-true}"
export FIXORA_LIVE_SESSION_MAX_SECONDS=1800 FIXORA_LIVE_TICKET_SECONDS=30
export FIXORA_LIVE_HEARTBEAT_TIMEOUT_SECONDS=30 FIXORA_LIVE_RECONNECT_TIMEOUT_SECONDS=120 FIXORA_LIVE_MAX_CONNECTIONS=32
export FIXORA_CORS_ORIGINS="[\"$FIXORA_WEB_ORIGIN\"]"
export FIXORA_API_BASE_URL="http://127.0.0.1:$FIXORA_PORT"
export NEXT_PUBLIC_API_BASE_URL="$FIXORA_API_BASE_URL"
export FIXORA_WEB_LIVE_API_ORIGIN="$FIXORA_API_BASE_URL" FIXORA_WEB_LIVE_SAMPLE_INTERVAL_MS=1000
export FIXORA_MAIL_API_URL="http://$(compose port mailpit 8025)"
export NEXT_TELEMETRY_DISABLED=1

uv run --directory backend --locked alembic upgrade head
backend_module=app
if [ "$FIXORA_AI_E2E" = true ]; then
    backend_module=tests.live_ai_test_server
fi
(cd backend && exec .venv/bin/python -m "$backend_module") > "$test_dir/backend.log" 2>&1 &
backend_pid=$!
curl -fsS --retry 15 --retry-connrefused --retry-delay 1 "$FIXORA_API_BASE_URL/api/v1/ready" -o /dev/null
(cd backend && exec .venv/bin/python -m app.knowledge.worker) > "$test_dir/worker.log" 2>&1 &
worker_pid=$!

if [ "${FIXORA_WEB_BUILD_MODE:-}" = webpack ]; then
    npm run build --workspace @fixora/web -- --webpack
else
    npm run build --workspace @fixora/web
fi
(cd apps/web && exec node ../../node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port "$web_port") > "$test_dir/web.log" 2>&1 &
web_pid=$!
curl -fsS --retry 15 --retry-connrefused --retry-delay 1 "$FIXORA_WEB_ORIGIN/" -o /dev/null

if [ "${FIXORA_LIVE_QA_SOAK_SECONDS:-0}" -gt 0 ]; then
    (
        sample_wait=
        trap 'if [ -n "$sample_wait" ]; then kill "$sample_wait" 2>/dev/null || true; fi; exit 0' TERM INT
        while kill -0 "$backend_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do
            echo "QA resource sample (RSS KiB, CPU %; backend followed by web):"
            ps -p "$backend_pid,$web_pid" -o pid=,rss=,pcpu= || true
            docker stats --no-stream --format '{{.Name}}: {{.MemUsage}}, {{.CPUPerc}} CPU' "$FIXORA_KC_CONTAINER" "$FIXORA_POSTGRES_CONTAINER"
            sleep 60 &
            sample_wait=$!
            wait "$sample_wait" || true
            sample_wait=
        done
    ) &
    resource_pid=$!
fi
kill -0 "$worker_pid"
node scripts/authentication.e2e.mjs
kill -0 "$worker_pid"
# Verify actual storage independently of the worker's HTTP progress report.
indexed=$(compose exec -T postgres psql -XAtq -U "$FIXORA_POSTGRES_USER" -d "$FIXORA_POSTGRES_DATABASE" -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*) >= 2 AND bool_and(e.model = 'fixora/concept-hash'
    AND extensions.vector_dims(e.embedding) = 384 AND extensions.vector_norm(e.embedding) > 0)
FROM fixora.knowledge_chunk c
JOIN fixora.knowledge_embedding e ON e.id = c.embedding_id
JOIN fixora.knowledge_version v ON v.id = c.version_id
WHERE v.filename = 'synthetic-monitor.pdf';
SQL
)
test "$indexed" = t
echo "Verified persisted offline pgvector embeddings for the synthetic knowledge document."
python3 - "$test_dir/backend.log" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as log:
    for line in log:
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if event.get("event") == "live_connection_closed":
            fields = (
                "image_frames", "audio_chunks", "received_bytes", "inbound_bytes_per_second",
                "dropped_frames", "dropped_audio_chunks", "queue_peak", "queue_capacity",
                "duration_seconds", "reconnection", "protocol_errors", "mean_client_clock_age_ms",
            )
            print("Live transport measurement:", json.dumps({key: event.get(key) for key in fields}))
PY
docker stats --no-stream --format '{{.Name}}: {{.MemUsage}}, {{.CPUPerc}} CPU' "$FIXORA_KC_CONTAINER" "$FIXORA_POSTGRES_CONTAINER"
