SELECT jsonb_pretty(jsonb_build_object(
  'department', (SELECT jsonb_build_object('id', id, 'code', code) FROM department WHERE code='QA-PHX-D1'),
  'policies', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'scope', CASE WHEN cp.department_id IS NULL THEN 'legal_entity_default' ELSE 'department' END,
      'department_code', d.code,
      'proposer_role', proposer.code,
      'approver_role', approver.code,
      'valid_from', cp.valid_from,
      'valid_to', cp.valid_to,
      'target_day_of_month', cp.target_day_of_month
    ) ORDER BY cp.department_id NULLS FIRST), '[]'::jsonb)
    FROM close_policy cp
    JOIN role proposer ON proposer.id=cp.proposer_role_id
    JOIN role approver ON approver.id=cp.approver_role_id
    LEFT JOIN department d ON d.id=cp.department_id
    WHERE (cp.department_id=(SELECT id FROM department WHERE code='QA-PHX-D1') OR cp.department_id IS NULL)
      AND cp.valid_from <= DATE '2026-07-31'
      AND (cp.valid_to IS NULL OR cp.valid_to > DATE '2026-07-01')
  )
));
