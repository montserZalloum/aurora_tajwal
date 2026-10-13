# G23 focused integration tests

- Database: owned test clone `tajwal_test_gx_qb2`; `TAJWAL_TEST_WORKERS=1`.
- Specs: `roster-mismatch-trigger`, `queue-evidence-refresh`, `unauthorised-overtime-reconciliation`, `payroll-queue-rechecks`.
- Result: 4 files passed; 35 tests passed; 50.01 seconds.
- Output: one PostgreSQL client deprecation warning; no test failures.
- Scope: integration regressions only; this does not replace the G23 UI cohort run.
