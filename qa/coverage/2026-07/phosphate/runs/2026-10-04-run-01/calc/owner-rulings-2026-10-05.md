# Owner rulings — 5 Oct 2026 (Phosphate coverage run 01)

These are the historical 5 Oct rulings. OD-6's R-ROUNDING ruling below is superseded on 6 Oct by PD-697; it is retained only to explain the original Run-01 comparison and must not be used as the current default.

| Rule | 5 Oct ruling | Treatment / current status |
|---|---|---|
| R-DAILY-REST-OVERRIDE | Owner: “not a problem — deal with it, leave a note.” The system keeps the written rule: يوميات rest-day work at ×1.0 (BR-2 / requirements §4.4). The workbook's ×1.5 on SALARY!AY38 / AY42 (E12, E16) is a workbook-only difference. | Historical Phase D expected the written-rule amount (×1.0) and treated the workbook amount as a ruled divergence. Still in force. The client file pays ×1.5 to E12/E16; if Phosphate wants that, it requires a profile change (as PD-438 did for Golden). |
| R-ROUNDING | **SUPERSEDED 6 Oct by PD-697.** The 5 Oct ruling kept per-day nearest-quarter-hour, half-up ties (FR-ATT-14, PD-249) as the default. | Historical Phase D used quarter-hour rounding. Current default is exact punch-derived duration in integer seconds. Rounding applies only as an explicit configuration; PD-249 half-up behavior applies only when an explicit rounding policy is selected. Rounding-only differences from Run-01 are no longer current ruled divergences and should disappear on a rerun. |
| R-INCOME-TAX | Owner: ignore tax for now. | Income tax is out of scope: not compared, not a finding. If a missing bracket table holds or blocks payroll, record it as an environment/configuration observation with the UI step used to proceed, not as a product defect. |

The remaining 6 Oct decisions are in the handoffs: PD-681–685 and PD-701–705 (T-2 readiness and final immutability), PD-686–688 (badge mapping), PD-689–691 (freeze / settlement / disbursement / close), PD-692–694 (same-start rate correction), PD-695–696 (opening balance), and PD-698 (leave schedule guard).
