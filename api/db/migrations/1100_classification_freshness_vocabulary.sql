-- Classification freshness (30 Sep 2026): the run-trigger and request-source vocabulary.
--
-- Written once, ahead of the lanes that use it, because both CHECKs are rebuilt in full:
-- two migrations each rebuilding the same list would silently drop the other's value.
--
--   classification_run.trigger_kind      + contract_change  (an employment-contract amend
--                                                            re-keys or changes a classifier
--                                                            input of existing days)
--                                        + sweep            (the coverage sweep re-queued a
--                                                            gap in an open/reopened month)
--   classification_request.source_kind   + sweep            (same, on the durable queue)
--                                        + rule_activation  (an activation's department-month
--                                                            work, drained in the background)
--
-- Mirrors packages/contracts/src/classification/source.ts and requests.ts.

ALTER TABLE classification_run
  DROP CONSTRAINT classification_run_trigger_kind_check;
ALTER TABLE classification_run
  ADD CONSTRAINT classification_run_trigger_kind_check
    CHECK (trigger_kind IN ('manual', 'attendance_change', 'roster_change',
                            'authorisation_change', 'holiday_change', 'midnight_decision',
                            'payroll_run', 'rule_activation', 'import',
                            'contract_change', 'sweep'));

ALTER TABLE classification_request
  DROP CONSTRAINT classification_request_source_kind_check;
ALTER TABLE classification_request
  ADD CONSTRAINT classification_request_source_kind_check
    CHECK (source_kind IN ('import', 'import_rerun', 'badge_reprocess', 'manual', 'backfill',
                           'sweep', 'rule_activation'));
