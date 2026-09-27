SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('rule', 'rule_set', 'rule_template', 'site_profile', 'site', 'person')
ORDER BY table_name, ordinal_position;
