# QP-1 Attendance Exceptions — Run 01 report (29 Sep 2026)

> **Update 30 Sep 2026 — every open QP-1 finding is closed.** QP1-040, QP1-090, QP1-001, QP1-091, QP1-092 (+ QP1-093/094 found by the retest) are fixed and verified through the real UI; QP1-095 was withdrawn; T-8 history (QP1-IMP-003) passes. See §13. The rest of this report is the original 29 Sep run.

**Build under test:** main `e4e84ab0` (worktree `tajwal-qa-work/wt-qp1`, unchanged throughout). **Verdict:** attendance exception handling is **largely correct**, and the midnight + holiday regression is fixed. The remaining open items:
- T-6 manual repair was never exercised.
- Three P2 findings are open (QP1-040, QP1-091, QP1-092).
- July could not be closed on this fixture.

The orchestrator (Claude) reviewed every lane verdict against the database and the independent expectations; the corrections made in review are listed in §7.

Companion files: `scope-and-environment.md` · `scenario-matrix.md` · `coverage-inputs.md` (51 case rows) · `data/QB-results.json` · `data/oracle-qp1.{md,json}` + `data/QB50-assigned-roster-oracle.md` · `journey-log.md` · `coverage.md` · `part1-amend-retest/RESULT.md` · `part1-replay/RESULT.md` · `lane-a-handoff.md` · `issues/` · `improvements/`.

## 1. Part 1 — #020 / #021 UI retest

| Issue | Verdict | Evidence summary |
|---|---|---|
| **E2E-R02-020** mid-month amend underpaid | **PASS (proven through the UI)** | A2 (amended pre-fix, re-run): two slips 191.1411 @468 + 247.9838 @520, SS 30.8014 once, net 217.18 → 408.32; B2 (fresh E-3 amend 390→450 on 16 Aug): 187.9233 + 215.0550, SS once, net 376.12; T-4 rows and R-7 required hours (208) unchanged; P-12/P-10 follow (408.32 / 376.11). Orchestrator re-derived seq 1 (414.3266) and confirmed paid-rest hours are conserved across the boundary. |
| **E2E-R02-021** allowances lost on amend | **PASS** for all new amendments | C7 straddling split 14.5161 + 15.4838 (0.0001 INV-6 truncation); C4 month-start move 30.0000; C1 in-month allowance change 14.5161 + 20.6451. Residual: pre-fix amendments (B4) keep the allowance on the ended contract (documented limit, manual re-entry). |
| Sub-checks | UNVERIFIED | Next-month (September) allowance: September runs were held (`محجوب`). Leave movement: no qualifying request. Allowance audit: no E-3 history panel. |

Both results were **reproduced independently** by a second lane (L2a), which used only the shared actions from a fresh snapshot; every figure matched to the cent (`part1-replay/RESULT.md`).

## 2. Flows exercised (QP-1)

51 recorded observations: 43 PASS, 1 FAIL, 3 BLOCKED, 4 UNVERIFIED (`coverage-inputs.md`). By flow:

| Flow | Verdict | What was proven |
|---|---|---|
| T-5 import (2 batches, duplicate refusal, cleaning) | PASS · **FAIL** on the cleaning-report download (QP1-040) | 250 real punch rows → 222 kept / 100 pairs; the per-alias cleaning report matches the oracle (E04 37→33: 2 duplicates + 2 noise); a re-upload of the same file is refused; batch 2 (derived June) imported. |
| E-4 unknown badge → auto-reprocess | PASS | E05's 47 quarantined punches reprocessed after the mapping, with no manual trigger. |
| **T-6 pairing repair** | **NOT EXERCISED** | No legitimate unpaired counterpart exists in the real data (E04's OUT is taken by automatic roster-window pairing; E06's leftovers are a double-punch). T-6 shows one date per view, so it cannot pair an overnight IN with the next day's OUT, and it has no unpair control (QP1-092). The punch read path was exercised. |
| T-8 adjustment | PASS · audit history after reload UNVERIFIED (PD-145 scope gap, QP1-IMP-003) | E01 8 Jul 12.5 → 13.5 h with reason and effective date; the +1.25 h ceiling is refused with 422; attendance, classification and payroll are unchanged by the refusal. |
| T-1 manual entry | PASS · closed-month guard UNVERIFIED (July intentionally not closed) | E02 29 Jul 06:00–18:00 = 12 h basic; duplicate → 409; pre-contract date → 422; missing reason → 422; persists after reload. |
| T-7 queue (punch-driven) | PASS | Orphan OUT rejected. E06 multi-IN: oldest-IN pairing confirmed, the leftover deferred then escalated. The >20 h span (derived) deferred and escalated, non-payable. Four out-of-roster rest days accepted (T-2 control). E03 A-17 authorisation attached automatically and its item resolved. |
| **Midnight + holiday** | **PASS** (plus spec gap QP1-091) | See §5. |
| Automatic reclassification | PASS | Day buckets and queue items update after each UI correction, with no hidden job, and persist after reload. Payroll picks them up on the next P-2 run; each baseline → after difference equals exactly the corrected day's effect (§6). |
| Permissions | PASS | U-104 (payroll) sees no T-1 / T-6 / T-8 / T-7 write controls, and each direct write returns 403 (API evidence). The owning role U-140 performed every action. |
| Close readiness | PASS (July read) · June-with-undecided-item read via API only | July P-11: 55 `unauthorised_overtime` blockers (seeded scope). An undecided `midnight_ph_choice` item does **not** block close, matching A-19 `blocks_close=false`. This conflicts with the PRD §5.4.3 wording "before close" (QP1-IMP-002). |

## 3. Real vs derived data

The only customer device export is `Transaction_July_2026.xlsx` (BioTime, Phosphate), twinned with `Phosphate_Salary_7_2026.xlsx`. All personal data is pseudonymised; the crosswalk is private.
- **REAL:** six aliases QP1-E01…E06 (Transactions rows 774–805, 1002–1042, 1043–1086, 1670–1708, 1422–1479, 347–412). They cover:
  - 14 overnight pairs (E01)
  - an orphan OUT (E02, row 1024)
  - rest-day work ×4 and a long overtime shift (E03)
  - duplicate/noise cleaning (E04)
  - an unknown badge (E05)
  - multiple INs and residual unpaired punches (E06)
  - a real absence corrected by T-1 (E02, 29 Jul)
  - T-8 on a real overnight pair (E01, 8 Jul)
- **DERIVED (batch 2, dates only; clock times, badge and device unchanged):** July 2026 has no recognised holiday, so real overnight pairs were re-dated into the confirmed 17 Jun 2026 holiday:
  - E02 rows 1021/1020 → 16→17 Jun (a workday into the holiday)
  - E02 rows 1019/1018 → 17→18 Jun (the holiday into a workday)
  - E01 rows 799/798 → 17→18 Jun (the holiday on a roster rest day)

  Also derived: E06 rows 356/354 → 15→16 Jun, a >20 h span (no natural cleaned span exceeds 20 h).
- **Not sourceable:** an ambiguous person/badge attribution (it would require inventing an identity collision).

## 4. Downstream classification and payroll vs independent expectations

- **July P-4 lines, E01–E04 and E06:** PASS against expectations derived from the written rules and the roster actually assigned.
  - E02 and E04 needed a re-derivation: the setup lane assigned the long cycle pattern while its oracle used the monthly pattern. This is an environment error in setup, not a product error (`data/QB50-assigned-roster-oracle.md`).
  - E06's oracle double-counted a double-punch; the spec's single pair is correct (`data/QB-oracle-rederivation.md`).
- **Line level only.** The July and June P-2 runs end `محجوب` because seeded non-cohort rows in the same department halt them (environment). The slips are computed, so line comparisons are valid, but a fully paid July for the cohort was not reached.
- Tax bands are not configured, so net is judged before tax.

## 5. Midnight + holiday (high-priority regression area)

| Derived case | Expected (phase-4 spec §2.3, PD-349) | Observed | Verdict |
|---|---|---|---|
| E02 16→17 Jun, workday into the holiday; decision changed to `basic_first` | A 46,800 s, R 43,200 s → basic 20,220 · OT 3,600 · holiday 22,980 | identical; the superseding decision is recorded | PASS |
| E02 17→18 Jun, the holiday into a workday | holiday = the in-holiday segment 22,980 s; basic = the rest | holiday 22,980; basic 22,920 (quarter-hour rounding applied to the remainder, total preserved) | PASS |
| E01 17→18 Jun, the holiday on a roster rest day | not specified | all 47,700 s = rest ×1.5; no holiday bucket; **no midnight item queued** | money PASS; **QP1-091** |
| E2E-004 phantom scan, 87 classified cohort days | holiday hours only on days touching 17 Jun | only the two E02 June shifts carry holiday hours | **PASS: no phantom holiday hours** |

June P-4 case lines: E01 rest JOD 90.2656 (13.25 h × hourly base × 1.5); E02 holiday JOD 111.1580. The oracle's 111.1574 is a 0.0006 rounding difference: the oracle used 12.7666 h, the product exact seconds.

## 6. Corrections flow into payroll (baseline → after, same July month)

| Alias | Correction | Expected effect | Observed | Verdict |
|---|---|---|---|---|
| E01 | T-8 +1 h on 8 Jul | +3,600 s unauthorised OT, premium 0 | 40,500 → 44,100 s OT, premium 0 | PASS |
| E02 | T-1 29 Jul 12 h | +12 h basic, +JOD 59.4118 | basic 923.3578 → 982.7696 | PASS |
| E03 | T-2 rest acceptance ×4 + A-17 6.25 h | rest +JOD 602.3959; authorised-OT premium +JOD 64.6902 | as expected | PASS |
| E04 | none | unchanged | unchanged | PASS |

## 7. Orchestrator review corrections

- **QP1-020 withdrawn:** login returning 201 is correct.
- **E02/E04 payroll** turned from UNVERIFIED to PASS once re-derived from the roster actually assigned; the setup divergence is recorded as a lesson.
- **Lane B's T-6 candidate rejected:** pairing E06's double-punch would pay one shift twice. T-6 is recorded as NOT EXERCISED, not BLOCKED-by-environment.
- **E01 rest × holiday case:** the lane passed it on money; the orchestrator raised QP1-091 because the crossing touches a recognised holiday and no decision was queued.
- **L1's zero-amount P-10 hold 500** filed as QP1-090.

## 8. Defects and blockers

| ID | Sev | Class | Summary | Status (30 Sep) |
|---|---|---|---|---|
| QP1-040 | P2 | product | T-5 cleaning-report download produces no file | **FIXED** `29a0e797`, UI PASS |
| QP1-091 | P2 | spec gap → product | PH on a roster rest day crossing midnight not split, not queued | **FIXED** PD-621 `1a41d658`, UI PASS |
| QP1-092 | P2 | product (A) / supported path (B) | T-6 cross-date pair; undo an automatic pair | **RESOLVED** PD-622 `da41c4ee` (+ `409d96a0`), UI PASS |
| QP1-093 | P2 | product (found in retest) | T-6 offers an OUT another pair already claims | **FIXED** `409d96a0`, UI PASS |
| QP1-094 | P2 | product (found in retest) | T-1 correction of an automatic overnight pair → 409 against itself | **FIXED** `409d96a0`, UI PASS |
| QP1-001 | P3 | product | P-4 allowance-line trace shows the salary formula | **FIXED** `e03679a3`, UI PASS |
| QP1-090 | P3 | product | P-10 hold on a zero-amount instruction → HTTP 500 | **FIXED** `29a0e797`, UI PASS |
| QP1-095 | — | withdrawn | P-4 total 0.0001 lower after the PD-621 split | INV-6 per-line truncation — correct |
| QP1-020 | — | withdrawn | login 201 | — |

Improvements: QP1-IMP-001 (label of rest vs holiday hours), 002 (midnight close wording vs A-19), 003 (T-8 audit after reload, PD-145), 004 (P-11 period list lacks June).

## 9. Remaining attendance coverage gaps

- **T-6 manual repair:** needs a real broken overnight pair (another export) or a minimal derived case once QP1-092 is ruled.
- **Closed-month guards on T-1 / T-7 / T-8:** need a closed month; belongs in QP-3.
- **A fully paid cohort month:** blocked by seeded rows in the scope. Next setup should put the cohort in its own department.
- **Real (not derived) holiday punches:** needs a device export for a holiday month.
- **Ambiguous person attribution:** not sourceable.
- **Undecided-midnight close-blocking in the P-11 UI:** June is not in its period list.
- **T-7 «إرفاق تفويض» button:** attachment happened automatically; the manual path is unexercised.
- **Rarer queue kinds (geo impossibility, device breach):** no source.

## 10. Readiness for Full-Lifecycle Run 03

**Recommendation: proceed to Run 03, with conditions.** No attendance P0/P1 defect is open. The E2E-004 midnight regression is fixed on the cases available. Corrections (T-1, T-8, T-2, A-17) flow exactly into payroll. Permissions hold.

Before or inside Run 03:
1. Get the owner ruling on QP1-091.
2. Isolate the cohort in its own department, so the month can be fully paid and closed.
3. Include a night-shift employee in a holiday month if a device export exists, since the holiday crossings here are derived.
4. Fix QP1-040 or accept it.

T-6 manual repair stays an explicit known gap.

## 11. Execution method and benchmark

The run switched mid-programme to the shared action library (`tools/e2e/actions/`, 29 modules) and per-task model choice. The benchmark is in `qa/QA-PERFORMANCE-BENCHMARK.md` (in the repo). On the same six #020/#021 cases, the new style took 77 min against 170, 200 commands against 442, 0 selector calls in run scripts against 242, and 26 evidence files against 462.

## 12. Note: main moved after this run

All verdicts are for build `e4e84ab0`. While this run was being written up, main gained a defect burn-down (`3e8b6d4c`, PD-615…618). It touches areas tested here: BD-A29 "T-8 reads persisted history" (see QP1-IMP-003) and punch-pair supersession (migration 0930, relevant to T-6 / QP1-092). Retest QP1-IMP-003 and QP1-092 on current main before acting on them. The shared actions were verified on `e4e84ab0`; the first lane on a newer build re-runs the three smoke suites (`pnpm -C tools/e2e actions:smoke`, `actions:smoke:admin-roster`, `actions:smoke:attendance`).

## 13. Fix programme — 30 Sep 2026

The goal was to close every open finding with the smallest correct change, prove each through the real UI with the shared actions, and verify the business result in the DB. Lanes were Codex via codex-delegate, with the model chosen per task: implementation F091/F092 gpt-6-sol/medium, F094 gpt-6-luna/high; QA R1 luna/high, R2 sol/high (the policy's gpt-6.1-sol is refused by Codex on this ChatGPT account), R3 luna/high. The orchestrator reviewed every diff and verdict, re-ran the gates, and checked the key figures in SQL. Evidence: `fix-retest/` (R1, build `702aea5b`), `fix-retest-2/` (R2, `aca13d96`) and `fix-retest-2/r3/` (R3, `409d96a0`). The issue files carry each finding's resolution.

**Main did not typecheck at the start.** The burn-down's BD-B16 left two TS errors: `contract.service.ts`'s successor fields, and a spec tuple. They were fixed first (`702aea5b`), so every lane started from a green build.

| Finding | Root cause | Expected behaviour | Change | Tests | Real-UI retest | DB / business result | Commit |
|---|---|---|---|---|---|---|---|
| **QP1-040** | The button showed a toast; no file was produced. | The labelled action saves the batch's cleaning report. | An Arabic CSV (BOM) built from the polled server report. | `t05.spec.tsx` | RT-040 PASS (U-140): a real CSV. | 250 / 222 / 100 match the screen. | `29a0e797` (burn-down) |
| **QP1-090** | A zero hold opened a 0 suspense balance and violated a CHECK. | Refuse with a clear message; never a 500. | 409 `ZeroAmountInstruction` (PD-591). | `i3-mawqoof-actually-holds`, `p10.spec` | RT-090 PASS (U-104): Arabic refusal. | No suspense row; a positive hold still 201. | `29a0e797` (burn-down) |
| **QP1-001** | The allowance line reused the salary line's trace. | The trace explains the calendar-day share and INV-6 truncation. | `allowance_share` trace per allowance line. | burn-down B10 specs | RT-001 PASS on a fresh August run. | 14.5161 / 20.6451 unchanged. | `e03679a3` (burn-down) |
| **QP1-091** | The midnight second pass returned early for a `rest` cover, and a PH on a rest day keeps that cover. | Owner ruling: split at the PH boundary; outside = original class, inside = PH, no stacking; raise the choice. | The runner reads confirmed client recognition on rest sides; physical segments; one `midnight_ph_choice`; holiday confirm/archive/(un)recognition reclassify the date + the preceding entry date (PD-621). | `ph-rest-midnight.spec.ts` (rest ×1.25 ≠ PH ×2.00), `ph-rest-holiday-triggers.spec.ts`: 6 red → green; 16 + 5 neighbouring files green | R2 A1: A-8 un/re-recognition reclassified E01 17→18 Jun; T-7 decision. R2 A2: into-PH on a rest day (DERIVED). | A1 rest 23,760 + PH 23,940, split, one choice; A2 rest 21,540 + PH 23,460; zero phantom PH days; P-4 prices each bucket at its own multiplier. | `1a41d658` |
| **QP1-092** | (A) T-6 loaded candidates for one date; the API already accepted cross-date pairs. (B) No unpair control is specified. | (A) Repair an overnight IN with the next day's real OUT (spec §2.5/§2.6). (B) Undo = the T-1 from-to correction, which supersedes the pair (PD-256/0930). | (A) T-6 offers next-day OUTs within 20 h. (B) No new control; its blocked overnight case fixed as QP1-094 (PD-622). | `t06.spec.tsx` (red → green), `manual-punch-repair.spec.ts` | R2 B1 PASS: DERIVED IN-only + OUT-only files did not auto-pair; T-6 repair. R3-094 PASS for (B). | Manual pair 46,680 s on the IN's date; both T-7 items resolved; each punch in exactly one pair. | `da41c4ee` |
| **QP1-093** (retest) | The claimed-punch set came from the viewed date's pairs only. | Never offer a punch another pair claims. | `GET /punches` row `paired` (any pair, any date, superseded included). | `punch-day-reads.spec.ts`, `t06.spec.tsx` | R3-093 PASS. | Repaired, automatic-overnight and superseded OUTs are not offered; the unpaired control is offered. | `409d96a0` |
| **QP1-094** (retest) | The overlap check excluded the day's own pair only via `punch_pair_id`, which automatic records leave NULL. | A correction may replace the pairs it supersedes. | Exclude exactly that person/contract/day's pairs. | `manual-write-rules.spec.ts`: 3 red → green | R3-094 PASS (U-140, T-1). | Device pair 65,580 s superseded by manual 64,800 s; 43,200 basic + 21,600 OT; July P-4 OT −900 s, nothing else moved. | `409d96a0` |
| **T-8 history** (QP1-IMP-003) | T-8 showed session-local history only. | Persisted history after a reload. | T-8 reads `GET /attendance/{id}` (BD-A29). | burn-down A29 specs | RT-T8 PASS in a fresh session. | One adjustment 12.5 → 13.5, RC-13, actor, time. | `f243557a` (burn-down) |
| QP1-095 | Two lines each truncate to 4 dp (PRD-INV-6). | Per-line truncation is correct. | none: withdrawn | — | — | 44.9624 + 45.3031 = 90.2655 | — |

**Review corrections (orchestrator):**
- F092 had added an API refusal of manual pairs over 20 h. Reverted: long spans are real (PD-136).
- F091 had widened the `midnight_ph` rule template (`uniform_by_entry_day`, `basic_first`). Reverted as an unasked configuration change.
- F091 was then sent a delta to prove that holiday/recognition changes reclassify both affected entry dates. It found and fixed a missing trigger.
- F094's `paired` flag ignored superseded pairs, whose punches can never be re-paired. Fixed to count every pair.
- F094 reported "no TypeScript errors" with four present; fixed.
- R2 filed QP1-095 against an expectation the orchestrator wrote. Withdrawn.
- R2's A1 needed a legitimate trigger for the stored pre-fix row. An A-8 un-recognise/re-recognise, which is itself a PD-621 trigger, did it through the UI.

**Final checks on the merged branch:**
- `pnpm typecheck`: 0 errors. `pnpm lint`: 0 errors.
- App suite: 140 files / 2,038 tests, all passing.
- api targeted union (classification, midnight/PH, holiday writers, punches, manual writes, repairs, amend, org CRUD): 39 files / 295 tests, all passing.
- Attendance action smoke: 9/9 on the integration build.
- The whole api suite was not run, per the standing targeted-spec rule.

**Coverage after the programme** (`coverage.md`):
- T-6 manual repair is now exercised, on DERIVED data.
- The T-5 download, the T-8 persisted history and the P-10 zero hold are proven.
- F-95 covers the PH-on-rest-day crossing in both orientations.

**Still open (unchanged):**
- A fully paid cohort month: seeded non-cohort blockers halt P-2 (environment).
- Real holiday-month device data.
- Ambiguous attribution.
- Closed-month guards (QP-3).

These are not blockers for Run 03, and the §10 condition "QP1-091 ruling" is now met.

