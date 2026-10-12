# Stage 0 merged-action smoke results

Date: 2026-10-12. All UI actions below ran on disposable clone `tajwal_qa_tadamon_202607_snap_smoke_actions`; the working database and `_snap_p0` were not used for UI mutations. `PASS` means the smoke passed. `N/A` rows are world/configuration mismatches, not failures.

| Token | Result | Class | Evidence / reason |
|---|---|---|---|
| `a9-fork` (extra token listed by the merge report) | PASS | — | [`logs/action-smoke-a9-fork.log`](logs/action-smoke-a9-fork.log) |
| `a9-activation-preview` (extra token listed by the merge report) | PASS after harness fixes | harness, fixed | The first call correctly found activation disabled because the draft had no dry-run/completeness results. A follow-up also assumed the dry-run payload repeated the fork ID; it does not. The smoke now runs both prerequisites, checks the dry-run HTTP status, and uses the known fork ID for the preview. [`logs/action-smoke-a9-activation-preview.log`](logs/action-smoke-a9-activation-preview.log) |
| `a10-code-refactor` | N/A | environment | The p0 seed has no grade row (`gradeLabel: null`); the smoke requires a mutable rule set, tag, grade, and queue-SLA template. [`logs/action-smoke-a10-code-refactor.log`](logs/action-smoke-a10-code-refactor.log) |
| `a10-array-parameters` | PASS | — | [`logs/action-smoke-a10-array-parameters.log`](logs/action-smoke-a10-array-parameters.log) |
| `a10-scalar-array-refusal` | PASS | — | Expected scalar-array refusal was observed and read back. [`logs/action-smoke-a10-scalar-array-refusal.log`](logs/action-smoke-a10-scalar-array-refusal.log), [`data/a10-weekday-scalar-array-ui-refusal.json`](data/a10-weekday-scalar-array-ui-refusal.json) |
| `a11` | PASS | — | [`logs/action-smoke-a11.log`](logs/action-smoke-a11.log) |
| standalone `smoke-a11-clone.ts` | PASS after harness fixes | harness, fixed | First, the default `PHOSPHATE` did not match the visible profile label; then the readback selected nonexistent `site_profile.code`. The default now uses the visible seeded label and the readback selects existing columns. [`logs/action-smoke-a11-clone-final.log`](logs/action-smoke-a11-clone-final.log), [`data/a11-clone-smoke.json`](data/a11-clone-smoke.json) |
| `a13` | N/A | environment | Needs the seeded CL-03 client (`المثلث الذهبي للخدمات اللوجستية`) and its people; p0 has no clients or people. |
| `a13-site-picker` | N/A | environment | Needs the QA L9 duplicate-site fixture and people; p0 has no sites or people. |
| `a18-invite` | N/A | environment | Needs the Phosphate client fixture; p0 has no clients. |
| `a15` | N/A | environment | Needs `QA Phosphate R03 Site`; p0 has no sites. |
| `a17-department-period` | N/A | environment | Needs configured `TAJWAL_E2E_A17_*` requester, site, department, and support-file fixtures; p0 has none of these records. |
| `a21` | PASS | — | [`logs/action-smoke-a21.log`](logs/action-smoke-a21.log) |
| `b2-e20-unpaired` | N/A | environment | Needs the PFR E20 unpaired-punch/queue fixture; p0 has no punches or queue items. |
| `r03-t7-site-filter` | N/A | environment | Uses the R03 database/site fixture; neither is present in Tadamon p0. |
| `t7-site-picker` | N/A | environment | Needs the QA L9 duplicate-site fixture and people; p0 has no sites or people. |
| `e3` | N/A | environment | Needs the C1 payroll person/contract fixture; p0 has no people or contracts. |
| `e3-primary` | N/A | environment | Needs its Run 03 person and contract fixture; p0 has no people or contracts. |
| `e3-work-package` | N/A | environment | Needs the R03 QA-E04 person, contract, and package fixture; p0 has none. |
| `e3-site-picker` | N/A | environment | Needs the QA L9 duplicate-site fixture and a person; p0 has neither. |
| `e3-contract-form` | N/A | environment | Needs a registered person; p0 has no people. |
| `e3-first-day-package` | N/A | environment | Needs configured `TAJWAL_E2E_E3_*` contract data and an AMCO package; p0 has no contracts or packages. |
| `e4-map-scope` | N/A | environment | The fix-retest smoke is guarded to a PFR clone or the exact AMCO DB; Tadamon p0 is neither. |
| `e4-map-raw-badge` | N/A | environment | Same DB guard; it also needs the AMCO people, registered-person, manifest, and open imported-badge fixtures. |
| `t7-queue-overview` | N/A | environment | The fix-retest smoke is guarded to a PFR clone or the exact AMCO DB and needs its seeded site/queue. |
| `t7-paired-fails-closed` | N/A | environment | Needs the PFR E18 unpaired queue and cohort fixtures; p0 has no queue items. |
| `t7-deep-link` | N/A | environment | Needs an unresolved unpaired-punch queue item; p0 has no queue items. |
| `smoke-oc-s2.ts`: `t2-out-of-roster` | N/A | environment | The smoke requires exact DB `tajwal_qa_oc_s2` plus its roster/person fixture; it was not run against Tadamon p0. |
| `smoke-oc-s2.ts`: `t16-returned-segment-edit` | N/A | environment | The smoke requires exact DB `tajwal_qa_oc_s2` plus returned attendance segments and device evidence; p0 has no attendance records. |

The rest of `smoke-fix-retest.ts` is also N/A on Tadamon p0: its shared guard requires a PFR clone or exact AMCO DB. The two T-7 cases that bypass that DB guard still require queue rows, which p0 lacks. No product defect was found. All non-PASS smoke outcomes were missing-world N/A or harness issues corrected and retested above.

## Changes made

- [`tools/e2e/actions/smoke.ts`](../../../../../../tools/e2e/actions/smoke.ts): prepared the A-9 activation-preview draft with dry-run and completeness before checking its activation preview.
- [`tools/e2e/actions/smoke-a11-clone.ts`](../../../../../../tools/e2e/actions/smoke-a11-clone.ts): changed the default profile to the visible seeded label and removed the nonexistent `site_profile.code` from SQL readback.
- Shared action modules changed in the merged branch: `a9`, `a10`, `a11`, `a13`, `a17`, `c1`, `e3`, `e4`, `e7`, `t1`, `t2`, and `t7`; details and the merged token list are in the [merge report](/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-tadamon/merge/out/final.txt). No new reusable business action was added.
- Stage-0 worktree fixes changed `a9.ts` (exact rule-set row id), `e4.ts` (capture the import response before navigation), and smoke support in `smoke.ts` / `smoke-a11-clone.ts`. The later imported-world retest also uses the UI-only A-10 refusal path described below.

## Imported-world retests (2026-10-12)

These were run against disposable clone `tajwal_qa_tadamon_202607_snap_smoke_imported`, created from `_snap_imported`; the working database was not used for these UI smokes. `PASS` on a negative smoke means the expected refusal was observed. `N/A` means its named fixture/world is absent in Tadamon, not a product failure.

| Token | Result | Class | Fix / evidence |
|---|---|---|---|
| `a9-fork` | PASS after harness fix | harness, fixed | Duplicate visible rule-set labels made the row ambiguous; `forkRuleSet` now accepts an optional exact row id. [`logs/action-smoke-a9-fork-imported.log`](logs/action-smoke-a9-fork-imported.log) |
| `a10-scalar-array-normalization` | Superseded; excluded from PASS | harness, corrected | Its earlier pass retried the refused UI payload with `page.evaluate(fetch)`, which violates the actions contract. Removed the direct-request retry; see the UI-only refusal smoke below. Earlier evidence is retained as [`superseded direct-fetch readback`](data/a10-weekday-array-normalization-superseded-direct-fetch.json). |
| `a10-scalar-array-refusal` | PASS (expected refusal) | product | A-10 UI submits `weekday_as_holiday` as string `"[]"`; API returns 422 `invalid_type`, and guarded SQL readback found zero persisted rules. [`data/a10-weekday-scalar-array-ui-refusal.json`](data/a10-weekday-scalar-array-ui-refusal.json), [`logs/action-smoke-a10-scalar-array-refusal-imported.log`](logs/action-smoke-a10-scalar-array-refusal-imported.log) |
| `a10-code-refactor` | N/A | environment | Tadamon has a mutable rule set, tag and queue-SLA template but no grade fixture. [`logs/action-smoke-a10-code-refactor-imported.log`](logs/action-smoke-a10-code-refactor-imported.log) |
| `a13` | N/A | environment | Requires the CL-03 client/people grant fixture. The Tadamon client attempt did not produce visible grants; SQL confirmed no role/scope rows were added. [`logs/action-smoke-a13-imported.log`](logs/action-smoke-a13-imported.log) |
| `a13-site-picker` | N/A | environment | No A-2 same-name-across-clients site fixture. [`logs/action-smoke-a13-site-picker-imported.log`](logs/action-smoke-a13-site-picker-imported.log) |
| `a15` | N/A | environment | The generic smoke is pinned to `QA Phosphate R03 Site`; the Tadamon A-15 device was created and read back separately in the working world. [`logs/action-smoke-a15-imported.log`](logs/action-smoke-a15-imported.log) |
| `a17-department-period` | PASS after harness fix | harness, fixed | Its first SQL readback selected nonexistent `department.code` / `site.code`; changed both to current `id` columns and reran. U-112 authorized U-121's July request and attachment was present. [`data/action-smoke-a17-department-period.json`](data/action-smoke-a17-department-period.json), [`logs/action-smoke-a17-department-period-imported.log`](logs/action-smoke-a17-department-period-imported.log) |
| `a18-invite` | PASS | — | Client representative invitation lifecycle passed on the imported Tadamon client. [`logs/action-smoke-a18-invite-imported.log`](logs/action-smoke-a18-invite-imported.log) |
| `b2-e20-unpaired` | N/A | environment | The smoke requires Phosphate E20; no matching E20 contract exists in the Tadamon world. [`logs/action-smoke-b2-e20-unpaired-imported.log`](logs/action-smoke-b2-e20-unpaired-imported.log) |
| `r03-t7-site-filter` | N/A | environment | Requires exact DB `tajwal_qa_e2e_r03`. [`logs/action-smoke-r03-t7-site-filter-imported.log`](logs/action-smoke-r03-t7-site-filter-imported.log) |
| `t7-site-picker` | N/A | environment | No A-2 same-name-across-clients site fixture. [`logs/action-smoke-t7-site-picker-imported.log`](logs/action-smoke-t7-site-picker-imported.log) |
| `e3` | N/A | environment | Requires the C1/August Phosphate payroll fixture; the Tadamon p0-derived world has no August payroll cohort. [`logs/action-smoke-e3-imported.log`](logs/action-smoke-e3-imported.log) |
| `e3-primary` | N/A | environment | After supplying the invited-role password, the smoke found no approved Run 03 QA-E04 person. [`logs/action-smoke-e3-primary-imported.log`](logs/action-smoke-e3-primary-imported.log) |
| `e3-work-package` | N/A | environment | No Run 03 QA-E04 contract or R04 package exists; no work package was created for this payroll-only run. [`logs/action-smoke-e3-work-package-imported.log`](logs/action-smoke-e3-work-package-imported.log) |
| `e3-first-day-package` | N/A | environment | Requires a configured Run 03 person/contract and AMCO package, absent under the payroll-only Tadamon convention. [`logs/action-smoke-e3-first-day-package-imported.log`](logs/action-smoke-e3-first-day-package-imported.log) |
| `e3-site-picker` | N/A | environment | No A-2 duplicate-site fixture. [`logs/action-smoke-e3-site-picker-imported.log`](logs/action-smoke-e3-site-picker-imported.log) |
| `e3-contract-form` | PASS | — | Read-only UI form smoke found four pay models, required rate markers and three conditional lump-sum unit choices. [`logs/action-smoke-e3-contract-form-imported.log`](logs/action-smoke-e3-contract-form-imported.log) |
| `e4-map-scope` | N/A | environment | Fix-retest is explicitly guarded to a PFR clone or exact AMCO DB. [`logs/action-smoke-e4-map-scope-imported.log`](logs/action-smoke-e4-map-scope-imported.log) |
| `e4-map-raw-badge` | N/A | environment | Same PFR/AMCO guard; its A01/AMCO evidence fixture is not Tadamon's badge manifest. [`logs/action-smoke-e4-map-raw-badge-imported.log`](logs/action-smoke-e4-map-raw-badge-imported.log) |
| `t7-queue-overview` | N/A | environment | Fix-retest is guarded to a PFR clone or exact AMCO DB. [`logs/action-smoke-t7-queue-overview-imported.log`](logs/action-smoke-t7-queue-overview-imported.log) |
| `t7-paired-fails-closed` | N/A | environment | No open PFR E18 unpaired-punch row exists in the imported Tadamon clone. [`logs/action-smoke-t7-paired-fails-closed-imported.log`](logs/action-smoke-t7-paired-fails-closed-imported.log) |
| `t7-deep-link` | N/A | environment | Imported queue has no unresolved `unpaired_punch` row; the unknown-badge queues do not satisfy this fixture. [`logs/action-smoke-t7-deep-link-imported.log`](logs/action-smoke-t7-deep-link-imported.log) |
| `a7-read`, `e9-read`, `p5-read`, `p12-readiness`, `t2-readiness-links`, `t2-grid-cell`, `t2-immutable`, `t2-manual-immutable`, `t16-inbox-read` | N/A | environment | Each fix-retest token stopped at its PFR-clone guard before UI access. One log per token: [`logs/action-smoke-a7-read-imported.log`](logs/action-smoke-a7-read-imported.log) through [`logs/action-smoke-t16-inbox-read-imported.log`](logs/action-smoke-t16-inbox-read-imported.log). |
| `t2-out-of-roster`, `t16-returned-segment-edit` | N/A | environment | Both OC-S2 tokens stopped at the exact `tajwal_qa_oc_s2` DB guard. [`logs/action-smoke-t2-out-of-roster-imported.log`](logs/action-smoke-t2-out-of-roster-imported.log), [`logs/action-smoke-t16-returned-segment-edit-imported.log`](logs/action-smoke-t16-returned-segment-edit-imported.log) |

The T-7 queue overview, paired-fails-closed and deep-link tests were attempted against the imported clone. The imported file created unknown-badge review work but no unpaired-punch rows, so those fixture-specific cases remain N/A. No reusable business action was added. The changed shared action files in this retest are `a9.ts` (exact row-id disambiguation) and `a10.ts` (removed the non-UI retry); `smoke.ts` also has the A-17 schema-correct SQL readback and the A-10 refusal case.

## Stage 1 world-available retests (2026-10-12)

The Stage-0 N/A cases were revisited after building the Tadamon world. Tadamon-specific cases used the shared actions against the guarded working DB; E-4 scope inspection used the disposable `_snap_imported` snapshot before its badge sightings were mapped. These results do not change the exact-fixture N/A cases listed below.

| Token / action | Result | Class | Evidence / notes |
|---|---|---|---|
| `a7-read`, `e9-read`, `p5-read` | PASS | — | Tadamon world readbacks through shared actions; [`data/stage1-tadamon-world-action-smokes.json`](data/stage1-tadamon-world-action-smokes.json). |
| `e4-map-scope` | PASS | — | Read-only inspection on `_snap_imported` saw 35 open badge sightings, site scope defaulted, device-only exception explicit, and `mutated=false`; [`data/stage1-e4-scope-smoke.json`](data/stage1-e4-scope-smoke.json). |
| E-4 badge mapping / `e4-map-raw-badge` Tadamon variant | PASS | — | All 35 manifest aliases mapped to the site; 0 open sightings remained. The stock AMCO-only fixture variant remains N/A; [`data/stage1-e4-badge-mapping.json`](data/stage1-e4-badge-mapping.json). |
| `a15` Tadamon device create/read | PASS | — | Device `TADAMON-SYNTH-01` was created and read back through the A-15 action. The stock `a15` smoke remains fixture-pinned to `QA Phosphate R03 Site`; [`data/stage1-device-and-two-person-format-check.json`](data/stage1-device-and-two-person-format-check.json). |
| `a17-department-period` | PASS after harness fix | harness, fixed | SQL readback now uses existing `id` columns; U-112 authorized U-121's July request and the support file was present; [`data/action-smoke-a17-department-period.json`](data/action-smoke-a17-department-period.json). |
| `a18-invite` | PASS | — | Tadamon client representative invitation and acceptance completed through the public UI; [`data/world-stage1-readback.json`](data/world-stage1-readback.json). |
| `a13` client-grant smoke | N/A after Tadamon attempt | environment / fixture mismatch | Stock smoke expects the CL-03 client and named people. The Tadamon attempt showed no visible grant and read-only SQL found no role/scope rows; it is not counted as a pass for client-grant behavior. Separately, the A-13 invitation flow used for the client representative was accepted, as shown in `world-stage1-readback.json`; [`logs/action-smoke-a13-imported.log`](logs/action-smoke-a13-imported.log). |
| `e3-contract-form` | PASS | — | Read-only E-3 form smoke passed on the built world; it exposed four pay-model choices and required-rate fields. E-3 then created all 36 Tadamon contracts; [`logs/action-smoke-e3-contract-form-imported.log`](logs/action-smoke-e3-contract-form-imported.log), [`data/world-setup-readback.json`](data/world-setup-readback.json). |
| `t2-grid-cell`, `t2-readiness`, `t2-immutable`, `t2-manual-immutable`, `t16-inbox-read` | PASS | — | July sheet cell is 10 h and locked; completed approval chain is recognized; both mutation paths returned HTTP 409 `DailySheetImmutable`; inbox is empty; [`data/stage1-tadamon-world-action-smokes.json`](data/stage1-tadamon-world-action-smokes.json). |
| `t2-readiness-links` | N/A | environment | After all sheets were approved, there were no active readiness blockers or blocker links to inspect. The completed-approval readiness branch passed above. |
| `t7-roster-mismatch-site-filter` | PASS | — | The targeted T-7 site and kind list returned 37/37 Tadamon `roster_mismatch` rows (1 July, 36 September); the 37 site rows matched the global list; [`data/stage1-t7-roster-mismatch-site-filter.json`](data/stage1-t7-roster-mismatch-site-filter.json). |
| `t7-queue-overview` site filter | FAIL (attempt1; superseded) | harness (reclassified) | Attempt1 treated the automatically selected first-kind response as an all-kind no-kind list. The written T-7 screen spec says items come from `useQueue(filters)`; the phase gate says `GET /review-queue` totals describe the full filtered set and the rail remains all-kind. The UI sets the first rail kind after its initial no-kind response (`T07ReviewQueues.tsx`), so the site refresh was actually `kind=unpaired_punch`: 0 rows is expected while the rail independently reports 37 `roster_mismatch`. The original record remains in [`data/stage1-t7-queue-overview-attempt1.json`](data/stage1-t7-queue-overview-attempt1.json). |
| `p12-readiness` after P-2 | PASS | — | Read-only gate showed review required; assemble and settle disabled/absent; no close/payment action was taken; [`data/stage1-p12-post-p2-readiness.json`](data/stage1-p12-post-p2-readiness.json). |

### Remaining N/A fixtures

| Token(s) | Result / reason |
|---|---|
| `a10-code-refactor` | N/A: Tadamon still has no grade row required by this smoke. |
| `a13-site-picker`, `t7-site-picker`, `e3-site-picker` | N/A: no same-name duplicate-site picker fixture exists in the Tadamon world. |
| `b2-e20-unpaired`, `t7-paired-fails-closed`, `t7-deep-link` | N/A: Tadamon has no unpaired-punch queue item; B-2 additionally requires the PFR E20 cohort. The full import had 0 unpaired pairs. |
| `r03-t7-site-filter` | N/A: exact `tajwal_qa_e2e_r03` fixture is not permitted in this run. Tadamon's roster-mismatch site filter was exercised separately above. |
| `e3-primary`, `e3-work-package`, `e3-first-day-package` | N/A: these need Run-03/AMCO package fixtures; this run is payroll-only by CONVENTION and created no package. |
| `t2-out-of-roster`, `t16-returned-segment-edit` | N/A: both require exact DB `tajwal_qa_oc_s2`; it was not used. |

### Delta action changes

- Changed shared action [`t2.ts`](../../../../../../tools/e2e/actions/t2.ts): `readDailySheetReadiness` recognizes a completed approval callout when the sign control is no longer rendered; blocker handling still requires a disabled sign control. The readiness smoke passed against the completed Tadamon approval chain.
- Updated the T-2 catalogue row in [`ACTIONS.md`](../../../../../../tools/e2e/ACTIONS.md).
- No reusable business action was added. The Stage-0 changes to `a9.ts`, `e4.ts`, `smoke.ts` and `smoke-a11-clone.ts` are recorded above.

## Delta 2 ruling retest (2026-10-12)

| Token / action | Result | Class | Evidence / notes |
|---|---|---|---|
| `t7-queue-overview` site filter | PASS | harness fixed | The PRD / phase spec says T-7 items come from `useQueue(filters)`; the gate defines all-kind rail counts separately from filtered list totals. The UI auto-selects the first rail kind after the initial no-kind response, so the site-filter request had implicit `kind=unpaired_punch`. It correctly returned 0 rows / 0 total while the all-kind rail showed 37 `roster_mismatch`; the 37 were open site rows in the read-only DB/list evidence. `readQueueOverview` now returns the actual rows and `total_row_count` and exposes `requestKind`; it no longer manufactures an empty list. [`data/stage1-r2-t7-queue-overview-retake.json`](data/stage1-r2-t7-queue-overview-retake.json), [`data/stage1-t7-roster-mismatch-site-filter.json`](data/stage1-t7-roster-mismatch-site-filter.json), [`data/stage1-r2-t7-roster-deviation-readback.json`](data/stage1-r2-t7-roster-deviation-readback.json). |
| `e9-installment-schedule` | PASS | — | Shared E-9 action saved and read back six installment values on the guarded Tadamon r2 batch; the four verified plans were later posted after E-2 hire-date placeholders were authorized. [`data/action-smoke-e9-installment-schedule.json`](data/action-smoke-e9-installment-schedule.json), [`sql/1791796964989-smoke-e9-installment-schedule-readback.txt`](sql/1791796964989-smoke-e9-installment-schedule-readback.txt), [`data/stage1-r2-e9-advances.json`](data/stage1-r2-e9-advances.json). |

The no-kind/rail discrepancy is a harness interpretation, not a product defect. No product claim remains for T-7 ruling 3. GitNexus could not resolve `readQueueOverview` (`risk=UNKNOWN`); a text search found its two callers: the shared `t7-queue-overview` smoke and Tadamon queue readback script.

Changed shared action: `tools/e2e/actions/t7.ts` `readQueueOverview`; its catalogue row is updated in `tools/e2e/ACTIONS.md`. Smoke token `t7-queue-overview` reran on the guarded r2 stack and passed: 31 API rail kinds = 31 UI kinds, `requestKind=unpaired_punch`, 0 rows/0 total, rail `roster_mismatch=37`.

## Delta 3 execution check (2026-10-12)

| Action / token | Result | Class | Evidence / notes |
|---|---|---|---|
| E-2 `e2.setHireDate` for T03/T07/T09/T36 | PASS | — | U-133 used the shared action with the authorized `2026-01-01` placeholder and exact reason; all four requests returned HTTP 200 and read back saved dates. No refusal occurred. [`data/stage1-r2-e2-hire-dates.json`](data/stage1-r2-e2-hire-dates.json). |
| E-9 opening-balance batch | PASS | — | U-133 created and U-104 verified/reconciled/posted four plans with all ten controls matching. This is a workflow result; the shared E-9 installment action smoke is recorded above. [`data/stage1-r2-e9-advances.json`](data/stage1-r2-e9-advances.json). |
| Shared action changes in delta 3 | none | — | Delta 3 changed no shared action or catalogue row, so no new action-library smoke token was required. The existing E-9 and T-7 retests remain PASS as recorded above. |

## Delta 4 P-8 wage-bound action smoke (2026-10-12)

| Token / action | Result | Class | Evidence / notes |
|---|---|---|---|
| `p8-wage-bounds` / `p8.setWageBound` | PASS 1/1 on disposable `tajwal_qa_tadamon_202607_r2_snap_smoke_p8` | — | U-152 (`super_admin`, only role with `payroll.ss.manage_bounds`) used the P-8 UI. HTTP 200 returned one row and the read-only DB readback matched effective date `2026-01-01`, open-ended, ceiling 3,733, floor NULL, employee 7.5%, employer 14.25%, source `P-8 manual`, `confirmed=false`. [`data/stage1-r2-p8-wage-bound-smoke.json`](data/stage1-r2-p8-wage-bound-smoke.json), [`screenshots/stage1-r2-p8-wage-bound-smoke.png`](screenshots/stage1-r2-p8-wage-bound-smoke.png) |
| Direct list readback after writing on working r2 | N/A for list display; write PASS | environment | U-152 has no active legal-entity `data_scope`, so P-8 GET returned an empty list under fail-closed scope. The UI write returned 200 and a read-only SQL query found the bound; the same action passed against the disposable clone with the required scope. No product finding was filed for the empty list. [`data/stage1-r2-p8-wage-bound-ui-list-scope-diagnostic.json`](data/stage1-r2-p8-wage-bound-ui-list-scope-diagnostic.json), [`data/stage1-r2-p8-read-scope-diagnostic.json`](data/stage1-r2-p8-read-scope-diagnostic.json), [`data/stage1-r2-ss-assessment-and-bounds-final.json`](data/stage1-r2-ss-assessment-and-bounds-final.json) |

### Delta 4 shared action changes

- Added `tools/e2e/actions/p8.ts` with reusable `p8.setWageBound`; exported `p8` from `actions/index.ts`.
- Added the `p8-wage-bounds` token dispatch in `actions/smoke.ts` and the disposable-clone case in `actions/smoke-p8.ts`; added the contract/catalogue entry to `tools/e2e/ACTIONS.md`.
- P-8 was the only new business action in delta 4; no application `data-testid` changes were needed.

