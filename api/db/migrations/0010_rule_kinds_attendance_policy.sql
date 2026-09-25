-- 0010 · rule kinds `lateness_policy` and `absence_policy` (attendance-policy review, 24 Sep 2026)
--
-- `rule.kind` is a closed vocabulary (CONVENTIONS §3: an enum-like column is TEXT with a
-- CHECK, so a new value is a migration). The two kinds are measurement policies read by the
-- attendance day-facts module — how a late arrival is counted, and how an unattended work day
-- held by an unresolved review item is classified. Neither moves money.
--
-- In the phase-0 range because the constraint is 0006's: a fix to a phase's schema is a new
-- migration in that phase's range, and the migrator applies any file not yet applied.
-- The constraint keeps 0006's auto-generated name so every existing reader of it still finds it.

ALTER TABLE rule DROP CONSTRAINT rule_kind_check;

ALTER TABLE rule
  ADD CONSTRAINT rule_kind_check CHECK (kind IN (
    'pay_model', 'rest_proration', 'ph_multiplier', 'rest_day_multiplier',
    'holiday_allowance', 'ot_rule', 'ot_authorization', 'rounding',
    'allowance_proration', 'ss_policy', 'ss_allocation', 'leave_policy',
    'qualifying_day', 'grace_policy', 'transition_day', 'midnight_ph',
    'billing_recognition', 'billing_ot', 'fingerprint_exempt_policy',
    'queue_sla', 'correction_policy', 'income_tax', 'eos',
    'classification_source',
    'lateness_policy', 'absence_policy'));
