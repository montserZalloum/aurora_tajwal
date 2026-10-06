# PF freeze lane decisions

Status: owner decision implemented in lane `freeze`.

This handoff supersedes the conflicting timing in PD-374 / phase-5 spec §2.17 and narrows the close precondition recorded in PD-547. It is additive; the historical rows in `docs/phases/DECISIONS.md` remain unchanged.

| PD | Decision | Effect |
|---|---|---|
| PD-689 | **Payroll version freeze is separate from accounting-period close.** The final payment run is explicitly frozen in P-2 with `payroll.run.freeze`, a required reason, and an audit event. Freeze locks that run version; the accounting period stays open. The approved order is final payment run → freeze → P-12 settlement → P-10 disbursement file(s) → P-11 close. | P-2 owns the freeze action and status. P-11 never freezes a run. Existing `payroll.run.freeze` is granted to payroll accountants and super admins; no permission seed or schema migration is needed. |
| PD-690 | **Settlement and close select the latest non-failed payment run for the accounting period.** Settlement requires that run to be frozen and refuses once its booking month is proposed or closed. A newer payment run supersedes an older frozen run as the eligible settlement source, while the older frozen row and its payslips remain unchanged. Corrections use a new run/version; no in-place thaw or silent mutation is introduced. | P-12 exposes the latest-run requirement and disables assemble/settle until satisfied. Freeze audit stores the reason. Existing payslip, settlement-component, and run-version invariants continue to protect frozen data. |
| PD-691 | **Close is disbursement-ready only after the latest run is frozen, every positive slip has a settled P-12 settlement and instruction, and every positive instruction has a current generated or transmitted P-10 file.** Propose and approve recheck this alongside existing close blockers and segregation of duties. Approve snapshots the same frozen run and does not freeze again. | P-11 gates both buttons and reports whether the operator must finish P-2, P-12, P-10, or close blockers. The API returns readiness counts and refuses incomplete close attempts. A withdrawn proposal returns to open/reopened; no unfreeze route is added because a successor run is the correction path before settlement dependencies exist. |

## UI journey

1. **P-2 `/payroll/run`** — run the payment version; select the latest completed run; choose **تجميد نسخة الدفع**; confirm a reason.
2. **P-12 `/payroll/settlement-assembly`** — for each person/month, assemble and settle the frozen run.
3. **P-10 `/payroll/disbursement`** — complete channel data and generate a current payment file for every eligible channel with positive instructions. Transmit where the payment process requires it.
4. **P-11 `/payroll/close`** — once the workflow gate and existing blockers are clear, propose and approve with different actors.

## Reconciled prior statements

- PD-374's historical phrase “each frozen when the next starts” is superseded for the final payment version; a new run is a new row and does not mutate an already-frozen version.
- PD-547's historical “completed payment run” precondition is superseded by the stricter latest-frozen + settled + file-ready precondition. Withdraw-close remains reasoned and audited.
- PD-629 remains in force: settlement is refused when the booking month is proposed or closed. Settlement now occurs before close, while open.
- PD-656 remains in force: settlement uses only a frozen payment-version run. The eligible run is specifically the latest non-failed version.

No migrations were required: `payroll.run.freeze` and its role grants already exist, and `audit_event` stores the freeze reason.
