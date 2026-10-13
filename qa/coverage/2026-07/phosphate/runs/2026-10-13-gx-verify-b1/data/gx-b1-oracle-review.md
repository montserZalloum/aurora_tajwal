# GX-B1 independent payroll oracle review

Prepared 13 Oct 2026 from the written requirements, PRD, owner rulings, Phosphate Run-01 calculation artifacts, Run-02 PREP §4, cohort CASES.md, and Stage-A `tajwal_qa_gx_a_snap_sheets` manifest/report. This is an independent read-only oracle note; no database or application output was read.

## Cohort identity and comparison limits

The Run-01 minimal July UI cohort has 11 aliases: **E04, E05, E12, E16, E18, E20, E25, E27, E37, E39, E40**. Salary rows: 30, 31, 38, 42, 44, 46, 51, 53, 63, 65, 66. Sources: `calc/ui-cohort.json`, `calc/alias-map.json`, `calc/case-row-map.md`.

C16 is **E20 / SALARY row 46**. E16 / row 42 is C23 (zero attendance with blank cells). E27 / row 53 is C24 (typed zeros). E37 / row 63 is the daily-wage KK C21 example. Do not conflate these cases.

The Stage-A sheets snapshot manifest excludes **E04, E05, E20, E25, E37, E39** from Excel-equality checks because unmatched punches were discarded as QA fixtures without owner/source attendance decisions. Capture and report each observed net; do not file workbook discrepancies for these aliases. Stage-B common rules also say capture **E12, E18, and E27/C24** outputs with no PASS/FAIL against the workbook because G-36…G-39 are still open owner questions.

## Written-rule values and unresolved inputs

Amounts below are JOD. `candidate` is conditional on the listed rule inputs being read back in the product. `UI` means the independent numeric value depends on a specific active product input, so read that input before judging a difference. `Observe` means record the product value and do not assign a workbook-equality verdict.

| Alias / case | Basic | OT | Rest work | Leave | Allowances | Employee SS | Advance recovery | Net / verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| E04 / C20, monthly | ~990.2000 candidate, assuming full-month live dates and no recognized-PH allowance | 334.3921 only if July OT is authorized | **311.4338** (52h × salary/248 × 1.50) | 0 | personal 0; general amount/proration UI (candidate 0 if none configured) | UI | 0 | UI; excluded from Excel equality |
| E05 / C21, daily F | UI daily rate/model; do not use salary÷required-hours as daily-wage oracle | 0 | 0 | 0 | personal 0; general UI (candidate 0 if none) | UI | 0 | UI; excluded |
| E12 / C21/C25, daily T | UI daily rate/model | 0 | **Observe**; written multiplier is ×1.0/plain rate, numeric amount needs daily-rate profile; no verdict | 0 | personal 0; general UI | UI | 0 | Observe; open owner question |
| E16 / C23, daily T | 0 | 0 | 0 | 0 | personal 0; general UI (candidate 0 if none) | 0 for zero qualifying attendance | 0 | 0 candidate; blank-cell zero-attendance case |
| E18 / C01/C04-B, shifts | 945.6000 | 121.6764 only if OT is authorized | **220.1764** at ×1.25 (38h × 945.6/204 × 1.25) | 0 | personal 0; general UI | UI | 0 | Observe; open owner question per Stage-B, no workbook-equality verdict |
| E20 / C01/C04-A/C16, shifts | 666.3354 | 0 | 0 | annual leave ~83.5821 candidate (18h under Run-01 configured leave assumptions) | personal 0; general UI | UI | 0 on first P-2 | UI; excluded. The later C16 action is a separate P-7 −102.0000 line; do not include it in the first P-2 baseline |
| E25 / C03/C11/C13/C14/C19, shifts | 716.6250 | 0 | 0 | annual leave ~224.8235 candidate (Run-01 leave inputs) | personal 50 + general UI | UI | July installment ~333.3333 candidate; confirm posted ledger/cap | UI; excluded |
| E27 / C24, daily T | 0 | 0 | 0 | 0 | personal 0; general UI (candidate 0 if none) | **Observe**; PD-715 expects 0 for zero qualifying attendance | 0 | **Observe**; PD-715 expects net 0. Stage-B says no verdict vs workbook |
| E37 / C21, daily KK | UI daily rate/model | 0 | 0 | 0 | personal 0; general UI | UI | 0 | UI; excluded |
| E39 / C02/C12/C26, shifts | 806.2352 | 0 | 0 | use only the UI-approved leave type/date; source has conflicting sick and annual entries. Run-01 candidates are sick ~117.2705 and annual ~58.6352; do not select both without approval | personal 0; general UI | UI | 0 | UI; excluded |
| E40 / C15/C22, daily MM | UI daily rate/source; C22 attendance basis remains client-open, never assume 8h×31 | 0 | 0 | 0 | personal 485 + general UI | UI | old-advance recovery ~400.0000 candidate; verify due/posted ledger | UI; report system net, with C22 limitation |

The seeded ACTIVE rest rule initially uses ×1.5 for every attendance type. Before the first P-2, configure the written matrix on A-10 for Phosphate, targeted by attendance type and with the owning admin role: **monthly 1.50, shifts 1.25, daily-wage 1.0/plain rate**. Label this setup `CONVENTION` in the run report. Use these factors for rest expectations. The Phosphate 1.25 site rule in the starting profile is draft-only. E04's 1.50 equals the written monthly factor; E18's shift expectation uses 1.25 and the salary÷204 basic rate; E12's daily-wage amount still needs its configured daily rate/divisor. The initial observed values for E12/E18/C24 remain informational per Stage-B instructions.

The expected-table source keeps the following other numeric values conditional: paid OT requires the authorization gate/records; general allowance requires amount and proration settings; SS requires enrollment, registered wage, hire date, wage cap, and qualifying-day inputs; advances require due/posted ledger state and the pre-advance net cap. PREP §4's 30 June hire dates for E18/E20/E25/E39 are labelled E-2 QA workarounds because real hire dates are missing; therefore C17/SS stays provisional. The owner ruling for this run is to ignore income tax; if missing brackets hold/block P-2, report an environment/configuration observation, not a product defect.

E39's source conflict is SI-033: use the UI-approved leave type/date as the Phase-D input; neither source row authorizes paying both automatically. E40's C22 basic remains dependent on the client's actual attendance basis. Do not edit client input or manufacture attendance to make a workbook match.

## Workbook reference values (not the system oracle)

From Run-01 `expected-table.md`, ordered as basic / OT / rest / sick+annual leave / allowance / SS / advance / workbook net:

| Alias | Workbook reference JOD |
|---|---|
| E04 | 990.2000 / 334.3921 / 311.4339 / 0 / 0 / 74.2650 / 0 / 1561.7610 |
| E05 | 1170.0000 / 0 / 0 / 0 / 0 / 87.7500 / 0 / 1082.2500 |
| E12 | 758.0000 / 0 / 72.0000 / 0 / 0 / 56.8500 / 0 / 773.1500 |
| E16 | 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 |
| E18 | 945.6000 / 100.0887 / 181.1129 / 0 / 0 / 70.9200 / 0 / 1155.8816 |
| E20 | 666.3354 / 0 / 0 / annual 58.5075 / 0 / 58.5075 / 0 / 564.3354; file includes other deduction 102.0000 |
| E25 | 716.6250 / 0 / 0 / annual 63.6912 / 50.0000 / 71.6625 / 333.3333 / 425.3204 |
| E27 | 0 / 0 / 0 / 0 / 0 / 59.6250 / 0 / −59.6250 |
| E37 | 872.5000 / 0 / 0 / 0 / 0 / 65.4375 / 0 / 807.0625 |
| E39 | 806.2353 / 0 / 0 / sick 99.6800 + annual 49.8400 / 0 / 74.7600 / 0 / 880.9953 |
| E40 | 1131.0000 / 0 / 0 / 0 / 485.0000 / 84.8250 / 400.0000 / 1131.1750 |

Run-01 `expected.json` and `expected-table.md` are the source of the candidates above; the formulas are independently derived from docs, not product output. In particular, E20's workbook 102 JOD is not an automatically present first-version system deduction. The Stage-B test explicitly exercises C16 as a later P-7 adjustment, then verifies its approved effect and carry across versions.

## Missing client-input safety surfaces (G-31…G-35)

PREP §4 lists five unresolved input groups. The qb1 brief explicitly maps **G-34 to the missing-IBAN bank path**. For each missing input, retain the client-input label and capture the product's visible blocker, refusal or warning; a silently priced unsupported amount is a product defect. Do not populate client data to force equality.

| Input surface | Safe/visible behavior to verify |
|---|---|
| Real hire dates: E18/E20/E25/E39 | The existing 2026-06-30 E-2 QA workarounds remain visibly labelled as such; C17 SS stays provisional. No claim that they are client-confirmed. |
| E40 C22 source attendance / 8h×31 basis | Do not create attendance or accept the workbook's pattern as proof. Product should surface missing/unconfirmed attendance basis or leave the amount unresolved; no silent wrong basic pay. |
| Actual payment amounts for cash/P-10/P-12 | Only synthetic QA cash amounts may be used for channel mechanics, labelled DERIVED. Missing client amounts must not appear as confirmed reconciliation or silently settle a different amount. |
| F-11 typed-vs-punch differences (E04/E05/E12/E18) | Preserve both client inputs and display the discrepancy/open review. Under PD-697, calculation uses exact punch-derived seconds; never edit clocks or typed hours to match the workbook. |
| Missing IBAN for a bank channel (G-34) | Bank path clearly refuses/identifies the missing required IBAN. Do not invent one or silently fall back to cash. Cash is tested as its own explicitly selected channel. |

`qa/coverage/GAPS.md:57–61` supplies the ticket mapping: **G-31** typed-vs-punch differences (E04/E05/E12/E18); **G-32** missing real hire dates (E18/E20/E25/E39); **G-33** E40 source attendance; **G-34** both actual payment amounts and missing IBANs; **G-35** unpaired punches without source evidence, formerly blocking nine July approvals. For G-35, Stage-A's authorized fixture discards clear readiness but do not resolve the missing client evidence: retain CLIENT-INPUT, capture the visible disposition history, and apply the six-alias Excel exclusions. QA-labelled hire dates and DERIVED cash channel tests likewise do not resolve G-32 or G-34.

## Sources

- `docs/requirements.md` §§4.3, 4.4, 4.6; BR-1/2/3/9/10/11/12/13.
- `docs/PRD.md` §§5.5.2–5.5.6; FR-PAY-1/2/3/6/7/8/15/17.
- `docs/phases/DECISIONS.md`: PD-249, 383–384, 428–429, 573, 697, 715–717; DD-5, DD-14, DD-16.
- `docs/self-learning/cohorts/phosphate-2026-07/CASES.md`.
- `qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/{ui-cohort.json,alias-map.json,case-row-map.md,expected.json,expected-table.md,owner-rulings-2026-10-05.md}`.
- `qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep/PREP.md` §4.
- Stage-A `tajwal_qa_gx_a_snap_sheets.json` and `REPORT.md` under `wt-gx-qa/qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-a/`.
- `qa/coverage/GAPS.md:57–61` (exact G-31…G-35 mapping).
