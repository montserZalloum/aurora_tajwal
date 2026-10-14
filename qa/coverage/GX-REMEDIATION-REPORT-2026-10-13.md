# Coverage-gaps remediation programme — report (13–14 Oct 2026)

The owner asked on 13 Oct for one consolidated programme for the open coverage gaps G-16, G-19, G-20, G-27, G-29, G-30, G-36…G-39 and G-57, plus a retest of every FIXED-UNVERIFIED gap. It ran as fix lanes on `issues/gx-*` and two QA stages (A: per-fix live witnesses; B: money lifecycle, controls/UX, and a final retest) on isolated `tajwal_qa_gx_*` worlds built from the Phosphate July 2026 run-02 setup snapshot. Worker model: gpt-6.1-sol/high, by owner choice for this programme. The orchestrator did the reviews, integration and verdict checks.

Integration branch `issues/gx-integration`; register: [`GAPS.md`](GAPS.md); run folders `2026-07/phosphate/runs/2026-10-13-gx-*` and `2026-10-14-gx-verify-b3`.

## Outcome per gap

| Gap | Fix | Live verification | Status now |
|---|---|---|---|
| G-03 T-2 returned holder | PD-684 + PD-743 (`T02DailySheet.tsx`) | QB2 FAIL (GX-B2-N02) → fx2 → **QB3 PASS** | FIXED |
| G-16 device-only row in T-16 | PD-738 | QB2 PASS | FIXED |
| G-18 queue attribution | PD-723 (earlier) | QA-A3: stored identity PASS; «person filter» was register wording | FIXED |
| G-19 / G-20 general adjustments + carry | PD-734 (migration 1281), PD-721 owner-confirmed | QB1-r2 PASS; QB3 F01 PASS (approve once, carry once, P-3 Δ 0) | FIXED |
| G-23 stale queue quantities | PD-737 | QB2 PASS (roster variant; no open overtime item to test) | FIXED |
| G-27 deadlock on P-2 start | PD-736 | QB1-r2: concurrency clean but exposed G-69 → PD-742 → QB3 PASS | FIXED |
| G-29 QA persona scopes | PD-739 (`db:seed:qa`, QA only) | QB2 PASS except the cross-entity live witness (environment) | FIXED |
| G-30 C-1 approval read | — | gx-c1: harness timing; QB2 fresh completion PASS | NOT A DEFECT |
| G-36…G-39 money rulings | — | gx-fin reconciliation: earlier rulings do not settle them | OPEN → owner |
| G-41 client-final freshness dead end (found again in QB1) | PD-741 (migration 1282, perf 20→21 ms on 1,005 rows); fx4 preview/coverage copy | QB1-r2 PASS | FIXED |
| G-49 advance lost on recompute | PD-735 | QB1-r2 PASS | FIXED (reopen: G-67) |
| G-57 A-14 version audit | PD-740 | QB2 PASS | FIXED |

## New gaps (G-67…G-74; G-63…G-66 are reserved by the unmerged Cementra May run)

| Gap | Summary | Status |
|---|---|---|
| **G-67** | After an authorised reopen, the old instructions stay live in file 1 while the correction settles full net into file 2: July paid 6,893.03 + 7,259.26. E40's recovered advance is paid out again. Approved adjustments are not re-carried (PD-721). | **OPEN — high, owner ruling** |
| G-68 | P-2 per-person money «undefined» | FIXED (fx3), QB3 PASS |
| G-69 | Version order: start time vs sequence disagreed after concurrent starts | FIXED (PD-742), QB3 PASS |
| G-70 | C-1/C-2 «بانتظار محطة أخرى» on a completed sheet | FIXED (fx2), QB3 PASS |
| G-71 | Same-day representative offboard → 500 | FIXED (fx2), QB3 PASS |
| G-72 | System rest-day ×1.5 for every pay model vs the written matrix | OPEN (config default) |
| G-73 | T-7 discard stores no reason | OPEN |
| G-74 | QA worlds lack the p5/p6 reason vocabularies; `db:seed:qa` does not ensure them | OPEN (QA seed) |

Also fixed without a register entry: E-2 payment-channel refusal now names the invalid fields in Arabic (fx4 `fb9a6d10`).

## Final retest (GX-QB3)

7 business cases: 7 PASS (reopen operationally); 1 sub-proof UNVERIFIED (no external-returned fixture); PD-721 re-carry recorded as an observation; G-67 found by the orchestrator's DB review of the reopen. Details: [`2026-07/phosphate/runs/2026-10-14-gx-verify-b3/REPORT.md`](2026-07/phosphate/runs/2026-10-14-gx-verify-b3/REPORT.md).

## Owner questions

1. **G-67 + PD-721 — what a reopened month pays.** Options: (a) settle only the difference against the instructions already issued; (b) full net, after file 1's untransmitted instructions are recalled or cancelled (refused while live); (c) nothing new, with later-period فروقات only. Also: should approved adjustments of the closed version be re-carried into the correction version?
2. G-36: E27's SS category.
3. G-37 / G-39: premium and OT base, 204 or 248 required hours; the shifts rest factor; E18's authorised OT quantity.
4. G-38 / G-54: daily-wage rest work at flat 1.50, flat 1.00, or basic × 1.0.
5. G-72: the system default rest multiplier per pay model.
6. The read scope for department-level HR (QB2: entity-scoped HR can read the T-2 grid API, but the page locks without attendance-manage).

## Decisions written

PD-734…PD-743 in `docs/phases/DECISIONS.md`. Migrations 1281 (payslip-line adjustment columns), 1282 (client-final classification coverage).
