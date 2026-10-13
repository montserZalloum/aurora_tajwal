# cementra — 2026-05

- **Workbook:** `docs/files-sent-from-them/Cementra Salary_5_2026.xlsx` — sheets: `SALARY`, `الدوام`, `Friday`, `Sick`, `سلف`, `خصومات`, `Sheet1`.
- **People:** about 61 (rows in the attendance sheet; reconcile with the salary sheet in the reference step).
- **Punches:** **SYNTHETIC** — no device export from the client (owner, 11 Oct 2026). Generate from the daily hours with `qa/coverage/tools/` and save under `punches/`, file name containing `SYNTHETIC`.
- **Client / site / period:** to fill in from the workbook during the reference step.
- **Notes:** Many 16-hour days (double shifts) — decide one long pair vs two pairs when generating punches, from how the site works.
- **Status:** IN PROGRESS (run-01, 13 Oct 2026, branch `qa/coverage-2026-05-cementra`).
