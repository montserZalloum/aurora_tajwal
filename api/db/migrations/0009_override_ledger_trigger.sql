-- 0009 · override_to_ledger — the trigger that makes the ledger entry impossible
--        to forget (P0-T06; tasks.md names this 0008, already taken by
--        0008_platform.sql, so it lands here instead)
--
-- Third meeting §5.2, restated once more because this migration is the part that
-- enforces it: `override` is the ACTION (state, approver, mandatory reason, a
-- money effect computed and shown BEFORE approval); `exception_ledger_entry` is the
-- immutable RECORD a deviation leaves once it actually took effect.
--
-- The state transition and the ledger write are not two steps a service performs
-- in order — they are ONE transaction, guaranteed by a trigger rather than by
-- discipline, because "a service that remembers to insert both is a service that
-- will one day forget" (P0-T06 brief). Whatever writes `status = 'applied'` — the
-- OverrideService in kernel/audit, a future phase-5 job, a migration backfill, a
-- psql session fixing a bad row — gets a ledger entry it did not ask for and
-- cannot skip.
--
-- Actor attribution: the override row keeps who APPROVED (`approved_by`) and who
-- VOIDED (`voided_by`) forever — BR-16's whole point — but has no `applied_by`
-- column, because in phase 5 the thing that runs apply() is often a payroll job,
-- not a person, and that is a fact about the RUN, not about the override. The
-- caller may say who is actually applying/voiding through a transaction-local
-- setting (`tajwal.ledger_actor_id`, set with `set_config(..., true)` so it can
-- never leak past the transaction that set it); the trigger prefers that and falls
-- back to `approved_by` / `voided_by` when it is unset — which is exactly what a
-- direct SQL transition, bypassing the service, does (proven by the schema tests
-- in override-ledger.spec.ts that flip `status` with plain UPDATEs and never set
-- the session variable).

CREATE FUNCTION override_to_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  actor TEXT;
BEGIN
  IF NEW.status = 'applied' AND OLD.status IS DISTINCT FROM 'applied' THEN
    actor := COALESCE(current_setting('tajwal.ledger_actor_id', true), NEW.approved_by);
    INSERT INTO exception_ledger_entry
      (id, override_id, kind, actor_id, subject_ref, computed_value, applied_value,
       delta, reason_code_id, note, legal_entity_id)
    VALUES (
      gen_random_uuid()::text, NEW.id, 'applied', actor,
      NEW.subject_ref, NEW.computed_value, NEW.applied_value,
      NEW.money_effect, NEW.reason_code_id, NEW.note, NEW.legal_entity_id
    );
  ELSIF NEW.status = 'void' AND OLD.status IS DISTINCT FROM 'void' THEN
    actor := COALESCE(current_setting('tajwal.ledger_actor_id', true), NEW.voided_by);
    -- The reversal negates the effect (sign convention: applied minus computed, so
    -- a positive figure means the deviation cost more than the rule said); it does
    -- not touch the 'applied' row written above, which is why it carries the
    -- void's own reason code rather than the original one (spec §2.7, PD-8).
    INSERT INTO exception_ledger_entry
      (id, override_id, kind, actor_id, subject_ref, computed_value, applied_value,
       delta, reason_code_id, note, legal_entity_id)
    VALUES (
      gen_random_uuid()::text, NEW.id, 'reversal', actor,
      NEW.subject_ref, NEW.computed_value, NEW.applied_value,
      -NEW.money_effect, NEW.void_reason_code_id, NEW.note, NEW.legal_entity_id
    );
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION override_to_ledger IS
  'Fires on every UPDATE OF status on "override". Writes the applied entry once, '
  'the reversal once, in the same transaction as the state change — never as a '
  'separate step a caller could omit.';

CREATE TRIGGER override_to_ledger
  AFTER UPDATE OF status ON "override"
  FOR EACH ROW EXECUTE FUNCTION override_to_ledger();
