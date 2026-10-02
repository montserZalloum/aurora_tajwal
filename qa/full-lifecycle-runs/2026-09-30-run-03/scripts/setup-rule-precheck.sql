BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'captured_at_utc', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'database', current_database(),
  'periods_relevant_to_backdated_activation', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('month', year_month, 'status', status) ORDER BY year_month)
    FROM accounting_period
    WHERE status IN ('proposed', 'closed')
  ), '[]'::jsonb),
  'active_system_rule_sets', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'name', name, 'kind', kind, 'status', status,
      'effective_from', effective_from, 'effective_to', effective_to, 'version', version
    ) ORDER BY name, version)
    FROM rule_set
    WHERE kind = 'system' AND status = 'active'
  ), '[]'::jsonb),
  'phosphate_seed_site_profile', (
    SELECT jsonb_build_object(
      'name', s.name, 'kind', s.kind, 'status', s.status,
      'relevant_rules', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'template', t.code, 'parameters', r.parameters) ORDER BY r.sort_order)
        FROM rule r
        LEFT JOIN rule_template t ON t.id = r.template_id
        WHERE r.rule_set_id = s.id
          AND r.kind IN ('pay_model','rounding','midnight_ph','ot_rule','rest_day_multiplier','ph_multiplier','ot_authorization','ss_policy','ss_allocation','classification_source','holiday_allowance')
      ), '[]'::jsonb)
    )
    FROM rule_set s
    WHERE s.name = 'Site profile — PHOSPHATE'
    ORDER BY s.version DESC
    LIMIT 1
  ),
  'interpretation', 'Fresh clean-install seed read-back. A closed month blocks A9 backdated activation under PD-582; the applied-site-profile route must be verified by July rule resolution and dry-run before customer import.'
));
ROLLBACK;
