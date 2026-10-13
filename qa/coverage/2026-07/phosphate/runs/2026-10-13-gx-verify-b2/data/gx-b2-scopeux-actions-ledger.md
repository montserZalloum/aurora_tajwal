# Scope UX action ledger

This ledger records business actions used in the Scope UX lane and shared-action changes that supported its derived QA journeys. The live recaptures were read-only; no production action, authorization code, or role policy was changed.

## Live actions used

| Action | Use in this lane |
|---|---|
| A-9 `forkRuleSet`, completeness/dry-run/activation; A-10 `createRule` | Wrote and read back the July 1 Phosphate convention matrix before payroll activity. |
| E-2 `readPersonFile`, `setDisplayName` | Read the permitted profile path, resolved the other-department owner-question probe, and corrected the single derived onboarding fixture’s display name through the business product action. |
| E-7 `createDraft`, `submit`, `approve` | Created the two derived QA workers and completed onboarding through the UI. |
| E-3 contract actions; R-5 `assign` | Created/assigned the derived contracts using source-backed contract terms and the exact generated July pattern slice. |
| A-15 device actions; T-5 import; E-4 badge mapping | Created the derived device fixture, imported its two source-clock events, and mapped its QA badge. |
| T-1 `createManualEntry` | Added the separate pure typed D-02 row from the same source-backed clock values. |
| T-2 `readDailySheet`, `readDailySheetReadiness`, `acceptOutOfRosterViaDailySheet`, `signAndSend`, `editReturnedCellSegments` | Verified in-scope grid API data and readiness; accepted each derived out-of-roster control row; signed/sent; and recorded the locked T-2 typed-cell control on the returned HR-held sheet. |
| T-16 `inspectDeviceGuidance`, `readReturnedSegments`, `editReturnedSegments`, `resubmit` | Captured the two guidance states and expected-person T-6 handoff; opened/cancelled the typed editor; executed the independent typed edit and resubmission (client return used C-1). |
| P-2 `readRuns`; C-1 client actions | Read the empty payroll-run list and exercised the selected-client completion/rejection path used to return the derived sheet. The final read-only C-1 boundary repeat used seeded `QA-B2-CLIENT`; `/api/auth/me` verified the expected login, external realm, and `external_client_rep` role before the selected-client read (one completed row) and cross-client read (HTTP 403). The prior invited-representative witness is archived as superseded. |
| T-7 `openItem` | Opened the unique open monthly roster-mismatch item for the final read-only visual recapture. |

## Shared actions added or changed

| Action | Change | Focused verification |
|---|---|---|
| E-2 `readPersonFile` / `setDisplayName` | Added safe profile-read result fields (status and visible-profile state only) and a name-only synthetic-alias correction action that preserves the English name. | `e2-person-read` and `e2-display-name` local action smokes; display-name smoke PASS. |
| E-7 `submit` | Waits for the selected draft’s stored OCR state or a fresh OCR response to settle before branching on empty fields; persists the reviewed fictional alias before submit/approve. | `e7-ocr-settlement` local action smoke PASS, including delayed OCR, empty/no-document and resumed stored-empty cases. |
| R-5 `assign` | Accepts an optional exact pattern ID and uses the requested period code/base-code fallback consistently when waiting for a visible option. | `r5-pattern-period-fallback` local action smoke PASS for a period-suffixed request, base-code fallback and exact July slice ID. |
| T-16 `inspectDeviceGuidance` | Adds an optional expected-person check and returns only equality booleans for the deep-link person and T-6 selected person; it never returns the private identifier or href. | `t16-device-guidance` local action smoke PASS for denied/allowed states and a self-consistent wrong-person link. |
| T-16 `readReturnedSegments` | With requested evidence, captures a dialog-only editor-open checkpoint before cancelling and preserves the existing segment return shape. | `t16-returned-segment-editor-shot` local action smoke PASS for visible fields, image creation and cancellation. |

No T-7 shared action change was needed for the final recapture. The action response does not expose a `period` field; the lane verified the period through its private readback and did not treat that interface omission as a product failure. P-2’s empty-placeholder correction was made by the parent and was consumed here as `readRuns`; it is not attributed to this lane.

## Verification tokens

- Runner typecheck exited 0: `pnpm -C api exec tsc --ignoreConfig --noEmit --skipLibCheck --module NodeNext --moduleResolution NodeNext --target ES2023 --strict --types node ../qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-b2/scripts/scopeux-g16-readonly-recapture.ts ../qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-b2/scripts/scopeux-g23-final-recapture.ts`.
- Live read-only G-16 output: `G-16 read-only recapture PASS; output contains aggregates only.` See [result](scopeux-g16-readonly-recapture.json) and [screenshots](../screenshots/scopeux-g16-recapture-hr-guidance-no-link.png), [composite guidance/link](../screenshots/scopeux-g16-recapture-supervisor-guidance-link.png), [T-6 handoff](../screenshots/scopeux-g16-recapture-t6-person-day.png), and [typed editor](../screenshots/scopeux-g16-recapture-d02-typed-editor-editor-open.png).
- Live read-only G-23 output: `G-23 final read-only recapture PASS; output contains aggregate and hashed identity evidence only.` See [result](scopeux-g23-final-recapture.json) and [masked detail](../screenshots/scopeux-g23-d01-roster-mismatch-final.png). Its identity digest is final-only; no prior hash baseline exists.
- Seeded C-1 boundary repeat PASS: the shared runner typechecked; `/api/auth/me` returned HTTP 200 with login, external realm, and role-match booleans all true; the selected-client read had one completed row and the other-client read returned HTTP 403. See [canonical boundary result](scopeux-g29-client-boundary.json) and [superseded invited-representative witness](scopeux-g29-client-boundary-invited-representative-superseded.json).
- Local action smokes passed: `t16-device-guidance`; `t16-returned-segment-editor-shot`; `e7-ocr-settlement`; `e2-display-name`; `r5-pattern-period-fallback`.
