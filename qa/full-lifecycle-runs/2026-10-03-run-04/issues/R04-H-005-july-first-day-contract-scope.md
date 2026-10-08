# R04-H-005 — July 1 record remains outside the new package scope

- Class: **harness/setup**
- Expected: every July cohort attendance record joins the July Phosphate work package.
- Actual: the four predecessor employment contracts already began 2026-07-01. E-3 requires an amendment effective date strictly after the predecessor start (`api/src/kernel/identity/contract.service.ts:688-700`), so the shared action created package-linked successors from 2026-07-02. One QA-E02 record dated 2026-07-01 remains on its package-less predecessor and was excluded from B-1.
- Evidence: `data/e3-work-package-assignments.json`; `data/billing-oracle-independent.json` (`recordsWithoutJulyWorkPackage`); B-1 run `records: 66` in `data/billing-actual-comparison.md:3-5`; source readback `sql/1791114732644-r04-independent-billing-oracle-source.txt`.

The July 1 record was not reassigned through SQL or by an unapproved workflow.
