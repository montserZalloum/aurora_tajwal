SELECT json_build_object(
  'database', current_database(),
  'priceList', (
    SELECT json_build_object(
      'id', pl.id,
      'code', pl.code,
      'status', pl.status,
      'itemCount', count(i.id),
      'rates', COALESCE(
        json_agg(json_build_object('title', jt.code, 'grade', g.code, 'hourClass', i.hour_class, 'unitRate', i.unit_rate)
          ORDER BY jt.code, g.code, i.hour_class),
        '[]'::json
      )
    )
    FROM price_list pl
    LEFT JOIN price_list_item i ON i.price_list_id = pl.id AND i.archived_at IS NULL
    LEFT JOIN job_title jt ON jt.id = i.billing_title_id
    LEFT JOIN grade g ON g.id = i.grade_id
    WHERE pl.code = 'QA-PHX-R04-PL-01'
    GROUP BY pl.id
  ),
  'successor', (
    SELECT json_build_object(
      'id', successor.id,
      'code', successor.code,
      'validFrom', successor.valid_from,
      'validTo', successor.valid_to,
      'priceListId', successor.price_list_id,
      'status', successor.status,
      'predecessorValidTo', predecessor.valid_to,
      'supersedes', successor.supersedes_commercial_contract_id
    )
    FROM commercial_contract successor
    JOIN client ON client.id = successor.client_id
    JOIN commercial_contract predecessor ON predecessor.id = successor.supersedes_commercial_contract_id
    WHERE client.code = 'CL-02'
      AND successor.code = 'CNT-2025-204'
      AND successor.valid_from = DATE '2026-07-01'
  )
)::text;
