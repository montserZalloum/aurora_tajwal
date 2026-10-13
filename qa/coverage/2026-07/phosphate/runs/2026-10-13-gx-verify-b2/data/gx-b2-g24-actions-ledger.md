# G-24 actions and smoke ledger

## Actions used and library changes

| Action | G-24 use or change | Focused result |
|---|---|---|
| A-3 | Work-package setup used the existing action. The shared picker now resolves the client-scoped contract row by contract number and validity date, then selects the rendered option by its row ID; this handles unique-number labels without a date suffix. | The `a3-contract-picker-dom` smoke is registered and catalogued for 2026-10-13. Root ran the registered DOM smoke after the journey: PASS (unique-number contract selected and posted without a date suffix). The E2E typecheck also passed. |
| A-13 | Deactivated the fresh and seeded helper accounts to establish zero eligible linked representatives. `deactivateUser` uses a reasoned confirmation and is restricted in the smoke to a pre-provisioned active `qa-seed` account, deactivated by HR. | `a13-deactivate-user` passed against the isolated QA-seed HR account; the account read-back was deactivated. |
| A-18 | Offboarded the older linked representative for the primary no-holder state. The reusable `offboardClientRepresentative` closes the link with a reason. | `a18-offboard-client-representative` passed after the journey against a pre-provisioned QA-seed client representative. Its preflight confirmed an existing active link and a client scope starting 2020-01-01; read-back confirmed the account deactivated and link closed. No same-day invitation was used. |
| T-2 | Accepted the DERIVED out-of-roster attendance for the July 8 billing witness; checked warning and send state before signing the July 7 sheet. The shared warning inspector supports explicitly empty states, chooses a business route before measuring send-enabled state, and captures the dialog checkpoint before cancellation. Normal row waits remain the default. | Live July 7 warning/send and July 8 registered `t2-noholder-warning` smoke passed. Both warning dialogs were visible and send was enabled. |
| T-16 / A-14 / C-1 | T-16 warning/forward steps reached the client while no linked representative was eligible. A-14 saved the no-holder chain without changing its topology. A fresh representative later approved the same July 7 sheet; C-1 read-back confirmed completion and four history entries. | G-24-2 and G-24-4 passed; topology digest before/after A-14 matched. C-1 recovery read-back passed. |
| P-2 / B-1 / B-2 | P-2 PAYMENT refused on `unapproved_days` before creating a payment run. B-1 completed with one approval-incomplete record and zero lines. B-2 preview exposed `approval_chain_incomplete` plus `no_lines`; the action stopped before calling the invoice-issue endpoint. | P-2 and B-1 safety outcomes passed. B-2 preview blocker passed. The exact issue HTTP code branch is BLOCKED / environment-setup; no server `ApprovalChainIncomplete` refusal was observed. |

The setup also reused A-2, R-2, A-10, E-7/E-3/R-5 and T-1 actions for the isolated department, convention, and attendance-bearing fixture. The two source-backed July witnesses remained separate: D-NH for the zero-holder July 7 route and D-NH-BILL for the July 8 billable approval-guard candidate. No original customer inputs, source punch clocks, or July cohort sheets were changed.

## Evidence

- [Canonical per-step result](gx-b2-g24-no-holder.json)
- [Final disposition](gx-b2-g24-final-disposition.md)
- [Post-smoke aggregate SQL read-back](../run/sql/g24-final-readback-after-smokes.txt)
- [B-2 preview/issue-guard probe](gx-b2-g24-b2-invoice-guard-probe.json)
- [C-1 completed/history read-back](gx-b2-g24-c1-recovery-readback.json)
- [A-13/A-18/T-2 smoke outcomes](gx-b2-g24-action-smokes.json)
- [Final no-holder snapshot](../snapshots/tajwal_qa_gx_b2_noholder_snap_final.json)

## Screenshot review

Safe outcome captures to cite:

- `screenshots/gx-b2-g24-t2-unstaffed-warning-dialog.png` — dialog-only warning, no raw staff name or job number.
- `screenshots/gx-b2-g24-dnh-bill-unstaffed-warning-dialog.png` — dialog-only July 8 warning, no raw staff name or job number.
- `screenshots/gx-b2-g24-p2-unapproved-days-payment-main.png` — PAYMENT refusal, no raw staff name or job number.
- `screenshots/gx-b2-g24-b1-approval-chain-incomplete-main.png` — safe-exclusion outcome, no raw staff name or job number.
- `screenshots/gx-b2-g24-fresh-client-read.png` — pre-approval waiting state with the synthetic QA persona.
- `screenshots/gx-b2-g24-completed-in-place.png` — post-approval completion state with the synthetic QA persona.

Do not cite as clean report evidence: `gx-b2-g24-t2-unstaffed-warning.png`, `gx-b2-g24-t2-sign-send.png`, `gx-b2-g24-department-head-warning.png`, `gx-b2-g24-department-head-forward.png`, `gx-b2-g24-hr-warning.png`, `gx-b2-g24-hr-forward-to-client.png`, `gx-b2-g24-attendance-readiness.png`, `gx-b2-g24-attendance-readiness-after-acceptance.png`, `gx-b2-g24-dnh-out-of-roster-acceptance.png`, `gx-b2-g24-dnh-bill-out-of-roster-acceptance.png`, `gx-b2-g24-a14-no-holder-chain-read.png`, and `gx-b2-g24-a14-noop-save.png`. These full-page captures expose raw-looking names, job numbers, or staff profiles. `gx-b2-g24-p2-unapproved-days-audit-main.png` is likewise unsuitable and superseded by the PAYMENT capture. `gx-b2-g24-client-approve.png` duplicates the final completion surface; `gx-b2-g24-client-history.png` is a blank recovery capture; neither adds useful outcome evidence. The package-amendment refusal screenshot is setup-only and redundant with the separate D-NH-BILL witness. No files were moved or altered during this review.
