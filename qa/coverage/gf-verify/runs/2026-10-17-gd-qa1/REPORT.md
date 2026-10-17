# GD QA lane 1 — G-91, G-92, G-82 browser verification

**Date:** 17 Oct 2026 (Asia/Amman)

**Lane / branch:** `qa1` / `qa/gd-verify-1`

**Build under test:** `issues/gd-integration` at `0de8c295`

**Worker configuration:** gpt-6-luna / max for the relay run; the G-92 completion was an interactive continuation of the same action-driven lane.
**Data:** isolated `tajwal_qa_gdv1_*` clones. All 22 clones and six retained stage snapshots are listed in [`data/database-clones.json`](data/database-clones.json) and intentionally left for the orchestrator to drop. No real names, job numbers, or person IDs are retained in the run folder.

## Verdicts

| Gap | Verdict | Result |
|---|---|---|
| G-91 — one-cent underpayment with paid leave | **VERIFIED** | P-4 monthly basic plus paid-leave lines equal the gross entitlement at four decimals; the leave breakdown is retained and no compensation line is added. P-12 settlement net is truncated once to two decimals. The no-leave control is unchanged. |
| G-92 — same-rate dated amendment | **VERIFIED** | The imported-snapshot control and all three amendment clones received the same six T-2 decisions and reached 161/161 classification coverage. Day-2 and mid-month same-rate P-4 basic totals each match the control at 952.1153 across both contract versions; the real 500→600 rate change matches 16.1290 + 557.4193 = 573.5483. P-2 produced slips but halted on unrelated tax-bracket and social-security wage-bound setup (11 + 4 blockers); P-4 and SQL line evidence verified the money. |
| G-82 — allowance-change staleness | **VERIFIED** | Create, amend, end, and void operations stale the affected open May run; stale freeze is refused in Arabic; recomputation creates a fresh sequence while retaining old stale sequences; a June control remains non-stale; freeze, P-4 and P-12 preserve the final 80.0000 personal allowance snapshot after a later live edit to 90.0000. |

No product defect was confirmed in this lane. The six-day G-92 prerequisite was cleared through T-2 and classification; all requested P-4 money comparisons now verify.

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

All four comparison clones use the same imported Phosphate July source snapshot (`tajwal_qa_phosphate_snap_attendance_imported`); the only contract variable is no amendment, a 2 July same-rate amendment, a 16 July same-rate amendment, or the 2 July 500.0000→600.0000 rate change. In each clone, U-121 accepted the same six T-2 roster suggestions (all HTTP 201): one each on 15, 22 and 27 July, and three on 31 July. SQL confirms those same 1/1/1/3 acceptance counts and `roster_suggestion_accepted` audit origin. U-140 then completed classification at 161/161 in every clone, with zero missing, stale or halted rows and zero changed rows.

| July scenario | Expected basic / version detail | Actual browser and SQL result | Verdict / classification |
|---|---|---|---|
| Imported-snapshot control | 952.1153; one version | P-2 sequence 2 halted; P-4 and SQL basic 952.1153; one version | **PASS — VERIFIED**; P-2 setup halt classified environment |
| Same-rate amendment effective 2 July | 952.1153 total across both contract versions | P-2 sequence 1 halted; P-4 lines 920.1734 + 31.9419 = 952.1153; two versions visible; SQL matches | **PASS — VERIFIED**; P-2 setup halt classified environment |
| Same-rate amendment effective 16 July | 952.1153 total across both contract versions | P-2 sequence 1 halted; P-4 lines 475.4434 + 476.6719 = 952.1153; two versions visible; SQL matches | **PASS — VERIFIED**; P-2 setup halt classified environment |
| Rate change 500.0000 → 600.0000 effective 2 July | 16.1290 + 557.4193 = 573.5483; both rate segments visible | P-2 sequence 1 halted; P-4 and SQL show 16.1290 + 557.4193 = 573.5483; two versions visible | **PASS — VERIFIED**; P-2 setup halt classified environment |

The slips persisted despite P-2’s halted run status. Each P-2 run had 15 unrelated blockers: 11 `tax_brackets_empty` and 4 `ss_pot_missing` (missing social-security wage bounds). This is an environment/setup halt, not a G-92 money mismatch. The P-4 browser lines and one consolidated SQL read-back per clone provide the requested line evidence. The rate-change calculation independently follows Money `REPORT.md` “Fix round 1”; the same-rate oracle is `990.2000 × (200 + 40 × 25/26) ÷ 248 = 952.115384…`, truncated to 952.1153.

Evidence per clone: [control result](data/g92-control-completed.json), [day-2 result](data/g92-same-day2-completed.json), [mid-month result](data/g92-same-mid-completed.json), [rate-change result](data/g92-rate-change-completed.json); [control SQL](sql/1792238196481-g92-control-final-sql-readback.txt), [day-2 SQL](sql/1792238196498-g92-same-day2-final-sql-readback.txt), [mid-month SQL](sql/1792238196464-g92-same-mid-final-sql-readback.txt), [rate-change SQL](sql/1792238196462-g92-rate-change-final-sql-readback.txt). Screenshots cover all four T-2 date checkpoints, classification, P-2 and every P-4 version. Full money-path traces: `traces/g92-control-p2-p4-money-path.zip`, `traces/g92-same-day2-p2-p4-money-path.zip`, `traces/g92-same-mid-p2-p4-money-path.zip`, and `traces/g92-rate-change-p2-p4-money-path.zip`. The earlier `*-failure.json` files preserve the initial prerequisite refusal as history; the completed results supersede them. The world-snapshot control remains a separate baseline capture and is not used as the matched control in this comparison.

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

G-92’s money comparison is **VERIFIED**. The P-2 halted status is separately classified **environment/setup** because the saved runs contain only the known tax-bracket and social-security-bound blockers; the P-4 and SQL basic lines still match the independent oracle. The original six-unassessed-days refusal was a fixture prerequisite and was cleared by the identical T-2 decisions plus 161/161 classification. Harness events during this continuation were corrected: one invocation used a path relative to the wrong working directory; the first SQL audit filter compared the stored account ID to the login code; and an initial worker-alias resolver looked only at monthly contracts, then was corrected to include the Phosphate contract roster and resolved all six aliases in all four clones. A stop-helper timeout was checked against process and listener state; no lane process remained. These were harness issues, not product defects. G-82’s stale-freeze refusal was an expected passing safeguard.

Do not overwrite the current G-82 row: `qa/coverage/GAPS.md` already uses G-82 for the contract allowance void-from-start-date issue, verified under PD-753. The allowance-staleness case in this assignment needs a unique ID; G-95 is the next unused ID in this checkout. Proposed text for orchestrator reconciliation:

```markdown
| G-91 | **Monthly basic and paid-leave lines must sum to the full monthly entitlement after one compatible four-decimal carry; no compensation line is added.** | product | wrong money (0.01 JOD per monthly person-month with paid leave) | VERIFIED 17 Oct 2026 (GD QA1 browser + SQL; Golden May paid-leave cases total 500.0000 / 840.0000 / 960.0000; no-leave control unchanged; settlements truncated once to cents) | 2026-05/golden (monthly sites with paid leave) | gf QA-A Delta 1 control; [gd-qa1 REPORT](gf-verify/runs/2026-10-17-gd-qa1/REPORT.md); PD-364 / PD-747 |
| G-92 | **A same-rate dated amendment with an absence must preserve the unamended person-month basic; a real rate change keeps each rate segment’s independently calculated amount.** | product | wrong money (amended people with an absence) | VERIFIED 17 Oct 2026 (GD QA1 browser + SQL: day-2 and mid-month same-rate cases each total 952.1153 across two versions; 500→600 rate segments are 16.1290 + 557.4193 = 573.5483; identical six T-2 decisions and 161/161 classification in control and three amendment clones. P-2 halted only on environment setup: 11 missing tax brackets + 4 missing SS wage bounds; P-4/SQL basic lines matched.) | 2026-07/phosphate (DERIVED) | lanes-gd/money/REPORT.md “Fix round 1”; gf QA-A Delta 2; [gd-qa1 REPORT](gf-verify/runs/2026-10-17-gd-qa1/REPORT.md) |
| G-95 | **A recurring allowance create/amend/end/void after payroll compute must stale the affected open run and prevent freeze until recompute; after freeze, later allowance edits must not change the frozen run’s money.** | product | stale payroll may settle an old allowance amount; frozen payroll snapshot must remain reproducible | VERIFIED 17 Oct 2026 (GD QA1 browser + SQL: stale/refusal/recompute/freeze/settle and post-freeze 80.0000 → 90.0000 control) | any client with a computed payroll month; frozen runs retain their saved snapshot | [gd-qa1 REPORT](gf-verify/runs/2026-10-17-gd-qa1/REPORT.md); lanes-gd/stale/REPORT.md and DESIGN.md |
```

## Actions, evidence and lane metrics

Business mutations and reads used the shared `@tajwal/e2e/actions` library. Added/extended P-2 actions: `p2.probeStaleFreezeRefusal`, `p2.readAllowanceStaleState`, `p2.recomputeAllowance`, and expected-refusal support in `p2.freezeRun`. Reused T-2 `t2.acceptRosterSuggestion`, classification `classification.runClassificationScope`, E-3 allowance/contract actions, `p2.runPayroll`, `p4.openPayslip`, `p4.readPayslip`, `p12.readRunReadiness`, and `p12.settlePerson`. Added the P-2 recompute smoke and catalogue entry. Changed shared files: `tools/e2e/actions/p2.ts`, `tools/e2e/actions/smoke.ts`, `tools/e2e/actions/smoke-p2-recompute-allowance.ts`; the catalogue is `tools/e2e/ACTIONS.md`. The G-92 continuation changed no shared action files because the existing T-2, classification, P-2 and P-4 actions covered the journey. Pre-edit impact for `freezeRun` was LOW/exact with two callers. After indexing this worktree, impact remained LOW/exact with three direct action-smoke callers (`p2-freeze`, `b5-c16-p7`, and `runP2RecomputeAllowanceSmoke`), one affected module (`Actions`) and zero affected execution flows. The new actions are now resolved by the refreshed index. No HIGH/CRITICAL impact was reported. The 31 static selector lines in run scripts are screenshot masks/crops and evidence reads; business mutations use shared actions.

Evidence inventory: 74 screenshots, 10 Playwright traces and 13 JSON data files; six final-case SQL read-backs (one G-91, one per G-92 comparison clone, and one G-82), plus the retained earlier world-control baseline; six database snapshots. The four new G-92 traces cover each P-2/P-4 money path. T-2 screenshots mask worker identities; P-2/P-4 captures retain the visible status and amounts. The saved captures and sanitized traces contain no actual name/job/person-ID matches.

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| gd-qa1 G-91 / G-92 / G-82 browser verification with G-92 completion | interactive; isolated browser journeys; shared actions + read-only SQL | gpt-6-luna / max | 121 min relay; continuation unavailable | 870 | 136 | 10 created; 13 in run folder (+0 SQL scripts) | 31 | 18 named actions (3 shared action files touched) | 97 (74 / 10 / 13) | 3 | 290 | G-91/G-92/G-82 VERIFIED; four G-92 P-2 runs halted on environment tax/SS bounds but P-4/SQL matched; 0 product defects |

Raw lane counters: [`data/gd-qa1-lane-metrics.json`](data/gd-qa1-lane-metrics.json). The required `lane-metrics.mjs` run found 870 relay command events, 136 non-zero exits and 46 scenario reruns; these include setup/harness corrections, diagnostics and expected refusal probes, not business-case failures. It reports a 121-minute `gpt-6-luna/max` relay run; the G-92 interactive continuation has no separate wall-time telemetry. Ten run scripts were created across the relay and continuation, and 13 are present in the folder. The continuation added two one-time orchestration/read-back scripts and no shared actions. The 31 static selector lines are evidence masks/crops and read assertions; business mutations use shared actions. SQL results are saved as six text read-backs, so the metric counts zero SQL scripts.

## Gate results

- `rtk pnpm -C tools/e2e typecheck` — PASS (exit 0).
- `rtk bash -c 'set -a; . qa/coverage/gf-verify/runs/2026-10-17-gd-qa1/scripts/qa-env.sh tajwal_qa_gdv1_gold05_202605_g82j; set +a; rtk pnpm -C tools/e2e actions:smoke -- --only p2-recompute-allowance'` — PASS (exit 0).
- `rtk proxy git diff --cached --check` — PASS (exit 0).
- Before the initial commit, GitNexus `detect_changes({scope:"all"})` returned LOW risk: 18 changed symbols across 72 staged files and 0 affected processes, using the explicit `qa1` worktree diff against the registered `wt-gold05` index. The commit hook then identified the shared index as stale, so the current worktree was indexed with `analyze --index-only` (86,157 nodes; 210,618 edges; 1,039 flows). Fresh `detect_changes({scope:"compare", base_ref:"0de8c295"})` returned LOW risk: 41 changed symbols across 72 files, 0 affected processes, complete response. `freezeRun` impact was LOW/exact as noted above. The indexer logged repository-wide process-trace caps (1,039 flows reported from 8,186 candidate entry points; some walks were depth/branching capped); the targeted action impact result itself was exact and had no affected execution flow.

No product implementation files were changed. No push or merge was performed. API/app processes started by this lane were stopped; ports 3751 and 4951 were verified clear. QA clones and snapshots remain for the orchestrator.

The commit containing this report and the run artifacts is recorded in the final lane handoff.
