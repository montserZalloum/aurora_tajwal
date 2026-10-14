# gx-qa-a — Phosphate July 2026 operational verification

Build under test: `f7dabc26` on `qa/gx-verify`; schema head **1280**. API **3620**, app **4620**. Main QA database: `tajwal_qa_gx_a`. Product logic was not changed. This report records tested behavior separately from missing source inputs and invalid fixtures.

## Coverage and verdicts

| Check | Verdict | Class of non-PASS | Actual outcome / evidence |
|---|---|---|---|
| G-13 / PD-711, T-7 | PASS | — | Real E04 over-20 spans have person/work date; July 2 resolved in T-7. All 11 real July spans subsequently acknowledged through U-140, HTTP 201. [Queue inspection](data/initial-t7-queue-inspection.json), [all-span decisions](data/g13-over20-t7-resolutions.json). |
| G-13 / PD-708, T-6 replacement | PASS, derived workflow scope | — | E04 July 9 replacement HTTP 200 superseded the original pair and resolved the over-20 item. A newly evaluated overtime item needed its separate allowed T-7 decision; readiness then became true. [Replacement](data/g13-t6-jul9-replacement.json), [final readiness](data/g13-readiness-after-final-ot.json). |
| G-18 / PD-723 | FAIL for required PERSON filter; stored projection PASS | product | All three E20 residues carry the punch identity and dated-contract department after UI badge mapping, but T-7 has no PERSON filter. [Independent oracle](data/gx-a-g18-parent-oracle.json), [visible queue](data/initial-t7-queue-inspection.json). |
| G-03 / PD-684, returned HR with T-2 access | BLOCKED | environment/setup | The attempted additive T-2 role/scope expired at the start of October 13. Its setup also used U-152, whose actual role is super-admin; that fixture is rejected as compliant verification. No authorized ordinary grant owner is available. [Role validity](data/gx-a-g03-parent-role-validity.json), [attempt history](data/g03-dual-flow.json). |
| G-03 / PD-654, returned HR without T-2 | PASS, derived route | — | U-133 held the internal return, edited a non-overlapping typed segment through T-16 and resubmitted, both HTTP 200; original device clocks stayed intact. [Supported edit](data/g03-no-t2-supported-edit.json), [role/read-back](sql/g03-no-t2-role-readback.txt). |
| Former G-24 no-holder steps 1–5 / PD-714 | BLOCKED pending required base | environment/setup | The requested fully approved month snapshot does not yet exist. No substitute snapshot has been labelled sheets-ready. Step-by-step status below. |
| Whole month / G-25 timing context | BLOCKED for full-month readiness; timing PASS for observed signs | environment/source inputs | Every July date was read; 22 source-ready dates are signed with completed approval instances. Nine dates need source decisions. [Final readiness](data/july-readiness-timed-final.json), [completion SQL](data/gx-a-client-approvals-sql.json). [Census](data/july-readiness-census.json), [workflow](data/july-sheet-workflow.json), [sign timings](data/july-sign-timings.json). |

The five requested business cases remain in scope; blocked prerequisites are recorded, not counted as passing tests.

## World, import and source fidelity

The Run-02 preparation snapshot was cloned into the lane-owned database and migrated to head 1280. The original preparation snapshot was not modified. The real July workbook was imported through existing product UI actions in the Run-01 order: Restaurant 230 rows, Karaj 118 rows; two batches reported 348 source rows, 347 inserted events and zero quarantined rows. Ten badge sighting groups across eight aliases were mapped through E-4 as HR U-133. [Import manifest](snapshots/tajwal_qa_gx_a_snap_imported.json), [badge mapping state](data/badge-mappings.json).

The first G-13 T-6 fixture shortened an 84,900-second observed interval to the workbook's typed 11 hours. PREP §4/F-11 and PD-697 do **not** authorize treating those typed hours as a source correction. That state was isolated as `tajwal_qa_gx_a_g13_derived`; main was recreated from the unchanged imported snapshot. The T-6 result proves replacement/queue/readiness behavior only. It is not evidence that the corrected clocks are true. The original pair remains as superseded history in the derived clone; its omission from T-6's active-only list is expected. The main database preserves all original punch and pair timestamps/durations. [Restoration manifest](snapshots/tajwal_qa_gx_a-restored-from-imported.json), [source comparison](data/source-time-comparison.json).

No synthetic missing OUT or typed-hours correction was used to force main readiness. Readiness decisions were item-specific reviewer acknowledgments/acceptances through owning roles: 123 unauthorized-overtime items, 11 over-20 spans, three over-24 findings and 12 out-of-roster acceptances. Source seconds were retained.

## Case procedures and independent expectations

### G-13

1. U-140 opened T-7 and inspected the real E04 over-20 queue rows. PD-711 requires `evidence.entry_date` to follow the pair's work date and person to follow learned identity. July 2 was visibly attributed to E04 with the work date.
2. U-140 resolved that item using the offered `acknowledged` decision. SQL verified `resolved/acknowledged`. On restored main, all 11 exact real July items were acknowledged with HTTP 201.
3. In the separately retained derived fixture, U-140 used T-6 replacement on E04 July 9. PD-708 expects the original pair to be superseded and its over-20 blocker to clear. SQL verified both; replacement HTTP 200.
4. Readiness immediately after replacement contained one newly evaluated unauthorized-overtime item. Its separately allowed `accepted_unauthorised` decision returned 201, then U-121 read `ready=true`, no blockers. This is not claimed as automatic clearance of unrelated review items.

### G-18

1. Real E20 unpaired punches dated July 10, 12 and 23 were displayed in T-7 with the person after the E-4 badge mapping.
2. The three queue rows predated the mapping and were still unresolved. The independent SQL oracle derives the single department from contracts effective at the punch date/site, with `effective_to` exclusive; it does not call the product projection function. Stored person, department and work date match for all three rows.
3. This exercises existing-row **NULL-to-known** identity learning through the actual UI mapping. Known-to-known reassignment was not exercised and is not claimed.
4. The requested PERSON-filter step cannot be performed: the current T-7 UI exposes site, assignee, overdue, kind and blocking controls, with no person control/query parameter. PD-723 storage projection passes; the required filter assertion fails as product behavior.

### G-03

The real out-of-roster E18 July 6 cell was used in isolated clones. A derived A-14 ordering placed HR before the department-head station, allowing an internal approver to return to HR; main's original chain was not changed.

For the no-T-2 variant, ordinary project manager U-140 configured the clone. U-121 signed/sent, U-133 approved from HR, and U-112 returned to HR, each HTTP 200. U-133 had an active HR grant and no T-2 manage permission. T-16 allowed addition of a typed 18:00–18:01 segment, preserving the 05:53–17:58 device interval, then resubmission HTTP 200. PD-654 defines this owning returned-holder route. A first attempt to alter device evidence was correctly refused with 409 `DeviceSegmentExists`; that was a harness input correction, not a product gap.

The dual-access fixture's first five transitions succeeded, but its PM role and department scope ended on October 13, an exclusive end date. Its T-2 read timeout was consequently an invalid setup, not a PD-684 failure. Early fixture grants and A-14 configuration used U-152; independent inspection identified that account as `super_admin`. Those setup results are explicitly excluded from compliant operational verification. The no-T-2 fixture was rebuilt through U-140. Finishing the exact HR-plus-T-2 variant requires a compliant preconfigured holder or an explicit narrow setup exception; neither has been supplied. No SQL authorization bypass was used.

### No-holder client station — exact PREP steps

The user's prerequisite is a disposable `tajwal_qa_gx_a_noholder` clone of the fully approved sheets-ready state. That prerequisite remains unavailable; no mutation was made to main's original U-171b link for this case.

| PREP step | Expected under PD-714 | Status | Class |
|---|---|---|---|
| 1. A-18 offboard U-171b; A-14 marks unstaffed, still saves | Warning, configuration save permitted | BLOCKED by required clone prerequisite | environment/setup |
| 2. T-2 page/send and T-16 ahead-station warnings; routing permitted | Warn, allow sign/send/forward | BLOCKED by required clone prerequisite | environment/setup |
| 3. Wait at client station; P-2 `unapproved_days`; billing `ApprovalChainIncomplete` | No silent bypass or completion | BLOCKED by required clone prerequisite | environment/setup |
| 4. Fresh U-171c invite/accept; C-1 actionable, approval completes unchanged chain | Fresh eligibility read, no retroactive arrival notice required | BLOCKED by required clone prerequisite; new-account credential source is available | environment/setup |
| 5. Optional second waiting sheet, live role edit and audit row | New eligible role can act; station update audited | BLOCKED by required clone prerequisite | environment/setup |

The separate A-18 same-day failure below does not establish a failure of these exact steps and is not reported as G-24.

## New gap candidates

| Candidate | Trigger / expected | Actual / impact | Evidence |
|---|---|---|---|
| GX-A-N01 — requested T-7 PERSON filter unavailable | Find E20's three attributed residues through a PERSON filter | No person filter is rendered; operational filter check cannot be completed. Storage identity itself matches PD-723. | `app/src/pages/attendance/T07ReviewQueues.tsx`; [oracle](data/gx-a-g18-parent-oracle.json) |
| GX-A-N02 — A-18 cannot offboard a representative activated today | U-140 invites/activates a fresh QA external representative, then offboards with a reason; expect closed lifecycle and preserved audit | HTTP 500: `data_scope_valid_range`. The attempted zero-length scope interval violates `valid_from < valid_to`; transaction rolls back and account remains active. Blocks immediate lifecycle cleanup; ordinary HR-owned account deactivation succeeded as the cleanup workaround. | [clean repro](data/a18-same-day-offboard-repro.json), [read-back](data/a18-helper-postfailure-readback.json), [sanitized server error](logs/a18-offboard-api-error-sanitized.txt) |

An older-starting representative was successfully offboarded in the separate guarded shared-action smoke. The new candidate concerns the same-day scope boundary, not all A-18 offboarding. No product fix was made during this QA run.

## Shared actions and validation

| Actions | Disposition / owner | Verification |
|---|---|---|
| `t5.uploadPreview`, `confirmImport`, `readCleaningReport` | Used existing UI import actions | Two real UI imports; inserted/source counts read back |
| `e4.mapUnknownBadge` | Changed: optional badge/search/display business keys; exact unique candidate; E-4 additive test IDs and text fallback. HR U-133 | Dedicated own-clone `e4-map-badge` smoke PASS; 44 E-4 page tests PASS |
| `t7.listQueueByKind`, `openItem`, `readResolutionControls`, `resolveItem` | Used existing actions. U-140 | Exact item/alias/date review decisions and guarded SQL |
| `t6.readPunchesForPersonDay`, `replaceExistingPair` | Used existing actions. U-140 | Derived replacement HTTP 200, superseded pair and queue read-back |
| `t2.readDailySheetReadiness`, `acceptOutOfRosterViaDailySheet`, `materialiseDailySheetFromT2`, `signAndSend` | Readiness changed to distinguish a locked sheet with no sign control from an unlocked missing control; other actions reused. U-121/U-140 | [Blocked/locked smoke](data/gx-a-t2-readiness-action-smoke.json) PASS; all 31 timed reads PASS |
| `t16.openSheet`, `approve`, `reject`, `readReturnedSegments`, `editReturnedSegments`, `resubmit`; `t2` returned-cell actions | Existing library; U-112/U-133 | T-16 supported edit/resubmit PASS; exact dual T-2 variant remains blocked |
| `a14.openClientChain`, `editStationInPlace`; `a13` grant/read actions | Existing library, fixture provenance recorded | U-140 no-T-2 chain PASS; early U-152 dual setup invalidated |
| `a18.inviteClientRepresentative`, `a13.acceptInvitation` | Used owning U-140 and public invitation acceptance; private generated QA credential | New helper activated through product UI; original U-171b credential was not guessed |
| `a18.offboardClientRepresentative` | Added exact-login reusable action; additive A-18 IDs, Arabic fallback | Older-scope smoke PASS; same-day repro product FAIL |
| `a13.deactivateUser` | Added exact-login, reasoned reusable action with visible row wait; owning HR U-133 | Configurable `a13-deactivate` smoke PASS on own clone; both main helpers deactivated successfully. [Evidence](data/gx-a-a13-deactivation-smoke-and-cleanup.json) |
| `c1.readClientSheets`, `approveSheet` | Changed waits for rendered department and sheet card; external owning helper | Initial 4 harness failures kept historical; fresh July 19 attempt PASS; month + daily reads and all three remaining approvals PASS in [C-1 smoke](data/gx-a-c1-action-smoke.json) |

Parent review reran contracts build, API/app/e2e typechecks and root `tsc -b`: PASS. Targeted E-4/A-18 page tests: **67/67 PASS**. A-18's same-day product repro is not represented as a passing lifecycle test.

GitNexus impact was run before shared edits. The C-1 card helper has MEDIUM risk, six direct action callers and the approval-routing smoke process; its department helper has LOW risk. T-2 readiness has LOW risk, four callers and two smoke processes. New A-13 action UNKNOWN was followed by scoped caller confirmation (only the new smoke) and related deactivation-hook impact LOW. Earlier E-4/A-18 impact and UNKNOWN confirmations were recorded during implementation. The shared main index is 47 commits stale; it was not modified. The exact-worktree graph-change check reports **CRITICAL** aggregate risk (34 indexed symbols,20 processes before adding run artifacts). Screen/API helper processes, routing smoke and readiness smoke callers were reviewed. Both screen diffs contain only test-ID instrumentation; API/product services are unchanged. The rating is retained, not waived by shared-axis scoring. Stale source positions also list nearby unchanged grant/normalization functions; new actions and scenarios are unindexed and were separately reviewed through source/caller checks and real owning-role smokes. The final exact-worktree graph-check result is retained in `data/gx-a-graph-changes.json`; no partial/truncated result is treated as a clean check.

## Timing, final state, snapshots and metrics

Observed **22** sign actions: median **1.102 s**, max **1.159 s**, **zero over 10 s**. These are action wall times, including action navigation/UI work, not isolated server latency. No sign was attempted on a readiness-blocked date. All 31 final readiness actions passed: median **0.682 s**, max **0.719 s**, zero over 10 s. [Per-action timings](data/gx-a-t2-readiness-timing.json). An earlier census attempt hit >10-second harness waits on signed sheets because the action expected a missing sign button; these failures are retained as harness history, excluded from the successful-read timing statistic.

Final state: 31 daily sheets, **22 completed approval instances**, nine open days (July **1, 10, 12, 15, 22, 23, 27, 28, 31**). Completion is established by `approval_instance.state=completed`; legacy `daily_sheet.client_signed_at` remains null and is not used as a completion oracle. Both temporary representatives were deactivated through A-13 by U-133; original U-171b remains active and is the sole active linked representative. API/app are stopped. [Final live manifest](snapshots/tajwal_qa_gx_a-live-partial.json), [source-input requirements](data/gx-a-source-blocker-review.json). The [actual workbook/current-event audit](data/source-event-audit.json) verifies all nine dates and 14 open events, including adjacent-day pair ownership. E25 July 15 has only OUT18:11, no source IN06:00; each E20 extra IN has no unowned same-day OUT. These are missing/ambiguous owner inputs, not product defects.

Available immutable imported snapshot: `tajwal_qa_gx_a_snap_imported`, head 1280; manifest [here](snapshots/tajwal_qa_gx_a_snap_imported.json). Derived G-13 clone manifest [here](snapshots/tajwal_qa_gx_a_g13_derived.json). The final live partial manifest records counts and pending input; it is not a claim of P-2 readiness. **`tajwal_qa_gx_a_snap_sheets` has not been created. A later lane must not start P-2 from this state as though all July sheets were approved.**

The exact requested metrics command was run by the parent on `lanes-gx/qa-a`, with `--prefix gx-a --cases 5`. That root relay ended on capacity and covers only its first segment; its metrics are not whole-task totals. A separate aggregate sums all four recorded relay segments and counts all prefixes. Native follow-up workers and parent commands have no comparable `events.jsonl`; those command/wall totals are unavailable, not zero. The run contains older `phos-*`/`gx-*` artifact names, so `gx-a` prefix counts are a subset. Selector/timing retries and excess scenario scripts increased overhead; repeated harness failures were moved into shared action fixes rather than filed as product defects.

Run text/data use QA aliases; original workbook/inventory remain external read-only inputs. Authentication state and private credentials are excluded. Oversized traces, unmasked screenshots with seeded identity chrome, raw logs and authentication state were removed; sanitized JSON/SQL/error evidence is retained. No push or merge is authorized.

Recorded relay subtotal:193 minutes,812 commands,133 failed command exits,64 script reruns; native/parent totals unavailable. Final metric files: [requested prefix command](data/gx-a-lane-metrics.json), [all relay segments/all prefixes](data/gx-a-lane-metrics-aggregate.json). The shared-action report includes two new actions (A-18 offboard,A-13 deactivate) and three changed action modules (E-4,C-1,T-2), plus smoke/catalogue and additive test-ID changes.

The commit retains reports, sanitized data/manifests, read-only SQL and reviewed stack/import/smoke helpers. Invalid/historical debug scenarios remain untracked; metrics count the whole local run folder. Final graph listing contains all34 observed indexed symbols and has no partial/truncated flag.


## Delta 2 — fixture dispositions and sheets snapshot

**BLOCKED — `tajwal_qa_gx_a_snap_sheets` was not created. Main still has 31 July sheets and 22 completed approval instances; nine dates remain open.** The immutable pre-disposition snapshot `tajwal_qa_gx_a_snap_partial` was created first, through the guarded `CREATE DATABASE … TEMPLATE tajwal_qa_gx_a` route with zero source connections. Its [manifest](snapshots/tajwal_qa_gx_a_snap_partial.json) records schema head **1280**, 347 events, 164 pairs, 160 attendance records, completed count and pending dates.

The user’s instruction is recorded exactly as an **ORCHESTRATOR QA fixture disposition ruling, never owner/source evidence**. No counterpart clock or typed workbook hours may be invented. The required discard wording is:

> تصرّف اختباري gx-a2: لا يوجد مقابل في المصدر المورَّد؛ بانتظار قرار المالك/المصدر

Two required inputs are pending. First, the owning T-7 discard route has no reason input: an actual U-140 detail read reports `resolution_ref_field.discarded = null`; the named discard control is visible, but the current UI renders a reference form only for a truthy field. Its defer-note text explicitly says notes are not saved. Clarification was requested whether the exact Arabic wording retained in this QA manifest/report satisfies the ruling while the product performs a reference-less discard. This is a capability/input mismatch, **not a new PD defect claim**. The 14 rows were held unchanged pending that answer. Second, no private credential source for the existing active U-171b is configured. A local file path or environment-variable name was requested; the former helper credential is not U-171b’s credential. No staff-password fallback, helper substitution, authentication bypass, or original representative lifecycle mutation was performed. [Owning route preflight](data/gx-a2-discard-route-preflight.json), [credential-source review](data/gx-a2-u171b-credential-source-review.json).

| Step | Expected / actual | Status / class | Evidence |
|---|---|---|---|
| Preserve main before dispositions | Guarded immutable partial clone, no connected source; completed 22, head 1280 | PASS | [Guard and creation review](data/gx-a2-snapshot-guard-review.json), partial manifest |
| Audit counterpart ownership and apply U-140 discard | Audit verifies 14 real unmatched events, no available pair owner; discard is admissible. No discard was submitted pending the reason-recording clarification | BLOCKED — environment/setup | [Original actual-source audit](data/source-event-audit.json), [per-event planned dispositions](data/gx-a2-fixture-dispositions-status.json), owning route preflight |
| July 30 over-24 | Original U-140 acknowledgement is already resolved; accepted original-run state is carried forward, not repeated or relabelled as new source evidence | PASS — carried forward | [Original readback](data/gx-a-over24-queue-readback.json) |
| E25 July 15 no-clock route | PD-545/PD-673 and the active dated absence policy provide automatic `absent` derivation after the final hold is cleared, on fresh U-121 readiness. It creates no attendance record or clocks and leaves the policy’s pending default unchanged. Not executed after a discard because none was submitted | BLOCKED execution — environment/setup; route review completed | [Written-rule and current-policy review](data/gx-a2-no-clock-route-review.json) |
| Nine remaining sign/internal/external chains | U-121 readiness read on July 1 correctly remains blocked by E04/E37/E39 orphan OUTs, sign disabled. No new sign/approval was attempted; U-171b C-1 also needs its private credential source | BLOCKED — environment/setup | Route preflight, credential review |
| Save fully approved sheets snapshot | Requires 31 completed instances and no source connections; actual completed count is 22 | BLOCKED — environment/setup | [Final state](data/gx-a2-final-state.json), [explicit snapshot blocker manifest](snapshots/gx-a2-sheets-snapshot-blocked.json) |

| Date | Aliases / event count | Planned route | Applied in Delta 2 |
|---|---|---|---|
| July 1 | E04/E37/E39 — 3 OUT | U-140 T-7 discarded, exact fixture wording above | 0; pending clarification |
| July 10 | E20 — 1 IN | Same | 0 |
| July 12 | E20 — 1 IN | Same | 0 |
| July 15 | E25 — 1 OUT | Same; then fresh readiness and policy-derived absence | 0 |
| July 22 | E05 — 1 IN | Same | 0 |
| July 23 | E20 — 1 IN | Same | 0 |
| July 27 | E25 — 1 IN | Same | 0 |
| July 28 | E04 — 1 OUT | Same | 0 |
| July 31 | E04/E25/E37/E39 — 4 IN | Same | 0 |
| July 30 | E04 over-24 | U-140 T-7 acknowledged | Already completed in original run |

All 14 event hashes, queue hashes, dates, aliases, routes, exact reasons and applied flags are in the disposition status JSON. **No new aliases are currently excluded from Excel equality because no Delta 2 discard was applied.** Once the authorized fixture discards are performed, **E04, E05, E20, E25, E37 and E39** must be labelled **“excluded from Excel equality”**, because the fixture conservatively pays no time for those events and establishes no owner/source absence decision.

| Shared actions | Delta 2 usage / changes |
|---|---|
| `t7.listQueueByKind`, `openDeepLinkedItem`, `readResolutionControls` | Existing owning U-140 read-only preflight; exact audit-hash match and admissible discard control |
| `t2.readDailySheetReadiness` | Existing U-121 July 1 blocked-state preflight |
| `t7.resolveItem` | Reused in an unrun, opt-in gated disposition draft; not counted as an executed action |
| `t2.signAndSend`, `t16.approve`, `c1.approveSheet` | Not executed in Delta 2; pending prerequisites |
| Actions / test IDs added or changed | **None**. Narrow existing lane guard allowlists now accept the explicitly requested partial snapshot name; shell syntax and actual clone passed |

The first read-only preflight hit a **harness** date-join CONFIGURATION failure before opening the item; the corrected probe passed. Both attempts remain separate evidence. [First attempt](data/gx-a2-discard-route-preflight-attempt-1.json). No product failure is inferred from that join. Routine action execution used **gpt-6-luna/high**; unfamiliar no-clock route adjudication used **gpt-6-luna/max**. The accepted original report and its findings remain historical; no no-holder or G-03 dual-access steps were run.

The parent ran `lane-metrics.mjs` on the requested external `lanes-gx/qa-a2` directory with prefix `gx-a2`, cases 1. [Metrics with coverage stated](data/gx-a2-lane-metrics.json), [raw tool output](data/gx-a2-lane-metrics-raw.json). Native worker/parent command and wall telemetry is unavailable; raw event-derived zeros are not execution totals. Static references include the unrun draft; no scenario selector calls or shared-action edits were added. No sign action was executed in Delta 2, so its sign median/max are unavailable; original-run timings are unchanged.

Final guarded readback: **22 completed instances**, nine open dates (1, 10, 12, 15, 22, 23, 27, 28, 31), schema **1280**. Aggregate digests confirm all 347 punch and 164 pair timestamps/durations still match the imported snapshot. The API/app started for the read-only preflight were stopped through the owning PID/DB guard; ports 3620/4620 have no listeners. Auth files and raw logs were removed. No push or merge.

Delta 2 pre-commit GitNexus check bound the shared main index (5035b759,47 commits stale) to this exact worktree:17 staged files, no indexed symbols/processes changed, no partial/truncated flags. New run-script functions are unindexed, so this zero is not an all-clear by itself. Scoped source/caller review, actual read-only U-140/U-121 preflight and the guarded snapshot creation supplement it; product/shared-action sources are unchanged. [Graph result and limits](data/gx-a2-graph-changes.json).


## Delta 3

**PASS — `tajwal_qa_gx_a_snap_sheets` is created, schema head 1280, with 31 July sheets and 31 completed approval instances.** Main and the immutable snapshot each have exactly one completed instance per July date, with `state=completed` and non-null `completed_at`; no incomplete or ambiguous dates remain. [Snapshot manifest](snapshots/tajwal_qa_gx_a_snap_sheets.json), [independent main SQL](data/gx-a3-final-verification-main.json), [snapshot SQL](data/gx-a3-final-verification-snapshot.json), [read-only verifier](scripts/gx-a3-final-verification.sql). Historical sections above retain the earlier states and findings.

The Delta 3 answers authorize the **ORCHESTRATOR QA fixture dispositions** and a fresh owning client representative. These dispositions are **never owner/source evidence**. The actual-source audit and owning-item preflight found no available counterpart for the 14 unmatched events, so U-140 used T-7 `discarded` for all 14; no pairing or invented clock was used. Each event’s date, alias, synthetic QA event ID, exact source/queue lookup hashes, route and reason is in the manifest and [disposition evidence](data/gx-a3-fixture-dispositions.json). Synthetic event IDs are explicitly QA references, not actual product row IDs or employee identifiers.

The exact reason lives **only in QA evidence/manifest**:

> تصرّف اختباري gx-a2: لا يوجد مقابل في المصدر المورَّد؛ بانتظار قرار المالك/المصدر

**Observation — class `product-observation`: “T-7 discard has no persisted reason.”** This is accepted by the orchestrator and is not a blocker or a new PD defect. July 30 E04’s over-24 acknowledgement by U-140 is retained from the accepted original run; its resolved state is independently read back in the snapshot.

| Fixture date | Aliases | Disposition / result |
|---|---|---|
| July 1 | E04/E37/E39 | 3 orphan OUTs discarded — PASS |
| July 10 | E20 | 1 unpaired IN discarded — PASS |
| July 12 | E20 | 1 unpaired IN discarded — PASS |
| July 15 | E25 | 1 orphan OUT discarded — PASS |
| July 22 | E05 | 1 unpaired IN discarded — PASS |
| July 23 | E20 | 1 unpaired IN discarded — PASS |
| July 27 | E25 | 1 unpaired IN discarded — PASS |
| July 28 | E04 | 1 orphan OUT discarded — PASS |
| July 31 | E04/E25/E37/E39 | 4 unpaired INs discarded — PASS |
| July 30 | E04 | Over-24 acknowledged — carried forward, PASS |

SQL confirms **14 resolved discards: five orphan OUTs and nine unpaired INs**, each with zero active pair owners. These events contribute no paired attendance time. **E04, E05, E20, E25, E37 and E39 are “excluded from Excel equality”** because their conservative dispositions are a QA fixture ruling without an owner/source decision. This is not a claim that Excel equality was tested; P-2 onward remains for stage B.

U-121 reread readiness for all nine open dates: **9/9 ready, zero blockers/nonpasses**. E25 July 15 no longer has `manual_attendance_missing`; the existing dated absence-policy route derives its no-clock state once the hold clears (PD-545/PD-673). No separate attendance/absence write, typed-zero record, clock entry or policy change was needed. This policy output is not owner/source absence evidence. [Readiness results](data/gx-a3-readiness-after-dispositions.json), [written-rule/policy route review](data/gx-a2-no-clock-route-review.json).

U-121 signed/sent each remaining date, U-112 approved the department-head station, and U-133 approved HR: **9/9 at each stage, HTTP 200**. U-140 then invited fresh **U171a3** through A-18 on the same PHOSPHATE client scope; public A-13 acceptance returned HTTP 201. U171a3 saw 31 sheets, nine actionable, and completed all nine C-1 approvals with HTTP 200. The original chain was not changed. [Internal transitions](data/gx-a3-internal-approvals.json), [invitation/activation/client transitions](data/gx-a3-client-approvals.json).

U171a3 (`gx-a-u171a3`) remains **ACTIVE in the snapshot**, linked and verified, with an active matching client data scope for PHOSPHATE and its client-representative station; the manifest lists its PHOS-SHD site/PHOSPHATE department business scope. Reverifying is due **11 Jan 2027**. Its generated credential is retained only in the private, ignored, mode-0600 worktree file named in the manifest; no value or invitation token was written to evidence. Existing U-171b remains active and unchanged, including its password/lifecycle values; no password was guessed or reset. The snapshot has **two active linked representatives**, which is documented for stage B. [Preservation check](data/gx-a3-original-representative-preservation.json).

| Shared actions | Delta 3 disposition |
|---|---|
| `t7.listQueueByKind`, `openDeepLinkedItem`, `readResolutionControls`, `resolveItem` | Reused for exact audited owning U-140 dispositions |
| `t2.readDailySheetReadiness`, `materialiseDailySheetFromT2`, `signAndSend` | Reused for nine ready dates; materialise result treated as UI state |
| `t16.readInbox`, `approve` | Reused through U-112/U-133 owning stations |
| `a18.inviteClientRepresentative`, `a13.acceptInvitation` | Reused for fresh scoped representative and public acceptance |
| `c1.readClientSheets`, `approveSheet` | Reused for all remaining external approvals |
| Added / changed shared actions or test IDs | **None**; only run orchestration/evidence and the independent read-only verifier were added/adapted |

No no-holder or G-03 dual-access steps were run. All Delta 3 business stages passed; the parent’s first optional preservation-check shell quoting attempt failed before SQL and was corrected, class **harness**, with no business mutation. Parent validation passed: `pnpm -C packages/contracts build`, `pnpm -C api typecheck`, and `pnpm exec tsc -b`. Worker e2e typecheck and diff-check also passed. [Validation record](data/gx-a3-parent-validation.json).

Nine new sign actions: median **1.143 s**, maximum **1.180 s**, **zero over 10 s**. Across all 31 July signs, median **1.111 s**, maximum **1.180 s**, zero over 10 s. These are action wall times, not isolated server latency. [Delta 3 timing](data/gx-a3-sign-timings.json), [31-sign aggregate](data/gx-a3-july-sign-timings-total.json).

The parent ran `lane-metrics.mjs` on the requested external `lanes-gx/qa-a3` directory with prefix `gx-a3`, cases 1, without creating a `result.json`. Native wall/command telemetry is unavailable; raw event-derived zeros are not totals. Static prefix references omit the reused `gx-a2-fixture-dispositions.ts`; **13 shared business actions actually ran**, with zero scenario selector calls and no shared-action edits. Routine native work used confirmed **gpt-6-luna/high**, appropriate for already verified actions. [Metrics and coverage](data/gx-a3-lane-metrics.json), [raw output](data/gx-a3-lane-metrics-raw.json).

Final source counts remain **347 events, 164 pairs, 160 attendance records**. Aggregate digests confirm all imported punch timestamps and pair timestamps/durations are unchanged. The guarded clone required **zero source connections**, and direct snapshot SQL verifies the completed state and active representative. Payroll runs remain **0**: stage B owns P-2…P-12 and the deferred integration-build cases. API/app on 3620/4620 are stopped; auth state/raw logs were removed; no secrets, real employee names/IDs or oversized traces/screenshots are committed. No push or merge.

Delta 3 graph review bound the shared main index5035b759 (last observed62 commits stale) to this exact QA worktree:26 staged QA/report files, no indexed symbols/processes changed, no partial/truncated flags. New run functions are unindexed; the zero is not an all-clear by itself. Scoped caller/CLI source review and successful owning-role execution supplement it. The independent verifier and documentation targets returned UNKNOWN because they are unindexed, confirmed by local reference inspection; no product/shared-action/test-ID source changed. [Graph result and limits](data/gx-a3-graph-changes.json).
