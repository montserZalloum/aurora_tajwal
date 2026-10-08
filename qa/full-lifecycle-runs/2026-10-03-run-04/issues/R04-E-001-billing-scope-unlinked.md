# R04-E-001 — E-3 work-package field missing from create and successor

- Class: **product (gap)**, as retained by the owner ruling; PD-675 fixed it on main `500a7bed`.
- Status: **fixed and verified**. The merged R04C build at `ed80c0d1` was exercised by U-133/hr through the shared E-3 actions.
- Impact: without E-3 work-package linkage, contracts created or succeeded through E-3 could not enter A-1/A-4 billing scope.

The original 6dba02f0 run showed four cohort contracts without `work_package_id`, and B-1 returned zero scoped records (`sql/r04-billing-scope-audit.txt:95`). The delta-2 harness/setup reclassification was withdrawn by the owner. PD-675 landed work-package selection on create and successor.

On fresh `tajwal_qa_e2e_r04c`, U-133/hr saw the active Phosphate package in both E-3 pickers, then saved package-linked successors for all four cohort contracts effective 2026-07-02. Each UI/SQL read-back links the July work package, commercial contract, and price list; no direct SQL/API write attached a package. R04-E-002 separately records the historical permission failure and its fix on `ed80c0d1`.

Evidence: `data/r04c-billing-config.json`; `data/action-smoke-e3-work-package.json`; `screenshots/r04c-e3-hr-create-package-picker.png`; `screenshots/r04c-e3-contract-row-qa-e01.png` through `...qa-e04.png`; `sql/1791126579324-r04c-billing-config-chain-readback.txt` and per-person assignment read-backs.

One QA-E02 attendance row dated 2026-07-01 remains on the package-less predecessor because the successor starts on July 2; see R04-H-005. This run did not reassign that row.
