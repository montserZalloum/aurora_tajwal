# Payroll teaching outcome

All money figures in this note are teaching values. The source salary is transformed to `960.0000 JOD` for privacy; do not substitute the source amount or treat the values below as an observed payroll run.

- Pay basis: monthly teaching rate `960.0000 JOD`; contract pay type is shifts.
- The employee-contract form labels the value as JOD/hour for shift work, while the modeled shifts payroll uses the value as its monthly basis and divides it by required hours. This known unit mismatch is retained as a teaching issue; do not silently “correct” the rate during calculation.
- Inputs: 204 roster-required hours; modeled 200.75 basic hours; 32.50 unauthorized overtime hours; and 67.25 rest-day hours after the six worked rest days are accepted as outside-roster work.
- Basic earnings expectation: `200.75 × 960 ÷ 204 = 944.7059 JOD`.
- Unauthorized overtime: `0.0000 JOD` premium while no valid authorization is attached; the review items remain visible until resolved.
- Rest-day earnings expectation: `67.25 × 1.50 × 960 ÷ 204 = 474.7059 JOD` under the July training rule. Acceptance is a prerequisite; before acceptance these hours are not payable as rest work.
- No source-supported allowances or other deductions are represented. SS and income-tax values are not carried over: changing the salary makes the source model's tax value inapplicable, and its tax schedule is a code-derived expectation, not an observed QA result for this employee.
- Expected gross from the listed modeled lines: `1419.4118 JOD`. The final net must be read from the applicable rule version and approved payroll result; it is intentionally not predicted here.

**Evidence status:** the hours and 1.50 rest multiplier are code-derived expectations in the anonymized source journey, conditional on accepted rest days and a particular punch-pairing outcome. The basic and rest money figures above are recalculated teaching estimates using a transformed rate. QA run 01 observed blocked payroll behavior for four separate QA aliases, including missing registered SS wage and unresolved blockers; it did not observe this training employee's payroll. See [[P-2 - Payroll run]], [[P-4 - Payslip]], [[Payroll Run]], [[Classification]], and [[Negative Net]].

Arabic UI route: **الرواتب والصرف ← الدورة والاحتساب ← تشغيل الرواتب**; inspect the result at **قسيمة الراتب (السلب)**. Verify both titles and menu groups in `app/src/nav/screens.ts` before guiding a live run.
