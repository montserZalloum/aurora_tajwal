# R04-E-007 — A-17 requester permission mismatch and employee-scope diagnosis

- Class: **split finding** — (a) requester picker incompatibility is **product**; (b) U-112's missing QA-site person scope is **environment/setup**.
- Current status: requester-picker product issue remains, with U-140/project_manager as a working role workaround; employee-picker stop is explained by the r04e data-scope fixture and is not a product defect.
- Severity: **P2** for (a), because another permitted role can complete A-17; no product severity for (b).
- Roles: U-112/department_head is an eligible requester but lacks iam.user_account.read; U-140/project_manager holds both that permission and attendance.ot_authorisation.manage.
- Expected: an allowed A-17 authoriser can select an in-scope person and a distinct active staff requester. A role allowed to authorise should not lose the requester picker solely because its independent directory-read permission is absent.
- Delta 6 initial actual: U-112's person picker omitted the cohort, and its requester picker received HTTP 403. Delta 7 separated the two causes: U-112 lacks the QA site scope in the r04e fixture, while the role-permission mismatch is a distinct product issue.

## Delta 6 initial reproduction (historical)

On the merged `abc1962c` build and guarded `tajwal_qa_e2e_r04e`, log in as U-112, open A-17, choose person-day, QA Phosphate R04 Site, and QA Phosphate R04 Operations. The employee select remains empty despite the 39-row successful person-list response; the requester select remains in its loading state after the user-list 403. The action then times out after 15 seconds waiting for the QA-E03 option. The source-backed authorization row was preserved in T-7 and was not relabelled unauthorised.

## Impact and evidence

- The R04-E03 source authorization is synthetic and supports up to 6.25 hours on 2026-07-25: `private-r03/attachments/QA-E03-OT-auth-2026-07-25.pdf`.
- Sanitized network and picker capture: `data/r04e-a17-picker-diagnostic.json`; cropped dialog: `screenshots/r04e-a17-picker-diagnostic.png`.
- T-7 before/after and resolution evidence: `data/r04e-t7-owner-queue-read.json`, `data/r04e-t7-july-ot-resolutions.json`, `data/r04e-t7-owner-queue-postread.json`.
- UI data dependencies: `app/src/pages/admin/A17OtAuthorisations.tsx:212-233` loads people and staff requester rows for the pickers; the shared action waits for both visible options before it can submit (`tools/e2e/actions/a17.ts:5-17`).

Delta 6 initially grouped the A-17 symptoms as one role/data-access issue. Delta 7 splits the confirmed requester permission mismatch from the U-112 employee-scope fixture; both are separate from R04-E-006 and the historical R04-H-006 reason-code setup.


## Delta 7 ruling and adjudication

**(a) Requester picker — product, P2, confirmed.** A-17 loads active staff requesters through useUsers({ realm: 'staff' }) and filters self/inactive users (app/src/pages/admin/A17OtAuthorisations.tsx:230-237). The endpoint requires iam.user_account.read (api/src/kernel/iam/user.controller.ts:39-47), while A-17 requires attendance.ot_authorisation.manage (api/src/operations/attendance/authorisation/overtime-authorization.controller.ts:39-40). The authorization matrix grants attendance.ot_authorisation.manage to department_head and site_manager, but denies those same roles iam.user_account.read; project_manager has both (api/test/authz/matrix.ts:892-897,1797-1802). Thus department heads and site managers can open A-17 but cannot load its requester list. U-140/project_manager was the working authorized actor for this retest.

**(b) Employee picker — environment/setup.** The one /api/persons?page=1&limit=500 read for each actor returned 39 rows and no QA-E01–QA-E04 for U-112, and 176 rows including all four for U-140 (data/r04e-a17-person-scope-probe.json:1-38). The r04e scope record for U-112 contains legal-entity scope plus site dd8151… (الفوسفات — الشيدية), but not QA Phosphate R04 Site 01M41FVHEA60H1WKWB174C2E6Z (scope facts supplied by the Delta 7 owner ruling and preserved in data/r04e-a17-scope-adjudication.md:1-12). Under the written rule, data scopes are resolved per user and are a mandatory predicate on operations and money queries (docs/PRD.md:927-930,2344). U-112's missing active site data_scope grant for the QA R04 site is therefore a seed/snapshot setup gap. If U-112 is intended to operate on this QA cohort, the seed/snapshot should carry that site grant. No grant was added during this run.

U-140 then created the source-backed QA-E03 2026-07-25 authorization with U-112 as a distinct active requester. The 6.25-hour authorization saved successfully; its classification update automatically attached/resolved the preserved T-7 item. The post-read confirms 0 open July cohort items, 41 earlier items resolved as unauthorised, and the QA-E03 item resolved as authorisation_attached to this authorization (data/r04e-a17-e03-jul25-authorization-u140.json:1-30; data/r04e-t7-a17-auto-reconcile-readback.json:1-28).

Evidence: one API person-list read per role in data/r04e-a17-person-scope-probe.json; scope adjudication and required seed grant in data/r04e-a17-scope-adjudication.md:1-12; initial U-112 picker diagnostics in data/r04e-a17-picker-diagnostic.json; successful authorization and screenshot in data/r04e-a17-e03-jul25-authorization-u140.json and screenshots/r04e-a17-e03-jul25-authorization-u140.png; T-7 queue readback in data/r04e-t7-a17-auto-reconcile-readback.json and screenshots/R04E-T7-after-a17-classification.png. Source-supported authorization document: private-r03/attachments/QA-E03-OT-auth-2026-07-25.pdf.

## Delta 8 resolution of part (a) — fixed by PD-678

Owner ruling (5 Oct 2026): PD-678 changes the A-17 requester picker to GET /overtime-authorizations/requester-options, allowing department heads and site managers with A-17 authorization permission to use it without a separate iam.user_account.read grant. Append-only update; the Delta 7 product finding remains historically accurate and is now fixed by owner ruling.

Retest status: not re-exercised in Delta 8 as instructed; the existing U-140 authorization was retained and no duplicate A-17 authorization was created. Status is accepted by owner ruling, not independently retested. The separate part (b) employee-scope finding remains environment/setup.
