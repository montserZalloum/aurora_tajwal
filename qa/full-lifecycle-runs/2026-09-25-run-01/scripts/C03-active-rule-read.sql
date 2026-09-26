SELECT jsonb_pretty(jsonb_agg(jsonb_build_object(
  'rule_set_kind', rs.kind,
  'rule_set_status', rs.status,
  'rule_set_version', rs.version,
  'rule_kind', r.kind,
  'template_code', rt.code,
  'scope_level', r.scope_level,
  'parameters', r.parameters
) ORDER BY rs.kind, rt.code))
FROM rule r
JOIN rule_template rt ON rt.id = r.template_id
JOIN rule_set rs ON rs.id = r.rule_set_id
WHERE rs.status = 'active';
