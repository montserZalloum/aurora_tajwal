# tadamon — 2026-07

- **Workbook:** `docs/files-sent-from-them/Tadamon_Salary 7 2026.xlsx` — sheets: `SALARY`, `الدوام`, `البدلات`, `Friday`, `Annual`, `Sick`, `السلف`, `SITE`.
- **People:** about 36 (rows in the attendance sheet; reconcile with the salary sheet in the reference step).
- **Punches:** **SYNTHETIC** — no device export from the client (owner, 11 Oct 2026). Generate from the daily hours with `qa/coverage/tools/` and save under `punches/`, file name containing `SYNTHETIC`.
- **Client / site / period:** to fill in from the workbook during the reference step.
- **Notes:** Same family as Phosphate. Check `البدلات`/`SITE` for site allowances (K-202).
- **Status:** DONE — [run-01](runs/2026-10-12-run-01/REPORT.md) (12 Oct 2026). Client = شركة مناجم الفوسفات الأردنية, site تضامن (FR-ATT-13); payroll only.
