# R04-H-003 — first PD-565 runner read-back failed after import

- Class: harness/setup
- Scenario verdict: PASS after separate post-read
- Product defect: no.

The guarded UI runner imported the valid two-row file through T-5, then its compound post-import read-back failed due to query construction/interpolation in that one-off run script. The file was not re-imported. A read-only follow-up queried the accounting period, batch, events, pair and attendance separately, and a guarded psql read-back confirmed the result (data/pd565-late-device-postread.json, sql/r04-pd565-late-device-readback.sql, sql/r04-pd565-late-device-readback.txt).

The correction/read-back path:

    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-pd565-postread.ts
    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- psql -X -v ON_ERROR_STOP=1 -f /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/sql/r04-pd565-late-device-readback.sql

Both completed successfully. The first runner's extra read-back failure did not change the successful import.
