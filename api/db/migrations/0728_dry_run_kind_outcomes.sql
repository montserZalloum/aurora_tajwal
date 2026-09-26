-- 0728 · RE-008/PD-568 — the dry run's per-kind outcome table
--
-- The old dry run priced only `pay_model.monthly`; every other kind (25 of 26) and every
-- non-monthly subject (shifts/daily_wage/lump_sum/all_or_prorate/flat_cycle) was reported
-- `skipped`, and the headline `summary.changed_subjects` read 0 — which is
-- indistinguishable, on an A-9 screen, from "no effect" (RE-008, rules-engine QA run 01).
--
-- `kind_outcomes` is the report's promise that EVERY one of the 26 kinds always says
-- something concrete: a real computed outcome, or (rarely, and only with a named reason)
-- `not_previewable`. Never a silent absence and never folded into the legacy
-- `changed_subjects` count, which stays exactly as it was (kernel/rules/dry-run/dry-runner.ts
-- keeps writing it, byte-identical, for every P0-P5 gate that already pins its shape).
--
-- `truncated` is the honest flag for the one cost bound this lane's new preview engine
-- accepts (kind-preview.ts's `MAX_ACCOUNTING_PERIODS`): a dry run over a legal entity with
-- more open accounting-period rows for the requested month than the bound previews only the
-- first N and says so here, rather than silently pricing a partial population.

ALTER TABLE dry_run_report
  ADD COLUMN kind_outcomes JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN truncated     BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN dry_run_report.kind_outcomes IS
  'RE-008/PD-568. One entry per RULE_KIND (packages/contracts/src/rules/kinds.ts), always — '
  '{kind, changed, status: computed|not_previewable, outcome?, reason?}. status="computed" '
  'always carries a non-empty outcome shaped for that kind''s family (payroll line deltas, '
  'day-classification bucket counts, attendance payable-seconds counts, T-4 policy-resolution '
  'diffs, open queue items, affected billable lines). status="not_previewable" is refused '
  'unless reason names a specific, real obstacle — never used as a stand-in for "0 changed".';

COMMENT ON COLUMN dry_run_report.truncated IS
  'RE-008/PD-568. True when this dry run''s affected-contract computation hit its bound '
  '(more open accounting periods existed for the requested month than the preview engine '
  'processed) — never silent about a partial population.';
