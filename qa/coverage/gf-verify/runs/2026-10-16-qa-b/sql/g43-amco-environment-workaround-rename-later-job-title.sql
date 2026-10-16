WITH duplicate_titles AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY legal_entity_id, lower(btrim(name_ar))
           ORDER BY created_at DESC, id DESC
         ) AS newest_first,
         count(*) OVER (
           PARTITION BY legal_entity_id, lower(btrim(name_ar))
         ) AS duplicate_count
  FROM job_title
  WHERE archived_at IS NULL
    AND lower(btrim(name_ar)) = lower(btrim('Housekeeping'))
), duplicate_departments AS (
  SELECT d.id,
         row_number() OVER (
           PARTITION BY d.site_id, lower(btrim(d.name_ar))
           ORDER BY d.created_at DESC, d.id DESC
         ) AS newest_first,
         count(*) OVER (
           PARTITION BY d.site_id, lower(btrim(d.name_ar))
         ) AS duplicate_count
  FROM department d
  WHERE EXISTS (
    SELECT 1
    FROM department other
    WHERE other.id <> d.id
      AND other.site_id = d.site_id
      AND lower(btrim(other.name_ar)) = lower(btrim(d.name_ar))
      AND daterange(other.opened_on, other.closed_on, '[)')
          && daterange(d.opened_on, d.closed_on, '[)')
  )
), renamed_job_title AS (
  UPDATE job_title AS jt
  SET name_ar = 'مساندة التدبير المنزلي',
      name_en = 'Housekeeping Support'
  FROM duplicate_titles AS d
  WHERE jt.id = d.id
    AND d.newest_first = 1
    AND d.duplicate_count = 2
  RETURNING 'job_title'::text AS table_name, jt.id, jt.code,
            jt.name_ar, jt.name_en, jt.created_at
), renamed_department AS (
  UPDATE department AS dept
  SET name_ar = 'فريق التدبير المنزلي',
      name_en = 'Housekeeping Crew'
  FROM duplicate_departments AS d
  WHERE dept.id = d.id
    AND d.newest_first = 1
    AND d.duplicate_count = 2
  RETURNING 'department'::text AS table_name, dept.id, dept.code,
            dept.name_ar, dept.name_en, dept.created_at
)
SELECT * FROM renamed_job_title
UNION ALL
SELECT * FROM renamed_department;
