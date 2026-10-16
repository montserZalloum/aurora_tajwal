SELECT current_database() AS database,
       (SELECT max(version) FROM schema_migration) AS migration_head,
       (SELECT status FROM accounting_period WHERE year_month = '2026-07') AS july_status,
       EXISTS (
         SELECT 1 FROM user_account
         WHERE login = 'QA-GFVB-PHOSCLOSED-HR' AND status = 'active'
       ) AS seeded_hr_actor_active;
