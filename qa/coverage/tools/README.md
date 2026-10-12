# Shared coverage tools

Scripts here serve every client-month. Write a tool once, here; a run folder keeps only run-specific scripts.
Python needs a venv with openpyxl (no system python has it): `tajwal-qa-work/venv-phos` works.

| Tool | Status | Purpose |
|---|---|---|
| workbook reader — SALARY/الدوام family | written — [salary_family_reader.py](salary_family_reader.py); maps: [tadamon-2026-07.json](workbook-maps/tadamon-2026-07.json), [jpmc-shadeeh-2026-07.json](workbook-maps/jpmc-shadeeh-2026-07.json) | `SALARY` + `الدوام` (+ linked payroll sheets), per-person/day hours and classification cells with provenance, formula recomputation and cross-sheet checks; add a workbook by adding a map. |
| workbook reader — AMCO | written — [amco_reader.py](amco_reader.py) | Reusable by workbook, sheet name and month; writes the employee reference, rules and formula self-check. |
| workbook reader — Shutdown | to write | `DATA`, `All (Salary)`, `المباشرات`, two advance sheets. |
| synthetic punch generator | written — [synthetic_punches.py](synthetic_punches.py); configs: [amco.json](punch-configs/amco.json), [tadamon.json](punch-configs/tadamon.json), [jpmc-shadeeh.json](punch-configs/jpmc-shadeeh.json) | Daily hours → BioTime-format punch workbook, with a self-check. Rules below. |
| compare — AMCO hours | written — [compare_hours.py](compare_hours.py) | Expected vs system payroll/billing classifications per alias × date × class; leaves the adjudication `class` blank, records source/computation status, and excludes money. |
| compare — salary-family payslips | written — [compare_payslips.py](compare_payslips.py) | Expected workbook/system-by-written-rule money vs payslip amounts, by alias and expected category; accepts normalized salary-family oracle JSON and earlier line-id JSON, nested per-person or flat line arrays, with an optional category-to-line-type map. |

## Synthetic punch rules

Generated punches stand in for a device export the client will not provide. They must be plain and
traceable, not realistic:

1. **Format:** the layout of `docs/files-sent-from-them/Transaction_July_2026.xlsx` (BioTime export:
   per-employee header line, then `Date`, `Time`, `Punch State`, …, `Device Name`), so it goes through the
   normal import screen (T-5, `biotime-export.parser.ts`). Confirm with a 2-person file before generating all.
2. **Start time** = the start of the shift the employee's pattern gives that day (from the workbook's
   `WORK` code → the pattern set up for the site). Write the code → shift-start table into
   `<client>/punches/README.md`.
3. **Out** = In + that day's hours; crosses midnight when the shift does. 0 or blank hours → no punches.
4. **Double days** (e.g. 16 h): one continuous pair unless the workbook or roster shows two separate shifts;
   state the choice per client.
5. **No invented noise** — no missed punches, no jitter. Device-behaviour situations (K-101…K-106) are N-E.
6. File name contains `SYNTHETIC`; a `manifest.json` next to it records the source workbook, sheet, the
   code → start table, and the generator's git revision.
7. A difference that depends only on the chosen clock times (e.g. night premium, which day an overtime
   hour falls on) is classified `uncertain (synthetic times)`, never `product`.
