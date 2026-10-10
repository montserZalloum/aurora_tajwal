-- 1240 · L5 — make contract and price-list version groups explicit.
-- Price-list series use min(id) in today's (entity, contract, code) lineage,
-- avoiding a second owner table while keeping deterministic backfills.
DO $migration$
DECLARE
  bad_count bigint;
  bad_ids text;
BEGIN
  WITH RECURSIVE roots AS (
    SELECT cc.id, cc.id AS root_id, cc.client_id AS root_client_id,
           cc.legal_entity_id AS root_legal_entity_id, cc.code AS root_code,
           cc.supersedes_commercial_contract_id, ARRAY[cc.id]::text[] AS seen
      FROM commercial_contract cc
     WHERE cc.supersedes_commercial_contract_id IS NULL
    UNION ALL
    SELECT child.id, roots.root_id, roots.root_client_id, roots.root_legal_entity_id, roots.root_code,
           child.supersedes_commercial_contract_id, roots.seen || child.id
      FROM commercial_contract child
      JOIN roots ON child.supersedes_commercial_contract_id = roots.id
     WHERE NOT child.id = ANY(roots.seen)
  ), mismatch AS (
    SELECT cc.id
      FROM commercial_contract cc
      LEFT JOIN roots r ON r.id = cc.id
     WHERE r.id IS NULL
        OR cc.client_id <> r.root_client_id
        OR cc.legal_entity_id <> r.root_legal_entity_id
        OR cc.code <> r.root_code
  ), duplicate_roots AS (
    SELECT r.root_client_id, r.root_code
      FROM roots r
     WHERE r.id = r.root_id
     GROUP BY r.root_client_id, r.root_code
    HAVING count(DISTINCT r.root_id) > 1
  ), duplicate_root_ids AS (
    SELECT r.id
      FROM roots r
      JOIN duplicate_roots d USING (root_client_id, root_code)
     WHERE r.id = r.root_id
  ), all_mismatch AS (
    SELECT id FROM mismatch
    UNION
    SELECT id FROM duplicate_root_ids
  )
  SELECT count(*), string_agg(id, ', ' ORDER BY id) INTO bad_count, bad_ids FROM all_mismatch;
  IF bad_count > 0 THEN
    RAISE EXCEPTION '1240 cannot map commercial_contract row(s) %: supersedes root and (client_id, code) groups differ or chain is disconnected/cyclic', bad_ids;
  END IF;

  -- A clone whose code changed was a separate resolver lineage before this migration.
  -- Grouping by its own old (entity, contract, code) tuple maps that row unambiguously.
END
$migration$;

ALTER TABLE commercial_contract ADD COLUMN series_id TEXT;
WITH RECURSIVE series AS (
  SELECT id, id AS root_id
    FROM commercial_contract
   WHERE supersedes_commercial_contract_id IS NULL
  UNION ALL
  SELECT child.id, series.root_id
    FROM commercial_contract child
    JOIN series ON child.supersedes_commercial_contract_id = series.id
)
UPDATE commercial_contract cc SET series_id = series.root_id
  FROM series WHERE series.id = cc.id;
ALTER TABLE commercial_contract ALTER COLUMN series_id SET NOT NULL;

ALTER TABLE commercial_contract DROP CONSTRAINT commercial_contract_no_overlap;
ALTER TABLE commercial_contract ADD CONSTRAINT commercial_contract_no_overlap
  EXCLUDE USING gist (
    series_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

CREATE FUNCTION enforce_commercial_contract_series_owner() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM commercial_contract sibling
     WHERE sibling.series_id = NEW.series_id
       AND sibling.id <> NEW.id
       AND (sibling.client_id <> NEW.client_id OR sibling.legal_entity_id <> NEW.legal_entity_id)
  ) THEN
    RAISE EXCEPTION 'commercial contract series % must share client_id and legal_entity_id', NEW.series_id;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER commercial_contract_series_owner
  BEFORE INSERT OR UPDATE OF series_id, client_id, legal_entity_id ON commercial_contract
  FOR EACH ROW EXECUTE FUNCTION enforce_commercial_contract_series_owner();

ALTER TABLE commercial_contract RENAME COLUMN code TO contract_number;
ALTER TABLE commercial_contract ALTER COLUMN contract_number DROP NOT NULL;

ALTER TABLE price_list ADD COLUMN series_id TEXT;
WITH grouped AS (
  SELECT legal_entity_id, commercial_contract_id, code, min(id) AS series_id
    FROM price_list
   GROUP BY legal_entity_id, commercial_contract_id, code
)
UPDATE price_list pl SET series_id = grouped.series_id
  FROM grouped
 WHERE (pl.legal_entity_id, pl.commercial_contract_id, pl.code)
     = (grouped.legal_entity_id, grouped.commercial_contract_id, grouped.code);
ALTER TABLE price_list ALTER COLUMN series_id SET NOT NULL;
CREATE INDEX price_list_series ON price_list (series_id, valid_from DESC);

COMMENT ON COLUMN commercial_contract.series_id IS
  'Root commercial-contract version id; versions share this stable lineage independent of the optional contract_number label.';
COMMENT ON COLUMN price_list.series_id IS
  'Stable version-group id backfilled from the former (legal_entity_id, commercial_contract_id, code) lineage.';
