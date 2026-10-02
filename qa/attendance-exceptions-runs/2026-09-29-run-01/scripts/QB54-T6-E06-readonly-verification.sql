SELECT json_build_object(
    'pairs',(SELECT count(*) FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E06%' AND pp.entry_date='2026-07-17'),
    'manualPairs',(SELECT count(*) FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E06%' AND pp.entry_date='2026-07-17' AND pp.pairing_method='manual'),
    'classification',(SELECT row_to_json(x) FROM (SELECT c.actual_seconds,c.basic_seconds,c.overtime_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E06%' AND c.entry_date='2026-07-17') x)
  );
