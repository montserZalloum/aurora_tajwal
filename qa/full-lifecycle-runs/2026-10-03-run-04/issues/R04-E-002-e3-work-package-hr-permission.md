# R04-E-002 — E-3 work-package options unavailable to HR (fixed)

- Class: **product role/permission gap; resolved on main `ed80c0d1`.**
- Severity when open: P2 / medium — U-133/hr could not complete the required package assignment.
- Expected: with `identity.contract.create` or `identity.contract.amend`, U-133/hr can read and choose the active July Phosphate work package on E-3 create and successor forms.
- Historical actual: on build `314f2517`, E-3's package-list request returned HTTP 403 `PermissionDenied` to U-133; the earlier U-140 workaround is retained in the prior-run evidence.
- Current result: on `ed80c0d1`, U-133's E-3 picker request returned HTTP 200 and listed `QA Phosphate July Work Package R04C` on both create and successor. U-133 then created the four July 2 successors through E-3; all four saved rows read back the package and `CNT-2025-204`/`QA-PHX-R04-PL-01` linkage.

Evidence: `data/action-smoke-e3-work-package.json`; `data/r04c-billing-config.json`; `screenshots/r04c-e3-hr-create-package-picker.png`; `screenshots/r04c-e3-contract-row-qa-e01.png` through `...qa-e04.png`; SQL read-back `sql/1791126586979-r04c-e3-assignment-readback-qa-e04.txt` and sibling per-person read-backs.

No authorization behavior was changed during the run. The package options endpoint now permits the two identity contract permissions; R04-E-002 is closed as fixed.
