-- Names are the human label. Prevent two different departments with the same
-- normalized name from being live at the same site on overlapping dates.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM department a
      JOIN department b ON b.site_id = a.site_id
                       AND lower(btrim(b.name_ar)) = lower(btrim(a.name_ar))
                       AND b.id > a.id
                       AND b.series_id <> a.series_id
                       AND daterange(b.opened_on, b.closed_on, '[)')
                           && daterange(a.opened_on, a.closed_on, '[)')
  ) THEN
    RAISE EXCEPTION 'cannot drop department.code: same-name departments overlap at one site'
      USING ERRCODE = '23514', CONSTRAINT = 'department_live_name_no_overlap';
  END IF;
END;
$$;

ALTER TABLE department
  ADD CONSTRAINT department_live_name_no_overlap
  EXCLUDE USING gist (
    site_id WITH =,
    lower(btrim(name_ar)) WITH =,
    daterange(opened_on, closed_on, '[)') WITH &&
  );

ALTER TABLE department DROP COLUMN code;
