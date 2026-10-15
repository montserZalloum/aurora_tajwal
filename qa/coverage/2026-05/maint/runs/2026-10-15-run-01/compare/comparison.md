# MAINT05 May — sequence-2 comparison

**Verdict basis:** P-2 sequence 2, run `01M4ZD8TC1A5PYBNQEJZRPZ2VY`, read from immutable `tajwal_qa_maint05_202605_snap_computed_r2`. Adapters read the corrected `system/world2.json`. BL and BM recovery are combined to compare to the product's one `advance_repayment` line; the 41 individual plans and line bindings remain in the SQL/readback evidence. Signed negative P-7 deduction lines are compared by their positive deduction magnitude, following the oracle convention; signed persisted values are retained in the normalized lines and source read-back.

## Comparator results

| Check | Rows | Written-rule result | Workbook difference | Classification |
|---|---:|---|---|---|
| Payslip line/category comparison | 714 | 402 match, 270 differ, 42 bank-transfer rows not comparable | Workbook tax has no tax line; other workbook/source formula differences are retained | 312 non-match/non-comparable rows are each classified in [payslip-adjudication.csv](payslip-adjudication.csv) |
| Basic hours per person-day | 1,302 | 1,302 match | 0 differ | Written rule and workbook match |
| Rostered-day OT hours | 1,302 | 1,302 match | 0 differ | Written rule and workbook match |
| Rest-day work hours | 1,302 | 1,302 match | 7 person-days differ | Source inconsistency |
| Public-holiday work hours | 1,302 | 1,302 match | 7 person-days differ | Source inconsistency |

The 312 row-level adjudications are 17 product rows, 10 owner-ruling rows, 22 input rows, 99 source-inconsistency rows, 122 decimal/scale harness rows, and 42 environment rows with no payment-file comparator input. The 17 product rows are repeated line/category effects from two existing gaps (G-55, G-79) plus the SS pot rows the orchestrator reclassified as input (see below), not 17 independent defects. No unexplained or uncertain difference remains in the payslip adapter. The hour comparator's 14 differing cells are seven dates × rest/PH columns; all system values match the written-rule oracle.

## Attendance hours and pay rules

The 952 attendance pairs total **8,962.5 actual hours**. For the adjudicated payroll classes, [attendance.json](../system/attendance.json) records **6,238 basic hours, 1,267 ordinary OT hours, 242 rest-day hours, and 1,215.5 PH hours**. The OT authorizations cover 1,444 h total: 1,267 h ordinary OT plus 177 h that the classifier correctly retains as PH work. The 157 acceptance rows read back as 24 rest dates / 242 h and 133 PH dates / 1,215.5 h.

The monthly Basic line uses C÷248 and folds BR-6a completion rest and eligible PH allowance as specified by PD-364/PD-573. The active rule read-back matches all requested parameters. The exception is the existing monthly BR-6a behavior G-55 for N12 and N18 (details below). Apart from these two aliases, the sequence-2 Basic amount agrees with the written-rule expected amount to the persisted monetary scale.

The 14 workbook hour discrepancies all come from the written-rule schedule applying the May 25–30 legal-entity holiday calendar while the workbook's manually coded daily class differs. Examples: N22/N23/N32 on May 30, N35 on May 25–26, N36 on May 29, and N29 on May 30. In the system, a scheduled work date in the 25–30 window is PH and a pattern-rest date remains rest under PD-66. The system matches `system_by_written_rule` for all 5,208 hour/class cells. These are source inconsistencies, not product defects.

## Money inputs

| Item | Sequence-2 read-back | Result |
|---|---|---|
| General allowance D | 3,300.00 JOD raw inputs; 2,938.2843 JOD after worked-days ÷ pattern-days proration | Matches the rule/oracle |
| Personal allowance BB | N15 = 100.00 JOD; N16 = 0.00 JOD; one contract version each | N15 correction survives world2 and compute |
| BC bonus | 13 `allowance_purpose` lines total 800.00 JOD | No dedicated bonus kind was offered; E-3 `purpose` was the closest kind. It remained unprorated, matching the workbook |
| Advances | 41 instalments / 4,950.00 JOD | All bound to sequence-2 payslip lines; [42-person binding read-back](../data/stage2-maint05-g49-seq2-by-person.csv) |
| SS | 39 enrolled; source BK total 1,804.50 JOD; actual employee contribution lines total 1,758.00 JOD | Input (orchestrator review): site profile MAINT `pot_source = full_salary`; N11/N29/N31 need a per-person SS override; P-8 ceiling is 3,733 JOD |
| Tax | 6 Jordan-2026 brackets and 9,000 JOD annual exemption under G-28 workaround | Workbook has no tax line; accountant confirmation remains open |
| Sick pay | N01 116.1290, N07 38.7097, N16 116.1290, N23 58.0645 JOD | System first-tier 100%; workbook's one-third amounts total 109.6774 JOD vs system 329.0323 JOD; OR-MAINT-04 open |
| P-7 فروقات | N13 +18.75; N32 +12.50; N37 +33.8542 JOD | N37 differs from source by +0.0000333 JOD because the action persists at four decimal places |
| P-7 deductions | N35 −200.00; N38 −12.9032 JOD | Signed values preserved; N38 source differs by +0.0000258 JOD at four-decimal scale; OR-MAINT-01/02 open |

## Product findings

### G-55 — monthly BR-6a counts off-pattern rest work

The payslip and attendance reads show accepted work on scheduled-rest dates for N12 (May 12, 9 h) and N18 (May 8, 11 h). The independent oracle counts 11/22 and 19/21 worked/pattern days respectively. Persisted rest-entitlement quantities and the written monthly formula correspond to 12/22 and 20/21: N12 received 17.4544 h instead of 16 h; N18 received 38.0950 h instead of 36.1905 h. The folded Basic line is high by N12 2.3460411 JOD and N18 4.6082949 JOD. N18's tax is also high by 0.2303951 JOD as a downstream effect. Read-back IDs/rules are in [rest-completion-readback.json](../data/stage2-maint05-rest-completion-readback.json).

The current monthly calculator's `isWorked()` includes an attendance record on a rest-kind day in its numerator, while `isAvailable()` only includes scheduled work days. That is the same behavior already recorded in G-55; no new G-id is proposed.

### SS pot (lane: G-48) — reclassified as input by the orchestrator

> Orchestrator review: the pot follows the resolved site-profile `ss_policy` (`pot_source = full_salary`), not a defect; see [findings](../findings.md#social-security-pot--orchestrator-reclassification-not-g-48). The lane's original text follows.

The targeted trace read-back shows the pot is the contract's current pay, not the registered SS wage: N11 registered 600 / pot 1,000 / employee share 75 vs source 45; N29 registered 300 / pot 1,280 / share 96 vs source 22.50; N31 registered 4,000 / pot 2,000 / share 150. N31's 4,000 registration was accepted, so the conditional 2,000 fallback was not used. With a 3,733 cap, the input/statutory expectation for N31 is 280 (vs uncapped source 300); actual P-2 remains 150 because its pot is 2,000. Aggregate system SS is 1,758.00 JOD, 46.50 below the uncapped BK input and 26.50 below the 3,733-capped expectation. The three targeted trace rows include `pot_warning` values but no warning reason code. See [tax/SS traces](../sql/stage2-maint05-tax-ss-readback.json) and [all sequence-2 assessments](../system/payslips.json). (Lane text; superseded by the orchestrator reclassification above.)

### G-79 — positive P-7 settlement omitted from taxable base

The active `taxable_base_definition` lists `settlement_component`, but the sequence-2 taxable-base traces omit positive approved P-7 lines. N13's +18.75 JOD is absent: base 918.0442, tax 8.4022; with the line included the base would be 936.7942 and tax 9.3397, a 0.9375 JOD under-withholding. N37's +33.8542 JOD is absent: base 1,080.2944, tax 16.5147; including it gives base 1,114.1486 and tax 18.2074, a 1.6927 JOD under-withholding. N32's +12.50 JOD is also absent but current tax remains zero under the 9,000 JOD exemption. The two negative lines are included: N35's −200 has base 915.0505; N38's −12.9032 has base 647.6188. See all five P-7 and tax trace rows in [the read-back](../sql/stage2-maint05-tax-ss-readback.json). This reproduces existing G-79.

## Other classifications and limits

- All 18 synthetic Sick requests are approved and have no associated queue absence. The balances were opened with the approved SQL workaround; see [findings](../findings.md#leave-opening-order-lesson-and-candidate-gap). Sick pay is `owner_ruling_needed`, not a product finding, until OR-MAINT-04 resolves rate and units.
- The 14 person-day hour differences are source inconsistencies: N22/N23/N32 May 30 (11 h each), N35 May 25 (10.5 h) and May 26 (11 h), N36 May 29 (11 h), N29 May 30 (8 h). Their rest/PH categories move between workbook and written-rule columns; system agrees with the written rule.
- `payslip-adjudication.csv` marks sub-half-cent exact-decimal comparison differences as harness; sequence lines use `NUMERIC(18,4)` truncation and workbook formulas retain more precision. This includes the allowance/pricing near-equality rows and is not a product claim.
- 42 bank-transfer-net rows are not comparable because the run has no payment file. `system/payslips.json` also confirms INV-12 per person: gross minus deductions equals net for all 42 payslips; see [invariant read-back](../data/stage2-maint05-inv12-person-readback.json).
