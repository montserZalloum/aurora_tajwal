# GD QA lane 1 — G-91, G-92, G-82 browser verification

**Date:** 17 Oct 2026 (Asia/Amman)

**Lane / branch:** `qa1` / `qa/gd-verify-1`

**Build under test:** `issues/gd-integration` at `0de8c295`

**Worker configuration:** gpt-6-luna / high, instructed; routine action-driven UI verification.
**Data:** isolated `tajwal_qa_gdv1_*` clones. All 22 clones and six retained stage snapshots are listed in [`data/database-clones.json`](data/database-clones.json) and intentionally left for the orchestrator to drop. No real names, job numbers, or person IDs are retained in the run folder.

## Verdicts

| Gap | Verdict | Result |
|---|---|---|
| G-91 — one-cent underpayment with paid leave | **VERIFIED** | P-4 monthly basic plus paid-leave lines equal the gross entitlement at four decimals; the leave breakdown is retained and no compensation line is added. P-12 settlement net is truncated once to two decimals. The no-leave control is unchanged. |
| G-92 — same-rate dated amendment | **BLOCKED** | The unamended Phosphate July control matches 952.1153. E-3 accepted the day-2, mid-month, and real-rate-change amendments, but P-2 refused all three before pricing because the July roster retained six unassessed days. P-4 comparison was not reached. **Classification: environment/setup.** |
| G-82 — allowance-change staleness | **VERIFIED** | Create, amend, end, and void operations stale the affected open May run; stale freeze is refused in Arabic; recomputation creates a fresh sequence while retaining old stale sequences; a June control remains non-stale; freeze, P-4 and P-12 preserve the final 80.0000 personal allowance snapshot after a later live edit to 90.0000. |

No product defect was confirmed in this lane. The G-92 scenarios remain unverified at P-4 due to the classification prerequisite; see the environment classification and proposed register text below.

## G-91 — paid-leave one-cent correction

### Independent oracle

The expected amounts were calculated from `PRD-INV-5/6`, BR-10b, PD-364 and PD-747, with the Golden May Delta 1 control amounts as inputs. Money uses decimal values; each stored line is truncated to four decimals, with the final compatible line carrying the remainder so the completed monthly entitlement is exact. Settlement applies one final `TRUNC(net, 2)`. References: `docs/PRD.md` §PRD-INV-5/6; `docs/requirements.md` BR-10b; `docs/phases/DECISIONS.md` PD-364 and PD-747; `qa/coverage/gf-verify/runs/2026-10-16-qa-a/data/delta1-g60-golden-control.json`.

| Alias | Expected P-4 basic + paid leave | Expected gross | Actual P-4 basic + paid leave | Gross match | Expected P-12 payable | Actual P-12 payable | Result |
|---|---:|---:|---:|---:|---:|---:|---|
| D01 | 483.8709 + 16.1291 | 500.0000 | 483.8709 + 16.1291 | 500.0000 | TRUNC(462.5000, 2) = 462.50 | 462.50 | PASS |
| D02 | 812.9032 + 27.0968 | 840.0000 | 812.9032 + 27.0968 | 840.0000 | TRUNC(1159.5933, 2) = 1159.59 | 1159.59 | PASS |
| D03 | 898.0645 + 30.9677 + 30.9678 | 960.0000 | 898.0645 + 30.9677 + 30.9678 | 960.0000 | TRUNC(1225.3333, 2) = 1225.33 | 1225.33 | PASS |
| D04 — no-leave control | 430.0000 | 430.0000 | 430.0000 | 430.0000 | TRUNC(300.7700, 2) = 300.77 | 300.77 | PASS |

All four P-4 slips retain their paid-leave breakdown; compensation-line count is zero for each. D04 confirms the ordinary no-leave month is unchanged. The one read-only SQL read-back confirms the persisted line amounts and settlements: [`sql/1792229639181-g91-golden-may-payslip-and-settlement-readback.txt`](sql/1792229639181-g91-golden-may-payslip-and-settlement-readback.txt). JSON result: [`data/g91-golden-may.json`](data/g91-golden-may.json). Full money-path trace: [`traces/g91-golden-may-money-path.zip`](traces/g91-golden-may-money-path.zip). Outcome screenshots: [`screenshots/g91-p4-d01.png`](screenshots/g91-p4-d01.png) through `g91-p4-d04.png`, plus the four `g91-p12-readiness-d*.png` captures.

**P-12 screenshot limitation:** the page keeps settlement feedback in local UI state and does not rehydrate it after navigation. The P-12 screenshots are therefore labelled *readiness* and show the read-only assembled slips, not a persisted “settled” badge. Settlement completion, settlement net and payment-instruction creation are verified from the `p12.settlePerson` response and the SQL read-back; the report does not treat the readiness screenshot as proof of settlement.

## G-92 — same-rate amendment and real-rate-change control

### Independent oracle

For the unchanged 990.2000 monthly rate and one unpaid absence, `990.2000 × (200 + 40 × 25/26) ÷ 248 = 952.115384…`, truncated to **952.1153**. Both day-2 and mid-month same-rate amendments should match the unamended July monthly basic and retain both version lines. The rate-change expectation follows the money report’s **Fix round 1**, which supersedes its earlier rate-change statement: the salary change creates a separate rate group, with segment-local completion. The first segment is `500 × 8/248 = 16.129032… → 16.1290`; the second is `600 × (192 + 40 × 24/25)/248 = 557.419354… → 557.4193`; total **573.5483**. Source: `/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gd/money/REPORT.md` “Fix round 1”; `docs/PRD.md` PRD-INV-5/6; BR-10b; PD-747.

| July scenario | Expected basic / version detail | Actual browser result | Verdict / classification |
|---|---|---|---|
| Unamended world-snapshot control | 952.1153; one version | P-2 sequence 5 completed; P-4 basic 952.1153; one version | PASS — VERIFIED control |
| Same-rate amendment effective 2 July | 952.1153 total; both contract versions visible | E-3 accepted the amendment; P-2 returned 409 `ClassificationIncomplete` with 6 unassessed days; P-4 not reached | BLOCKED — environment/setup |
| Same-rate amendment effective mid-month | 952.1153 total; both contract versions visible | E-3 accepted the amendment; P-2 returned 409 `ClassificationIncomplete` with 6 unassessed days; P-4 not reached | BLOCKED — environment/setup |
| Rate change 500.0000 → 600.0000 effective 2 July | 16.1290 + 557.4193 = 573.5483; both rate segments visible | E-3 accepted the amendment and rates; P-2 returned 409 `ClassificationIncomplete` with 6 unassessed days; P-4 not reached | BLOCKED — environment/setup |

The owner-role department classification action reported 155/155 records covered, zero missing/stale/halted records, and zero changed rows. Payroll start nevertheless reported six unassessed roster days on each attendance-imported amendment clone. The same start refusal was seen on the imported-snapshot control clone; the correctly seeded world-snapshot control passed. This points to clone/classification readiness, not an observed money mismatch. No same-rate or rate-change P-4 comparison is claimed.

Evidence: control SQL read-back [`sql/1792230004132-g92-control-payslip-readback.txt`](sql/1792230004132-g92-control-payslip-readback.txt); control JSON [`data/g92-control.json`](data/g92-control.json); refusal records [`data/g92-same-day2-failure.json`](data/g92-same-day2-failure.json), [`data/g92-same-mid-failure.json`](data/g92-same-mid-failure.json), [`data/g92-rate-change-failure.json`](data/g92-rate-change-failure.json), and [`data/g92-control-failure.json`](data/g92-control-failure.json). Captures include the control P-4, E-3 amendment result for each variant, and each P-2 refusal. Traces retain the control money path and each attempted variant path. Four G-92 stage snapshots retain the control and three world-clone amendment states; the G-91/G-82 snapshots are listed in the DB manifest too.

## G-82 — allowance changes stale open payroll runs

### Independent oracle

BR-11 says a personal allowance is paid at its full amount and is never prorated. The final allowance is 80.0000, so the open computed May run should price 80.0000. Starting from the same person’s 300.7700 net control, expected final net is 380.7700; bank payable is `TRUNC(380.7700, 2) = 380.77`. The frozen run should continue to use its saved 80.0000 snapshot after a later live allowance edit to 90.0000. Staleness and frozen-snapshot expectations also follow the G-82 implementation decision and `/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gd/stale/REPORT.md` / `DESIGN.md`.

| Checkpoint | Expected | Actual | Result |
|---|---|---|---|
| Computed May run, then allowance create 100.0000 | Affected open run marked stale | P-2 marked the May run stale | PASS |
| Freeze while stale | Freeze refused with Arabic recovery message | API refusal 409 `payroll_run_stale_allowance`; UI freeze control hidden; message: «تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل المتابعة.» | PASS — expected safeguard |
| Recompute after create / amend / end / void / void predecessor | New sequence fresh; previous sequence remains visible and stale | Sequences 2 through 6 replaced their predecessor; each old sequence remained stale and each new sequence was fresh | PASS |
| Unrelated June run | Not marked stale | June sequence 1 remained `stale=false` (its separate run status was halted) | PASS |
| Final personal allowance 80.0000 and recompute | P-4 allowance 80.0000; open run fresh | Sequence 7 fresh; P-4 allowance 80.0000 | PASS |
| Freeze and settlement | Frozen snapshot remains 80.0000; net 380.7700; P-12 payable 380.77 | P-4 frozen snapshot retained 80.0000; SQL settlement net 380.7700; payable 380.77; settlement instruction present | PASS |
| Live edit after freeze: 80.0000 → 90.0000 | Frozen run stays non-stale and its money stays unchanged | P-2 frozen run stayed non-stale; P-4 still showed the frozen 80.0000; P-12/SQL settlement stayed at 380.7700 / 380.77 | PASS |

The E-3 HR audit read-back includes the create/amend/end/void writes and reasoned actor rows. The one SQL read-back also verifies the stale markers, sequence history, frozen lines and P-12 settlement: [`sql/1792233112394-g82-allowance-staleness-and-settlement.txt`](sql/1792233112394-g82-allowance-staleness-and-settlement.txt). JSON result: [`data/g82-allowance-staleness.json`](data/g82-allowance-staleness.json). Full money-path trace: [`traces/g82-allowance-staleness-money-path.zip`](traces/g82-allowance-staleness-money-path.zip). Screenshots show every stale/recompute transition, the expected freeze refusal, unrelated June freshness, frozen P-2/P-4 results, and P-12 readiness. As with G-91, final settlement is proven by the action response and SQL rather than a post-navigation local UI badge.

An exploratory Maint May clone had no accounting period for May and could not serve as this case’s fixture; this was a setup issue. The final browser case passed against the Golden May clone `tajwal_qa_gdv1_gold05_202605_g82j`.

## Non-PASS classification and proposed GAPS register text

The three G-92 amendment variants are **BLOCKED / environment-setup** because payroll start refused the fixture for six unassessed roster days before money pricing. E-3 amendments were accepted. There is no product failure to file from this browser lane. G-82’s stale-freeze refusal was an expected passing safeguard, not a non-PASS.

Do not overwrite the current G-82 row: `qa/coverage/GAPS.md` already uses G-82 for the contract allowance void-from-start-date issue, verified under PD-753. The allowance-staleness case in this assignment needs a unique ID; G-95 is the next unused ID in this checkout. Proposed text for orchestrator reconciliation:

```markdown
| G-91 | **Monthly basic and paid-leave lines must sum to the full monthly entitlement after one compatible four-decimal carry; no compensation line is added.** | product | wrong money (0.01 JOD per monthly person-month with paid leave) | VERIFIED 17 Oct 2026 (GD QA1 browser + SQL; Golden May paid-leave cases total 500.0000 / 840.0000 / 960.0000; no-leave control unchanged; settlements truncated once to cents) | 2026-05/golden (monthly sites with paid leave) | gf QA-A Delta 1 control; [gd-qa1 REPORT](gf-verify/runs/2026-10-17-gd-qa1/REPORT.md); PD-364 / PD-747 |
| G-92 | **A same-rate dated amendment with an absence must preserve the unamended person-month basic; a real rate change keeps each rate segment’s independently calculated amount.** | product | wrong money (amended people with an absence) | OPEN — browser verification BLOCKED 17 Oct 2026 (GD QA1): P-2 returned ClassificationIncomplete with 6 unassessed days on day-2, mid-month and rate-change clones; the 952.1153 control passed; no amendment P-4 result was obtained | 2026-07/phosphate (DERIVED) | lanes-gd/money/REPORT.md “Fix round 1”; gf QA-A Delta 2; [gd-qa1 REPORT](gf-verify/runs/2026-10-17-gd-qa1/REPORT.md) |
| G-95 | **A recurring allowance create/amend/end/void after payroll compute must stale the affected open run and prevent freeze until recompute; after freeze, later allowance edits must not change the frozen run’s money.** | product | stale payroll may settle an old allowance amount; frozen payroll snapshot must remain reproducible | VERIFIED 17 Oct 2026 (GD QA1 browser + SQL: stale/refusal/recompute/freeze/settle and post-freeze 80.0000 → 90.0000 control) | any client with a computed payroll month; frozen runs retain their saved snapshot | [gd-qa1 REPORT](gf-verify/runs/2026-10-17-gd-qa1/REPORT.md); lanes-gd/stale/REPORT.md and DESIGN.md |
```

## Actions, evidence and lane metrics

Business mutations and reads used the shared `@tajwal/e2e/actions` library. Added/extended P-2 actions: `p2.probeStaleFreezeRefusal`, `p2.readAllowanceStaleState`, `p2.recomputeAllowance`, and expected-refusal support in `p2.freezeRun`. Reused E-3 allowance/contract actions, `p2.runPayroll`, `p4.openPayslip`, `p4.readPayslip`, `p12.readRunReadiness`, and `p12.settlePerson`. Added the P-2 recompute smoke and catalogue entry. Changed shared files: `tools/e2e/actions/p2.ts`, `tools/e2e/actions/smoke.ts`, `tools/e2e/actions/smoke-p2-recompute-allowance.ts`; the catalogue is `tools/e2e/ACTIONS.md`. Pre-edit impact for `freezeRun` was LOW/exact with two callers. After indexing this worktree, impact remained LOW/exact with three direct action-smoke callers (`p2-freeze`, `b5-c16-p7`, and `runP2RecomputeAllowanceSmoke`), one affected module (`Actions`) and zero affected execution flows. The new actions are now resolved by the refreshed index. No HIGH/CRITICAL impact was reported. The 41 static selector call sites in run scripts are for evidence cropping/masking and read assertions; business mutations used shared actions.

Evidence inventory: 36 screenshots, 10 Playwright traces and 9 JSON data files (case results, clone manifest and lane metrics); one SQL read-back per case; six database snapshots. Traces include each money path and the G-92 P-2 blockers. A privacy review of the saved captures and trace archives found no actual name/job/person-ID matches.

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| gd-qa1 G-91 / G-92 / G-82 browser verification | interactive; isolated browser journeys; shared actions + read-only SQL | gpt-6-luna / high (instructed); relay model unavailable | unavailable | 823 | 127 | 8 created; 11 in run folder (+0 SQL scripts) | 41 | 16 named actions (3 shared action files touched) | 55 (36 / 10 / 9) | 3 | 274 | G-91 and G-82 VERIFIED; G-92 blocked by environment classification readiness; 0 confirmed product defects |

Raw lane counters: [`data/gd-qa1-lane-metrics.json`](data/gd-qa1-lane-metrics.json). The 127 non-zero shell command events include setup/harness corrections, diagnostics, and expected refusal probes; they are not 127 business-case failures. Two snapshot-script path attempts and one smoke invocation without `QA_EXPECTED_DB` were harness/configuration errors; the corrected snapshots and configured smoke passed. `models` and `wallMinutes` are unavailable because this interactive run has no relay `result.json`. The 11 script files include the 8 lane-created scripts; there are no SQL scripts because the three read-backs are saved as text outputs. Static selector calls include screenshot masks and read assertions; the action library owns the business flow.

## Gate results

- `rtk pnpm -C tools/e2e typecheck` — PASS (exit 0).
- `rtk bash -c 'set -a; . qa/coverage/gf-verify/runs/2026-10-17-gd-qa1/scripts/qa-env.sh tajwal_qa_gdv1_gold05_202605_g82j; set +a; rtk pnpm -C tools/e2e actions:smoke -- --only p2-recompute-allowance'` — PASS (exit 0).
- `rtk proxy git diff --cached --check` — PASS (exit 0).
- Before the initial commit, GitNexus `detect_changes({scope:"all"})` returned LOW risk: 18 changed symbols across 72 staged files and 0 affected processes, using the explicit `qa1` worktree diff against the registered `wt-gold05` index. The commit hook then identified the shared index as stale, so the current worktree was indexed with `analyze --index-only` (86,157 nodes; 210,618 edges; 1,039 flows). Fresh `detect_changes({scope:"compare", base_ref:"0de8c295"})` returned LOW risk: 41 changed symbols across 72 files, 0 affected processes, complete response. `freezeRun` impact was LOW/exact as noted above. The indexer logged repository-wide process-trace caps (1,039 flows reported from 8,186 candidate entry points; some walks were depth/branching capped); the targeted action impact result itself was exact and had no affected execution flow.

No product implementation files were changed. No push or merge was performed. API/app processes started by this lane were stopped; ports 3751 and 4951 were verified clear. QA clones and snapshots remain for the orchestrator.

The commit containing this report and the run artifacts is recorded in the final lane handoff.
