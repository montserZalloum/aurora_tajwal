# Journey log — Tajwal UI QA

| Time (Asia/Amman) | Actor | Screen | Action | Expected | Observed | Evidence | Verdict |
|---|---|---|---|---|---|---|---|
| 2026-10-10T23:19:41+03:00 – 2026-10-10T23:19:56+03:00 | U-104 | P-2 | selectPeriod | Select July 2026 | Timeout before the month-option availability check was added. The shared action now reports the UI's offered months as a typed product error. | data/dry-p2-readiness.json (final structured readback) | HARNESS-RETRY; shared action corrected |
| 2026-10-10T23:24:24+03:00 – 2026-10-10T23:24:25+03:00 | U-104 | P-2 | selectPeriod | Select July 2026 | Product result: July is not offered; available values are 2026-08, 2026-09, 2026-10. | data/dry-p2-readiness.json | PRODUCT / ORACLE MISMATCH |
