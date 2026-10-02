# QP-8 independent oracle

All expected behavior below comes from the written approval plan revision 4 and PD-650–PD-660. Database reads select concrete subjects and actors only; implementation code is not used to define expected results.

## U1 — client-final route and rejection

**Written rule:** Plan §8 gives the worked chain `P(R) → Sup(o) → SE(o) → CE(R, external)`: “P signs, sends to SE (Sup skipped)” → “SE approves, sends to CE” → “CE rejects” returns to SE → after correction and resend CE approves and the sheet is “completed: payable and billable.” Plan §7.5 says rejection “pops the head group” and notifies the receiving station pool; the origin cannot reject. PD-653 says every rejection has a mandatory reason and the actual path is authoritative.

**Expected for C-01/D-003/2026-08-03:** U011 submits to the optional third station, skipping Sup. U008 sees the pending sheet; U009 rejects with a live reason. The state becomes returned at the actual prior step (the third station), and that station’s pool receives a return notification with the reason. An internal correction leaves the sheet at that station and resubmits to CE. U009’s approval completes the chain. Payroll and billing approval gates then treat that day as approved. Notification wording is not specified in the plan; verify arrival/return event and recipient, not an invented exact copy string.

## U2 — internal-only route

**Written rule:** Plan §15 U2 is “Internal-only client end-to-end through T-2 and T-16”; plan §15 C4 says `P → Sup → PM` “completes with no external action; payroll and billing unblocked.” PD-651 requires a client-scoped chain, including an internal-only one.

**Expected for C-03/D-022/2026-08-03:** the preparer submits through the required Sup and PM stations; no C-1/client action occurs. Only full completion clears the day’s payroll/billing approval blocker. A missing initial daily-sheet row is an environment/setup precondition to resolve or report, not an expected product result.

## U3 — same user at consecutive stations

**Written rule:** Plan §7.6: if one physical user is eligible at the chosen destination, “their single approval also satisfies” that station; this repeats until the user is no longer eligible or the chain completes. The path records both stations in the same group. Plan §15 U3 expects a “One confirmation covers two stations.” PD-655 says one eligible user approves once and carries through consecutive stations.

**Expected for C-03/D-022/2026-08-04:** after U008 is made eligible at both Sup and PM for this derived case, one approval covers Sup+PM, records both configured stations in one group, and completes the internal chain. No second approval request to U008 is expected.

## U4 — no valid chain

**Written rule:** Plan §6.4: signing with no valid chain is refused with 409 `ApprovalChainMissing`; the sheet stays `open`. The specified message is «لا توجد سلسلة اعتماد سارية لعميل «X» بتاريخ هذا الكشف — تُضبط من «سلاسل الاعتماد» (A-14)». A-14 lists the client. PD-651 says the missing chain blocks payroll and billing from treating the sheet as approved.

**Expected for C-07/D-030/2026-08-03 after the DERIVED A-14 end:** sign is refused; no approval action or path is written; the client appears in A-14’s missing-chain panel. Payroll lists «بلا سلسلة اعتماد» and billing treats those records as not billable for the same reason.

## U5 — content changes while waiting

**Written rule:** Plan §7.8/F-10: while a sheet is `at_station` or `returned`, a meaningful change “stays at its current station; the path is unchanged”; the instance records a `changed_after_submit` diff and notifies the current station once per batch. The inbox shows «تغيّر بعد إرساله إليك» and the per-worker before/after diff. Plan §15 U5 says T-8 correction while waiting at T-16 does not move the sheet.

**Expected for C-01/D-003/2026-08-04:** the T-8 edit does not advance or return the route. U008 remains the current approver, sees the content diff and receives one notification for the change batch.

## U6 — content changes after completion

**Written rule:** Plan §7.8/F-11: a meaningful post-completion change supersedes the completed instance and starts a new cycle at the Sheet Preparer; payroll and billing are blocked again immediately. Plan §15 U6 expects the preparer to see the sheet returned with the diff and both gates blocked.

**Expected for C-01/D-003/2026-08-05:** after completion, the T-8 content change invalidates approval; U011 sees a new preparer cycle and diff. The day is again unapproved for payroll and billing. A touch or identical-content save would not invalidate it (§7.8), so the chosen mutation must change approved content.

## Payroll gate checks (P1–P3)

**Written rule:** Plan §10: a worker-day may be paid and its month closed only when its sheet is approved. P1 requires incomplete sheets to be listed by date/state/worker count/current station. P2’s blocker is «N كشف يومي لم يكتمل اعتماده» with per-reason counts and is “Never overridable.” P4/P5 require payment-run start and freeze to refuse with 409 `BlockingItems` while that blocker remains. Audit/post-audit runs and previews “compute every classified day.” P6 accepts “only a `frozen` run of `version_kind = 'payment'`.” PD-656 confirms full-chain gating at payment start, freeze and close.

**Expected for C-01/D-003/2026-08:** while its 27 sheets are open, P-11 close and payment start/freeze are blocked with the unsigned-sheet count/reasons; an audit or post-audit preview remains available and computes all classified days. Settlement from an audit, completed-unfrozen, or non-payment run is refused. A settlement from a frozen payment-version run is permitted only after every source sheet is complete.

## Billing gate checks (B1–B3)

**Written rule:** Plan §11: only approved sheets are billable. B3 excludes non-approved days and counts them as `approval_incomplete` with reasons. B4 preview uses code `approval_chain_incomplete` and text «اعتماد الكشوف اليومية لم يكتمل لكل السجلات المصدرية». B5 always refuses issue while any source day is not approved; PD-657 retires `billing.invoice.issue_without_client_approval` without override. Plan §15 B2 says a completed internal-only chain is billable without a client station.

**Expected for C-01/D-003/2026-08:** open/returned/no-chain source days do not become billing lines; the run reports them as incomplete with reason counts, invoice preview returns `approval_chain_incomplete`, and issue is refused even for U008 in the former override-holder role. For C-03/D-022, a completed internal-only day is billable without a CE action.

## Sources

- `docs/plans/attendance-approval-routing-gap-analysis.md`, rev. 4: §§6.4, 7.1–7.8, 8–12, 15 rows U1–U6, P1–P6, B1–B5.
- `docs/phases/DECISIONS.md`: PD-650 through PD-660, especially PD-651, PD-653–PD-658.
