-- 0106 · the two identity guards: draft persons and the primary contract
--
-- Both of these are rules the UI could enforce and must not be the only thing that does.
-- The phase-1 README lists "the draft person leaks into payroll" as a named risk, and
-- FR-EMP-8 is unambiguous: a draft cannot hold a contract or receive a payment. A screen
-- that hides the button is not that guarantee — bulk mobilization, the seed, an import
-- and phase 3's sync replay all write contracts without going near the screen.
--
-- Kept in their own migration (CONVENTIONS §3, one concern each) because they are
-- behaviour rather than shape, and because the FK from person.primary_contract_id back
-- to employment_contract can only be added once both tables exist — 0103 creates them in
-- one file but the two reference each other, so the column went in bare and is completed
-- here.

-- --------------------------------------------- a draft person holds no contract
CREATE OR REPLACE FUNCTION employment_contract_rejects_draft_person() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  person_status TEXT;
BEGIN
  SELECT status INTO person_status FROM person WHERE id = NEW.person_id;

  IF person_status = 'draft' THEN
    RAISE EXCEPTION
      'person % is a draft and cannot hold an employment contract (FR-EMP-8); approve the onboarding draft first',
      NEW.person_id
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER employment_contract_draft_person_guard
  BEFORE INSERT OR UPDATE OF person_id ON employment_contract
  FOR EACH ROW EXECUTE FUNCTION employment_contract_rejects_draft_person();

COMMENT ON FUNCTION employment_contract_rejects_draft_person() IS
  'FR-EMP-8. A person created by field onboarding or bulk mobilization exists — he is on '
  'site, he is working — but he is not yet somebody the payroll knows how to pay. HR '
  'approval assigns the master job number and moves him to probation; until then this '
  'trigger is what makes "cannot hold a contract" true of every write path rather than of '
  'the one screen somebody remembered.';

-- ------------------------------------------------- exactly one primary contract
-- The mirror of person.primary_contract_id. Scoped to `active` rather than to a date
-- expression because a partial index predicate must be IMMUTABLE: `effective_to > today`
-- is not, and an index that silently stops being enforced when the clock moves is worse
-- than none. Closing a contract sets status = 'ended', which releases the slot.
CREATE UNIQUE INDEX employment_contract_one_primary
  ON employment_contract (person_id)
  WHERE is_primary AND status = 'active';

ALTER TABLE person
  ADD CONSTRAINT person_primary_contract_fk
  FOREIGN KEY (primary_contract_id) REFERENCES employment_contract(id);

COMMENT ON COLUMN person.primary_contract_id IS
  'The mirror of the single is_primary live contract, and the fallback target of the '
  'FR-EMP-15 attribution chain when a punch cannot be attributed to a specific contract. '
  'Phase 5''s ss_allocation falls back to the earliest active contract when the primary is '
  'inactive for the month.';
