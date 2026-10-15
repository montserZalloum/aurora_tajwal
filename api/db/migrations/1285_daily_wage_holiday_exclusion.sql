-- 1285 · G-64 / PD-631: daily-wage contract days ignore public-holiday pattern overlays.
-- This changes classification outputs and makes open/live months stale for the normal sweep.
-- Proposed, closed, and client-final classifications remain frozen; no rows are rewritten here.
CREATE OR REPLACE FUNCTION public.classifier_version() RETURNS INTEGER
  LANGUAGE sql STABLE PARALLEL SAFE
  SET search_path = public
  AS $$ SELECT 3::integer $$;

COMMENT ON FUNCTION public.classifier_version() IS
  'Classification freshness (PD-631, G-64). Version 3 treats a public-holiday overlay as ordinary work on daily-wage contract days; open/live months go stale and refresh through the sweep, while proposed, closed and client-final history stays frozen.';
