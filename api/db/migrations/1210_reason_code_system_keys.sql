-- R9: reserved reasons have stable internal identity; ordinary reasons are named by people.
ALTER TABLE reason_code ADD COLUMN system_key TEXT;

CREATE UNIQUE INDEX reason_code_system_key
  ON reason_code (legal_entity_id, system_key) WHERE system_key IS NOT NULL;

DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(legal_entity_id, ', ') INTO bad FROM (
    SELECT legal_entity_id FROM reason_code
    WHERE domain = 'payroll' AND (code = 'RC-P12' OR code LIKE 'RC-P12-%')
    GROUP BY legal_entity_id HAVING count(*) > 1
  ) candidates;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'multiple payroll classification override reasons cannot map to one system_key for entities: %', bad;
  END IF;
END $$;

UPDATE reason_code SET system_key = CASE
  WHEN domain = 'close' AND code = 'RC-CL1' THEN 'close.override_blocker'
  WHEN domain = 'payroll' AND (code = 'RC-P12' OR code LIKE 'RC-P12-%') THEN 'payroll.classification_override'
  WHEN domain = 'payroll' AND code = 'RC-P08' THEN 'payroll.negative_net.carry_forward'
  WHEN domain = 'payroll' AND code = 'RC-P09' THEN 'payroll.negative_net.employer_absorbs'
  WHEN domain = 'payroll' AND code = 'RC-P10' THEN 'payroll.negative_net.documented_suspension'
  WHEN domain = 'billing' AND code = 'CORRECTION_DETECTED' THEN 'billing.correction_detected'
  WHEN domain = 'migration' AND code = 'MIG-PERSONAL-RATE' THEN 'migration.personal_rate'
  WHEN domain = 'migration' AND code = 'MIG-SS-POT' THEN 'migration.ss_pot'
  WHEN domain = 'migration' AND code = 'MIG-HOLD' THEN 'migration.hold'
  WHEN domain = 'migration' AND code = 'MIG-EXEMPT' THEN 'migration.exempt'
  WHEN domain = 'migration' AND code = 'MIG-INFLIGHT' THEN 'migration.inflight'
  WHEN domain = 'migration' AND code = 'MIG-UNEXPLAINED' THEN 'migration.unexplained'
  WHEN domain = 'migration' AND code = 'MIG-CONTROL-EXPLAINED' THEN 'migration.control_explained'
  WHEN domain = 'migration' AND code = 'MIG-OPENING-POST' THEN 'migration.opening_post'
  ELSE system_key END
WHERE system_key IS NULL;

DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(legal_entity_id, ', ') INTO bad FROM (
    SELECT legal_entity_id FROM reason_code
    WHERE domain = 'payroll' AND (code = 'RC-P12' OR code LIKE 'RC-P12-%')
    GROUP BY legal_entity_id HAVING count(*) > 1
  ) candidates;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'multiple payroll classification override reasons cannot map to one system_key for entities: %', bad;
  END IF;
END $$;

DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(legal_entity_id || ':' || system_key, ', ') INTO bad FROM (
    SELECT legal_entity_id, system_key FROM reason_code
    WHERE system_key IS NOT NULL
    GROUP BY legal_entity_id, system_key HAVING count(*) > 1
  ) d;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'reason_code system_key mapping is ambiguous for rows: %', bad;
  END IF;
END $$;

-- Reconcile every existing entity, including entities that never ran the phase seeds.
INSERT INTO reason_code (id, legal_entity_id, domain, system_key, code, name_ar, requires_note, requires_approval)
SELECT substr(encode(sha256(convert_to(
         'tajwal-seed:reason_code:reserved:' || le.id || ':' || r.system_key, 'UTF8'
       )), 'hex'), 1, 26), le.id,
       r.domain, r.system_key, r.code, r.name_ar, r.requires_note, r.requires_approval
FROM legal_entity le
CROSS JOIN (VALUES
  ('close.override_blocker','close','RC-CL1','إقفال الشهر رغم وجود بنود معلّقة',true,true),
  ('payroll.classification_override','payroll','RC-P12','احتساب الرواتب رغم نقص تصنيف أيام الدوام',true,true),
  ('payroll.negative_net.carry_forward','payroll','RC-P08','صافي سالب — ترحيل',true,true),
  ('payroll.negative_net.employer_absorbs','payroll','RC-P09','صافي سالب — تتحمله الشركة',true,true),
  ('payroll.negative_net.documented_suspension','payroll','RC-P10','صافي سالب — تعليق موثّق',true,true),
  ('billing.correction_detected','billing','CORRECTION_DETECTED','اكتشاف تصحيح بعد الإصدار',false,false),
  ('migration.personal_rate','migration','MIG-PERSONAL-RATE','سعر شخصي قائم مثبت من المصدر',true,true),
  ('migration.ss_pot','migration','MIG-SS-POT','وعاء ضمان اجتماعي يدوي قائم',true,true),
  ('migration.hold','migration','MIG-HOLD','تعليق صرف قائم وقت القطع',true,true),
  ('migration.exempt','migration','MIG-EXEMPT','إعفاء قائم وقت القطع',true,true),
  ('migration.inflight','migration','MIG-INFLIGHT','تحويل داخلي قائم عند تاريخ القطع',true,true),
  ('migration.unexplained','migration','MIG-UNEXPLAINED','تجاوز قائم بلا تفسير موثق',true,true),
  ('migration.control_explained','migration','MIG-CONTROL-EXPLAINED','فرق إجمالي تمت مراجعته وتفسيره',true,false),
  ('migration.opening_post','migration','MIG-OPENING-POST','ترحيل الأرصدة الافتتاحية بعد المطابقة',true,false)
) AS r(system_key, domain, code, name_ar, requires_note, requires_approval)
WHERE NOT EXISTS (
  SELECT 1 FROM reason_code rc WHERE rc.legal_entity_id = le.id AND rc.system_key = r.system_key
);

-- Preserve the decision independently of the reason used to explain the action.
DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(o.id, ', ') INTO bad
  FROM "override" o
  JOIN reason_code r ON r.id = o.reason_code_id
  WHERE o.subject_ref ? 'person_id' AND o.subject_ref ? 'period_ref'
    AND o.status IN ('proposed','approved') AND r.code IN ('RC-P08','RC-P09','RC-P10')
    AND r.system_key IS NULL;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'negative-net override reason mapping is ambiguous: %', bad; END IF;
END $$;

UPDATE "override" o SET subject_ref = jsonb_set(o.subject_ref, '{negative_net_decision}', to_jsonb(
  CASE r.system_key
    WHEN 'payroll.negative_net.carry_forward' THEN 'carry_forward'
    WHEN 'payroll.negative_net.employer_absorbs' THEN 'employer_absorbs'
    WHEN 'payroll.negative_net.documented_suspension' THEN 'documented_suspension'
  END
), true)
FROM reason_code r
WHERE r.id = o.reason_code_id AND o.subject_ref ? 'person_id' AND o.subject_ref ? 'period_ref'
  AND r.system_key IN ('payroll.negative_net.carry_forward','payroll.negative_net.employer_absorbs','payroll.negative_net.documented_suspension')
  AND NOT (o.subject_ref ? 'negative_net_decision');

ALTER TABLE suspense_balance ADD COLUMN reason_code_id TEXT REFERENCES reason_code(id);
DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(id, ', ') INTO bad FROM (
    SELECT sb.id
    FROM suspense_balance sb LEFT JOIN reason_code rc
      ON rc.legal_entity_id = sb.legal_entity_id AND rc.domain = 'migration' AND rc.code = sb.reason
    WHERE sb.source IN ('opening_withheld_unvouchered','opening_held') AND sb.reason LIKE 'MIG-%'
    GROUP BY sb.id HAVING count(rc.id) <> 1
  ) unresolved;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'opening suspense reason cannot be mapped unambiguously: %', bad; END IF;
END $$;
UPDATE suspense_balance sb SET reason_code_id = rc.id
FROM reason_code rc
WHERE rc.legal_entity_id = sb.legal_entity_id AND rc.domain = 'migration' AND rc.code = sb.reason
  AND sb.source IN ('opening_withheld_unvouchered','opening_held');

DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(row_key, ', ') INTO bad FROM (
    SELECT legal_entity_id || ':' || domain || ':' || min(name_ar) AS row_key
    FROM reason_code WHERE retired_at IS NULL
    GROUP BY legal_entity_id, domain, lower(btrim(name_ar)) HAVING count(*) > 1
  ) duplicates;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'duplicate active reason names prevent name uniqueness: %', bad; END IF;
END $$;

DROP INDEX reason_code_domain_code_key;
CREATE UNIQUE INDEX reason_code_entity_domain_name_key
  ON reason_code (legal_entity_id, domain, lower(btrim(name_ar))) WHERE retired_at IS NULL;
ALTER TABLE reason_code DROP COLUMN code;
