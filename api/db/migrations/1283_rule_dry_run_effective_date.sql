-- 1283 · A-9 previews carry the date the hypothetical activation takes effect.
-- NULL preserves existing queued jobs and lets the worker default to today().
ALTER TABLE dry_run_job
  ADD COLUMN IF NOT EXISTS effective_from DATE;

COMMENT ON COLUMN dry_run_job.effective_from IS
  'A-9 selected effective date used by the hypothetical activation in this dry run; NULL means the worker uses today().';

-- Rest-day templates are immutable. Install the frozen v1 row for a fresh database,
-- then add v2 with the explicit multiplier/flat-per-hour pricing mode.
INSERT INTO rule_template
  (id, kind, code, name_ar, template_version, parameter_schema, implementation_key, supersedes_template_id)
VALUES
  ('fc19d931faafa0535416d4c622', 'rest_day_multiplier', 'default', 'معامل يوم الراحة', 1,
   '{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"enabled":{"default":true,"type":"boolean"},"multiplier":{"default":"1.5000","type":"string","pattern":"^-?\\d+(\\.\\d{1,4})?$"}},"required":["enabled","multiplier"],"additionalProperties":false}'::jsonb,
   'NotImplementedTemplate', NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO rule_template
  (id, kind, code, name_ar, template_version, parameter_schema, implementation_key, supersedes_template_id)
VALUES
  ('f08084c72634502905f9d8583f', 'rest_day_multiplier', 'default', 'معامل يوم الراحة', 2,
   '{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"enabled":{"default":true,"type":"boolean"},"variant":{"default":"multiplier","type":"string","enum":["multiplier","flat_per_hour"]},"multiplier":{"default":"1.5000","type":"string","pattern":"^-?\\d+(\\.\\d{1,4})?$"},"flat_hourly":{"default":"1.0000","type":"string","pattern":"^-?\\d+(\\.\\d{1,4})?$"}},"required":["enabled","variant","multiplier","flat_hourly"],"additionalProperties":false}'::jsonb,
   'NotImplementedTemplate', 'fc19d931faafa0535416d4c622')
ON CONFLICT (id) DO NOTHING;
