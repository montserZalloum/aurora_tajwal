SELECT jsonb_pretty(jsonb_build_object(
  'employment_contract_columns', (
    SELECT jsonb_agg(column_name ORDER BY column_name)
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'employment_contract'
  ),
  'legal_entity_columns', (
    SELECT jsonb_agg(column_name ORDER BY column_name)
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'legal_entity'
  ),
  'rule_tables', (
    SELECT jsonb_agg(table_name ORDER BY table_name)
    FROM information_schema.tables
    WHERE table_schema = 'public' AND (table_name ILIKE '%rule%' OR table_name ILIKE '%profile%')
  )
));
