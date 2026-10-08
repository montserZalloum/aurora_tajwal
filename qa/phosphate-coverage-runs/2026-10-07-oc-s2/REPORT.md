# Lane oc-s2 — returned-sheet actions and S2 live run

Build under test: `a455ba4c7096a43d8453d18f67688a475507f8ea` (`issues/oc-s2`, base `a455ba4c`). The pristine `tajwal_qa_oc_s2_start` database was not modified. Live testing used `tajwal_qa_oc_s2` on API/app ports 3530/4703; both processes were stopped for snapshot creation and remained stopped, with both ports clear.

## Result

**Final S2 verdict: PASS for the requested workflow and edited-cell lock.** Part A build gates and the T-2 out-of-roster action smoke passed. The T-16 returned-segment action smoke passed on a permitted mixed-origin target: U-133 added E12's non-overlapping 19:00–20:00 typed segment while preserving device evidence. SQL confirmed the segment, correction audit row, and 50,820 payable seconds (14.1 displayed hours). U-133 resubmitted, U-171b approved client-final, and the single post-final write probe on the edited E12 cell returned `409 DailySheetImmutable`. Snapshot `tajwal_qa_oc_s2_after_step4c` preserves the completed result.

The T-16 page displayed UTC clock text three hours earlier than the stored Asia/Amman interval; this is a separate Medium product finding. The prior device-only edit refusal is now a Low UX observation under R7/PD-256, not a product defect. The T-2 zero-height grid finding remains a High product UX finding.

The earlier finding “HR return owner cannot access T-2” is **refuted as a product defect** and reclassified as **Harness / expectation**. The designed path for a returned internal holder is T-16 under PD-654. PD-684 only makes T-2 consistent for a returned holder who also has T-2 access; HR does not need T-2 for this edit.

## Build and gates

| Command | Result |
|---|---|
| `pnpm -C api build` | PASS |
| `pnpm -C app build` | PASS; Vite emitted its existing large-chunk advisory |
| `pnpm -C tools/e2e typecheck` | PASS |
| `pnpm -C app typecheck` | PASS |
| `NO_COLOR=1 pnpm -C api typecheck` | PASS |
| `pnpm exec tsc -b` | PASS |
| `npx tsc -p api/tsconfig.build.json --noEmit` | PASS |

The initial build preflight lacked built workspace packages. Root `pnpm exec tsc -b` completed successfully; API and app builds then passed. [Build evidence](data/api-build.json).

GitNexus impact for `editOnReturn` was LOW with one direct caller (`runApprovalRoutingSmoke`). The new `readReturnedSegments` symbol was absent from the base index, so its impact result was UNKNOWN; a text caller search found four direct call sites, including smoke and the S2 scenario. `tools/e2e/actions/t7.ts` was not edited.

## Part A — shared actions

- `tools/e2e/actions/t1.ts`: T-2 out-of-roster matching accepts worker name/job number or person ID, preserves the legacy alias input, and applies NFKC/bidi normalization. It uses the stable `t2-row`, scrolls the row into view, and has a real keyboard fallback when the 0 px grid intercepts the pointer.
- `app/src/pages/attendance/T02DailySheet.tsx`: added `data-person-id` to `t2-row`; no product logic changed.
- `tools/e2e/actions/t2.ts`: retained `editReturnedCellSegments` only as an alternate for a returned internal holder who also has T-2 access. U-133/HR uses T-16.
- `tools/e2e/actions/t16.ts`: `editReturnedSegments` now drives the returned-sheet segment editor with the complete in/out clocks, next-day flags, correction reason and note. `readReturnedSegments` reads the editor values without saving. `editOnReturn` remains a compatibility alias to the segment action; it no longer edits decimal hours.
- `tools/e2e/actions/smoke-approval-routing.ts`, `tools/e2e/actions/smoke.ts`, `tools/e2e/actions/smoke-oc-s2.ts`, and `tools/e2e/ACTIONS.md`: updated smoke caller, added T-16 smoke token and catalogue details.

| Smoke token | Verdict | Evidence |
|---|---|---|
| `t2-out-of-roster` | PASS — HTTP 200; accepted marker appeared and E12 blocker cleared | [Smoke JSON](data/action-smoke-t2-out-of-roster.json) |
| `t16-returned-segment-edit` | PASS — U-133 added a typed segment beside untouched E12 device evidence, HTTP 200; SQL readback matched. The T-16 display clock offset is separately reported as a product finding. | [Smoke JSON](data/action-smoke-t16-returned-segment-edit.json), [mixed-origin screenshot](screenshots/s2-t16-returned-mixed-origin-after-edit.png) |

The T-16 smoke initially exposed a harness selector collision: two `dialog-cancel` controls matched. The shared action now scopes to the last cancel control; the smoke then passed on the permitted mixed-origin target.

## Part B — S2 live

| Step | Verdict / class | Result and root cause | Evidence |
|---|---|---|---|
| 1. Jul 29 readiness, resolvers, sign/send | PASS | U-121 accepted E12 using the fixed shared action, resolved linked E25 overtime via the existing T-7 action (HTTP 201), reached clean readiness, then signed/sent (HTTP 200). | [Step 1 JSON](data/s2-step1-ready-and-send.json), [pre-send screenshot](screenshots/s2-ready-before-send.png), [step 1 snapshot](data/step1-ready-and-sent-snapshot.json) |
| 2. Internal chain and U-171b C-1 return | PASS | U-112 approved department-head → HR (200); U-133 approved HR → client (200); U-171b returned the sheet in C-1 with `RC-W1` (200). The returned owner/inbox was U-133 at HR. | [Route and return JSON](data/s2-return-to-client-and-return.json), [approval readback](data/s2-approval-action-readback.json), [HR inbox](data/s2-owner-inbox-before.json), [returned-sheet screenshot](screenshots/s2-client-returned-t16.png) |
| 3. Returned segment edit on T-16 | PASS — permitted mixed-origin correction; separate product clock-display finding | Before routing, read-only SQL showed all six July 29 workers had only device-origin segments. E12 was selected with a non-overlapping 19:00–20:00 typed plan outside its 05:31–18:38 device segment. After the C-1 return, U-133 used `t16.editReturnedSegments` with `RC-01` and a reason note. The action returned HTTP 200. SQL readback confirmed the new `supervisor_typed` segment, untouched device evidence, no typed segment to supersede, one U-133 audit row, and 50,820 payable seconds (14.1167 hours). The T-16 editor displayed 16:00–17:00 and the device row 02:31–15:38, three hours earlier than the Asia/Amman values; the separate Medium product finding is detailed below. | [Pre-route target selection](data/s2-target-selection.json), [smoke result](data/action-smoke-t16-returned-segment-edit.json), [segment/audit/hours and final probe](data/s2-step4c-finalize-probe.json), [T-16 screenshot](screenshots/s2-t16-returned-mixed-origin-after-edit.png) |
| 4. Resubmit, client-final, edited-cell immutable probe | PASS | U-133 resubmitted through T-16 (HTTP 200); U-171b gave client-final approval (HTTP 200). T-2 read the edited E12 cell locked with both segments and 14.1 hours. U-121 made exactly one post-final write probe on that edited cell; it returned HTTP 409 `DailySheetImmutable`. | [Step 4c result](data/s2-step4c-finalize-probe.json), [client-final screenshot](screenshots/s2-step4c-client-final.png), [T-2 lock screenshot](screenshots/s2-step4c-t2-final-lock.png), [after-step4c snapshot](data/step4c-client-final-and-edited-cell-immutable-snapshot.json) |

The Jul 2 immutable probes from R4 were not repeated. The only post-final write probe in this rerun is the one described above.

## Harness / expectation finding

The old “HR return owner cannot access T-2” finding is withdrawn as a product finding. It expected the wrong surface: returned internal holders edit on T-16 under PD-654 (`mayEditReturnedSheet`); the T-16 screen renders the returned worker segment editor with a correction-reason picker. PD-684 only aligns the T-2 grid for holders who also have T-2 access. U-133/HR correctly had the returned sheet in the T-16 inbox; T-2 access was not required. The original diagnostic JSON/screenshot are retained as history, not defect evidence: [original finding record](data/s2-t2-returned-access-finding.json), [diagnostic](screenshots/s2-returned-station-t2-U-133.png).

## Product findings

### High — T-2 grid has zero usable height with seven readiness blockers

At 1440×900, the readiness panel measured 800 px and the grid scroller measured 0 px high despite 1,313 px of table content. Scrolling did not restore the grid. The card header/body/footer intercepted the out-of-roster pointer click; the shared action completed via real keyboard activation. Impact: preparers cannot use the grid for attendance review or manual-entry work while the blocker panel is expanded. Reproduced as U-121 on Jul 1 with seven blockers. Evidence: [layout measurement](data/s2-layout-measurement.json), [initial view](screenshots/s2-readiness-1440x900.png), [scroll attempt](screenshots/s2-readiness-grid-1440x900.png), [full trace](traces/s2-readiness-layout-repro.zip). Source layout: `T02DailySheet.tsx` readiness callout `shrink-0` and grid Card `flex-1 min-h-0`. Product logic was not changed.

### Low — T-16 editor affordance on device-only rows (UX observation, not a defect)

On a device-only row, U-133 can open the T-16 segment editor, but saving a correction that touches device evidence returns 409 `DeviceSegmentExists` and directs the user to T-6. R7/PD-256 makes that refusal correct: superseding device evidence is a T-6 act, while T-16 corrects typed segments and may add a non-overlapping typed segment beside device evidence. The editor affordance could explain this before save. No product defect is filed. Evidence: [device-only refusal history](data/s2-step4b-finalize-probe.json), [device-only screenshot](screenshots/s2-t16-returned-device-segment-refusal.png).

### Medium — T-16 returned editor displays UTC clocks as Amman clocks

Expected: the T-16 returned detail and segment editor show segment clocks in Asia/Amman. Actual: after U-133 entered 19:00–20:00 in the T-16 editor, SQL confirmed the stored interval as 19:00–20:00 Asia/Amman, but the returned row/editor displayed 16:00–17:00; the device row likewise displayed 02:31–15:38 instead of 05:31–18:38. The payable hours remained correct at 50,820 seconds / 14.1 displayed hours. Impact: HR may approve or re-edit times shifted by three hours. Reproduced by U-133 on the returned July 29 sheet. Root cause: `loadEffectiveSegmentsForLegalEntity` converts database instants with `toISOString()` (UTC `Z`) in `api/src/operations/attendance/segments/effective-segments.ts:161-162`, while `ammanClockOf` slices the ISO hour/minute without timezone conversion in `app/src/pages/attendance/segment-rows.ts:61-63`; the T-16 page uses that formatter in `app/src/pages/attendance/T16ApprovalInbox.tsx:75`. Product logic was not changed in this QA lane. Evidence: [editor readback, SQL, audit and hours](data/s2-step4c-finalize-probe.json), [T-16 screenshot](screenshots/s2-t16-returned-mixed-origin-after-edit.png).

## Data, password source, snapshots, and stack

The clone was migrated explicitly with `DATABASE_URL` targeting `tajwal_qa_oc_s2`. The clone initially had no active P6 workflow reasons; the narrow idempotent loader added `RC-W1`…`RC-W7` without running full `db:seed` or resetting approval state. [Reason seed readback](data/s2-workflow-reason-seed.json).

Password-source note: the initial `qa-env-oc-s2.sh` set the invited password to `SEED_DEFAULT_PASSWORD`, causing two rejected U-112 staff logins. The correction keeps the staff seed password for staff and uses the invited password separately only for U-171b. No passwords or hashes were recorded. Verification shows U-112 and U-133 verify with the staff seed password and U-171b with the invited password; all have zero failed logins and no lock. [Verification](data/s2-password-source-verification.json).

The QA DB was recreated from `tajwal_qa_oc_s2_after_step1` before the final replay. The existing `tajwal_qa_oc_s2_after_step4`, previous `tajwal_qa_oc_s2_after_step4b`, `tajwal_qa_oc_s2_after_step1`, and pristine `tajwal_qa_oc_s2_start` were retained. The narrow workflow-reason loader was rerun because the restored step-1 clone had no active RC-W1…RC-W7 rows; the first route attempt stopped before any UI action. New snapshot `tajwal_qa_oc_s2_after_step4c` was created after client-final and the one edited-cell immutable probe. The API and app were stopped before snapshotting per the snapshot utility; both ports 3530 and 4703 remain clear.

The initial T-1 staging attempt waited for an edit popover on the already signed/sent cell and timed out before any write. The following read-only target-selection pass confirmed the cell was locked; the correct returned correction route was T-16. This is Harness / expectation, not a product defect. [Initial attempt](data/s2-target-preparation.json), [successful pre-route selection](data/s2-target-selection.json).

## Lane metrics

| Lane | Model | Wall | Commands / failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots / traces / data) | Cases | Commands/case | Harness / product |
|---|---|---|---|---|---:|---:|---|---:|---|---|
| oc-s2 | gpt-6-luna/max (requested) | unavailable | 0* / 0* | 10 (+0) | 53 | 20** + T-16 smoke | 15 / 1 / 15 | 1 | 0* | harness: selector collision resolved; signed T-1 staging attempt reclassified expectation; missing workflow reasons seeded narrowly; password-source setup corrected. Product: High T-2 zero-height grid; Medium T-16 clock offset. Low device-only editor affordance is an observation, not a defect. |

Metrics command: `node tools/e2e/bench/lane-metrics.mjs --lane <run>/scripts --run <run> --prefix s2 --cases 1 --json`. The run was driven interactively without relay command events. An explicit empty `scripts/events.jsonl` let the metrics script report static counts; event-derived command/failure/cmds-per-case zeros are **not total work**. Wall/model telemetry is unavailable; the model/effort above is from the lane instruction. The 53 selector call sites are static matches for `getByTestId`, `getByRole`, `getByText`, `locator`, and `getByLabel` in scenario scripts; business mutations use shared actions except the one explicitly named post-final refusal probe. `**` The metric script saw 20 shared action names in the scenario scripts; the separate T-16 returned-segment smoke also drove the new action. Full metrics output: [lane metrics JSON](data/lane-metrics-s2.json).

## Fix — T-2 zero-height grid (8 Oct 2026)

Fixed in `app/src/pages/attendance/T02DailySheet.tsx`: the readiness blocker list scrolls inside a capped box (`max-h-48`), and the grid card keeps a 360 px minimum height so the workspace scrolls instead of collapsing the grid. Re-measured with the same script (`scripts/s2-layout-measurement-after-fix.ts`) on `tajwal_qa_oc_s2`, U-121, 1 Jul, seven blockers, 1440×900: readiness panel 800 → 260 px, grid scroller 0 → 272 px. Evidence: [after-fix measurement](data/s2-layout-measurement-after-fix.json), [screenshot](screenshots/s2-readiness-grid-1440x900-after-fix.png).
