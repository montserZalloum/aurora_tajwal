# G57 / G30 / G25 — chain and client result fragment

**Result: PASS on `tajwal_qa_gx_b2`.** At the G25 timing checkpoint, read-back confirmed one DERIVED July department (`قسم QA مشتق GX-B2`) at `الفوسفات — الشيدية`, with zero active contracts and zero July attendance records. This is the fixture state at that checkpoint, before the later D01/D02 scope-UX setup added contracts; it is not a claim about current database state. The 31 completed source July sheets were not targeted; the G30 completion and G25 timings below use this separate zero-state fixture.

## G57 — dated A-14 versions and in-flight pinning

The owning project manager U-140 saved each dated version in A-14 with a non-empty reason. Read-only audit readback found exactly one `approval_chain` create event per save, actor U-140, and matching `created_by` on the chain. The saved before/after station order, explicit station diff, and audit `before`/`after` payloads are in [the result JSON](data/gx-b2-chain-g57-g25-g30.json).

| Effective date | Change | Audit result |
|---|---|---|
| 2026-07-02 | `department_head` changed from required to optional | 1 event; U-140; reason present |
| 2026-07-03 | Order changed to `site_supervisor → hr → department_head → external_client_rep` | 1 event; U-140; reason present |
| 2026-07-04 | Original order restored as an intermediate control; `department_head` remains optional | 1 event; U-140; reason present |
| 2026-07-05 | Original order restored with all four stations required | 1 event; U-140; reason present |

The July 1 sheet was already in flight before the first fork. Its instance hash `35388dc2d67c716d`, original chain hash `a6f70e8f0b08c574`, `at_station` state, `department_head` station, and `current_station_since` timestamp remained unchanged after the July 2 and July 3 forks. New July 2 and July 3 sheets resolved to their respective dated chains. The July 3 sheet remains pending at HR for the scope UX work.

The missing-reason test found A-14 Save disabled in the UI and the authorized direct write refused with HTTP 422, code `ValidationFailed`, field `reason`. The earlier post-close screenshot is superseded because it did not capture the disabled Save state. The registered `a14-missing-reason` smoke passed at 18:58 UTC with an unchanged chain digest. The corrected checkpoint and result are: [dialog screenshot](screenshots/a14-missing-reason-dialog.png) and [smoke JSON](data/a14-missing-reason-smoke.json). SQL audit evidence for the four saved versions is in [July 2](sql/1791899811570-gx-b2-fork-audit-readback.txt), [July 3](sql/1791899817218-gx-b2-fork-audit-readback.txt), [July 4](sql/1791899818784-gx-b2-fork-audit-readback.txt), and [July 5](sql/1791899820522-gx-b2-fork-audit-readback.txt).

## G30 — linked client approval and same-document refresh

The July 2 derived sheet was signed through the optional-station route, approved by HR, and then approved by the linked external client representative. The client approval returned HTTP 200 in 1,429.94 ms. C-1 showed the completed card in the same URL and document time origin after the mutation, with zero approve/reject controls. Fresh daily C-1 and monthly C-2 reads captured at `2026-10-13T13:56:56.005Z` and `2026-10-13T13:56:57.139Z` showed the same completed sheet key hash `4b46f36566bc84c1`, with no decision controls. The [completed-in-place screenshot](screenshots/gx-b2-g30-completed-in-place-no-controls.png) and [pending-state screenshot](screenshots/gx-b2-g30-client-pending-july02.png) show the transition. The precise response and read timestamps are in the result JSON.

## G25 — readiness and sign wall times

These are measured UI-action wall times for five distinct days on the zero-contract, zero-attendance department at the G25 timing checkpoint, before later D01/D02 scope-UX setup added contracts. Every readiness result was ready with zero blockers; every sign/send returned HTTP 200. July 1 is excluded because its original sign timing was not retained; no timing was reconstructed or invented.

| Sheet date | Readiness (ms) | Sign/send (ms) | Result |
|---|---:|---:|---|
| 2026-07-02 | 673.22 | 1123.57 | ready; 0 blockers; HTTP 200 |
| 2026-07-03 | 681.89 | 1084.78 | ready; 0 blockers; HTTP 200 |
| 2026-07-04 | 669.69 | 1125.05 | ready; 0 blockers; HTTP 200 |
| 2026-07-05 | 722.22 | 1120.92 | ready; 0 blockers; HTTP 200 |
| 2026-07-06 | 664.30 | 1123.83 | ready; 0 blockers; HTTP 200 |

The required original four-station route was restored effective July 5 before the July 5 and July 6 sheets were signed; both new instances pinned at `department_head`.

## Actions, verification, and limits

The action-by-action verification record is in the [GX-B2 chain actions ledger](data/gx-b2-chain-actions-ledger.md). Actions used or extended for this run:

- `a14.forkWithChange` now accepts a requested station order or removal of an intermediate station while preserving the required reason. `a14.probeForkWithoutReason` checks the disabled UI save and reason-validation refusal.
- `t2.readDailySheetReadiness` and `t2.signAndSend` accept optional `allowEmpty: true` in the business input. Existing callers keep the default non-empty-row wait.
- `c1.approveSheet` records page URL and document time origin immediately before confirmation. `c1.assertCompletedInPlace` checks the actual post-mutation same-document completion state and returns the rendered sheet key for caller-side hashing.

The pre-edit GitNexus check flagged `selectDailySheet` HIGH (15 direct / 25 total) across `runApprovalRoutingSmoke`, `runFixRetestActionSmoke`, and `runOcS2ActionSmoke`; the change adds only an explicit empty-state path and preserves the normal row wait. Earlier selected-symbol checks on the worktree index found `a9.forkRuleSet`, `a10.fillAndSave`, `c1.assertCompletedInPlace`, and `t2.readDailySheetReadiness` report LOW impact. `a14.probeForkWithoutReason` and the exact `tools/e2e/actions/smoke.ts` file report UNKNOWN because their indexed caller sets are unresolved; text search confirms the A-14 probe's chain-runner and smoke callers and the smoke package command/token dispatcher. These UNKNOWN results are not treated as low risk. This report-only update changes no action code. No product code, API route, SQL mutation, role grant, or source cohort change was made.

Validation completed: `pnpm -C tools/e2e typecheck` and strict TypeScript checking of the case runner pass. The live G57/G30/G25 journey exercised the updated actions and recorded screenshots, JSON readback, and audit SQL output. The registered read-only `gx-b2-chain-readback` smoke was run against the guarded `tajwal_qa_gx_b2` fixture; its result JSON is linked below. The focused `a14-missing-reason` smoke passed after scope-UX released the main UI. It verified the current chain, disabled Save, reason-validation 422, unchanged chain digest, and dialog-only screenshot. The old legacy A-14 smoke creates/edits a separate CL-06 fixture, so do not run it against qb2. DB/UI ownership was released before the scope-UX work.

An earlier optional department-override attempt failed with `SELECTOR_NOT_FOUND` and created no override; the route did not require an override. This is recorded as a harness retry in `journey-log.md`, not as a product defect or a failed G57/G30/G25 case.

Parent live smoke verification: `pnpm -C tools/e2e actions:smoke -- --only gx-b2-chain-readback` passed against the guarded fixture at 14:09 UTC: UI and API reason refusal, locked July 6 readiness, completed daily/monthly projection, and the same rendered key. [Smoke result](data/gx-b2-chain-readback-smoke.json). The console log is private run output and is not linked as shared evidence. The final cropped A-14 checkpoint and focused smoke result passed as noted above.

The first read-back smoke failed as **harness** because the readiness action assumed a sign control on a correctly locked sheet. The shared action now accepts the absent control only when the selected sheet displays «مقفل»; an editable sheet still requires it. Exact pre-edit impact on `tools/e2e/actions/t2.ts:readDailySheetReadiness` is LOW, four indexed callers (`runFixRetestActionSmoke`, `runOcS2ActionSmoke`, `assertDailySheetSignRefused`, `probeReadinessResolutionLinks`) and two smoke processes, with the 62-commit stale-index limitation and current source references checked. Typecheck and the same live read-back smoke pass after the harness correction.
