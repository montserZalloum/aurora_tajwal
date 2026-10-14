# GX-QB3 — final operational retest of the stage-B fixes (13–14 Oct 2026)

Build: `qa/gx-verify-b3` @ `0dab5911` (= integration `4ff5d612` lineage: G-41 client-final coverage 1282, fx2, fx3, QA-B1/B2 actions). Worker: gpt-6.1-sol/high (owner's model choice for this programme). The lane executed both worlds (20:25–21:01 UTC) and was stopped by the owner on 14 Oct 00:15 before writing this report. **The orchestrator wrote this report from the lane's data files, journey logs and a direct read-back of `tajwal_qa_gx_b3m`. It does not repeat the lane's verdicts unchecked.**

Worlds: money `tajwal_qa_gx_b3m` (from `tajwal_qa_gx_b1r2_snap_g27`), controls `tajwal_qa_gx_b3c` (from `tajwal_qa_gx_b2_snap_final`), both migrated to head (1282). API 3623 / app 4623, owning roles only, no SQL grants.

## Verdicts

| # | Case | Expected | Actual | Verdict | Class | Evidence |
|---|---|---|---|---|---|---|
| 1 | F01 current slip + carry (PD-742) | P-4 and the P-7 form name the same canonical slip; a DERIVED −1.23 adjustment on E25 has no effect while pending, and after a distinct approver approves it, net changes once. Recompute carries it exactly once. Freeze and P-12 use the same version. | #6 form/read agree; −1.23 applied once; #7 carries it once; P-3 delta between the last two versions is 0; #7 frozen and assembled | PASS | — | `data/money-fixes.json`, `data/money-close.json` |
| 2 | F02 P-2 row money | Per-person gross/deductions/net are numbers and equal P-4/SQL; footer unchanged | 33/33 fields UI = API = SQL; footer totals equal; 11 P-4 nets equal | PASS | — | `data/money-fixes.json`, `data/p4-all-net-validation.json`, `data/b3-footer-preservation.json` |
| 3 | Freeze → P-12 → P-10 → two-actor close | Frozen slips, settled instructions, cash file, distinct proposer/approver, closed-period refusals | 11 assembled / 9 settled (2 zero-net); file 6,893.03 (9 instructions); closed on snapshot #7; P-7/P-2 refused `PeriodClosed` | PASS | — | `data/money-close.json`, `data/b3-assembly-timings.json` |
| 4 | Authorised reopen → correction → re-close (was BLOCKED) | Reasoned reopen by the PM, audited; correction version; re-close by two actors; refusals again | Reopened (reason + note, audit, count 1); correction payment #8; frozen, re-settled, file 2, re-closed; P-7/P-2 refused again | PASS (operational) | — | `data/money-reopen.json`, `data/money-reclose.json`, `data/money-final.json` |
| 4a | PD-721 observation: re-carry after reopen | Record only (open owner policy) | **Not re-carried.** E25 closed net 562.6128 (approved +35.00 and −1.23) → correction 528.8428 (Δ −33.77): the approved adjustments are absent from #8. E40 closed 85.00 (485 allowance − 400 advance instalment) → correction 485.00 (Δ +400): the paid instalment is not deducted again, as PD-735 requires | OBSERVED | owner policy | `data/money-reopen.json` `moneyEffects` |
| 4b | Money already instructed before reopen | — (not in brief; found in review) | see **G-67** below | FINDING | product | DB read-back below |
| 5 | G-03 / PD-684 / PD-743 returned sheet on T-2 | A composite HR + T-2 holder gets an unlocked T-2 with the returned callout, edits a typed cell and resubmits from T-2. HR without T-2 uses T-16. The client stays read-only. Device clocks are unchanged. | All as expected; the source punch digest is unchanged before, after G-03 and at the end (347 events, 164 pairs) | PASS | — | `controls/data/gx-b3-controls-results.json`, `controls/journey-log.md` |
| 5a | External-returned sheet stays locked on T-2 | — | No such fixture in the B3C clone; covered by the fx2 app regression only | UNVERIFIED | environment-setup | same |
| 6 | GX-B2-N01 completed wording | C-1/C-2 show «مكتمل» on a completed sheet; a returned sheet shows the returned wording | C-1/C-2 «مكتمل»; returned «معاد إلى محطة سابقة»; T-2 locked; write → 409 `DailySheetImmutable` | PASS | — | same |
| 7 | GX-A-N02 same-day offboard | A fresh representative is invited, activated and offboarded the same day with no 500. The session is revoked, login refused and audit kept. An older representative still offboards. | invite 201, activate 201, offboard 201; live session 401; login refused visibly; reason + audit kept; older offboard 201 | PASS | — | same |

**Totals:** 7 business cases: 7 PASS (case 4 operationally), 1 sub-proof UNVERIFIED (environment), 1 policy observation (PD-721), 1 new product finding (G-67).

## G-67 (new) — a reopened month pays everyone in full again; the first file's instructions stay live

Read back from `tajwal_qa_gx_b3m` after the re-close:

| settlement | instruction | in a file | count | Σ amount |
|---|---|---|---:|---:|
| superseded | normal | yes (file 1, generated) | 9 | 6,893.03 |
| settled | normal | yes (file 2, generated) | 9 | 7,259.26 |

- Reopen marks the month's settlements `superseded` but leaves their payment instructions `normal` and inside file 1. The runbook (`docs/ops/runbooks/reopen-closed-month.md` §3) says reopen does not touch instructions.
- The successor settlement takes the **full** slip net (`settlement.service.ts` assemble; predecessor only gets `superseded_by_settlement_id`). It does not deduct what the predecessor's instruction already pays. P-10 then builds file 2 with all 9 people at full net. Nothing warns that file 1 is still live for the same people and month.
- Effect if both files are paid: July is paid twice (14,152.29 instead of 7,259.26). For E40 this is 85 + 485: the advance instalment already recovered in the closed month is paid back out. Even if only the difference were meant to be paid, file 2 holds full amounts, not deltas.
- Severity **high** (disbursement control). It is the existing design (P5-FIX-02 / runbook §3), not a regression from this programme. **Owner ruling needed:** after a reopen, should the correction settle (a) only the difference against the instructions already issued; (b) full net, with file 1's untransmitted instructions recalled or cancelled first (refused while live); or (c) no new settlement, with corrections only as later-period فروقات? It belongs with PD-721's re-carry question. Together they decide what a reopened month pays.

## Environment setup recorded

- The QA world lacked the close and payroll reason vocabulary. The lane loaded it with the product's own seed loaders only, against the guarded DB: `p6/reason-codes.ts:loadCloseReasonCodes` and, because P-11 reopen reads payroll reasons (`P11Close.tsx:313`), `p5/reason-codes.ts:loadPayrollReasonCodes`. No SQL grants and no hand-written vocabulary (`data/reopen-environment-setup.json`). Follow-up: the QA seed layer (`db:seed:qa`) should ensure both, so reopen is not blocked in the next run.
- Harness retries (all classified harness, no product effect): one reopen click timeout (retried PASS); T-2 grid read given a QA alias instead of the display label; the UTC-vs-Amman comparison in the scenario oracle; the NULL-station read trimmed by `executePsql`; a stale `readApprovalStrip` status getter read before render settled (a candidate shared-action fix: wait for the status query); a bash-only env wrapper sourced from zsh (guard added).

## Timings

P-12 assembly API 66–82 ms per person (full action ≈ 0.75 s). T-16 edit/resubmit ≈ 2.0 s each; T-2 edit 1.5 s, resubmit 1.4 s; invite 0.95 s, activation 0.48 s, offboard 1.09 s.

## Snapshots

`tajwal_qa_gx_b3m_snap_fixes`, `_snap_closed`, `_snap_final`; `tajwal_qa_gx_b3c_snap_start`, `_snap_after_g03`, `_snap_after_n01`, `_snap_final`.

## Shared actions and metrics

No shared action or product file was changed (`git status`: run folder only). The run scripts use 42 distinct shared actions (p2/p3/p4/p7/p10/p11/p12/c1/t2/t16/a13/a18) and contain **0 selector calls** in 19 scripts.

`lane-metrics.mjs` (relay events, partial: the relay was stopped): 45 min wall, 164 commands, 20 failed, 4 script reruns, 7 cases → 23 commands/case. Its action/script counters read 0 because the run scripts sit in `scripts/` outside the prefix it scans; the counts above are a static read. Evidence: 29 masked screenshots, 4 traces (not committed), 22 data files.
