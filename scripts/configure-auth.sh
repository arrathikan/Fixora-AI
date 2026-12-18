#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ ! -e .env ]; then
    scripts/configure-database.sh
fi

# Only initialize missing auth settings, with checks before making any changes.
python3 - <<'PY'
from pathlib import Path
from secrets import token_hex
from stat import S_IMODE
import os
import re
import tempfile

def current(path):
    if path.is_symlink():
        raise SystemExit(f"Refusing to replace linked configuration {path}. Configure it explicitly.")
    return path.read_text() if path.exists() else ""

def keys(text):
    return set(re.findall(r"(?m)^\s*([A-Z][A-Z0-9_]*)\s*=", text))

def update(path, text):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as file:
        os.chmod(file.name, 0o600)
        file.write(text)
    os.replace(file.name, path)
    assert S_IMODE(path.stat().st_mode) == 0o600

root = Path(".env")
web = Path("apps/web/.env.local")
mobile = Path("apps/mobile/.env.local")
backend = Path("backend/.env")
template = Path(".env.auth.example").read_text()
root_text = current(root)
web_text = current(web)
mobile_text = current(mobile)
backend_text = current(backend)
if keys(root_text) & keys(template):
    raise SystemExit("Auth settings already exist in .env. Align the app files manually using docs/AUTHENTICATION.md.")
web_values = {
    "FIXORA_WEB_ORIGIN": "http://localhost:3000",
    "FIXORA_OIDC_ISSUER": "http://localhost:8082/realms/fixora",
    "FIXORA_WEB_CLIENT_SECRET": token_hex(32),
    "FIXORA_WEB_ALLOW_INSECURE_HTTP": "true",
}
for key in tuple(web_values):
    existing = re.search(rf"(?m)^[ \t]*{key}[ \t]*=[ \t]*([^\n]*)$", web_text)
    if existing is None:
        continue
    value = existing.group(1).strip()
    if key == "FIXORA_WEB_CLIENT_SECRET" and not value:
        web_text = web_text[:existing.start()] + web_text[existing.end():]
    elif key == "FIXORA_WEB_CLIENT_SECRET" or value != web_values[key]:
        raise SystemExit("Custom web auth settings already exist. Preserve them and configure .env manually.")
    else:
        del web_values[key]
secrets = {
    "FIXORA_KC_DB_PASSWORD": token_hex(24),
    "FIXORA_KC_ADMIN_PASSWORD": token_hex(24),
    "FIXORA_WEB_CLIENT_SECRET": web_values["FIXORA_WEB_CLIENT_SECRET"],
}
for key, value in secrets.items():
    template = template.replace(f"{key}=\n", f"{key}={value}\n", 1)

def append(text, values):
    return text.rstrip("\n") + "\n" + "".join(f"{key}={value}\n" for key, value in values.items())

if "NEXT_PUBLIC_API_BASE_URL" not in keys(web_text):
    web_values["NEXT_PUBLIC_API_BASE_URL"] = "http://127.0.0.1:8000"
if not backend_text:
    backend_text = Path("backend/.env.example").read_text()
if "FIXORA_OIDC_ISSUER" not in keys(backend_text):
    backend_text = append(backend_text, {"FIXORA_OIDC_ISSUER": "http://localhost:8082/realms/fixora"})

mobile_values = {}
if "EXPO_PUBLIC_API_BASE_URL" not in keys(mobile_text):
    mobile_values["EXPO_PUBLIC_API_BASE_URL"] = "http://192.168.1.20:8000"
if "EXPO_PUBLIC_OIDC_ISSUER" not in keys(mobile_text):
    mobile_values["EXPO_PUBLIC_OIDC_ISSUER"] = "http://192.168.1.20:8083/realms/fixora"

update(web, append(web_text, web_values))
update(backend, backend_text)
if mobile_values:
    update(mobile, append(mobile_text, mobile_values))
update(root, root_text.rstrip("\n") + "\n\n" + template)
print("Created private Keycloak and web settings. Configure the mobile LAN addresses before device testing.")
PY
