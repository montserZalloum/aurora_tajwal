# Verifier notes (orchestrator) — these override the lane reports

Base: detached worktree at cc909cb0 (main HEAD, 28 Sep 2026). The live main working tree had uncommitted edits in other sessions (T-1, T-2, T-4, T-6, E-2, E-3, R-4, R-5, R-7, Trace UI, classification trace-builder) and unmerged branches (manual attendance, coverage exception R-12). The map describes cc909cb0 only; say so in README and wherever a lane notes a branch-only feature.

## L3 — attendance & classification

Spot-checked (CONFIRMED): roster-null classification split (`api/src/operations/classification/**/roster-comparison.ts:53-62`), T-7 closed-month callout «الشهر مقفل — التصحيح عبر الفروقات» (`T07…:648`), T-2 «لا كشف لهذا اليوم بعد» (`T02DailySheet.tsx:414,424`), «الكشف موقَّع» (`:565`), registry header says 14 but declares 15 T screens (`screens.ts:123`), manual-attendance programme absent from cc909cb0.

CORRECTIONS:
- V-L3-1 (precision fix): BOTH `biotime_export` and `filo_xls` need a registered device, but by different mechanisms. `filo_xls`: the FILO sheet carries no device identity, so the import must name a registered device (`ctx.deviceId`); without one it is refused before insert («a filo_xls ingest requires ctx.deviceId», `import.service.ts:1702-1709`, DB `import_batch_filo_names_a_device` 0300:104-105) and every punch takes that device's serial (`:1725`). Non-FILO file sources: serials come from the rows; if any serial was never seen on a registered device the whole batch is recorded `failed` with «unknown device serial(s)…» (`:1730-1758`, guard `sourceKind !== 'filo_xls'`). Do not say the unknown-serial whole-batch failure applies to FILO.

## L2 — workforce & roster

Spot-checked (CONFIRMED): no desktop person-create form — E-1 is list/search only, the only app call to `/persons` is a GET in P-12; `POST /persons` (`person.controller.ts:139-146`) is API-only; E-7 and E-8 require a site (`0104_person_adjacent.sql:87,113` `site_id NOT NULL`); TopBar «ملف موظف جديد» (Ctrl+N, `app/src/shell/TopBar.tsx:13`) opens E-2 with no id — a blank workspace, NOT a create form (`E02EmployeeFile.tsx:103`). Record the TopBar item as a navigation gap (label promises creation; no creation happens). R-12 / PD-579 absent at cc909cb0 (branch only). PD-580 cycle-backed assignments present.

## L1 — platform/admin/personas

Spot-checked (CONFIRMED): rule-set `AuthorActivatorSame` 409 applies only while more than one staff account exists (`activation.service.ts:436-453`); OT authorisation `SegregationOfDuties` requested_by ≠ authoriser (`overtime-authorization.controller.ts:95-104`); 12 roles in `api/test/authz/matrix.ts:63`.

## L4 — payroll/close/billing

Spot-checked (CONFIRMED): run requires open/reopened period (`run/service.ts:143-149`); classification waiver `payroll.run.override_classification` held only by super_admin + project_manager, accountant denied (`matrix.ts:1870-1877`); close SameActor incl. delegates (`periods.service.ts:185-193`); manual entry refused up front on closed month (`manual-entry.service.ts:80-85`); P-2 closed-month callout text (`P02PayrollRun.tsx:589`); «After a month closes the path is فروقات, never an edit» (`closed-month-controls.spec.ts:16-17`).

## L5 — evidence

L5's first pass said qa/rules-engine-runs, qa/gap-retests, qa/screen-coverage-before-run-02.md and full-lifecycle run-02 were absent. They exist UNTRACKED in the owner's live tree (not committed at cc909cb0); their Markdown was copied into this worktree and L5 re-ran a delta pass. COVERAGE-GAPS.md must label evidence from these sources as "untracked QA material in the owner's working tree, 26–28 Sep 2026".

## Synthesis review (orchestrator, applied directly to the final files)

- Evidence-tier roll-up: the per-screen rows of L5 §2 are authoritative — (d) 6: A-8, T-1, T-4, T-5, P-2, P-4; (c) 71; (b) 4: A-16, E-6, E-10, T-15; (e) 4: E-9, RP-1, RP-2, RP-3. Verified that E-9 and RP-1…RP-3 have no app page spec and that their gate codes (`payroll.opening_balance.manage`, `reporting.report_definition.manage`, `reporting.report.run`, `reporting.exception.read`) are absent from `api/test/authz/matrix.ts` — no seeded role can open them.
- DEPENDENCIES Q6: «no resolved blockers» → «no unresolved blockers»; classification-coverage-as-close-blocker re-cited to `close/support.ts:27,182-185,237-240` (the coverage reader lines cited before are the closed-month skip, not the close gate).
- WF-46 absence: absence is a read-time day fact from the `absence_policy` rule (`day-facts.ts:65-66,399`), consumed only by T-4 and the rules dry-run; payroll does not read it. The synthesis had said "derived by classification".
- WF-50 negative net: confirmed it rides the override ledger (`P04/NegativeNetDecision.tsx:5`) and the approver ≠ proposer check (`overrides/service.ts:1258-1259`).
- PERSONAS role table: allowed-permission counts match `matrix.ts` exactly for all 12 roles.
