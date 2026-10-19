#!/usr/bin/env python3
# Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
"""Clone the designated attendance-imported template once; never modify it."""
import os, shlex, subprocess
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

WORKTREE = Path("/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20")
EXPECTED_DB = "tajwal_qa_e20jul"
TEMPLATE = "tajwal_qa_phosphate_snap_attendance_imported"
values = {}
for raw in (WORKTREE / ".env").read_text().splitlines():
    line = raw.strip()
    if not line or line.startswith("#") or "=" not in line: continue
    key, value = line.split("=", 1)
    if key.strip() in ("DATABASE_URL", "POSTGRES_URL"):
        parsed = shlex.split(value.strip())
        if parsed: values[key.strip()] = parsed[0]
url = values.get("DATABASE_URL") or values.get("POSTGRES_URL")
if not url: raise SystemExit("DB clone blocked: no PostgreSQL URL in copied worktree env")
p = urlsplit(url)
if p.scheme not in ("postgres", "postgresql"): raise SystemExit("DB clone blocked: invalid PostgreSQL URL")
admin = urlunsplit((p.scheme, p.netloc, "/postgres", p.query, p.fragment))
query = "SELECT current_database(), EXISTS(SELECT 1 FROM pg_database WHERE datname = '" + TEMPLATE + "'), EXISTS(SELECT 1 FROM pg_database WHERE datname = '" + EXPECTED_DB + "')"
r = subprocess.run(["psql", admin, "-X", "-q", "-A", "-t", "-F", "|", "-v", "ON_ERROR_STOP=1", "-c", query], capture_output=True, text=True)
if r.returncode: raise SystemExit("DB clone preflight failed: " + r.stderr.strip())
parts = r.stdout.strip().split("|")
if len(parts) != 3 or parts[0] != "postgres" or parts[1] != "t":
    raise SystemExit("DB clone blocked: admin target/template check failed: " + r.stdout.strip())
if parts[2] == "t": raise SystemExit("DB clone blocked: tajwal_qa_e20jul already exists; refusing reuse/drop")
create = subprocess.run(["psql", admin, "-X", "-v", "ON_ERROR_STOP=1", "-c", f"CREATE DATABASE {EXPECTED_DB} TEMPLATE {TEMPLATE}"], capture_output=True, text=True)
if create.returncode: raise SystemExit("DB clone failed: " + create.stderr.strip())
print(f"Cloned {EXPECTED_DB} from {TEMPLATE}; source template was read-only and left unchanged.")
print("Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea")
