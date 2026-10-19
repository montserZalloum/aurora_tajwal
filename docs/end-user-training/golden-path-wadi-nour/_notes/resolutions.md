# Phase C resolutions — current main

Checked against the learner build in current main (`a7bc9de1`), not the older QA worktree (`314f2517`). File references below are for maintainer verification. The course month is September 2026.

## 1. Coherent dates, validity, P-11 window, and first-month social security

- Training hire date, employment contract, assignment and badge mapping are `2026-09-01` through exclusive `2026-10-01`. The commercial contract and work package are `2026-09-01` through exclusive `2027-01-01`. The department opens on `2026-09-01`; the client-wide A-14 chain and new A-13 grants start `2026-09-01` and have no end date. Site/title/grade/device create forms have no validity interval. The E-3 service checks the employee and selected site/department/title/grade relationships and validates client/work-package consistency and overlap; it does not impose a department-opening or title-validity interval check. Matching the configured dates still avoids a contract predating its department. Evidence: `api/src/kernel/identity/contract.service.ts:114-155,203-228,551-590`; create forms `app/src/pages/admin/A02Sites.tsx:724-730`, `app/src/pages/admin/A05JobTitles.tsx`, `app/src/pages/admin/A15Devices.tsx:401-412`.
- Keep the commercial contract and package beyond the payroll month. Their expiry must not coincide with the employee month because the external-lifecycle cascade can suspend the invited external user. The course ends those objects on `2027-01-01` exclusive; that leaves December 2026 as their final covered month and keeps `gp.rep` active through the September work. Evidence: `api/src/platform/jobs/external-lifecycle.ts:176-193`.
- A June contract is not needed and would expose a June employee-month. No accounting period is created just because a contract exists; P-11 checks the selected accounting period, not a prior June close. Evidence: `api/src/money/payroll/close/matrix.query.ts:45-66`; `api/src/money/payroll/close/periods.service.ts:86-121,152-205`.
- First-month social-security coverage uses the employee hire date matching the payroll month and the policy's qualifying attendance-day threshold. Contract start and registration date do not select that branch. September has 16 distinct attendance dates, meeting the threshold. Evidence: `api/src/money/payroll/ss/assessment.service.ts:188-209,606-630`; `packages/contracts/src/rules/templates/ss_policy.ts:24-48`.
- No public holiday is seeded in September. Evidence: `packages/seed-data/src/core.ts:193-194`.

## 2. Income tax in the learner tenant

Current main seeds 2026 Jordanian brackets effective `2026-01-01` with an annual exemption of `9000.0000`; the first taxable band is taxed at 5%. The rows are inserted with `confirmed=false`, but the bracket reader does not filter that field. For monthly taxable pay `780.1000`: `780.1000 × 12 = 9361.2000`; less exemption `9000.0000` = `361.2000`; `361.2000 × 5% = 18.0600` annual; `18.0600 ÷ 12 = 1.5050` monthly. The enabled rule therefore produces a `1.5050` income-tax deduction when those current-main rows are loaded. If the rule is enabled but effective brackets are absent, P-2 halts; do not silently teach zero. Evidence: `api/db/seed/p5/tax-brackets.ts:29-46,70-89`; `api/src/money/payroll/tax/brackets.service.ts:89-101`; `api/src/money/payroll/tax/calculator.ts:105-165`; `packages/contracts/src/rules/templates/income_tax.ts:18-35`; `api/src/money/payroll/run/compute.ts:921-962`.

## 3. Deterministic learner accounts and login

Checked-in demo account IDs and role bindings are in `api/db/seed/accounts.ts:22-66`; display names are in `packages/seed-data/src/core.ts:213-222`; Arabic role names are in `api/db/seed/access-control.ts:26-42`. The seven journey roles map to U-152 مدير النظام, U-133 الموارد البشرية, U-140 مدير المشروع, U-121 مشرف الموقع, U-112 رئيس القسم, U-104 محاسب الرواتب, and the A-18-created `gp.rep` ممثل العميل. The only seeded external representative is linked to a different client, so the journey creates `gp.rep` through A-18. Internal passwords come from runtime `SEED_DEFAULT_PASSWORD`; no deployed password is checked in. The `.env.example` sample is not guaranteed to match a running tenant. Dev quick logins are conditional and do not cover all journey roles. Evidence: `app/src/pages/Login.tsx:28-56,82-119`; `.env.example:48`.

Login renders «النطاق» before the username. Its options are «طاقم تجوال» and «ممثل عميل». Internal users leave the staff option selected; `gp.rep` selects the external option first. Evidence: `app/src/pages/Login.tsx:100-112`; `app/src/api/auth.ts:23-26`.

## 4. New-site data scope

Scope checks fail closed. Current seed grants for U-140 cover the existing client catalogue, U-112 and U-121 cover other sites, and the payroll/HR/admin accounts have their legal-entity scope. None of those narrower grants automatically covers the new GP IDs. A-13 explicitly grants U-140 client `GP-CLIENT-01`, plus U-112 and U-121 site `GP-SITE-01`, effective `2026-09-01` with no end date. A-13 supports legal-entity, client, site, department and work-package grants. A-18 grants the new external user its selected client. Evidence: `api/db/seed/p1/users.ts:35-84`; `app/src/pages/admin/A13/GrantsEditor.tsx:263-329`; `app/src/pages/admin/A13/grants.ts:12-22,135-165`; `app/src/pages/admin/A18ExternalUsers.tsx:174-188`.

The QA run needed a scope setup because its p0 scope seed was empty. The course assumes checked-in demo accounts exist, then creates the new client/site grants itself; it does not assume a preloaded GP scope.

## 5. A-18 invitation and client portal

A-18's «دعوة ممثل جديد» opens the «دعوة ممثل عميل جديد» dialog. It creates an external account for the selected client and issues a single-use invitation link; the account login is derived from the email prefix. The invitation can be copied and activated through the UI without inventing email-delivery steps. It expires after 72 hours and acceptance requires a new password of at least 12 characters. Use the fictional email `gp.rep@wadi-nour.example`, display name «ممثل وادي النور», and login `gp.rep`. Evidence: `app/src/pages/admin/A18ExternalUsers.tsx:170-198,430-493`; `app/src/ui/InvitationLinkModal.tsx:11-18,36-85`; `app/src/pages/AcceptInvitation.tsx:92-125`.

The A-18 table shows the client Arabic name under «الممثل», `gp.rep` under «الحساب», and status «مدعو» then «نشط»; there is no role column or invitation code. The portal check uses «قسم التشغيل التدريبي» under «القسم». C-2 has monthly batch approval and is the final client approval screen. Evidence: `app/src/pages/admin/A18ExternalUsers.tsx:220-241`; `app/src/nav/screens.ts:168`; `app/src/pages/portal/ClientApprovalPage.tsx:33-35,202,256-267`.

## 6. Daily-sheet volume and approval gates

T-2 materializes a daily sheet when U-121 opens that work date; before then the screen says «لا كشف لهذا اليوم بعد». It sends one date at a time, with no range send/sign action. A date with neither rostered work nor attendance does not need a daily sheet for the payroll gate. Only these 16 September dates are created, sent, and approved: Sep 6–13 and Sep 20–27. The user-facing lessons list each exact date. Evidence: `api/src/surfaces/sync/daily-sheet.service.ts:215-227`; `app/src/pages/attendance/T02DailySheet.tsx:572,616-624,1007-1021`; `api/src/money/payroll/close/support.ts:253-256,477-507`.

The daily-sheet send route's «أرسِل إلى» is auto-filled with the next required station, «رئيس القسم», when all four chain stations are required. T-16 supports batch approval, one batch for station 2 and another for station 3. Its scope needs client/site, department, station, and both dates. The station option list is loaded independently of the selected department; it is not filtered by department. U-112's seeded grants include JPMC scope, so «رئيس القسم» can appear more than once; select «قسم التشغيل التدريبي» first, then the intended station and date range. At C-2, the month arrows navigate the entire month and its batch action covers all dates in that month; the client role chooses «ممثل العميل — 16», which is the final station and needs no forwarding destination. Evidence: `api/db/seed/p1/users.ts:35-84`; `app/src/ui/ApprovalRoutePicker.tsx:96,122`; `app/src/pages/attendance/T16ApprovalInbox.tsx:160-164,397-405,492-500`; `app/src/pages/portal/ClientApprovalPage.tsx:33-35,202,256-267,336-345`.

The payment-version gate checks the full approval chain for every day that has attendance. P-2 must not start until all 16 sheets have all four approvals. Evidence: `api/src/money/payroll/run/service.ts:652-685`; `api/src/money/payroll/close/support.ts:477-507`.

## 7. A-14 chain

A-2 does not create a default chain. Create one explicitly in A-14 and choose its client-wide scope `GP-CLIENT-01`, effective `2026-09-01`, open-ended. Set the four required stations in order: preparer/site supervisor, supervisor/department head, HR, client representative. In every station, set «نوع المحطة» first and «الدور» second; changing the station type clears its selected role. The generated create button displays `dd/MM/yyyy`, so the expected text is «إنشاء سلسلة من تاريخ 01/09/2026». Evidence: `app/src/pages/admin/A14ApprovalChains.tsx:48-52,95-97,190-200,241-255,347-429`; `app/src/lib/format.ts:52-58`.

## 8. Cycle, generated pattern, and assignment

R-2 stores the repeating 14-day cycle. Generate a dated September pattern through its generation action; R-3 verifies the generated pattern. R-5 selects that generated pattern, not the raw cycle, and links it to the employee's September contract from `2026-09-01`. Type the start date explicitly; the form's default is not the training month. The contract choice is identified by title/site/department/effective-from date. Evidence: `app/src/pages/roster/R02Cycles.tsx:281-287,749-767,813-835`; `app/src/pages/roster/R03Patterns.tsx`; `app/src/pages/roster/R05AssignmentTimeline.tsx:153-239,513-546`; `api/src/operations/rostering/assignment.service.ts:42-56,159-183,239-260`.

The cycle order is HP×1, DY×6, HM×1, rest×6. Its Sunday anchor is `2026-09-06`. The monthly generated pattern is `GP-A1-2026-09`, Sep 1–30. The shift names are the visible picker values; the code is a hint. The cycle list shows «متبادلة». Evidence: `app/src/pages/roster/R02Cycles.tsx:281-287,505`.

## 9. BioTime workbook and exact hours

The learner file `files/wadi-nour-september-2026-biotime.xlsx` uses one sheet, A1 `Transaction`, a September window row, current parser columns, badge `88888888`, and serial `GPBIO001`—the same serial typed into A-15. It has 32 event rows: 16 check-ins and 16 check-outs.

The no-database parse used the current parser and returned:

```json
{
  "physical_rows": 36,
  "batch_error": null,
  "row_count": 32,
  "check_in_count": 16,
  "check_out_count": 16,
  "serials": ["GPBIO001"],
  "badges": ["88888888"],
  "first": {"at":"2026-09-06T12:00:00","state":"check_in"},
  "last": {"at":"2026-09-27T12:00:00","state":"check_out"},
  "warning_codes": []
}
```

The exact 06:00–18:00 span is 12 hours, within the current pairing window; it has no early/late minutes and no overtime excess. HP punches are 12:00–18:00, and HM punches are 06:00–12:00, including the last Sep 27 noon exit. The pairing engine accepts the exact boundary. Evidence: `api/src/operations/attendance/ingestion/biotime-export.parser.ts:38-49,74-91,300-366`; `biotime-export-xlsx.reader.ts:27-33,66-73,98-114`; `api/src/operations/attendance/cleaning/state-machine.ts:200-258`; `api/src/operations/attendance/cleaning/parameters.ts:64-76`; `api/src/operations/attendance/segments/shift-grouping.ts:1-70`; `packages/contracts/src/rules/templates/grace_policy.ts:32-67`.

## 10. Classification and P-2 gate/status

T-7 has no month or employee filter. Set «الموقع» to «موقع وادي النور التدريبي»; for the clean case each queue count and «يحجب إقفال الشهر» is zero. T-4 shows the labels «الحضور حسب البصمات», «المطلوب حسب الروستر», «الساعات الأساسية المستحقة», «إضافي مفوَّض», «إضافي غير مفوَّض», «أيام مسجَّلة», «أيام حضور», and «أيام غياب». Values display without trailing zeros; no rest-day count is shown. Classification recalculates automatically; «إعادة المحاولة يدوياً» appears only after a failure. Evidence: `app/src/pages/attendance/T07ReviewQueues.tsx:505-572`; `app/src/pages/attendance/T04EmployeeMonth.tsx:311-312,748-761`; `app/src/pages/attendance/ClassificationCoverageCallout.tsx:73-90,141`.

Open review items block P-11 close, but do not independently block P-2. P-2 checks the full attendance approval chain, missing/stale classifications, and rostered work days with no attendance/decision. This clean case has 168 required and actual hours, 168 basic hours, zero overtime, 16 recorded and attended days, and no unassessed rostered work day. Evidence: `api/src/money/payroll/run/service.ts:652-720`; `api/src/money/payroll/close/support.ts:477-507`.

P-2's visible completed status is «مكتمل» and the halted status is «محجوب». An approval gate refusal appears under «تعذّر بدء التشغيل» and renders the raw Arabic error `لا يمكن إقفال الفترة — N بنداً حاجباً مفتوحاً`; it is not the summary label «اعتماد الكشوف غير مكتمل». Select «أيلول 2026», then explicitly select the cell `موقع وادي النور التدريبي / قسم التشغيل التدريبي · 2026-09`, even when it is preselected. Bold «نوع الإصدار» and choose «الصرف». Evidence: `packages/contracts/src/payroll/enums.ts:155-172`; `packages/contracts/src/errors.ts:1062`; `app/src/pages/payroll/P02PayrollRun.tsx:255-259,294-315,781-783`.

## 11. P-8, P-4, and P-11

P-8 employee assessment rows are created only by payroll computation. Before P-2, the lesson checks the effective wage ceiling only: open «حدود الأجر» and read «الحد الأعلى الساري». After P-2, P-8 shows «الأيام المجمّعة» and the employee assessment. Its period control is «الفترة». Evidence: `api/src/money/payroll/ss/assessment.service.ts:784,858-907`; caller `api/src/money/payroll/run/compute.ts:927`; `app/src/pages/payroll/P08SocialSecurity.tsx:166,239,251,460`.

P-8 employer contribution displays `111.1643` after numeric cast rounding; P-4's line builder truncates the same `111.16425` calculation to `111.1642`. Explain the `0.0001` display difference as rounding/precision, and say employer share does not reduce net. P-4 is opened from the menu; set «الشخص» to «رائد الوادي» and move «الفترة» to September using the month arrows. Without those selections it can say «لا توجد قسيمة لهذا الشخص في هذه الفترة». Evidence: `api/src/money/payroll/ss/assessment.service.ts:684-686`; `app/src/pages/payroll/P04Payslip.tsx:245,364,385,539`; `api/src/money/payroll/templates/line-builder.ts:23-27`.

P-11 proposal requires no close blockers and a completed payment run. Approval requires a proposed period, rechecks blockers, must be a different identity, and freezes the payment version on close. U-104 proposes; U-133 approves. Statuses are «مفتوح» → «مقترح للإقفال» → «مقفل»; the card title is «قائمة التحقق قبل الاقتراح». Evidence: `api/src/money/payroll/close/periods.service.ts:113-148,152-221`; `api/db/seed/p6/close-policies.ts:6-28`; `api/src/money/payroll/close/close-policy.service.ts:94-125`; `app/src/pages/payroll/P11Close.tsx:85-89,264-268,699,921-950`; `app/src/api/payroll.ts:152-154`.

**Product limitation:** P-11's menu picker shows only the current month and the previous two. From October 2026, it can reach September, August and October; September is therefore selectable only through November 2026. Walk this course by 2026-11-30. Later cohorts must shift the month forward, re-anchor on a Sunday, preserve the 16 work dates, and regenerate the dates/file. This is a product picker limit, not a training workaround.

Settlement, payment instruction and payment-file work remain excluded as known product gap F-07/N-5. The course ends at P-11 close and contains no settlement steps.

## 12. Training arithmetic and deliberate simplifications

The source E20 July record had July 5–6 as paid annual leave (6 h + 12 h), not missed days, plus a 102 deduction. The training has full exact attendance on all 16 September rostered dates, as requested for teaching. No September seeded holiday exists. It removes the source case's unauthorized extra half-hour, owner-ruling punch/rounding difference, nine date-level attendance mismatches, and any queue decisions. The training uses no leave, advance, allowance, one-off deduction, rest-day work, holiday work, daily-rate contract, or classification override.

Expected September classes: required 168.00h; actual 168.00h; paid basic 168.00h; paid overtime 0.00h; rest/holiday/leave 0.00h. Basic `780.1000 × (168 ÷ 168) = 780.1000`. Employee social security `min(780.1000, 3733.0000) × 7.5% = 58.5075`. Tax is `1.5050` as §2. Gross `780.1000`; deductions `58.5075 + 1.5050 = 60.0125`; net `780.1000 − 60.0125 = 720.0875`. Employer display is `780.1000 × 14.25% = 111.16425`; P-4 truncates to `111.1642`, not a worker deduction.

Phase A's previously quoted no-tax expected net `721.5925` is superseded. It does not apply to current-main seeded tax rules.
