# GOLD05-UI delta 2 — import through payroll comparison

## Verdict

The run covers all 30 case rows in `reference/cases.md`: **13 COV, 5 PART, 0 GAP, 12 N-E** (orchestrator review; the lane's draft read 11/4/0/15 — K-057 → PART for G-79, K-016/K-023/K-067 → COV). The counts were recounted from `coverage-matrix.csv` after adjudication. The verdict basis is the second May payroll run carrying all five approved P-7 lines.

| Verdict | Count | Cases |
|---|---:|---|
| COV | 13 | K-001, K-002, K-004, K-009, K-010, K-012, K-016, K-017, K-023, K-032, K-056, K-067, K-201 |
| PART | 5 | K-006, K-008, K-020, K-021, K-057 |
| GAP | 0 | — |
| N-E | 12 | K-014/K-015, K-019, K-027, K-035 (incl. proposed K-066, folded), K-048/K-202, K-058/K-042, K-061, K-063, K-064, K-065, K-101–K-106 |

## Case-by-case verdicts

| K-id | Verdict | Class | Evidence |
|---|---|---|---|
| K-001 | COV | input | [payslips](system/payslips.json), [attendance](system/attendance.json) |
| K-002 | COV | input | [full import](data/stage2-gold05-import-full.json), [T-5 readback](sql/1792005568710-stage2-gold05-t5-full-import-readback.txt) |
| K-004 | COV | input | [world](system/world.json), [attendance](system/attendance.json) |
| K-006 | PART | product / G-64 | [OT authorizations](data/stage2-gold05-overtime-authorizations.json), [attendance](system/attendance.json), [adjudication](compare/adjudication.csv) |
| K-008 | PART | product / proposed G-80 | [acceptances](data/stage2-gold05-rest-ph-acceptances.json), [payslips](system/payslips.json) |
| K-009 | COV | input | [queue classification](data/stage2-gold05-queue-classifications.csv), [queue read](data/stage2-gold05-queue-read.json) |
| K-010 | COV | input | [world and leave readback](system/world.json), [payslips](system/payslips.json) |
| K-012 | COV | input | [world and leave readback](system/world.json), [payslips](system/payslips.json) |
| K-014/K-015 | N-E | input | [expected inputs](calc/expected.json), [P-2 preflight](data/stage2-gold05-p2-preflight.json) |
| K-016 | COV | input (D04 −96.98 via P-7; orchestrator review) | [P-7 lines](data/stage2-gold05-p7-lines.json), [payslips](system/payslips.json) |
| K-017 | COV | input | [payslips and SS](system/payslips.json), [SS/advance readback](sql/1792007580328-stage2-gold05-payslip-ss-advance-readback-r2.txt) |
| K-019 | N-E | source inconsistency | [setup inputs](../../reference/setup-inputs.md), [expected inputs](calc/expected.json) |
| K-020 | PART | product / G-55 | [payslips](system/payslips.json), [trace](sql/stage2-gold05-trace-adjudication.json), [adjudication](compare/adjudication.csv) |
| K-021 | PART | product / G-64 and proposed G-80 | [attendance](system/attendance.json), [payslips](system/payslips.json), [adjudication](compare/adjudication.csv) |
| K-023 | COV | input (D14: basic 0, rest 0, allowance denied; orchestrator review) | [P-7 lines](data/stage2-gold05-p7-lines.json), [payslips](system/payslips.json) |
| K-027 | N-E | source inconsistency | [setup inputs](../../reference/setup-inputs.md), [needs register](needs-register.md) |
| K-032 | COV | input | [world and hire dates](system/world.json), [P-2 preflight](data/stage2-gold05-p2-preflight.json) |
| K-035 | N-E | source inconsistency | [setup inputs](../../reference/setup-inputs.md), [world](system/world.json) |
| K-048/K-202 | N-E | input | [setup inputs](../../reference/setup-inputs.md), [payslips](system/payslips.json) |
| K-056 | COV | source inconsistency | [world](system/world.json), [payslips](system/payslips.json), [adjudication](compare/adjudication.csv) |
| K-057 | PART | product / proposed G-79 (P-7 lines excluded from the taxable base) | [P-7 lines](data/stage2-gold05-p7-lines.json), [payslips](system/payslips.json) |
| K-058/K-042 | N-E | input | [world](system/world.json), [expected roster](calc/expected.json) |
| K-061 | N-E | input | [setup inputs](../../reference/setup-inputs.md), [P-2 preflight](data/stage2-gold05-p2-preflight.json) |
| K-063 | N-E | source inconsistency | [self-check](../../reference/self-check.md), [expected rebuild](calc/expected.json) |
| K-064 | N-E | source inconsistency | [expected rebuild](calc/expected.json), [adjudication](compare/adjudication.csv) |
| K-065 | N-E | source inconsistency | [expected rebuild](calc/expected.json), [adjudication](compare/adjudication.csv) |
| K-066 | N-E | workbook-only; folded into K-035 by the orchestrator | [setup inputs](../../reference/setup-inputs.md), [world](system/world.json) |
| K-067 | COV | input (BI40 274.78 carried as a P-7 line, PD-430; orchestrator review) | [P-7 lines](data/stage2-gold05-p7-lines.json), [payslips](system/payslips.json) |
| K-101–K-106 | N-E | uncertain (synthetic) | [punch README](../../punches/README.md), [manifest](../../punches/manifest.json) |
| K-201 | COV | input | [PH acceptances](data/stage2-gold05-rest-ph-acceptances.json), [attendance](system/attendance.json), [payslips](system/payslips.json) |

## Stack and checkpoints

- Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gold05`, branch `qa/coverage-2026-05-golden`, tested revision `074f705c7d1a30a81c271244a732a51f0cadd4cd`.
- Working DB: `tajwal_qa_gold05_202605`; starting point was `_snap_world`. API 3630 and app 4803. Before UI actions, the API connection read `current_database()` as `tajwal_qa_gold05_202605`; evidence is `data/stage2-live-api-database-tajwal_qa_gold05_202605.json`. Stack scripts were invoked through Bash:

  ```sh
  rtk proxy bash qa/coverage/2026-05/golden/runs/2026-10-14-run-01/scripts/start-stack.sh tajwal_qa_gold05_202605
  rtk proxy bash qa/coverage/2026-05/golden/runs/2026-10-14-run-01/scripts/stop-stack.sh tajwal_qa_gold05_202605
  ```

- Snapshots retained: `tajwal_qa_gold05_202605_snap_p0`, `_snap_world`, `_snap_imported`, `_snap_sheets_approved`, `_snap_computed`, `_snap_computed_r2`. The final snapshot is sequence 2 with approved P-7 lines. No close or payment action was run.
- Stop completed cleanly. A final `lsof -nP -iTCP:3630 -iTCP:4803 -sTCP:LISTEN` returned no listeners; see `sql/stage2-listeners-final.txt`.
- Exact database inventory after sequence 2 is in `sql/stage2-database-inventory-after-computed_r2.txt`: the working DB and the six named snapshots above. The stage-0 smoke clone `tajwal_qa_gold05_202605_snap_smoke_actions` was dropped by exact name. No other Tajwal database was used or changed.

## Import and queues

- The two-person file (`D01/M` + `D05/S1`) was imported first: 72 events, 36 pairs, 72 inserted, zero quarantined or held. Read-back shows D05 on 1 May as ordinary work (06:00–22:00, 16 h) and on 25 May as PH work (06:00–22:00, 16 h). Evidence: `data/stage2-gold05-import-2p.json`, `sql/1792005559477-stage2-gold05-t5-two-person-segment-readback.txt`.
- The full file had 556 valid events. T-5 accepted it with 484 newly inserted events because the 72-event first segment was already present; final read-back has 556 unique events, 278 active pairs, and no quarantine. The D04/S2 check groups the 14:00 3 May IN with the 06:00 4 May OUT on entry date 3 May as a 16-hour pair (BR-5). Evidence: `data/stage2-gold05-import-full.json`, `sql/1792005568710-stage2-gold05-t5-full-import-readback.txt`.
- T-7 was read once before handling: 130 items total (109 `unauthorised_overtime`, 21 `roster_mismatch`). All 130 rows have alias/date/kind and an individual disposition in `data/stage2-gold05-queue-classifications.csv`. The 43 uncovered shortfall person-dates are D06=6, D13=16, D14=21; the 14 future-period `roster_mismatch` summaries on open-ended contracts are expected noise (lesson 24). All 12 dated leave days read as covered, not absences. No bulk acknowledgement was used.
- U-152 added the missing A-21 reason «تفويض OT-AUTH — GOLD05 May 2026 QA» from the OT reason list. Entity-scoped project manager U-140 authorized exactly 130 rows / 613.17 h, requested by the scoped supervisor. This includes 15 PH-date rows / 63 h; those authorizations are retained, while the hours are classified as PH and not double-paid as OT. Evidence: `data/stage2-gold05-overtime-authorizations.json`, `sql/1792006007279-stage2-gold05-a17-final-ot-auth-readback.txt`.
- Accepted work outside the roster: 16 rest-day dates / 165 h; 22 shift PH dates / 285 h; and the 12 K G-64 instances / 153 h (four dates × three people, 51 h per person). K on Friday 29 May is included in the rest acceptance (8 h each for D11–D13). The K PH entries are recorded as G-64 instances. Evidence: `data/stage2-gold05-rest-ph-acceptances.json`.
- Every queue item not in the acceptance lists is classified in the row-level CSV. The stated shortfalls and future-period mismatches were treated as input/roster noise; no item was filed as a product defect without a rule and read-back.

## Sheets, P-7, and P-2

- Created 31 daily sheets and completed the supervisor → department head → HR → client chain (124 role actions). The May 30 readiness blocker was read, resolved through the indicated path, then final readiness read once: 31/31 clear. Snapshot `_snap_sheets_approved` is before P-7. Evidence: `data/stage2-gold05-sheet-approvals.json`, `data/stage2-gold05-daily-sheet-readiness-final.json`, `sql/1792006647830-stage2-gold05-sheet-chain-final-readback.txt`.
- P-7 was attempted before the first compute and correctly refused because no computed payslip existed; no adjustment row was created by that refusal. P-2 sequence 1 then completed for May with 14 slips and no halts (`01M4XZ3WGJRZ5ECCTS369CVY23`); snapshot `_snap_computed` was taken.
- U-152 created three A-6 categories: «فروقات راتب — GOLD05 May 2026» (positive salary differences), «خصم يدوي — GOLD05 May 2026» (negative deduction), and «تسوية إجمالي يدوية — GOLD05 May 2026» (D14 positive gross override category). After verifying zero advance plans (G-49 cannot apply), the maker/checker flow created and approved five P-7 lines: D05 +64.17, D08 +5.19, D09 +4.92, D04 −96.98, D14 +274.78 JOD. Maker was `QA-GOLD05-PAYROLL`; checker was `QA-GOLD05-HR`. One run-local verifier pass used the wrong login casing; this was a harness readback mismatch, fixed by normalizing the login, with no duplicate line. All five final lines read back as approved.
- P-2 sequence 2 (`01M4XZB7E8MAES9Y9RVBNH0YRA`) completed on the same May cell with 14 slips and zero halts. Gross 9,518.2572 JOD; deductions 583.4574 JOD; net 8,934.7998 JOD; employee SS 397.8750 JOD across 10 enrollees; advances 0; INV-12 has 14 nonnegative person sums. Snapshot `_snap_computed_r2` is the verdict basis. Evidence: `data/stage2-gold05-p2-preflight.json`, `data/stage2-gold05-p2-seq2-run.json`, `system/payslips.json`, `system/attendance.json`.
- The one P-2 readiness read was clear: 6 Jordan-2026 brackets (labelled G-28 workaround), P-8 ceiling 3,733 JOD / employee 7.5% / employer 14.25%, 12 January hire placeholders + 2 May hire dates, 31 complete sheets, and zero advance plans. No P-2 halt required a stop.

## Contract money inputs and focused read-back

No general/personal allowances or advances were entered. Monthly M amounts: D01 500, D02 840, D03 960, D06 500, D07 350, D08 475, D09 450, D10 350, D14 500 JOD/month. Shifts: D05/S1 450 and D04/S2 430 JOD/month. Daily K: D11–D13 C=450, stored as 12 hours/day ÷ 27 days = 1.388888… JOD per basic hour. The five manual P-7 lines are listed above.

- D01/M: the line shows 160 basic hours and 483.8709677419 JOD; this amount includes the 40 h paid-rest and 40 h PH allowance folded under PD-364. Eight annual-leave hours add 16.1290322581 JOD; rounded gross is 499.9999 JOD. M PH allowance quantity is 40 h for continuity-qualified people; D02 remains continuous through approved Annual leave on 31 May. D14 is denied (no attendance or leave). The allowance and rest-entitlement quantities are visible in the line read-back.
- D06/M: written-rule BR-6a expects 36.190476 h paid rest from ratio 19/21. The computed rule trace instead uses 40 h at ratio 1, producing +7.68049155 JOD basic and downstream tax impact (existing G-55).
- D05/S1: required 160 h, basic 450 JOD, and 96 PH hours across 25–30 May at ×1.5 (=405 JOD). The 64.17 JOD P-7 difference is included in sequence 2.
- D04/S2: 240 required hours; the 14:00–06:00 next-day pair lands on 3 May entry date. Its −96.98 JOD deduction is present in sequence 2.
- K: basic rate is 450÷27÷12 = 1.388888… JOD/h; written OT rate is (290÷248)×1.25. D11–D13 each worked 8 h on K rest date 29 May. Actual rest work is 9.35483871 JOD each, versus 11.11111111 JOD at the personal rate with ×1.0; the effective rest line incorrectly resolves the 290÷248 OT base (proposed G-80). K dates 25, 26, 28, 30 carry the expected legal-entity PH overlay under existing G-64.
- A-7 types «إجازة سنوية» and «إجازة مرضية» are paid and count toward the rest week. E-9 read back 20 positive opening balance plans (days rounded to 0.01) and omitted 8 blank/zero balances. P-5 read back all 12 supplied dates approved: D01 annual 2 May; D02 annual 31 May; D07 annual 12–14 May; D09 and D10 annual 6 May; D03 sick 23–24 May; D10 sick 16, 23, and 24 May. Annual requests total 56 h and sick requests 40 h; P-2 prices both as paid leave. A-7 sick type had `carriesOver=true` only to let E-9 accept its opening balance; A-10 still has `sick_carries_over=false`. This is a labelled input workaround and a candidate setup issue, not a filed G-id.
- SS read-back has exactly D01–D10 enrolled once at C; D11–D14 are not enrolled under SS-BK. The earlier source day thresholds D03=12 and D04/D05/D10=8 were preserved as metadata; no per-person threshold field was offered, and every enrollee is above their threshold.

## Comparison and classifications

The run-local comparison adapter maps system `holiday_work` to expected `public_holiday_work`. The payslip comparator has 238 rows and 71 workbook differences; 26 written-rule money differences exceed the 0.0005 JOD adjudication tolerance. The hour comparator has 1,736 cells, 74 workbook differences, and 30 cells different from the written-rule oracle. The adjudication file contains 148 rows: 55 product, 63 source inconsistency, 29 harness, and 1 input. Full row-by-row reasons and evidence are in `compare/adjudication.csv`; the summaries are in `compare/comparison.md` and `compare/adjudication-summary.json`.

The main adjudications are:

- **Existing G-55:** D06 BR-6a rest quantity 40 h vs 36.190476 h expected; +7.68049155 JOD basic, with a downstream tax change.
- **Proposed G-79:** approved positive P-7 `settlement_component` lines are excluded from the income-tax base. D05's tax is 5.25 JOD vs 8.4585 expected (−3.2085); D08 and D09 are −0.25951085 and −0.24601758 JOD. The read-only trace records the taxable-base line definition and the approved settlement line in `sql/stage2-gold05-trace-adjudication.json`.
- **Proposed G-80:** K rest work on 29 May uses the OT base 290÷248 instead of personal 450÷324 with ×1.0; −1.75627240 JOD per person (D11–D13).
- **Existing G-64:** the legal-entity A-8 calendar overlays 153 K hours (51 h/person) onto PH dates. Written-rule class totals are 2,380 basic / 550.17 OT / 165 rest / 285 PH hours; the run reads 2,236 basic / 541.17 OT / 165 rest / 438 PH. The 153-hour increase in PH consists of 144 h moved from K basic and 9 h moved from K OT. Its cash delta is −0.21841398 JOD per K person, as in the REF oracle.
- **Source inconsistencies:** the workbook's M Eid block is 48 h per eligible person while the accepted calendar/pattern yields 40 h; its 8 h on Friday 29 double-counts Friday rest (FR-FRI-8). The deleted OT/rest formulas SI-001…018 and the remaining workbook-only formula/audit quirks are not system defects; the system matches the written-rule side where specified.
- **Input:** D04's workbook comparison displays the deduction as a positive magnitude, while the instructed P-7 line is −96.98 JOD.
- **Harness:** 29 rows were resolved as adapter/precision/readback presentation issues. The system `holiday_work` alias was mapped to `public_holiday_work`; exact decimal line values round to 4dp on payslips. No shared action was changed in delta 2.

Existing coverage references used: G-23, G-28, G-50, G-54, G-55, G-63, G-64, G-66, G-75. Proposed new behaviour references: **G-79** (P-7 settlement tax base) and **G-80** (K rest rate uses OT override). `qa/coverage/GAPS.md` and the shared catalogue were not edited. The A-9/A-10 limitations accepted from delta 1 remain G-63 and G-66/OR-12; A-10 has a rest multiplier but no flat JOD/hour field (G-54); A-8 is legal-entity scoped (G-64).

## Actions and run outputs

- Delta 2 added or changed no shared `@tajwal/e2e/actions` actions, so it required no new action smoke. Import, approvals, payroll, readbacks, and comparison used existing actions and run-local adapters/scripts. No `app/`, `api/`, or `contracts/` file was changed.
- Main outputs: `system/payslips.json`, `system/attendance.json`, `compare/comparison.md`, `compare/adjudication.csv`, `coverage-matrix.csv`, `findings.md`, `needs-register.md`, `journey-log.md`, `scope-and-environment.md`, and `data/stage2-lane-metrics.json`.
- Requested lane metrics were saved in `data/stage2-lane-metrics.json`: 30 cases / 19 commands per case, 582 shell commands, 59 failed command attempts, 18 script reruns, 14 run scripts created (7 edited after creation), 23 shared actions used, 29 screenshots, 0 traces, and 29 data files. The lane scorer had no model or wall-time data.
- No commit, staging, stash, checkout, or reset was performed.
