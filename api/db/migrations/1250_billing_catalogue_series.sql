-- Give dated invoice templates and non-labor items stable identities across versions.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM invoice_template
     GROUP BY legal_entity_id, code
    HAVING count(DISTINCT COALESCE(commercial_contract_id, '<shared>')) > 1
  ) THEN
    RAISE EXCEPTION 'invoice_template series backfill blocked: one (legal_entity_id, code) group points at multiple commercial contracts';
  END IF;
END
$$;

CREATE TABLE invoice_template_series (
  id TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL REFERENCES legal_entity(id),
  commercial_contract_id TEXT REFERENCES commercial_contract(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO invoice_template_series (id, legal_entity_id, commercial_contract_id)
SELECT 'its_' || min(id), legal_entity_id, min(commercial_contract_id)
  FROM invoice_template
 GROUP BY legal_entity_id, code;

ALTER TABLE invoice_template ADD COLUMN series_id TEXT;
UPDATE invoice_template t
   SET series_id = s.id
  FROM invoice_template_series s
 WHERE s.legal_entity_id = t.legal_entity_id
   AND s.commercial_contract_id IS NOT DISTINCT FROM t.commercial_contract_id
   AND s.id = 'its_' || (
     SELECT min(t2.id) FROM invoice_template t2
      WHERE t2.legal_entity_id = t.legal_entity_id AND t2.code = t.code
   );
ALTER TABLE invoice_template ALTER COLUMN series_id SET NOT NULL;
ALTER TABLE invoice_template ADD CONSTRAINT invoice_template_series_fk
  FOREIGN KEY (series_id) REFERENCES invoice_template_series(id);
ALTER TABLE invoice_template DROP CONSTRAINT invoice_template_code_version;
ALTER TABLE invoice_template ADD CONSTRAINT invoice_template_series_version UNIQUE (series_id, valid_from);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM invoice_template
     WHERE valid_to IS NULL
     GROUP BY legal_entity_id, COALESCE(commercial_contract_id, '<shared>'), lower(btrim(name_ar))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'invoice_template name backfill blocked: duplicate live template names exist in one contract/legal entity scope';
  END IF;
END
$$;

CREATE UNIQUE INDEX invoice_template_one_live_name
  ON invoice_template (legal_entity_id, COALESCE(commercial_contract_id, '<shared>'), lower(btrim(name_ar)))
  WHERE valid_to IS NULL;

CREATE TABLE non_labor_item_series (
  id TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL REFERENCES legal_entity(id),
  commercial_contract_id TEXT NOT NULL REFERENCES commercial_contract(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE non_labor_item ADD COLUMN series_id TEXT;
WITH source AS (
  SELECT nli.*,
         EXISTS (
           SELECT 1 FROM audit_event ae
            WHERE ae.entity_type = 'non_labor_item'
              AND ae.entity_id = nli.id
              AND ae.action = 'archive'
              AND ae.reason_code_id IS NOT NULL
         ) AS explicitly_retired,
         EXISTS (
           SELECT 1 FROM audit_event ae
            WHERE ae.entity_type = 'non_labor_item'
              AND ae.entity_id = nli.id
              AND ae.action = 'archive'
              AND ae.reason_code_id IS NULL
         ) AS ended_by_version_change
    FROM non_labor_item nli
), lagged AS (
  SELECT source.*,
         lag(source.id) OVER w AS prev_id,
         lag(source.valid_to) OVER w AS prev_valid_to,
         lag(source.retired_at) OVER w AS prev_retired_at,
         coalesce(lag(source.explicitly_retired) OVER w, false) AS prev_retired_explicitly
    FROM source
    WINDOW w AS (PARTITION BY source.legal_entity_id, source.commercial_contract_id, source.code
                 ORDER BY source.valid_from, source.id)
), numbered AS (
  SELECT lagged.*,
         sum(CASE WHEN prev_id IS NULL OR prev_valid_to IS DISTINCT FROM valid_from
                       OR prev_retired_explicitly
                  THEN 1 ELSE 0 END)
           OVER (PARTITION BY legal_entity_id, commercial_contract_id, code
                 ORDER BY valid_from, id) AS chain_no
    FROM lagged
), chains AS (
  SELECT legal_entity_id, commercial_contract_id, code, chain_no,
         min(id) AS first_id
    FROM numbered
   GROUP BY legal_entity_id, commercial_contract_id, code, chain_no
)
INSERT INTO non_labor_item_series (id, legal_entity_id, commercial_contract_id)
SELECT 'nlis_' || first_id, legal_entity_id, commercial_contract_id FROM chains;

WITH source AS (
  SELECT nli.*,
         EXISTS (
           SELECT 1 FROM audit_event ae
            WHERE ae.entity_type = 'non_labor_item'
              AND ae.entity_id = nli.id
              AND ae.action = 'archive'
              AND ae.reason_code_id IS NOT NULL
         ) AS explicitly_retired,
         EXISTS (
           SELECT 1 FROM audit_event ae
            WHERE ae.entity_type = 'non_labor_item'
              AND ae.entity_id = nli.id
              AND ae.action = 'archive'
              AND ae.reason_code_id IS NULL
         ) AS ended_by_version_change
    FROM non_labor_item nli
), lagged AS (
  SELECT source.*,
         lag(source.id) OVER w AS prev_id,
         lag(source.valid_to) OVER w AS prev_valid_to,
         lag(source.retired_at) OVER w AS prev_retired_at,
         coalesce(lag(source.explicitly_retired) OVER w, false) AS prev_retired_explicitly
    FROM source
    WINDOW w AS (PARTITION BY source.legal_entity_id, source.commercial_contract_id, source.code
                 ORDER BY source.valid_from, source.id)
), numbered AS (
  SELECT lagged.*,
         sum(CASE WHEN prev_id IS NULL OR prev_valid_to IS DISTINCT FROM valid_from
                       OR prev_retired_explicitly
                  THEN 1 ELSE 0 END)
           OVER (PARTITION BY legal_entity_id, commercial_contract_id, code
                 ORDER BY valid_from, id) AS chain_no
    FROM lagged
), chains AS (
  SELECT legal_entity_id, commercial_contract_id, code, chain_no, min(id) AS first_id
    FROM numbered GROUP BY legal_entity_id, commercial_contract_id, code, chain_no
), mapped AS (
  SELECT n.id, 'nlis_' || c.first_id AS series_id
    FROM numbered n
    JOIN chains c USING (legal_entity_id, commercial_contract_id, code, chain_no)
)
UPDATE non_labor_item nli
   SET series_id = mapped.series_id
  FROM mapped WHERE nli.id = mapped.id;

ALTER TABLE non_labor_item ALTER COLUMN series_id SET NOT NULL;
ALTER TABLE non_labor_item ADD CONSTRAINT non_labor_item_series_fk
  FOREIGN KEY (series_id) REFERENCES non_labor_item_series(id);
DROP INDEX non_labor_item_code_live;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM non_labor_item
     WHERE retired_at IS NULL
     GROUP BY commercial_contract_id, lower(btrim(description_ar))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'non_labor_item name backfill blocked: duplicate live item descriptions exist in one contract';
  END IF;
END
$$;

CREATE UNIQUE INDEX non_labor_item_one_live_version_per_series
  ON non_labor_item (series_id) WHERE retired_at IS NULL;
CREATE UNIQUE INDEX non_labor_item_one_live_name
  ON non_labor_item (commercial_contract_id, lower(btrim(description_ar)))
  WHERE retired_at IS NULL;
