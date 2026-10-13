# gx-qb2 delta 3 — integration merge and shared-action reconciliation

Merged `issues/gx-integration` at `02d04f2d` into `qa/gx-verify-b2` from `05c9a966`. Both branches’ capabilities are retained. This is merge validation only: no new business cases, payroll computations or product fixes were added.

## Conflicts and resolutions

| Conflict | Resolution |
|---|---|
| `tools/e2e/actions/a9.ts` | Kept integration’s detail-header fork control and Arabic fallback, with qb2’s optional exact-version row key. Existing preview-reason and activation/dry-run APIs remain. |
| `tools/e2e/actions/a10.ts` | Integration API is canonical: `targeting.conditions` replaces a flat AND group, `targeting.appendConditions` appends, and legacy single-condition fields remain inside `targeting`. Site/type conjunctions, boolean/select/numeric parameters, null-as-blank, object-array tables and Arabic fallbacks are preserved in one implementation. |
| `tools/e2e/actions/smoke-a10-targeting.ts` (add/add) | One exported runner and one dispatcher invocation. Combines ordered site/type UI+SQL create/edit checks, four-decimal `1.2345` parameters, enabled true→false and `1.5000` replacement, stable identity, and archive-only cleanup. Honors the integration’s paired draft/site fixture variables, with qb2 fallback selection and explicit QA DB guard. |
| `tools/e2e/actions/e2.ts` | Kept `readHireDate` plus qb2 aggregate-only `readPersonFile` and fictional-only `setDisplayName`; reasoned existing writes remain. |
| `tools/e2e/actions/e3.ts` | Kept integration’s exact rendered version/code hint matching and both `inspectCreateContractForm`/`inspectFirstDayCorrectionMode` actions. qb2 fallback applies only to one exact label-only option; mismatched rendered hints fail closed. Existing contract/allowance/work-package actions remain. |
| `tools/e2e/actions/e7.ts` | Kept integration `nameAr` preservation on draft creation/submission and qb2 fresh/stored/resumed/no-document OCR settlement/read-back. One submit implementation. |
| `tools/e2e/actions/r5.ts` | One chooser preserves exact pattern IDs, period/base-code fallback, ambiguity refusal, and exact IDs on assignment/split. |
| `tools/e2e/actions/t2.ts` | One selector combines integration exact-first unique department matching with normal row waits and explicit `allowEmpty`. Readiness/sign/no-holder warnings preserve route-before-send handling and locked-sheet behavior. |
| `tools/e2e/actions/smoke.ts` | Union of both dispatchers and fixture exclusions. All 35 direct comparison tokens remain with no duplicate dispatch; approval16, fix-retest17, and oc-s2 2 sets equal their source unions. |
| `tools/e2e/actions/smoke-fix-retest.ts` | Union of all 17 token types/cases, actor mappings, and AMCO/Tadamon fixture namespaces; qb2 T7 waiter/deep-link cases remain. |
| `tools/e2e/ACTIONS.md` | 58 catalogue rows, no duplicated module row or lost listed action. Both branches’ capability and verification notes are retained; canonical A10 API and actual prior qb2 A13/A18 smoke evidence are stated. |
| `qa/QA-PERFORMANCE-BENCHMARK.md` | Both added sections concatenated. Static comparison confirms every table row from both sides remains unchanged. |

Public action export unions were checked for A9/E2/E3/E7/R5/T2 and fix-retest. Existing qb2 run callers already use the canonical targeting-local conditions with explicit operators and optional IDs; no caller signature rewrite was required. Auto-merged C1/P2/T7/action-index changes were retained and compile successfully.

## Requested validation

| Check | Result |
|---|---|
| `pnpm -C packages/contracts build` | PASS |
| `pnpm -C packages/seed-data build` | PASS |
| `pnpm -C tools/e2e typecheck` | PASS |
| Root `pnpm exec tsc -b` | PASS |
| `pnpm -C api typecheck` | PASS |
| API SWC build and app Vite build for current live smoke runtime | PASS |
| `a10-targeting` | PASS — live, U104; Phosphate site + type, create/edit UI+SQL, parameters and archive cleanup |
| `a9-fork` | PASS — live, U104; distinct draft, source stays active, same rule count and zero copied-rule differences |
| `a9-fork-id` | PASS — existing synthetic exact-version DOM fixture |
| `t2-read-empty` | PASS — existing synthetic DOM fixture |
| `e2-display-name` | PASS — existing synthetic DOM fixture |
| `e7-ocr-settlement` | PASS — existing delayed/stored/resumed OCR DOM fixture |
| `r5-pattern-period-fallback` | PASS — existing period/base/exact-ID DOM fixture |

Commands were the existing `pnpm -C tools/e2e actions:smoke -- --only <token>` entrypoints. Live work used only `tajwal_qa_gx_b2`, API3622/app4622, and owning U104. The existing clone was explicitly migrated through `1282_client_final_classification_coverage`; snapshots and other databases were untouched. A9 left an unactivated draft; A10 archived only its created test rule. Both PID/worktree/database/port-verified services are stopped and auth caches/PID files removed. Raw live logs, screenshots and internal-ID SQL/readback remain private/ignored. Sanitized summaries are in `data/merge-validation.json` and `data/a9-fork-summary.json`.

The first harness/root typechecks failed because two integration E3 inspectors were omitted and an A10 assertion helper narrowed later fresh boolean readbacks. Class: **harness**. The inspectors were restored and the runtime check helper no longer narrows state; final specified checks and all seven smoke invocations pass. No failure was filed as a product defect.

## Graph review and limits

Used the own-worktree GitNexus index, refreshed before editing and again after resolution. **HIGH pre-edit warning:** T2 selector has16 direct/28 total callers across approval-routing, fix-retest and oc-s2 flows. Its normal and explicit-empty paths remain together; this HIGH warning is retained. Other core merged helpers were LOW. Smoke entrypoints and new integration inspectors were UNKNOWN/not indexed; their registry/source callers were corroborated, never treated as unused or low-risk zero. No full API suite or unrelated client smoke was run; validation is limited to the requested builds/typechecks/smokes. Native Luna/max workers reconciled conflict groups; root reviewed and ran the checks. No `result.json` was written.

Root ran lane metrics against the r3 out-dir and seven smoke invocations. At capture, the real ongoing parent event stream recorded69 commands,6 non-zero exits and1 script rerun (10 commands/invocation, partial). Native-child coverage and complete totals are not guaranteed; model/wall remain unavailable because no finished relay result exists. Prefix/static action counters miss registry-invoked actions and shell wrappers and are not zero-action claims. No relay event/result file was written by us to simulate telemetry.

Final `detect_changes(scope=all)` returned794 changed symbols (all794 listed),38 affected flows and2589 changed files, with neither partial nor truncated results. Full-merge risk is **CRITICAL** and is not waived by the smoke passes. Context review confirms the shared T2 callers and C01/C02 client-approval callers; roster recheck references remain a lower bound because of callback registration. The refreshed working-tree index contains the resolved code even though cached index/head metadata reports three commits behind. Summary and affected flow names: `data/graph-review.json`.

Whole-merge `git diff --cached --check` reports whitespace in20 inherited integration evidence files (CRLF CSVs, PDF cross-reference spacing and existing report formatting). Every flagged file is byte-identical to `MERGE_HEAD`; those artifacts are preserved. The conflict resolutions and new r3 artifacts pass the scoped whitespace check. Class: **harness** formatting limitation, no product change.

Merge commit is supplied in the delivery message and the out-dir report. No push.
