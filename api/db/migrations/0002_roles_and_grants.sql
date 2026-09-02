-- 0002 · the application role and the privilege floor
--
-- INV-10 "no hard delete" is enforced by the database, not by discipline: the role
-- the API connects as is never granted DELETE on a business table. Archival is a
-- status column. Append-only tables (audit_event, exception_ledger_entry,
-- resolution_trace, punch_event) additionally have UPDATE revoked in the migration
-- that creates them.
--
-- Migrations run as the owner role; the API runs as :app_role. The default
-- privileges below are attached to the owner, so every table a later phase creates
-- inherits SELECT/INSERT/UPDATE — and only those — without anyone remembering to
-- write a GRANT. That is deliberate: a forgotten GRANT is a bug you notice, a
-- forgotten REVOKE is a bug you do not.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = current_setting('tajwal.app_role')) THEN
    EXECUTE format(
      'CREATE ROLE %I LOGIN PASSWORD %L',
      current_setting('tajwal.app_role'),
      current_setting('tajwal.app_password')
    );
  ELSE
    EXECUTE format(
      'ALTER ROLE %I LOGIN PASSWORD %L',
      current_setting('tajwal.app_role'),
      current_setting('tajwal.app_password')
    );
  END IF;
END
$$;

DO $$
DECLARE
  app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), app);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', app);

  -- Existing objects (none yet on a fresh database; idempotent on a re-run).
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, REFERENCES ON ALL TABLES IN SCHEMA public TO %I', app);
  EXECUTE format('REVOKE DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public FROM %I', app);
  EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', app);

  -- Everything a later phase creates.
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, REFERENCES ON TABLES TO %I', app);
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I', app);
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO %I', app);

  -- The schema itself stays the owner's; the app may not create tables at runtime.
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', app);
END
$$;
