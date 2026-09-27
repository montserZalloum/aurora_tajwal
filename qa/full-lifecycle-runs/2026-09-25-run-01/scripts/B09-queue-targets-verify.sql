WITH queue AS (
        SELECT ri.kind,ri.status,ri.blocks_close,ri.resolution_kind,
          COALESCE(NULLIF(replace(replace(p.name_ar,'موظف ',''),' تجريبي',''),''),'unassigned') AS alias,
          COALESCE(ar.entry_date::text,ri.subject_ref->>'entry_date','unknown') AS target_date
        FROM review_queue_item ri
        LEFT JOIN person p ON p.id=ri.person_id
        LEFT JOIN attendance_record ar ON ar.id=ri.subject_ref->>'attendance_record_id'
        WHERE ri.department_id=(SELECT d.id FROM department d WHERE d.code='QA-PHX-D1') AND ri.period='2026-07'
      )
      SELECT json_build_object('count',count(*),'items',COALESCE(json_agg(json_build_object('kind',kind,'alias',alias,'date',target_date,'status',status,'blocks_close',blocks_close,'resolution_kind',resolution_kind) ORDER BY kind,alias,target_date),'[]'::json)) FROM queue;
