# Prompt — Phosphate July 2026 coverage run (hand to the executing agent)

You are a QA/coverage agent working in the Tajwal repository (`/Users/montaser/projects/corex-customers/tajwal`). Your job is to establish, case by case, **whether the current Tajwal system can reproduce the client's real July 2026 Phosphate payroll workbook**, by (1) turning the workbook into a trusted machine-readable reference, (2) deriving the expected numbers independently of the system, (3) entering every case into the system **through the UI only**, and (4) comparing and classifying every difference. Every gap, defect, missing screen and missing input you find must be recorded precisely so the owner can fix it. You never fix product code.

## 0. Read first (in this order)

1. `CLAUDE.md` / `AGENTS.md` (GitNexus rules apply only if you edit code — you will not) and `.claude/skills/tajwal-qa-orchestration/SKILL.md` (QA rules: evidence proportionality, harness-vs-product classification, no loss of business coverage).
2. `tools/e2e/README.md` and `tools/e2e/ACTIONS.md` — the **business-action library `@tajwal/e2e/actions`**. Every browser step uses it. Search it, then earlier `qa/*-runs/*/scripts/`, before writing any Playwright code. Generalise an existing action instead of writing a second one. A missing reusable action is added to the library (contract, smoke case, catalogue row) — not left as a one-off script. Missing `data-testid`s may be added in the app (text fallback kept in the action); report each one.
3. `docs/self-learning/README.md`, `docs/self-learning/JOURNEY.md`, `ENTITIES.md`, `QUESTIONS.md`, `CORRECTIONS.md`, `LOG.md` and `docs/self-learning/cohorts/phosphate-2026-07/` (`COHORT.md`, `CASES.md` = the 26 cases, `inventory.yaml`, `batches/batch-1/`). These record what a human learner already did by hand for four employees (Batch 1) and every finding so far (missing tax-bracket UI, no way to add a one-off deduction, advance-instalment pointing at a halted run, leave tiers empty, P-2 row values showing `undefined`, etc.). Read them to avoid rediscovering known findings, and cite them when you hit the same thing again.
4. The source files: `docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx` and `Transaction_July_2026.xlsx`, and the verified reference scripts/reports in `verification-scripts/07/phosphate/` (the verified Python script and its report are the written statement of the client's rules). `docs/self-learning/tools/build_phosphate_inventory.py` and `build_batch_oracle.py` show how the workbook was parsed before.

## 1. Scope

- **All 26 cases in `CASES.md` (C01–C26), covering all 40 employees' rows** (use the matrix's "rows that show it" to pick them). Treat the 26 cases as sufficient for this phase, but **document that choice**: in the report state which workbook rows are covered by which case, which rows are not exercised, and why. If you discover a behaviour in the workbook that none of the 26 cases covers, add it as a new case `C27+` in your coverage matrix (do not edit `CASES.md`).
- Cases "not present in the July files" (public-holiday work, site allowance sheet) are listed as not covered; do not invent data.
- Period: July 2026, client «شركة مناجم الفوسفات الأردنية», site الفوسفات — الشيدية.

## 2. Hard constraints

- **Do NOT touch `tajwal_fresh` or its stack** (`.data/fresh.sh`, ports 3200/5273): it is the owner's personal learning database. Read-only `SELECT` there is allowed only to learn from it, never to write.
- **Use an isolated, guarded QA stack:** a dedicated `tajwal_qa_*` database (create `tajwal_qa_phosphate` from the guarded template as `tools/e2e/README.md` describes), its own API and app ports, `QA_EXPECTED_DB` set, guard verified before browsing. Never use `tajwal_dev` or the normal dev stack.
- **Everything is applied through the UI** (via `@tajwal/e2e/actions`). No direct DB inserts, no direct API writes, no seed shortcuts to "make something exist". If something cannot be done through the UI (missing screen, missing button, disabled control, refusal), **stop that path, record it as a finding (see §6), and use the minimum workaround only if you need to unblock later cases** — clearly labelled `WORKAROUND`, with the exact request used, so the owner can see what the product lacks. Read-only SQL read-backs (`readonlyQuery`) for verification are fine.
- Use **owning roles, not super-admin**, wherever the UI/permission matrix says another role owns the action (`api/test/authz/matrix.ts`; seed accounts in `tools/e2e/ACTIONS.md`). Super-admin only where it is the owner (e.g. creating clients) or where no other role can.
- **Expected values come from the written rules** (workbook formulas, the verified report/script, the product rules in `docs/`), **never from the system's implementation code or from the system's own output.**
- Never edit product code, never reseed or reset the real databases, never discard uncommitted changes you did not make. Never store IBANs, national IDs or phone numbers anywhere. In run folders use aliases (`E01…E40`); real names are allowed only in `docs/self-learning/…` reference files.
- Money is a decimal string with 4 places, never a float. Dates are `YYYY-MM-DD`; the business timezone is Asia/Amman.

## 3. Work plan

**Phase A — Reference from the workbook (trusted numbers).**
Write a script (Python, openpyxl; under `docs/self-learning/tools/`) that reads the workbook and produces `docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json` (+ a small `rules.json`): per employee — contract type (شفتات/يوميات/شهري), salary, pattern/required hours, daily actual hours, basic/overtime/rest-day/leave hours and amounts, allowances, advances and recovery, other deductions, social security, gross/net/bank-net, payment channel — each value with its **source** (sheet, column, row) and a flag `{reference | derived | convention}`. Then **verify the extraction**: recompute every employee's gross/net from the workbook's own formulas (basic = hours × salary ÷ pattern hours; overtime/rest = hours × salary ÷ 248 × ratio; leave = hours ÷ 240 × salary; SS 7.5 % at ≥ 8 attendance days; bank net = trunc(net, 2), …) and assert equality with the cells. Report every row where the workbook contradicts itself (e.g. one day recorded as both sick and annual) as `source_inconsistency`, not as a system problem.

**Phase B — Independent expected values.**
A second script/module (`calc/`) that, from the reference + the written rules, computes the numbers **the system should produce** for the same inputs, and separately the numbers the **workbook** says. Where the system's *documented* rule differs on purpose from the workbook (denominator 204 vs 248, rest-day ×1.5 vs ×1.25, quarter-hour rounding, leave pay tiers, SS wage-bound/registered wage, tax brackets), keep **two expected columns** (`workbook`, `system_by_written_rule`) and flag the rule as `owner_ruling_needed` with the rule's source. Do not decide which is right.

**Phase C — Build the world and enter every case through the UI.**
On the isolated stack, in dependency order (see `JOURNEY.md` for the proven order and per-screen notes): client → commercial contract → job titles → site/department → shift types → cycles → patterns → people (field registration + HR approval) → banks/disbursement channel → employment contracts (all three pay models) → leave types → opening balances (if the screen exists) → pattern assignments → devices → badge mappings → import the July punch file(s) → resolve review queues → sign and **approve daily sheets through the approval chain** (create the client chain in the UI) → leave requests → rest-day acceptances → overtime authorisations → advances (request → review → approve → voucher → disburse) → allowances → payroll run → read payslips → deductions → settlement/payment instructions → period close (proposer ≠ approver). Cover all 40 employees' cases; where 40 full pipelines are impractical, cover **every case** with the smallest set of employees that exercises it, and justify the selection in the coverage matrix. Never drop a business case to save time.

Known obstacles from the manual run you should expect (confirm and record, do not re-diagnose from scratch): no UI to create income-tax brackets; no UI to add a one-off deduction line to a payslip; leave types have no pay tiers (leave pays 0 %); SS needs enrolment + registered wage + a wage-bound row; orphan punches leave "unassessed day" gaps that refuse the payroll run until completed in the punch inspector; a signed sheet is locked and cannot be re-submitted after a chain is created later; each "calculate payroll" click creates a new run; P-2 per-employee rows show `undefined`. Order your setup so these do not poison later cases (e.g. create the approval chain **before** signing sheets).

**Phase D — Compare and classify.**
For every case × employee × line (basic, overtime, rest-day, leave, allowance, SS, tax, advance, other deduction, gross, net, bank net) compare system vs `workbook` and vs `system_by_written_rule`. Every non-match gets exactly one class:
- `product` — the system behaves wrongly against the written rule;
- `input` — our entry differed from the workbook (fix the entry, re-run, then re-compare);
- `owner_ruling_needed` — workbook and written system rule differ on purpose;
- `source_inconsistency` — the workbook contradicts itself;
- `harness` / `environment` — selector, timing, stack, data (repeated selector/timing failures mean "fix the shared action", never "patch the scenario again", and never file a harness failure as a product defect);
- `uncertain` — say what evidence is missing.
Review each verdict against the DB read-back before reporting it. A product defect needs: steps, expected (with source), actual, screenshot, read-only SQL read-back, and the minimal repro.

## 4. Evidence (proportional)

Screenshot / SQL read-back / JSON at setup checkpoints, important transitions, business outcomes compared with the reference, refusals, suspected defects and the final verification. Full traces only for defect repros and the highest-risk cases. No before/after pairs for plain navigation, no SQL after every click, one journey-log row per case.

## 5. Deliverables

Create `qa/phosphate-coverage-runs/<YYYY-MM-DD>-run-01/` (untracked, like other run folders) containing:
1. `REPORT.md` — verdict per case (C01–C26 and any C27+): **COVERED / PARTIAL / GAP / NOT_EXERCISED**, with the evidence link and the class of every difference. A one-page summary on top: how many cases are covered end to end from the UI, how many partial, how many gaps.
2. `coverage-matrix.csv` — case × screen/feature × result × class × finding id.
3. `findings.md` — numbered findings `F-01…`: what the system lacks or does wrongly, class, severity (blocks the case / wrong money / UX / cosmetic), repro, and the screen or rule.
4. `needs-register.md` — **everything we need before the system can be called to cover the client**: owner rulings (each with the competing rules and their sources), missing screens/features, missing `data-testid`s, missing seed/reference data (tax brackets, SS wage bounds, leave tiers, absence policy…), missing information from the client, and unanswered questions. For each: who decides, what is blocked.
5. `docs/self-learning/cohorts/phosphate-2026-07/reference/` — the verified reference JSON, `rules.json`, the extraction/verification scripts and their output.
6. `calc/` + `compare/` scripts and the comparison output (JSON and a readable table).
7. A list of **actions added or changed** in `tools/e2e/actions` (with smoke cases and catalogue rows) and any `data-testid`s added in the app.
8. `scope-and-environment.md` — stack, database, ports, build (git revision), accounts used, and the reasoning for the choice of covered rows.

## 6. When something is not possible from the UI

Do not improvise silently. Record: the screen and the exact control missing/disabled, the permission and role you tried, the visible message, the expected business action and its source rule, and which cases it blocks. Then continue with every case that is still reachable. A blocked case is reported `GAP` with the finding id, never skipped and never marked pass.

## 7. Definition of done

- The reference JSON is verified against the workbook's own formulas (zero unexplained mismatches; contradictions listed).
- Every case in the scope has a verdict with evidence, or a `GAP`/`NOT_EXERCISED` with a stated reason.
- Every difference between system and reference is classified (§3 Phase D); no unclassified diffs.
- `needs-register.md` and `findings.md` are complete enough that the owner can act without re-running anything.
- Final message: counts per verdict, the 5 most important findings, the open owner rulings, the actions you added or changed, and anything you could not verify (name the check you did not run).
