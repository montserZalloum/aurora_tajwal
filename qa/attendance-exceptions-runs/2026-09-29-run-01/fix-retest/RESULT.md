# QP-1 fix retest — current main `702aea5b`

**Run date:** 2026-09-30 · **Build:** prebuilt app/API from detached `wt-qp1rt` at `702aea5b`. Product source was not edited, rebuilt, checked out, or pulled. **No commit created.**

## Environment

| Stack | Source clone | QA DB | Post-migrate snapshot | API / app | PIDs | Health / disposition |
|---|---|---|---|---|---|---|
| ATT | `tajwal_qa_att_r01` | `tajwal_qa_qp1rt_att` | `tajwal_qa_qp1rt_att_after_migrate` | 3830 / 5003 | 38568 / 38570 | API/app 200; **left running** |
| PAY | `tajwal_qa_e2elib_pay` | `tajwal_qa_qp1rt_pay` | `tajwal_qa_qp1rt_pay_after_migrate` | 3831 / 5004 | 84461 / 84463 | API/app 200; **left running** |

Both clones were migrated using an explicit clone-specific `DATABASE_URL`; the matching stacks run from the installed `wt-qp1rt` build. Stack records are in `data/tajwal_qa_qp1rt_{att,pay}-stack.txt`. The ATT source initially had an idle API connection; the guarded clone waited until it cleared and did not terminate another process. Both snapshots were verified present. Final health and PID checks passed.

## Cases

| Case | Expected | Observed | Verdict / class | Evidence |
|---|---|---|---|---|
| **RT-040 / QP1-040** | T-5 July cleaning report downloads as readable Arabic CSV with BOM; 250 parsed, 222 kept, 100 pairs; E04 source 37→33 (2 duplicates, 2 noise). | T-5 offered a real download (`downloaded=true`); CSV is 1,072 bytes, Arabic and BOM-prefixed, with no long raw IDs or employee names. Screen and SQL agree on 250 parsed, 222 kept, 100 pairs; SQL also has 25 duplicate punches collapsed and 1 noise pair discarded. E04 has 35 persisted events: 33 kept + 2 discarded-noise events. The established source oracle’s E04 37 input rows include 2 duplicate inputs collapsed before event persistence. | **PASS** | `data/RT-040-cleaning-report-redacted.csv`; `screenshots/RT-040-cleaning-report.png`; `sql/RT-040-cleaning-report-readback.txt` |
| **RT-090 / QP1-090** | U-104 zero-amount P-10 hold refuses with Arabic HTTP 409 `ZeroAmountInstruction`, or control is absent; never 500; no suspense row. Positive hold still succeeds. | Hold control was offered; API returned 409 `ZeroAmountInstruction` and Arabic message «لا يمكن حجز تعليمات دفع بصافي صفري؛ لا يوجد مبلغ يُرحّل إلى الأمانات.» SQL: instruction remains normal at 0.00, no suspense link/hold row. Separate positive May cash hold succeeded with HTTP 201 for 415.16. | **PASS** | `screenshots/rt-090-zero-hold-refusal.png`; `sql/RT-090-zero-hold-readback.txt`; `sql/RT-090-positive-hold-readback.txt`; `data/RT-090-p10-hold.json` |
| **RT-001 / QP1-001** | C7 predecessor and C1 lines explain calendar-day shares `30×15/31=14.5161` and `40×16/31=20.6451`, four-decimal truncation; no salary formula; amounts unchanged. | Stored traces predated the fix, so a fresh August CEM-D02 payment run was produced through P-2 `p2.runPayroll` (completed). The C7 predecessor trace and both C1 traces use `allowance_share`, explain their own segment/day inputs and INV-6 truncation, and contain no salary formula. Amounts are unchanged: C7 14.5161; C1 14.5161 and 20.6451. | **PASS** | `screenshots/rt-001-c7-1.png`; `screenshots/rt-001-c1-1.png`; `screenshots/rt-001-c1-2.png`; `data/RT-001-p4-traces.json` |
| **RT-T8 / QP1-IMP-003, BD-A29** | After a fresh page/session, E01 2026-07-08 shows persisted 12.5→13.5 h, reason RC-13, effective date, actor and time; refused over-ceiling attempt is not applied. | Fresh U-140 session shows the persisted 12.5→13.5 row, Arabic reason “تصحيح إداري”, and no PD-145 limitation. SQL reads one applied adjustment for the date: 12.5→13.5, RC-13, effective 2026-07-08, actor recorded, time 2026-09-29 20:41:02 Asia/Amman. No second/over-ceiling adjustment is persisted. | **PASS** | `screenshots/RT-T8-history.png`; `sql/RT-T8-adjustment-readback.txt`; `data/RT-040-T8-T6-observations.json` |
| **RT-092 / QP1-092** | Observation only: cross-date pair availability, automatic-pair unpair/replace controls, and MA-3/MA-4 missing-IN/OUT forms. | See detail below. No pair or repair was saved. The provided 17 Jul 17:40 / 18 Jul 06:36 events resolve to E06, not E01; E01’s 17 Jul view is empty. | **OBSERVATION · uncertain** (alias/example mismatch; no product defect inferred) | `screenshots/RT-092-e01-overnight.png`; `screenshots/RT-092-e04-auto-pair.png`; `screenshots/RT-092-repair-forms.png`; `sql/RT-092-pairs-readback.txt`; `data/RT-040-T8-T6-observations.json` |

The one non-passing smoke attempt described below was **harness**, not product. No retest case was classified as a product failure.

## RT-092 observation detail (read-only)

- The requested E01 July 17 screen showed zero raw punches and zero pairs. SQL confirms no E01 events for that date range.
- The sample timestamps named in the prompt exist, but resolve to **QP1-E06**: IN 17 Jul 17:40 and OUT 18 Jul 06:36. For E06 on July 17 the T-6 date view offers the 17:40 IN as an available candidate and no OUT; the July 18 view offers the 06:36 OUT and no IN. The adjacent automatic pairs are 17 Jul 17:36→18 Jul 06:32 and 18 Jul 17:38→19 Jul 08:15. The manual pairing selectors are scoped to the selected date, so the 17:40/06:36 pair cannot be assembled across these two views. This is an observation about the current UI flow, not a mutated case.
- E04 on 22 July has a `roster_window` automatic pair, 06:10→18:07 local, `crosses_midnight=false`. Its pair-row control is “لماذا هذا الاقتران؟”; no unpair or replace control is offered. There was no available unpaired OUT on that view.
- T-6 offers all three repair modes: “اقتران بصمتين موجودتين”, “إكمال الخروج المفقود”, and “إكمال الدخول المفقود”. The missing-OUT form has an existing IN selector plus typed “وقت الخروج”; the missing-IN form has an existing OUT selector plus typed “وقت الدخول”. Each includes reason, note, and “حفظ الإصلاح”. Both typed-time forms were inspected; no save button was activated.

## Action smoke results

| Suite | Result | Notes |
|---|---|---|
| `actions:smoke` (PAY) | **10/10 PASS** | P-10 zero-hold’s dedicated retest and positive May hold are included above. Existing-state mutation branches skipped as recorded in `data/RT-090-p10-hold.json`. |
| `actions:smoke:attendance` (ATT) | **9/9 PASS** | Final full run passed T-1, T-4, T-5, T-6, T-7, T-8, E-4, A-17, T-2. T-6-only rerun also passed after its input-refresh update. |
| `actions:smoke:admin-roster` (ATT) | **10/10 PASS** | A-8, A-9, A-10, A-11, A-21, R-1, R-2, R-3, R-5, T-2 passed. |

The attendance smoke briefly found two timing-sensitive harness gaps: T-6 could miss the date-specific read when the UI already held that date; T-7 looked for its queue kind before the queue rail hydrated. T-6 now forces and awaits a distinct date read before the target date, and T-7 waits for the requested visible kind. After the T-7 fix, the full suite passed 9/9; T-6 was then re-run and passed 1/1. The database has 29 open `unpaired_punch` rows, so the earlier missing T-7 selector was not a product refusal. These failures are classified **harness**.

## Action-library change ledger

GitNexus impact was attempted before action edits. It returned `risk: UNKNOWN` because the indexed LadybugDB file is version 42 and the available runtime is 41; the worktree itself is not indexed. Caller searches (`rg`) were used to verify the shared action call sites. No HIGH/CRITICAL result was returned. `pnpm -C tools/e2e typecheck` passed after the final action edits.

| File:line | Before → after | Why |
|---|---|---|
| `tools/e2e/actions/_ui.ts:145` | P-4 line trace always closed the popover → optional keep-open plus scroll-to-bottom. | Fit the final value and formula into evidence together. |
| `tools/e2e/actions/p4.ts:34,46` | P-4 could return before the selected slip finished and re-navigation lost the selected row → waits for network idle, reuses/navigates to the correct row, and crops/masks trace evidence. | Stabilize per-line reads and avoid exposing unrelated names/IDs. |
| `tools/e2e/actions/p10.ts:105` | P-10 refusal screenshot included the full page → cropped to the refusal dialog. | Background rows contain personal/bank details. |
| `tools/e2e/actions/t8.ts:1,31-35,80-99` | T-8 history returned session/limitation text without waiting for persisted data; its evidence mask hid time instead of actor → waits for the GET `/api/attendance/{id}` response, returns persisted rows, masks actor as `[actor recorded]`, and preserves the timestamp in table-only evidence. | Read history after reload and produce minimal evidence. |
| `tools/e2e/actions/t6.ts:4,14-22,28-47` | T-6 read did not expose repair options and could miss repeated-date requests → forces/awaits the date-filter request, returns offered modes/form fields and pair-row button labels, and waits for a requested repair mode to render. | Observe cross-date candidate limits, auto-pair controls, and missing-punch forms without mutation. |
| `tools/e2e/actions/t7.ts:19-24` | T-7 searched the kind rail immediately after navigation → waits for the rail and requested kind to appear. | Fixed repeatable smoke timing failure against existing open queue data. |
| `tools/e2e/actions/smoke-attendance.ts:18,93,98,111` | Guard pointed at the prior QA DB; T-8 asserted old limitation and T-6 only checked rows → targets ATT clone, asserts persisted 12.5→13.5/reason, and verifies the T-6 repair-mode offer. | Run smoke against this build and cover the fixed/shared read paths. |
| `tools/e2e/actions/smoke-admin-roster.ts:20` | Guard pointed at old database/ports → targets `tajwal_qa_qp1rt_att` on 3830/5003. | Run admin-roster smoke against ATT stack. |

## Oracle

QP-1 Run 01 `REPORT.md` §2, QP1-040/QP1-090/QP1-001 and QP1-IMP-003; phase-5 payroll spec §2.8; PRD INV-6; PD-591 and PD-594. RT-092 is an observation only and has no expected outcome.
