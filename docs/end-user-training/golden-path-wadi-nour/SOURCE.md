# SOURCE.md — maintainer record only

Do not use this file as a learner handout. It maps the fictional course to QA evidence and current-main code. It contains no source employee name, national ID, phone, bank or IBAN detail.

## Selection and run evidence

- Selected run slice: cohort alias **E20**, case **C01** (fixed A1 day crew); supporting 168-hour requirement: **C04-A**.
- QA run: `qa/phosphate-coverage-runs/2026-10-04-run-01/`, build `314f2517`; final run `01M46DQA3TNC2326GW1HYCKAND`. Learners use current main `a7bc9de1`.
- Selection evidence: `calc/ui-cohort.json#employees[alias=E20]`; `REPORT.md` verdicts and `coverage-matrix.csv` rows C01/C04-A; hours: `system/attendance.json#totalsByAliasAndDayClass[alias=E20]`; differences: `compare/attendance-days.md#E20`; final payslip: `system/payslips.json#employees[alias=E20].lines`.
- The original run payslip was basic/gross `658.2093`, employee social security `58.5075`, deductions `58.5075`, net `599.7018`; its basic formula was `780.1000 × (141.75 ÷ 168) = 658.209375`, truncated to four decimals. It also had `0.50` unauthorized overtime hours paid at zero. That run did not reproduce the source month: its July 5–6 annual leave was approved with a 0% pay snapshot (F-05), so no leave line was paid, and the 102 deduction was never entered (C16, input). The training case uses different attendance and current-main tax rules, so this is not the training result.

## Real source values vs fictional training values

The course takes the employee's **contract setup** from the source workbook and invents everything else. Do not present course numbers as the source employee's July pay.

| Item | Source workbook (Phosphate July 2026, SALARY row 46) | Course «رائد الوادي» |
|---|---|---|
| Identity, employee number, site, client, device, badge | real (not recorded here) | fictional |
| Contract type / salary / pattern / required hours | شفتات / 780.1000 / A1 صباحي ثابت / 168 h | same values (taken from the source) |
| Month | July 2026 | September 2026 (fictional) |
| Worked hours | 143.5 h typed (AK46/AM46) | 168 h (fictional exact punches) |
| Annual leave | 18 h paid, July 5 (6 h) + July 6 (12 h); pay `18 ÷ 240 × 780.1 = 58.5075` (BH46) | none |
| Other deduction | 102.0000, typed constant in BM46 with no formula or label | none |
| Social security | 58.5075 (7.5% of 780.1) | 58.5075 |
| Income tax | none in the workbook | 1.5050 (current-main tax rules) |
| Net | 564.3354 (bank 564.33) | 720.0875 |

The source-employee comparison of the workbook against the system on current main is the QA run `qa/phosphate-coverage-runs/2026-10-09-e20-july/` (untracked).

## Fictional training scenario and substitutions

- Training employee «رائد الوادي» is fictional. HR creates the employee number. The course enters no national ID, phone, bank account or IBAN.
- Training month: **September 2026**. The cycle anchor is Sunday `2026-09-06`. The full roster has 16 work dates and 168 required hours; the course supplies exact attendance on all 16 dates. This deliberately replaces the source month for teaching; it is not a claim about source attendance. In the source workbook, July 5 and July 6 were **paid annual leave** (Annual sheet row 21: 6 h on July 5, 12 h on July 6; SALARY BG46 = 18 h), not missed work days.
- Dates: hire, employment contract, assignment and badge mapping `2026-09-01` through exclusive `2026-10-01`; client commercial contract and work package `2026-09-01` through exclusive `2027-01-01`; department opens `2026-09-01`; approval chain and new-site grants start `2026-09-01` and remain open. Site/title/grade/device have no validity dates in their create forms. There is no June or other month obligation.
- Site, client, department, title, grade, employee, device, account, PO, contract and package labels are fictional. The BioTime file is `files/wadi-nour-september-2026-biotime.xlsx`; it has serial `GPBIO001`, badge `88888888`, 32 events across the 16 work dates, 16 entries and 16 exits. No-DB parser output and exact first/last punches are in `_notes/resolutions.md` §9.
- The generated pattern is `GP-A1-2026-09`: HP 12:00–18:00 on Sep 6 and 20; DY 06:00–18:00 on Sep 7–12 and Sep 21–26; HM 06:00–12:00 on Sep 13 and 27; rest Sep 1–5, Sep 14–19 and Sep 28–30. Twelve full shifts plus four half shifts give `12 × 12 + 4 × 6 = 168` hours. September has no seeded holiday (`packages/seed-data/src/core.ts:193-194`).
- R-5 assigns a generated R-3 pattern, not a raw cycle. E-3 does not expose a contract-code input. The assignment chooses the employee contract by its displayed title, site, department and effective-from date.
- Lesson 18 checks only the effective wage ceiling before the run. A P-8 employee assessment exists only after P-2; Lesson 20 reads that assessment and the P-4 payslip.

## Recomputed training payroll

Current-main seeded 2026 income-tax brackets and the enabled default tax rule produce a tax deduction; do not reuse the QA run's no-tax ruling.

| Line | Expected JOD | Training arithmetic |
|---|---:|---|
| Basic | 780.1000 | `780.1000 × (168 ÷ 168) = 780.1000` |
| Employer social security display in P-4 | 111.1642 | `780.1000 × 14.25% = 111.16425`, truncated to four decimals; informational, not deducted |
| Employee social security | 58.5075 | `min(780.1000, 3733.0000) × 7.5%` |
| Income tax | 1.5050 | `(780.1000 × 12 − 9000.0000) × 5% ÷ 12` |
| Gross | 780.1000 | Basic only; no paid overtime line |
| Employee deductions | 60.0125 | `58.5075 + 1.5050` |
| Net | **720.0875** | `780.1000 − 60.0125` |

Tax steps: annual wage `9361.2000`; less exemption `9000.0000` gives `361.2000`; the first taxable band is `361.2000 × 5% = 18.0600` annually; `18.0600 ÷ 12 = 1.5050` monthly. This result assumes the current-main tax rows and enabled rule exist in the learner tenant. If the rule is enabled but the effective bracket rows are missing, P-2 halts; zero tax is not the expected result.

P-8 reports employer social security as `111.1643` after the database numeric cast rounds; P-4 shows `111.1642` because its line builder truncates to four decimals (`api/src/money/payroll/ss/assessment.service.ts:684-686`; `api/src/money/payroll/templates/line-builder.ts:23-27`). The `0.0001` difference is display/storage rounding only. Employer share is not a worker deduction.

## Current-main evidence map

- Navigation and Arabic screen names: `app/src/nav/screens.ts`; login controls: `app/src/pages/Login.tsx`, `app/src/api/auth.ts`.
- Accounts and role labels: `packages/seed-data/src/core.ts`, `api/db/seed/accounts.ts`, `api/db/seed/access-control.ts`; password convention: `.env.example` and runtime `SEED_DEFAULT_PASSWORD`.
- Dates and E-3 validation: `api/src/kernel/identity/contract.service.ts:114-155,203-228,551-590`; P-2 period picker: `app/src/pages/payroll/P02PayrollRun.tsx:298-305`; P-11 menu window: `app/src/pages/payroll/P11Close.tsx:264-268`, `app/src/api/payroll.ts:152-154`.
- September holiday calendar: `packages/seed-data/src/core.ts:193-194`. Contract-expiry cascade: `api/src/platform/jobs/external-lifecycle.ts:176-193`.
- Tax: `api/db/seed/p5/tax-brackets.ts:29-46,70-89`; `api/src/money/payroll/tax/brackets.service.ts:89-101`; `api/src/money/payroll/tax/calculator.ts:105-165`; `packages/contracts/src/rules/templates/income_tax.ts:18-35`; `api/src/money/payroll/run/compute.ts:921-962`.
- Social security: `api/db/seed/p5/ss-bounds.ts`; `api/src/money/payroll/ss/assessment.service.ts:188-209,606-630,681-687,741-757,784,858-907`; `packages/contracts/src/rules/templates/ss_policy.ts:24-48`.
- Scope and invitation: `api/db/seed/p1/users.ts:35-84`; `app/src/pages/admin/A13/GrantsEditor.tsx:263-329`; `app/src/pages/admin/A18ExternalUsers.tsx:170-198,430-493`; `app/src/ui/InvitationLinkModal.tsx:11-18,36-85`; `app/src/pages/AcceptInvitation.tsx:92-125`.
- Approval: `app/src/pages/admin/A14ApprovalChains.tsx:48-52,95-97,190-200,241-255,347-429`; `app/src/ui/ApprovalRoutePicker.tsx:96,122`; `api/src/surfaces/workflow/state-machine.ts:20-29`.
- Roster and employee setup: `app/src/pages/roster/R01ShiftTypes.tsx:51`; `R02Cycles.tsx:281-287,749-767,813-835`; `R03Patterns.tsx`; `R05AssignmentTimeline.tsx:153-239,513-546`; `app/src/pages/employee/E01EmployeeList.tsx:367-383`; `E02EmployeeFile.tsx:636-643,763-771`; `E03ContractLinking.tsx:963-1140`.
- Attendance, daily sheets and approvals: `api/src/operations/attendance/ingestion/biotime-export.parser.ts:38-49,74-91,300-366`; `biotime-export-xlsx.reader.ts:27-33,66-73,98-114`; `api/src/operations/attendance/cleaning/state-machine.ts:200-258`; `app/src/pages/attendance/T02DailySheet.tsx:572,616-624,1007-1021`; `app/src/pages/attendance/T16ApprovalInbox.tsx:160-164,397-405,492-500`; `app/src/pages/portal/ClientApprovalPage.tsx:33-35,202,256-267,336-345`.
- Classification and payroll: `app/src/pages/attendance/T04EmployeeMonth.tsx:311-312,748-761`; `ClassificationCoverageCallout.tsx:73-90,141`; `api/src/money/payroll/run/service.ts:652-720`; `packages/contracts/src/payroll/enums.ts:155-172`; `app/src/pages/payroll/P08SocialSecurity.tsx:166,239,251,460`; `P04Payslip.tsx:245,364,385,539`; `P11Close.tsx:85-89,699,921-950`; `api/src/money/payroll/close/periods.service.ts:113-148,152-221`.
- Each lesson has a maintainer source comment. UI labels are checked against the specific named source file in `_notes/label-check.txt`.

## Known findings avoided

- **F-02 / N-1:** no out-of-roster/rest-day row and no correction after final client approval; T-2 sends only exact roster dates.
- **F-03 / N-2:** no returned sheet or locked-cell correction route.
- **F-04 / N-3:** one reader and one badge mapping; no second-reader overlap.
- **F-05 / N-4:** no leave request, leave type, or cancellation.
- **F-07 / N-5:** course stops at P-11 close. Settlement, payment instruction and payment-file steps are excluded as a known product gap.
- **F-10 / N-6:** monthly pay and aligned September dates avoid a daily-rate change at the month boundary.
- **F-01:** fingerprint-backed BioTime import replaces manual attendance.
- **F-06:** one clean employee run with complete prerequisites; no retry recipe for the run's transient deadlock.
- No T-6 replacement, A-17 overtime ceiling, R-12 coverage exception, P-2 classification override, advance, one-off deduction, negative net, or unresolved queue case is reproduced.

## Environment assumptions, product findings, and open points

1. The learner tenant has current-main demo roles and default payroll rules. Internal account passwords come from runtime `SEED_DEFAULT_PASSWORD`; no deployed password is checked in.
2. The course creates a new client/site, so A-13 explicitly grants U-140 the client scope and U-112/U-121 the site scope from `2026-09-01`, open-ended. The QA run's p0 scope seed was empty. U-104/U-133/U-152 rely on their checked-in legal-entity grants. The seeded external account is tied to another client; A-18 creates `gp.rep` for the training client.
3. A-18 creates an external user and single-use invitation in the UI. The `.example` email is fictional; the link is copied locally and expires after 72 hours. The learner must activate it promptly.
4. Current-main 2026 tax rows are seeded with `confirmed=false`; the bracket reader still reads them. The expected 1.5050 requires those effective rows and the enabled default income-tax rule. Confirm that the learner tenant has them.
5. The 2026 social-security bound rows are also `confirmed=false`; a trainer must verify the active ceiling/rates exist before P-8. The course does not add legal rates.
6. **Product limitation:** P-11 opened from its menu lists only the current month and two months before it. September 2026 is selectable through **November 2026 only**. Walk this course by 2026-11-30. After that, shift the training month forward; choose a Sunday anchor, retain the HP/DY/HM/rest sequence and 16 work dates, then update every dated object, attendance punch, file and expected period. This replaces the July plan because July is outside P-11's menu window from October onward.
7. The OCR implementation is a fixed stub that can overwrite a typed name with its suggested card reading. Lesson 09 corrects the name after image review and clears the national-ID and birth-date fields before continuing. This is a training-environment caveat, not learner identity data.
8. P-8 employer-share display `111.1643` and P-4 display `111.1642` differ by `0.0001` because P-8's numeric cast rounds while the P-4 line builder truncates. Both are informational employer contributions.
9. The full-attendance September data is a teaching substitution: the source July month had 143.5 typed work hours plus 18 h paid annual leave (July 5–6) and a 102 deduction; the course has all 16 rostered days attended exactly, no leave and no deduction. There is no September seeded holiday.
10. Static demo display roles for U-140/U-152 differ from their authorization-seed roles; access instructions use `api/db/seed/accounts.ts` and role names use `api/db/seed/access-control.ts`.
11. No live-tenant read-only SQL was used to verify deployed seeds. Current-main source and checked-in seed data ground the planned values, but runtime passwords, whether the tax/SS seeds are loaded, and invitation delivery are environment-dependent.

Visual assets copied into the course: `docs/end-user-training/assets/training.css` (made local/offline) and the existing course navigation/script pattern. No images from the previous employee-named course were copied. The synthetic PDFs and September BioTime workbook are course-local; all links work from `file://`.
