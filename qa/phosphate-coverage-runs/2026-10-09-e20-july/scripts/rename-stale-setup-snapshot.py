#!/usr/bin/env python3
# Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
"""Preserve this lane's earlier setup checkpoint before refreshing after_setup."""
import os
import subprocess
from urllib.parse import urlsplit, urlunsplit

OLD = "tajwal_qa_e20jul_after_setup"
PRESERVED = "tajwal_qa_e20jul_setup_preleave_checkpoint"
parts = urlsplit(os.environ["DATABASE_URL"])
admin_url = urlunsplit((parts.scheme, parts.netloc, "/postgres", parts.query, parts.fragment))
preflight = (
    "SELECT current_database(), "
    f"EXISTS (SELECT 1 FROM pg_database WHERE datname = '{OLD}'), "
    f"EXISTS (SELECT 1 FROM pg_database WHERE datname = '{PRESERVED}'), "
    f"(SELECT count(*) FROM pg_stat_activity WHERE datname = '{OLD}' AND pid <> pg_backend_pid())"
)
result = subprocess.run(
    ["psql", admin_url, "-X", "-q", "-A", "-t", "-F", "|", "-v", "ON_ERROR_STOP=1", "-c", preflight],
    capture_output=True, text=True, check=True,
)
fields = result.stdout.strip().split("|")
if fields != ["postgres", "t", "f", "0"]:
    raise SystemExit("Checkpoint rename blocked: expected old snapshot, free preserved name, and zero connections.")
subprocess.run(
    ["psql", admin_url, "-X", "-v", "ON_ERROR_STOP=1", "-c", f"ALTER DATABASE {OLD} RENAME TO {PRESERVED}"],
    capture_output=True, text=True, check=True,
)
print(f"Preserved {OLD} as {PRESERVED}; no database contents changed.")

