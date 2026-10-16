SELECT current_database(), max(version)::text AS latest_migration, count(*)::text AS migration_rows
FROM schema_migration;
