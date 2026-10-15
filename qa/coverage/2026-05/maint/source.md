# maint — 2026-05

- **Workbook:** `docs/files-sent-from-them/Maint_Salary_5_2026.xlsx` — sheets: `SALARY`, `Friday`, `الدوام`, `Annual`, `Sick`, `سلف`, `خصومات`, `May 2026 MHD Maint. MP (2)`, `Sheet1`.
- **People:** about 42 (rows in the attendance sheet; reconcile with the salary sheet in the reference step).
- **Punches:** **SYNTHETIC** — no device export from the client (owner, 11 Oct 2026). Generate from the daily hours with `qa/coverage/tools/` and save under `punches/`, file name containing `SYNTHETIC`.
- **Client / site / period:** to fill in from the workbook during the reference step.
- **Notes:** Earlier full-lifecycle QA runs used Maint May 2026 (`qa/full-lifecycle-runs/`, Run 02 scope R02-E01…E04) — read them first.
- **Status:** DONE (run-01, 2026-10-15) — [REPORT](runs/2026-10-15-run-01/REPORT.md): 8 COV / 5 PART / 0 GAP / 15 N-E.
