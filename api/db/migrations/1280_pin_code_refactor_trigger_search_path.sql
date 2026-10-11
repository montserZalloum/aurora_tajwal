-- RE-014: a trigger function runs under pg_restore's COPY exactly as under INSERT, and
-- pg_restore sets search_path = '' — an unqualified table reference inside an unpinned
-- function then fails the restore. The code-field refactor added three trigger functions
-- (1230 shift_type name guard, 1240 commercial-contract series owner, 1260 department
-- series site guard) without the pin every other function carries
-- (test/invariants/pg-restore-search-path.spec.ts).
ALTER FUNCTION shift_type_name_live_guard() SET search_path = public;
ALTER FUNCTION enforce_commercial_contract_series_owner() SET search_path = public;
ALTER FUNCTION department_series_site_guard_fn() SET search_path = public;
