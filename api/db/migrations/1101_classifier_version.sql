-- 1101 · Classification freshness (30 Sep 2026) — version each classifier result.
--
-- NULL intentionally means a row predates version tracking. Add the column without a
-- default first, then set the default only for future writes: existing rows, including
-- proposed and closed history, are not rewritten or backfilled. The 0724 closed-period
-- guard is left unchanged; the runner still skips frozen months before writing.
--
-- Advance this version intentionally when a shipped classifier code change can alter
-- outputs: add a migration with CREATE OR REPLACE FUNCTION public.classifier_version()
-- returning SELECT <current version + 1>. The new version makes live months stale and
-- the coverage sweep reclassifies them; proposed and closed months remain frozen.
--
-- STABLE, not IMMUTABLE: an immutable call may be folded into cached plans and keep
-- answering the old number after a CREATE OR REPLACE bumps it.

CREATE OR REPLACE FUNCTION public.classifier_version() RETURNS INTEGER
  LANGUAGE sql STABLE PARALLEL SAFE
  SET search_path = public
  AS $$ SELECT 1::integer $$;

ALTER TABLE public.day_classification
  ADD COLUMN classifier_version INTEGER;

ALTER TABLE public.day_classification
  ALTER COLUMN classifier_version SET DEFAULT public.classifier_version();

COMMENT ON FUNCTION public.classifier_version() IS
  'Classification freshness (30 Sep 2026). Advance intentionally in a new migration with '
  'CREATE OR REPLACE and SELECT <n+1> when classifier outputs change; live months then go '
  'stale and the sweep heals them, while proposed and closed history stays frozen.';

COMMENT ON COLUMN public.day_classification.classifier_version IS
  'Classifier implementation version that produced this row. NULL means the row predates '
  'version tracking; existing rows are never backfilled.';
