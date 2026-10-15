# shutdown — 2026-04_05

- **Workbook:** `docs/files-sent-from-them/Shutdown Salray 4_5 2026.xlsx` — sheets: `المباشرات` (start dates), `DATA`, `All (Salary)`, `السلف المصدر`, `السلف تجميع`, `الدوام`.
- **People:** about 456 (rows in the attendance sheet; reconcile with the salary sheet in the reference step).
- **Punches:** **SYNTHETIC** — no device export from the client (owner, 11 Oct 2026). Generate from the daily hours with `qa/coverage/tools/` and save under `punches/`, file name containing `SYNTHETIC`.
- **Client / site / period:** to fill in from the workbook during the reference step.
- **Notes:** A shutdown project spanning April–May with ~456 people; different layout. Consider a representative subset per case rather than all people, and justify it in the coverage matrix.
- **Status:** IN PROGRESS (run-01, 15 Oct 2026, branch `qa/coverage-2026-04_05-shutdown`).
