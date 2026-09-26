SELECT jsonb_pretty(jsonb_build_object(
  'ot_authorization_gate_from', (
    SELECT ot_authorization_gate_from
    FROM legal_entity
    WHERE is_default = true
    LIMIT 1
  ),
  'contracts', (
    SELECT jsonb_agg(jsonb_build_object(
      'alias', CASE
        WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01'
        WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02'
        WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03'
        WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04'
      END,
      'attendance_type', ec.attendance_type,
      'pay_rate', ec.pay_rate::text,
      'pay_rate_kind', ec.pay_rate_kind,
      'overtime_eligible', ec.overtime_eligible,
      'pay_model_override_id', ec.pay_model_override_id
    ) ORDER BY p.name_ar)
    FROM employment_contract ec
    JOIN person p ON p.id = ec.person_id
    WHERE p.name_ar LIKE '%QA-E0%' AND ec.department_id = (
      SELECT d.id FROM department d WHERE d.code = 'QA-PHX-D1' LIMIT 1
    )
  ),
  'site', (
    SELECT jsonb_build_object('code', s.code, 'profile_id', s.profile_id)
    FROM site s WHERE s.code = 'QA-PHX-S1' LIMIT 1
  ),
  'active_rule_values', (
    SELECT jsonb_agg(jsonb_build_object(
      'rule_set_kind', rs.kind,
      'rule_set_version', rs.version,
      'rule_kind', r.kind,
      'template_code', rt.code,
      'scope_level', r.scope_level,
      'parameters', r.parameters
    ) ORDER BY rt.code)
    FROM rule r
    JOIN rule_template rt ON rt.id = r.template_id
    JOIN rule_set rs ON rs.id = r.rule_set_id
    WHERE rs.status = 'active'
      AND rs.kind = 'system'
      AND r.kind IN ('pay_model', 'ot_rule', 'rest_day_multiplier', 'ph_multiplier', 'ss_policy', 'midnight_ph')
  )
));
