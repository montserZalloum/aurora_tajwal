# GAS05 May 2026 — findings

## Existing product finding reproduced

- **G-64: legal-entity holiday scope overlays K.** A-8 offered only a legal-entity calendar; it has no site, department, attendance-type, or pattern selector. The required May 25–30 calendar therefore marked all six K days as PH. The 12 positive K PH person-dates total 131.48 h and are represented in the [acceptance read-back](data/stage2-gas05-rest-ph-acceptances.json). Payslips put those PH-classified K hours in the Basic line at 1.75 JOD/h; no separate K holiday-work line exists. This changed 39.48 h of expected flat-1-JOD OT to Basic at 1.75 JOD/h: G02 +15.00 JOD, G06 +11.61 JOD, G13 +3.00 JOD. These are known G-64 effects, not a new G-id.

## Existing decisions and limitations observed

- **PD-383 / source inconsistency:** the workbook has 12 Shifts premium lines on C÷248, while the written rule and resolved system rates use C÷required-hours. Three rest premiums and nine PH premiums are listed in the [money comparison](compare/comparison.md). No alternate premium denominator ruling is open.
- **BR-5a / synthetic boundary:** on May 29, the G04/G08/G15 GAS2 night items split across the work/rest boundary. The chosen overtime_first option was read back; the result differs from the daily-hour calculator. The source clock pairs are synthetic, so the six person-day class deltas and related money effects are uncertain (synthetic) / source-input interpretation; no product claim is confirmed.
- **G-63:** stage-1 A-9 May dry run was empty for contract-rate models. Activation, sheets, and the one P-2 run succeeded; no new behavior was found in this stage.
- **G-54:** A-10 still lacks flat 1 JOD/h rest-day pay for K; closest multiplier is 0.5714 × 1.75. No K rest-day work occurred, so there is no computed money effect.
- **G-75:** entity-scoped U-140 authorized the full 13-row OT set. The department-head requester restriction was not retried; the accepted workaround remains the basis.
- **G-28 / G-50:** six Jordan-2026 brackets remained a labelled workaround; the P-8 bound was present. Tax was 0 for all 17 people and all ten enrolled people had one 21.75 JOD employee SS line (217.50 JOD total). SS start was 1 May, with no first-month zero effect.
- **PD-20 precision:** gross/net and several allowance differences under 0.0005 JOD disappear when using exactAmount; persisted line amounts use four decimal places. G01 Basic exact is 172.085256410256… JOD; persisted amount is 172.0852 JOD.

## Queue and other controls

The item-level read-back contains 37 queue rows and 0 unclassified rows. May roster summaries are source/input gaps with no supplied absence reason; September rows arise from open-ended employment dates (lesson 24). OT items were separately authorized. All 39 rest/PH acceptances were individual and read back; 31 sheets completed the required chain; one P-2 run completed without a halt. INV-12 was checked at person level: all 17 person nets are positive.

## Proposed gaps

None. Existing G-ids cited for this lane: G-28, G-49 (not retested; no recompute), G-50, G-54, G-55 (not triggered), G-62 (not triggered), G-63, G-64, and G-75. No G-77 is proposed. GAPS.md, COVERAGE.md, and CASE-CATALOGUE.md were not edited.

## Shared actions

Delta 2 added or changed no action. Across accepted stages: A-8 multi-day calendar creation and exact-row confirm/archive passed its 1/1 block/recognition/archive smoke on the disposable p0 clone; A-11 applyProfileToSite gained profileId selection and passed [profile-ID smoke](data/action-smoke-a11-profile-id.json) 1/1; T-7 deep-link opening waits for the midnight PH decision control and passed [midnight-detail smoke](data/action-smoke-t7-midnight-detail.json). These shared actions are catalogued in tools/e2e/ACTIONS.md. No product source code changed in delta 2.
