# GAS May 2026 — needs register

Source: REF [setup-inputs](../../reference/setup-inputs.md), [cases](../../reference/cases.md), and [self-check](../../reference/self-check.md). Values labelled convention were used only to create this QA world and do not become client facts.

| ID | Open input or owner decision | Applied in this run | Needed from client/owner | Source / existing reference |
|---|---|---|---|---|
| N-01 | Formal legal registration and client identity | شركة العطارات للتشغيل والصيانة (OMCO) used for owning scope | Confirm registration number and formal legal entity; workbook has no registration number | REF setup-inputs, Client and scope; CONVENTION CLIENT |
| N-02 | Gas site, address, work package and billing scope | Site العطارات — مشروع الغاز; payroll-only; no work package or billing | Confirm formal site/address and commercial scope; provide sale rate, PO/invoice and billable flag before billing | REF setup-inputs, Client and scope; CONVENTION SITE-INPUT |
| N-03 | Canonical department and job title | Department GAS CYLINDER; title عامل from Sheet1 | Confirm canonical department/title; SALARY AT is blank and Sheet1 is a stale value copy | REF setup-inputs SI-019; CONVENTION JOB-TITLE |
| N-04 | Actual employment dates | All 17 contracts start 2026-05-01 with no end; ten SS and seven advance holders have 2026-01-01 hire placeholder | Confirm real hire/start/end dates for each person; workbook first/last attendance is not a hire/end date | REF setup-inputs identity table; CONVENTION EMPLOYMENT-DATES / HIRE-PLACEHOLDER |
| N-05 | SS cohort and registered wage | G01/G03/G04/G07/G08/G09/G10/G15/G16/G17 enrolled at 290 JOD, 21.75 JOD each; G11/G14 and K not enrolled; contract-start enrolment on 1 May | Confirm G11/G14 enrollment/wage; confirm actual hire dates. Ten expected SS lines accrued in May; no zero first-month result | REF setup-inputs CONVENTION SS-BK; G-50 |
| N-06 | Ledger-only advance vouchers and repayment status | CONVENTION ADV-BL applied to seven posted BL amounts, current May instalments totalling 570 JOD; no ledger-only recovery | Confirm keys, vouchers, dates, current/old status, and installments for G05/G06/G11/G12/G14; G12 ledger row has no employee number | REF setup-inputs per-person money table; BR-12; SI-005–011; G-49 not retested because P-2 ran once |
| N-07 | G14 sick time | 48 aggregate hours were not entered | Provide dated, approved leave and balance/tier if leave is to be entered | REF setup-inputs CONVENTION SICK-NONE; SI-009; K-012 |
| N-08 | Income-tax basis | Six repo Jordan-2026 brackets used as labelled WORKAROUND; all tax lines are zero | Accountant to confirm annualization, 9,000 JOD exemption, taxable lines and bracket table | REF setup-inputs CONVENTION TAX-JO2026; DD-5; G-28 |
| N-09 | Daily-wage rest-day pay | A-10 exposes a multiplier only; 0.5714 × 1.75 approximates 1 JOD/h | Product owner may add flat-JOD/hour support before a daily-wage rest-work event is priced; no K rest work occurred here | REF setup-inputs payroll rules; G-54 |
| N-10 | K PH scope | A-8 offers legal-entity scope only; accepted for the required test, so K received PH on May 25–30 and G-64 was observed | Confirm whether production calendars need narrower scope; product scope selector remains required to keep K ordinary | REF setup-inputs, May public holidays; requirements §4.4; G-64 |
| N-11 | Payroll premium denominator | C÷required is the decided Shifts denominator for basic and all premiums | No open owner ruling; workbook C÷248 premium lines remain a documented source inconsistency | REF setup-inputs payroll rules; PD-383 |
| N-12 | Allowance numerator | Screen offers worked_days ÷ pattern_days, 2 dp, cap 100%; observed amounts match expected positive-basic-day fractions for this dataset | No cash difference requiring an owner ruling in this cohort; confirm intended numerator if future inputs have zero/negative-basic worked days | REF setup-inputs payroll rules; lesson 19 |

The full input ledger remains in the REF setup-inputs file; this register records only unresolved client/owner facts or limitations that affected this run.

## Orchestrator filing (14 Oct 2026)

- **G-77 (owner ruling):** BR-5a «calendar-wise inside the PH» vs PD-349 for a night pair from a recognised PH work day (29 May) into a calendar holiday
  that is a GAS2 rest day (30 May): the system classifies the post-midnight 8 h as ordinary work; the workbook pays them as PH (G04/G08/G15, −19.57 JOD).
- **G-78 (client inputs):** every client input above (hire/start dates, G11/G14 SS, ledger-only advances incl. G12's keyless voucher, G14 sick dates,
  site/work package/billing, job titles, tax basis).
