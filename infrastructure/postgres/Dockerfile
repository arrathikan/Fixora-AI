FROM pgvector/pgvector:0.8.7-pg17-trixie@sha256:89947206f52eac3a9df9b663df7e76987cbdc623be6576b3a524953d568700d7

ARG POSTGIS_PACKAGE_VERSION=3.7.0+dfsg-3.pgdg13+1
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      "postgresql-17-postgis-3=${POSTGIS_PACKAGE_VERSION}" \
      "postgresql-17-postgis-3-scripts=${POSTGIS_PACKAGE_VERSION}" \
    && rm -rf /var/lib/apt/lists/*

COPY --chmod=755 10-bootstrap.sh /docker-entrypoint-initdb.d/10-bootstrap.sh
