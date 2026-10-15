# Shared coverage tools

Scripts here serve every client-month. Write a tool once, here; a run folder keeps only run-specific scripts.
Python needs a venv with openpyxl (no system python has it): `tajwal-qa-work/venv-phos` works.

| Tool | Status | Purpose |
|---|---|---|
| workbook reader — SALARY/الدوام family | written — [salary_family_reader.py](salary_family_reader.py); maps: [tadamon-2026-07.json](workbook-maps/tadamon-2026-07.json), [jpmc-shadeeh-2026-07.json](workbook-maps/jpmc-shadeeh-2026-07.json), [cementra-other-2026-07.json](workbook-maps/cementra-other-2026-07.json), [cementra-other-2026-05.json](workbook-maps/cementra-other-2026-05.json), [cementra-2026-05.json](workbook-maps/cementra-2026-05.json), [gas-2026-05.json](workbook-maps/gas-2026-05.json), [golden-2026-05.json](workbook-maps/golden-2026-05.json), [maint-2026-05.json](workbook-maps/maint-2026-05.json) | `SALARY` + `الدوام` (+ linked payroll sheets), per-person/day hours and classification cells with provenance, formula recomputation and cross-sheet checks; Cementra Other maps P/S contract rows; Cementra May adds Friday, Sick, سلف, خصومات and abandoned Sheet1 reconciliation; GAS adds Shifts 156/144 h, daily K 14/8 JOD, advance/Sick ledgers and the Sheet1 copy audit; Golden adds Annual/SICK/Friday/advance/deduction sheet reconciliation, 16-hour S1/S2 patterns and manual-cell/SS-threshold audit; Maint May adds Friday/Sick/Annual/advance/deduction, manpower-plan and Sheet1 checks plus 21 pattern templates, 42-person reconciliation and the corpus exception ledger. |
| workbook reader — AMCO | written — [amco_reader.py](amco_reader.py) | Reusable by workbook, sheet name and month; writes the employee reference, rules and formula self-check. |
| workbook reader — Shutdown | written — [shutdown_reader.py](shutdown_reader.py) | Specialized reader for `DATA`, `All (Salary)`, `المباشرات`, both advance sheets and the dead `الدوام` mirror; preserves all 456 salary row slots, merges the six sequential twin pairs into 446 people, separates four spelling ghosts, recomputes formula columns, retains source-cell provenance and maps the hand-reviewed corpus exception ledger to SI records. |
| synthetic punch generator | written — [synthetic_punches.py](synthetic_punches.py); configs: [amco.json](punch-configs/amco.json), [tadamon.json](punch-configs/tadamon.json), [jpmc-shadeeh.json](punch-configs/jpmc-shadeeh.json), [cementra-other.json](punch-configs/cementra-other.json), [cementra-other-2026-05.json](punch-configs/cementra-other-2026-05.json), [cementra.json](punch-configs/cementra.json), [gas-2026-05.json](punch-configs/gas-2026-05.json), [golden-2026-05.json](punch-configs/golden-2026-05.json), [maint-2026-05.json](punch-configs/maint-2026-05.json), [shutdown-2026-04_05.json](punch-configs/shutdown-2026-04_05.json) | Daily hours → BioTime-format punch workbook, with a self-check; supports fixed month windows and free-date periods while leaving prior configs unchanged. Contract mode emits one Work-Code-attributed pair per positive contract-day and keeps one person badge. Cementra main May uses M/K 08:00 shifts; Cementra Other May uses KK P/S windows and non-overlapping contract pairs; GAS May uses 08:00 GAS1 day / 20:00 GAS2 night / 08:00 K windows and PH-aware 4-on/4-off schedules; Golden May uses M 08:00, S1 06:00, S2 14:00 cross-midnight, and K 08:00 starts with pattern-aware PH handling; Maint May uses one 08:00 day shift for all person-days; Shutdown uses one 07:00 start and exact source duration for the free-date 13 Apr–17 May cycle. MP D/N is source roster information only. Rules below. |
| compare — AMCO hours | written — [compare_hours.py](compare_hours.py) | Expected vs system payroll/billing classifications per alias × date × class; leaves the adjudication `class` blank, records source/computation status, and excludes money. |
| compare — salary-family payslips | written — [compare_payslips.py](compare_payslips.py) | Expected workbook/system-by-written-rule money and optional component hours vs mapped payslip lines, by alias/category; supports person-aggregate slips and per-contract slips for contract-aware oracles, plus normalized salary-family/legacy JSON and an optional category-to-line-type map. Free-date cycle mode matches monthly slips by `period_ref` and compares the separate P-12 settlement; it is gated by `monthly_close.cycle_mode=free_date`, preserving prior-client report output. |

Accepted pre-existing reader replay differences: JPMC's `self-check.json` samples a different order/content window for the cross-sheet difference examples between runs; Cementra May's and Golden May's canonical `rules.json` files contain reviewed policy text not reproduced by the generic map replay, and Golden's canonical `self-check.md` retains an extra identity-review note. Current generated outputs match the pre-delta reader source for those static files; canonical client references were not rewritten in this lane.

## Synthetic punch rules

Generated punches stand in for a device export the client will not provide. They must be plain and
traceable, not realistic:

1. **Format:** the layout of `docs/files-sent-from-them/Transaction_July_2026.xlsx` (BioTime export:
   per-employee header line, then `Date`, `Time`, `Punch State`, …, `Device Name`), so it goes through the
   normal import screen (T-5, `biotime-export.parser.ts`). Confirm with a 2-person file before generating all.
2. **Start time** = the start of the shift the employee's pattern gives that day (from the workbook's
   `WORK` code → the pattern set up for the site). Write the code → shift-start table into
   `<client>/punches/README.md`.
3. **Out** = In + that day's hours; crosses midnight when the shift does. 0 or blank hours → no punches. Minute-based configs retain `HH:MM`; a config may opt into `seconds_precision` when source hundredths of an hour are not whole minutes (GAS May uses exact `HH:MM:SS`).
4. **Double days** (e.g. 16 h): one continuous pair unless the workbook or roster shows two separate shifts;
   state the choice per client.
5. **No invented noise** — no missed punches, no jitter. Device-behaviour situations (K-101…K-106) are N-E.
6. File name contains `SYNTHETIC`; a `manifest.json` next to it records the source workbook, sheet, the
   code → start table, and the generator's git revision.
7. A difference that depends only on the chosen clock times (e.g. night premium, which day an overtime
   hour falls on) is classified `uncertain (synthetic times)`, never `product`.
8. For distinct concurrent contracts, keep each contract's Work Code and clock pair separate. Map the badge to the person; do not create one badge per contract unless a requirement explicitly makes identifiers contract-scoped.
