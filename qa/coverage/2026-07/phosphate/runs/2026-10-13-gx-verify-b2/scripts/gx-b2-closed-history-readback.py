"""One-time read-only comparison with the immutable start snapshot; no UI actions."""
import json
import os
import subprocess
from pathlib import Path

if os.environ.get('QA_EXPECTED_DB') != 'tajwal_qa_gx_b2':
    raise SystemExit('Closed-history read-back requires the guarded B2 environment')
query = """BEGIN READ ONLY;
SELECT json_build_object(
 'database',current_database(),'capturedAt',now(),
 'resolvedItems',count(*),
 'resolvedOvertimeItems',count(*) FILTER(WHERE kind='unauthorised_overtime'),
 'evidenceDigest',md5(coalesce(string_agg(
 concat_ws('|',id,kind,status,evidence::text,resolution_kind,resolved_at::text,resolved_by),
 chr(10) ORDER BY id),'')))
FROM review_queue_item WHERE status='resolved'
AND created_at<='2026-10-13T13:58:38.998229+00:00';
ROLLBACK;"""
rows = []
for target in ['tajwal_qa_gx_b2_snap_start', 'tajwal_qa_gx_b2']:
    result = subprocess.run(
        ['rtk', 'proxy', 'psql', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', target, '-c', query],
        capture_output=True, text=True, check=True,
    )
    rows.append(json.loads(result.stdout.strip()))
checks = {
    'nonVacuousHistory': rows[0]['resolvedItems'] > 0,
    'sameCount': rows[0]['resolvedItems'] == rows[1]['resolvedItems'],
    'sameClosedEvidenceDigest': rows[0]['evidenceDigest'] == rows[1]['evidenceDigest'],
}
report = {
    'case': 'G23 original closed-history invariant',
    'result': 'PASS' if all(checks.values()) else 'FAIL',
    'class': 'none' if all(checks.values()) else 'uncertain',
    'start': rows[0], 'afterAcceptance': rows[1], 'checks': checks,
    'privacy': 'counts and digests only; no raw item/actor IDs',
}
Path(os.environ['RUN_DIR'], 'data/gx-b2-g23-original-closed-history.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report, indent=2))
