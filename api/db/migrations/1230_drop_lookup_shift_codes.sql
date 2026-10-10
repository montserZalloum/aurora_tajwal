-- User-facing lookup labels are their names. Keep ISO nationality, grade letters,
-- cycle vocabulary, and roster-pattern identity codes intact.
DO $$
DECLARE
  duplicate_row RECORD;
BEGIN
  SELECT legal_entity_id, lower(btrim(name_ar)) AS normalized_name INTO duplicate_row
    FROM job_title WHERE archived_at IS NULL
   GROUP BY legal_entity_id, lower(btrim(name_ar)) HAVING count(*) > 1 LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Cannot remove job_title.code: duplicate live Arabic name % in legal entity %',
      duplicate_row.normalized_name, duplicate_row.legal_entity_id;
  END IF;

  SELECT table_name, normalized_name INTO duplicate_row FROM (
    SELECT 'contract_type'::text AS table_name, lower(btrim(name_ar)) AS normalized_name
      FROM contract_type WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
    UNION ALL
    SELECT 'bank', lower(btrim(name_ar)) FROM bank WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
    UNION ALL
    SELECT 'allowance_type', lower(btrim(name_ar)) FROM allowance_type WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
    UNION ALL
    SELECT 'settlement_category', lower(btrim(name_ar)) FROM settlement_category WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
    UNION ALL
    SELECT 'non_labor_kind', lower(btrim(name_ar)) FROM non_labor_kind WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
    UNION ALL
    SELECT 'exchange_house', lower(btrim(name_ar)) FROM exchange_house WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
  ) duplicates LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Cannot remove lookup codes: duplicate live Arabic name % in %',
      duplicate_row.normalized_name, duplicate_row.table_name;
  END IF;

  SELECT legal_entity_id, COALESCE(site_id, '<catalogue>') AS scope, lower(btrim(name_ar)) AS normalized_name
    INTO duplicate_row FROM shift_type WHERE retired_at IS NULL
   GROUP BY legal_entity_id, COALESCE(site_id, '<catalogue>'), lower(btrim(name_ar)) HAVING count(*) > 1 LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Cannot remove shift_type.code: duplicate live Arabic name % in scope % for legal entity %',
      duplicate_row.normalized_name, duplicate_row.scope, duplicate_row.legal_entity_id;
  END IF;
  SELECT catalogue.legal_entity_id, lower(btrim(catalogue.name_ar)) AS normalized_name
    INTO duplicate_row
    FROM shift_type catalogue JOIN shift_type site_row
      ON site_row.legal_entity_id = catalogue.legal_entity_id
     AND site_row.site_id IS NOT NULL AND catalogue.site_id IS NULL
     AND site_row.retired_at IS NULL AND catalogue.retired_at IS NULL
     AND lower(btrim(site_row.name_ar)) = lower(btrim(catalogue.name_ar))
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Cannot remove shift_type.code: site and catalogue share live Arabic name % for legal entity %',
      duplicate_row.normalized_name, duplicate_row.legal_entity_id;
  END IF;
END $$;

CREATE UNIQUE INDEX job_title_name_ar_entity_live_key
  ON job_title (legal_entity_id, lower(btrim(name_ar))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX contract_type_name_ar_live_key
  ON contract_type (lower(btrim(name_ar))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX bank_name_ar_live_key
  ON bank (lower(btrim(name_ar))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX allowance_type_name_ar_live_key
  ON allowance_type (lower(btrim(name_ar))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX settlement_category_name_ar_live_key
  ON settlement_category (lower(btrim(name_ar))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX non_labor_kind_name_ar_live_key
  ON non_labor_kind (lower(btrim(name_ar))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX exchange_house_name_ar_live_key
  ON exchange_house (lower(btrim(name_ar))) WHERE archived_at IS NULL;

-- Site-scoped types can fall back to a catalogue entry, so their live names cannot
-- shadow either another row at that site or a catalogue row.
CREATE OR REPLACE FUNCTION shift_type_name_live_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.retired_at IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(
      NEW.legal_entity_id || ':' || lower(btrim(NEW.name_ar)), 0));
  END IF;
  IF NEW.retired_at IS NULL AND EXISTS (
    SELECT 1 FROM shift_type other
     WHERE other.id <> NEW.id AND other.legal_entity_id = NEW.legal_entity_id
       AND other.retired_at IS NULL
       AND lower(btrim(other.name_ar)) = lower(btrim(NEW.name_ar))
       AND (other.site_id IS NULL OR NEW.site_id IS NULL OR other.site_id = NEW.site_id)
  ) THEN
    RAISE unique_violation USING CONSTRAINT = 'shift_type_name_live';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER shift_type_name_live_guard
  BEFORE INSERT OR UPDATE OF legal_entity_id, site_id, name_ar, retired_at ON shift_type
  FOR EACH ROW EXECUTE FUNCTION shift_type_name_live_guard();

DROP INDEX shift_type_code_live;
ALTER TABLE job_title DROP CONSTRAINT job_title_code_key;
ALTER TABLE contract_type DROP CONSTRAINT contract_type_code_key;
ALTER TABLE bank DROP CONSTRAINT bank_code_key;
ALTER TABLE allowance_type DROP CONSTRAINT allowance_type_code_key;
ALTER TABLE settlement_category DROP CONSTRAINT settlement_category_code_key;
ALTER TABLE non_labor_kind DROP CONSTRAINT non_labor_kind_code_key;
ALTER TABLE exchange_house DROP CONSTRAINT exchange_house_code_key;
ALTER TABLE shift_type DROP COLUMN code;
ALTER TABLE job_title DROP COLUMN code;
ALTER TABLE contract_type DROP COLUMN code;
ALTER TABLE bank DROP COLUMN code;
ALTER TABLE allowance_type DROP COLUMN code;
ALTER TABLE settlement_category DROP COLUMN code;
ALTER TABLE non_labor_kind DROP COLUMN code;
ALTER TABLE exchange_house DROP COLUMN code;
