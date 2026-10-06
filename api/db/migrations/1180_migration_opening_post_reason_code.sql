-- 1180 · The opening-balance post action uses this migration-domain code at runtime.
-- `db:seed` also knows the code, but existing installations are not reseeded by migrate.
-- Keep the deterministic seed id so later seed runs resolve to this same row.
INSERT INTO reason_code
  (id, legal_entity_id, domain, code, name_ar, requires_note, requires_approval)
VALUES
  ('806bf21c9f7d649ffee84fa06d', default_legal_entity_id(), 'migration',
   'MIG-OPENING-POST', 'ترحيل الأرصدة الافتتاحية بعد المطابقة', true, false)
ON CONFLICT (legal_entity_id, domain, code) DO NOTHING;
