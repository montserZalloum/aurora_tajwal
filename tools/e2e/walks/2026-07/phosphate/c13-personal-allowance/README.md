# إدخال البدل الشخصي يدوياً

Employee: **فادي موسى محمد الشعيبات**. Coverage **Phosphate C13, E25, SALARY row 51**, K-013. This person belongs to run-01's verified [UI cohort](../../../../../../qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json).

Client/site/department: **شركة مناجم الفوسفات الأردنية / الفوسفات — الشيدية / الفوسفات** (coverage spelling; SALARY!AS uses **الفوسفات- الشيدية**). Source employee ID/badge **19**, salary sequence **25**. BX supplies no separate HR number or national ID; none is invented. Tajwal's auto-assigned master number is shown separately. Contract salary **955.5000**, **شفتات**, pattern **B3**, source job title **كهربائي**.

## Expected written-rule table

Prepared **before reading the new payroll output**. [expected.json](expected.json) retains every expected value, daily seconds, paired source-row references and provenance. [Independent derivation](../derive-expected.py) imports no implementation code or observed payslip; [input.json](input.json) retains the original clocks and documented decisions. The workbook column is comparison only and never the assertion oracle.

| Line | Expected | Workbook said, where different | Source file + key |
|---|---:|---:|---|
| required_hours | 204.0000 | — | run-01 calc/expected.json → employees[E25].system_calculation.required_hours |
| basic_hours | 153.5333 | 153.0000 | run-01 calc/expected.json → employees[E25].system_calculation.basic_hours (superseded quarter-hour); PD-697; expected.json → expected.basic_hours |
| basic_seconds | 552720 | — | FR-ATT-14 / PD-697; expected.json → daily[*].basic_seconds / expected.basic_seconds |
| basic_pay | 719.1230 | 716.6250 | run-01 calc/expected.json → employees[E25].lines[basic_pay].system_by_written_rule; PD-697; expected.json → expected.basic_pay |
| annual_leave_pay | 112.4117 | 63.6912 | run-01 calc/expected.json → employees[E25].lines[annual_leave_pay].system_by_written_rule.required_inputs; run-02-prep openingPlans; expected.json → expected.annual_leave_pay |
| sick_leave_pay | 0.0000 | — | run-01 calc/expected.json → employees[E25].lines[sick_leave_pay].system_by_written_rule; source requests + corrected tiers; expected.json → expected.sick_leave_pay |
| personal_allowance | 50.0000 | — | run-01 calc/expected.json → employees[E25].lines[personal_allowance].system_by_written_rule.value |
| social_security | 71.6625 | — | run-01 calc/expected.json → employees[E25].lines[ss_employee].system_by_written_rule.formula + source wage/enrollment/June-30 condition; expected.json → expected.social_security |
| income_tax | 6.5767 | 0.0000 (no tax line) | Golden 2026-10-14 calc/build_expected.py → tax_from_monthly_base / taxable_base; tax-workaround.json; expected.json → tax_workaround.monthly_tax (TAX-JO2026 / G-28) |
| other_deduction | 0.0000 | — | run-01 calc/expected.json → employees[E25].lines[other_deduction].system_by_written_rule.value; expected.json → expected.other_deduction |
| advance_recovery | 333.3333 | — | run-01 calc/expected.json → employees[E25].lines[advance_repayment_current].system_by_written_rule.required_inputs; phos-p6-advance.ts count=3; expected.json → expected.advance_recovery |
| net | 469.9622 | 425.3204 | run-01 calc/expected.json → employees[E25].lines[net].system_by_written_rule (unresolved until above inputs); BR-13/PD-20 sum prepared lines less independently derived TAX-JO2026 tax; expected.json → expected.net |

Run-01 `system_calculation` provides the written-rule classification schema; money lives in `lines[*].system_by_written_rule`. Its null SS/leave/net entries require configured inputs, so the independent table resolves them using the documented conditions below. **PD-697 / FR-ATT-14 supersedes the old quarter-hour hours**, retaining exact seconds; FR-ATT-3 supplies oldest-pending-IN pairing, ≤3 minute duplicates, <5 minute noise and the 20-hour candidate bound. Money lines truncate to four decimals under PD-20 before summing net. Differences from workbook basic hours/pay are exact-clock differences; leave differences follow BR-10a/b and the corrected non-empty 100% tier. E39's historical basic-pay workbook rounding also differs at 0.0001.

Later evidence reviewed: fix-retest-01 (S8 initially blocked; later readiness corrections), oc-s2 (returned approval/segments, not a new full-cohort money oracle), gx-verify-a/b1/b2 and gx-fin, and run-02-prep. GX's exact-second candidate inputs discarded unmatched events and lacked source leave/allowance/advance setup; those **different-fixture** nets are not substituted here. GX-B1 pricing used HALF_UP and had unavailable monetary observations; this walk retains run-01's PD-20 line TRUNC rule and reports any remaining precision disagreement. Source gaps: G-28 tax ruling, G-32 missing actual hire date, G-35 attendance decisions; source inconsistencies **SI-009**. Workbook leave rates are legacy encodings, not BR-10b.

## Documented setup conditions

- Phosphate uses `tajwal_qa_walk_phosphate_base` with **six labelled Jordan-2026 brackets**, the **G-28 / TAX-JO2026 workaround under R-INCOME-TAX**, as in Golden 2026-10-14 run-01. They remain unconfirmed Phosphate statutory data; the earlier zero-bracket setup was dropped because FR-PAY-4 halts payroll without brackets. Manual tax tables remain unchanged.
- The site profile is applied through the shared action. The June-30 hire-date workaround is retained from run-01/run-02-prep; no true hire date is claimed. SS enrollment starts July 1 with source registered salary, so the written 7.5% assessment is provisional on G-32.
- Complete ANNUAL/SICK tiers replace the run-01 empty-tier defect (PD-698). Opening balances and the January-1 contract-year anchor follow run-02-prep `scripts/setup-world.ts`. The four-day E25 annual request is capped at its **2.00 day** opening balance (first two 12-hour roster days); this is a days-based rule, not workbook paid hours 15.9978.
- Source annual requests: E20 July 5–6; E25 July 1–4. E39 repeats the two run-01 UI-approved requests: sick July 12–13 and annual July 13. **SI-033 remains a source conflict**; the C02 numeric expectation is conditional on reproducing both approvals, not a decision that the client should pay both. A current refusal is reported, never bypassed.
- E25's personal allowance is 50.0000 and July grant is 1000.0000 with three instalments (July due 333.3333). Both inputs are present in both E25 folders, while the presentation foregrounds the folder's own situation. Voucher `PHOS-JUL26-C14-ADV-E25` and July 1 grant date repeat run-01's technical conventions. E20's separate source deduction 102.0000 is proposed after the first P-2 baseline, independently approved by HR through P-7, then carried into a second P-2 version (the first baseline excludes it, as GX-B1 documents).

## Visible attendance decisions and handovers

- 2026-07-15: complete-in; existing 18:11, documented missing clock 06:00. Source: `qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/data/t6-completion-readback.json#pairs[0]`.
- 2026-07-27: complete-out; existing 17:48, documented missing clock 06:00. Source: `qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/data/t6-source-backed-completions.json#results[alias=E25,date=2026-07-27]`.
- 2026-07-31: complete-out; existing 17:44, documented missing clock 06:06. Source: `qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/data/t6-source-backed-completions.json#results[alias=E25,date=2026-07-31]`.


Every listed correction/disposition is visible, with original punches retained, a reason, and source reference. Handover half-shifts are the source pattern's six-hour days: incoming half 12:00–18:00, outgoing half 06:00–12:00. The first daily sheet is shown, repetitions run quietly; flagged sheets are approved individually through each owning role. Attendance excess is reviewed as accepted_unauthorised (no paid overtime), matching run-01.

## Inputs and presentation

Original transaction rows: 320, 321, 322, 323, 324, 325, 326, 327, 328, 329, 330, 331, 332, 333, 334, 335, 336, 337, 338, 339, 340, 341, 342, 343, 344. All 25 July rows are retained unchanged in `files/`, including duplicates/orphans and original device/name headings. Reviewed missing clocks are entered through the UI; they are not forged into the import file.

See [client-month commands](../README.md). Setup runs unseen by default; `--show-setup` displays it. `--check` compares exact basic seconds, every listed monetary line and net, failing loudly. `--rehearse` prints the real card/part outline and executes the same assertions.

**Last check:** `--check PASS` on **2026-10-21**; run **completed**, payslip **computed**, no halts. All twelve numeric fields match. Expected → actual income tax **6.5767 → 6.5767 JOD**; net **469.9622 → 469.9622 JOD**. G-28 / TAX-JO2026 remains a labelled workaround.


## Labelled tax workaround

Source: [Golden run-01 report](../../../../../../qa/coverage/2026-05/golden/runs/2026-10-14-run-01/REPORT.md) (six Jordan-2026 brackets, labelled G-28 workaround); its `calc/build_expected.py` → `tax_from_monthly_base` and `taxable_base` (lines 432–436). [tax-workaround.json](../tax-workaround.json) retains the original static bands/exemption and source artifact, without importing product calculation code. The workbook contains no income-tax line.

Taxable monthly income = untruncated written-rule basic + annual leave + sick leave + personal allowance = **881.53480392156862745098039215686274509803921568627**. SS, other deduction and advance recovery are not subtracted from this base. Annual taxable income = max(monthly × 12 − 9000, 0) = **1578.417647058823529411764705882352941176470588235**. Apply bands: 0–5000 5%, 5000–10000 10%, 10000–15000 15%, 15000–20000 20%, 20000–1000000 25%, remainder 30%; divide annual tax by 12 and truncate the line to four places under PD-20. Expected income tax **6.5767**; net **476.5389 − 6.5767 = 469.9622**. This is a labelled QA convention, not accountant confirmation.

`--check` requires run `completed`, payslip `computed`, no run halts, and every numerical expectation. A halted slip fails even when its arithmetic matches.
