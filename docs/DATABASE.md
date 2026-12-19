# Database infrastructure

Step 3 provides PostgreSQL 17, extension bootstrap, async FastAPI sessions, Alembic, and an isolated integration suite. Step 4 adds application profiles and a separate Keycloak identity database. Steps 5 and 6 add private device passports and live transport session metadata. Future data includes diagnostic metadata, evidence references, vector search, technician locations, maintenance signals and verified repair outcomes.

## Image and local resources

Compose builds `fixora-postgres:17` from a digest-pinned Debian Trixie image, `pgvector/pgvector:0.8.7-pg17-trixie`. The base manifest includes `linux/arm64` and `linux/amd64`. Both builds report PostgreSQL 17.12. The Dockerfile adds PGDG's PostGIS 3.7.0 packages at revision `3.7.0+dfsg-3.pgdg13+1`, which has builds for both architectures. [pgvector Docker tags](https://hub.docker.com/r/pgvector/pgvector/tags) · [PostgreSQL package index](https://apt.postgresql.org/pub/repos/apt/dists/trixie-pgdg/main/) · [PostGIS installation](https://postgis.net/docs/postgis_installation.html)

Compose uses one container, a dedicated bridge network, and a named volume at `/var/lib/postgresql/data`. The host bind defaults to `127.0.0.1:5435`, with port 5432 inside the network. It uses 128 MiB of shared memory and a 30-second shutdown grace period. The health check authenticates over TCP as the runtime role and checks both extensions. Build natively on Apple Silicon. Allocate roughly 2 GiB of Docker VM memory as a starting point and inspect actual usage with `docker stats --no-stream fixora-postgres`.

## Start and inspect

From the repository root, check Docker Desktop is running and inspect any port or name conflict.

```sh
docker info --format '{{.OSType}}/{{.Architecture}}'
lsof -nP -iTCP:5435 -sTCP:LISTEN
docker ps -a --filter 'name=^/fixora-postgres$'
```

On a fresh checkout with no existing database environment files, generate three distinct random passwords in private local files.

```sh
scripts/configure-database.sh
docker compose up --build --wait postgres
docker compose ps postgres
uv sync --directory backend --locked --python 3.12
uv run --directory backend --locked alembic upgrade head
```

For an existing root `.env`, keep its contents and add the missing keys from [the Compose template](../.env.example). Use `umask 077` when creating local files and `openssl rand -hex 24` to generate a different password for each role. Fill `backend/.env.database` and `backend/.env.migrations` using their matching examples. Keep the role names, passwords, and database name consistent with Compose. If the host port is occupied, choose a free port and update all three settings files. If the container name is taken, set `FIXORA_POSTGRES_CONTAINER` to an available name.

```sh
docker compose exec -T postgres sh -c '
  psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 \
    -c "SHOW server_version" \
    -c "SELECT extname, extversion FROM pg_extension ORDER BY extname"
'
docker compose logs --tail 40 postgres
docker compose stop postgres
```

Start the same service again with `docker compose up --wait postgres`. The named volume survives stop, restart, and `docker compose down`. Reserve `down --volumes` for disposable clusters. The official entrypoint runs the transactional bootstrap only when it initializes an empty data directory. For an existing volume, changing a password in an env file requires rotating the matching database role through PostgreSQL as well. [Official PostgreSQL image](https://hub.docker.com/_/postgres)

## Credentials and access

| Role | Default name | Access |
| --- | --- | --- |
| Bootstrap admin | `fixora_admin` | Initializes the database and roles, installs extensions into `extensions`, and creates the application and migration schemas with explicit owners. Use this credential only for provisioning and administrative operations. |
| Migration | `fixora_migrator` | Owns `fixora`, `fixora_migrations`, and its migration-created objects. Manages Alembic state and grants. Its default schema search path is `extensions`, so migrations qualify application objects as `fixora`. |
| Application runtime | `fixora_app` | Connects and uses `extensions` and, after migration, `fixora`. Receives table SELECT, INSERT, UPDATE, DELETE and sequence USAGE in `fixora` through migration-owner defaults. Has no DDL or migration schema access. |
| Identity database owner | `fixora_keycloak` | Owns the separate `fixora_identity` database and Keycloak's internal objects. Application and migration roles cannot connect to this database. The identity owner cannot connect to the application database. |

The migration and runtime roles are non-superusers without database creation, role creation, replication, or row-level-security bypass privileges. Bootstrap removes PUBLIC access to the target database and its public schema and removes PUBLIC connection and temporary-table access from the maintenance databases. The app role uses the search path `fixora, extensions`. Extension ownership stays with the admin. [PostgreSQL default privileges](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html)

| Settings source | Variables | Purpose |
| --- | --- | --- |
| Root `.env` | `FIXORA_POSTGRES_CONTAINER`, `FIXORA_POSTGRES_DATABASE`, `FIXORA_POSTGRES_PORT`, `FIXORA_POSTGRES_USER`, `FIXORA_POSTGRES_PASSWORD` | Compose container, host port, target database, and bootstrap identity. |
| Root `.env` | `FIXORA_DB_USER`, `FIXORA_DB_PASSWORD`, `FIXORA_MIGRATION_DB_USER`, `FIXORA_MIGRATION_DB_PASSWORD` | Provision the separate runtime and migration logins. |
| Backend `.env.database` | `FIXORA_DB_HOST`, `FIXORA_DB_PORT`, `FIXORA_DB_DATABASE`, `FIXORA_DB_USER`, `FIXORA_DB_PASSWORD`, `FIXORA_DB_SSLMODE` | Backend runtime connection. |
| Backend `.env.database` | `FIXORA_DB_POOL_SIZE`, `FIXORA_DB_MAX_OVERFLOW`, `FIXORA_DB_POOL_TIMEOUT`, `FIXORA_DB_CONNECT_TIMEOUT`, `FIXORA_DB_READINESS_TIMEOUT` | Defaults are 3 pooled connections, up to 2 overflow connections, 3 seconds for checkout, 3 seconds for connection, and a 2-second readiness budget. |
| Backend `.env.migrations` | `FIXORA_MIGRATION_DB_HOST`, `FIXORA_MIGRATION_DB_PORT`, `FIXORA_MIGRATION_DB_DATABASE`, `FIXORA_MIGRATION_DB_USER`, `FIXORA_MIGRATION_DB_PASSWORD`, `FIXORA_MIGRATION_DB_SSLMODE`, `FIXORA_MIGRATION_DB_CONNECT_TIMEOUT`, `FIXORA_MIGRATION_DB_RUNTIME_ROLE` | Alembic connection and the actual runtime role to grant privileges to. |

Use `127.0.0.1:5435` for host processes with default settings. A future FastAPI or migration container on the Compose database network uses `postgres:5432`. Supply credentials separately to runtime and migration jobs, use a secret manager for deployed environments, and use `verify-full` with trusted CA material for deployed PostgreSQL. Keep credentials and database addresses out of public client variables. Docker administrators can inspect container environment variables, so reserve the Compose setup for trusted local development. [PostgreSQL connection settings](https://www.postgresql.org/docs/17/libpq-connect.html)

## Sessions and migrations

FastAPI creates one lazy SQLAlchemy async engine and one session factory per process during lifespan startup and disposes the engine during shutdown. Checkout pre-ping detects stale pooled connections. Request dependencies close their sessions and roll back outstanding transactions. Use `async with session.begin()` for an explicit commit or rollback boundary. Size pools against the number of application processes and PostgreSQL's connection limit. [SQLAlchemy asyncio](https://docs.sqlalchemy.org/en/20/orm/extensions/asyncio.html)

Alembic uses a separate async engine with no persistent pool. It reads only migration settings, reflects the `fixora` schema, and stores its revision in `fixora_migrations.alembic_version`. Bootstrap installs extensions and creates schemas before Alembic runs. Revision `0001` grants runtime access and configures default table and sequence grants. Downgrading it revokes these grants for future objects and application schema access while retaining bootstrap schemas and extensions. Application startup performs no DDL.

Revision `0002` creates `fixora.user_profiles`. A UUID primary key and unique `(identity_issuer, identity_subject)` pair provide durable identity mapping. The profile contains verified email, display name, preferred language (`en`, `ta`, `si`), account status, latest identity claims issuance time and timestamps. An atomic conflict-aware upsert handles concurrent provisioning. Only newer claims can update identity-owned email. Keycloak stores credentials and realm roles in its separate database. Back up both application and identity databases for an authenticated deployment. See [authentication setup](AUTHENTICATION.md).

Revision `0003` adds `fixora.devices`, `fixora.passport_records` and `fixora.device_model_registry`. Device ownership references the application profile. Foreign keys cascade device and passport-record deletion. The registry is empty initially and grants the runtime role read access only. Unique scoped request IDs and request fingerprints support safe creation retries. See [device registration and passport](DEVICE_PASSPORT.md).

Revision `0004` adds `fixora.live_repair_sessions` and the matching unique owned-device key for a composite foreign key. A partial unique index permits one nonterminal session per owner. The model stores status, consent flags, timestamps, connection identifier and terminal reason. Device deletion cascades to its live session metadata. Raw audio, images and recordings are excluded. See [live session lifecycle](LIVE_MEDIA_STREAMING.md#session-lifecycle).

```sh
uv run --directory backend --locked alembic history --verbose
uv run --directory backend --locked alembic upgrade head --sql
uv run --directory backend --locked alembic upgrade head
uv run --directory backend --locked alembic current
uv run --directory backend --locked alembic revision --autogenerate --rev-id 0005 -m "describe schema change"
```

Use increasing four-digit revision IDs. Import model modules in Alembic's environment as those models are added so they register against the shared declarative metadata. Review generated upgrades and downgrades before applying them. To exercise a rollback on a disposable database, use `alembic downgrade -1` followed by `alembic upgrade head` with its migration settings. [Alembic asyncio setup](https://alembic.sqlalchemy.org/en/latest/cookbook.html#using-asyncio-with-alembic)

## Health and testing

| Endpoint | Response |
| --- | --- |
| `GET /health`, `GET /api/v1/health` | HTTP 200 when FastAPI can handle requests. Web and mobile continue to use application liveness. |
| `GET /api/v1/ready` | Executes `SELECT 1` via the runtime pool. HTTP 200 when reachable or HTTP 503 with a generic error when configuration is missing, the connection fails, or the deadline expires. |
| `GET /api/v1/version` | App and API versions. |

Run `uv run --directory backend --locked pytest` for unit tests. Run `scripts/test-database.sh` for the mandatory integration suite. It builds the same Compose image, uses a randomly named disposable database, volume, and project, and lets Docker allocate a free loopback port. It exercises the real driver, upgrades and downgrades, extension functions, role restrictions, transactions, readiness, and persistent migration state after restart. It then removes only that test project and volume. Run the integration suite through this script so a local development database cannot be selected by mistake.

## Backup and recovery

Use a protected location outside the checkout. Archive the database with its ACLs and ownership. Database passwords are configured separately from the archive.

```sh
umask 077
backup_dir=$(mktemp -d)
docker compose exec -T postgres sh -c '
  pg_dump --format=custom -U "$POSTGRES_USER" -d "$POSTGRES_DB"
' > "$backup_dir/fixora.dump"
```

Rehearse restore in a fresh Compose project with a separate volume and a bootstrap database name distinct from the archive's database. This example uses the same role names from the root env file. Choose an unused project and container name. Only restore archives from trusted database administrators.

```sh
restore_compose() {
  FIXORA_POSTGRES_DATABASE=fixora_restore_bootstrap \
  FIXORA_POSTGRES_CONTAINER=fixora-postgres-restore \
  FIXORA_POSTGRES_PORT=0 \
    docker compose --project-name fixora-restore "$@"
}
restore_compose up --build --wait postgres
restore_compose exec -T postgres sh -c '
  pg_restore --exit-on-error --create -U "$POSTGRES_USER" -d "$POSTGRES_DB"
' < "$backup_dir/fixora.dump"
restore_compose port postgres 5432
restore_compose stop postgres
```

With `--create`, the target database takes its name from the archive. Verify its extensions, role access, and Alembic revision before using the recovered database. Restrict and encrypt retained backups. [PostgreSQL pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html)

## Common errors

| Symptom | Check |
| --- | --- |
| Cannot connect to Docker | Start Docker Desktop and confirm `docker info` can reach it. |
| Address in use | Inspect listeners and current containers and pick an unused port or container name. |
| Backend readiness is 503 | Verify `docker compose ps postgres`, the runtime host and port, and the password recorded for the existing volume. |
| Migration receives a permission error | Use the migration login and confirm ownership of both Fixora schemas. Apply migrations with that role so its default privileges apply. |
| Extension is missing | Inspect the image build and initialization logs. On an existing volume, have the admin install the required extension and verify versions. |
