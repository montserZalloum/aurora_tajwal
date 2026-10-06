# OPENBAL decision rows

| # | Decision | Source | Bites in |
|---|---|---|---|
| PD-695 | **Opening-balance plans keep their effective cutover date explicit.** A post records the batch `as_of_date`; advance installments due before that date remain migration-posted history without fabricated payroll lines, while installments due on or after it remain scheduled for ordinary payroll recovery. | Lane OPENBAL F-01; E40 run fixture; `api/test/gates/p8/opening-balance-post-e40-recovery.spec.ts` | medium — opening-balance posting and advance recovery |
| PD-696 | **Opening-balance posting is atomic and idempotent.** A failed post leaves the reconciled batch retryable with no partial balances. A repeated post of a fully posted batch returns the original plan-count result without writing balances or a second apply audit. | Lane OPENBAL F-01; `api/test/gates/p8/posting-transaction.spec.ts`; `api/test/gates/p8/opening-balance-post-e40-recovery.spec.ts` | medium — opening-balance transaction, retry and audit |
