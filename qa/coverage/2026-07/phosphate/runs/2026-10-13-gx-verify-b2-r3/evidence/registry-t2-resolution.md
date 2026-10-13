# T-2 and smoke-registry merge resolution

This note records the union of the integration branch and qb2 action behavior in the three owned files. The resolution keeps one `selectDailySheet` and one dispatcher per token; it does not add a second action implementation. Only static reconciliation was done here. No build, test, registered smoke, browser session, database operation, staging, or commit was performed; the parent will run the requested checks.

## T-2 behavior and caller contract

`selectDailySheet` was reported HIGH impact by the parent’s fresh-index graph review: 16 direct / 28 total callers in three flows (`runApprovalRoutingSmoke`, `runFixRetestActionSmoke`, and `runOcS2ActionSmoke`). Its contract therefore retains both branch behaviors in one path:

- Department selection normalizes option whitespace, prefers one exact label, otherwise permits only one substring match, and reports missing versus ambiguous options separately. `DailySheetScope.departmentCode` remains an optional legacy caller hint; the current selector still uses the visible department name.
- Normal selection (`allowEmpty` omitted or false) continues to wait for a visible `t2-row`. The explicit `allowEmpty: true` path waits for either a business row or the visible Arabic empty-state text; it does not silently make the normal selection wait optional.
- `readDailySheet` returns an empty `rows` array only after that explicit empty-state path. `readDailySheetReadiness`, `signAndSend`, and `inspectUnstaffedClientStationWarning` accept the same optional selection flag. The warning inspector reads both page and dialog warnings, captures the dialog before route selection, measures send-enabled state only after an optional route is selected, and cancels without sending.
- Readiness still checks the authoritative API and renders every blocker. A missing sign control is accepted for a locked completed sheet when its completion marker is visible; the explicitly allowed empty control can also use the locked-state path. An unready sheet still must have a disabled sign control and visible stop reason. Existing callers need no edits because the new selection option and legacy department code are optional.
- `signAndSend` passes the explicit empty-state flag through to the shared selector. All ordinary sign/read flows retain the existing row requirement.

The integration graph review also reported `readDailySheetReadiness` LOW impact (4 callers / 2 flows), `inspectUnstaffedClientStationWarning` LOW impact (1 caller), and `runFixRetestActionSmoke` UNKNOWN. Text search confirmed the latter is the package-token dispatcher; UNKNOWN was not treated as an all-clear.

## Token and fixture union

`smoke.ts` retains the exact combined `approvalRoutingTokens` set (16 unique tokens):

`a1, a2, a13, a14, n1, t2, t2-manual, t2-u4-refusal, t2-route-probe, t16, c1, p11, p2, b1, b2, t8`.

Its `fixRetestActionTokens` set and the `FixRetestSmokeToken` type in `smoke-fix-retest.ts` match as a 17-token union:

`a7-read, e9-read, e9-installment-schedule, p5-read, p12-readiness, t2-readiness-links, t2-grid-cell, t2-immutable, t2-manual-immutable, t16-inbox-read, e4-map-scope, e4-map-raw-badge, t7-queue-overview, t7-paired-fails-closed, t7-deep-link, t7-filtered-row-deep-link, t7-pending-detail-waiter`.

The independent oc-s2 registry remains `t2-out-of-roster` and `t16-returned-segment-edit`. The direct `smoke.ts` handlers from the integration branch remain present: `a9-fork`, `p7-edit-adjustment`, `p7-same-actor-refusal`, `p7-post-close-refusal`, `e2-hire-date-read`, `p2-existing-run-summary`, `p7-adjustment-action-state`, `p3-version-ids`, `p12-assembly`, `p2-concurrent-starts`, `p8-wage-bounds`, `c1-duplicate-department-id`, `r5-exact-pattern`, `a11-site-id`, `e4-manual-identifier`, and `t7-attribution-assignment`. The qb2 direct handlers remain registered as well, including the explicit T-2 empty-state and no-holder warning smokes. P-2 concurrent-starts and the other payroll tokens keep their dedicated dispatch paths rather than falling through the legacy fixture setup.

The merged `needsLegacyFixture` exclusion retains the union of both source lists; this keeps direct action tokens from reading legacy aliases/site fixtures unnecessarily. Its exact entries are:

`a1, a1-code-refactor, a1-successor, a2, a2-site-name-scope, a3-work-package, a4, a4-grade-picker, a5, a6, a6-reserved-reason, a6-negative-category, a7, a7-kind-inspection, a7-create, a7-create-scheduled-type, a8, a9, a9-fork, a9-activation-preview, a10-code-refactor, a10-targeting-conjunction, a10-array-parameters, a10-scalar-array-refusal, a11, a12, a13, a13-deactivate-user, a15, a16, a17-department-period, a18-invite, a18-offboard-client-representative, a21, b1-e12-jul29, b2-template-default, b2-e20-unpaired, b3, b4, b5-c16-p7, e1, e2-hire-date, e2-hire-date-read, e3-primary, e3-work-package, e3-site-picker, e3-contract-form, e3-first-day-package, a13-site-picker, t7-site-picker, e7, e7-name, p2-freeze, p3, p3-version-ids, p4-negative-net, p7-add, p7-edit-adjustment, p7-same-actor-refusal, p7-post-close-refusal, p7-adjustment-action-state, p8-wage-bounds, p10, p11-reopen, p2-existing-run-summary, p2-concurrent-starts, p12-assembly, r1, r2, r03-roster, r03-t7-site-filter, r03-t2-accepted-status, r03-t5-duplicate-confirm-guard, t1-segments, t1-out-of-roster, t2-suggestion, t2-amco-department-name, t2-noholder-warning, c1-amco-pending-read, c1-duplicate-department-id, r5-exact-pattern, a11-site-id, e4-manual-identifier, t7-attribution-assignment, t3-segments, t6-conflict-resolution, t10, t11, t5-timesheet-reason-names`.

`runFixRetestActionSmoke` preserves fixture namespaces: E-4 and T-7 overview AMCO tokens require `tajwal_qa_amco_202607`; T-7 overview and E-9 installment tokens use the explicit Tadamon database `tajwal_qa_tadamon_202607_r2`; generic fix-retest tokens remain on guarded PFR clones. The four standalone T-7 queue-resolution/waiter smokes retain their explicit clone bypass. The pending-waiter local-DOM token still avoids impersonating a business user; the T-7 queue tokens use the project-manager actor, and the existing preparer/payroll/HR actor mapping is retained for their respective tokens.

The A-10 `a10-targeting` dispatcher keeps the named `runA10TargetingSmoke()` call. The A-10 script owner is merging its two fixture scenarios into that exported runner; the alternate side-effect import was not retained.

## Verification ownership

This reconciliation was limited to `tools/e2e/actions/t2.ts`, `tools/e2e/actions/smoke.ts`, and `tools/e2e/actions/smoke-fix-retest.ts`, plus this evidence note. A static comparison confirmed that the 16-token approval set matches its dispatcher cast and the 17-token fix-retest set matches both its exported type and dispatcher cast. The working files contain no conflict markers. The parent owns typecheck/build and requested smoke validation; no staging or commit was performed here.
