#!/usr/bin/env python3
# Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
"""Run an alias-safe read-only content check against the refreshed setup snapshot."""
import json
import os
import subprocess
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

RUN_DIR = Path("/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july")
SNAPSHOT = "tajwal_qa_e20jul_after_setup"
parts = urlsplit(os.environ["DATABASE_URL"])
if parts.path.lstrip("/").split("/", 1)[0] != "tajwal_qa_e20jul":
    raise SystemExit("Snapshot verifier refuses a non-E20 source URL.")
snapshot_url = urlunsplit((parts.scheme, parts.netloc, "/" + SNAPSHOT, parts.query, parts.fragment))
query = RUN_DIR / "sql/14-e20-setup-snapshot-readback.sql"
result = subprocess.run(
    ["psql", snapshot_url, "-X", "-q", "-A", "-t", "-F", "|", "-v", "ON_ERROR_STOP=1", "-f", str(query)],
    capture_output=True, text=True, check=True,
)
rows = []
for line in result.stdout.splitlines():
    values = line.split("|")
    if values[0] == "snapshot":
        rows.append({"kind": "snapshot", "database": values[1]})
    elif values[0] == "category":
        rows.append({"kind": "category", "code": values[1], "label": values[2], "sign": int(values[3])})
    elif values[0] == "balance":
        rows.append({
            "kind": "balance", "leaveType": values[1], "asOf": values[2], "openingDays": values[3],
            "accruedDays": values[4], "takenDays": values[5], "adjustedDays": values[6],
            "availableDays": values[7], "contractYearAnchor": values[8], "source": values[9],
        })
    elif values[0] == "request":
        rows.append({
            "kind": "request", "leaveType": values[1], "from": values[2], "to": values[3],
            "days": values[4], "status": values[5], "approvedByPresent": values[6] in ("t", "true"),
        })
if not any(row.get("kind") == "category" and row.get("code") == "PHOS-JUL26-OTHER-DED" and row.get("sign") == -1 for row in rows):
    raise SystemExit("The setup snapshot does not contain the UI-created negative A-6 category.")
requests = [row for row in rows if row.get("kind") == "request"]
if len(requests) != 2 or any(row.get("status") != "approved" or not row.get("approvedByPresent") for row in requests):
    raise SystemExit("The setup snapshot does not contain the two approved annual leave requests.")
if not any(row.get("kind") == "balance" and row.get("contractYearAnchor") == "2026-07-01" for row in rows):
    raise SystemExit("The setup snapshot does not contain the corrected contract-year annual balance.")
proof = {
    "build_commit": "5faacc3e6f0d9153f991ae3331cb99560105f2ea",
    "source_database": "tajwal_qa_e20jul",
    "snapshot_database": SNAPSHOT,
    "query": "sql/14-e20-setup-snapshot-readback.sql",
    "result": rows,
}
out = RUN_DIR / "data/e20-after-setup-snapshot-readback.json"
out.write_text(json.dumps(proof, ensure_ascii=False, indent=2) + "\n")
os.chmod(out, 0o600)
print(f"Read-only snapshot proof saved: data/{out.name}")
