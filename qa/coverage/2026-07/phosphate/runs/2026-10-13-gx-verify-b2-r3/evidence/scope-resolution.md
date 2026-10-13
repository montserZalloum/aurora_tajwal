# Scope UX action merge resolution

This note records the integration and qb2 behavior retained in the four assigned action files. Each action/helper has one implementation and there are no conflict markers in these working copies. No builds, tests, smokes, browser sessions, or database operations were run here; the parent will run requested checks after staging the resolutions.

## E-2 — `tools/e2e/actions/e2.ts`

Kept integration's read-only `readHireDate`, which reads the date plus visible label, generic guidance, and provenance booleans. Retained qb2 `readPersonFile` aggregate-only profile read and synthetic-only `setDisplayName` correction, alongside the reasoned `setHireDate` write path. `readHireDate` is called by `smoke-e2-hire-date-read.ts`; `setDisplayName` is called by `smoke-e2-display-name.ts` and the qb2 D-01 resume runner.

## E-3 — `tools/e2e/actions/e3.ts`

Kept one exported `chooseSearchableField` implementation with qb2's option/no-result wait and integration's escaped end-anchored version/code match. When a hinted match is absent, label fallback is allowed only when filtering by the requested label leaves one exact label-only option. A visible hint line, decorated label, or other filtered row fails closed; the current E-3 job-title options are label-only. Calls without a catalogue hint retain exact-label and unique-partial-label matching. Restored integration's read-only `inspectCreateContractForm` and `inspectFirstDayCorrectionMode` capabilities; the correction inspector cancels its dialog after reporting mode. Existing E-3 create/amend flows call the searchable helper, `smoke.ts` calls both restored inspectors, and `smoke-e3-job-title-code-fallback.ts` exercises the label-only job-title case.

## E-7 — `tools/e2e/actions/e7.ts`

Kept qb2's draft GET readback and fresh-response, stored-result, resumed-empty, and no-document OCR settlement helpers. Preserved integration's optional `nameAr` for both `createDraft` and `submit`: the create form uses a supplied display name, and submit prefers that name before a synthetic alias or the current draft value. This keeps caller-provided identity stable while retaining the OCR settlement/readback guard. The `nameAr` caller `qa/coverage/2026-07/amco/runs/2026-10-11-run-01/scripts/world-stage1.ts` and the action smoke remain supported. There is one `submit` export; the OCR settlement smoke covers the qb2 helpers.

## R-5 — `tools/e2e/actions/r5.ts`

Kept one shared `choosePatternOption` path for assignment and split. It waits for an exact `patternId` when supplied; otherwise it waits for a full requested pattern or its `YYYY-MM`-stripped base code, prefers the full requested match if present, and rejects ambiguous matches. `assign` retains optional `patternId`, while `splitAssignment` retains `newPatternId`. The selected exact option is checked before submission. Assignment action/smoke and the Scope UX/G24 fixture runners use this path.

## Impact and validation

The parent reported LOW impact for the core E-2/E-3/E-7/R-5 symbols. Fresh-index impacts for `hasUploadedIdDocument`, `advanceToOcrReview`, `resumeToOcrReview`, `correctOcrField`, and `persistOcrReview` were also LOW: their callers are the E-7 submit/resume flow and OCR settlement smoke, with no GitNexus processes affected. Text search confirmed these callers and the run-script callers listed above.

Only the four assigned action files and this resolution note were changed for this merge task. `git diff --check` passed and merge-marker search returned no matches. No files were staged or committed.
