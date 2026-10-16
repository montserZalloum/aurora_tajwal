"""One explicit read-only schema_migration check for the orchestrator's two local DBs."""
import os
import subprocess
from urllib.parse import urlsplit, urlunsplit

base_url = os.environ.get("DATABASE_URL", "")
parts = urlsplit(base_url)
if parts.scheme not in ("postgres", "postgresql") or not parts.hostname:
    raise SystemExit("DATABASE_URL is not a PostgreSQL URL")

sql = "BEGIN READ ONLY; SELECT current_database() || E'\\t' || COALESCE(max(version)::text, '0') || E'\\t' || count(*)::text FROM schema_migration; ROLLBACK;"
for database in ("tajwal_dev", "tajwal_fresh"):
    database_url = urlunsplit((parts.scheme, parts.netloc, f"/{database}", parts.query, parts.fragment))
    env = {**os.environ, "PGDATABASE": database, "PGAPPNAME": "g43-schema-migration-readonly"}
    result = subprocess.run(
        ["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "--dbname", database_url, "--command", sql],
        check=True,
        capture_output=True,
        text=True,
        env=env,
    )
    print(result.stdout.strip())
