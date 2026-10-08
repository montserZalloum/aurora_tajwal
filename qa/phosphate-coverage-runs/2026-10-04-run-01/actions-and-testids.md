# Actions and test IDs — Phase C

## Action library changes

New shared screen actions added:

- a7: read/create leave types and save/read tier schedules.
- a18: representative read/invite/resend with the invitation token held in memory.
- e9: opening-balance workbench, plan edits, verification, control totals, reconciliation, and post.
- p5: leave summary, request, approve, and reject.
- p6: advance summary, window, request/review/approval/voucher/disbursement, and paged installment reads.
- p7: read settlement-component summary.
- p8: wage bounds and SS assessment trace.

Expanded or generalized actions: _ui, a6, a9, a10, a17, c1, e2, e3, e4, e7, index, p2, smoke, t1, t2, t6, and t7. Shared behavior includes robust pagination and exact row matching, reasoned contract/hire-date/pair changes, P-2's visible classification override, safe C-1 return availability reporting, and the T-6/T-7 pair route.

The action catalogue is tools/e2e/ACTIONS.md. It was updated for A-6, A-7, A-17, A-18, E-2, E-3, E-9, P-2, P-5, P-6, P-7, P-8, T-1/T-2/T-6/T-7, and C-1. P-2, P-7, and P-12 entries now distinguish the successful run/read from the still-pending settlement.

## Smoke / verification results on build 314f2517

- A-6 create/read: passed.
- A-7 annual and sick tier schedules: passed 1/1; both schedules read back from the UI.
  - Source rules recorded with the UI setup: BR-10a/b and PD-393; annual leave is 100%, sick days 1–14 are 100%, days 15–28 with hospitalization/evidence are 100%, and days 15–28 with medical-committee/evidence are 50%.
- A-17 person-day authorization create/revoke/read: passed.
- A-18 invite/accept/read: passed 1/1.
- E-2 SS read and hire-date correction: passed.
- E-3 rate amendments and contract reads: exercised through the UI; July 1 effective-date correction was refused, July 2 corrections read back.
- E-9 read smoke passed; plan/control/reconcile actions were exercised. Post returned HTTP 500 twice. Focused plan-edit and control-total mutation smokes were not rerun after reconciliation.
- P-2 PD-542 override completed in the July rerun. The dedicated phosphate override smoke remains pending; it was not rerun after the completed July run and close.
- P-3 version diff was captured through readComparison, v3 → v4; the evidence rows are sanitized to E## aliases in data/p3-payment-version-diff.json.
- P-4 read back 17 visible contract slips for the 11 aliases; system/payslips.json contains 50 lines with line_kind, amount at 4 dp, quantity_seconds, run_id/version, and per-alias gross/deductions/net. P-4's pre-existing trace smoke remains recorded in ACTIONS.md.
- P-5 read and approval smokes passed; the approved-leave cancellation path was verified absent.
- P-6 request/approval/disbursement path was exercised; paged E25 installment read smoke passed 1/1.
- P-7 July summary smoke passed 1/1 with zero settlement-component rows.
- P-8 assessment-trace smoke passed 1/1.
- T-2/C-1 completed-sheet return availability smoke passed 1/1; it confirmed no completed C-1 return control.
- T-6 complete-punch and replace-pair smokes each passed 1/1.
- T-7 page-2 read and paired-route guard smokes passed 1/1.

No additional full test suite was run. Smoke evidence and catalogue rows remain in the worktree; no commit was made. A privacy pass removed three name-bearing screenshots and the redundant E-9 harness trace; alias-only JSON readbacks and name-free refusal screenshots remain.

## Added app test IDs

Only app test IDs and selector accessibility cleanup were changed; no business rule or API behavior was changed in app code.

- A-6: dialog-a6-lookup.
- A-7: a7-create, dialog-a7-create, a7-code, a7-name, a7-annual-entitlement, a7-accrual-rule, a7-window-kind, a7-create-window-kind, a7-balance-cap, a7-carries-over, a7-expires-with-contract-year, a7-requires-document, a7-counts-toward-rest, a7-direct-grant, a7-row, a7-current-type-code, a7-save-type, a7-add-tier, a7-save-tiers, a7-tier-row, a7-tier-from, a7-tier-to, a7-tier-percentage, a7-tier-condition, a7-tier-evidence, a7-tier-remove, a7-error.
- E-9: e9-plan-actions, e9-plan-modal, e9-post-modal, e9-supply-modal, e9-verify-modal, e9-open-as-of, e9-open-label, e9-open-source, e9-create-batch, e9-batch-select, e9-plan-row, e9-open-plan, e9-plan-form, e9-plan-submit, e9-plan-kind, e9-plan-person, e9-plan-person-input, e9-plan-person-option, e9-plan-contract, e9-plan-source-ref, e9-plan-amount, e9-plan-days, e9-plan-leave-type, e9-plan-leave-type-input, e9-plan-leave-type-option, e9-plan-year-anchor, e9-plan-expires-on, e9-plan-voucher-no, e9-plan-voucher-date, e9-plan-channel, e9-plan-installments-total, e9-plan-installments-posted, e9-plan-note, e9-plan-ss-enrolled, e9-plan-ss-number, e9-plan-ss-from, e9-plan-verify, e9-verify-dialog, e9-verify-note, e9-verify-confirm, e9-reconcile, e9-post-batch, e9-post-confirm, e9-post-reason, e9-post-confirm-button.
- P-5: p5-person, p5-person-input, p5-person-option, p5-as-of, p5-status, p5-request-row, p5-new-request, dialog-p5-request, p5-leave-type, p5-from-date, p5-to-date, p5-contract, p5-request-document, p5-submit-request, p5-approve, p5-reject, dialog-p5-approve, p5-condition, p5-note, p5-approval-document, p5-confirm-approve, p5-error.
- P-7: p7-total, p7-positive, p7-negative, p7-row, p7-create.

## Disposable Phosphate scenario scripts

Each script is a run-specific driver or read-only probe that reuses shared actions; it is not a second selector library.

- phos-d6-correct-reversed-pairs.ts — one-time run 1 E04 reversal correction batch.
- phos-d6-e2-correct-hire-dates.ts — apply the four documented SS hire-date workarounds through E-2.
- phos-d6-e39-pair-replacement-readback.ts — verify the source-backed E39 pair outcome after T-6.
- phos-d6-p11-close.ts / phos-d6-p11-readiness.ts — capture proposer/approver close transition and readiness.
- phos-d6-p12-settlement.ts — attempt P-12 for each selected alias and preserve exact refusals.
- phos-d6-p3-version-diff.ts — capture v3-to-v4 P-3 diff evidence.
- phos-d6-p4-rerun-readback.ts / phos-d6-p4-tab-audit.ts — read all visible slips and discover sibling contract tabs.
- phos-d6-p8-ss-traces.ts — read the four cohort SS assessment traces.
- phos-d6-payroll-rerun.ts — run the corrected July payroll and PD-542 override through P-2.
- phos-d6-punch-outlier-route.ts — probe the reviewer route for specified outlier dates.
- phos-d6-reapprove-july-sheets.ts — reapprove the fingerprint-changed July sheets after input changes.
- phos-rest-day-cohort.ts — one-time T-2 probe over the selected rest-day rows; screenshot capture was removed because the live grid contains real names, and the alias-only results remain.
- phos-d6-snapshot-session-check.ts — ensure QA API sessions are idle before snapshotting.
- phos-d6-t7-unknown-details.ts / phos-d6-unknown-badge-state.ts — diagnose E18's quarantined punch state without writing.
- phos-delta6-a17-create-probe.ts — one-time authorization action probe before the bulk ceiling updates.
- phos-delta6-attendance-source-audit.ts — compare selected raw-source attendance inputs to the workbook.
- phos-delta6-daily-rate-corrections.ts — apply the six derived يوميات rate entries through E-3.
- phos-delta6-e04-pair-corrections.ts / phos-delta6-e04-pair-sql-readback.ts — correct and verify the reversed E04 machine pairs.
- phos-delta6-overtime-ceilings.ts — apply the reference OT ceilings through A-17.
- phos-delta6-reason-readback.ts — verify the configured reviewer reason code.
- phos-delta6-resolve-over20h.ts — resolve the specific E04 holds after audited pair corrections.
- phos-delta6-t7-overtime-refresh.ts — refresh the T-7 OT queue after A-17 authorization changes.
