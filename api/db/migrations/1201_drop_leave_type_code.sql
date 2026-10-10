DO $$
BEGIN
  IF EXISTS (
    SELECT lower(btrim(name_ar)), legal_entity_id
      FROM leave_type
     WHERE archived_at IS NULL
     GROUP BY lower(btrim(name_ar)), legal_entity_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'cannot drop leave_type.code: duplicate normalized Arabic names exist within a legal entity';
  END IF;
END
$$;

ALTER TABLE leave_type DROP CONSTRAINT leave_type_entity_code;
ALTER TABLE leave_type DROP COLUMN code;

CREATE UNIQUE INDEX leave_type_entity_name
  ON leave_type (legal_entity_id, lower(btrim(name_ar)))
  WHERE archived_at IS NULL;
