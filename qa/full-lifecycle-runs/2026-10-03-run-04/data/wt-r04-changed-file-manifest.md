# wt-r04 changed-file manifest

This is the tracked worktree diff from the requested starting code 6dba02f0; it includes required upstream merges and QA action/test-ID work. It does not imply every listed change was authored by the QA lane.

## Tracked paths changed from 6dba02f0

M	api/db/seed/p3/queue.ts
M	api/src/kernel/identity/contract.controller.ts
M	api/src/kernel/identity/contract.module.ts
M	api/src/kernel/identity/contract.repository.ts
M	api/src/kernel/identity/contract.service.ts
A	api/src/kernel/identity/work-package-coherence.ts
A	api/src/kernel/identity/work-package-options.ts
M	api/src/kernel/org/work-package.service.ts
M	api/src/money/billing/run/classification-gate.ts
M	api/src/money/billing/run/service.ts
M	api/test/gates/inout/day-gap-refusal.spec.ts
M	api/test/gates/inout/holiday-allowance.spec.ts
M	api/test/gates/p4/rule-activation-whole-population-run.spec.ts
A	api/test/kernel/identity/contract-work-package-options.spec.ts
A	api/test/kernel/identity/contract-work-package.spec.ts
M	app/src/api/identity.ts
M	app/src/pages/admin/A01Clients.tsx
M	app/src/pages/admin/A03WorkPackages.tsx
M	app/src/pages/admin/A04PriceLists.tsx
M	app/src/pages/attendance/T03WeeklySheet.tsx
M	app/src/pages/employee/E03/logic.ts
M	app/src/pages/employee/E03ContractLinking.tsx
M	app/src/testids.ts
M	app/test/pages/e03-logic.spec.ts
M	app/test/pages/e03.spec.tsx
M	docs/operations-guide/phases/phase-02/04-employment-contract.html
M	docs/phases/DECISIONS.md
M	docs/plans/attendance-in-out-model-study.md
M	docs/system-operational-map/learning/SCREENS/E-3 - Employment contracts.md
M	packages/contracts/src/identity.ts
M	packages/contracts/src/index.ts
M	packages/contracts/src/org.ts
M	qa/QA-PERFORMANCE-BENCHMARK.md
M	tools/e2e/ACTIONS.md
M	tools/e2e/act.ts
M	tools/e2e/actions/a1.ts
A	tools/e2e/actions/a3.ts
M	tools/e2e/actions/a4.ts
M	tools/e2e/actions/e3.ts
M	tools/e2e/actions/e7.ts
M	tools/e2e/actions/index.ts
M	tools/e2e/actions/smoke.ts
M	tools/e2e/actions/t1.ts
M	tools/e2e/actions/t2.ts
A	tools/e2e/actions/t3.ts
M	tools/e2e/actions/t6.ts
M	tools/e2e/index.ts

## Lane branch delta from main fb6c37b0

These ten paths are the complete tracked branch diff relative to main; the A-4 action also has one uncommitted retry-bound change at final status:

M	app/src/pages/admin/A03WorkPackages.tsx
M	app/src/pages/admin/A04PriceLists.tsx
M	app/src/testids.ts
M	tools/e2e/ACTIONS.md
A	tools/e2e/actions/a3.ts
M	tools/e2e/actions/a4.ts
M	tools/e2e/actions/e3.ts
M	tools/e2e/actions/index.ts
M	tools/e2e/actions/smoke.ts
M	tools/e2e/actions/t1.ts

Lane-authored app/src changes are test IDs / registry wiring and removal of a duplicate TESTIDS import for app typecheck. They do not change application behavior. The sole uncommitted working-tree path is:

M	tools/e2e/actions/a4.ts — increase the shared A-4 option wait from 10 to 30 seconds after repeated selector timing failures.

## Recent commits

ee754db5 (HEAD -> issues/r04-actions-2) Merge main into issues/r04-actions-2
25de65d4 qa(r04): priced billing setup and retest
fb6c37b0 (main) fix(pd677): all-grades price-list cells for ungraded contracts
