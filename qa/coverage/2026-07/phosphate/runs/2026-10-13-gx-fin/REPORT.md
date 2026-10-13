# gx-fin — investigation relay

Deliverable: [FINANCIAL-RECONCILIATION.md](FINANCIAL-RECONCILIATION.md), with original formulas, exact inputs, independent arithmetic, snapshot rows, code paths, classifications, affected employees/client configurations and decidable owner questions. Supporting [EVIDENCE-APPENDIX.md](EVIDENCE-APPENDIX.md) contains all seven daily rows, all fourteen shifts premium recipients, verbatim formulas and E18's 31-day comparison.

| Gap | Reproduction / root cause | Disposition |
|---|---|---|
| G-36 | E27: Excel COUNT counts thirty typed-zero cells →59.6250 SS /−59.6250 net. Seeded daily contracts:0 distinct counted days, below16,0 SS/net. Code `api/src/money/payroll/ss/assessment.service.ts:596` also covers established monthly staff without attendance. Actual hire/type/enrollment history is unconfirmed. | Excel representation error proved; true client coverage unresolved. No automatic behavior change. |
| G-37 | 38×945.6÷248×1.25 →181.1129; same38h÷204 →220.1764. `api/src/money/payroll/templates/premiums.ts:190` uses basic hourly. Actual snapshots have0 accepted rest hours and global1.5 rest rule, not220.1764 paid. | Denominator choice remains a client-policy question; snapshot setup/quantity mismatch distinguished. |
| G-38 | Original daily branch is flat `AQ*1.5`, not basic×1.5. E12:48h×1.50 →72; basic×1.0 at QA daily18.7160/divisor8 →112.2960. Earlier24 JOD gap compares flat1.50 against flat1.00. `daily-wage.ts:32`, `premiums.ts:190`; rest schema has multiplier only. | Personal/client flat-rate policy unresolved; conditional flat-rest red spec proposed for orchestrator if policy is accepted. |
| G-39 | Same21h at required204 versus248 gives posted +21.5877. Actual paid51300s→82.5661, versus workbook100.0887 →−17.5226. Authorization, missing/inconsistent attendance and historical rounding explain separate components. | No confirmed pricer defect. Source quantities, premium contract basis and current exact-second rerun remain unverified. |

No product code, rules, migrations, seed data or reusable UI actions changed. No DB writes, recalculation, payroll/settlement action, source workbook write, push or merge. New files are investigation scripts, alias-only evidence and reports. Source workbook copy and Python venv stay locally ignored.

## Verification

* `rtk proxy lanes-gx/fin/.venv/bin/python lanes-gx/fin/scripts/extract_evidence.py` — both snapshot exports succeed,11 aliases each,56 historical slips and160 classifications each; original/copy SHA256 equal.
* `rtk proxy lanes-gx/fin/.venv/bin/python lanes-gx/fin/scripts/reconcile.py` —40 source rows /240 independently evaluated quantity and AW/AY/BJ comparisons pass at1e-9 tolerance;7 daily rows,14 shifts premium recipients.
* `rtk proxy lanes-gx/fin/.venv/bin/python lanes-gx/fin/scripts/verify_evidence.py` —PASS:12 quoted monetary assertions;9 snapshot financial/input exports equal;actual posted OT/missing rest-line witnesses; source-copy checksum; cited generated DB IDs; no source Arabic/English employee names or IBANs in JSON/Markdown. [Machine-readable result](evidence/verification.json).
* `rtk proxy pnpm -C packages/contracts build` —PASS.
* Initial `rtk proxy pnpm -C api typecheck` —environment failure: missing built `@tajwal/seed-data` declarations and cascading diagnostics. `rtk proxy pnpm exec tsc -b` built the root project references successfully; rerun `rtk proxy pnpm -C api typecheck` —PASS. No source edits to resolve this.
* No app changes, so separate app typecheck is not required by the lane preamble. Root `tsc -b` passed. No product specs added/modified/run; the independent analysis checks above are the verification. No claimed RED/GREEN product fix.

## GitNexus and residual limits

Concept queries and symbol contexts explicitly used main repo path `/Users/montaser/projects/corex-customers/tajwal`; index47 commits behind. Callers: `buildPremiumLines` is reached through payroll evaluator evaluate/priceMultiWindowPremiums; `dailyWageBasicHourly` through basic pricing and premium base selection; `ssDayCount` through SS assessment. No app symbol edit or proposed automatic fix, so no pre-edit risk warning to waive. Verified source paths in the lane; did not refresh the shared live index.

Initial CLI detect-changes using this unindexed lane as `--repo` failed (“Repository … not found”). The subsequent MCP graph check binds the indexed main repo and explicitly supplies `worktree=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-fin` to analyze this lane's staged diff. Result is retained in `evidence/gitnexus-detect-changes.json`. New investigation scripts are not in the stale main index, so zero mapped symbols must not be read as proof that they have no effects; manual review confirms no product files changed and scripts use workbook reads/SELECTs only.

Owner questions and PROPOSED-PD are in the main deliverable. No exact-second live rerun or signed-client contract facts were established. Other live client populations are outside these two QA snapshots; draft profile/template sharing is disclosed with its limits. All four gaps remain open at business-evidence level.

Branch: `issues/gx-fin`. Base/head before investigation commit: `f7dabc26b4c7860ca0a20f4c4672b0cca003660f`. The final response supplies the investigation commit hash (a committed file cannot contain its own hash).
