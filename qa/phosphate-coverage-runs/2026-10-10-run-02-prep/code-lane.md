# Phosphate Run-02 prep — code lane

**Date:** 10 Oct 2026

**Worktree / branch:** `wt-r02-prep` / `issues/phos-run02-prep`

**Requested model:** `gpt-6-luna / max` for root-cause analysis and contained product fixes.
**Scope:** Run-02 code checks A and B1–B7. No changes were made in the live tree or setup worktree; no `PREP.md` was created.

## Commits

| Hash | Subject |
|---|---|
| `63d6dfc0` | `fix: close Run-02 phosphate product gaps` |
| `9d21120b` | `qa: save phosphate Run-02 prep evidence` |
| reported in final response | `docs: record Run-02 decisions and verification` (this file is part of the commit) |
| `35b12077` | `fix: carry P-7 lines past interrupted payment runs` |
| reported in final response | `docs: record Delta 1 carry-forward review` (this file is part of the commit) |

All commits are local to `issues/phos-run02-prep`; none was pushed or merged.

## Build and merge checklist

The table records the original lane's successful checklist. Delta 1 reran its targeted spec and API typecheck; the same nine commands are repeated after the Delta 1 report commit, with exact final exit codes in the response. `NO_COLOR=1` is set for the API typecheck and the direct build-config TypeScript check.

| Command | Exit code | Result |
|---|---:|---|
| `pnpm -C packages/contracts build` | 0 | PASS |
| `NO_COLOR=1 pnpm -C api typecheck` | 0 | PASS |
| `pnpm -C app typecheck` | 0 | PASS |
| `pnpm exec tsc -b` | 0 | PASS |
| `pnpm -C packages/contracts test` | 0 | PASS — 353/353 |
| `pnpm -C tools/e2e typecheck` | 0 | PASS |
| `pnpm -C api build` | 0 | PASS — 0 TSC issues; 691 SWC files |
| `pnpm -C app build` | 0 | PASS — Vite build; large-chunk advisory only |
| `NO_COLOR=1 npx tsc -p api/tsconfig.build.json --noEmit` | 0 | PASS — no `error TS`; npm emitted a configuration warning |

**A — confirmed-fixed:** `pnpm -C api build` was already green on main after `a455ba4c` (the TS6059 fix and `nest-cli.json` `typeCheck: true`). The final checklist above re-verifies the build and both TypeScript checks.

## Work items

| Item | Status | Finding / evidence |
|---|---|---|
| B1 — T-16 returned-sheet clocks | confirmed-fixed (PD-712, `b30b2d9d`) | Targeted app specs passed: `segment-rows-clock.spec.ts` 3/3, `t02-segment-cell-clock.spec.tsx` 1/1, and `t16.spec.tsx` 23/23. On the guarded `tajwal_qa_r02c_ocstep4c` clone, E12’s 29 Jul T-2 cell showed device `05:31–18:38` and typed `19:00–20:00` in Asia/Amman; see `data/b1-t2-e12-jul29.json` and `data/b1-t2-ui-smoke.txt`. Formatter grep found no `substring(11)` or `.split('T')` segment-instant hit. Remaining `slice(11)` hits are local/business-clock strings in `T01/logic.ts:170,173,174,194,200,201,509`, `T04EmployeeMonth.tsx:158`, `lib/format.ts:74`, `lib/business-date.ts:105`, `ClientApprovalPage.tsx:53`, and `S01EmployeePortal.tsx:295`; they slice after local-time conversion or operate on business-local strings, not a raw segment ISO instant. |
| B2 — T-7 E20 unpaired-punch items | fixed (product) | The queue rows can predate late punch attribution: `person_id` is null on the queue row while the linked `punch_event` has the mapped person. `PgQueueService` now supplies person, job-number and event-date display values from the linked event on T-7 list/detail reads, preserving the stored queue row. Red→green: `review-queue-punch-attribution.spec.ts` 1 failed on the unfixed read projection; green `review-queue-punch-attribution.spec.ts` plus `review-queue-reads.spec.ts` 14/14. U-140’s unfiltered and site-filtered lists each returned 9 open rows including E20 on 10, 12 and 23 Jul; see `data/b2-red-api-spec.txt`, `data/b2-green-api-spec.txt`, `data/b2-t7-after.json`, `data/b2-t7-ui-smoke.txt`, and `data/b2-e20-queue-triage.json`. |
| B3 — A-7 zero-rate leave type | confirmed-fixed (PD-710, `40676c21`) | `a07.spec.tsx` passed 7/7 and `leave-tiers-conditional.spec.ts` passed 10/10. HR U-133 created a leave type with one explicit `0.00%` tier in one save; the UI returned 201 and readback showed one tier. Evidence: `data/action-smoke-a7-create.json`, `data/b3-a7-ui-smoke.txt`, `data/b3-leave-tiers-api-test.txt`, and `screenshots/r02-a7-zero-tier-readback.png`. |
| B4 — P-5 hours field | by-design | PRD §5.5.4 measures leave in roster-day units. E20’s 5 Jul roster was a 6 h work day (`21,600` seconds), so the one-day request prices the intended 6 h; no hours control or PD was added. Evidence: `data/b4-e20-jul5-roster.json`. |
| B5 — C16 102 JOD deduction | supported route; carry-over defect fixed (PD-721) | The PRD screen table's P-7 row (docs/PRD.md), P-12’s distinction from P-7 `settlement_component` lines, FR-PAY-8, and `api/src/money/payroll/allowances/components.service.ts` support a signed typed-category payslip line in P-7; P-12 assembles end-of-service settlements. This conflicts with PD-716’s sentence reserving P-7 components for end-of-service items. The verified path uses A-6 sign `−1`, P-7 line `−102.0000`, and P-4 readback with net delta `−102.0000`; a P-2 recompute carries the line to sequence 5, while a frozen run refuses editing with 409. The new unfrozen carry defect has red→green proof in `settlement-components-rerun-carry.spec.ts` (1 failed unfixed → 1/1 green). P-4 grouping had a separate red→green proof in `p04-group-slip-lines.spec.ts` (3 failed/7 passed unfixed → 10/10 green); P-7’s July-period option regression is in `p07.spec.tsx` (1 failed/4 passed unfixed → 5/5 green). Combined A-6/P-7 screen specs passed 28/28. Evidence: `data/b5-red-api-spec.txt`, `data/b5-green-api-spec.txt`, `data/b5-p4-red.txt`, `data/b5-p4-green.txt`, `data/b5-p7-period-red.txt`, and `data/b5-c16-p7.json`. No change was made to PD-716. |
| B6 — unauthorised-overtime queue quantities | fixed (product; PD-722) | `runner.ts` emits raise-time `unauthorised_seconds`; `raiseQueueItems` deliberately lock-rehits an unresolved subject without rewriting it. Thus a changed classification could leave an **unresolved** review row showing a quantity a reviewer could act on. The billing line-pricer takes seconds from the latest classification, and the review snapshot uses queue identity/status/resolution rather than queue seconds; stale quantity cannot grant or price pay. The fix refreshes evidence after the lock-only re-hit for the same legal-entity/contract/date and leaves resolved history untouched. Red→green: `unauthorised-overtime-reconciliation.spec.ts` 1 failed/3 passed unfixed (row stayed at 18,000 s after partial cover) → 4/4 green (row refreshes to 10,800 s; seeded resolved history remains unchanged). E20’s resolved 900 s rows for 21 and 23 Jul remain closed history while v2 classification reports 1,320 s and 540 s. Evidence: `data/b6-red-api-spec.txt`, `data/b6-green-api-spec.txt`, and the Run-01 E20 report’s queue decision evidence. |
| B7 — PD-708, T-2 readiness, returned/client-final immutability | confirmed green | JSON reporter rerun: 51 spec files / 429 tests passed / 0 failed. Separate `t06.spec.tsx` passed 32/32. No API test matched `editOnReturn` or `mayEditReturnedSheet` by name. Known pre-existing `roster-vs-actual`, `mismatch-three-way`, and `roster-mismatch-*` failures were not in the targeted run and were not changed. |

The B5 C16 smoke first timed out because the July period was absent from P-7’s options; `p07.spec.tsx` reproduced and fixed that product defect. Its later repeat on the **already frozen** clone correctly returned PD-374’s 409 before creating another line; that retry is environment/setup, not a product defect (`data/b5-p7-action-smoke-final.txt`). Separately, the reusable `p7.addComponent` action’s `p7-add` smoke passed 1/1 on a fresh computed-payroll clone: HTTP 201 and P-4 line readback (`data/p7-add-action-smoke.txt`, `data/action-smoke-p7-add.json`). The first attempt omitted the smoke’s required target-period environment value and stopped before UI actions; this is an environment setup miss, saved at `data/p7-add-action-smoke-config-error.txt`.

## B7 per-spec counts

The API scope was formed from the requested grep terms (`over_20h_span`, `replacePunchPair`, `DailySheetNotReady`, `DailySheetImmutable`, `superseded_by_pair_id`, `editOnReturn`, `mayEditReturnedSheet`) plus the required badge-map and fingerprint-version specs. The JSON reporter output is `data/b7-targeted-results.json`; each result below is passed/failed. The corrected T-6 app spec is `app/test/pages/t06.spec.tsx` (32 passed).

| Spec | Passed | Failed |
|---|---:|---:|
| `invariants/inv-04-cross-record-detector.spec.ts` | 4 | 0 |
| `operations/roster-coverage-exception.spec.ts` | 29 | 0 |
| `cases/c/c1-cleaning-parameters.spec.ts` | 6 | 0 |
| `cases/c/c5-24h-loops.spec.ts` | 6 | 0 |
| `cases/c/c6-same-state-same-outcome.spec.ts` | 6 | 0 |
| `cases/l/l5-off-by-one-dates.spec.ts` | 5 | 0 |
| `gates/inout/conflict-money.spec.ts` | 2 | 0 |
| `gates/inout/double-count.spec.ts` | 3 | 0 |
| `gates/inout/effective-readers.spec.ts` | 3 | 0 |
| `gates/inout/fingerprint-version.spec.ts` | 8 | 0 |
| `gates/inout/legacy-arms-removed.spec.ts` | 7 | 0 |
| `gates/inout/migration-1157-preflight.spec.ts` | 2 | 0 |
| `gates/inout/record-segments.spec.ts` | 5 | 0 |
| `gates/inout/roster-suggestion-accepted.spec.ts` | 4 | 0 |
| `gates/inout/segment-constraint.spec.ts` | 4 | 0 |
| `gates/inout/segment-cutover-wsf.spec.ts` | 4 | 0 |
| `gates/inout/segment-exceeds-evidence.spec.ts` | 2 | 0 |
| `gates/inout/segment-resolution.spec.ts` | 28 | 0 |
| `gates/inout/segment-schema-wsb.spec.ts` | 21 | 0 |
| `gates/inout/twenty-four-hour-review-queue.spec.ts` | 3 | 0 |
| `gates/inout/write-admissibility.spec.ts` | 5 | 0 |
| `gates/p0/queue-sla-template-v4.spec.ts` | 1 | 0 |
| `gates/p3/attendance-queue-rechecks.spec.ts` | 10 | 0 |
| `gates/p3/attribution-chain.spec.ts` | 14 | 0 |
| `gates/p3/badge-map-reprocess.spec.ts` | 11 | 0 |
| `gates/p3/daily-sheet-sign.spec.ts` | 19 | 0 |
| `gates/p3/fal-c3-manual-writes.spec.ts` | 10 | 0 |
| `gates/p3/fal-c3b-paste-money.spec.ts` | 16 | 0 |
| `gates/p3/geographic-implausibility.spec.ts` | 7 | 0 |
| `gates/p3/manual-write-rules.spec.ts` | 17 | 0 |
| `gates/p3/offline-week.spec.ts` | 1 | 0 |
| `gates/p3/outbox-adjustment-permission.spec.ts` | 8 | 0 |
| `gates/p3/over-20h-review-item-migration.spec.ts` | 1 | 0 |
| `gates/p3/pairing-rate.spec.ts` | 5 | 0 |
| `gates/p3/paste-segment-cells.spec.ts` | 9 | 0 |
| `gates/p3/person-day-alerts.spec.ts` | 2 | 0 |
| `gates/p3/punch-day-reads.spec.ts` | 12 | 0 |
| `gates/p3/queue-repair-facts.spec.ts` | 11 | 0 |
| `gates/p3/review-queue-reads.spec.ts` | 13 | 0 |
| `gates/p3/seed-idempotent.spec.ts` | 13 | 0 |
| `gates/p3/suggested-fill-12h.spec.ts` | 2 | 0 |
| `gates/p3/sync-conflict-never-lww.spec.ts` | 4 | 0 |
| `gates/p3/timesheet-imports.spec.ts` | 10 | 0 |
| `gates/p4/attendance-write-triggers-classification.spec.ts` | 10 | 0 |
| `gates/p4/classification-movers.spec.ts` | 10 | 0 |
| `operations/attendance/segment-readers.spec.ts` | 6 | 0 |
| `operations/classification-coverage/targeted-drain-abandoned-running.spec.ts` | 2 | 0 |
| `workflow/approval-routing/f-gate-readiness.spec.ts` | 8 | 0 |
| `workflow/approval-routing/g-client-final-system-preservation.spec.ts` | 6 | 0 |
| `workflow/approval-routing/p-payroll-gate.spec.ts` | 13 | 0 |
| `workflow/approval-routing/x-changes.spec.ts` | 21 | 0 |

## GitNexus impact results

The GitNexus index is the main-tree `aurora_tajwal` index and was one commit behind this sibling worktree. No HIGH/CRITICAL symbol was edited. `raiseQueueItems` was measured as CRITICAL (90 impacted symbols, five processes); it was left untouched. The narrowly scoped classification caller `writePlans` was LOW (13 impacted symbols; two direct callers, classification/run modules, no listed process).

Before the code, evidence and docs commits, `detect-changes --scope all --repo <worktree>` was attempted against this sibling worktree. The CLI rejected the path as an unindexed repository. As required, each commit used the fallback `git diff --stat` together with the impact results above; no clean graph-change result is claimed.

| Edited product symbol | Risk | Impact evidence |
|---|---|---|
| `PgQueueService.list`, `PgQueueService.get` | LOW | Exact queue read paths; the list/detail projection falls back to the linked punch attribution. |
| `LeaveTierEditor` | LOW | Create-only tier-table test id; A-7 editor path. |
| `fillCreateTiers` | LOW | Shared A-7 action helper; stable tier-row waits. |
| `createType` | UNKNOWN | Main index had no resolvable target; text search confirmed `a7.createType` call sites and its smoke case. |
| `A06Lookups.Screen`, `P07Settlements.Screen` | UNKNOWN | Main index had no exact target; route/screen text search confirmed their registrations. |
| `groupSlipLines` | LOW | Exact P-4 grouping callers; signed settlement lines now appear under earnings or other deductions by sign. |
| `runComputeInline` | LOW | Exact payroll run compute path; unfrozen component carry occurs before final-net checks. |
| `carryForwardUnfrozenSettlementComponents` | UNKNOWN | New helper absent from the main index; text search confirms its sole call from `runComputeInline`. |
| `writePlans` | LOW | Exact classification write path, direct callers `classifySingleRecord` and `processRecords`. |
| `readDailySheetGridCell` | LOW | Exact T-2 action read path; returns segment origin with clocks. |
| `a6.createLookup`, `a7.createType`, `p7.addComponent` | UNKNOWN | New/updated action symbols were absent or unresolved in the main index; text search and action smoke/call sites confirmed. |

The shared `raiseQueueItems` CRITICAL result was not waived: its generic lock/re-hit semantics remain unchanged.

## Shared actions and test IDs

Changed `a6.createLookup` to accept `sign: 1 | -1`; changed `a7.createType` / `fillCreateTiers` to accept a tier list in the create modal with stable waits; changed T-2 `readDailySheetGridCell` to return each segment’s `origin`; added `p7.addComponent`; exported `p7` and added its C16 smoke. `tools/e2e/ACTIONS.md` records the dedicated P-7 action smoke plus A-7, T-2, T-7 and T-16 Run-02 verification. Added app test IDs: `a7-create-tier-table`; A-6 `a6-create-code`, `a6-create-name`, `a6-create-name-en`, `a6-create-sign`; P-7 `p7-create-submit`, `p7-category`, `p7-sign`, `p7-amount`, `p7-target-period`, and `p7-reason`. Shared actions keep their text fallbacks.

| Smoke / action | Result |
|---|---|
| `a7.createType` | 1/1 PASS; HTTP 201 and one 0.00% tier read back (`data/b3-a7-ui-smoke.txt`) |
| `t2.readDailySheetGridCell` | 1/1 PASS; local clocks and device/typed origins (`data/b1-t2-ui-smoke.txt`) |
| T-7 E20 list | 1/1 PASS; both unfiltered and site-filtered lists include the three dates (`data/b2-t7-ui-smoke.txt`) |
| `p7.addComponent` (`p7-add`) | 1/1 PASS; HTTP 201 and P-4 readback on a fresh payroll clone (`data/p7-add-action-smoke.txt`, `data/action-smoke-p7-add.json`). |
| `a6.createLookup` + `p7.addComponent` (C16 route) | C16 −102.0000 and P-4/P-2 carry readback are in `data/b5-c16-p7.json`; a frozen-clone retry correctly returned PD-374’s 409 and is classified environment/setup. |

## Decisions

- **PD-721** records the supported C16 A-6/P-7/P-4/P-2 route, the conflict between PD-716’s EOS sentence and the PRD/FR-PAY-8, and the observed carry-over/frozen-run result. PD-716 itself is unchanged.
- Delta 1 did not amend PD-721: its row does not say “immediately preceding”; the supported recompute route remains accurate with interrupted versions skipped.
- **PD-722** records the fix rule: refresh changed classifier evidence on unresolved unauthorised-overtime items after the lock-only re-hit; keep resolved items as closed history and classifier seconds as pricing source of truth.
- **PD-723** was not needed: E20’s roster confirms 6 h on 5 Jul.

## Clones, ports and cleanup

| Clone | Source | Status |
|---|---|---|
| `tajwal_qa_r02c_e20pay` | E20 July post-payroll snapshot | Created, migrated, used for B2/B4, then dropped |
| `tajwal_qa_r02c_ocstep4c` | oc-s2 post-step-4c snapshot | Created, migrated, used for B1, then dropped |
| `tajwal_qa_r02c_phosrun` | Phosphate July computed-payroll snapshot | Created, migrated, used for C16 B5, then dropped |
| `tajwal_qa_r02c_p7smoke` | Phosphate July computed-payroll snapshot | Created, migrated, used for `p7-add` action smoke, then dropped |
| `tajwal_test_r02code` + `_w1…_w8` | shared test head template | Created for targeted API runs; root and workers dropped by `db:test-prune --apply` |
| `tajwal_test_r02code_b6` + `_w1…_w8` | shared test head template | Created for isolated B5/B6 regression runs; root and workers dropped by `db:test-prune --apply` |
| `tajwal_test_r02code_delta1` + `_w1…_w8` | shared test head template | Created for Delta 1 red/green carry-forward regression; root and workers dropped by targeted `db:test-prune --apply` |

The API/app stack was stopped after the final smoke; ports 3560 and 4733 are clear. A catalog readback found no remaining `tajwal_test_r02code%` or `tajwal_qa_r02c_%` lane clones. Only these lane-owned databases were removed; source snapshots remain untouched. The per-clone drop helper is `scripts/code-drop-clone.sh`.

## Delta 1 — review of the carry-forward change in `63d6dfc0`

The regression was in `carryForwardUnfrozenSettlementComponents` in `api/src/money/payroll/run/compute.ts`: it selected the immediately prior payment version before checking its status, so a halted v2 made v3 and later recomputes lose an unfrozen P-7 line on v1. The selector now chooses the latest prior same-period/cycle payment run with status `completed` or `frozen`, skipping other statuses. A selected frozen run (`status = 'frozen'` or `frozen = true`) remains a no-carry boundary under PD-374.

The new `settlement-components-rerun-carry.spec.ts` case was red on the old code: **1 failed / 1 passed**; v3 and v4 each had zero component lines and net `290.0000`. It is green on the fix: **2/2 passed**; v3 and v4 each carry exactly one `−102.0000` line and net `188.0000`, with fresh line IDs. Logs: `data/delta1-red-api-spec.txt` and `data/delta1-green-api-spec.txt`. `NO_COLOR=1 pnpm -C api typecheck` exited 0.

GitNexus impact for the edited helper was **UNKNOWN** because the main index did not contain it; text search confirmed its sole call from `runComputeInline` at `compute.ts:1643`. The required `detect-changes --scope all --repo <worktree>` was attempted and rejected the unindexed sibling worktree, so the pre-commit fallback was staged `git diff --stat` plus the impact result: 5 files, 210 insertions and 5 deletions. The nine-command final checklist was repeated after the final report commit; exact exit codes are listed in the final response.

## Non-PASS classification and remaining work

Expected red proofs are classified **product** and have green fixes: B2 attribution, B5 P-4 grouping/P-7 month availability/P-2 component carry, and B6 stale unresolved quantity evidence. The B5 repeat on a frozen run is **environment/setup** because PD-374 correctly refused the write. The first `p7-add` smoke invocation missed required `TAJWAL_E2E_P7_TARGET_PERIOD` and stopped before UI actions (**environment/setup**); the corrected invocation passed 1/1. The early T-7 invocation with root-prefixed `api/test/...` paths was a **harness** path mistake; the corrected relative-path run passed. The checklist table records the successful pre-doc run; the same nine commands are the final post-doc verification and their results are also listed in the final response. The docs commit hash is reported there because this file is included in that commit. The final port check confirmed 3560 and 4733 clear.
