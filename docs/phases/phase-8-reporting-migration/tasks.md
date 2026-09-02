# Phase 8 — tasks

Owner `orchestrator` = Opus 5, the orchestrator, does it directly. Owner `implementer` = Kimi K3 at max effort (Sonnet 5 fallback per `ORCHESTRATION.md` §3), from a brief written with the §7 template, against tests that already exist and fail. Sizes are implementer hours (≤ 2 h each).

## Wave 0 — orchestrator only

| Id | Title | Owner | Depends | Files | Done when |
|---|---|---|---|---|---|
| P8-T01 | Schema shape + failing gate tests | orchestrator | phase 7 gate green | migrations `NNNN_p8_migration.sql` (batch, plan + CHECKs, installment, control total, `person.ss_enrolled_on`, `override.source_ref`, `advance.opening_balance_plan_id`, `advance_installment.migration_posted`), `NNNN_p8_reporting.sql` (semantic_field, report_template, client_template_binding, report_run, report_run_row partitioned, report_schedule), read-model view stubs; `api/test/gates/p8/*.spec.ts` (all of gate §2), `api/test/cases/l/l01…l10-*.spec.ts`, `api/test/fixtures/p8/*` (batch, control totals, register, EOS person, bidi fixtures, L sheets generator) | migrations apply on a fresh DB; every new test is red for the right reason |
| P8-T02 | Contracts + semantic catalog | orchestrator | T01 | `packages/contracts/src/reporting/{definition,semantic}.ts` (FilterTree extension of the targeting grammar, template definition, run/totals shapes), `packages/contracts/src/migration/{plan,control-total}.ts` (per-kind Zod with the same rules as the CHECKs), `api/db/seed/semantic-fields.ts` (the exposed field list with visibility bindings — a security surface, so the orchestrator decides it), `reason-codes.migration.ts` | contracts compile; the seed list reviewed against `field_visibility` |

## Wave 1 — fan out (≤ 3 Kimi lanes + Sonnet for the rest)

| Id | Title | Owner | Depends | Files | Tests to make green | Notes for the brief |
|---|---|---|---|---|---|---|
| P8-T03 | Read models + semantic registry + scope/visibility | implementer | T02 | `api/src/surfaces/reporting/read-models/*.sql`, `semantic.service.ts` | `gates/p8/semantic-visibility.spec.ts`, `scope-in-reports.spec.ts` | views expose scope columns; hidden fields unselectable; masked values masked in rows |
| P8-T04 | Query builder + totals with row counts | implementer | T02, T03 | `api/src/surfaces/reporting/query/*` (definition → SQL, CTE for totals, paging) | `gates/p8/inv-09-report-totals.spec.ts`, `filter-property.spec.ts` (SQL ≡ predicate on 1,000 rows), `ratio-not-summable.spec.ts` | totals in the same statement as rows; `unfiltered_row_count` for preview |
| P8-T05 | Opening-balance batch, plans, installments, verification, posting | implementer | T02 | `api/src/surfaces/migration/{batch,plan,posting}.service.ts` | `gates/p8/advance-plan-balance-br12.spec.ts`, `four-eyes.spec.ts`, `opening-balance-post-close.spec.ts`, `posting-transaction.spec.ts`, `sick-balance-rejected.spec.ts` | installment split with remainder on the last; post is one transaction; guard §2.5 |
| P8-T06 | Paste-from-Excel diff + Group L validators | implementer | T05 | `api/src/surfaces/migration/paste/*` (mapping, parsers, diff, apply) | `cases/l/l01…l10-*.spec.ts`, `gates/p8/paste-diff-applies-nothing.spec.ts` | keyed on job number; sheet totals ignored; units explicit; nothing guessed |
| P8-T07 | Audit explorer API | implementer | T02 | `api/src/kernel/audit/explorer.{controller,service}.ts` | `gates/p8/audit-explorer.spec.ts` | six kinds + rule_set; server-side diff; reads toggle; cross-partition |

## Wave 2 — runner, exports, fixed reports (after T03–T05)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P8-T08 | Report runs (pg-boss, SSE, rows, history) + schedules → N-1 | implementer | T04 | `api/src/surfaces/reporting/{run,schedule}.service.ts`, controllers | `gates/p8/report-run-lifecycle.spec.ts`, `schedule-notifications.spec.ts` | scope snapshot on the run; no email path (grep) |
| P8-T09 | Excel export (ExcelJS) | implementer | T08 | `api/src/surfaces/reporting/export/xlsx.ts` | `gates/p8/bidi-excel.spec.ts`, `export-masked.spec.ts` | RTL sheet; numeric cells from `Decimal`; info sheet with row counts |
| P8-T10 | PDF export (Playwright + print routes) | implementer | T08 | `api/src/surfaces/reporting/export/pdf.ts`, `app/src/print/*.tsx`, fonts | `gates/p8/bidi-pdf.spec.ts`, `print-token.spec.ts` | same React components; embedded Arabic font; single-use token |
| P8-T11 | Fixed reports catalog + RP-3 + reconciliation + hire-date coverage + EOS rendering | implementer | T04, T05 | `api/src/surfaces/reporting/fixed/*.ts` | `gates/p8/reconciliation-control-totals.spec.ts`, `eos-hand-calculation.spec.ts`, `exceptions-ledger-report.spec.ts`, `fixed-catalog-complete.spec.ts` | zero tolerance; explained ≠ match; every key from spec §2.4 registered with `review_state` |
| P8-T12 | Standing-override migration | implementer | T05 | `api/src/surfaces/migration/overrides.service.ts`, `ops/migration/standing-overrides.csv` (fixture), person-scope rule drafting | `gates/p8/override-migration.spec.ts` | `source_ref` mandatory; `MIG-UNEXPLAINED` → chase list; ledger via phase 0 trigger |

## Wave 3 — screens, suites, records (after T08–T12)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P8-T13 | Wire RP-1 | implementer | T04, T08 | `app/src/api/reporting.ts`, `RP1ReportDesigner.tsx` | `app/test/pages/rp1.spec.tsx` | no client-side totals (gate grep); ratio fields disabled in totals; publish/fork |
| P8-T14 | Wire RP-2 | implementer | T08, T09, T10 | `RP2ReportRunner.tsx` | `app/test/pages/rp2.spec.tsx` | SSE progress; exports via API links; `review_state` badges |
| P8-T15 | Wire RP-3 + RP-4 | implementer | T07, T11 | `app/src/api/audit.ts`, `RP3Exceptions.tsx`, `RP4AuditExplorer.tsx` | `app/test/pages/rp3.spec.tsx`, `rp4.spec.tsx` | RP-3 read-only; the six kinds; server diff |
| P8-T16 | Wire E-9 | implementer | T05, T06, T11 | `app/src/api/migration.ts`, `E09OpeningBalances.tsx`, paste/mapping/diff components under `app/src/pages/employee/opening-balances/` | `app/test/pages/e09.spec.tsx` | zero-tolerance card; explain drawer; post confirm; locked when posted |
| P8-T17 | Bidi suite baselines, perf budgets, numbered records, migration runbook | implementer | T09, T10, T11 | `api/test/perf/p8/*.perf.ts`, `api/test/fixtures/p8/bidi-baselines/*`, `docs/ops/records/*.md`, `docs/ops/migration-runbook.md` | perf files run; baselines approved by the orchestrator | budgets from spec §7; runbook = batch → entry → verify → reconcile → post → sign-off |

## Gate

| Id | Title | Owner | Depends | Done when |
|---|---|---|---|---|
| P8-T18 | Run `gate.md`, record, hand off to P8b | orchestrator | all | every automated item green, manual items checked in the running app incl. a real paste with a deliberate typo caught by reconciliation, perf lines recorded, `STATUS.md` updated with the handoff and the `awaiting_customer_layout` list |

## Customer-template tasks (created when the templates arrive)

`P8-TPL-nn` — one per delivered template: map it onto a root (or add `semantic_field` rows), author the `layout`, bind it per client, set `review_state = reviewed`, add its bidi baseline. These do not block the gate (gate §6).

## Notes on sequencing

- T03 and T05 are independent; T06 and T07 need only their parents. Keep three Kimi lanes on T03/T05/T07 while T04 waits for T03.
- T09 and T10 share the export interface defined in T08; they are separate lanes once T08 lands.
- T11 touches phase 5/7 read models only through views created in T03; if a view is missing, add it in T03's lane, not in T11.
- The E-9 wiring (T16) is the largest screen task; if it exceeds 2 h, split it: T16a plans/cards/verify, T16b paste/diff, T16c reconciliation/post.
