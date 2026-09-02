# Phase 3 — references

Line numbers are for `docs/PRD.md` and `docs/requirements.md` at commit `2894954` (PRD v1.1). If a range does not match, grep the heading.

## PRD (`docs/PRD.md`)

| Lines | Section | Why this phase needs it |
|---|---|---|
| 86–101 | §1.6 success metrics | the ≥99 % auto-pairing target and the ≤3-working-day close the SLAs serve |
| 255–287 | §2.5 deployment topology | the scheduler's BioTime pull with the **overlap window into the next month**; pulls idempotent and re-runnable |
| 426–511 | **§3.2.4 attendance tables** | `import_batch` `punch_event` `punch_pair` `attendance_record` `overtime_authorization` `attendance_adjustment` `review_queue_item` and the seventeen queue kinds |
| 920–955 | §3.3 invariants | INV-7 (blank ≠ 0), INV-8 (strings are evidence), INV-9 (totals), INV-10, INV-18 (quarantine), INV-21 (authorisation + document) |
| 969–995 | **§3.5 identity resolution** | `resolve(device_serial, raw_badge, punched_at)` on **entry_date**, the v1.1 correction, badge uniqueness within (kind, scope, period), foreign candidates |
| 1195–1221 | §5.0 the pipeline | stations A→D are this phase; rounding at D never at B |
| 1221–1261 | §5.1 identity & contracts | the **FR-EMP-15 attribution chain**, `FR-ATT-13` mixed sources per employee, the fingerprint-exempt cohort still captured |
| 1324–1363 | §5.2.3 المطلوب projection | the `pattern_assignment` → `transition_day_override` → `pattern_day` walk that suggested fill and `out_of_roster` read |
| 1385–1492 | **§5.3 attendance ingestion & cleaning** | the six entry methods, BioTime and FILO interfaces, the cleaning rules table, rounding/grace/discretion, alerts incl. geographic implausibility, mixed sources, idempotency, **§5.3.8 overtime authorisation** with `classify_overtime` |
| 1533–1561 | §5.4.3 midnight/PH split | the `midnight_ph_choice` queue kind's candidates (phase 4 computes them; this phase renders them when present) |
| 1572–1584 | §5.4.5 concurrency limit | time-stamped vs totals-only sites; the three-way check whose third leg is geographic |
| 1848–1887 | §5.6 approval workflow | `attendance_record.status` values, station SLAs, `blocks_close` for `unauthorised_overtime` and `negative_rest_gap` |
| 2055–2073 | §6.0 four decisions | device classes (T-1/T-4/T-7 dual; T-2/T-3/T-8/T-9/T-10 touch), the LTR day axis, DS-56 over DS-54 on T-1 |
| 2129–2172 | **§6.4 attendance screens + §6.4.1 T-1 in full** | every screen row; the four-facts cell, editing keys, paste-diff, totals, night shift on entry day, 14,136 cells |
| 2220–2254 | §7.1 scale and performance | grid first paint, cell edit, paste, import budgets and the seeded dataset |
| 2254–2282 | **§7.2 offline and synchronization** | reference data, outbox, replay, conflicts → queue, degrade-never-refuse, iPadOS eviction, T-11 |
| 2293–2313 | §7.4 audit, retention | `punch_event` partition scheme; raw punches immutable; import files retained |
| 2342–2350 | §7.7 observability | business metrics, per-device pull reporting, silent-device alert |
| 2406–2428 | §8.3 case bank | Group C → P3; Group L continuous negative tests |
| 2452–2528 | §9 delivery plan | the P3 row and gate; "earliest useful value is the end of P3"; runbook 2 (a device goes dark) |
| 2528–2555 | §10 risks | R4 (no machine evidence at three sites), R11 (FILO unit), R13 (floats) |
| 2592–2603 | §11.3 customer deliverables | BioTime credentials → P3 pull; Cementra device decision → deployment config |
| 2613–2686 | §12.1 API sketch | the attendance endpoints and the two API-level laws (no bulk write without a preview) |

## Requirements (`docs/requirements.md`)

| Lines | Section | Why |
|---|---|---|
| 82 | §3.2 glossary «المقترح» | suggested fill: a 12 h worker gets 12, supervisor edits exceptions only |
| 103–124 | §4.1 employee & contracts | FR-EMP-2 (reject simultaneous attendance), FR-EMP-15 (attribution chain, line 110), FR-EMP-16 (person-day layer, line 111) |
| 144–165 | **§4.3 attendance capture** | FR-ATT-1 … FR-ATT-14 with evidence and confidence tags |
| 289–336 | §5 business rules | BR-5 (entry day), BR-5a (split), BR-16 (override doctrine), BR-20, BR-21 (hours recorded even when not paid) |
| 354–373 | §7 validation rules | 2 (concurrency), 3 (day-hours alerts), 4 (zero vs blank), 6 (totals), 11 (mismatch surfacing), 13 (import filters), 14 (punch-state sanity) |
| 373–386 | §8 error handling | unpairable punches → queue with aging; rejected records one worker-day |
| 491–506 | **§10 Group C** C1–C10 | the case-bank tests of this phase |
| 605–622 | §10 Group L L1–L10 | the negative import validators (L1, L2, L5, L8, L9 bite on ingestion) |

## Screens and design

| File | What |
|---|---|
| `docs/screens.md` lines 55, 57, 60 | A-15, A-17, A-20 rows |
| `docs/screens.md` lines 93–125 | T-1 … T-13 rows and **the T-1 detail section** (line 113) |
| `docs/screens.md` line 168 | build order: P3 delivers A-15, A-17, A-20, T-1…T-13 |
| `design-guidelines.md` DS-54, DS-56, DS-57, DS-59 | touch targets, compressed density, cell tints, locked treatment |
| `app/AGENTS.md` (rewritten in phase 0) | wiring-era rules |

## Third meeting (`docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md`)

| Lines | Section | What | Where it lands |
|---|---|---|---|
| 23–33 | §1.2 | authorisation screen fields; document required; unauthorised blocks close; **per-department toggle**; recognition eligibility per employee and department | `overtime_authorization`, the `ot_authorization` rule targeting departments, A-17 |
| 34–37 | §1.3 | queue SLAs, escalation, turnaround, effect on close | `review_queue_item.due_at`, escalation job, `queue_sla` defaults |
| 54–67 | **§2.1** | manual entry is **from-to** like BioTime; one grid; name search, keyboard, paste, virtualization, sort; suggested fill first | PD-12, T-1 editor, `POST /attendance/manual` |
| 119–130 | §3 | terminology: «إجراءات تحت التحقق» replaces «طوابير المراجعة» in the UI | T-7 labels, sidebar |
| 150–155 | §4.1 | roster-vs-actual screen, department and employee levels | T-14 |
| 189–194 | §5.1 | the gate applies from go-live; historical hours exempt; parallel-run months evaluated with the gate off | PD-13 `ot_authorization_gate_from` |

## Analysis and evidence

| Path | Use |
|---|---|
| `analysis/excel-07-analysis.md` lines 293–318 | **BioTime `Transaction_July_2026.xlsx` exact schema and pathologies**: sheet `20260804`, 1,708 rows, window 2026-07-01 → 2026-08-01 23:59:59, section header regex, 36 employees with IDs 8–68 (gaps), devices `BRMC220860113`/Karaj and `BRMC225360022`/Restaurant, 798 in / 762 out, 172 unpaired, 49 duplicates ≤3 min, 13 short pairs ≤5 min, 260 midnight crossings, 9 across the month boundary |
| `analysis/excel-07-analysis.md` lines 318–339 | **FILO `FILO_20260815-101013.xls`**: sheet `First In Last Out`, 213 rows, two days (14–15 Aug), columns, `TEJ###` vs `TB###`, six client departments, 112 in-only + 100 out-only + 1 both (TEJ465 16:51→16:52), no job-number field |
| `analysis/excel-07-analysis.md` lines 266–274 | Tadamon SITE sheet: mixed sources inside one site; three «يوجد بصمه» employees are BioTime IDs 8, 68, 65 on Phosphate's devices |
| `analysis/scripts/biotime_analysis.py` | the working parser of the BioTime export (header regex, column positions, pathology scan) — port its parsing to TypeScript, keep it as the cross-check |
| `verification-scripts/07/transaction-fingerprint/` | the unit that matched **1,147 attendance cells** (Phosphate 99.6 %, Tadamon unbacked in 33/36 rows) — the source of `phosphate-july-cells.json` and the model for the FILO unit |
| `verification-scripts/07/README.md` | how the units run (venv + `openpyxl`); exit codes |
| `docs/files-sent-from-them/Transaction_July_2026.xlsx` | importer gate input |
| `docs/files-sent-from-them/FILO_20260815-101013.xls` | FILO importer gate input |
| `docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx` | the July roster codes (phase 2) and the attendance cells the pairing rate is measured against |
| `docs/files-sent-from-them/Tadamon_Salary 7 2026.xlsx` | SITE vs SALARY sheets — the mixed-source case (C8) |
| `docs/files-sent-from-them/AMCO Housekeeping 7-2026.xlsx` / `.pdf` | check-out times kept on the record for phase 7 (C10) |

## Prototype code to reuse or move

| Path | Use |
|---|---|
| `app/src/data/attendance.ts` (now `packages/seed-data`) | `DayKind`, `SourceFlag`, `DayCell`, `GridRow` (the grid payload shape to keep), `KIND_TINT`, `SOURCE_UNDERLINE`, `QUEUE_KINDS` (labels, tones, default SLAs — align the SLA values to PRD §4.3 `queue_sla` defaults), `DEVICES`, `IMPORT_BATCHES` |
| `app/src/pages/attendance/T01MonthlyGrid.tsx` | desktop/touch metrics, windowed rendering, F2 editor, paste diff (`DIFF_TONE`), Ctrl+D, `EDIT_REASONS` — keep the interaction model, replace the data and the local `overrides` map |
| `T02DailySheet.tsx`, `T03WeeklySheet.tsx` | F2/Enter keyboard model, sign-off modal (`FR-ATT-7`), document-required callout |
| `T07ReviewQueues.tsx` | kind rail, item detail, priced candidates card, foreign-candidate accept/return decision |
| `T10OfflineCapture.tsx`, `T11SyncStatus.tsx` | the outbox and reference-age surfaces; the "why the outbox is sacred" copy |
| `app/src/nav/screens.ts` | add T-14 (`/attendance/roster-vs-actual`, module `attendance`, device `desktop`, phase `P3`) and the «إجراءات تحت التحقق» title for T-7 |
