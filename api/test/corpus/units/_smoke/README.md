# `_smoke` — the harness's hand-written control

This unit is **hand-written**, not extracted from a workbook: it is the proof that a
fixture passing the Python contract and failing the TypeScript harness is impossible
(`tools/corpus/README.md`). It is a three-row slice of the PRD §4.5 golden and it runs
through the REAL harness (`loadUnit` → `loadInputs` → `configureProfile` → `runUnit` →
`loadExceptions` → `diffUnit` → `reportUnit`).

`expected.json` carries **full precision** (PD-403 ruling 5): the values below are the
engine's own arithmetic, stated here so the control's assertion is derived, never copied
from a run.

## The three rows

`M` is an 8 h pattern over 26 available days (31 calendar days − 5 Fridays). The May
2026 golden uses `600 × (200 + 40 × 25/26) ÷ 248`.

| Person | `AM` (basic) | `ss_employee` | `BQ` (settlement `net_payable`) |
|---|---|---|---|
| احمد محمد القوابعه — ONE absence: 25 of 26 available days | `576.92307692307692307692` | `600 × 7.5 % = 45.00000000000000000000` | `trunc(531.92307692307692307692, 2) = 531.92` |
| حسام ابراهيم الزغبي — perfect attendance (26/26) | `600.00000000000000000000` | `45.00000000000000000000` | `trunc(555.00000000000000000000, 2) = 555.00` |
| عوني ماجد نعوم — يوميات, hourly 1.25 over 20 days (160 h) | `25.00000000000000000000` | `1.25 × 7.5 % = 0.09375000000000000000` | `trunc(24.90625000000000000000, 2) = 24.90` |

The derivations, in full:

- **احمد.** The basic line is
  `600 × (200 + 40 × 25/26) ÷ 248 = 1860000 ÷ 3224 = 576.923076923076923076… = 576 + 12/13`.
  The statutory `ss_employee` is `600 × 0.0750 = 45`, so the slip's net is
  `531.923076923076923076…` and `settlement.net_payable = trunc(net, 2) = 531.92`.
  (The workbook's own net, before any social security, is `576.92`; the engine's
  settlement carries the statutory `ss_employee` line, which is why the expected `BQ`
  here is `531.92` — the harness compares the SETTLEMENT, PD-401 item 4.)
- **حسام.** Perfect attendance collapses the weighted form to the full salary:
  `600 × 248 ÷ 248 = 600.0000`; minus the same `45` gives `555.00`.
- **عوني.** The generic `daily_wage` model (schema defaults) prices a يوميات subject as
  `(basic_hours ÷ 8) × rate = (160 ÷ 8) × 1.25 = 25.0000`; the pot is the hourly rate
  `1.25`, so `ss_employee = 1.25 × 0.0750 = 0.09375` and `net_payable = trunc(24.90625, 2)
  = 24.90`.

`unit` and `manifest.unit` read `05/maint` because the control is a slice of that site's
golden; the slug is the directory name (`_smoke`). `configureProfile` finds no entry for
`_smoke` in `api/test/corpus/profiles.ts`, so the control runs on the seed's own system
rule set — the one configuration it is deliberately NOT allowed to bend.
