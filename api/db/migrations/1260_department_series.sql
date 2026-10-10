-- Department rows that shared (site, code) have always formed one dated lineage.
-- Keep that lineage explicitly so reopening no longer depends on a label.
ALTER TABLE department ADD COLUMN series_id TEXT;

WITH ranked AS (
  SELECT id,
         first_value(id) OVER (PARTITION BY site_id, code ORDER BY opened_on, id) AS series_id
    FROM department
)
UPDATE department d
   SET series_id = ranked.series_id
  FROM ranked
 WHERE ranked.id = d.id;

ALTER TABLE department ALTER COLUMN series_id SET NOT NULL;

ALTER TABLE department DROP CONSTRAINT department_no_overlap;
ALTER TABLE department
  ADD CONSTRAINT department_series_no_overlap
  EXCLUDE USING gist (
    series_id WITH =,
    daterange(opened_on, closed_on, '[)') WITH &&
  );

CREATE FUNCTION department_series_site_guard_fn() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.series_id IS NULL THEN
    NEW.series_id := NEW.id;
  END IF;
  IF EXISTS (
    SELECT 1 FROM department d
     WHERE d.series_id = NEW.series_id
       AND d.id <> NEW.id
       AND d.site_id <> NEW.site_id
  ) THEN
    RAISE EXCEPTION 'all departments in a series must share a site_id'
      USING ERRCODE = '23514', CONSTRAINT = 'department_series_site_guard';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER department_series_site_guard
  BEFORE INSERT OR UPDATE OF series_id, site_id ON department
  FOR EACH ROW EXECUTE FUNCTION department_series_site_guard_fn();
