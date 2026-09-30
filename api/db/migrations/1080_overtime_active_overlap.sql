-- PD-619: one active overtime grant per person (across person_day/person_period)
-- or per scope and overlapping inclusive dates. Revoked and expired history stays.
-- btree_gist is installed by 0001. The lane seed was checked before this migration:
-- zero conflicting active pairs, so no historical row is deleted or rewritten.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'overtime_authorization_active_no_overlap'
  ) THEN
    ALTER TABLE overtime_authorization
      ADD CONSTRAINT overtime_authorization_active_no_overlap
      EXCLUDE USING gist (
        legal_entity_id WITH =,
        (CASE WHEN scope_kind IN ('person_day', 'person_period') THEN 'person' ELSE scope_kind END) WITH =,
        scope_ref WITH =,
        daterange(from_date, to_date, '[]') WITH &&
      ) WHERE (status = 'authorised');
  END IF;
END
$$;
