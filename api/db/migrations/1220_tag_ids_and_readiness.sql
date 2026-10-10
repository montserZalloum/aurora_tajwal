-- L3 · tag relationships use ids; readiness tags are explicitly marked by an operator.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM rule r
     WHERE jsonb_path_exists(r.targeting, '$.** ? (@.attr == "tag")')
  ) THEN
    RAISE EXCEPTION '1220_tag_ids_and_readiness: rule.targeting contains tag conditions; migrate them to tag ids before dropping tag.code';
  END IF;
END
$$;

ALTER TABLE tag
  ADD COLUMN system_kind TEXT NULL
    CHECK (system_kind IN ('ready_medical', 'ready_safety', 'ready_equipment'));

CREATE UNIQUE INDEX tag_entity_system_kind_live_uidx
  ON tag (legal_entity_id, system_kind)
  WHERE system_kind IS NOT NULL AND retired_at IS NULL;

CREATE OR REPLACE VIEW rm_person AS
SELECT p.legal_entity_id,
       c.client_id,
       c.site_id,
       c.department_id,
       c.work_package_id,
       p.id AS person_id,
       p.master_job_number,
       p.name_ar,
       n.code AS nationality_code,
       p.gender,
       p.status,
       COALESCE(tags.tags, '') AS tags,
       p.hire_date,
       p.national_id,
       p.passport_no,
       p.birth_date,
       p.ss_registered_wage,
       profile.iban,
       profile.wallet_phone
  FROM person p
  CROSS JOIN LATERAL (
    SELECT (statement_timestamp() AT TIME ZONE 'Asia/Amman')::date AS as_of
  ) report_clock
  LEFT JOIN nationality n ON n.id = p.nationality_id
  LEFT JOIN LATERAL (
    SELECT ec.site_id,
           COALESCE(wp.client_id, s.client_id) AS client_id,
           ec.department_id,
           ec.work_package_id
      FROM employment_contract ec
      LEFT JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = ec.legal_entity_id
      LEFT JOIN work_package wp
        ON wp.id = ec.work_package_id
       AND wp.legal_entity_id = ec.legal_entity_id
     WHERE ec.person_id = p.id
       AND ec.legal_entity_id = p.legal_entity_id
       AND ec.is_primary
       AND ec.effective_from <= report_clock.as_of
       AND (ec.effective_to IS NULL OR report_clock.as_of < ec.effective_to)
     ORDER BY ec.effective_from DESC, ec.id
     LIMIT 1
  ) c ON TRUE
  LEFT JOIN LATERAL (
    SELECT string_agg(t.name_ar, ',' ORDER BY t.name_ar) AS tags
      FROM tag_membership tm
      JOIN tag t ON t.id = tm.tag_id
     WHERE tm.subject_kind = 'person'
       AND tm.subject_ref = p.id
       AND tm.valid_from <= report_clock.as_of
       AND (tm.valid_to IS NULL OR report_clock.as_of < tm.valid_to)
       AND t.retired_at IS NULL
  ) tags ON TRUE
  LEFT JOIN LATERAL (
    SELECT dp.iban, dp.wallet_phone
      FROM person_disbursement_profile dp
     WHERE dp.person_id = p.id
       AND dp.valid_from <= report_clock.as_of
       AND (dp.valid_to IS NULL OR report_clock.as_of < dp.valid_to)
     ORDER BY dp.valid_from DESC, dp.id
     LIMIT 1
  ) profile ON TRUE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM tag
     WHERE retired_at IS NULL
     GROUP BY legal_entity_id, lower(btrim(name_ar))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION '1220_tag_ids_and_readiness: duplicate live tag names exist within a legal entity';
  END IF;
END
$$;

ALTER TABLE tag DROP CONSTRAINT tag_code_key;
ALTER TABLE tag ALTER COLUMN code DROP NOT NULL;
ALTER TABLE tag DROP COLUMN code;

CREATE UNIQUE INDEX tag_entity_name_live_uidx
  ON tag (legal_entity_id, lower(btrim(name_ar)))
  WHERE retired_at IS NULL;
