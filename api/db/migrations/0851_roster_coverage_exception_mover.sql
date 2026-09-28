-- W3-14 / FR-EMP-5: the coverage exception's two person columns must follow their man
-- through a merge. 0745 makes the header immutable "except for its decision" and raises on
-- any change of `person_id`; the same life applies to `absent_person_id` (the absent
-- colleague the row is about). 0745 is already applied and is NOT edited — this migration
-- replaces only its trigger FUNCTION, keeping the trigger itself and every other rule.
--
-- The one permitted change: a MERGE repointing the old person onto the survivor. The
-- predicate is `person.merged_into_person_id` of the OLD value equal to the NEW value.
-- `MergeService.execute` archives the merged person (writes that redirect) BEFORE its movers
-- run, so the predicate is already true when the mover's UPDATE fires — see the ordering
-- comment in `kernel/identity/merge/merge.service.ts`. Every other immutable column is
-- unchanged, and a direct UPDATE onto an unrelated person is still refused.

CREATE OR REPLACE FUNCTION roster_coverage_exception_lifecycle() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'a coverage exception is created pending, never %', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- The identifying columns never change — a different window or a different distribution
  -- is a new request (0745). The person columns are handled below: a merge may repoint them.
  IF (NEW.employment_contract_id, NEW.from_date, NEW.to_date, NEW.reason,
      NEW.baseline_seconds, NEW.proposed_seconds, NEW.baseline_hash, NEW.requested_by,
      NEW.requested_at, NEW.legal_entity_id)
     IS DISTINCT FROM
     (OLD.employment_contract_id, OLD.from_date, OLD.to_date, OLD.reason,
      OLD.baseline_seconds, OLD.proposed_seconds, OLD.baseline_hash, OLD.requested_by,
      OLD.requested_at, OLD.legal_entity_id) THEN
    RAISE EXCEPTION 'coverage exception % is immutable except for its decision', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- W3-14: `person_id` may move ONLY onto the person the OLD one was merged into.
  IF NEW.person_id IS DISTINCT FROM OLD.person_id
     AND (SELECT p.merged_into_person_id FROM person p WHERE p.id = OLD.person_id)
         IS DISTINCT FROM NEW.person_id THEN
    RAISE EXCEPTION 'coverage exception % is immutable except for its decision', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- W3-14: same rule for the absent colleague the row names (`absent_person_id`).
  IF NEW.absent_person_id IS DISTINCT FROM OLD.absent_person_id
     AND (SELECT p.merged_into_person_id FROM person p WHERE p.id = OLD.absent_person_id)
         IS DISTINCT FROM NEW.absent_person_id THEN
    RAISE EXCEPTION 'coverage exception % is immutable except for its decision', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending'  AND NEW.status IN ('approved', 'rejected', 'cancelled', 'invalidated'))
    OR (OLD.status = 'approved' AND NEW.status IN ('revoked', 'invalidated'))
  ) THEN
    RAISE EXCEPTION 'coverage exception % cannot move from % to %', OLD.id, OLD.status, NEW.status
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END
$$;

COMMENT ON FUNCTION roster_coverage_exception_lifecycle() IS
  'The coverage exception lifecycle: created pending, the status machine, the identifying '
  'columns immutable — EXCEPT that a merge may repoint `person_id` / `absent_person_id` onto '
  'the survivor (`person.merged_into_person_id` of the OLD person equals the NEW value), the '
  'one claim about a person that follows him on merge (W3-14, FR-EMP-5).';
