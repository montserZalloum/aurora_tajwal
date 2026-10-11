-- These names become the human labels after the arbitrary codes are removed. Refuse
-- ambiguous existing live rows before installing the replacement uniqueness guards.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM client
     WHERE archived_at IS NULL
     GROUP BY legal_entity_id, lower(btrim(name_ar))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'cannot drop client.code: duplicate live Arabic client names exist within a legal entity';
  END IF;

  IF EXISTS (
    SELECT 1 FROM site
     WHERE archived_at IS NULL
     GROUP BY client_id, lower(btrim(name_ar))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'cannot drop site.code: duplicate live Arabic site names exist within a client';
  END IF;

  IF EXISTS (
    SELECT 1 FROM site_profile
     GROUP BY legal_entity_id, lower(btrim(name_ar))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'cannot drop site_profile.code: duplicate Arabic profile names exist within a legal entity';
  END IF;
END $$;

CREATE UNIQUE INDEX client_live_name_ar_key
  ON client (legal_entity_id, lower(btrim(name_ar)))
  WHERE archived_at IS NULL;

CREATE UNIQUE INDEX site_live_name_ar_key
  ON site (client_id, lower(btrim(name_ar)))
  WHERE archived_at IS NULL;

CREATE UNIQUE INDEX site_profile_name_ar_key
  ON site_profile (legal_entity_id, lower(btrim(name_ar)));

ALTER TABLE client DROP COLUMN code;
ALTER TABLE site DROP COLUMN code;
ALTER TABLE site_profile DROP COLUMN code;
