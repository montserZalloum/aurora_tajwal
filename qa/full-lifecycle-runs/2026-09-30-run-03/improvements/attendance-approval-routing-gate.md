# Attendance approval routing blocks P-11 proposal

**Classification:** Product workflow gap / improvement; known design-only plan, not an R03-003 defect.

In the Run 03 RTD open July clone, payroll `audit`, `post_audit`, and `payment` all completed. After the reviewer resolved the 40 other unauthorized-overtime items, P-11 proposal still returned HTTP 409 `BlockingItems` for 67 attendance days. SQL showed every listed QA-cohort day remained `captured`; the P-11 screen said those days had not been submitted for approval.

The current T-2 action library supports reading a daily sheet and accepting out-of-roster work. It does not expose an internal attendance approver inbox or approval decision action. The project plan [`attendance-approval-routing-gap-analysis.md`](../../../../docs/plans/attendance-approval-routing-gap-analysis.md) is marked design-only, and its current-UI assessment says internal approval has no UI. The selected T-7 `orphan_out` and `roster_mismatch` rows were not part of P-11's remaining blocker and were kept open.

July remained open, so the test did not reach `proposed` or `closed` and did not exercise either the `PeriodProposed` or `PeriodClosed` T-7 server guard. Retest those guards after the approval route is implemented and the retained T-7 items can be carried through a real close lifecycle.

Evidence: [`../data/RTD-p11-after-ot-proposal.json`](../data/RTD-p11-after-ot-proposal.json), [`../data/RTD-final-state-readback.json`](../data/RTD-final-state-readback.json), and [`../screenshots/RTD-P11-proposal-current-gate.png`](../screenshots/RTD-P11-proposal-current-gate.png).
