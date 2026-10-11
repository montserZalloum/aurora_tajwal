# Phosphate Run-02 setup

## Result

The Run-02 world, immutable setup snapshot, and from-scratch proof passed. The corrected dry P-2 check also passed under R02-008: with no attendance and no accounting periods, the `/payroll/periods` envelope returned the current-minus-two fallback (`2026-08` on 2026-10-10), so the picker correctly offered August–October and omitted July. The missing-month result is typed and retained; no payment run was attempted. `BlockingItems` / `unapproved_days` assessment is deferred to Run-02 stage 1 after the July import.

No July attendance was imported and no C01–C26 cases were run. Final snapshot readback has `attendance_record=0`, `payroll_run=0`, `unresolved_badge_sighting=0`.

## Entry point

Run `bash qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep/scripts/setup-run02.sh tajwal_qa_phos_run02` for the working database, or pass `tajwal_qa_phos_run02_proof` for the from-scratch proof target. Both targets are created from `template0`; the runner allowlists only the working, snapshot, proof, proof-snapshot, and disposable dry names. Every migration, seed, and UI phase guards the exact database and the 3550/4723 stack. It stops the stack and clears the ports on exit. When the R02-008 empty-data dry-P-2 readback passes, `dry-p2.sh` returns 0 and the entrypoint propagates exit 0.

**Delta status:** dry P-2 passed with exit code 0 on a fresh disposable clone. Per instruction, this delta reran only `dry-p2.sh`; it did not rebuild the working setup, snapshot, or proof databases. The full entrypoint's propagation is established by its existing fail-fast call to `dry-p2.sh`, but the full entrypoint was not rerun in this delta.

## Setup steps and evidence

| Step | Action and readback | Durable evidence |
|---|---|---|
| 1. Create and migrate | Create from `template0`; run all migrations to head `1191`; run only `seedThrough('p0')`. P0 readback: legal_entity 1, role 12, permission 263, role_permission 969, user_account 9, tag 8, reason_code 15, rule_template 51, rule_set 5, site_profile 4, data_scope 0, client 0, person 0. | `data/p0-readback-tajwal_qa_phos_run02.json` |
| 2. Credentials | Staff sign-ins use `SEED_DEFAULT_PASSWORD`. Invite activation uses the separate `INVITED_USER_PASSWORD` source (or an ephemeral random value when no invited-password source is set). The values are never crossed or written to evidence. | Environment only; no password or hash evidence |
| 3. Staff scopes | U-152 grants the minimum PHOSPHATE legal-entity, site, and department scopes through A-13 to U-140, U-121, U-112, U-133, and U-104. **WORKAROUND: p0 seed has no `data_scope` rows.** Ten staff scopes were added; the final 11th scope belongs to U-171b. | `data/setup-stages-tajwal_qa_phos_run02.json`; snapshot readback |
| 4. Client representative | A-18 invites and activates U-171b with the invited-user credential, links the account to PHOSPHATE, and grants PHOSPHATE client scope. The seeded U-171 remains unused because it has no external client link. A-14 readback found four stations and no PD-714 unstaffed client-representative warning. | Setup-stage readbacks; `external_user_link=1`; snapshot key values |
| 5. Reference rows | The narrow `seed-run02-references.ts` loader inserts only RC-W1…RC-W7 and the two SS wage bounds. The entrypoint runs the loader command twice per database: from fresh p0, the first command inserted 7 workflow reasons and 2 bounds; the second inserted 0 of each. Each command also calls the underlying seed functions twice and verifies its second call inserts 0. OT-01 was added through A-21. No full `db:seed` ran. | `data/reference-seed-idempotency.json`; snapshot reason/bound values |
| 6. Paid leave tiers | A-7 saved complete schedules: ANNUAL day 1 onward at 100%; SICK days 1–14 at 100%, days 15–28 at 100% when hospitalised, and days 15–28 at 50% with medical-committee condition. Readback is four rows across the two types. Rule source: [PRD §5.5.4](../../../docs/PRD.md#L1762) lines 1762–1787, including the statutory sick tiers at line 1785; [PD-698](../../../docs/handoffs/pf-round-decisions.md#L6) says an empty schedule is refused and 0.00% must be explicit when intentionally unpaid. | Setup-stage readbacks; `leave_tier=4` and snapshot `configValues.leaveTiers` |
| 7. C16 settlement category | A-6 created `PHOS-C16-OTHER-DEDUCTION` with sign −1 for the one-off other deduction. | Setup-stage readback; snapshot key values |
| 8. C17 hire-date workaround | E-2 applies 2026-06-30 to E18, E20, E25, and E39, with reason `workbook has no hire date; client input C17 pending`. This is an explicit workaround, not a confirmed hire-date fact. No wage was adjusted to fit payroll output. E40 `يوميات` is stored as daily `36.4839` from monthly `1131 / 31`; شفتات remains monthly per the Run-01 scope rule. | Setup-stage readbacks; alias-only cohort snapshot |
| 9. Remaining setup world | A-1 client/contract, A-2 site/department, nine A-5 job titles, A-11 PHOSPHATE profile activation, A-15's two device definitions, R-1 shifts, R-2 cycles/pattern generation, R-5 assignments, E-7/E-3 people and contracts, E-2 SS/disbursement inputs, and E-9 opening balances were set up. The four-station PD-720 chain and overtime rules are present. No unresolved badge sightings exist; no C14 advance-request window was created because it is case-time setup and Run-01 had none. E-9 posted 14 opening plans, matched all 12 control totals, and materialized eight leave balances. | `data/setup-stages-tajwal_qa_phos_run02.json`; `data/readback-tajwal_qa_phos_run02_setup.json` |
| 10. Snapshot | Stop the app/API, clone the working database to `tajwal_qa_phos_run02_setup`, then read back migration head, row counts, and key values. The manifest records snapshot time, build commit, migration head, and counts. | `snapshots/tajwal_qa_phos_run02_setup.json`; `snapshots/tajwal_qa_phos_run02_setup.readback.json` |

The per-stage JSON and final deterministic readback are the retained checkpoint evidence. `readonlyQuery` automatically writes every internal SELECT, so the runner discards that high-volume trace after durable readbacks are written. An initial UI screenshot was removed because the logged-in app chrome displayed a real operator name; the P-2 result is preserved in structured JSON without personal identifiers.

## Run-01 `setup_done` comparison

Read-only count comparison used `tajwal_qa_phosphate_snap_setup_done` (migration head 1156) against the Run-02 snapshot (head 1191). These are the only changed table counts among the 39 compared tables; the other 29 counts match.

| Table | Run-01 → Run-02 | Reason |
|---|---:|---|
| `bank` | 4 → 3 | Run-01 contains an extra `QA-A6-SMOKE-BANK` test residue; Run-02 retains the three PHOSPHATE banks. |
| `external_user_link` | 0 → 1 | Run-02 has the intentionally invited and linked U-171b. |
| `leave_balance` | 0 → 8 | Run-02 posted the E-9 opening batch and materialized eight balances. |
| `leave_tier` | 0 → 4 | Run-02 completes ANNUAL and SICK schedules through A-7. |
| `reason_code` | 14 → 23 | Seven workflow reasons, OT-01, and migration reason `MIG-OPENING-POST`. |
| `rule` | 133 → 188 | The newer system rule-set v2 draft has 55 rules; Run-01 has the v1 baseline. |
| `rule_set` | 5 → 6 | The newer system v2 draft rule-set is present. |
| `schema_migration` | 174 → 185 | Run-02 is at migration head 1191; Run-01 was at 1156. |
| `settlement_category` | 0 → 1 | A-6 C16 negative-sign category. |
| `ss_wage_bound` | 0 → 2 | The narrow idempotent loader added the two configured bounds absent from p0. |

Approval-chain/station counts remain 1/4. PD-720 migration 1191 changes supported scope kinds/effective resolution without changing those counts. `accounting_period` remains 0 in both setup snapshots. Differences in cohort inputs are intentional corrections described above; no payroll amount was used to tune a contract input.

## Fresh proof

`setup-run02.sh tajwal_qa_phos_run02_proof` created a second database from `template0`, migrated to 1191, seeded p0, rebuilt the world through the same actions/loaders, and created `tajwal_qa_phos_run02_proof_setup`. The deterministic readback comparison passed: counts and key configuration values matched the main snapshot; IDs and timestamps are excluded. Both proof databases were dropped. JSON evidence remains at `data/readback-tajwal_qa_phos_run02_proof_setup.json` and `snapshots/tajwal_qa_phos_run02_proof_setup.json`.

Action smoke cases passed during the proof: `a6-negative-category`, `a7-create-scheduled-type`, and `e2-hire-date` (`data/action-smoke-results.json`).

Validation retries and classifications:

| Observation | Class | Correction / final status |
|---|---|---|
| E2 hire-date smoke initially filtered for `active`; seeded E18 is `probation`. | harness | Removed the unrelated status filter; the proof smoke passed. |
| Initial P-2 selection timed out when July was absent from the month picker. | harness | Updated shared `p2.selectPeriod` to report the typed `payroll_month_unavailable` result and available options. The final dry read now passes under R02-008; the absent month is expected with zero attendance and zero accounting periods. |
| Initial P-2 config readback queried `leave_tier.id`, but the table key is `sequence`. | harness | Corrected the readback query; all configuration counts passed. |
| One standalone smoke command was first invoked without the required expected-database guard environment. | environment | It stopped before DB/UI access. The three setup action smokes were then run successfully by the guarded proof runner. |
| The first double-command reference-loader attempt rejected a completed 7/2 reference set on its second command. | harness | The loader now accepts only empty or complete reference state; the fresh proof passed with first command 7/2 and second command 0/0. |

## Dry P-2 on the snapshot

`dry-p2.sh` freshly cloned `tajwal_qa_phos_run02_setup` to `tajwal_qa_phos_run02_dry`, logged in as U-104, checked P-2, then dropped the disposable clone. Configuration preflight passed: PHOSPHATE profile 1, overtime rules 2, SS bounds 2, ANNUAL tiers 1, SICK tiers 3, workflow reasons 7, and income-tax brackets 0 (accepted per R-INCOME-TAX; the workbook has no tax amount). The readback found `attendance_record=0` and `accounting_period=0`.

The `GET /api/payroll/periods` envelope returned HTTP 200 with `earliest_year_month=2026-08`, matching the current-minus-two fallback on 2026-10-10. The picker offered exactly `2026-08`, `2026-09`, and `2026-10`; July was absent because no payroll-data month exists before the fallback floor. `p2.selectPeriod` retained the typed `payroll_month_unavailable` result with those available months. No configuration blocker or HTTP 500 occurred. Readiness and payment were not attempted because July is not a payroll month in the empty snapshot. `BlockingItems` / `unapproved_days` is **deferred to the first stage after the July import (Run-02 stage 1)**; it is not a failed check in this setup snapshot. Classification: **PASS under R02-008**. The dry script exited 0; the disposable database was dropped and ports 3550/4723 were clear.

Structured result: `data/dry-p2-readiness.json`. The reusable `p2.selectPeriod` action continues to return a typed result with the requested and available month values when a month is missing.

## Open client inputs

- **C17:** confirmed hire dates for E18, E20, E25, and E39. The 2026-06-30 dates are the labelled Run-01 workaround only.
- **C22:** E40 source attendance.
- Client-approved actual payment amounts.
- **F-11:** source evidence needed to decide typed versus punch attendance.
- Bank disbursement details remain absent where the input gives a bank channel but no IBAN; no account number was invented.

## Actions and loaders added or changed

- `tools/e2e/fixtures/seed-run02-references.ts`: narrow idempotent RC-W1…RC-W7 and SS-wage-bound loader; first/second-pass counts are read back.
- Reused A-13, A-18, A-21, A-11, E-2, E-3, E-7, E-9, R-1, R-2, and R-5 actions for the setup journey.
- Updated A-6/A-7 stable selectors and flows; added A-6 negative-category and A-7 scheduled-type smoke cases.
- Updated E-2 hire-date flow/smoke; E-3 contract selection now accepts a job-title code to disambiguate repeated Arabic labels.
- Updated E-9 modal targets and batch-readiness waits; added the required app `data-testid` values.
- Updated P-2 `selectPeriod` missing-month reporting; added the action catalogue note.

## Lane metrics

Command: `node tools/e2e/bench/lane-metrics.mjs --lane qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep/scripts --run qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep --prefix setup --cases 1 --json`.

| Model | Wall | Commands / failed | Run scripts (+SQL) | Shared actions used | Evidence (screenshots / traces / data) | Cases | Commands/case |
|---|---|---:|---:|---:|---:|---:|---:|
| gpt-6-luna / max (instructed) | unavailable | 0* / 0* | 2 (+0) | 38 | 0 / 0 / 2 | 1 | 0* |

`*` No relay `result.json` or populated `events.jsonl` exists, so model/wall and event-derived command counts are unavailable or zero; zeros do not represent total shell activity. The model/effort shown is the lane instruction. Raw output: `data/lane-metrics-setup.json`.
