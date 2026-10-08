---
type: questions
updated: 2026-10-01
---

# Open questions and decisions

Raise each one only when its step arrives. Record the answer and who decided it (learner/owner, or evidence) here, then link it from [[ENTITIES]].

| ID | Arises at | Question | What the sources say | Status |
|---|---|---|---|---|
| Q-01 | Batch 2 (R31/R38/R63/R66) | How should a Phosphate يوميات contract be entered? | Sheet pays يوميات exactly like شفتات (salary ÷ pattern hours × hours; verified report problem 3). The system's يوميات pay model is `personal_flat_day` (day rate × days, rule set v1), which needs a day rate the sheet does not have. | open (owner ruling) |
| Q-02 | Batch 2 (R30) | How does the system's rest proration reproduce the sheet's Friday ratio (40 h) for the one شهري row? | Sheet: (salary/248) × (basic + Friday ratio). PHOSPHATE profile `rest_proration` weighting none; system default weekly. | open — check code at batch 2 |
| Q-03 | J-07 | Shift clock windows | Not in the sheet. Punches: day 06–18, night 18–06, half-days 12–18 (block start) and 06–12 (block end) — see [[COHORT]]. | **decided**: learner created DY 06–18, NG 18–06, HM 06–12, HP 12–18 |
| Q-04 | J-28 | What does the run do with `income_tax` applies=true and an empty bracket table? | No tax column in the sheet. tajwal_fresh: `income_tax_bracket` has 0 rows. | **observed 2026-10-04** (J-28): the run completes but every one of the 4 slips is held — «شرائح الضريبة مفقودة» (`tax_brackets_empty`); per-row gross/deductions/net show «undefined», only the footer total 3,596.0622 appears. No screen can add brackets (only `PUT /tax-brackets`, super_admin `payroll.tax.manage`). Owner decides: convention bracket set (see JOURNEY J-28 outcome 4) |
| Q-05 | J-06 | One department or the device departments? | Payroll sheet: one value «الفوسفات- الشيدية» for all 40. Fingerprint export: قسم الحداين / قسم الميكانيك / قسم السواقين … per person. | open — learner decides |
| Q-06 | J-05/J-06 | Use the draft PHOSPHATE site profile? | PHOSPHATE: rest ×1.25 (= sheet), SS full salary at ≥ 8 days (= sheet). Default rule set: rest ×1.5, SS registered wage at ≥ 16 days. | **decided**: learner chose system default (no PHOSPHATE profile) — rest ×1.5 will be observed |
| Q-07 | J-22 | R65 13 Jul is in both Sick and Annual sheets (C26) | Sheet pays sick 24 h (12–13) and annual 12 h (13); 14 Jul has no record. | open — client question; learner picks what to enter |
| Q-08 | J-12/J-13 | Contract start dates and leave balances | No hire dates in any source. Opening balances exist: Annual!AJ / Sick!AJ (inventory). | open — convention at J-12 |
| Q-09 | J-13 | Opening leave balances are hours in the sheet, E-9 takes days | Annual!AJ / Sick!AJ are hours (e.g. 111.9978); E-9 «الأيام» + contract-year anchor; no source gives hours per day or the anchor. | open — decide at J-13 after the leave types exist (A-7) |
| Q-10 | J-22 | Approved ANNUAL leave has pay 0% per day (no tiers on the leave type) | Sheet pays leave at 100% (hours/240×salary). Same for SICK (condition committee). `leave_tier` is empty. Will payroll pay it? | open — observe at J-28; tiers may be needed in A-7 |
| Q-11 | J-23 | Rounding of payable hours (6.27→6.25, 12.08→12.00) and T-2 shows hours, not from/to | Shipped default rule `rounding`: granularity nearest_quarter, per day (DD-16: open with the customer's payroll — unconfirmed). Does the sheet round? Learner suggests T-2 should show entry/exit times rather than hours. | open — compare with the sheet at J-29; UX feedback for the owner |
| Q-12 | J-26 | No approval chain exists, so signed days stay `captured` and would block close/freeze | Create a chain for the department in «سلاسل الاعتماد» (then re-submit the days) or only run payroll and see the blocker at close? | **decided** 2026-10-03: learner created a 2-station chain (رئيس القسم → الموارد البشرية). New open point: July sheets signed before the chain exist have no approval instance — see JOURNEY J-26 outcome 1 |
| Q-13 | J-26 | «سلاسل الاعتماد» cannot create a first chain | Design (PRD CR-1): one chain per client, all its departments follow it; the table accepts scope client/site/department. The screen only edits/forks existing chains (empty state, no create button); `useCreateChain` exists in `app/src/api/workflow.ts` but no page uses it; `POST /approval-chains` exists. Product gap, not a learner error. **Update 2026-10-03 (HEAD 65680925):** closed by the product — `A14ApprovalChains.tsx` now has «إنشاء سلسلة» (pick العميل first; dialog: اسم السلسلة, تاريخ السريان, ≥2 محطات each with role; needs `workflow.approval_chain.update`). | **resolved** — create it in the screen, no API |
