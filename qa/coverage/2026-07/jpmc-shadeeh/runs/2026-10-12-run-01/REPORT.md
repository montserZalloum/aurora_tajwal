# JPMC & Shadeeh — July 2026 QA report

## Delta 4 final status

The ten allowance rows were entered by HR through E-3 and verified on sequence-2 payslips. Per the orchestrator ruling, a normal recompute is P-2 starting the next sequence on the same department-period. U-104 ran P-2 once more for each site cell; both sequence-2 runs completed with 27 slips total and zero halts. The latest comparison replaces the delta-2 result, while attempt 1 remains preserved in [`system/payslips-attempt1.json`](system/payslips-attempt1.json), [`compare/comparison-attempt1.md`](compare/comparison-attempt1.md), and comparator attempt-1 files. `_snap_final` was created after both sequence-2 runs; no close or payment was run.

**Final verdict:** 6 COV, 10 PART, 0 GAP, 11 N-E (27 cases; orchestrator review moved K-045 COV → PART for G-54), recounted from the table below and [`coverage-matrix.csv`](coverage-matrix.csv).

## Run and environment

- Worktree revision `fcbb4fefaeed4320b91632e3da530264a7f46ed7`, branch `qa/coverage-2026-07-jpmc-shadeeh`.
- Database `tajwal_qa_jpmc_202607`; API 3580; app 4753. The live API session returned this `current_database()` before UI actions. Both services are stopped and ports are clear.
- Snapshots: `_snap_p0`, `_snap_world`, `_snap_imported`, `_snap_sheets_approved`, `_snap_computed`, `_snap_final`. `_snap_final` was taken once after both sequence-2 runs.
- Payroll only. No billable rate/invoice evidence existed; no work package, A-4, B-1, invoice, or sale rate was created.
- DBs created: working `tajwal_qa_jpmc_202607`; snapshots `tajwal_qa_jpmc_202607_snap_p0`, `_snap_world`, `_snap_imported`, `_snap_sheets_approved`, `_snap_computed`, `_snap_final`; disposable `tajwal_qa_jpmc_202607_snap_smoke_actions` was dropped after stage-0 smoke. No other DB was used, created, dropped, or reseeded.

## Delta 3 allowance correction and recompute disposition

HR owning role `qa-jpmc-contract-hr` used the existing E-3 recurring contract-allowance path, effective 2026-07-01. All ten nonzero source values returned HTTP 201 and were present in one DB readback; no BC bonus value was nonzero.

| Alias | Workbook source | Allowance kind | Amount (JOD) |
|---|---|---|---:|
| J02 | SALARY!D29 | General | 100 |
| J03 | SALARY!D30 | General | 50 |
| J07 | SALARY!D34 | General | 100 |
| J08 | SALARY!D35 | General | 284 |
| J09 | SALARY!D36 | General | 200 |
| J10 | SALARY!D37 | General | 100 |
| J14 | SALARY!D41 | General | 100 |
| J21 | SALARY!D48 | General | 200 |
| J21 | SALARY!BB48 | Personal | 250 |
| J27 | SALARY!D54 | General | 100 |

The allowance correction is verified in the latest result. The accepted sequence-1 runs are preserved as attempt 1. Sequence 2 is the normal recompute path under the delta-4 ruling. The nine prior sequence-1 instalments remain bound to their sequence-1 lines and are absent from the latest slips; J14's previously deferred 200 JOD instalment now posts on sequence 2 after the allowance raises its pre-advance net above 200 JOD. See [`data/stage3-p2-advance-binding.json`](data/stage3-p2-advance-binding.json) and the latest payslips. The earlier UI/code path audit remains historical evidence for why the next P-2 action creates a new sequence: [`data/stage2-p2-recompute-path-audit.md`](data/stage2-p2-recompute-path-audit.md).

## Actors and setup

| Owner / role | Work recorded |
|---|---|
| U-152, system administrator | Reused the p0 JPMC client; created the two sites, job title/department scaffolding, client representative, and data scope / approval setup. |
| `qa-jpmc-contract-hr`, HR | Created 27 onboarding records and E-3 contracts; set E-2 hire dates for the ten advance-bearers. |
| U-140, project manager | Created `day-8h`, cycles/patterns and device/import setup; managed queue authorizations and rule completeness/activation flow. |
| U-104, payroll accountant | Configured client/site payroll rules, performed P-2 readiness, and ran each site P-2 in sequences 1 and 2. |
| U-121, site supervisor; U-112, department head; U-133, HR; `qa-jpmc-clientrep` | Prepared and approved the 62 July daily sheets through the owning-role chain; 62 decisions per role. |

## P-2 by site

| Cell | Aliases | Sequence 1 (attempt 1) | Sequence 2 (final) |
|---|---|---|---|
| «الأبيض» / «Belt JPMC» | J01, J03, J04, J06, J10, J11, J12, J14, J15, J16, J17, J18, J19, J21, J25, J27 | `01M4RCZ2V13SRDX7R3K5APGPXK` completed, 16 slips, 0 halted | `01M4RHTHMDW8NSHKK3185TERZN` completed, 16 slips, 0 halted |
| «الشيدية» / «Belt JPMC» | J02, J05, J07, J08, J09, J13, J20, J22, J23, J24, J26 | `01M4RCZPDK4W8CX64KX4HKW5S0` completed, 11 slips, 0 halted | `01M4RHTRRCYS004561S7YN8P4Y` completed, 11 slips, 0 halted |

The alias split follows the contracts’ home site, including J15/J21 tie-breaking and the five unstated homes under SITE-INPUT. Sequence-1 readbacks remain in [`data/stage1-p2-albayda-run.json`](data/stage1-p2-albayda-run.json), [`data/stage1-p2-shadeeh-run.json`](data/stage1-p2-shadeeh-run.json), and [`system/payslips-attempt1.json`](system/payslips-attempt1.json). Sequence-2 one-shot readbacks are [`data/stage3-p2-albayda-sequence2.json`](data/stage3-p2-albayda-sequence2.json), [`data/stage3-p2-shadeeh-sequence2.json`](data/stage3-p2-shadeeh-sequence2.json); latest merged slips are [`system/payslips.json`](system/payslips.json) (27 people, 144 lines). Classification readback is [`system/attendance.json`](system/attendance.json) (731 rows).

## Rules and resolved payroll behavior

Two profile rule sets were activated at site scope (one per site; 30 rules each). A-12 completeness, A-9 dry run, activation preview, and activation completed before the import. The system-level rule digest was unchanged. Effective values and per-person resolved rules are in [the rule readback](data/stage1-site-rules.json); J02 (monthly) and J01 (daily) were checked as representative resolved employees before import.

| Kind / people | Scope and effective parameters |
|---|---|
| `شهري` / 9 | Contract salary from SALARY C; C/248 hourly basis; OT ×1.25; rest-day work ×1.5; weekly BR-6a rest proration; nominal 8h day; no July holiday allowance. |
| `يوميات` / 18 | E-3 daily wage and fixed site rate 14 JOD per 8h (1.75 JOD/h; C=290 is not the rate); OT flat 1 JOD/h; no rest proration; no July holiday allowance. A-10 had no fixed JOD/hour rest-day field; it offered a multiplier, so 0.5714 was used (0.99995 JOD/h). This is F-01 and the proposed G-54 capability. |
| Social security | Distinct attendance days `>16`; employee 7.5%, employer 14.25%; registered-wage pot. BK>0 enrollments use BK÷0.075 as registered wage; BK blank/0 remains unenrolled. P-8 2026 bounds were entered before both P-2 runs. |

Six repo Jordan-2026 tax brackets were loaded as the labelled G-28 workaround, all unconfirmed. The 72 J05 leave hours were not entered per LEAVE-J05. No holiday allowance was applied.

## Import, queues, and sheets

The single-device synthetic source was imported first as the two-person file (122 valid events), then the full file (1,340 new + 122 overlaps = 1,462 unique events; 670 punch pairs). All 27 badges were mapped. The six July 11 22-hour spans remained on July 11 and were acknowledged. The 21 listed rest-day acceptances and exactly workbook-paid OT authorizations (649 person-days / 2,031.5h) were applied. The approval chain completed 62/62 daily sheets.

### F-04 — 51 open `roster_mismatch` items

A single read-only DB readback compared each queue item’s stored evidence with current July attendance and assigned-pattern totals. The queue stores a month only (`entry_date_label` is null), not a triggering date. Row-level alias, period, hours, deviation, stale marker, blank roster dates, off-pattern dates, and July 11 spans are in [the 51-row adjudication](data/stage1-roster-mismatch-adjudication.csv) and [raw readback](data/stage1-roster-mismatch-detail-readback.json).

- **24 July items:** J01, J02, J03, J04, J06, J07, J08, J09, J11, J12, J13, J14, J15, J16, J17, J18, J19, J20, J22, J23, J24, J25, J26, J27. Current absolute payable-vs-pattern differences range from 28h to 133h (J14 is −94h; J20 −38h). The detector rule is a month-level `abs(actual − roster) > tolerance_seconds`, with `tolerance_seconds=86400` (24h). All 24 current differences still exceed the rule. These are July records only.
- **23 of the 24 July queue records have stale stored `evidence.actual_seconds`** versus the current payable-hour sum; J01 matches. This is a product queue-evidence freshness issue (the upsert preserves older evidence), not a false detector trigger: the live differences still exceed the explicit 24h rule. The detector itself was not shown wrong. G-23 is the closest existing queue-evidence gap; no new gap is proposed for this same behavior.
- **Input/source detail:** July blank rostered cells and off-pattern dates are enumerated by alias in the CSV. J02/J07 also have Roster-vs-SALARY schedule conflicts; SALARY was used under ROSTER-J02/J07. J12/J13/J16/J19/J23/J24 have the six 22-hour July 11 spans. J01’s current evidence is consistent with its synthetic July totals.
- **27 September items:** J01–J27, month-scoped; actual is zero and roster hours remain assigned. The fixture contains July punches only, so these are our July-only synthetic-input/pattern-scope artifact, not evidence of missing September work.

No bulk acknowledgment was applied. The row-level details preserve all 51 classifications.

## Comparison and readbacks

`compare_hours.py` compared 837 person-days × four classes (3,348 cells). All 3,348 payroll hour cells match both the workbook and written-rule classifications; payslip hour quantities match for all 27 aliases. The expected 837 days (27×31) comprise 731 positive-hour days plus 106 blank/zero days. The DB has 731 attendance/classification rows, all matching the positive work days. The remaining 106 zero/no-punch days have no row or punch and no stated reason; they are not missing positive-work records. Evidence: [hours comparison](compare/hours/comparison.json), [latest attendance](system/attendance.json), and [expected calculation](calc/expected.json).

`compare_payslips.py` compared 432 alias/category rows against the sequence-2 slips: 295 exact workbook matches, 110 differences, and 27 `other_deductions` rows without a system-line mapping. The comparator used the run-scoped [JPMC allowance line map](data/stage3-jpmc-payslip-line-map.json) so `allowance_general` and `allowance_personal` are included. The 110 differences are fully classified in [adjudicated.csv](compare/payslips/adjudicated.csv); the raw comparator result is [comparison.json](compare/payslips/comparison.json). The 27 non-comparable `other_deductions` rows are harness limitations, not product differences. Class tags overlap where a total combines causes.

| Category | Match | Differs | Not comparable |
|---|---:|---:|---:|
| advance_recovery | 18 | 9 | 0 |
| allowances | 21 | 6 | 0 |
| annual_leave_pay | 26 | 1 | 0 |
| bank_net | 10 | 17 | 0 |
| basic | 17 | 10 | 0 |
| gross | 15 | 12 | 0 |
| holiday | 27 | 0 | 0 |
| income_tax | 22 | 5 | 0 |
| net | 10 | 17 | 0 |
| other_deductions | 0 | 0 | 27 |
| overtime | 17 | 10 | 0 |
| rest_day_friday | 18 | 9 | 0 |
| salary_difference | 27 | 0 | 0 |
| sick_leave_pay | 27 | 0 | 0 |
| social_security | 26 | 1 | 0 |
| total_deductions | 14 | 13 | 0 |

The overlapping difference-class tags are product 52, source_inconsistency 38, harness 37, environment 20, owner_ruling_needed 8, input 0, uncertain 0. The exact row-level classes and reasons are in `adjudicated.csv`.

| Alias | Line / amount | Class and cause |
|---|---|---|
| J09, J17 | `advance_recovery`: 200 JOD each expected; 0 on latest slip | `product`, G-49 variant. The pointers still target sequence-1 lines; the sequence-2 slips omit the recoveries. The nine missing instalments total 995 JOD. |
| J07 | `rest_day_friday`: workbook 214.5145; written-rule 217.7419; system worked-rest 159.6774 JOD | `product`, G-55. Combined basic+rest differs from the BR-6a candidate by 10.7526 JOD. |
| J10 | `rest_day_friday`: workbook 107.6603; written-rule 110.3006; system worked-rest 39.9193 JOD | `product`, G-55. Combined basic+rest differs from the BR-6a candidate by 1.5642 JOD. |
| J21 | `rest_day_friday`: workbook 180.6450; written-rule 256.3416; system worked-rest 97.9838 JOD | `product`, G-55. Combined basic+rest differs from the BR-6a candidate by 15.8357 JOD. |
| J27 | `rest_day_friday`: workbook 32.2580; written-rule 41.9355; no separate system worked-rest line | `product`, G-55. Paid-rest amount is folded into basic; combined amount differs from the BR-6a candidate by 1.7921 JOD. |
| J21 | `overtime`: workbook 81.6532 vs written/system 18.1451 JOD | `source_inconsistency`, SI-013/SI-015. The system follows the written OT rule. |
| J02, J07–J10, J20, J27 | `overtime`: workbook zero vs positive system OT | `source_inconsistency`, including SI-007…014; SALARY AN/cached OT conflicts with the positive `الدوام` OT source. The system follows the written rule. |
| J04 | `basic`: workbook 627.2727 vs written/system 434 JOD | `owner_ruling_needed`, PAY-J04. The separate AV31 workbook override has no independent instruction; dependent gross/net rows follow this ruling. |
| J05 | `annual_leave_pay`: workbook 29 / BR-10b candidate 126 vs system 0 JOD | `owner_ruling_needed`, LEAVE-J05. The 72 hours were deliberately not entered. |
| J08, J09, J02, J21, J07 | `income_tax`: system 51.4487, 41.3743, 19.2741, 17.9618, 6.0558 vs workbook zero | `environment`, labelled unconfirmed G-28 workaround. |
| J27 | `social_security`: workbook 45 vs system 0 JOD | `source_inconsistency`: manual SALARY!BK54=45 with 14 qualifying days under the configured `>16` threshold. |
| J21, J03, J10, J07, J14, J27 | `allowances`: expected amounts vs displayed amounts differ by less than 0.0001 JOD | `harness`: exact line amounts reconcile; the stored `amount` is truncated to four decimals. All ten allowance inputs were entered and are present. |
| J02 | `basic` 503.2258 + `rest_day_friday` 296.3710 vs system basic 600.0000 + worked-rest 199.5967 JOD | `harness`: monthly paid rest is folded into basic; combined totals match within stored precision. |
| J20 | gross written-rule 318.804985 vs stored gross 318.8048 JOD | `harness`: line amounts persist at four decimals; exact amount readback reconciles. |

### BR-6a paid-rest residue

BR-6a says weekly worked ÷ available roster days for Saturday–Thursday weeks. The REF calculator follows that text. The persisted weekly summary includes accepted off-pattern rest-day work in `worked` without including those off-pattern dates in `available`. For J21, weeks 3 and 4 each read **6/5**: accepted July 11/18/25 off-pattern rest work raises the weekly numerator, while those dates remain outside the denominator. J07/J10/J27 also show rostered Friday availability in the system denominator; whether rostered Friday counts inside a Saturday–Thursday availability window needs owner confirmation. The REF calculation was not changed.

| Alias | Roster hours | System worked / available | System paid rest | REF worked / available | REF paid rest | Accepted off-pattern rest dates | Result |
|---|---:|---:|---:|---:|---:|---|---|
| J07 | 216 | 24 / 27 | 28.4442h | 18 / 24 | 24.0000h | Jul 10, 11, 24, 25 | product |
| J10 | 216 | 24 / 27 | 28.4442h | 20 / 22 | 29.0909h | Jul 20 | product |
| J21 | 176 | 23 / 22; weeks 3–4 are 6/5 each | 72.0000h | 20 / 22 | 65.4545h | Jul 11, 18, 25 | product; Friday scope not applicable |
| J27 | 216 | 14 / 27 | 16.5925h | 13 / 24 | 17.3333h | none | product; Friday scope owner confirmation |
| J14 | 176 | 10 / 22 | 32.7272h | 10 / 22 | 32.7273h | none | match |
| J20 | 176 | 18 / 22 | 58.9089h | 18 / 22 | 58.9091h | none | match |

Full date, parameter, and weekly readbacks are in [`data/stage2-br6a-readback-adjudication.json`](data/stage2-br6a-readback-adjudication.json). G-55 remains a proposal. Its text should state the J21 6/5 weeks and require owner confirmation on rostered-Friday availability.

### G-48 and G-49

- **G-48 not reproduced.** The accepted read-only assessment readback shows `ss_assessment.pot` equals each enrolled person's registered wage, with divergence warnings present; see [`data/stage1-p2-money-audit-readback.json`](data/stage1-p2-money-audit-readback.json). No G-48 product claim is made.
- **G-49 completed-run variant reproduced.** Nine instalment pointers remain on sequence-1 lines: J02=50, J03=50, J05=175, J06=100, J09=200, J11=100, J15=70, J17=200, J26=50 JOD. None appears on those latest sequence-2 slips. J14=200 is now posted on sequence 2 after allowance correction, consistent with the BR-9e net gate. Across both sequences there are ten `advance_repayment` lines and each installment has one pointer; no pointer is double-bound. The latest payroll sequence nevertheless omits 995 JOD. Readback: [`data/stage3-p2-advance-binding.json`](data/stage3-p2-advance-binding.json).

G-23 covers the exact existing wording “An open unauthorised-overtime queue item kept stale seconds after re-classification (pay was not affected).” JPMC's queue kind and trigger differ; stale seconds persist on `roster_mismatch` rows through the same generic upsert path, with no pay effect. G-23 remains the closest existing gap. G-28 is the labelled income-tax workaround; G-38 is related daily rest behavior; G-50 was handled before P-2; G-53 is a different pattern. Keep proposed **G-54** for the missing flat daily rest-rate control and proposed **G-55** for BR-6a numerator/denominator behavior. G-49 covers the sequence-2 recovery loss; no new G-ID is proposed.

## Actions and smoke evidence

- Shared actions changed: `a10` supports target conjunctions for repeated site rules; `a13.grantScope` uses the visible hint to disambiguate duplicate department labels; `c1` accepts `departmentId`, validates ID/label agreement, and fails closed on ambiguous labels. No app `data-testid` change was needed.
- Delta 3 changed no shared action. It reused `e3.addAllowance`; the owning-role UI action succeeded and the 10-row DB readback passed, so no new action smoke was needed. Delta-3 evidence: [allowance screenshot](screenshots/stage2-allowance-first-general.png), [readback](data/stage2-allowances-readback.json).
- Delta 4 changed or added no shared action. It reused `p2.runPayroll` through U-104; the run-specific sequence-2 guard and readback scripts are [`scripts/run-jpmc-p2-sequence2-once.ts`](scripts/run-jpmc-p2-sequence2-once.ts) and [`scripts/read-jpmc-p2-sequence2-readbacks.ts`](scripts/read-jpmc-p2-sequence2-readbacks.ts). No new action smoke was applicable.
- Reused from Tadamon: `a11` profile clone/apply, `p8.setWageBound`, `t1` classification retry (attempt unavailable because no retry request/control existed), and `t2` daily-sheet preparation/acceptance.
- Smokes: `a10` target-conjunction 1/1; `c1` duplicate-department-ID 1/1; `p8` 1/1 on disposable clone ([Tadamon smoke artifact](../../../../../../qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/data/stage1-r2-p8-wage-bound-smoke.json)); stage-0 `t10` 1/1 on disposable clone ([JPMC evidence screenshot](screenshots/stage0-codes-t10-unprovisioned-site-gate.png)). The smoke registry and focused c1 smoke case were updated; no new business action was added. JPMC c1 artifact: [smoke](data/action-smoke-c1-duplicate-department-id.json). Stage-1 a10 artifact: [smoke](data/action-smoke-a10-targeting-conjunction.json). Tadamon/AMCO comparison regression reruns were exactly equal before/after.
- Lane metrics: the requested command was run with `--lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-jpmc/ui --prefix stage1 --cases 27 --json`. The lane directory exists, but `events.jsonl` is absent, so the command stopped with ENOENT and produced no delta-4 JSON. The existing [`data/stage1-lane-metrics.json`](data/stage1-lane-metrics.json) and [`data/stage1-lane-metrics-input-note.md`](data/stage1-lane-metrics-input-note.md) are the earlier delta-3 attempt, not metrics for the final sequence-2 run. See [`data/stage1-lane-metrics-delta4-note.md`](data/stage1-lane-metrics-delta4-note.md).

## Cases

Every case in [reference/cases.md](../../reference/cases.md) has one verdict row. Workbook-only quirks remain N-E where no product behavior was tested.

| Case | K-id | Verdict | Class | Evidence |
|---|---|---|---|---|
| Overtime on a rostered day | K-006 | **COV** | source_inconsistency | [comparison.md](compare/comparison.md); [comparison.json](compare/hours/comparison.json); [stage1-jpmc-overtime-qa-authorization.pdf](data/stage1-jpmc-overtime-qa-authorization.pdf) |
| Work on a rest day | K-008 | **COV** | input | [stage1-t2-jpmc-rest-day-acceptances.json](data/stage1-t2-jpmc-rest-day-acceptances.json); [payslips.json](system/payslips.json) |
| Rostered shortfall | K-009 | **PART** | product; input; source_inconsistency | [stage1-roster-mismatch-detail-readback.json](data/stage1-roster-mismatch-detail-readback.json); [stage1-roster-mismatch-adjudication.csv](data/stage1-roster-mismatch-adjudication.csv) |
| Annual leave within balance | K-010 | **PART** | owner_ruling_needed | [comparison.md](compare/comparison.md); [needs-register.md](needs-register.md) |
| Sick leave | K-012 | **N-E** | uncertain | [cases.md](../../reference/cases.md); [setup-inputs.md](../../reference/setup-inputs.md) |
| Personal allowance entered by hand | K-013 | **COV** | input corrected; sequence-2 personal allowance line present | [stage2-allowances-readback.json](data/stage2-allowances-readback.json); [payslips.json](system/payslips.json); [comparison.md](compare/comparison.md) |
| Current advance/recovery | K-014 | **PART** | product (G-49 completed-run variant); input convention | [stage3-p2-advance-binding.json](data/stage3-p2-advance-binding.json); [payslips.json](system/payslips.json); [comparison.md](compare/comparison.md) |
| Older advance only | K-015 | **PART** | product (G-49 completed-run variant) | [stage3-p2-advance-binding.json](data/stage3-p2-advance-binding.json); [payslips.json](system/payslips.json); [comparison.md](compare/comparison.md) |
| Social-security contribution | K-017 | **PART** | source_inconsistency; owner_ruling_needed | [stage1-p2-money-audit-readback.json](data/stage1-p2-money-audit-readback.json); [comparison.md](compare/comparison.md); [needs-register.md](needs-register.md) |
| Fingerprint and sheet disagree on a day | K-019 | **N-E** | uncertain | [README.md](../../punches/README.md); [cases.md](../../reference/cases.md) |
| Monthly pay with Friday ratio | K-020 | **PART** | product (G-55); owner_ruling_needed (Friday availability) | [stage2-br6a-readback-adjudication.json](data/stage2-br6a-readback-adjudication.json); [comparison.md](compare/comparison.md); [needs-register.md](needs-register.md) |
| Daily pay on fixed non-crew patterns | K-021 | **COV** | owner_ruling_needed (J04 PAY-J04); source_inconsistency (OT rows) | [stage1-site-rules.json](data/stage1-site-rules.json); [payslips.json](system/payslips.json); [needs-register.md](needs-register.md); [comparison.md](compare/comparison.md) |
| First/last attendance day inside month; dates unstated | K-032 | **PART** | owner_ruling_needed | [stage1-payroll-setup-readback.json](data/stage1-payroll-setup-readback.json); [needs-register.md](needs-register.md) |
| Blank rostered person-day with no reason | K-033 | **PART** | input | [attendance.json](system/attendance.json); [expected.json](calc/expected.json); [comparison.md](compare/hours/comparison.md) |
| Name/category text variation | K-035 | **COV** | harness | [world-setup-readback.json](data/world-setup-readback.json); [stage1-full-import.json](data/stage1-full-import.json) |
| Qualifying SS person with no registered wage | K-039 | **N-E** | owner_ruling_needed | [stage1-p2-money-audit-readback.json](data/stage1-p2-money-audit-readback.json); [needs-register.md](needs-register.md) |
| Personal five-on/two-off pattern under all-or-prorate | K-044 | **N-E** | uncertain | [cases.md](../../reference/cases.md); [README.md](../../punches/README.md) |
| Work on a public holiday | K-201 | **N-E** | uncertain | [cases.md](../../reference/cases.md); [comparison.md](compare/comparison.md) |
| General/site allowance | K-202 | **COV** | input corrected; sequence-2 allowance lines present; 4dp residual is harness | [stage2-allowances-readback.json](data/stage2-allowances-readback.json); [payslips.json](system/payslips.json); [comparison.md](compare/comparison.md) |
| Daily fixed site rate 14 JOD/8h and OT 1 JOD/h | K-045 | **PART** | product (G-54: the flat 1.00 JOD/h rest rate is not expressible; approximated as 0.5714 × 1.75); input | [stage1-site-rules.json](data/stage1-site-rules.json); [comparison.md](compare/comparison.md) |
| Monthly M1 pattern with paired rest and weekly paid rest | K-046 | **PART** | product (J21, G-55); match (J14/J20); owner confirmation on Friday scope | [stage2-br6a-readback-adjudication.json](data/stage2-br6a-readback-adjudication.json); [comparison.md](compare/comparison.md); [needs-register.md](needs-register.md) |
| Missing punch edge behavior | K-101 | **N-E** | uncertain | [README.md](../../punches/README.md) |
| Reversed punch edge behavior | K-102 | **N-E** | uncertain | [README.md](../../punches/README.md) |
| Unknown badge edge behavior | K-103 | **N-E** | uncertain | [README.md](../../punches/README.md); [stage1-full-import.json](data/stage1-full-import.json) |
| Duplicate-device edge behavior | K-104 | **N-E** | uncertain | [README.md](../../punches/README.md) |
| Over-20-hour edge behavior | K-105 | **N-E** | uncertain | [stage1-t7-jpmc-july11-span-acknowledgements.json](data/stage1-t7-jpmc-july11-span-acknowledgements.json); [README.md](../../punches/README.md) |
| Sub-quarter-hour edge behavior | K-106 | **N-E** | uncertain | [README.md](../../punches/README.md) |
