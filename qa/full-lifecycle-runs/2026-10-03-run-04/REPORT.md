# Full-Lifecycle QA Run 04 — final report

**Current overall verdict (Delta 9): PASS — the PD-680 retest issued the July invoice as U-140. Invoice INV-2026-0001 reconciles 63 invoiced billing lines to labor JOD 742.8750, tax JOD 118.8600 at 16%, and grand total JOD 861.735. The inherited predecessor-owned template is resolved for the successor.** Evidence: data/r04e-delta9-invoice-issued-u140.json; sql/r04e-delta9-issued-invoice-line-status-readback.txt; screenshots/r04e-d9-july-invoice-issued-u140.png.

Delta 8's FAIL is historical and superseded by Delta 9. R04-E-009 is fixed and verified by PD-680. U-104's missing billing.invoice.issue is by design; role_permission assigns it to project_manager and super_admin, so U-140 is the owning issuer. R04-E-007(b) remains a non-blocking environment/setup data-scope gap for U-112; U-140 was the demonstrated in-scope A-17 actor. Delta 9's optional payroll check was not run.

Delta 6 historical run: 2026-10-05; merged main `abc1962c`, worktree HEAD `d9217596e8b57b4fa50ecba1ff53ffb41227e3c3`; guarded DB `tajwal_qa_e2e_r04e` cloned from `tajwal_qa_e2e_r04_snap_setup`. Worktree branch was `issues/r04-actions-2`, clean, and no Git writes were made (`data/r04e-worktree-state.txt:1-7`). R04E applied migrations 1157–1159; read-back shows 177 migrations, maximum 1159 (`sql/r04e-migration-version.txt:1-12`). Four pseudonymised Phosphate employees QA-E01–QA-E04, July 2026. Environment and source scope: `scope-and-environment.md`.



## Delta 9 — PD-680 invoice issue retest and final Run 04 verdict

**Final Run 04 verdict: PASS.** The lifecycle gates recorded in the earlier run remain passing; billing and invoice issue now pass after PD-679/PD-680. R04-E-008 passed its PD-679 retest in Delta 8. R04-E-009 passed its PD-680 retest in Delta 9. R04-E-007(a) is fixed by PD-678 owner ruling and was not independently re-exercised; R04-E-007(b) remains an environment/setup scope gap for U-112, with U-140 as the proven authorized workaround. The optional Delta 9 payroll retry was not run. The Delta 8 historical FAIL is superseded by the verified invoice issuance below.

### Delta 9 stage verdicts

| Stage | Verdict | Result and evidence |
|---|---|---|
| Install, contracts build, app build, API typecheck | PASS | Install, contract build, app build, and API typecheck exited 0; API had 0 errors. App was rebuilt after test ID changes before restarting. Migration stayed at 177 rows, max 1159. See data/r04e-delta9-build-checks.md and sql/r04e-migration-version.txt. |
| Stale draft cancellation | PASS | U-140 canceled stale draft 01M45Q0DSK3F7DDE8R2JVFQ9ZD in B-2 using the visible cancel control and existing CORRECTION_DETECTED billing reason. The shared action smoke passed 1/1; one guarded read-back shows status cancelled, null template, null number. Evidence: data/r04e-b2-cancel-stale-draft-smoke.json; sql/r04e-delta9-cancelled-draft-readback.txt; screenshots/r04e-b2-cancel-stale-draft.png. |
| Successor template picker / PD-680 | PASS | On the successor CNT-2025-204, the visible B-2 invoice template field showed “قالب المؤسسات” after the predecessor-owned template became available through the chain picker. The issued response and read-back show selected/resolved template id 8258bc654b06bade5952bd74cb, matching commercial_contract.invoice_template_id. Evidence: screenshots/r04e-b2-cancel-stale-draft.png; data/r04e-delta9-invoice-issued-u140.json; sql/r04e-delta9-issued-invoice-line-status-readback.txt. |
| Preview → draft → issue, U-140 | PASS | Existing shared B-2 action previewed, created the new draft, and issued invoice 01M45VZPJ7ZJVD8YJ1YMY7R6NM, number INV-2026-0001. The issued invoice has template_id 8258bc654b06bade5952bd74cb and 63 source lines. Labor is JOD 742.8750, tax rate 16% and tax JOD 118.8600, grand total JOD 861.735 at 3dp. Evidence: data/r04e-delta9-invoice-issued-u140.json; screenshots/r04e-d9-july-invoice-issued-u140.png. |
| Billing line status and amount read-back | PASS | A single guarded SQL read-back found 63 billing lines linked to this invoice; all 63 have status invoiced and the invoice id; their amount sum is JOD 742.8750, equal to labor subtotal. Evidence: sql/r04e-delta9-issued-invoice-line-status-readback.txt. |
| R04-E-009 / PD-680 | PASS — fixed and verified | The prior Delta 8 successor-template issue is resolved by the inherited-template chain picker and resolver. Append-only resolution is recorded in the issue file. |
| U-104 issue-permission note | BY DESIGN | U-104 has billing.invoice.manage but not billing.invoice.issue. The r04e role_permission read lists only project_manager and super_admin for billing.invoice.issue; U-140/project_manager is the designated owning issuer. This is not a defect. Evidence: sql/r04e-delta9-invoice-issuer-role-permission-readback.txt; prior authenticated U-104/U-140 reads in data/r04e-u104-b2-permission-read.json and data/r04e-u140-invoice-template-options-read.json. |
| Optional payroll retry / PD-676 | NOT RUN | Optional in this delta; no Delta 9 payroll runtime claim. Earlier payment-stage evidence remains in the full lifecycle report. |

### Invoice totals

| Measure | Oracle / expected | Issued invoice |
|---|---:|---:|
| Billable source lines | 63 | 63 |
| Labor sum | JOD 742.8750 | JOD 742.8750 |
| Tax rate | 16% | 16% |
| Tax | JOD 118.8600 | JOD 118.8600 |
| Grand total (PD-488, 3dp) | JOD 861.735 | JOD 861.735 |
| Billing line status | 63 invoiced lines, same invoice id | 63 invoiced lines, same invoice id |

PD-488 tax/grand-total rounding basis: docs/phases/DECISIONS.md:804. PD-17 line amount precision: docs/phases/DECISIONS.md:54.

### Delta 9 commands and results

~~~sh
rtk proxy pnpm install --prefer-offline
# exit 0; workspace already up to date.

rtk proxy pnpm -C packages/contracts build
# exit 0.

rtk proxy pnpm -C app build
# exit 0; rebuilt after test ID changes, standard >500KB bundle warning only.

NO_COLOR=1 rtk proxy pnpm -C api typecheck
# exit 0; 0 errors.

DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_qa_e2e_r04e rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C api db:migrate
# up to date; guarded read-back 177 migrations, max 1159.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e actions:smoke --only b2-cancel-draft
# b2.cancelDraftInvoice 1/1 PASS; canceled the target through U-140 B-2 UI.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-delta9-issue-u140.ts
# Issued INV-2026-0001; 63 lines; labor 742.8750, tax 118.8600, grand total 861.735; template ID matched inherited contract value.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- psql -X -q -A -F '|' -v ON_ERROR_STOP=1 -o sql/r04e-delta9-issued-invoice-line-status-readback.txt -c [guarded invoice and billing_line aggregate read]
# 63 linked billing lines; 63/63 invoiced; linked line amount 742.8750.

~~~ 

The first app launch command in this delta used a mistyped run-folder path and returned MODULE_NOT_FOUND; no service or business data changed. The corrected guarded app command started on 4573. The API/app were stopped and restarted only from this run’s owned process sessions; both were health-checked and stopped after verification.

### Delta 9 benchmark

node tools/e2e/bench/lane-metrics.mjs completed with exit 0 after initializing an empty events.jsonl; no synthetic events were added. Result row: 143 run scripts, 1 SQL file, 85 shared action references, 515 evidence files, 4 business cases; model/wall time unavailable, event-derived shell commands/failures 0. Full row: metrics/lane-r04-metrics-r04i.json.

### Delta 9 worktree changes

The only app/src change is test IDs in app/src/pages/billing/B02InvoiceBuilder.tsx for the draft-cancel button, dialog, reason select, and confirmation button; no product behavior changed. Shared action/library changes are tools/e2e/actions/b2.ts, tools/e2e/actions/smoke.ts, tools/e2e/actions/smoke-b2-cancel.ts, and tools/e2e/ACTIONS.md. The B-2 cancellation action smoke passed 1/1. No git writes or commits were made.

## Delta 8 — final priced billing and invoice issue on PD-679 build

### Delta 8 stage verdicts

| Stage | Verdict | Result and evidence |
|---|---|---|
| Install, contracts build, app build, API typecheck | PASS | Install, contracts build, mandatory app build and API typecheck exited 0; API had 0 errors. App bundle was rebuilt after merge before restart. Migration read-back remains 177 rows, max 1159. See data/r04e-build-checks.md and sql/r04e-migration-version.txt. |
| B-1 independent oracle | PASS | Pre-existing independent oracle cites PD-679 and expects 739.75 payable hours / JOD 742.8750. See data/r04e-billing-oracle.md. |
| B-1 PD-679 rerun / R04-E-008 | PASS — fixed and verified | U-104 reran B-1 as run 01M45PMCNGKGC7PB8DJXYWYYMQ. All 63 expected record/class lines matched quantity, rate, 4dp amount, all-grades price_list_item_id and status; 0 missing/extra/duplicate/mismatched lines, 0 held, 0 no-rate. Total quantity is 2,663,100 seconds / 739.75h. Exact billable line sum is JOD 742.8750. The run summary amountTotal is rounded to 2dp (742.88). Forty-one regular lines carry trace step “accepted_unauthorised overtime → regular rate” and name the T-7 item. Evidence: data/r04e-billing-actual-comparison.md:1-19; sql/r04e-billing-accepted-unauthorised-trace-readback.txt; screenshots/r04e-billing-after-client-approval.png; issues/R04-E-008-unauthorised-overtime-excluded-after-review.md. |
| B-2 preview | PASS | U-140 preview is unblocked: labor JOD 742.8750, tax JOD 118.8600 at the 16% contract rate, grand total JOD 861.735 at 3dp. PD-488 3dp rule: docs/phases/DECISIONS.md:804. Screenshot: screenshots/r04e-b2-july-issued-u140.png. |
| B-2 issue | FAIL — product R04-E-009 | No invoice issued. U-104 lacks billing.invoice.issue, so the issue control is disabled for that actor (data/r04e-u104-b2-permission-read.json); U-140 has issue permission but the successor template options GET returned 200 with 0 rows (data/r04e-u140-invoice-template-options-read.json). The inherited contract template belongs to the predecessor; UI created a draft with template_id NULL and blocked confirmation with “قالب المسوّدة لا يطابق القالب الذي عاينته. ألغِ المسوّدة قبل إنشاء فاتورة جديدة.” No issue request was sent. SQL evidence: sql/r04e-b2-template-lineage-readback.txt. Defect: issues/R04-E-009-invoice-template-lineage-blocks-successor-issue.md. |
| R04-E-008 ruling | PASS — fixed by PD-679 | Append-only resolution recorded. The current run confirms accepted_unauthorised seconds merge into regular-rate lines and trace the source queue item. |
| R04-E-007(a) ruling | PASS by owner ruling — PD-678 | Append-only resolution recorded. Existing U-140 authorization remains valid; no duplicate A-17 authorization was created. The picker change was not independently re-exercised. |
| Optional payroll start / PD-676 | NOT RUN | Delta 8 scope was final billing and invoice issue; no payroll result is claimed. |

### Delta 8 oracle versus actual

Rates are labelled QA fixture rates: regular JOD 1.0000/h and overtime JOD 1.5000/h. PD-679 requires the 51.75h resolved accepted_unauthorised overtime to merge into the regular line; only QA-E03’s 6.25 authorized hours use the premium cell. Each line amount truncates to 4dp. Full record-by-record comparison includes status and item ids in data/r04e-billing-actual-comparison.md:23-95.

| Employee | Regular incl. accepted unauthorised OT | Authorized overtime | Oracle total | Actual total |
|---|---:|---:|---:|---:|
| QA-E01 | 179.2500 h × 1.0000 = 179.2500 | — | JOD 179.2500 | JOD 179.2500 |
| QA-E02 | 191.5000 h × 1.0000 = 191.5000 | — | JOD 191.5000 | JOD 191.5000 |
| QA-E03 | 180.7500 h × 1.0000 = 180.7500 | 6.2500 h × 1.5000 = 9.3750 | JOD 190.1250 | JOD 190.1250 |
| QA-E04 | 182.0000 h × 1.0000 = 182.0000 | — | JOD 182.0000 | JOD 182.0000 |
| **Total** | **733.5000 h = JOD 733.5000** | **6.2500 h = JOD 9.3750** | **739.7500 h / JOD 742.8750** | **739.7500 h / JOD 742.8750** |

B-2 preview totals: labor JOD 742.8750 + tax JOD 118.8600 = grand total JOD 861.735. These are preview values only; the invoice remains unissued and has no invoice number. No issued-invoice total can be asserted.

### Delta 8 exact commands and results

~~~sh
rtk proxy pnpm install --prefer-offline
# exit 0

rtk proxy pnpm -C packages/contracts build
# exit 0

rtk proxy pnpm -C app build
# exit 0; rebuilt the client before restarting the app.

NO_COLOR=1 rtk proxy pnpm -C api typecheck
# exit 0; 0 errors.

DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_qa_e2e_r04e /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C api db:migrate
# up to date; guarded read-back: 177 migrations, max version 1159.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/start-stack.sh
# Wrapper children exited with the wrapper; ports were checked, owned API/app relaunched in persistent sessions, then health-checked.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-billing-run.ts
# U-104 B-1 run 01M45PMCNGKGC7PB8DJXYWYYMQ; 66 records, 0 held, 0 no-rate.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-billing-actual-compare.ts
# 63/63 lines match oracle; exact billable line sum JOD 742.8750.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-b2-issue-u140.ts
# U-140 B-2 preview passed; issue confirmation blocked by template mismatch before any issue POST.

rtk proxy node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/metrics/lane-r04-metrics-r04g --run /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04 --cases 4 --label 'R04 Delta 8 PD-679 priced billing and invoice retest on 572011e5 (r04e)' --json
# exit 0; result saved in metrics/lane-r04-metrics-r04g.json.
~~~
## Delta 7 — finish B-1 and B-2 on abc1962c / r04e

### Delta 7 stage verdicts

| Stage | Verdict | Result and evidence |
|---|---|---|
| App bundle rebuild and T-2 route | PASS; R04-E-006 reclassified environment/setup and resolved | The app had been serving a dist bundle built before merge d9217596. After pnpm -C app build and restart, T-2 rendered its route; one screenshot is screenshots/r04e-t2-approval-readback.png. Root cause and standing build step are recorded in issues/R04-E-006-t2-approval-route-not-rendered.md and scope-and-environment.md. |
| T-2 → T-16 → C-1 approvals | PASS after harness recovery | All 29 July sheets completed at T-2/T-16/C-1. C-1's initial session timed out after 15/29 and resumed in fresh short batches; July 4 completed; July 25 was re-signed and re-completed after A-17 changed classification. Evidence: data/r04e-t2-month-approval-routing.json, data/r04e-t16-july-approval-routing.json, data/r04e-c1-july-client-approval-routing.json, data/r04e-jul04-approval-chain.json, data/r04e-jul25-post-a17-approval-chain.json; R04-H-001. |
| A-17 employee scope / R04-E-007(b) | PASS as setup diagnosis | Exactly one GET /persons read per role: U-112 returned 39 people, no cohort; U-140 returned 176 including QA-E01–QA-E04. U-112's owner-confirmed legal-entity + dd8151… site scope omits QA site 01M41FVHEA60H1WKWB174C2E6Z. The seed/snapshot should add that active site scope if U-112 is intended for the QA site; none was granted during the run. The PRD says scope is resolved per user and mandatory in operations/money queries (docs/PRD.md:927-930,2344). Evidence: data/r04e-a17-person-scope-probe.json:1-48; data/r04e-a17-scope-adjudication.md:1-12. |
| A-17 requester picker / R04-E-007(a) | PRODUCT P2; workaround demonstrated | The permission matrix allows department_head/site_manager to manage OT authorization but denies their staff-account directory read, which A-17's requester picker calls. U-140/project_manager has both permissions and successfully completed the authorization with active U-112 as distinct requester. Evidence: api/test/authz/matrix.ts:892-897,1797-1802; api/src/kernel/iam/user.controller.ts:39-47; data/r04e-a17-picker-diagnostic.json; data/r04e-a17-e03-jul25-authorization-u140.json:1-24. |
| T-7 July OT decisions | PASS | 41 items were accepted as unauthorised through the owner screen. The remaining source-supported QA-E03 2026-07-25 item was auto-resolved as authorisation_attached when A-17 saved; one post-read shows 0 open July cohort items and total resolved = 42. Evidence: data/r04e-t7-july-ot-resolutions.json; data/r04e-t7-a17-auto-reconcile-readback.json:1-28. |
| B-1 independent oracle | PASS for independent expected calculation | The oracle was written before reading B-1 run or lines. It sums approved payable seconds per record/class and applies the saved all-grades cells; 67 attendance rows, 66 packaged, 2,663,100 payable seconds = 739.75h. One QA-E02 July 1 predecessor slice remains package-less under R04-H-005. July calendar contains no public holiday, so no holiday line or overtime_holiday class is due. Evidence: data/r04e-billing-oracle.md:1-18. |
| B-1 inherited price-list resolution / R04-E-005 | PASS — fixed and verified | All 63 expected record/class lines have the expected all-grades price_list_item_id and unit rate; no no_rate lines. The expected line ids are regular 01M458P6GHF2W6FH9XSQ6REZG0 and overtime 01M458P6GJPYSCP0D5MP5KQCH2. R04-E-005 passes its retest. Evidence: data/r04e-billing-actual-comparison.md:3-11,23-135; issues/R04-E-005-successor-inherited-price-list-unresolved.md. |
| B-1 amount/quantity policy comparison | FAIL — product R04-E-008 | Run 01M45EHCAVN2T3V80S684VNQYW completed with 104 lines and all-line quantity 2,663,100 seconds, but 41 unauthorised-OT rows are held/non-billable at the 1.5000 overtime cell. Actual billable lines are 688h / JOD 691.1250, versus oracle 739.75h / JOD 742.8750; billable shortfall 51.75h / JOD 51.7500. The actual held line amount sums to JOD 77.6250; amountTotal across all lines including held is JOD 768.7500. Rates, expected line price-list ids and expected line statuses match on the 63 oracle rows. Evidence: data/r04e-billing-actual-comparison.md:3-19,23-135; issues/R04-E-008-unauthorised-overtime-excluded-after-review.md. |
| B-2 preview / issue | FAIL; downstream safeguard correctly blocks issue | U-104 preview returned InvoiceBlocked with held_lines count 41 and Arabic message توجد بنود محتجزة لم تُحل بعد. Preview: labor 691.1250, non-labor 0.0000, adjustments 0.0000, tax 110.5800, grand total 801.705 at 3 dp. No invoice was issued and there is no invoice number. PD-17 truncates each line amount to 4 dp; PD-488 invoice grand total is 3 dp (docs/phases/DECISIONS.md:54,804). Because issue was refused, these are preview totals, not an issued invoice. Evidence: data/r04e-invoice-issue.json:6-64; screenshots/r04e-b2-july-held-billing.png. |
| Optional PD-676 payroll start | NOT RUN | This Delta 7 pass did not repeat payroll. The prior payment remains full-lifecycle evidence; the r04e optional zero-required-slice runtime check is not claimed. |
| Settlement, disbursement, close and PD-565 | NOT REPEATED | Delta 7 scoped work ended at B-2; retain prior full-lifecycle results as earlier run evidence. |

### Oracle versus B-1 actual amounts

The independent oracle expectation follows PRD-INV-21 and §5.3.8: unauthorised overtime hours remain visible/billable at the regular rate, while only the authorized 6.25 QA-E03 hours earn the overtime premium (docs/PRD.md:980,1532-1536). Per-line amounts truncate to 4 dp under PD-17 (docs/phases/DECISIONS.md:54). The 63 expected lines matched their selected price-list item ids; the 41 additional actual lines are held overtime lines. The detailed line-by-line table compares quantity, rate, amount, price_list_item_id and status in data/r04e-billing-actual-comparison.md and .json.

| Employee | Billing class / treatment | Oracle quantity × rate = amount (JOD) | Actual quantity × rate = amount (JOD) | Actual status |
|---|---|---:|---:|---|
| QA-E01 | Regular, excluding unauthorized OT | 168.0000 h × 1.0000 = 168.0000 | 168.0000 h × 1.0000 = 168.0000 | draft |
| QA-E01 | Unauthorized OT, expected at regular rate | 11.2500 h × 1.0000 = 11.2500 | 11.2500 h × 1.5000 = 16.8750 | held / unauthorised_overtime / billable=false |
| QA-E02 | Regular, excluding unauthorized OT | 179.2500 h × 1.0000 = 179.2500 | 179.2500 h × 1.0000 = 179.2500 | draft |
| QA-E02 | Unauthorized OT, expected at regular rate | 12.2500 h × 1.0000 = 12.2500 | 12.2500 h × 1.5000 = 18.3750 | held / unauthorised_overtime / billable=false |
| QA-E03 | Regular, excluding unauthorized OT | 167.2500 h × 1.0000 = 167.2500 | 167.2500 h × 1.0000 = 167.2500 | draft |
| QA-E03 | Unauthorized OT, expected at regular rate | 13.5000 h × 1.0000 = 13.5000 | 13.5000 h × 1.5000 = 20.2500 | held / unauthorised_overtime / billable=false |
| QA-E03 | Authorized overtime | 6.2500 h × 1.5000 = 9.3750 | 6.2500 h × 1.5000 = 9.3750 | draft |
| QA-E04 | Regular, excluding unauthorized OT | 167.2500 h × 1.0000 = 167.2500 | 167.2500 h × 1.0000 = 167.2500 | draft |
| QA-E04 | Unauthorized OT, expected at regular rate | 14.7500 h × 1.0000 = 14.7500 | 14.7500 h × 1.5000 = 22.1250 | held / unauthorised_overtime / billable=false |
| **Totals** | **Regular + unauthorized OT at regular + authorized OT** | **739.7500 h / JOD 742.8750** | **688.0000 h billable / JOD 691.1250; plus 51.7500 h held / JOD 77.6250** | **all 104 lines: JOD 768.7500 amountTotal** |

The regular-source-hour figures above decompose the independent oracle's pre-run sourceRecords after filtering to records with an effective work package. The rows use dayClassification.basicSeconds for regular, dayClassification.unauthorisedOvertimeSeconds for the regular-rate component, and authorisedOvertimeSeconds for overtime; the package-less QA-E02 July 1 predecessor is excluded (data/r04e-billing-oracle.json:1-12,2479-4691; data/r04e-billing-oracle.md:1-18). Those disjoint rows sum to 739.7500 hours. The four unauthorised-OT rows are expected at the regular cell but appear as extra held overtime lines at the overtime cell. These rows do not double-count the totals: regular-source + unauthorised-OT + authorized-OT are the three disjoint hour groups. Exact all-grades price_list_item_id comparisons and per-record quantity/rate/amount/status comparisons are in data/r04e-billing-actual-comparison.md:23-135 and data/r04e-billing-actual-comparison.json. Regular cell ID: 01M458P6GHF2W6FH9XSQ6REZG0; overtime cell ID: 01M458P6GJPYSCP0D5MP5KQCH2.

B-1 all-line payable quantity still equals the 739.75-hour oracle: 688.00 billable hours plus 51.75 held hours. The held JOD 77.6250 is excluded from billable sum. Including those held amounts gives the run's JOD 768.7500 amountTotal; it is not the expected invoiceable amount. B-2 showed a preview grand total of JOD 801.705 (JOD 691.1250 labor plus JOD 110.580 tax, rounded to 3 dp), but refused issue, so there is no invoice number or issued total.

### R04-E-005 retest verdict

PASS. On r04e the successor used its inherited predecessor-owned July list; all 63 expected lines match the intended all-grades regular/overtime cells, their rates and item ids, with zero no_rate lines. R04-E-008 remains a separate product failure in the treatment of unauthorised overtime. The resolution is appended rather than deleting the earlier R04-E-005 issue history.

### Delta 7 exact commands and results

All UI workflow scripts below were run through the guarded qa-run.sh wrapper with the r04e-only DB guard. The actions used existing shared UI actions and the named owning roles.

~~~sh
rtk proxy pnpm -C app build
# exit 0; rebuilt after merge d9217596 and before the QA app restart.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/start-stack.sh
# Run 04 stack healthy on API 3400 and app 4573, DB tajwal_qa_e2e_r04e; guard accepted only r04e.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-t2-send-month-approvals.ts
# T-2 sign/send completed for all 29 July sheets; the July 4 chain was routed separately.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-t16-approve-july.ts
# T-16 approved all 29 July sheets.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-c1-approve-remaining.ts
# C-1 completed all 29; the initial session stop was recovered with fresh action sessions.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-a17-person-scope-probe.ts
# One GET /persons read per role; U-112 has no cohort row, U-140 has all four.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-a17-source-authorization-pm.ts
# U-140 saved the 6.25-hour source-supported authorization with distinct active U-112 requester (HTTP 201).

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-t7-a17-auto-reconcile-readback.ts
# Queue read-back: 0 open July cohort items; 41 unauthorized plus 1 authorization-attached decision.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-billing-oracle.ts
# Independent oracle written before any billing-run/line read: 66 packaged records, 739.75h, JOD 742.8750.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-billing-run.ts
# U-104 B-1 completed run 01M45EHCAVN2T3V80S684VNQYW: 104 lines, 41 held, 0 no_rate.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-billing-actual-compare.ts
# 63 expected lines, 41 extra held lines; quantity total matched; billable JOD 691.1250, held JOD 77.6250.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04e-invoice-issue.ts
# U-104 preview refused with InvoiceBlocked / held_lines=41; no invoice number or issue.

rtk proxy node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/metrics/lane-r04-metrics-r04f --run /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04 --cases 4 --label 'R04 Delta 7 B-1 and B-2 retest on abc1962c (r04e)' --json > /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/metrics/lane-r04-metrics-r04f.json
# First invocation: exit 1, missing events.jsonl; initialized an empty input without synthetic events (R04-H-007).
# Rerun: exit 0; 139 run scripts + 1 SQL file, 85 shared action refs, 505 evidence files, 4 business cases. Model/wall unavailable; event-derived shell command/failure counts are zero.
~~~

The previous D6 install/contracts/typecheck results remain recorded in data/r04e-build-checks.md. No shared action or app/src code changed in Delta 7, so no new action smoke was needed; existing A-4 and A-21 smoke results are 1/1 PASS in data/action-smoke-a4-r04e.log and data/action-smoke-a21-r04e.log. Delta 7 changed only run-folder documentation, issue records and evidence/scripts listed below; no wt-r04 tracked source was changed. No invoice was issued, optional payroll was not repeated, and settlement/disbursement/close/PD-565 were outside this billing-only retest.

## Delta 6 — priced billing and invoice retest on abc1962c (historical; superseded by Delta 7)

### Delta 6 stage verdicts (historical; superseded by Delta 7)

| Stage | Verdict | Result and evidence |
|---|---|---|
| Install, contracts build, app/e2e/API typechecks | PASS | All commands exited 0; API typecheck emitted no diagnostics. Exact outputs are in `data/r04e-build-checks.md:1-13`. |
| Fresh environment and migrations | PASS | `r04e` is guarded as the only accepted database; migrations 1157, 1158 and 1159 applied; max migration 1159. Evidence: `scripts/qa-run.sh:1-4`, `data/r04e-migrate-verified.log:1-6`, `sql/r04e-migration-version.txt:1-12`. |
| A-4 all-grades rates | PASS | U-152 saved regular 1.0000 and overtime 1.5000 JOD/hour for `QA-PHX-R03-T1`, grade NULL. These are labelled QA synthetic rates because the retained Phosphate source packet contains no tariff. No `overtime_holiday` hours were earned. Evidence: `data/r04e-a4-all-grades-rates.json:1-30`, `data/r04e-billing-config.json:177-178`, `screenshots/r04e-a4-all-grades-rate-matrix.png`. |
| E-3 package successors / PD-675 acceptance | PASS | U-133 saved an active July successor with the Phosphate package and grade NULL for all four cohort contracts. Each successor starts 2026-07-02 because its predecessor starts 2026-07-01. Evidence: `data/r04e-billing-config.json:99-175`, `screenshots/r04e-e3-successor-grade-and-package-picker.png`, `screenshots/r04e-e3-contract-row-qa-e01.png` through `qa-e04.png`. |
| OT reason-code setup / R04-H-006 | PASS — setup issue resolved | U-152 created `QA-R03-SMOKE-OT` with note and approval required; A-21 smoke passed 1/1. Delta 6 named A-6, but the merged implementation explicitly keeps OT authorization reasons on A-21; A-6 owns the `ss`/`advance` reason lists. Evidence: `data/r04e-a21-overtime-reason-code.json:1-27`, `data/action-smoke-a21-r04e.log`, `app/src/pages/admin/A06Lookups.tsx:52-59`, `app/src/pages/admin/A21ReasonCodes.tsx:21-27`. |
| T-5 import, E-4 mapping and segment evidence | PASS for import/attribution | BioTime preview accepted 142 valid rows; cleaning made 68 pairs. E-4 mapped all four pseudonymous badges and reprocessed the held rows. Evidence: `data/r04e-t5-import.json:12-55`, `data/r04e-e4-badge-mapping.json:1-76`; additional attendance rows/read-backs are listed in `journey-log.md` Delta 6 entries. |
| T-2/T-16/C-1 approval routing | FAIL — product R04-E-006 | As U-112, the UI displayed `تعذّر تحميل مسار الاعتماد` / `تعذّر الاتصال بالخادم`; the approval strip path remained empty. The target API response was HTTP 200, schema-valid, and the browser had no failed request/error; no approval submission completed. Evidence: `data/r04e-t2-approval-diagnostic.json:1-19,197-390`, `data/r04e-t2-approval-schema-probe.json:1-34`, `screenshots/r04e-t2-approval-diagnostic.png`, `issues/R04-E-006-t2-approval-route-not-rendered.md`. |
| A-17 QA-E03 source authorization | FAIL — product R04-E-007 | As U-112, the successful person-list response contains 39 rows and no cohort employee; requester-list requests return HTTP 403 requiring `iam.user_account.read`. The employee picker has 0 options, requester remains loading, and no POST was sent. Evidence: `data/r04e-a17-picker-diagnostic.json:1-25,80-130`, `screenshots/r04e-a17-picker-diagnostic.png`, `issues/R04-E-007-a17-picker-permissions-block-authorization.md`. |
| T-7 OT decisions | PARTIAL | U-112 resolved 41 items as unauthorised; the source-supported QA-E03 2026-07-25 item remains open pending A-17. The one before/after queue read-back shows 42 then 1 July cohort items open. Evidence: `data/r04e-t7-owner-queue-read.json:1-8`, `data/r04e-t7-july-ot-resolutions.json:1-16`, `data/r04e-t7-owner-queue-postread.json:1-53`. |
| Pending no-record day import and day-state resolution | PASS | U-140 imported one synthetic OUT-only row; T-7 discarded the orphan OUT; the day reads absent, with no attendance record and no pending reasons. B-1 refusal was not retried because the approval chain was incomplete. Evidence: `data/r04e-pending-day-import.json:1-120`, `data/r04e-pending-day-resolution.json:132-145`, `sql/1791180682254-r04e-pending-day-resolution-readback.txt`. |
| B-1 R04-E-005 pricing retest / oracle comparison | BLOCKED — not run | Approval and A-17 blockers precede billing. No oracle was written, no B-1 run was created/read, and no current oracle-vs-actual quantity/rate/amount/item-ID/status table can be reported. R04-E-005 remains product, fixed-pending-retest from main `35a05855`; this Delta 6 run does not verify it. Evidence: `issues/R04-E-005-successor-inherited-price-list-unresolved.md` Delta 6 addendum; `data/r04e-t2-approval-diagnostic.json`; `data/r04e-a17-picker-diagnostic.json`. |
| B-2 preview/issue | BLOCKED — not run | There is no r04e B-1 run to preview. No invoice number, invoice total or issue result exists. The checked house rule is line amount truncated to 4 dp and invoice `grand_total` to 3 dp (PD-488); no invoice was available to verify those totals. Source: `docs/phases/DECISIONS.md:804`. |
| Optional PD-676 payroll check | NOT RUN | No r04e payroll start was attempted. PD-676 remains present in the build but has no new runtime result. See `issues/R04-U-003-payroll-retry-after-absence-resolution.md`. |
| Settlement/disbursement/close/PD-565 | NOT REPEATED | These stages were not part of the r04e billing retest; their earlier full-lifecycle results remain historical evidence only. See the original journey rows and `data/pd565-late-device-postread.json`. |

### OT billing rule and amount status

Written rules say that no overtime hour may receive a premium without a covering authorisation (`docs/PRD.md:980,1514-1529`) and that both authorised and unauthorised hours remain classified and visible to billing; authorisation controls the premium, not whether the hour exists (`docs/PRD.md:1532-1536`). **Inference from those rules:** unauthorised overtime remains billable at the regular rate; only covered hours may receive the premium. This is a written-rule inference, not an observed B-1 outcome in r04e. No amount oracle or actual line table was produced because approvals were incomplete. PD-488's checked invoice precision is four decimal places per line amount and three for invoice grand total (`docs/phases/DECISIONS.md:804`).

#### Oracle versus actual amount table

No r04e B-1 run exists, so these employee/hour-class values were not computed or observed. `N/C` means not computed; `N/A` means no actual line exists. The prior r04d JOD 768.7500 estimate is not carried forward as an r04e result because the July approval and overtime-authorisation gates did not complete.

| Employee | Hour class | Oracle quantity / rate / amount | Actual quantity / rate / amount / item / status |
|---|---|---|---|
| QA-E01 | regular | N/C | N/A — no B-1 run |
| QA-E01 | overtime | N/C | N/A — no B-1 run |
| QA-E01 | overtime_holiday | N/C | N/A — no B-1 run |
| QA-E02 | regular | N/C | N/A — no B-1 run |
| QA-E02 | overtime | N/C | N/A — no B-1 run |
| QA-E02 | overtime_holiday | N/C | N/A — no B-1 run |
| QA-E03 | regular | N/C | N/A — no B-1 run |
| QA-E03 | overtime | N/C | N/A — no B-1 run |
| QA-E03 | overtime_holiday | N/C | N/A — no B-1 run |
| QA-E04 | regular | N/C | N/A — no B-1 run |
| QA-E04 | overtime | N/C | N/A — no B-1 run |
| QA-E04 | overtime_holiday | N/C | N/A — no B-1 run |
| **Totals** | **all classes** | **N/C** | **N/A — no B-1 run or invoice** |

### Exact commands and results

```sh
rtk proxy pnpm install --prefer-offline
# exit 0 — all six workspace projects already up to date.
rtk proxy pnpm -C packages/contracts build
# exit 0 — tsc -b.
rtk proxy pnpm -C app typecheck
# exit 0 — tsc -b.
rtk proxy pnpm -C tools/e2e typecheck
# exit 0 — tsc --noEmit -p tsconfig.json.
NO_COLOR=1 rtk proxy pnpm -C api typecheck
# exit 0 — tsc -p tsconfig.json --noEmit; no diagnostics.

rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh --create-from-snapshot
# created tajwal_qa_e2e_r04e from tajwal_qa_e2e_r04_snap_setup.
rtk proxy env DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_qa_e2e_r04e /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C api db:migrate
# guard OK; applied 1157, 1158, 1159; 177 migrations, max 1159.
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e actions:smoke --only a4
# PASS a4; SUMMARY 1/1 PASS (data/action-smoke-a4-r04e.log).
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e actions:smoke --only a21
# PASS a21; SUMMARY 1/1 PASS (data/action-smoke-a21-r04e.log).

rtk proxy node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/metrics/lane-r04-metrics-r04e --run /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04 --cases 4 --label 'R04 Delta 6 priced billing and invoice retest on abc1962c (r04e)' --json > /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/metrics/lane-r04-metrics-r04e.json
# exit 0; 129 run scripts + 1 SQL file, 84 shared action refs, 464 evidence items, 4 business cases; model/wall unavailable and event-derived command counts 0.
```

Guarded R04E script invocations used the form `rtk proxy <run>/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx <run>/scripts/<name>.ts`. Executed scripts: `r04e-billing-configure.ts`, `r04e-t5-import.ts`, `r04e-e4-map.ts`, `r04e-t2-send-month-approvals.ts`, `r04e-t2-approval-diagnostic.ts`, `r04e-t2-approval-schema-probe.ts`, `r04e-a21-reason-code-readback.ts`, `r04e-a17-picker-diagnostic.ts`, `r04e-t7-owner-queue-read.ts`, `r04e-t7-resolve-july-ot.ts`, `r04e-t7-owner-queue-postread.ts`, `r04e-pending-day-import.ts`, and `r04e-pending-day-resolution.ts`. Each used the run's `scripts/qa-run.sh`; T-2 and A-17 did not complete their blocked business transitions, while persisted T-7/T-5/T-4 decisions used shared business actions. B-1, B-2, T-16 and C-1 scripts were not executed because their prerequisite gates were incomplete.

## Full-lifecycle stage verdicts through Delta 5 (historical baseline)

| Stage | Verdict | Result and evidence |
|---|---|---|
| Seeded closed-period reopen for July backdating | PASS | P-11 owner review and U-140 reopen were completed before backdating; guarded SQL before/after is in sql/1791049102276-r04-seed-reopen-before.txt and sql/1791049106793-r04-seed-reopen-after.txt. |
| BioTime device setup, import, mapping and pairing | PASS | T-5 accepted 142 valid rows and completed cleaning with 68 pairs; E-4 read-back shows all four aliases mapped. One source orphan was queued for day-state resolution. Evidence: data/t5-import.json, data/e4-badge-mapping.json, sql/1791054288799-r04-e4-badge-readback.txt and journey-log.md rows 100-105. |
| T-1/T-2/T-3 IN/OUT segments and accepted roster suggestion | PASS | T-1 typed segment, T-2 accepted roster suggestion and T-3 segment writes completed; journey-log.md rows 97-99 and 107-109 and action smoke evidence in data/action-smoke-t1-segment-create.json, data/action-smoke-t2-roster-suggestion.json and data/action-smoke-t3-segment-write.json. |
| T-6 held overlap and resolution | PASS | The overlap was resolved with adopt_device. Independent read-back confirms a resolved segment_conflict and the effective device-backed record; journey-log.md row 106, data/t6-conflict-postread.json and sql/1791056081936-r04-t6-conflict-corrected-postread.txt. The separate smoke helper's null read-back fields are classified as harness in issues/R04-H-002-t6-smoke-readback.md. |
| R8 grace/discretion/approved reduction | PASS | The adjustment chain and before/after seconds are in data/r8-adjustments.json and sql/1791057607806-r04-r8-after-balanced-adjustments.txt. |
| Unassessed workday refusal and absence-policy unblock | PASS for the B-1 gate; payroll not rerun in Delta 5 | As U-140, B-1 refused QA-E02 2026-07-29 with HTTP 409 `unassessed_day` and actionable Arabic text; after the orphan OUT was discarded through T-7, the day was absent with no record and no pending reasons, and B-1 completed. Evidence: `data/r04d-pending-billing-refusal.json`, `data/r04d-pending-day-resolution.json`, `screenshots/r04d-pending-billing-refusal.png`, and guarded SQL `sql/1791139319725-r04d-pending-day-resolution-readback.txt`. |
| T-2/T-16/C-1 attendance approval routing | PASS after harness recovery | C-1 stopped after 15/29 in the r04d continuation; a fresh session completed the remaining 14. A separate July 4 workday was routed U-112 → U-140 → U-171. The 29 source sheets and July 4 route are complete. Evidence: `data/r04d-c1-july-client-approval-routing.json`, `data/r04d-jul04-approval-chain.json`, `sql/1791139282419-r04d-jul04-approval-chain-readback.txt`, and `screenshots/r04d-c1-` / `r04d-jul04-` artifacts; class harness/setup in R04-H-001. |
| Payroll audit → post_audit → payment | PASS | Payment run 01M42RA5E3J223DVCKCT1A5221 completed with no halt reasons, after all client approvals; sql/r04-payroll-payment-oracle-readback.txt and journey-log.md rows 134-147. |
| Per-employee oracle comparison | PASS, with display rounding noted | Gross and employee SS match the independent oracle exactly for all four people. Stored unrounded pre-tax net equals gross minus employee SS. The markdown oracle displays net truncated to two decimals; the stored values therefore exceed the displayed figures by 0.0050, 0.0050, 0.0038 and 0.0037 JOD respectively. DD-5 income tax remains unresolved, so seeded income-tax and after-tax values were not asserted. Oracle: data/oracle-expected.md lines 25-28 and 36-39; actual payroll: sql/r04-payroll-payment-oracle-readback.txt lines 6-9. |
| B-1 billing run: attendance lines / pending-day gate / priced comparison | FAIL for priced amounts; quantities PASS | Oracle was written first: 66 packaged records, 2,663,100 payable seconds / 739.7500 h and 104 record/class lines. Run `01M4443W9TB19HBZH3ACTN6DXM` contains all 104 lines; quantities match every record/class and total. All 104 lines are held `no_rate`, actual rate/amount/price-list-item IDs are null; resolver candidate count is 0. All-grades cells exist at QA rates; the successor points to a predecessor-owned list, which the resolver rejects. Expected amount total is JOD 768.7500; actual billable total is null. R04-E-005 is product; R04-E-004 was fixed by PD-677; H-005 predecessor scope remains accepted. Evidence: `data/r04d-billing-oracle.md:1-21`, `data/r04d-billing-actual-comparison.md:1-24`, `data/r04d-billing-actual-comparison.json`, `data/r04d-billing-pricing-context.json:1-150`, `sql/1791141229850-r04d-billing-actual-lines-readback.txt`. |
| PD-675 E-3 package selector on create/successor | PASS for U-133 | On main `fb6c37b0`, U-133/hr saw the July package in both E-3 pickers and saved all four successor assignments, with grade left NULL. R04-E-002 is fixed and PD-675 is accepted. Evidence: `data/r04d-billing-config.json`, `screenshots/r04d-e3-hr-create-package-picker.png`, `screenshots/r04d-e3-successor-grade-and-package-picker.png`, and `screenshots/r04d-e3-contract-row-qa-e01.png` through `qa-e04.png`. |
| B-2 invoice preview / issue | FAIL / blocked; invoice not issued | U-104 reached the owning-role preview. `InvoiceBlocked`: 104 held lines, 1 open queue item and `no_lines`; preview returned zero rows, subtotals/tax/grand total are 0.0000/0.0000/0.000, and no invoice was issued. The residual queue item is the source-supported QA-E03 2026-07-25 overtime item; its A-17 authorization could not be entered because the clone has no overtime reason codes (R04-H-006). R04-E-005 still holds all 104 lines. Evidence: `data/r04d-invoice-issue.json`, `screenshots/r04d-b2-july-held-billing.png`, `data/r04d-t7-july-ot-resolutions.json`, `data/r04d-a17-setup-failure.json`. |
| A-4 default/no-grade price cell | PASS — R04-E-004 fixed by PD-677; full B-1 fallback unresolved by E-005 | U-152/admin saved regular and overtime `كل الدرجات` cells for the billing title at QA synthetic rates 1.0000/1.5000 JOD/hour. The shared A-4 smoke passes. The oracle cites these cell IDs, but the resolver cannot use the inherited predecessor-owned list through the successor. No overtime-holiday quantity was earned. Evidence: `data/r04d-billing-config.json`, `data/r04d-billing-pricing-context.json:24-50`, `data/action-smoke-a4-r04d.log`, `screenshots/r04d-a4-all-grades-rate-matrix.png`; see R04-E-005. |
| PD-676 zero-required shifts payroll slice | FIX PRESENT IN BUILD; not retested on r04d | Main `42f216f3` / `fb6c37b0` handles a zero-required `shifts` predecessor slice as a zero basic amount without halting. Delta 5 did not rerun payroll. R04-U-003 retains its original failure artifact and is closed by owner ruling. Source: `api/src/money/payroll/templates/pay-model/shifts.ts:20-38`; issue: `issues/R04-U-003-payroll-retry-after-absence-resolution.md`. |
| PD-677 A-4 all-grades cells and exact-grade fallback | PASS for A-4 UI/save behavior; B-1 integration fails under R04-E-005 | U-152 saved each July all-grades cell once; the resolver fallback SQL allows a NULL-graded cell only when a non-NULL grade is supplied, and grade-NULL contracts rely on their all-grades cell. The fallback cell exists but the successor-owned lineage lookup returns none. Evidence: `data/r04d-billing-config.json`, `data/r04d-billing-pricing-context.json:24-50,146-149`, `api/src/money/billing/pricing/rate-resolver.ts:154-173,330-355`. |
| Public-holiday allowance / billing line | N/A | The r04d July 2026 legal-entity calendar has no holiday rows; no unworked-holiday allowance or billing line was expected. Evidence: `data/r04d-billing-oracle.md:17-19`. |
| Fixed-pay exempt R13 billing | N/A | The four-person cohort has no fixed-pay exempt contract; the payroll output contains basic, overtime and E03 rest-day lines only. See data/oracle-expected.md lines 7-10 and sql/r04-payroll-payment-oracle-readback.txt lines 15-35. |
| P-12 settlement and P-10 cash disbursement | PASS (P-12 first attempt uncertain) | Retried P-12 after close/reopen; four settlements and instructions were created. P-10 transmitted one cash file with four normal instructions totaling JOD 4,317.17. Evidence: sql/r04-p12-settlement-readback.txt, sql/r04-p10-disbursement-readback.txt, journey-log.md rows 149 and 155-161. The initial P-12 response was not persisted; see issues/R04-U-001-first-settlement-attempt.md. |
| P-11 propose/approve final close | PASS | U-104 proposed, U-133/hr approved; final SQL shows July closed, payment run frozen, reopened once by U-140 for settlement/disbursement, and no halt reasons: data/p11-final-readiness-propose.json, data/p11-final-close-approval.json, sql/r04-final-close-readback.txt, journey-log.md rows 162-164. The earlier 43-item close refusal was expected and resolved through T-7; issues/R04-P-002-expected-close-block.md. |
| Post-close late device evidence (PD-565) | PASS | U-140 imported a valid synthetic two-row BioTime file dated 2026-07-30. The import produced one mapped device pair, zero quarantines and a closed_period_skipped warning; no attendance record or pricing was created. The warning explicitly says in Arabic that no attendance record or payroll amount was created and corrections use settlement differences. Evidence: data/pd565-late-device-postread.json, sql/r04-pd565-late-device-readback.txt, journey-log.md row 165. A one-off read-back query failed after import and was recovered with separate read-only queries; issues/R04-H-003-pd565-postread-runner.md. |

## Payroll comparison (JOD)

| Alias | Oracle gross / employee SS / net before tax (2dp) | Actual gross / employee SS / stored net before tax | Net difference from two-decimal oracle |
|---|---:|---:|---:|
| QA-E01 | 763.0000 / 57.2250 / 705.77 | 763.0000 / 57.2250 / 705.7750 | +0.0050 |
| QA-E02 | 946.8750 / 75.7500 / 871.12 | 946.8750 / 75.7500 / 871.1250 | +0.0050 |
| QA-E03 | 1886.8863 / 104.3325 / 1782.55 | 1886.8863 / 104.3325 / 1782.5538 | +0.0038 |
| QA-E04 | 1188.8687 / 89.5650 / 1099.30 | 1188.8687 / 89.5650 / 1099.3037 | +0.0037 |

The comparison is on the pre-tax oracle. The after-tax settlement amounts (JOD 705.12, 861.28, 1,674.52 and 1,076.25) reflect seeded income-tax rows; they are deliberately not treated as oracle results because DD-5 tax treatment is unresolved. Actual values are in sql/r04-payroll-payment-oracle-readback.txt lines 6-9 and sql/r04-p12-settlement-readback.txt; oracle rounding/source notes are in data/oracle-expected.md lines 36-39 and 82.

## C-1 stop classification

Class: **harness/session**, not product. At the stop point the action runner raised “Screen C-1 and its legacy main root were not visible”; there was no server HTTP rejection. The error itself was not persisted as a separate artifact. A fresh-session probe showed the still-pending 2026-07-17 sheet, then the remaining work completed. Final evidence is 29 HTTP 200 approval decisions and 29 completed SQL rows: data/c1-jul17-screen-probe.json, data/c1-july-client-approval-routing.json and sql/r04-c1-completion-readback.txt; journey-log.md rows 143-147 and 169.

## Non-PASS classification index

| Issue | Class | Disposition |
|---|---|---|
| R04-H-001 | harness/setup | Recovered C-1 session stops and the omitted July 4 route through owners; all target sheets are now complete. |
| R04-P-001 | product behavior, expected safeguard | Unassessed-workday refusal passed; absence-policy resolution unblocked payroll. |
| R04-P-002 | product behavior, expected safeguard | P-11 close refused unauthorized OT; resolved by owner before successful close. |
| R04-U-001 | uncertain | First P-12 response missing; later settlement completed. |
| R04-U-002 | uncertain | Payment action returned non-2xx before all monthly approvals; response missing; payment passed after approvals. |
| R04-E-001 | product (gap), fixed by PD-675 | Original E-3 omission was a product gap; create/successor selectors verified through U-140 on 314f2517. |
| R04-E-002 | product / role permission gap, fixed on ed80c0d1 | U-133 can now read and select the package in E-3 create/successor; verified in r04c. |
| R04-E-003 | oracle error | Delta-3 used raw segments instead of PD-673 R3 payable seconds; all current B-1 quantities pass. |
| R04-E-004 | product gap, fixed by PD-677 | A-4 all-grades cells are now available and were saved on r04d; B-1 integration remains blocked separately by E-005. |
| R04-E-005 | product defect | Successor inherits a predecessor-owned price list, but the resolver requires its owner ID to be the successor ID; zero candidate cells and 104 no_rate lines. |
| R04-H-002 | harness | T-6 smoke query omitted returned record fields; independent post-read passed. |
| R04-H-003 | harness/setup | PD-565 runner's first compound read-back failed after successful import; separate post-read passed. |
| R04-H-004 | harness/setup, corrected in r04d | Earlier QA-1/NULL-grade fixture mismatch was fixed with PD-677 all-grades cells; it no longer explains the r04d no_rate result. |
| R04-H-005 | harness/setup | July 1 attendance stays on package-less predecessor because E-3 successor starts July 2. |
| R04-H-006 | harness/setup | One source-supported overtime item could not receive A-17 authorization because r04d has no selectable overtime_authorization reason code for U-140. |
| R04-U-003 | product defect, fixed by PD-676 | The earlier zero-required shifts predecessor slice produced a 500; owner ruling fixed it to pay zero without halt. Not rechecked in Delta 5. |

Product issues: R04-E-001 (original E-3 package gap, fixed by PD-675), R04-E-002 (historical E-3 options permission gap, fixed on main), and R04-E-004 (A-4 all-grades gap, fixed by PD-677) are closed. R04-E-003 is the withdrawn raw-segment oracle error; quantities pass the corrected payable-seconds oracle. R04-E-005 is the current successor price-list lineage defect. Harness/setup issues: R04-H-004's grade fixture is corrected; R04-H-005 (July 1 predecessor remains out of package scope) is accepted; R04-H-006 (missing A-17 reason-code fixture) leaves one authorized source item open. R04-U-003's zero-required payroll defect is fixed by PD-676 but was not rechecked on r04d. Other historical harness and uncertain results are in their issue files and `journey-log.md`.

## Delta 5 — priced billing and invoice on main fb6c37b0

### Environment and checks

- Resolved the `tools/e2e/ACTIONS.md` merge conflict keeping both sets of entries, then created the one allowed merge commit `ee754db5` (`Merge main into issues/r04-actions-2`). No later Git writes were made.
- `tajwal_qa_e2e_r04d` was cloned from `tajwal_qa_e2e_r04_snap_setup`; migration read-back is 176 migrations, maximum 1159, with 1158 and 1159 applied. See `sql/r04d-migration-version.txt:1-10`. `scripts/qa-run.sh` and `scripts/qa-env.sh` guard/rewrite commands to r04d; the only expected DB is `tajwal_qa_e2e_r04d`.
- Command results: `pnpm install --prefer-offline` PASS; contracts build PASS; `pnpm -C app typecheck` PASS; `pnpm -C tools/e2e typecheck` PASS; `NO_COLOR=1 pnpm -C api typecheck` reports 28 diagnostics (the known pre-existing main baseline). After increasing the shared A-4 option wait, the guarded tools/e2e typecheck passed again.
- Exact post-change A-4 smoke command: `rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e actions:smoke --only a4`. Result from `data/action-smoke-a4-r04d.log`: guard OK on r04d; existing all-grades smoke cell detected; `PASS a4 1319ms`; `SUMMARY 1/1 PASS`. The cohort's actual `a4.setPriceListRates` call returned 200 and is recorded in `data/r04d-billing-config.json`.

Exact database/setup and typecheck commands recorded for Delta 5:

```sh
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh --create-from-snapshot
rtk proxy env DATABASE_URL=postgres://tajwal:<redacted>@localhost:5433/tajwal_qa_e2e_r04d /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C api db:migrate
rtk proxy pnpm install --prefer-offline
rtk proxy pnpm -C packages/contracts build
rtk proxy pnpm -C app typecheck
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e typecheck
NO_COLOR=1 rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C api typecheck
```

Results: snapshot clone created r04d; guarded migration check `DB guard OK: database=tajwal_qa_e2e_r04d`, `up to date (176 migrations)`; the recorded version read-back has max migration 1159 and lists 1158/1159. Install, contracts build, app typecheck and e2e typecheck passed. API typecheck exited 1 with 28 diagnostics, retained in `data/r04d-api-typecheck.log`; post-change e2e result is in `data/r04d-tools-e2e-typecheck.log`. The migration check was explicitly passed an r04d `DATABASE_URL` and also enforced the run guard; its output is `data/r04d-migrate-verified.log`.

### Setup and independent oracle

Guarded R04D replay commands used the same prefix; each script is saved in `scripts/` and reads/writes evidence under the run folder:

```sh
R04_RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04
rtk proxy "$R04_RUN_DIR/scripts/qa-run.sh" -- pnpm -C tools/e2e exec tsx "$R04_RUN_DIR/scripts/r04d-pending-billing-refusal.ts"
rtk proxy "$R04_RUN_DIR/scripts/qa-run.sh" -- pnpm -C tools/e2e exec tsx "$R04_RUN_DIR/scripts/r04d-pending-day-resolution.ts"
rtk proxy "$R04_RUN_DIR/scripts/qa-run.sh" -- pnpm -C tools/e2e exec tsx "$R04_RUN_DIR/scripts/r04d-billing-oracle.ts"
rtk proxy "$R04_RUN_DIR/scripts/qa-run.sh" -- pnpm -C tools/e2e exec tsx "$R04_RUN_DIR/scripts/r04d-billing-run.ts"
rtk proxy "$R04_RUN_DIR/scripts/qa-run.sh" -- pnpm -C tools/e2e exec tsx "$R04_RUN_DIR/scripts/r04d-billing-actual-compare.ts"
rtk proxy "$R04_RUN_DIR/scripts/qa-run.sh" -- pnpm -C tools/e2e exec tsx "$R04_RUN_DIR/scripts/r04d-t7-resolve-july-ot.ts"
rtk proxy "$R04_RUN_DIR/scripts/qa-run.sh" -- pnpm -C tools/e2e exec tsx "$R04_RUN_DIR/scripts/r04d-a17-source-authorization.ts"
rtk proxy "$R04_RUN_DIR/scripts/qa-run.sh" -- pnpm -C tools/e2e exec tsx "$R04_RUN_DIR/scripts/r04d-invoice-issue.ts"
```

Results, in command order: expected pending-day HTTP 409 `unassessed_day`; absence policy left no attendance record and B-1 became runnable; oracle wrote its 66/2,663,100/104 inputs before run read; B-1 completed with 104 held `no_rate` lines; comparator passed all quantities and reported all 104 rate/amount/item-ID/status mismatches; T-7 resolved 41 and retained one source-backed item; A-17 was blocked before submission by the empty reason list; invoice preview was blocked and no issue request was submitted. Evidence for each result is cited in the pending-day, B-1, T-7, A-17, and B-2 verdicts above.

The retained Phosphate source packet had no tariff. U-152 therefore saved clearly labelled QA synthetic rates through A-4: `QA-PHX-R03-T1`, `كل الدرجات`, regular 1.0000 JOD/hour and overtime 1.5000 JOD/hour. No overtime-holiday hours were earned. Read-back confirms active list `QA-PHX-R04D-PL-01`, both all-grades item IDs, and the July dates in `data/r04d-billing-config.json` and `data/r04d-billing-pricing-context.json:1-50`. U-133 saved the Phosphate July work-package successors for all four people and left grade NULL; E-3 selectors and contract rows are in `data/r04d-billing-config.json` and the `r04d-e3-*` screenshots.

Before reading a billing run, the independent oracle wrote 66 packaged records, 2,663,100 payable seconds (739.7500 hours), and 104 expected record/hour-class lines. Each line amount is `truncate((payable seconds / 3600) × rate, 4)`, matching `lineAmount` and the database constraint (`api/src/money/billing/amounts.ts:57-80`; `api/db/migrations/0703_billing_lines.sql:171-175`). Oracle inputs and rule notes: `data/r04d-billing-oracle.md:1-21`.

| Employee | Class | Oracle hours | Actual hours | Oracle rate / actual rate | Oracle amount | Actual amount | Expected A-4 item ID | Actual item ID |
|---|---|---:|---:|---:|---:|---:|---|---|
| QA-E01 | regular | 168.0000 | 168.0000 | 1.0000 / null | 168.0000 | null | 01M44243R19MMAGGWD9QMX0GX9 | null |
| QA-E01 | overtime | 11.2500 | 11.2500 | 1.5000 / null | 16.8750 | null | 01M44243R2G7BAB7641GS98P84 | null |
| QA-E02 | regular | 179.2500 | 179.2500 | 1.0000 / null | 179.2500 | null | 01M44243R19MMAGGWD9QMX0GX9 | null |
| QA-E02 | overtime | 12.2500 | 12.2500 | 1.5000 / null | 18.3750 | null | 01M44243R2G7BAB7641GS98P84 | null |
| QA-E03 | regular | 167.2500 | 167.2500 | 1.0000 / null | 167.2500 | null | 01M44243R19MMAGGWD9QMX0GX9 | null |
| QA-E03 | overtime | 19.7500 | 19.7500 | 1.5000 / null | 29.6250 | null | 01M44243R2G7BAB7641GS98P84 | null |
| QA-E04 | regular | 167.2500 | 167.2500 | 1.0000 / null | 167.2500 | null | 01M44243R19MMAGGWD9QMX0GX9 | null |
| QA-E04 | overtime | 14.7500 | 14.7500 | 1.5000 / null | 22.1250 | null | 01M44243R2G7BAB7641GS98P84 | null |
| **Total** | — | **739.7500** | **739.7500** | — | **768.7500** | **null** | 104 expected lines | 104 null actual IDs |

The line-level comparator found 0 missing, extra, duplicate or quantity-mismatched lines; all 104 rates, amounts, `price_list_item_id` values and statuses differed. Run totals were 104 attendance lines, 104 held `no_rate`, 2,663,100 quantity seconds, null amount total, and 0 billable lines. The comparison table is `data/r04d-billing-actual-comparison.md:1-24`; all 104 per-line checks and expected/actual IDs are in `data/r04d-billing-actual-comparison.json`. The successor's price-list pointer names the active predecessor-owned list; its ID differs from the successor's ID, and resolver candidate count is zero (`data/r04d-billing-pricing-context.json:1-22,52-150`). This is product defect R04-E-005; details and source lines are in `issues/R04-E-005-successor-inherited-price-list-unresolved.md`.

### Overtime review and invoice

U-112 reviewed the 42 packaged July `unauthorised_overtime` items through T-7. Forty-one were confirmed unauthorized and resolved via the owner UI; the single QA-E03 2026-07-25 item was retained because the synthetic source packet supports up to 6.25 hours. As U-140, A-17 could not record that authorization: the picker had no matching reason and the guarded lookup found zero `overtime_authorization` reason codes. No super-admin or direct write was used. The result is harness/setup R04-H-006; evidence: `data/r04d-t7-july-ot-resolutions.json`, `data/r04d-t7-post-resolution-queue.json`, `data/r04d-a17-setup-failure.json`, and `issues/R04-H-006-a17-reason-code-prerequisite.md`.

As U-104, invoice preview returned `InvoiceBlocked` with `held_lines=104`, `open_queue_items=1`, and `no_lines`. It contained zero preview rows; labor, non-labor and adjustment subtotals were 0.0000, tax 0.0000 and grand total 0.000. No invoice was issued because all B-1 lines remain held under E-005 and the one source-authorized overtime item still lacks its A-17 record. Evidence: `data/r04d-invoice-issue.json`, `screenshots/r04d-b2-july-held-billing.png`.

### Owner rulings

- PD-676 (`42f216f3`, in this build): R04-U-003's zero-required `shifts` predecessor now emits a zero basic amount without halting. Payroll was not rerun on r04d; report this as fixed in source, not runtime reverified. `issues/R04-U-003-payroll-retry-after-absence-resolution.md`.
- PD-677 (`fb6c37b0`): R04-E-004 is closed. A-4 all-grades cells were saved and the shared action smoke passed; B-1 could not prove pricing fallback because E-005 prevents the inherited list from resolving.
- PD-673 R3: R04-E-003 remains an oracle error; all 104 quantities pass the payable-seconds oracle. July has no public-holiday row and this cohort has no fixed-pay exempt contract; see the R04-13/R04-14 verdict rows.

## Delta 2 B-1 retest stop (historical; superseded by Delta 3)

The delta-2 response incorrectly reclassified the original missing-package gap as **harness/setup**; that call was not an owner ruling and was withdrawn. PD-675 later landed the E-3 package field on create and successor, and the owner confirmed R04-E-001 remains **product (gap)**. The text below describes the historical delta-2 stop at 6dba02f0 only; Delta 3 supersedes its 'not started' result. Read-only inspection of the pinned worktree found no E-3 package control to drive: `AddForm` contains no `work_package_id` (app/src/pages/employee/E03/logic.ts:77-87), the create form renders site, department and job title selectors but no package control (app/src/pages/employee/E03ContractLinking.tsx:928-938), and `toCreateBody` unconditionally serializes `work_package_id: null` (app/src/pages/employee/E03/logic.ts:226-246). The amendment builder accepts only pay-rate changes (app/src/pages/employee/E03/logic.ts:281-287); the shared E-3 action likewise only fills site, department, job title and the remaining visible contract fields (tools/e2e/actions/e3.ts:41-55, 58-69).

No action or test ID was added because no UI control exists to target. Adding one would require a new product form field/state and request serialization, which exceeds the test-ID-only/no-product-behavior-change constraint. Therefore no smoke was run for a work-package action, no r04b database was created, the API was not repointed, and the B-1 retest, billing oracle comparison, Arabic billing refusal, and invoice issue remain unrun. No direct SQL/API write was used to attach a package. At the Delta 2 stop, the retest was treated as blocked and no new finding was made. That stop was superseded by the Delta 3 reproduction and the owner's correction retaining R04-E-001 as a product gap. The read-only source checks and results at that earlier point were:

    rtk proxy nl -ba app/src/pages/employee/E03/logic.ts | sed -n '50,75p;216,247p;270,289p'
    Result: AddForm contains no work-package property; `toCreateBody` sets `work_package_id: null`; `toAmendChanges` only carries pay-rate changes.

    rtk proxy nl -ba app/src/pages/employee/E03ContractLinking.tsx | sed -n '96,112p;888,944p'
    Result: the create modal renders site, department and job title selectors and no work-package field.

    rtk proxy nl -ba tools/e2e/actions/e3.ts | sed -n '35,86p'
    Result: existing create/amend actions fill the rendered contract fields only; no package selector exists in this action.

    At the Delta 2 stop only: no `tajwal_qa_e2e_r04b` database had been created and no E-3 or billing write had been attempted. Delta 3 later created the snapshot clone and completed the billing retest; current evidence is recorded below.

## Shared action smoke outcomes

- A-1 create successor: PASS; SQL read-back count 1 in sql/1791059007128-smoke-a1-successor-readback.txt.
- A-4 activate price list: PASS; read-back active count 1 in sql/1791058900217-smoke-a4-price-list-active-readback.txt.
- T-1 segment create: PASS, HTTP 201, supervisor_typed, 40,440 seconds; data/action-smoke-t1-segment-create.json.
- T-2 roster suggestion acceptance: PASS, HTTP 201 and accepted 06:00–18:00 segment for QA-E02 on 2026-07-29; data/action-smoke-t2-roster-suggestion.json.
- T-3 segment write: PASS, HTTP 200, same record ID and 43,200 effective seconds; data/action-smoke-t3-segment-write.json.
- T-6 conflict resolution: action PASS, HTTP 200 adopt_device. Its smoke read-back fields were null; the full T-6 post-read independently passed. See data/action-smoke-t6-conflict-resolution.json and issues/R04-H-002-t6-smoke-readback.md.
- E-7 submit behavior was exercised in onboarding and all four employees were approved (journey-log.md rows 21, 23, 25 and 27); no separate action-smoke JSON was saved for E-7.
- A-3 create work package: PASS; `data/action-smoke-a3-work-package.json`.
- E-3 create and successor work-package selectors: PASS through U-133 on main `fb6c37b0`; both pickers were inspected and the July package was assigned to all four successors with grade left NULL. Current read-back: `data/r04d-billing-config.json`; screenshots: `r04d-e3-hr-create-package-picker.png`, `r04d-e3-successor-grade-and-package-picker.png`, and the four r04d contract rows. The earlier shared action smoke remains in `data/action-smoke-e3-work-package.json`.
- A-4 grade-cell picker inspection on r04c: historical action smoke PASS; it found QA-1 plus the blank placeholder, which led to R04-E-004. PD-677 then added all-grades support. On r04d, the cohort all-grades regular/overtime cells saved through A-4 and the A-4 smoke passed 1/1; see `data/action-smoke-a4-r04d.log`, `data/r04d-billing-config.json`, and `screenshots/r04d-a4-all-grades-rate-matrix.png`. B-1 integration remains blocked by E-005.
- T-1 typed segment and out-of-roster contract selector: PASS; evidence in `data/action-smoke-t1-segment-create.json` and the T-1 smoke artifacts.
- T-6 conflict-resolution action: PASS; the separate smoke read-back omitted fields, but independent post-read passed; R04-H-002.
- T-8 smoke did not reach the action because the required QP-8 August open-sheet fixture was absent; classified harness/setup.

## Shared actions and test IDs changed in this worktree

At main `fb6c37b0` / merge commit `ee754db5`, the lane's shared-action and test-ID changes are:

    app/src/pages/admin/A03WorkPackages.tsx — A-3 selector/form test IDs only.
    app/src/pages/admin/A04PriceLists.tsx — TESTIDS wiring for A-4 selectors; duplicate TESTIDS import removed so app typecheck passes; no price-list behavior change.
    app/src/testids.ts — A-3 test-ID registry entries.
    tools/e2e/ACTIONS.md — A-3/E-3/T-1 catalogue updates plus A-4 grade-picker smoke note.
    tools/e2e/actions/a3.ts — new reusable A-3 create-work-package action.
    tools/e2e/actions/a4.ts — shared A-4 price-list grade-option inspection action and a bounded 30-second wait for asynchronously populated options after repeated A-4 selector timing failures.
    tools/e2e/actions/e3.ts — E-3 package assignment and picker inspection for create/successor.
    tools/e2e/actions/index.ts — exports A-3.
    tools/e2e/actions/smoke.ts — adds A-3/E-3/A-4 smoke coverage and updates current action smokes.
    tools/e2e/actions/t1.ts — waits for roster rows, selects a unique enabled contract and narrows the result for TypeScript.

The lane-authored `app/src` changes are test-ID attributes/registry wiring and removal of a duplicate TESTIDS import needed for `pnpm -C app typecheck`; no product behavior changed in those files. The required merges include upstream E-3 product changes on main (package assignment and package-options picker) and PD-677 (A-4 all-grades cells/grade selector), which are the behaviors under test, not lane-authored fixes. The only Git write for Delta 5 was merge commit `ee754db5`; the A-4 wait extension was then left uncommitted for orchestrator review. No product code was changed during the run.

The complete tracked branch diff from main contains the ten paths above. At Delta 5 final status, `tools/e2e/actions/a4.ts` is the only uncommitted path; it extends the shared selector wait from 10 to 30 seconds after observed timing retries. The other lane paths are in the already completed action/test-ID branch history and merge. The complete tracked diff from starting code `6dba02f0`, current uncommitted status, and recent commits are in `data/wt-r04-changed-file-manifest.md`.

## Commands and results

The DB guard was applied to every DB-changing command. The remaining client approvals and downstream transitions used the saved run scripts and the shared action library; each transition and actor is recorded in journey-log.md.

    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-c1-approve-july-rest.ts
    Result: completed the remaining C-1 approvals; all 29 July sheets read completed in sql/r04-c1-completion-readback.txt.

    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-payroll-payment-after-approvals.ts
    Result: payment run completed, four payslips, no halt reasons; sql/r04-payroll-payment-oracle-readback.txt.

    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-billing-run-after-approval.ts
    Result: original 6dba02f0 B-1 returned zero scoped records; R04-E-001 is retained as product (gap) per the owner correction and PD-675. The original SQL aggregate is sql/r04-billing-scope-audit.txt:95. Delta 3 retest evidence is below.

    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-p12-settle-cohort.ts
    Result: first attempt API_NON_2XX (response not persisted); retry settled all four after close/reopen, sql/r04-p12-settlement-readback.txt.

    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-p10-cash-disbursement.ts
    Result: one four-row cash file transmitted, total JOD 4,317.17; sql/r04-p10-disbursement-readback.txt.

    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-p11-final-proposal.ts
    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-p11-final-approve-close.ts
    Result: proposal HTTP 200 proposed; HR approval HTTP 200 closed; final close read-back in sql/r04-final-close-readback.txt.

    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-pd565-late-device.ts
    Result: valid two-row UI upload/import completed; the one-off compound read-back failed after import. The import was not repeated.

    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-pd565-postread.ts
    rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- psql -X -v ON_ERROR_STOP=1 -f /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/sql/r04-pd565-late-device-readback.sql
    Result: both read-backs passed; closed July period, two imported events, one device pair, zero attendance records on 2026-07-30, closed_period_skipped warning.

    rtk proxy node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/data/lane-r04-metrics --run /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04 --cases 4 --label 'R04 full lifecycle + Delta 3 B-1 retest on 314f2517' --json > /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/metrics/lane-r04-metrics.json
    Result: see the benchmark row below and metrics/lane-r04-metrics.json. Model and wall time unavailable; event-derived counts are zero because the interactive relay supplied no populated events.jsonl. The empty metric input is explicitly described in data/lane-r04-metrics/README.md.

    rtk proxy node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/data/lane-r04-metrics --run /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04 --cases 4 --label 'R04 full lifecycle + Delta 5 priced B-1 and invoice on fb6c37b0' --json > /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/metrics/lane-r04-metrics-r04d.json
    Result: 102 run scripts + 1 SQL file, 83 shared actions referenced, 278 screenshots / 10 traces / 118 data files, 4 business cases. Model/wall time and event-derived command/failure counts remain unavailable/zero because the interactive relay input has no populated events.jsonl; see data/lane-r04-metrics/README.md.

## Benchmark row and limits

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| R04 full lifecycle + Delta 4 priced B-1 on ed80c0d1 | shared actions; interactive | unavailable | unavailable | 0* | 0* | 80 (+1 SQL) | not emitted† | 81 | 333 (232 / 10 / 91)‡ | 4 | 0* | C-1 harness/setup recovery; expected safeguard refusals; R04-E-001 fixed by PD-675; R04-E-002 fixed on ed80c0d1; R04-E-003 oracle error; R04-E-004 A-4 no-grade product gap; R04-H-004/005 setup |
| R04 full lifecycle + Delta 5 priced B-1 and invoice on fb6c37b0 | shared actions; interactive | unavailable | unavailable | 0* | 0* | 102 (+1 SQL) | not emitted† | 83 | 406 (278 / 10 / 118)‡ | 4 | 0* | C-1/A-4 harness recovery; expected pending-day refusal; R04-E-004 fixed by PD-677; R04-E-005 inherited-list product defect; R04-H-006 A-17 fixture; PD-676 not runtime rechecked |
| R04 Delta 6 priced billing and invoice retest on abc1962c (r04e) | shared actions; interactive | unavailable | unavailable | 0* | 0* | 129 (+1 SQL) | not emitted† | 84 | 464 (314 / 10 / 140)‡ | 4 | 0* | R04-E-006 T-2 route UI; R04-E-007 A-17 picker; R04-E-005 fixed-pending-retest; R04-H-006 setup resolved |
| R04 Delta 7 B-1 and B-2 retest on abc1962c (r04e) | shared actions; interactive | unavailable | unavailable | 0* | 0* | 139 (+1 SQL) | not emitted† | 85 | 505 (335 / 10 / 160)‡ | 4 | 0* | R04-E-005 fixed/verified; R04-E-008 product; R04-E-006 environment resolved; R04-E-007 split product/setup; R04-H-001 and H-007 recoveries |

* The lane-metrics inputs for Delta 3–7 have empty `events.jsonl` files and no relay `result.json`. Event-derived zeros are not total shell commands, failures, reruns or commands/case; model and wall time are unavailable. † The tool does not emit a selector-call metric. ‡ The evidence/script/action counts are whole-run-folder counts, not Delta-6-only counts. Delta 4 recorded 80 run-folder scripts, 81 action references and 333 evidence items; Delta 5 recorded 102 scripts, 83 action references and 406 evidence items; Delta 6's tool row reports 129 scripts, 84 action references and 464 evidence items; Delta 7 reports 139 scripts, 85 action references and 505 evidence items. The raw shared-action set includes the file-like false positive `r04.json`. `sharedActionFilesTouched: 0` is event-derived and is not a substitute for `git status` (the actual worktree status is in `data/r04e-worktree-state.txt`). Raw JSON rows: `metrics/lane-r04-metrics.json`, `metrics/lane-r04-metrics-r04d.json`, and `metrics/lane-r04-metrics-r04e.json`, `metrics/lane-r04-metrics-r04f.json`.

## Delta 4 non-completion notes (historical; superseded by Delta 5)

The following records the r04c stop only. The current r04d monetary and invoice verdicts are above.

- Priced B-1 monetary coverage and invoice issue did not pass. All 104 payable-seconds quantities matched, but no rate/amount could be produced because A-4 cannot store a NULL-grade default cell; B-2 was blocked by 104 held lines, 42 open unauthorized-overtime queues and no billable rows. See `data/r04c-billing-actual-comparison.md:1-23`, `data/r04c-invoice-issue.json`, and R04-E-004 / R04-H-004.
- One QA-E02 July 1 record stays on the package-less predecessor, as recorded in R04-H-005 and `data/r04c-billing-oracle.json`.
- Intermediate r04c stage snapshots were not captured during the replay. The database remained live for the UI/API retest; only the requested source snapshot `tajwal_qa_e2e_r04_snap_setup` was used. This is an evidence-retention limitation for r04c, not a product outcome.
- Holiday allowance, holiday billing and R13 exempt billing were not applicable to this July cohort; no fixture was invented.
- DD-5 income-tax expectations remain unresolved in the oracle. Seeded tax rows and after-tax settlement amounts are evidence only, not asserted outcomes.
- Payroll was not retested in r04c per the delta-4 scope; at that point R04-U-003 was unresolved. PD-676 later fixed the zero-required slice behavior in source; it was not runtime rechecked in r04d. Settlement/disbursement, P-11 close and PD-565 were also not repeated in r04c; their PASS evidence remains from the original full-lifecycle database. Relay model, wall time and event-derived total shell command/failure counts are unavailable because the lane events file is empty; the benchmark notes that limitation.

## Orchestrator correction — 4 Oct 2026 (R04-E-001)

Owner ruling PD-675 (4 Oct): E-3 now sets the work package on create and successor; landed on main `500a7bed`. **R04-E-001 remains product (gap)** as the original defect and is fixed. E-3's options endpoint was corrected on main `ed80c0d1`; U-133's create and successor pickers and all four assignments pass in r04c (R04-E-002 closed). R04-E-003 is an oracle error. The A-4 grade mismatch is R04-H-004 setup, the July 1 predecessor is R04-H-005, and A-4's inability to define a default/no-grade cell is new product gap R04-E-004.

## Delta 3 B-1 retest — 314f2517

The retest database was `tajwal_qa_e2e_r04b`, created with `rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh --create-from-snapshot`; the guard verified the target did not already exist, the source snapshot had no active connections, and clone template was `tajwal_qa_e2e_r04_snap_setup`. The wrapper and guard now permit only r04b. The main worktree was detached at 314f2517; `pnpm install --prefer-offline` and `pnpm -C packages/contracts build` completed before the stack restart. Migration command was `DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_qa_e2e_r04b pnpm -C api db:migrate`; read-back reported current database r04b, 174 migrations applied and maximum migration 1156; this confirms no migration newer than 1156 was applied (`sql/r04b-migration-readback.txt`). API 3400 and app 4573 were restarted from wt-r04 and pointed at r04b; only the PIDs in the harness directory were stopped.

The E-3 UI acceptance used the A-1/A-4 chain: active commercial successor `CNT-2025-204`, active price list `QA-PHX-R04-PL-01`, and A-3 `QA Phosphate July Work Package R04B` valid 2026-07-01 through 2026-08-01. U-140/project_manager used the shared E-3 successor action for all four cohort contracts; each HTTP 201 read-back links that package/list. The A-1/A-4 source read-back confirms the active commercial contract and price list chain (`sql/1791109115741-r04-billing-setup-final-readback.txt`); the E-3 assignment JSON and SQL rows confirm each selected package, contract, and price list. Screenshots show the create and successor selectors and the four resulting contract rows. U-133/hr's create/successor picker reads returned 403; no package was set by direct SQL/API writes. The existing employment contracts began on 2026-07-01, so E-3's required `effective_from > predecessor.effective_from` rule yielded successors from 2026-07-02; this left one QA-E02 July 1 row on the unlinked predecessor (R04-H-005).

The pending QA-E02 July 29 workday had no record and one `orphan_out`. Payroll and billing both returned HTTP 409 `ClassificationIncomplete` with `unassessed_day` and the actionable Arabic message `موظف اختبار QA-E02 بتاريخ 2026-07-29: يوم دوام لم يُحسم بعد: سجّل الحضور أو احسم اليوم من سياسة الغياب`. U-140 discarded the orphan item; the day became absent with no record or pending reasons. B-1 then completed as U-104 with 66 records and 108 lines; detailed responses are in `data/pending-gate-refusals.json`, `data/pending-day-resolution-payroll.json`, and `data/billing-run-after-approval.json`.

The independent oracle was persisted before reading B-1 actuals (`data/billing-oracle-independent.md:1-26`). It used 67 approved records' effective segments, day-class roster boundaries, the A-4 cell, and zero July holiday rows; one row had no July package. The actual B-1 run `01M43CDD80TZ573A29F3R7PDDN` completed with 66 packaged records, 108 held `no_rate` lines, 0 approval-incomplete and line counts regular 62 / overtime 42 / overtime_holiday 4 (SQL read-back `sql/1791115367581-r04-billing-actual-lines-readback.txt`; summary `data/billing-actual-comparison.md:1-21`). The record/hour-class comparison found 7 expected class lines missing and 56 existing line quantities different. All A-4 rates and amounts are null because contracts have `grade_id = NULL`; the one active price cell is QA-1 regular/hour @ 1.0000. No amount comparison was possible; this is setup mismatch R04-H-004, not a no-rate product defect.

U-104 reached B-2 through the shared action. Invoice preview returned `InvoiceBlocked` with 108 held lines, 42 open queue items and no billable lines; no invoice was issued (`data/invoice-issue-after-billing.json`, `screenshots/r04-b2-july-held-billing.png`). The cohort calendar had no July public holiday and none of its contracts is fixed-pay exempt. Settlement, disbursement, close and post-close late-evidence stages were not repeated per the retest scope.

Commands and results:

```sh
rtk proxy pnpm install --prefer-offline
# PASS — dependencies installed in wt-r04.
rtk proxy pnpm -C packages/contracts build
# PASS — contracts rebuilt before restarting the stack.
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh --create-from-snapshot
# PASS — created tajwal_qa_e2e_r04b from tajwal_qa_e2e_r04_snap_setup; guard refused any other target/template.
rtk proxy env DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_qa_e2e_r04b pnpm -C api db:migrate
# PASS — current database r04b; 174 applied migrations; max version 1156.
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-e2-e3-setup.ts
# PASS — package-linked E-3 successors saved by U-140; U-133 403 is separately recorded as R04-E-002.
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-pending-payroll-billing-refusal.ts
# PASS negative-control evidence — payroll and B-1 HTTP 409 unassessed_day with actionable Arabic; data/pending-gate-refusals.json.
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-resolve-pending-payroll.ts
# PASS — U-140 resolved the orphan OUT; absence state has no record/pending reasons and B-1 subsequently completed.
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-billing-oracle-independent.ts
# PASS — 67 approved records; oracle persisted before reading B-1 actual lines.
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-billing-run-after-approval.ts
# PASS request — run complete, 66 records, 108 held/no_rate lines.
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-billing-actual-compare.ts
# FAIL assertion — 115 oracle lines / 108 actual; 7 missing; 56 present quantity mismatches; 63 total quantity/missing-line mismatches.
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh -- pnpm -C tools/e2e exec tsx /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/r04-b2-issue-july.ts
# PASS UI reachability — InvoiceBlocked preview, 108 held lines and 42 open queue items; no invoice issued.
rtk proxy node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/data/lane-r04-metrics --run /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04 --cases 4 --label 'R04 full lifecycle + Delta 3 B-1 retest on 314f2517' --json > /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/metrics/lane-r04-metrics.json
# PASS — JSON row written; see benchmark section and metrics/lane-r04-metrics.json.
```

Action smokes used the shared runner through the r04b guard: `pnpm -C tools/e2e exec tsx actions/smoke.ts --only <case>`. Cases/results: `a3-work-package` PASS (`data/action-smoke-a3-work-package.json`); `e3-work-package` PASS for create/successor selectors as U-140 (`data/action-smoke-e3-work-package.json`); `e3-work-package-hr-gate` reproduced the expected 403 diagnostic for U-133 (R04-E-002); `t1-segments` and `t1-out-of-roster` PASS; `t6-conflict-resolution` PASS, with its missing fields in the helper read-back independently resolved (R04-H-002). The `t8` smoke did not reach the action because no QP-8 August open-sheet fixture was available (harness/setup). Evidence is in the action-smoke JSONs and `issues/R04-H-001-session-and-selector-recovery.md`.

Full worktree diff at 314f2517:

    app/src/pages/admin/A03WorkPackages.tsx — A-3 data-testid attributes only
    app/src/pages/admin/A04PriceLists.tsx — TESTIDS import for existing A-4 test selectors only
    app/src/testids.ts — A-3 test-id registry entries
    tools/e2e/ACTIONS.md — A-3/E-3/T-1 action catalogue and smoke notes
    tools/e2e/actions/a3.ts — new shared A-3 create-work-package action
    tools/e2e/actions/e3.ts — work-package create/successor controls and picker inspection
    tools/e2e/actions/index.ts — export A-3 action
    tools/e2e/actions/smoke.ts — A-3/E-3 smoke coverage
    tools/e2e/actions/t1.ts — T-2 async row wait and unique enabled-contract selection

No application behavior was changed in this run; the only `app/src` edits above add or import test IDs. No files were committed. Review and commit remain with the orchestrator.

## Orchestrator correction — 4 Oct 2026 (R04-E-003)
R04-E-003 is an **oracle error** in the delta-3 brief, not a product defect. Billing prices payable seconds (PD-673 R3: rounding → grace → adjustments), not raw segment seconds. R04C confirms Σ billed quantity equals Σ payable seconds of packaged records for all four employees; quantities PASS. Prices and amounts remain null because all 104 lines are `no_rate`, due to the setup mismatch R04-H-004 and the A-4 default/no-grade cell gap R04-E-004. R04-E-002's U-133 options failure is fixed on `ed80c0d1`. R04-U-003 concerns payroll and was not retested in this billing run.

## Delta 4 priced billing rerun — ed80c0d1

The merge from `main` completed as `ad3de9d7`. The retest used only `tajwal_qa_e2e_r04c`, freshly cloned from `tajwal_qa_e2e_r04_snap_setup`; the database guard and API/app health check accepted r04c only. Migration read-back reports 174 migrations through 1156, with no migration newer than the attendance-segment cutover (`sql/r04c-migration-version.txt`). The API and app used ports 3400 and 4573; their harness PID files identify API PID 84751 and app PID 94009. The run's clone, migration, and guard configuration are in `scripts/qa-run.sh` and `scripts/guard-db.sh`; environment details are in `scope-and-environment.md`.

Core command/result record:

```sh
rtk proxy /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/scripts/qa-run.sh --create-from-snapshot
# PASS — created tajwal_qa_e2e_r04c from tajwal_qa_e2e_r04_snap_setup; guard accepts only r04c.
rtk proxy env DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_qa_e2e_r04c pnpm -C api db:migrate
# PASS — 174 migrations; maximum version 1156 (sql/r04c-migration-version.txt).
rtk proxy pnpm install --prefer-offline
rtk proxy pnpm -C packages/contracts build
rtk proxy pnpm -C app typecheck
rtk proxy pnpm -C tools/e2e typecheck
# PASS — each completed.
rtk proxy pnpm -C app build
# PASS — completed with a chunk-size warning.
rtk proxy pnpm -C api build
# FAIL — TypeScript diagnostics in api/src/money/billing/run/service.ts around 1940, 2235, and 2264; the SWC dev API served the guarded run.
```

The `qa-run.sh` wrapper and DB guard were used for the UI/API workflow scripts. The key r04c script invocations were `scripts/r04c-pending-billing-refusal.ts` (expected HTTP 409), `scripts/r04c-pending-day-resolution.ts` (T-7 absence resolution), `scripts/r04c-billing-oracle.ts` (oracle saved before B-1 read), `scripts/r04c-billing-run.ts` (run complete), `scripts/r04c-billing-actual-compare.ts` (all 104 record/class lines matched quantity; rates/amounts null), and `scripts/r04c-invoice-issue.ts` (InvoiceBlocked, no issue). The shared action smoke runner used `pnpm -C tools/e2e exec tsx actions/smoke.ts --only e3-work-package`, `--only a4-grade-picker`, and `--only t1-segments`; output artifacts are cited above.

U-133/hr's E-3 package-options request returned HTTP 200 on create and successor. The picker listed `QA Phosphate July Work Package R04C`, whose A-1/A-4 chain is commercial `CNT-2025-204` and price list `QA-PHX-R04-PL-01`. U-133 saved the package on four successor contracts effective 2026-07-02; UI and SQL read-backs show all four linked to that package/list and all four actual grades remain NULL (`data/action-smoke-e3-work-package.json`, `data/r04c-billing-config.json`, `sql/1791126579324-r04c-billing-config-chain-readback.txt`, `sql/1791126586979-r04c-e3-assignment-readback-qa-e04.txt`, screenshots `r04c-e3-hr-create-package-picker.png` and `r04c-e3-contract-row-qa-e01.png` through `...qa-e04.png`). This is the PD-675 HR acceptance; historical R04-E-002 is fixed. The July 1 predecessor slice stays out of the successor package (R04-H-005).

U-152/admin inspected the A-4 grade options through the shared action. The active price list has only `QA-PHX-R03-T1 / QA-1 / regular / hour @ 1.0000`; the grade picker provides QA-1 and the empty prompt, and Add row is disabled while grade is empty. It cannot represent the default/no-grade cell required by these grade-NULL contracts. The existing cell was retained and no unsupported QA-1 overtime rates were invented. This clean UI reproduction is tracked as product gap R04-E-004; the QA-1-versus-NULL fixture mismatch remains separately classified harness/setup R04-H-004. Evidence: `data/action-smoke-a4-grade-picker.json`, `screenshots/r04c-a4-grade-picker.png`, `data/r04c-billing-config.json`, and issue `R04-E-004-a4-no-grade-price-cell.md`.

The pending QA-E02 2026-07-29 day again refused B-1 before resolution with HTTP 409, `unassessed_day`, and Arabic guidance `موظف اختبار QA-E02 بتاريخ 2026-07-29: يوم دوام لم يُحسم بعد: سجّل الحضور أو احسم اليوم من سياسة الغياب`. U-140 resolved the orphan OUT through T-7; the day is absent, with no attendance record or pending reasons, and billing then completed. Evidence: `data/r04c-pending-billing-refusal.json`, `screenshots/r04c-pending-billing-refusal.png`, and `data/r04c-pending-day-resolution.json`. The C-1 UI stop after 15/29 was a harness/session recovery; the remaining sheets and the omitted July 4 T-2 → T-16 → C-1 chain completed through U-112, U-140 and U-171. The date omission and recovery are classified harness/setup in R04-H-001; see `data/r04c-c1-july-client-approval-routing.json`, `data/r04c-jul04-approval-chain.json`, and `sql/r04c-jul04-approval-investigation.json`.

Before reading any B-1 run or line, the independent oracle read 67 approved July attendance records, derived the 66 packaged records' payable seconds after PD-673 R3 rounding/grace/adjustments, grouped by classified hour class, and looked up the exact A-4 cell. It did not query `billing_run` or `billing_line` (`data/r04c-billing-oracle.md:1-20`, `scripts/r04c-billing-oracle.ts`). Because no default/no-grade cell exists, the honest oracle rate and amount are unavailable rather than zero. U-104 then ran B-1 as `01M43S2VWM1X8WA1H9MHR7MK45`; the line-by-line comparison reports 104 expected/104 actual lines, no missing/extra/duplicate keys, no quantity mismatches, and identical packaged/actual quantity total 2,663,100 seconds. All 104 actual lines are held `no_rate` with null rate and amount; the amount gate therefore fails despite quantity PASS. Per employee/hour-class aggregate comparison:

| Employee | Hour class | Oracle / actual payable seconds | Oracle rate / actual rate | Oracle amount / actual amount | Actual lines | Result |
|---|---|---:|---|---|---:|---|
| QA-E01 | regular | 604,800 / 604,800 | no matching cell / null | unavailable / null | 14 | quantity PASS; priced amount FAIL |
| QA-E01 | overtime | 40,500 / 40,500 | no matching cell / null | unavailable / null | 14 | quantity PASS; priced amount FAIL |
| QA-E02 | regular | 645,300 / 645,300 | no matching cell / null | unavailable / null | 16 | quantity PASS; priced amount FAIL |
| QA-E02 | overtime | 44,100 / 44,100 | no matching cell / null | unavailable / null | 15 | quantity PASS; priced amount FAIL |
| QA-E03 | regular | 602,100 / 602,100 | no matching cell / null | unavailable / null | 16 | quantity PASS; priced amount FAIL |
| QA-E03 | overtime | 71,100 / 71,100 | no matching cell / null | unavailable / null | 7 | quantity PASS; priced amount FAIL |
| QA-E04 | regular | 602,100 / 602,100 | no matching cell / null | unavailable / null | 16 | quantity PASS; priced amount FAIL |
| QA-E04 | overtime | 53,100 / 53,100 | no matching cell / null | unavailable / null | 6 | quantity PASS; priced amount FAIL |
| **Packaged total** | **regular + overtime** | **2,663,100 / 2,663,100** | **no matching cell / null** | **unavailable / null** | **104** | **quantity PASS; priced amount FAIL** |

Full record/class line comparison and run totals: `data/r04c-billing-actual-comparison.md:1-23`, `data/r04c-billing-actual-comparison.json`, and `sql/1791128442820-r04c-billing-actual-lines-readback.txt`. No overtime-holiday lines were earned. The July calendar has no public holiday rows, so holiday allowance/line and fixed-pay exempt billing remain N/A for this cohort (`data/r04c-billing-oracle.md:17-19`; exempt cohort scope in `data/oracle-expected.md:7-10`).

U-104 reached B-2 invoice preview. `InvoiceBlocked` returned three reasons: `held_lines` count 104 (downstream of R04-E-004), `open_queue_items` count 42 (all expected `unauthorised_overtime` review items), and `no_lines` (0 billable preview rows, downstream of the held unpriced lines). No invoice was issued. Response and queue SQL evidence: `data/r04c-invoice-issue.json`, `sql/r04c-invoice-blocker-queues.txt`, screenshot `screenshots/r04c-b2-july-held-billing.png`. These stages are FAIL for the stated priced-billing gate; there is no separate product finding for the expected OT review safeguard.

Delta 4 checks and action smoke outcomes: `pnpm install --prefer-offline`, `pnpm -C packages/contracts build`, `pnpm -C app typecheck`, and `pnpm -C tools/e2e typecheck` passed; `pnpm -C app build` passed with the existing chunk-size warning. The standalone API build was attempted and failed on TypeScript errors in `api/src/money/billing/run/service.ts` around lines 1940, 2235 and 2264; the SWC API dev server nevertheless started and served the r04c retest. E-3 `e3-work-package` smoke passed as U-133, including the options endpoint; A-4 `a4-grade-picker` smoke passed as an inspection/action but established there is no no-grade selection; T-1 segment smoke passed after the type-narrowing adjustment. Smoke outputs: `data/action-smoke-e3-work-package.json`, `data/action-smoke-a4-grade-picker.json`, and existing T-1 smoke evidence. At the end, the benchmark command below exited 0 and wrote the current row (80 scripts, 1 SQL file, 81 action references, 4 business cases, 333 evidence items) to `metrics/lane-r04-metrics.json`:

    rtk proxy node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/data/lane-r04-metrics --run /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04 --cases 4 --label 'R04 full lifecycle + Delta 4 priced B-1 on ed80c0d1' --json > /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/metrics/lane-r04-metrics.json

Settlement, disbursement, P-11 close and post-close PD-565 are PASS in the original lifecycle and were not repeated for this priced-billing-only retest. Payroll was not retested per scope; R04-U-003 remains unresolved on the earlier database. I made no product behavior edits during the retest; the required main merge supplied the upstream E-3 code under test described above. The only additional uncommitted worktree files are the five paths listed in line 116; lane-authored `app/src` edits are test-ID wiring/registry work plus removal of a duplicate TESTIDS import required for typecheck. The only commit made for Delta 4 was the requested merge commit `ad3de9d7`.


## Delta 7 classification addendum

- R04-E-005: product fix from main, **fixed and verified** by the r04e B-1 comparison.
- R04-E-006: **environment/setup**, stale pre-merge app/dist; resolved by rebuilding before app restart.
- R04-E-007(a): **product, P2**, A-17 requester picker calls an endpoint that requires a permission not held by department_head/site_manager; U-140 is a demonstrated workaround.
- R04-E-007(b): **environment/setup**, U-112's active data scope omits QA Phosphate R04 Site. No scope grant was written during the run; seed/snapshot should carry it if U-112 is a test actor for that site.
- R04-E-008: **product**, unauthorized overtime remains held/nonbillable after T-7 accepts it, contrary to the payable-hour rule; 41 lines / 51.75 hours / JOD 51.7500 billable shortfall. B-2 hold refusal is the expected safeguard response to this upstream defect.
- R04-H-001: harness/session recovery for C-1 and T-2 response wait; approval chains completed. R04-H-007: lane metrics input was missing events.jsonl on first invocation; initialized an empty interactive-run input and reran.
- R04-H-006: one-step reason-code fixture was completed through A-21 by U-152; A-17 completed through U-140.

### Delta 7 file list

Run-folder files created or updated for this retest include:
- Reports: REPORT.md, scenario-matrix.md, journey-log.md, scope-and-environment.md.
- Issues: R04-E-005-successor-inherited-price-list-unresolved.md, R04-E-006-t2-approval-route-not-rendered.md, R04-E-007-a17-picker-permissions-block-authorization.md, R04-E-008-unauthorised-overtime-excluded-after-review.md, R04-H-001-session-and-selector-recovery.md, R04-H-007-benchmark-input-initialization.md.
- Scripts: r04e-c1-jul17-inspect.ts, r04e-c1-approve-remaining.ts, r04e-a17-person-scope-probe.ts, r04e-a17-source-authorization-pm.ts, r04e-t7-authorized-july-resolution.ts, r04e-t7-a17-auto-reconcile-readback.ts, r04e-billing-source-preflight.ts, r04e-t2-jul25-approval-diagnostic.ts, r04e-approve-jul25-sheet-after-a17.ts, r04e-jul25-t16-c1-reapproval-after-a17.ts, and the updated r04e-billing-actual-compare.ts.
- Evidence: the r04e-prefixed data and screenshot artifacts enumerated in data/r04e-delta7-file-manifest.md, plus metrics/lane-r04-metrics-r04f/events.jsonl and metrics/lane-r04-metrics-r04f.json. No tracked wt-r04 files were edited in Delta 7.

### Delta 8 benchmark

node tools/e2e/bench/lane-metrics.mjs completed with exit 0 after initializing an empty lane events.jsonl; this interactive run added no synthetic events. Result row: 142 run scripts, 1 SQL file, 85 shared action references, 510 evidence files, 4 business cases; model/wall time unavailable, event-derived shell commands and failures 0. Full row: metrics/lane-r04-metrics-r04g.json. Delta 8 used existing shared actions only; no actions, app/src test IDs, or product source files changed. No git writes were made.
