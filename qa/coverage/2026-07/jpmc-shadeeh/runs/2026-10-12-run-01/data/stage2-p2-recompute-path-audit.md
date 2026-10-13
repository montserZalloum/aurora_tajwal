# P-2 recompute path audit

The accepted sequence-1 site runs remain completed. This checkout exposes no operation for recomputing a completed run in place.

- P-2's visible «احتساب الرواتب» button calls `startRun` in [P02PayrollRun.tsx](../../../../../../../app/src/pages/payroll/P02PayrollRun.tsx#L656-L668). That calls the start mutation in the same component.
- The API surface in [payroll-run.controller.ts](../../../../../../../api/src/money/payroll/payroll-run.controller.ts#L51-L107) has `POST /payroll/runs` for start, reads, diff, and freeze; there is no completed-run recompute route.
- `createPayrollRunService().start()` selects the latest sequence, increments it, and inserts a new `payroll_run` row ([service.ts](../../../../../../../api/src/money/payroll/run/service.ts#L628-L679)). Using that path again would create a new run sequence, contrary to delta 3's “not a new run” constraint.

No P-2 write was attempted. Delta 3 explicitly forbids creating a new run, and this checkout has no supported operation to recompute sequence 1 in place. The accepted sequence-1 payslips therefore remain attempt 1; allowances have been entered and read back. `_snap_final`, the post-correction comparison, and the completed-run advance persistence check were not produced.
