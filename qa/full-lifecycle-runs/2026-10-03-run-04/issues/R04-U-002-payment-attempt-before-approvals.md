# R04-U-002 — payment attempt before monthly approvals finished

- Class: uncertain
- Scenario verdict: recovered; final payment PASS
- Product defect: not established.

The payment action returned API_NON_2XX at journey-log.md row 138, before the remaining monthly T-2/T-16/C-1 approval chain finished. Its response body was not persisted, so the exact refusal cannot be claimed. The same payment action completed after all approvals at journey-log.md row 147; final payment SQL shows a completed run and no halt reasons (sql/r04-payroll-payment-oracle-readback.txt).

The sequence is consistent with a workflow-order precondition, but without the original response there is no clean repro or exact message. Do not treat this as a product defect.
