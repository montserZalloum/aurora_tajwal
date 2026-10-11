# Phase 6 research notes

## Scope and source of truth

- Primary product spec: docs/plans/attendance-approval-routing-gap-analysis.md, revision 4 (2026-09-30), especially F-1…F-12, §8 worked example, §10 payroll gates, §11 billing gates, §12 screen behavior.
- Decisions: docs/phases/DECISIONS.md, PD-650…PD-660.
- UI labels: built app sources listed in the label ledger below. No browser walk or screenshots were used; this phase is documented, not browser-verified.
- Engine behavior: api/src/surfaces/workflow/ (chain resolution, approval service, edit authority, change handoff, fingerprint recheck, signing hooks). A signed day starts its workflow instance during the T-2 signing transaction.

## Rules carried into the lessons

- An approval subject is one daily sheet for one department and date. A chain is dated and set at client, site or department level; the most specific valid one governs each department-day (PD-720); required stations cannot be skipped, optional intermediate stations may be skipped, and the sender chooses one allowed forward destination.
- The engine stores the actual path. A rejection requires a reason and returns exactly one step along that path. External/client actors may approve or reject but do not edit. A returned internal holder receives temporary additive edit authority.
- If the same eligible person owns consecutive stations, one approval carries through those stations and is recorded for each. Dual approval requires two distinct people. The UI also exposes rotating mode, but assignment/rotation policy is not resolvable from the UI and API; see Q-66.
- A change while a sheet is waiting remains at its current station with a visible change marker. A change after full approval invalidates the completed fingerprint and restarts approval from the preparer. Payroll and billing recheck their source fingerprints.
- Every active department needs a valid effective chain, which may be internal-only; an invalid one never falls back (PD-720). Missing coverage refuses T-2 signing; a newly configured chain does not backfill signed legacy sheets. The project decision is no legacy approval migration (PD-660).
- Payroll: full-chain completion gates payment-run start, freeze, and close. Audit/post-audit calculations and previews remain available; settlement comes only from a frozen payment-version run (PD-656 / plan §10).
- Billing: full-chain completion gates billable source lines, invoice preview, and issue; no override (PD-657 / plan §11). Billing pages in this checkout are demo screens (Q-64), so this lesson states the product gate rather than a live billing walkthrough.

## NUR / CL-08 handoff

Phase 5 left NUR-OPS October sheets signed by عمر and خالد منصور invited for CL-08. Preserve that state. It conflicts with using a newly configured chain to route those already-signed sheets if they have no approval instance: signDailySheetRow refuses a second sign on a non-open sheet, and dailySheetSignedHooks starts the instance only during the original sign transaction. A-14 creation is not a backfill. The guide flags this as Q-67, retains CL-08/Khaled for the first eligible sheet sent after a valid chain is in force, and does not claim an unsupported retroactive approval.

The rejection walkthrough follows plan §8 exactly in behavior: P(R) → Sup(o) → SE(o) → CE(R, external). It demonstrates skipped Sup, two returns from CE to the actual prior SE, an internal return from SE to P, then a later path through Sup and a final approval by CE.

## UI label ledger

Labels in the six lessons and corrections below are copied from these rendered app strings.

| Label used in the guide | Source |
|---|---|
| سلاسل الاعتماد | app/src/nav/screens.ts:81 |
| صندوق الاعتماد | app/src/nav/screens.ts:127 |
| كشف الدوام اليومي للقسم | app/src/nav/screens.ts:126 |
| شهر الموظف الواحد | app/src/nav/screens.ts:129 |
| بوابة العميل — الكشف اليومي | app/src/nav/screens.ts:167 |
| بوابة العميل — الكشف الشهري | app/src/nav/screens.ts:168 |
| الكشف اليومي الموقَّع | app/src/nav/screens.ts:135 |
| سلاسل الاعتماد حسب العميل | app/src/pages/admin/A14ApprovalChains.tsx:242 |
| إنشاء سلسلة | app/src/pages/admin/A14ApprovalChains.tsx:255,331 |
| تعديل خصائص المحطات الحالية | app/src/pages/admin/A14ApprovalChains.tsx:315 |
| إنشاء إصدار جديد | app/src/pages/admin/A14ApprovalChains.tsx:316 |
| إنشاء سلسلة اعتماد | app/src/pages/admin/A14ApprovalChains.tsx:341 |
| تاريخ السريان | app/src/pages/admin/A14ApprovalChains.tsx:353 |
| عملاء بلا سلسلة سارية | app/src/pages/admin/A14ApprovalChains.tsx:323 |
| المُعِدّ | app/src/pages/admin/A14ApprovalChains.tsx:388 |
| مشرف | app/src/pages/admin/A14ApprovalChains.tsx:389 |
| الموارد البشرية | app/src/pages/admin/A14ApprovalChains.tsx:391 |
| استلام الرواتب | app/src/pages/admin/A14ApprovalChains.tsx:392 |
| ممثل العميل | app/src/pages/admin/A14ApprovalChains.tsx:393 |
| المرور بالمحطة | app/src/pages/admin/A14ApprovalChains.tsx:402 |
| مطلوبة | app/src/pages/admin/A14ApprovalChains.tsx:404 |
| يمكن تخطيها | app/src/pages/admin/A14ApprovalChains.tsx:404 |
| قاعدة الاعتماد | app/src/pages/admin/A14ApprovalChains.tsx:408 |
| اعتماد واحد | app/src/pages/admin/A14ApprovalChains.tsx:410 |
| موافقتان مستقلتان | app/src/pages/admin/A14ApprovalChains.tsx:410 |
| اعتماد بالتناوب | app/src/pages/admin/A14ApprovalChains.tsx:410 |
| مهلة المحطة بالساعات | app/src/pages/admin/A14ApprovalChains.tsx:413 |
| دور التصعيد | app/src/pages/admin/A14ApprovalChains.tsx:416 |
| حفظ | app/src/pages/admin/A14ApprovalChains.tsx:421 |
| إرسال الكشف إلى الاعتماد | app/src/pages/attendance/T02DailySheet.tsx:532 |
| إرسال الكشف | app/src/pages/attendance/T02DailySheet.tsx:867 |
| أرسِل إلى | app/src/ui/ApprovalRoutePicker.tsx:118 |
| ثم أرسِل إلى | app/src/ui/ApprovalRoutePicker.tsx:118 |
| مسار الاعتماد | app/src/ui/ApprovalPath.tsx:91 |
| مقفل | app/src/pages/attendance/T02DailySheet.tsx:522,591,676 |
| إعداد سلسلة الاعتماد | app/src/pages/attendance/T02DailySheet.tsx:648 |
| إعادة الإرسال | app/src/pages/attendance/T02DailySheet.tsx:532; app/src/pages/attendance/T16ApprovalInbox.tsx:321 |
| أيام بلا كشف موقَّع | app/src/pages/attendance/T02DailySheet.tsx:670 |
| بانتظار اعتمادك | app/src/pages/attendance/T16ApprovalInbox.tsx:308 |
| أُعيدت إليك | app/src/pages/attendance/T16ApprovalInbox.tsx:304 |
| كشف الحضور ومسار اعتماده | app/src/pages/attendance/T16ApprovalInbox.tsx:318 |
| اعتماد | app/src/pages/attendance/T16ApprovalInbox.tsx:321 |
| اعتماد نهائي | app/src/pages/attendance/T16ApprovalInbox.tsx:321 |
| إرجاع مع سبب | app/src/pages/attendance/T16ApprovalInbox.tsx:320; app/src/pages/portal/ClientApprovalPage.tsx:253 |
| سبب الإرجاع | app/src/pages/attendance/T16ApprovalInbox.tsx:377 |
| سيعود إلى: | app/src/pages/attendance/T16ApprovalInbox.tsx:376 |
| اعتماد كشوف متعددة | app/src/pages/attendance/T16ApprovalInbox.tsx:383 |
| سجل الاعتماد عبر الدورات | app/src/pages/attendance/T16ApprovalInbox.tsx:343 |
| اعتماد الكشف | app/src/pages/portal/ClientApprovalPage.tsx:252,266 |
| سجل الاعتماد | app/src/pages/portal/ClientApprovalPage.tsx:254 |
| مسار اعتماد الكشف | app/src/pages/attendance/T04EmployeeMonth.tsx:78 |
| بانتظار التوقيع | app/src/pages/attendance/T09SignedSheet.tsx:107 |
| طباعة | app/src/pages/attendance/T09SignedSheet.tsx:196 |
| اعتماد واحد لمحطتَي | app/src/ui/ApprovalPath.tsx:111 |
| تُخطّيت | app/src/ui/ApprovalPath.tsx:98 |
| تغيّر بعد إرساله إليك | app/src/ui/ApprovalChanges.tsx:18 |
| عُدِّل بعد الإرجاع | app/src/ui/ApprovalChanges.tsx:15 |
| تغيّر بعد اكتمال الاعتماد | app/src/ui/ApprovalChanges.tsx:16 |
| أُضيف: | app/src/ui/ApprovalChanges.tsx:22 |
| أُزيل: | app/src/ui/ApprovalChanges.tsx:23 |
| طلب استرجاع رسمي (copy marked stale in Q-55) | app/src/pages/attendance/T02DailySheet.tsx:562,788 |
| الأيام المعتمدة التي ستُعاد فتحها (copy marked stale in Q-68) | app/src/pages/roster/R06Flip.tsx:407 |

The two payroll/billing blocker sentences are policy wording prescribed by plan §10/§11 and PD-656/PD-657; they are not presented as app-screen labels.

## Open questions added or narrowed

- Q-66: what role assignment/selection behavior does «اعتماد بالتناوب» implement? The flag and label exist, but no schedule or turn assignment is shown in the inspected UI/API.
- Q-67: how should an already-signed sheet with no approval instance be handled when there is no legacy migration and signing cannot be repeated? A-14 does not backfill it.
