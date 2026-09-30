# `@tajwal/e2e/actions` — business actions per screen

QA scenarios say **what business action** they perform (`e3.amendContract`, `p2.runPayroll`, `t7.resolveItem`); the action owns navigation, selectors, dialogs, waits and the API response. Lanes do not write one-off Playwright flows for a screen that has an action, and a missing action is added here (not in a run folder) when it is reusable.

## Contract (binding for every action)

- **Layout:** one module per screen token under `actions/` (`e3.ts`, `p2.ts`, `t7.ts`, `r5.ts` …), re-exported from `actions/index.ts` as a namespace (`export * as e3 from './e3.js'`). Shared dialog/table/picker helpers go in `actions/_ui.ts`, not copied per module.
- **Signature:** `async function verbNoun(page: ActionPage, input: {...}, opts: ActionOptions = {}): Promise<Result>`. `page` is already logged in as the owning role (`loginAs`); the action never logs in or switches users.
- **Input uses business keys** a QA scenario knows: person alias / job number, site / department code, month `YYYY-MM`, dates `YYYY-MM-DD`, amounts as strings. Never internal ULIDs as required input (an optional id is fine).
- **Navigation:** `gotoScreen(page, '<SCREEN-ID>', params)`; selectors via `tid` / `row` / `cell` / `dialog` from `app/src/testids.ts` conventions. Arabic text only as a documented fallback for a control that still lacks a testid — and add the testid in the app in the same change (standing rule; keep the fallback so the action still works on builds that predate it).
- **Mutations** go through `clickAndWaitForApi` and return the parsed response (ids, status, amounts). **Reads** (`readPayslip`, `readQueue`, `readDay`) return plain structured data the scenario can compare to its oracle.
- **Errors:** throw `HarnessError` for selector/timing/navigation/setup problems and `ProductError` for a visible app error or non-2xx response — never swallow either; the scenario classifies them (see README "Error classification").
- **Evidence:** default `evidence: 'none'`. `'shot'` saves one after-screenshot under `<runDir>/screenshots/<evidenceKey>.png`; `'full'` wraps the action in `step()` (before/after, trace, journey row). Actions never run SQL — verification belongs to the scenario (`readonlyQuery`).
- **No hidden shortcuts:** an action drives the real UI; it never calls internal endpoints with `fetch()` to make something happen. A negative/permission probe that needs a direct request is a separate, clearly named function (`probeDirect…`) whose result is API evidence only.
- **Tested:** every action has at least one case in `actions/smoke.ts` (run against a guarded QA stack with `pnpm -C tools/e2e actions:smoke -- --only <token>`), and its catalogue row below records the build it was last verified on.

## Catalogue

| Module | Action | Screen | Owning role (seed) | Verified on build | Notes |
|---|---|---|---|---|---|
| e2 | setSsEnrolment, setDisbursement | E-2 | HR U-133 | verified on build e4e84ab0 — 2026-09-29 | Person job number; SS and channel dates. |
| e3 | createContract, amendContract, endContract, addAllowance, amendAllowance, endAllowance, readContracts | E-3 | HR U-133 | verified on build e4e84ab0 — 2026-09-29 | Contract/allowance IDs come from prior action or read-back; effective dates drive visibility. |
| e7 | createDraft, submit, reject, resubmit, approve | E-7 | HR U-133 | verified on build e4e84ab0 — 2026-09-29 | QA alias drafts use placeholder ID and photo fixtures. |
| p1 | readCycleDashboard | P-1 | Payroll U-104 | verified on build e4e84ab0 — 2026-09-29 | Reads the selected month across dashboard pages. |
| p2 | selectPeriod, runPayroll, readRuns, readBlockers, proposeNegativeNetDecision | P-2 | Payroll U-104 | verified on build e4e84ab0 — 2026-09-29 | Smoke covers audit run/read; negative-net decision awaits an eligible row. Scope is the visible department name. |
| p4 | openPayslip, readPayslip, readLineTrace, proposeOverride, approveOverride, applyOverride | P-4 | Payroll U-104 / approver U-152 | trace read verified on build 702aea5b — 2026-09-30 | Smoke covers read/trace and proposal → independent approval → application on an August line. `readLineTrace` can keep the popover open and crops/masks its evidence; QP1-001 retest read the allowance-share traces. |
| p10 | readInstructions, fillChannelData, generateFile, downloadFile, voidFile, transmit, recall, hold | P-10 | Payroll U-104 | verified on build 702aea5b — 2026-09-30 | Smoke covers read, channel repair, file generate/download/void and positive-amount hold; transmit passed separately. Zero-amount hold is refused 409 `ZeroAmountInstruction` (PD-591, QP1-090 retest); refusal evidence is cropped to the dialog. Recall has no control after transmit. |
| p11 | readReadiness, propose, withdraw, approve | P-11 | Payroll U-104 | verified on build e4e84ab0 — 2026-09-29 | Smoke covers readiness and blocked proposal (409); withdraw/approve require a closable period and approver actor. |
| p12 | settle | P-12 | Payroll U-104 | verified on build e4e84ab0 — 2026-09-29 | Smoke settles an available May payment slip and asserts an instruction; when none remain, it confirms ProductError for an already settled August slip. |
| r7 | readMatloub | R-7 | Payroll U-104 | verified on build e4e84ab0 — 2026-09-29 | Required hours per contract for month and employee. |
| t1 | openPersonDay, createManualEntry, correctManualEntry, readDayDetail, acceptOutOfRosterViaDailySheet | T-1 (+ T-2 accept) | Project manager U-140 | correction verified on build 409d96a0 — 2026-09-30 | `correctManualEntry` exercised on an automatic overnight pair (QP1-094 retest: replacement pair, device pair superseded); non-2xx surfaces the API error code. |
| t4 | readEmployeeMonth | T-4 | U-140 / U-152 | smoke-verified on build e4e84ab0 — 2026-09-29 | Smoke verifies E02 2026-06-17 is a public-holiday day; guarded read-back confirms 22,980 holiday seconds. |
| t5 | readImportList, uploadPreview, confirmImport, probeDuplicateRefusal, readCleaningReport, downloadCleaningReport, inspectCleaningDownload | T-5 | Project manager U-140 | download verified on build 702aea5b — 2026-09-30 | `downloadCleaningReport` saves the Arabic CSV (BOM) — QP1-040 retest. |
| t6 | readPunchesForPersonDay, readPairOffers, repairPair | T-6 | Project manager U-140 | repair exercised on build 409d96a0 — 2026-09-30 | `availableIn`/`availableOut`/`readPairOffers` follow the API `paired` marker (any pair, any entry date, superseded included); `repairPair` accepts event ids or alias + IN/OUT Amman date/time, incl. a next-day OUT (QP1-092/093). Never pair a double-punch. |
| t7 | listQueueByKind, openItem, resolveItem, deferItem, escalateItem, decideMidnightPh, attachAuthorisation | T-7 | Project manager U-140 | list/decision verified on build aca13d96 — 2026-09-30 | Waits for the selected queue kind after navigation; the QP1-091 decision was exercised. |
| t8 | createAdjustment, probeCeilingRefusal, readAdjustments | T-8 | Project manager U-140 | persisted history verified on build 702aea5b — 2026-09-30 | `readAdjustments` waits for `GET /attendance/{id}` and returns the persisted rows (BD-A29); actor masked in evidence. |
| e4 | mapUnknownBadge | E-4 | HR U-133 | smoke-verified page-open path on build e4e84ab0 — 2026-09-29 | Smoke does not mutate; QP-1 covers mapping and auto-reprocess counts. |
| a17 | createPersonDayAuthorization | A-17 | Project manager U-140 requester / U-152 authoriser | smoke-verified page-open path on build e4e84ab0 — 2026-09-29 | Smoke does not mutate; QP-1 covers the one-step authorisation with a distinct requester. |
| a8 | listHolidays, addHoliday, confirmHoliday, archiveHoliday, setClientRecognition | A-8 | Admin U-152 | recognition verified on build aca13d96 — 2026-09-30 | `setClientRecognition` scopes the holiday date to the client matrix; the calendar shows the same date in another table. |
| a9 | readRuleSets, forkRuleSet, runCompleteness, dryRun, activateRuleSet | A-9 | Payroll U-104 | verified on build e4e84ab0 — 2026-09-29 (read path smoke) | Mutations not yet smoke-mutated. |
| a10 | readRuleEditor, createRule, editRule, archiveRule | A-10 | Payroll U-104 | verified on build e4e84ab0 — 2026-09-29 (read path smoke) | Mutations not yet smoke-mutated. |
| a11 | readProfiles, cloneProfile, applyProfileToSite | A-11 | Payroll U-104 | verified on build e4e84ab0 — 2026-09-29 (read path smoke) | Clone returned an API error in the harvested run (product; re-check). |
| a21 | listReasonCodes, addReasonCode | A-21 | Admin U-152 | verified on build e4e84ab0 — 2026-09-29 (read path smoke) | |
| r1 | createShiftType, listShiftTypes | R-1 | HR U-133 | verified on build e4e84ab0 — 2026-09-29 (smoke incl. overnight create) | |
| r2 | listCycles, createCycle, generatePatterns | R-2 | HR U-133 | verified on build e4e84ab0 — 2026-09-29 (read path smoke) | |
| r3 | readPatternDays, createPattern, editPattern, editPatternDay | R-3 | HR U-133 | read verified on build e4e84ab0 — 2026-09-29; write smoke case added in s7, not run | Authoring uses named site/department and a dated shift or rest day; `r3-write` smoke requires the guarded admin/roster QA stack. |
| r5 | assign, readAssignments, splitAssignment, closeAssignment | R-5 | HR U-133 | verified on build e4e84ab0 — 2026-09-29 (read path smoke) | Mutations not yet smoke-mutated. |
| t2 | acceptOutOfRosterViaDailySheet (re-export of t1), readDailySheet | T-2 | Admin U-152 | smoke-verified read path on build e4e84ab0 — 2026-09-29 | Read verified on admin/roster and attendance QA clones. |

**Maturity note (29 Sep):** a row marked "read path smoke" or "QP-1 scenarios; no smoke case yet" is usable but not fully proven: the first lane that uses one of its unproven mutations adds the smoke case (`actions/smoke.ts` or `actions/smoke-admin-roster.ts`) and updates this row.
