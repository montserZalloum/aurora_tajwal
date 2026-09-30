-- 1103 · Classification freshness (30 Sep 2026) — retain every coalesced request source.
--
-- `source_kind` remains the first request's stable public attribution. `source_kinds` records
-- later origins so the drainer can preserve required work when an import, activation and/or
-- sweep coalesce into one pending scope-month row.

ALTER TABLE public.classification_request
  ADD COLUMN source_kinds TEXT[] NOT NULL DEFAULT '{}'::TEXT[];

UPDATE public.classification_request
   SET source_kinds = ARRAY[source_kind]
 WHERE cardinality(source_kinds) = 0;

ALTER TABLE public.classification_request
  ADD CONSTRAINT classification_request_source_kinds_known CHECK (
    source_kinds <@ ARRAY['import', 'import_rerun', 'badge_reprocess', 'manual', 'backfill',
                          'sweep', 'rule_activation']::TEXT[]
  );

COMMENT ON COLUMN public.classification_request.source_kinds IS
  'All source kinds represented by this coalesced scope-month request. source_kind remains '
  'the first origin; the drainer uses this array to preserve sweep and rule-activation work.';
