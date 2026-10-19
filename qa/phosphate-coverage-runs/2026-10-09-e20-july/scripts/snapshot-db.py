#!/usr/bin/env python3
# Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
"""Create only named snapshots of the isolated E20 July clone."""
import shlex, subprocess, sys
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

WORKTREE=Path("/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20")
SOURCE="tajwal_qa_e20jul"
STAGES={"migration","setup","sheets","payroll"}
if len(sys.argv)!=2 or sys.argv[1] not in STAGES: raise SystemExit("Use one allowlisted stage: migration, setup, sheets, payroll")
stage=sys.argv[1]
target=f"tajwal_qa_e20jul_after_{stage}"
raw=None
for line in (WORKTREE/".env").read_text().splitlines():
    line=line.strip()
    if line.startswith("DATABASE_URL="):
        parsed=shlex.split(line.split("=",1)[1].strip())
        if parsed: raw=parsed[0]
        break
if not raw: raise SystemExit("Snapshot blocked: no DB URL in worktree env")
p=urlsplit(raw)
admin=urlunsplit((p.scheme,p.netloc,"/postgres",p.query,p.fragment))
check="SELECT current_database(), EXISTS(SELECT 1 FROM pg_database WHERE datname = '\''"+target+"'\''), (SELECT count(*) FROM pg_stat_activity WHERE datname = '\''"+SOURCE+"'\'' AND pid <> pg_backend_pid())"
r=subprocess.run(["psql",admin,"-X","-q","-A","-t","-F","|","-v","ON_ERROR_STOP=1","-c",check],capture_output=True,text=True)
if r.returncode: raise SystemExit("Snapshot preflight failed: "+r.stderr.strip())
parts=r.stdout.strip().split("|")
if len(parts)!=3 or parts[0]!="postgres" or parts[1]!="f" or parts[2]!="0":
    raise SystemExit("Snapshot blocked: target exists or source has connections: "+r.stdout.strip())
create=subprocess.run(["psql",admin,"-X","-v","ON_ERROR_STOP=1","-c",f"CREATE DATABASE {target} TEMPLATE {SOURCE}"],capture_output=True,text=True)
if create.returncode: raise SystemExit("Snapshot create failed: "+create.stderr.strip())
print(f"Created {target} from {SOURCE} with no active source sessions.")
print("Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea")
