SELECT jsonb_pretty(jsonb_build_object(
  'database', current_database(),
  'priceLists', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', pl.id, 'code', pl.code, 'status', pl.status,
      'commercialContractId', pl.commercial_contract_id,
      'items', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'title', jt.code, 'gradeId', pli.grade_id,
          'hourClass', pli.hour_class, 'rate', pli.unit_rate::text
        ) ORDER BY jt.code, pli.hour_class), '[]'::jsonb)
        FROM price_list_item pli JOIN job_title jt ON jt.id = pli.billing_title_id
        WHERE pli.price_list_id = pl.id AND pli.archived_at IS NULL
      )
    ) ORDER BY pl.code), '[]'::jsonb)
    FROM price_list pl WHERE pl.code LIKE 'QA-PHX-R04%'
  ),
  'commercialContracts', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', cc.id, 'code', cc.code, 'validFrom', cc.valid_from, 'validTo', cc.valid_to,
      'priceListCode', pl.code, 'supersedes', cc.supersedes_commercial_contract_id
    ) ORDER BY cc.valid_from), '[]'::jsonb)
    FROM commercial_contract cc JOIN client cl ON cl.id = cc.client_id
    LEFT JOIN price_list pl ON pl.id = cc.price_list_id
    WHERE cl.code = 'CL-02' AND cc.code = 'CNT-2025-204'
  ),
  'workPackages', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'name', wp.name, 'validFrom', wp.valid_from, 'validTo', wp.valid_to,
      'commercialContractCode', cc.code, 'priceListCode', pl.code
    ) ORDER BY wp.valid_from), '[]'::jsonb)
    FROM work_package wp JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
    LEFT JOIN price_list pl ON pl.id = cc.price_list_id WHERE cc.code = 'CNT-2025-204'
  ),
  'billingTitle', (
    SELECT jsonb_build_object('code', jt.code, 'nameAr', jt.name_ar, 'row', to_jsonb(jt))
    FROM job_title jt WHERE jt.code = 'QA-PHX-R03-T1'
  )
));
