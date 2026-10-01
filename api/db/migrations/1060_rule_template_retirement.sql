-- BD-A04 / BD-B29: withdrawal is metadata, never a change to a version's evaluator.
-- A retired row remains available to historical rules and resolution traces (AD-2).
ALTER TABLE rule_template ADD COLUMN IF NOT EXISTS retired_at timestamptz;

COMMENT ON COLUMN rule_template.retired_at IS
  'When this version stopped being selectable for newly authored rules. Existing pins still resolve it; non-draft pins prevent retirement.';

CREATE INDEX IF NOT EXISTS rule_template_available
  ON rule_template (kind, code, template_version)
  WHERE retired_at IS NULL;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  -- Keep seed-owned schema, evaluator and version fields read-only to the API.
  EXECUTE format('GRANT UPDATE (retired_at) ON rule_template TO %I', app);
END
$$;
