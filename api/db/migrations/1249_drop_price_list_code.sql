-- 1249 · L5 — the version group is now the only price-list lineage key.
DROP INDEX IF EXISTS price_list_code_version;
ALTER TABLE price_list DROP COLUMN code;
