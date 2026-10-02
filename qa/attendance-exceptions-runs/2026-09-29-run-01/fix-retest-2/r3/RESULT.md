# R3 — real-UI retest of QP1-093 and QP1-094

**Build:** `issues/qp1-fixes` @ `409d96a0`  
**Overall:** Both fixes PASS on the real UI. No product issues observed. No shared actions changed. The July P-2 audit was blocked by 15 existing cohort-scope blockers (environment), as allowed in the brief.

## Expected values

For R3-094, the supplied from-to correction is 06:30→00:30 next day = 18 hours = **64,800 seconds**. The 25 July workday roster is 12 hours. Phase 4 classification spec §2.2 states `basic = min(actual, roster)` and `overtime = max(actual − roster, 0)`, giving **43,200 basic + 21,600 overtime seconds**. PD-256 permits a device-derived record's from-to repair to insert a manual replacement; PD-618/ migration 0930 says the earlier pair is marked `superseded_by_pair_id` so readers count it once.

## Cases

| Case | Expected | Observed | Verdict / class |
|---|---|---|---|
| **R3-094 — U-140, T-1 correction of E04's real 25→26 Jul pair** | HTTP success; 64,800 s manual replacement; source pair superseded and both source punches retained; one effective day; 25 Jul classified 43,200 basic / 21,600 OT. July P-4 OT decreases by 900 s with other lines unchanged. | T-1 returned success. SQL: source state-machine pair `01M3Q296E4GF9GJ1ACDCHSQQHJ` points to the new manual pair; both source punches remain `kept`; replacement and attendance record are 64,800 s; exactly one effective pair and one classification row for 25 Jul. Classification is 43,200 basic / 21,600 OT. T-1 shows 18 h; T-4 shows the 25 Jul 18 h day, and month aggregates show basic 562,500 s and OT 91,800 s. P-4 OT moves **92,700→91,800 (−900 s)**; basic remains 562,500 s, amounts and other lines remain unchanged. | **PASS / product fix retest.** P-2 July audit: `محجوب`, 15 blockers — **BLOCKED / environment**. |
| **R3-093 — U-140, T-6 candidate exclusions and control** | Do not offer (a) E01's repaired 21 Jun OUT, (b) the OUT of a real E01 July automatic overnight pair on its calendar day, or (c) either E04 device punch after supersession. Continue to offer a genuinely unpaired punch. | Candidate lists exclude (a) repaired 21 Jun OUT; (b) E01 automatic 5→6 Jul OUT at 06:30 on 6 Jul; and (c) E04's 25 Jul device OUT. The E04 T-6 entry-date view retains both original punches as `kept` and `paired`; SQL confirms the original pair is superseded. The QP-1 snapshot's genuinely unpaired E06 IN remains unpaired and is offered as the read-only control; no selection or pair submission was made. | **PASS / product fix retest.** |

## Evidence

- R3-094: [T-1 correction screenshot](screenshots/r3-094-t1-overnight-correction-after.png), [trace](traces/r3-094-t1-overnight-correction.zip), [T-4](screenshots/R3-094-T4-July.png), [P-2 audit](screenshots/r3-094-p2-july-audit.png), [P-4 before](screenshots/r3-094-p4-before.png), [P-4 after](screenshots/r3-094-p4-after.png), [single SQL read-back](sql/1790754787171-r3-094-outcome.txt), [structured result](data/R3-094-result.json).
- R3-093: [repaired OUT date](screenshots/R3-093-B1-repaired-out-date.png), [E01 July overnight OUT date](screenshots/R3-093-E01-July-overnight-out-date.png), [E04 punches on entry date](screenshots/R3-093-E04-superseded-punches-entry-date.png), [unpaired control](screenshots/R3-093-unpaired-control.png), [single SQL read-back](sql/1790755043190-r3-093-outcome.txt), [structured result](data/R3-093-result.json).

## Harness, actions, and environment

- Reused the previous lane's `b2-correction.ts` flow and `lib.ts`; the R3 scenario keeps its existing `@tajwal/e2e/actions` calls and performs one successful SQL read-back after the business checks. Reused the `b1-guard.ts` action pattern for the repaired OUT guard. The R3-093 combined scan uses only `t6.readPunchesForPersonDay` and `t6.readPairOffers`.
- Harness retries: (1) R3-094's first SQL statement referenced an unavailable payroll period field; it was replaced with a single valid read-back query after the UI and payroll run completed. (2) one R3-093 probe attempted to select an OUT while asserting it should be absent; the scenario was corrected to inspect the candidate list only. (3) E04's T-6 punches were verified on their 25 Jul entry date, per the screen's date grain. No data changed during these retries. **No product failure was filed as a harness issue.**
- Shared action changes: **none**. No selectors were added in scenario scripts. No E06 pair was submitted.
- Snapshot: `tajwal_qa_qp1rt2_att_before_r3`, created before the T-1 correction. DB: `tajwal_qa_qp1rt2_att`. Stack on API 3832/app 5006; final PIDs 71365/71367, both health checks 200; recorded in `data/final-stack.txt`. No product edits or commits.
- `pnpm -C tools/e2e actions:smoke:attendance` was the final QA run step: **9/9 PASS**. Output: `data/actions-smoke-attendance.txt`. Final stack health/PIDs: `data/final-stack.txt`.
