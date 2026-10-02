# Tajwal learning coverage — canonical capability register

**Canonical — the only place capability status lives (see README.md).**

**Baseline date:** 2026-09-26  
**Source commit:** `457c7b85`  
**How it was built:** Read-only source inventories of `app/src` by two lanes (A1 and A2), curriculum extraction from the operations guide (lane B), then capability-to-lesson mapping in this register. “Real” describes client source/API-hook wiring, not deployed server behavior; runtime, authorization outcomes, production data, and deployment were not verified.

**Inventory totals:** 88 screens; 419 capabilities. Docs statuses: covered 193, partial 90, missing 136, unverified 0.

## Status legend

Use the vocabulary and rules in `README.md`; this register is the only owner of capability and screen status.

## Learner summary

- Understood: 0
- Practiced: 0
- Performed independently: 0
- Lessons completed: 0/43

**No learner completion is credited at initialisation.** Every capability starts at “not yet confirmed”, “not attempted”, and with no evidence.

## Screen register

| Screen | Arabic title | Route | Module | Built status (real / demonstration-only / partly demo) | Inventory depth (inspected / shallow) | Capabilities (count, ID range) | Lessons (phase-lesson refs or “No lesson identified”) | Screen understanding (derived: none) | Practice (derived: none) |
|---|---|---|---|---|---|---|---|---|---|
| A-1 | «العملاء والعقود التجارية» | `/admin/clients` | Administration | real | inspected | 6, CAP-A01-01–CAP-A01-06 | P1-L04 (04-register-client-and-contract.html); P1-L08 (08-work-packages-and-price-lists.html); P1-L09 (09-holiday-calendar.html) | none | none |
| A-2 | «المواقع والأقسام» | `/admin/sites` | Administration | real | inspected | 6, CAP-A02-01–CAP-A02-06 | P1-L05 (05-sites-and-departments.html); P1-L08 (08-work-packages-and-price-lists.html); P1-L10 (10-putting-it-together.html) | none | none |
| A-3 | «حزم العمل وأوامر الشراء» | `/admin/work-packages` | Administration | real | inspected | 6, CAP-A03-01–CAP-A03-06 | P1-L08 (08-work-packages-and-price-lists.html); P1-L10 (10-putting-it-together.html) | none | none |
| A-4 | «قوائم الأسعار» | `/admin/price-lists` | Administration | real | inspected | 6, CAP-A04-01–CAP-A04-06 | P1-L08 (08-work-packages-and-price-lists.html); P1-L10 (10-putting-it-together.html) | none | none |
| A-5 | «المسميات الوظيفية والدرجات» | `/admin/job-titles` | Administration | real | inspected | 5, CAP-A05-01–CAP-A05-05 | P1-L06 (06-job-titles-and-grades.html); P1-L10 (10-putting-it-together.html) | none | none |
| A-6 | «القوائم المرجعية» | `/admin/lookups` | Administration | real | inspected | 5, CAP-A06-01–CAP-A06-05 | P1-L07 (07-reference-lists.html) | none | none |
| A-7 | «أنواع الإجازات» | `/admin/leave-types` | Administration | real | inspected | 3, CAP-A07-01–CAP-A07-03 | No lesson identified | none | none |
| A-8 | «تقويم العطل الرسمية» | `/admin/holidays` | Administration | real | inspected | 6, CAP-A08-01–CAP-A08-06 | P1-L09 (09-holiday-calendar.html); P1-L10 (10-putting-it-together.html) | none | none |
| A-9 | «إصدارات مجموعات القواعد» | `/admin/rule-sets` | Administration | real | inspected | 5, CAP-A09-01–CAP-A09-05 | No lesson identified | none | none |
| A-10 | «محرّر القواعد» | `/admin/rule-editor` | Administration | real | inspected | 5, CAP-A10-01–CAP-A10-05 | No lesson identified | none | none |
| A-11 | «بروفايلات المواقع» | `/admin/site-profiles` | Administration | partly demo | inspected | 4, CAP-A11-01–CAP-A11-04 | P1-L05 (05-sites-and-departments.html) | none | none |
| A-12 | «اكتمال الإعدادات» | `/admin/completeness` | Administration | real | inspected | 4, CAP-A12-01–CAP-A12-04 | No lesson identified | none | none |
| A-13 | «المستخدمون والأدوار والصلاحيات» | `/admin/users` | Administration | real | inspected | 7, CAP-A13-01–CAP-A13-07 | P1-L03 (03-roles-and-user-accounts.html); P1-L10 (10-putting-it-together.html) | none | none |
| A-14 | «سلاسل الاعتماد» | `/admin/approval-chains` | Administration | real | inspected | 4, CAP-A14-01–CAP-A14-04 | No lesson identified | none | none |
| A-15 | «أجهزة البصمة والتسجيل» | `/admin/devices` | Administration | real | inspected | 4, CAP-A15-01–CAP-A15-04 | P2-L05 (05-devices-and-badges.html); P2-L08 (08-people-checklist.html); P4-L08 (08-device-health-and-travel-matrix.html) | none | none |
| A-16 | «التاغات (الوسوم)» | `/admin/tags` | Administration | real | inspected | 4, CAP-A16-01–CAP-A16-04 | No lesson identified | none | none |
| A-17 | «تفويضات العمل الإضافي» | `/admin/ot-authorisations` | Administration | partly demo | inspected | 5, CAP-A17-01–CAP-A17-05 | P5-L05 (05-overtime-authorisations.html) | none | none |
| A-18 | «المستخدمون الخارجيون والتفويضات» | `/admin/external-users` | Administration | real | inspected | 6, CAP-A18-01–CAP-A18-06 | P1-L03 (03-roles-and-user-accounts.html); P1-L10 (10-putting-it-together.html) | none | none |
| A-19 | «مدد الطوابير والتصعيد» | `/admin/queue-slas` | Administration | real | inspected | 4, CAP-A19-01–CAP-A19-04 | P5-L02 (02-review-queue-screen.html) | none | none |
| A-20 | «مصفوفة أزمنة التنقّل» | `/admin/travel-matrix` | Administration | real | inspected | 4, CAP-A20-01–CAP-A20-04 | P4-L08 (08-device-health-and-travel-matrix.html); P5-L03 (03-resolving-attendance-items.html) | none | none |
| E-1 | «سجل الموظفين» | `/employee/list` | Employee | real | inspected | 6, CAP-E01-01–CAP-E01-06 | P2-L03 (03-employee-file.html) | none | none |
| E-2 | «ملف الموظف» | `/employee/file` | Employee | real | inspected | 8, CAP-E02-01–CAP-E02-08 | P2-L03 (03-employee-file.html) | none | none |
| E-3 | «ربط وإدارة العقود المتعددة» | `/employee/contracts` | Employee | real | inspected | 6, CAP-E03-01–CAP-E03-06 | P2-L04 (04-employment-contract.html); P5-L05 (05-overtime-authorisations.html) | none | none |
| E-4 | «ربط معرّفات البصمة» | `/employee/id-mapping` | Employee | real | inspected | 6, CAP-E04-01–CAP-E04-06 | P2-L05 (05-devices-and-badges.html); P2-L08 (08-people-checklist.html); P5-L03 (03-resolving-attendance-items.html) | none | none |
| E-5 | «دمج السجلات المكرّرة» | `/employee/duplicates` | Employee | real | inspected | 4, CAP-E05-01–CAP-E05-04 | P2-L07 (07-duplicate-merge.html) | none | none |
| E-6 | «الحساب المالي للموظف» | `/employee/financial-account` | Employee | real | inspected | 4, CAP-E06-01–CAP-E06-04 | P2-L08 (08-people-checklist.html) | none | none |
| E-7 | «التسجيل الميداني» | `/employee/field-onboarding` | Employee | real | inspected | 6, CAP-E07-01–CAP-E07-06 | P2-L02 (02-field-onboarding.html) | none | none |
| E-8 | «كشف المباشرات (الحشد الجماعي)» | `/employee/mobilization` | Employee | real | inspected | 5, CAP-E08-01–CAP-E08-05 | P2-L06 (06-bulk-mobilisation.html) | none | none |
| E-9 | «الأرصدة الافتتاحية» | `/employee/opening-balances` | Employee | demonstration-only | inspected | 6, CAP-E09-01–CAP-E09-06 | No lesson identified | none | none |
| E-10 | «نهاية الخدمة» | `/employee/end-of-service` | Employee | real | inspected | 4, CAP-E10-01–CAP-E10-04 | No lesson identified | none | none |
| R-1 | «أنواع الشفتات» | `/roster/shift-types` | Roster | real | inspected | 4, CAP-R01-01–CAP-R01-04 | P3-L02 (02-shift-types.html) | none | none |
| R-2 | «تعريفات الدورات» | `/roster/cycles` | Roster | real | inspected | 5, CAP-R02-01–CAP-R02-05 | P3-L03 (03-cycles-and-patterns.html) | none | none |
| R-3 | «سجل الأنماط» | `/roster/patterns` | Roster | real | inspected | 4, CAP-R03-01–CAP-R03-04 | P3-L03 (03-cycles-and-patterns.html) | none | none |
| R-4 | «الخطة السنوية (الفوسفات)» | `/roster/yearly-plan` | Roster | real | inspected | 4, CAP-R04-01–CAP-R04-04 | P3-L03 (03-cycles-and-patterns.html) | none | none |
| R-5 | «خط زمن الإسنادات» | `/roster/assignments` | Roster | real | inspected | 4, CAP-R05-01–CAP-R05-04 | P3-L04 (04-assignments.html) | none | none |
| R-6 | «قلب الروستر (Flip)» | `/roster/flip` | Roster | real | inspected | 5, CAP-R06-01–CAP-R06-05 | P3-L05 (05-flip-and-transition-days.html) | none | none |
| R-7 | «عرض المطلوب» | `/roster/matloub` | Roster | real | inspected | 4, CAP-R07-01–CAP-R07-04 | P3-L06 (06-matloub-and-holidays.html) | none | none |
| R-8 | «الأشهر الخاصة» | `/roster/special-months` | Roster | real | inspected | 4, CAP-R08-01–CAP-R08-04 | P3-L07 (07-special-periods.html) | none | none |
| R-9 | «إعلان روستر العميل» | `/roster/client-declaration` | Roster | real | inspected | 5, CAP-R09-01–CAP-R09-05 | P3-L08 (08-client-declaration-and-variance.html) | none | none |
| R-10 | «فروقات الروستر» | `/roster/variance` | Roster | real | inspected | 4, CAP-R10-01–CAP-R10-04 | P3-L08 (08-client-declaration-and-variance.html) | none | none |
| R-11 | «أيام الانتقال» | `/roster/transition-days` | Roster | real | inspected | 3, CAP-R11-01–CAP-R11-03 | P3-L05 (05-flip-and-transition-days.html) | none | none |
| T-1 | «شبكة الدوام الشهرية (موظف × يوم)» | `/attendance/monthly-grid` | Attendance | partly demo | inspected | 6, CAP-T01-01–CAP-T01-06 | P4-L05 (05-weekly-and-monthly-grid.html); P5-L05 (05-overtime-authorisations.html) | none | none |
| T-2 | «كشف الدوام اليومي للقسم» | `/attendance/daily-sheet` | Attendance | real | inspected | 5, CAP-T02-01–CAP-T02-05 | P4-L04 (04-daily-sheet-and-signing.html) | none | none |
| T-3 | «كشف الدوام الأسبوعي للقسم» | `/attendance/weekly-sheet` | Attendance | real | inspected | 3, CAP-T03-01–CAP-T03-03 | P4-L05 (05-weekly-and-monthly-grid.html) | none | none |
| T-4 | «شهر الموظف الواحد» | `/attendance/employee-month` | Attendance | real | inspected | 5, CAP-T04-01–CAP-T04-05 | P4-L06 (06-employee-month-and-signed-sheet.html); P5-L05 (05-overtime-authorisations.html) | none | none |
| T-5 | «وحدة استيراد البصمة» | `/attendance/import` | Attendance | partly demo | inspected | 7, CAP-T05-01–CAP-T05-07 | P4-L02 (02-importing-punches.html) | none | none |
| T-15 | «إدارة قوالب الاستيراد» | `/attendance/import-templates` | Attendance | real | inspected | 5, CAP-T15-01–CAP-T15-05 | No lesson identified | none | none |
| T-6 | «فاحص البصمات» | `/attendance/punch-inspector` | Attendance | real | inspected | 4, CAP-T06-01–CAP-T06-04 | P4-L03 (03-punch-inspector.html) | none | none |
| T-7 | «إجراءات تحت التحقق» | `/attendance/queues` | Attendance | real | inspected | 6, CAP-T07-01–CAP-T07-06 | P2-L05 (05-devices-and-badges.html); P5-L02 (02-review-queue-screen.html); P5-L03 (03-resolving-attendance-items.html) | none | none |
| T-8 | «إدخال التعديلات والتجاوزات» | `/attendance/adjustments` | Attendance | real | inspected | 4, CAP-T08-01–CAP-T08-04 | P5-L03 (03-resolving-attendance-items.html); P5-L04 (04-adjustments.html) | none | none |
| T-9 | «الكشف اليومي الموقَّع» | `/attendance/signed-sheet` | Attendance | real | inspected | 3, CAP-T09-01–CAP-T09-03 | P4-L06 (06-employee-month-and-signed-sheet.html); P5-L05 (05-overtime-authorisations.html) | none | none |
| T-10 | «الالتقاط دون اتصال» | `/attendance/offline-capture` | Attendance | real | inspected | 5, CAP-T10-01–CAP-T10-05 | P4-L07 (07-offline-capture-and-sync.html) | none | none |
| T-11 | «حالة المزامنة والبيانات المرجعية» | `/attendance/sync-status` | Attendance | real | inspected | 6, CAP-T11-01–CAP-T11-06 | P4-L07 (07-offline-capture-and-sync.html) | none | none |
| T-12 | «صحة الأجهزة» | `/attendance/device-health` | Attendance | partly demo | inspected | 4, CAP-T12-01–CAP-T12-04 | P4-L08 (08-device-health-and-travel-matrix.html) | none | none |
| T-13 | «تعارض الروستر مع الدوام» | `/attendance/roster-mismatch` | Attendance | real | inspected | 3, CAP-T13-01–CAP-T13-03 | P4-L09 (09-roster-vs-actual.html) | none | none |
| T-14 | «الروستر مقابل الفعلي» | `/attendance/roster-vs-actual` | Attendance | real | inspected | 3, CAP-T14-01–CAP-T14-03 | P4-L09 (09-roster-vs-actual.html) | none | none |
| P-1 | «لوحة الدورة الشهرية» | `/payroll/cycle-dashboard` | Payroll | real | inspected | 4, CAP-P01-01–CAP-P01-04 | No lesson identified | none | none |
| P-2 | «تشغيل الرواتب» | `/payroll/run` | Payroll | real | inspected | 5, CAP-P02-01–CAP-P02-05 | No lesson identified | none | none |
| P-3 | «مقارنة الإصدارات» | `/payroll/version-diff` | Payroll | real | inspected | 3, CAP-P03-01–CAP-P03-03 | No lesson identified | none | none |
| P-4 | «قسيمة الراتب (السلب)» | `/payroll/payslip` | Payroll | real | inspected | 5, CAP-P04-01–CAP-P04-05 | No lesson identified | none | none |
| P-5 | «طلبات الإجازات والأرصدة» | `/payroll/leave` | Payroll | real | inspected | 5, CAP-P05-01–CAP-P05-05 | No lesson identified | none | none |
| P-6 | «السلف» | `/payroll/advances` | Payroll | real | inspected | 7, CAP-P06-01–CAP-P06-07 | No lesson identified | none | none |
| P-7 | «التسويات والفروقات» | `/payroll/settlements` | Payroll | real | inspected | 4, CAP-P07-01–CAP-P07-04 | No lesson identified | none | none |
| P-8 | «تقدير الضمان الاجتماعي» | `/payroll/social-security` | Payroll | real | inspected | 5, CAP-P08-01–CAP-P08-05 | No lesson identified | none | none |
| P-9 | «دورة التواريخ الحرة» | `/payroll/free-date-cycle` | Payroll | real | inspected | 5, CAP-P09-01–CAP-P09-05 | No lesson identified | none | none |
| P-10 | «الصرف وتعليمات الدفع» | `/payroll/disbursement` | Payroll | real | inspected | 7, CAP-P10-01–CAP-P10-07 | No lesson identified | none | none |
| P-11 | «إقفال الفترة» | `/payroll/close` | Payroll | real | inspected | 7, CAP-P11-01–CAP-P11-07 | P5-L01 (01-after-capture-map.html); P5-L05 (05-overtime-authorisations.html) | none | none |
| P-12 | «تجميع التسوية» | `/payroll/settlement-assembly` | Payroll | real | inspected | 4, CAP-P12-01–CAP-P12-04 | No lesson identified | none | none |
| P-13 | «التحويلات الداخلية» | `/payroll/transfers` | Payroll | real | inspected | 5, CAP-P13-01–CAP-P13-05 | No lesson identified | none | none |
| B-1 | «بنود الفوترة» | `/billing/lines` | Billing | real | inspected | 4, CAP-B01-01–CAP-B01-04 | P1-L01 (01-what-tajwal-does.html) | none | none |
| B-2 | «بنّاء الفواتير» | `/billing/invoice-builder` | Billing | real | inspected | 5, CAP-B02-01–CAP-B02-05 | P1-L01 (01-what-tajwal-does.html) | none | none |
| B-3 | «كتالوج البنود غير العمالية» | `/billing/non-labor` | Billing | real | inspected | 3, CAP-B03-01–CAP-B03-03 | P1-L01 (01-what-tajwal-does.html) | none | none |
| B-4 | «الربحية» | `/billing/profitability` | Billing | real | inspected | 3, CAP-B04-01–CAP-B04-03 | P1-L01 (01-what-tajwal-does.html) | none | none |
| B-5 | «كشف الفوترة حسب مصدر التصنيف» | `/billing/sheet` | Billing | real | inspected | 4, CAP-B05-01–CAP-B05-04 | P1-L01 (01-what-tajwal-does.html) | none | none |
| B-6 | «الإشعارات الدائنة وتعديل الفواتير» | `/billing/credit-notes` | Billing | real | inspected | 5, CAP-B06-01–CAP-B06-05 | P1-L01 (01-what-tajwal-does.html) | none | none |
| B-7 | «عروض الأسعار» | `/billing/quotations` | Billing | real | inspected | 5, CAP-B07-01–CAP-B07-05 | No lesson identified | none | none |
| C-1 | «بوابة العميل — الكشف اليومي» | `/portal/client-daily` | Portal and reports | real | inspected | 5, CAP-C01-01–CAP-C01-05 | No lesson identified | none | none |
| C-2 | «بوابة العميل — الكشف الشهري» | `/portal/client-monthly` | Portal and reports | real | inspected | 5, CAP-C02-01–CAP-C02-05 | No lesson identified | none | none |
| S-1 | «بوابة الموظف» | `/portal/employee` | Portal and reports | real | inspected | 5, CAP-S01-01–CAP-S01-05 | No lesson identified | none | none |
| N-1 | «مركز الإشعارات» | `/portal/notifications` | Portal and reports | real | inspected | 4, CAP-N01-01–CAP-N01-04 | P1-L02 (02-logging-in-and-navigating.html); P1-L10 (10-putting-it-together.html) | none | none |
| RP-1 | «مصمّم التقارير» | `/reports/designer` | Portal and reports | demonstration-only | inspected | 5, CAP-RP01-01–CAP-RP01-05 | P1-L01 (01-what-tajwal-does.html) | none | none |
| RP-2 | «مشغّل التقارير والتصدير» | `/reports/runner` | Portal and reports | demonstration-only | inspected | 6, CAP-RP02-01–CAP-RP02-06 | P1-L01 (01-what-tajwal-does.html) | none | none |
| RP-3 | «سجل الاستثناءات والتجاوزات» | `/reports/exceptions` | Portal and reports | demonstration-only | inspected | 3, CAP-RP03-01–CAP-RP03-03 | P1-L01 (01-what-tajwal-does.html) | none | none |
| RP-4 | «مستكشف سجل التدقيق» | `/reports/audit` | Portal and reports | partly demo | inspected | 3, CAP-RP04-01–CAP-RP04-03 | P1-L01 (01-what-tajwal-does.html) | none | none |
| HOME | «دليل شاشات النظام» | / | Home | demonstration-only | inspected | 4, CAP-HOME-01–CAP-HOME-04 | P1-L02 (02-logging-in-and-navigating.html) | none | none |
| LOGIN | «تسجيل الدخول» | AuthBoundary branch (no standalone route) | Authentication | real | inspected | 3, CAP-LOGIN-01–CAP-LOGIN-03 | P1-L02 (02-logging-in-and-navigating.html) | none | none |
| INVITE | «قبول الدعوة» | /accept-invitation | Authentication | real | inspected | 3, CAP-INVITE-01–CAP-INVITE-03 | P1-L03 (03-roles-and-user-accounts.html) | none | none |
| SHELL | «التنقّل والغلاف» | Global shell around routed pages | Shell | partly demo | inspected | 9, CAP-SHELL-01–CAP-SHELL-09 | P1-L02 (02-logging-in-and-navigating.html) | none | none |

## Capabilities

**Module: Administration**

### A-1 — «العملاء والعقود التجارية» — `/admin/clients`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A01-01 | Find clients, filter by status, and include archived clients. | «بحث»<br>«الحالة»<br>«إظهار المؤرشفين» | P1-L04 (04-register-client-and-contract.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A01-02 | Create or edit a client record. | «عميل جديد»<br>«تعديل بيانات العميل» | P1-L04 (04-register-client-and-contract.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A01-03 | Select a client and inspect its contracts and current contract state. | «العملاء والعقود»<br>«مقفل» | P1-L04 (04-register-client-and-contract.html); P1-L09 (09-holiday-calendar.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A01-04 | Create, edit, or issue a dated successor contract. | «إنشاء عقد»<br>«تعديل العقد»<br>«إصدار جديد للعقد» | P1-L04 (04-register-client-and-contract.html); P1-L08 (08-work-packages-and-price-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A01-05 | Archive or restore a client with an explicit confirmation. | «أرشفة»<br>«إلغاء الأرشفة» | P1-L04 (04-register-client-and-contract.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A01-06 | Avoid editing an already-started current contract. | «مقفل» | P1-L04 (04-register-client-and-contract.html) | covered | not yet confirmed | not attempted | — | — | — |

### A-2 — «المواقع والأقسام» — `/admin/sites`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A02-01 | Search and select a site; create a site or department. | «بحث»<br>«موقع جديد»<br>«قسم جديد» | P1-L05 (05-sites-and-departments.html); P1-L10 (10-putting-it-together.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A02-02 | Filter departments by whether they are open or closed. | «الكل»<br>«مفتوحة»<br>«مغلقة» | P1-L05 (05-sites-and-departments.html); P1-L10 (10-putting-it-together.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A02-03 | Inspect department dates and pricing, then edit an open department. | «تعديل القسم»<br>«تسعير القسم (خارج العقد الأساسي)»<br>«قائمة الأسعار الخاصة» | P1-L05 (05-sites-and-departments.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A02-04 | Close a site with a required reason. | «إغلاق الموقع» | No lesson identified | missing | not yet confirmed | not attempted | — | — | product not built — no site-close action is exposed in the inspected page |
| CAP-A02-05 | Read closed departments without changing them. | «قسم مغلق — للاطلاع فقط» | P1-L05 (05-sites-and-departments.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A02-06 | Follow the pricing hand-off for a department outside the base contract. | «راجع «قوائم الأسعار» (A-4)» | P1-L05 (05-sites-and-departments.html); P1-L08 (08-work-packages-and-price-lists.html) | covered | not yet confirmed | not attempted | — | — | — |

### A-3 — «حزم العمل وأوامر الشراء» — `/admin/work-packages`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A03-01 | Find work packages by text, client, or status. | «بحث»<br>«العميل»<br>«الحالة» | P1-L08 (08-work-packages-and-price-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A03-02 | Compare budget, consumption, remaining amount, and over-budget packages. | «إجمالي الميزانية»<br>«المستهلك»<br>«المتبقي»<br>«حزم تجاوزت الميزانية» | P1-L08 (08-work-packages-and-price-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A03-03 | Filter the package list from a client summary row. | «ملخص حسب العميل» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A03-04 | Create a package with its customer, contract, PO, dates, budget, and status. | «حزمة عمل جديدة»<br>«حفظ الحزمة» | P1-L08 (08-work-packages-and-price-lists.html); P1-L10 (10-putting-it-together.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A03-05 | Change a package’s status. | «تحديث الحالة» | P1-L08 (08-work-packages-and-price-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A03-06 | Understand that an unmeasured consumption value is not zero spend. | «لم يُقَس» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### A-4 — «قوائم الأسعار» — `/admin/price-lists`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A04-01 | Limit the price-list catalog by client and commercial contract. | «العميل»<br>«العقد التجاري» | P1-L08 (08-work-packages-and-price-lists.html); P1-L10 (10-putting-it-together.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A04-02 | Select or create a price list. | «قوائم الأسعار»<br>«قائمة جديدة» | P1-L08 (08-work-packages-and-price-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A04-03 | Add or change job-title, grade, and hourly-rate rows in the matrix. | «المسمى الفوتري»<br>«الدرجة»<br>«إضافة صف» | P1-L08 (08-work-packages-and-price-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A04-04 | Review proposed matrix changes before saving. | «مراجعة التغييرات»<br>«مراجعة تغييرات المصفوفة قبل الحفظ»<br>«تأكيد الحفظ» | P1-L08 (08-work-packages-and-price-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A04-05 | Activate a list or create a dated copy for future use. | «اعتماد القائمة»<br>«نسخ إلى قائمة جديدة بتاريخ سريان»<br>«تأكيد الاعتماد»<br>«إنشاء النسخة» | P1-L08 (08-work-packages-and-price-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A04-06 | Read an effective price list as locked and review rate-order warnings. | «قائمة سارية — غير قابلة للتعديل» | P1-L08 (08-work-packages-and-price-lists.html) | covered | not yet confirmed | not attempted | — | — | — |

### A-5 — «المسميات الوظيفية والدرجات» — `/admin/job-titles`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A05-01 | Switch between the title catalog and grade/rate matrix. | «الجدول الرئيسي»<br>«مصفوفة الدرجات والأسعار» | P1-L06 (06-job-titles-and-grades.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A05-02 | Search titles, choose the effective date for rates, and include archived entries. | «الأسعار كما في تاريخ»<br>«إظهار المؤرشفة» | P1-L06 (06-job-titles-and-grades.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-A05-03 | Add or edit a job title and maintain its grade and default rate. | «إضافة مسمى»<br>«حفظ المسمى»<br>«حفظ الدرجة»<br>«حفظ السعر» | P1-L06 (06-job-titles-and-grades.html); P1-L10 (10-putting-it-together.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A05-04 | Review dated salary-rate history and the price matrix. | «مصفوفة الدرجات والأسعار» | P1-L06 (06-job-titles-and-grades.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A05-05 | Archive or restore a title and review active-contract consequences. | «أرشفة المسمى»<br>«إلغاء أرشفة المسمى» | P1-L06 (06-job-titles-and-grades.html) | partial | not yet confirmed | not attempted | — | — | — |

### A-6 — «القوائم المرجعية» — `/admin/lookups`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A06-01 | Switch among reference-data domains. | «الجنسيات»<br>«أنواع العقود»<br>«البنوك»<br>«شركات الصرافة»<br>«أنواع البدلات والاستقطاعات»<br>«فئات التسويات»<br>«أنواع البنود غير العمالية» | P1-L07 (07-reference-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A06-02 | Show archived values or add an item in an editable domain. | «إظهار المؤرشفة»<br>«إضافة عنصر» | P1-L07 (07-reference-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A06-03 | Create or edit a lookup item. | «حفظ» | P1-L07 (07-reference-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A06-04 | Archive or restore an item, with a usage check and reason. | «أرشفة»<br>«إلغاء الأرشفة» | P1-L07 (07-reference-lists.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A06-05 | Inspect bank and exchange-house lists as read-only domains. | «البنوك»<br>«شركات الصرافة» | P1-L07 (07-reference-lists.html) | covered | not yet confirmed | not attempted | — | — | — |

### A-7 — «أنواع الإجازات» — `/admin/leave-types`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A07-01 | Review configured leave types and select one to inspect its rules. | «أنواع الإجازات» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A07-02 | Create a leave type with accrual, carryover, expiry, cap, documentation, and rest-day settings. | «نوع إجازة جديد»<br>«حفظ» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A07-03 | Maintain effective-dated entitlement tiers and their conditions. | «جدول الشرائح»<br>«حفظ»<br>«حفظ الجدول» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### A-8 — «تقويم العطل الرسمية» — `/admin/holidays`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A08-01 | Select a calendar year, filter active/archived holidays, and inspect the calendar. | «السنة»<br>«حالة الأرشفة»<br>«النشطة»<br>«المؤرشفة»<br>«الكل» | P1-L09 (09-holiday-calendar.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A08-02 | Create a calendar year or add a holiday. | «تقويم سنة جديدة»<br>«عطلة جديدة»<br>«حفظ» | P1-L09 (09-holiday-calendar.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A08-03 | Archive or restore a holiday block, or confirm/unconfirm a block. | «إلغاء الأرشفة»<br>«إلغاء التأكيد»<br>«تأكيد العطلة»<br>«أرشفة» | P1-L09 (09-holiday-calendar.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-A08-04 | Confirm selected holiday blocks or clear the selection. | «تأكيد المحدد»<br>«إلغاء التحديد» | P1-L09 (09-holiday-calendar.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A08-05 | Set whether each client recognizes a holiday. | «مصفوفة الاعتراف بالعطلة لكل عقد تجاري»<br>«معترف»<br>«غير معترف»<br>«لم يُجب العميل بعد» | P1-L09 (09-holiday-calendar.html); P1-L10 (10-putting-it-together.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A08-06 | Inspect payroll impact before changing a holiday; edits are refused when the month has paid payroll. | «تنبيه أثر»<br>«مقفلة برواتب مدفوعة» | P1-L09 (09-holiday-calendar.html) | covered | not yet confirmed | not attempted | — | — | — |

### A-9 — «إصدارات مجموعات القواعد» — `/admin/rule-sets`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A09-01 | Browse versions and inspect their status and effective range. | «إصدارات مجموعات القواعد» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A09-02 | Compare a selected version with its predecessor. | «الفرق عن السابق» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A09-03 | Run or inspect a dry-run preview for a rule set. | «التشغيل الجاف» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A09-04 | Activate a version after entering the required reason. | «تفعيل»<br>«تأكيد التفعيل» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A09-05 | Resolve the dry-run and completeness requirements before activating a draft. | «لا يمكن تفعيل مسوّدة قبل إرفاق تقرير تشغيل جاف وتقرير اكتمال بلا أخطاء لنفس النسخة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### A-10 — «محرّر القواعد» — `/admin/rule-editor`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A10-01 | Choose the rule’s target using nested conditions and groups. | «الطبقة 1 — بنّاء الاستهداف»<br>«إضافة شرط»<br>«إضافة مجموعة فرعية» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A10-02 | Set rule priority and scope level. | «الأولوية»<br>«مستوى النطاق» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A10-03 | Choose a rule type, calculation template, and its parameters. | «الطبقة 3 — القالب والمعاملات»<br>«نوع القاعدة»<br>«قالب الاحتساب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A10-04 | Save the rule changes into a draft version. | «الحفظ»<br>«حفظ» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A10-05 | Read why a non-draft version cannot be edited. | «نسخة غير قابلة للتعديل»<br>«الحقول للاطلاع فقط» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### A-11 — «بروفايلات المواقع» — `/admin/site-profiles`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A11-01 | Inspect available site profiles and their draft/active status. | «بروفايلات المواقع» | P1-L05 (05-sites-and-departments.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-A11-02 | Open profile parameters or clone a profile into a draft. | «المعاملات»<br>«استنساخ»<br>«اسم المسودة»<br>«ملاحظة (اختياري)» | P1-L05 (05-sites-and-departments.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-A11-03 | Understand that site application is not available from this screen. | «تطبيق على موقع»<br>«يتطلب جدول المواقع (site) — يتوفر في المرحلة 1» | P1-L05 (05-sites-and-departments.html) | partial | not yet confirmed | not attempted | — | — | product not built — applying a profile to a site is visibly unavailable |
| CAP-A11-04 | Follow the rule-set route for activating a profile. | «التفعيل يمر عبر تفريعه إلى مجموعة قواعد نشطة (A-9)» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### A-12 — «اكتمال الإعدادات» — `/admin/completeness`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A12-01 | Filter completeness findings by issue category. | «فجوات»<br>«التباسات»<br>«افتراضات وإعدادات ناقصة»<br>«انعكاس العلاوات» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A12-02 | Run a completeness check for the selected draft. | «تشغيل فحص الاكتمال»<br>«المسودة قيد الفحص» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A12-03 | Identify blockers and follow a finding to its configuration. | «ما الذي يحجب التفعيل؟» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A12-04 | Explicitly acknowledge a warning that does not block activation. | «إقرار صريح» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### A-13 — «المستخدمون والأدوار والصلاحيات» — `/admin/users`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A13-01 | Search users and filter by status. | «بحث»<br>«الكل» | P1-L03 (03-roles-and-user-accounts.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-A13-02 | Invite a user or generate a fresh invitation link. | «دعوة مستخدم جديد»<br>«توليد رابط دعوة جديد» | P1-L03 (03-roles-and-user-accounts.html); P1-L10 (10-putting-it-together.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A13-03 | Review users, the role-permission reference matrix, or field visibility by role. | «المستخدمون»<br>«مصفوفة الأدوار»<br>«ظهور الحقول» | P1-L03 (03-roles-and-user-accounts.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A13-04 | Change a user’s assigned roles and data scope. | «الأدوار»<br>«نطاقات البيانات» | P1-L03 (03-roles-and-user-accounts.html); P1-L10 (10-putting-it-together.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A13-05 | Set sensitive-field visibility by role and save with a reason. | «ظهور الحقول الحسّاسة حسب الدور»<br>«حفظ» | P1-L03 (03-roles-and-user-accounts.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A13-06 | Deactivate or reactivate an account with a reason. | «تعطيل»<br>«إعادة تفعيل» | P1-L03 (03-roles-and-user-accounts.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A13-07 | Understand that the role matrix is a read-only reference. | «مصفوفة الأدوار مرجع للقراءة، وليست محرِّراً» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### A-14 — «سلاسل الاعتماد» — `/admin/approval-chains`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A14-01 | Choose an approval chain and inspect its stations. | «سلسلة الاعتماد»<br>«تحرير السلسلة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A14-02 | Edit station role, approver mode, turnaround target, and escalation role. | «فرد»<br>«مزدوج»<br>«دوّار»<br>«حفظ التعديلات» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A14-03 | Enable or disable the client approval station from an effective date. | «اعتماد العميل مفعّل»<br>«تفعيل اعتماد العميل»<br>«تعطيل اعتماد العميل»<br>«سارية اعتباراً من» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A14-04 | See that the external client-representative station is skipped when client approval is off. | «ممثل العميل» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### A-15 — «أجهزة البصمة والتسجيل» — `/admin/devices`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A15-01 | Review the device register or unknown badges needing an owner. | «سجل الأجهزة»<br>«بطاقات مجهولة تحتاج مالكاً» | P2-L05 (05-devices-and-badges.html); P2-L08 (08-people-checklist.html); P4-L08 (08-device-health-and-travel-matrix.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A15-02 | Add a device and link it to a site. | «إضافة جهاز»<br>«حفظ وربط بالموقع» | P2-L05 (05-devices-and-badges.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A15-03 | Stop a device with a required reason. | «إيقاف الجهاز»<br>«تأكيد الإيقاف»<br>«سبب الإيقاف» | P2-L05 (05-devices-and-badges.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A15-04 | Continue badge assignment in the unresolved-badges screen. | «يُستكمل إسناد البطاقة من شاشة E-4 «البطاقات المجهولة»» | P2-L05 (05-devices-and-badges.html) | partial | not yet confirmed | not attempted | — | — | — |

### A-16 — «التاغات (الوسوم)» — `/admin/tags`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A16-01 | Review the tag catalog and its current member list. | «التاغات»<br>«كما في تاريخ» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A16-02 | Create a tag and choose what entity it applies to. | «تاغ جديد»<br>«اسم التاغ»<br>«ينطبق على»<br>«وصف (اختياري)» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A16-03 | Add membership for a person or other applicable entity. | «إضافة عضوية» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-A16-04 | End an existing tag membership. | «إنهاء»<br>«إنهاء عضوية» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### A-17 — «تفويضات العمل الإضافي» — `/admin/ot-authorisations`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A17-01 | Filter authorisations by site, scope, and status. | «الموقع»<br>«النطاق»<br>«الحالة»<br>«الكل» | P5-L05 (05-overtime-authorisations.html) | partial | not yet confirmed | not attempted | — | Guide accurately flags demo picker data and an empty outstanding list; mutation wiring exists but runtime persistence was not checked. | product not built — site/scope pickers use seed options; NUR is absent (Q-54) |
| CAP-A17-02 | Review the authorisation register and unauthorized overtime awaiting coverage. | «سجل التفويضات»<br>«قائمة الإضافي غير المفوَّض — بانتظار تغطية» | P5-L05 (05-overtime-authorisations.html) | partial | not yet confirmed | not attempted | — | Guide accurately flags demo picker data and an empty outstanding list; mutation wiring exists but runtime persistence was not checked. | product not built — unauthorized-overtime list is typed empty until the later detector phase (Q-54) |
| CAP-A17-03 | Create a scoped overtime authorisation with dates, cap, reason, and supporting file. | «تفويض جديد»<br>«تفويض عمل إضافي جديد»<br>«حفظ التفويض»<br>«سقف الساعات»<br>«المستند المساند (إلزامي — لا يُحفظ التفويض بدونه، PRD-INV-21)» | P5-L05 (05-overtime-authorisations.html) | partial | not yet confirmed | not attempted | — | Guide accurately flags demo picker data and an empty outstanding list; mutation wiring exists but runtime persistence was not checked. | product not built — form choices are seed-backed and omit NUR/Mahmoud (Q-54) |
| CAP-A17-04 | Revoke an authorisation while preserving it in the register. | «إلغاء التفويض»<br>«تأكيد الإلغاء» | P5-L05 (05-overtime-authorisations.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A17-05 | Understand that unauthorized overtime remains visible and normally blocks month close. | «لا سعر مضاعف بلا تفويض، ولا تفويض بلا مستند» | P5-L05 (05-overtime-authorisations.html) | covered | not yet confirmed | not attempted | — | — | — |

### A-18 — «المستخدمون الخارجيون والتفويضات» — `/admin/external-users`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A18-01 | Switch between client representatives and their delegations. | «ممثلو العميل»<br>«التفويضات» | P1-L03 (03-roles-and-user-accounts.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A18-02 | Search and filter representatives by client and status. | «بحث»<br>«الكل»<br>«مدعو»<br>«نشط»<br>«موقوف»<br>«أُنهي» | P1-L03 (03-roles-and-user-accounts.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-A18-03 | Invite a client representative and send an invitation link. | «دعوة ممثل جديد»<br>«دعوة ممثل عميل جديد»<br>«إرسال الدعوة» | P1-L03 (03-roles-and-user-accounts.html); P1-L10 (10-putting-it-together.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A18-04 | Reverify access or end representative service with a reason. | «توليد رابط دعوة جديد»<br>«إنهاء الخدمة»<br>«تأكيد إنهاء الخدمة»<br>«سبب إنهاء الخدمة» | P1-L03 (03-roles-and-user-accounts.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-A18-05 | Create and revoke a scoped delegation with a reason. | «إنشاء تفويض»<br>«تأكيد الإلغاء» | P1-L03 (03-roles-and-user-accounts.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-A18-06 | Accept the invitation, set a password, and proceed to login. | «تفعيل الحساب»<br>«كلمة المرور»<br>«تأكيد كلمة المرور»<br>«دخول» | P1-L03 (03-roles-and-user-accounts.html) | partial | not yet confirmed | not attempted | — | — | — |

### A-19 — «مدد الطوابير والتصعيد» — `/admin/queue-slas`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A19-01 | Review queue deadline, escalation, and close-blocking summaries. | «مدد الطوابير»<br>«يحجب الإقفال» | P5-L02 (02-review-queue-screen.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-A19-02 | Edit or save station turnaround and escalation settings. | «تحرير الإعدادات»<br>«حفظ الإعدادات» | P5-L02 (02-review-queue-screen.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-A19-03 | Inspect the oldest overdue items across all queues. | «أقدم العناصر المتأخرة عبر كل الطوابير» | P5-L02 (02-review-queue-screen.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-A19-04 | Open the rule-set screen for queue-type settings. | «إدارة عبر مجموعات القواعد (A-9/A-10)» | P5-L02 (02-review-queue-screen.html) | partial | not yet confirmed | not attempted | — | — | — |

### A-20 — «مصفوفة أزمنة التنقّل» — `/admin/travel-matrix`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-A20-01 | Enter minimum travel minutes between site pairs; the reverse pair updates with it. | «مصفوفة أزمنة التنقّل» | P4-L08 (08-device-health-and-travel-matrix.html) | covered | not yet confirmed | not attempted | — | A-20 matrix has API wiring, but the guide reports its prototype site universe excludes NUR (Q-50). | product not built — NUR is missing from the A-20 prototype site universe (Q-50) |
| CAP-A20-02 | Save or discard pending matrix edits. | «تجاهل التعديلات»<br>«حفظ التعديلات» | P4-L08 (08-device-health-and-travel-matrix.html) | covered | not yet confirmed | not attempted | — | A-20 matrix has API wiring, but the guide reports its prototype site universe excludes NUR (Q-50). | product not built — NUR is missing from the A-20 prototype site universe (Q-50) |
| CAP-A20-03 | Understand that the matrix informs impossibility review but does not block a punch. | «تغذّي فحص الاستحالة، ولا تحظر أي بصمة»<br>«استحالة جغرافية» | P4-L08 (08-device-health-and-travel-matrix.html) | covered | not yet confirmed | not attempted | — | A-20 matrix has API wiring, but the guide reports its prototype site universe excludes NUR (Q-50). | — |
| CAP-A20-04 | Open the review-queue flow for paired punches that may be impossible. | «إجراءات تحت التحقق» | P4-L08 (08-device-health-and-travel-matrix.html); P5-L03 (03-resolving-attendance-items.html) | partial | not yet confirmed | not attempted | — | — | — |

**Module: Employee**

### E-1 — «سجل الموظفين» — `/employee/list`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-E01-01 | Search the register by name, unified job number, or national number. | «بحث بالاسم أو الرقم الوظيفي أو الرقم الوطني…» | P2-L03 (03-employee-file.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E01-02 | Narrow the register by site, attendance type, status, and tag. | «الموقع»<br>«نوع الدوام»<br>«الحالة»<br>«التاغ» | P2-L03 (03-employee-file.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E01-03 | Inspect employee rows and the selected person's summary, including merged status and assigned sites. | «سجل الموظفين»<br>«المواقع»<br>«مدموج» | P2-L03 (03-employee-file.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E01-04 | Understand that suspended-payment filtering is not available from this register yet. | «فلتر «الموقوف صرفه» مرفوع من هذه الشاشة حتى المرحلة 5» | No lesson identified | missing | not yet confirmed | not attempted | — | — | product not built — suspended-payment filter is not available in E-1 |
| CAP-E01-05 | Open the selected employee's full file. | «فتح الملف الكامل» | P2-L03 (03-employee-file.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E01-06 | Open contract management for the selected employee when the session has the contract permission. | «إدارة العقود» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### E-2 — «ملف الموظف» — `/employee/file`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-E02-01 | Switch among the core profile, compliance, disbursement, identifiers, and documents/tags panels. | «البيانات الأساسية»<br>«الضمان والامتثال»<br>«قنوات الصرف والمالية»<br>«معرّفات الأجهزة والبصمة»<br>«الوثائق والتاغات» | P2-L03 (03-employee-file.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E02-02 | Edit the employee profile and save; payroll-impacting fields require a reason, and a server rejection is shown. | «حفظ»<br>«سبب التعديل»<br>«تعديل يؤثر على الرواتب — اذكر السبب»<br>«رفض الخادم الحفظ» | P2-L03 (03-employee-file.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-E02-03 | Review and maintain social-security enrollment/wage and fingerprint-exemption settings. | «بيانات الضمان الاجتماعي»<br>«خاضع للضمان الاجتماعي»<br>«راتب الاشتراك المعتمد (JOD)»<br>«فئة الإعفاء من البصمة»<br>«اعتماد هذا الموظف ضمن فئة «معفى من البصمة»» | P2-L03 (03-employee-file.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-E02-04 | Maintain the effective-dated approved payment channel and the corresponding bank, wallet, or exchange-house details. | «قناة الصرف المعتمدة»<br>«تاريخ سريان القناة»<br>«البنك»<br>«رقم الآيبان (IBAN)»<br>«مزود المحفظة الإلكترونية»<br>«شركة الصرافة» | P2-L03 (03-employee-file.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E02-05 | Hand off to contract management and inspect active contracts for this employee. | «العقود السارية لهذا الموظف» | P2-L03 (03-employee-file.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-E02-06 | Review device/badge identifier chains and hand off validity changes to the identifier-mapping screen. | «سلاسل الربط ومعرّفات الأجهزة»<br>«معرّف»<br>«يُحرَّر مداها من شاشة E-4» | P2-L03 (03-employee-file.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-E02-07 | Upload and download employee documents, including type and optional expiry; uploads depend on permission. | «إضافة وثيقة»<br>«اسم الوثيقة»<br>«نوع الوثيقة»<br>«تنتهي في»<br>«الملف»<br>«رفع الوثيقة»<br>«تنزيل» | P2-L03 (03-employee-file.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-E02-08 | Add or end contract-level tags; tag reads/writes are separately permission-gated. | «تاغ»<br>«إنهاء» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### E-3 — «ربط وإدارة العقود المتعددة» — `/employee/contracts`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-E03-01 | View contracts as of a chosen date and inspect their effective timeline and overlap warnings. | «كما في تاريخ»<br>«قائمة العقود المرتبطة بالموظف»<br>«المخطط الزمني للعقود»<br>«العقود المتزامنة هي الحالة الطبيعية» | P2-L04 (04-employment-contract.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E03-02 | Add an operational contract with site/department, job title, attendance type, employee wage unit, overtime eligibility, dates, and primary flag. | «إضافة عقد جديد»<br>«إضافة عقد عمل تشغيلي جديد»<br>«الموقع»<br>«القسم»<br>«المسمى الوظيفي»<br>«نوع الدوام»<br>«ريت أجر الموظف»<br>«وحدة الأجر»<br>«مؤهل للعمل الإضافي»<br>«ساري من تاريخ»<br>«تعيين كعقد أساسي» | P2-L04 (04-employment-contract.html); P5-L05 (05-overtime-authorisations.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E03-03 | Mark a contract as primary for the employee. | «تعيين هذا العقد كعقد أساسي» | P2-L04 (04-employment-contract.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E03-04 | Amend a contract by closing the old effective row and creating its successor with a reason. | «تعديل العقد بتاريخ سريان»<br>«التعديل إغلاق وخلَف، لا تحرير في مكانه»<br>«تاريخ المذكرة»<br>«أول يوم بالقيمة الجديدة (تاريخ السريان)»<br>«السبب»<br>«اعتماد التعديل» | P2-L04 (04-employment-contract.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E03-05 | End a contract at its first non-effective date with a reason rather than deleting it. | «إنهاء العقد بتاريخ»<br>«الإنهاء صفّ بتاريخ، لا حذف»<br>«تاريخ الإغلاق (أول يوم غير ساري)»<br>«السبب» | P2-L04 (04-employment-contract.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E03-06 | Understand that overlapping-contract writes are decided by the server and may be refused. | «رفض الخادم حفظ العقد»<br>«العقد المتداخل» | P2-L04 (04-employment-contract.html) | covered | not yet confirmed | not attempted | — | — | — |

### E-4 — «ربط معرّفات البصمة» — `/employee/id-mapping`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-E04-01 | Search/select a person and filter their identifier chains by site. | «الموظف»<br>«بحث برقم وظيفي أو اسم»<br>«الموقع»<br>«تصفية حسب الموقع» | P2-L05 (05-devices-and-badges.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E04-02 | Review the employee's scoped identifiers and unresolved badge sightings. | «خريطة البطاقات — المعرّفات المرتبطة بالموظف والقيمة والنوع والنطاق والصلاحية»<br>«بطاقات غير محلولة — شوهدت على جهاز ولم تُطابق أي موظف» | P2-L05 (05-devices-and-badges.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E04-03 | Manually create a badge or biometric identifier for a selected employee with device/site scope and validity dates. | «ربط بطاقة بموظف»<br>«نوع المعرّف»<br>«قيمة البطاقة أو معرّف البصمة»<br>«الجهاز»<br>«الموقع»<br>«سريان من»<br>«سريان حتى (اختياري)» | P2-L05 (05-devices-and-badges.html); P5-L03 (03-resolving-attendance-items.html) | partial | not yet confirmed | not attempted | — | Current UI has a pre-import create dialog, but Q-18 and both Phase 2/5 text still say no creation screen; confirm server behavior separately. | missing/outdated lesson — Q-18 says never-seen identifiers cannot be added, while current E-4 exposes pre-import creation |
| CAP-E04-04 | Assign an unresolved sighting to a searched employee from its first-seen date. | «إسناد إلى موظف»<br>«بحث برقم وظيفي أو اسم»<br>«سريان من» | P2-L05 (05-devices-and-badges.html); P2-L08 (08-people-checklist.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E04-05 | Mark an unresolved card as belonging to another company, with a note. | «بطاقة شركة أخرى»<br>«ملاحظة»<br>«الصفّ يبقى ولا يُستبعد» | P2-L05 (05-devices-and-badges.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E04-06 | Exclude an unresolved card with a required reason or change an existing identifier's validity end date. | «استبعاد البطاقة»<br>«السبب»<br>«تعديل فترة الصلاحية»<br>«سريان حتى» | P2-L05 (05-devices-and-badges.html) | covered | not yet confirmed | not attempted | — | — | — |

### E-5 — «دمج السجلات المكرّرة» — `/employee/duplicates`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-E05-01 | Re-scan the candidate queue and inspect its current pairs/statuses. | «إعادة فحص المكرّرات»<br>«أزواج الترشيح للدمج» | P2-L07 (07-duplicate-merge.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E05-02 | Compare both records and preview what will move, including conflicts. | «مقارنة السجلين»<br>«معاينة ما سينتقل»<br>«تعارضات يحسمها الدمج بالإغلاق لا بالحذف» | P2-L07 (07-duplicate-merge.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E05-03 | Execute an irreversible merge after choosing a survivor, documenting a reason, and acknowledging finality. | «تنفيذ الدمج»<br>«ملاحظة الدمج»<br>«رمز سبب الدمج»<br>«أؤكد أن هذا الإجراء نهائي ولا يمكن التراجع عنه»<br>«تنفيذ الدمج نهائياً» | P2-L07 (07-duplicate-merge.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E05-04 | Understand a server refusal or an already-merged pair without repeating the merge. | «رفض الخادم الدمج — لم يُنقل أي صفّ»<br>«مقفل — هذا الزوج مدموج بالفعل» | P2-L07 (07-duplicate-merge.html) | partial | not yet confirmed | not attempted | — | — | — |

### E-6 — «الحساب المالي للموظف» — `/employee/financial-account`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-E06-01 | Select an employee and inspect their current advance balance/installments. | «لم يُحدَّد موظف»<br>«الرصيد الجاري للسلفة»<br>«أقساط السلفة الحالية»<br>«خطة السلفة الحالية وجدول الأقساط» | P2-L08 (08-people-checklist.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E06-02 | Review closed advances and the employee's financial movement ledger. | «السلف القديمة (مغلقة)»<br>«كشف الحركة المالية (سجل السلف والاستقطاعات)» | P2-L08 (08-people-checklist.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E06-03 | Review leave balances by contractual year anchor. | «أرصدة الإجازات — بالمرساة التعاقدية»<br>«إجمالي أيام الإجازات المتبقية» | P2-L08 (08-people-checklist.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E06-04 | Understand that a suspended payment keeps net pay in suspense rather than disbursing it. | «حساب موقوف صرفه — الصافي محتجز في الأمانات»<br>«رصيد الأمانات (موقف)» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### E-7 — «التسجيل الميداني» — `/employee/field-onboarding`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-E07-01 | Enter the worker name, hire date, and site before capturing documents. | «ما يُسمع قبل أن يُصوَّر»<br>«الاسم الكامل»<br>«تاريخ المباشرة»<br>«الموقع» | P2-L02 (02-field-onboarding.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E07-02 | Capture document photos, request OCR suggestions, and correct the suggested fields. | «التقاط صور الوثائق»<br>«مساعدة OCR — قراءة تُعرض ولا تُقرِّر»<br>«تصحيح» | P2-L02 (02-field-onboarding.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E07-03 | Review the assembled temporary file and save/resume an unsubmitted draft. | «الملف المؤقت»<br>«مسودات لم تُرسل للاعتماد بعد»<br>«العودة إلى هذه الخطوة» | P2-L02 (02-field-onboarding.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-E07-04 | Submit the temporary file for HR approval and see the pending/approved/rejected state. | «الاعتماد»<br>«ما الذي يُرسَل»<br>«أُرسل الملف المؤقت للاعتماد»<br>«بانتظار اعتماد الموارد البشرية»<br>«اعتُمدت»<br>«رُفض الملف المؤقت» | P2-L02 (02-field-onboarding.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E07-05 | Approve a submitted file or reject it with a required reason. | «اعتماد»<br>«رفض الملف المؤقت»<br>«سبب الرفض» | P2-L02 (02-field-onboarding.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E07-06 | Understand that disconnected capture stops submission until the server is reachable. | «لا يوجد اتصال بالخادم — الإرسال متوقف» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### E-8 — «كشف المباشرات (الحشد الجماعي)» — `/employee/mobilization`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-E08-01 | Scope a mobilization batch by site, department, work package, attendance type, and default start date. | «الموقع»<br>«القسم»<br>«حزمة العمل»<br>«نوع الدوام»<br>«تاريخ المباشرة الافتراضي» | P2-L06 (06-bulk-mobilisation.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E08-02 | Paste tab-separated worker rows or add rows manually, then maintain readiness and notes. | «لصق الكشف كما هو»<br>«إدراج الصفوف»<br>«كشف المباشرات»<br>«إضافة صف»<br>«فحص طبي»<br>«تدريب سلامة»<br>«معدات» | P2-L06 (06-bulk-mobilisation.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E08-03 | Request a server preview that classifies rows as new, matched, duplicate-candidate, or invalid. | «معاينة الكشف»<br>«معاينة كشف المباشرة — قبل التثبيت»<br>«أشخاص جدد»<br>«مطابق لسجل قائم»<br>«مرشّح تكرار»<br>«غير صالح» | P2-L06 (06-bulk-mobilisation.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E08-04 | Commit exactly the previewed batch and inspect the server outcome. | «تثبيت الكشف»<br>«بصمة المعاينة» | P2-L06 (06-bulk-mobilisation.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-E08-05 | Understand that a stale preview is refused without writes; after commit, rows cannot be edited and a new batch is required. | «رُفض التثبيت — لم يُكتب شيء»<br>«مقفل — مثبّت على الخادم»<br>«بدء كشف جديد» | P2-L06 (06-bulk-mobilisation.html) | covered | not yet confirmed | not attempted | — | — | — |

### E-9 — «الأرصدة الافتتاحية» — `/employee/opening-balances`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-E09-01 | Set the as-of date for the opening-balance snapshot. | «تاريخ الأساس (as-of)» | No lesson identified | missing | not yet confirmed | not attempted | — | — | product not built — opening-balance page is demonstration-only |
| CAP-E09-02 | Review opening advance plans and filter to incomplete plans. | «خطط السلف الافتتاحية — على مستوى الخطة لا الرقم الواحد»<br>«الكل»<br>«غير مكتملة فقط» | No lesson identified | missing | not yet confirmed | not attempted | — | — | product not built — opening-balance page is demonstration-only |
| CAP-E09-03 | Review unvouchered withheld amounts and suspended-payment suspense balances. | «المحتجز غير المسنَد — «سلم لم توزع»»<br>«أمانات الموظفين الموقوفين عن الصرف» | No lesson identified | missing | not yet confirmed | not attempted | — | — | product not built — opening-balance page is demonstration-only |
| CAP-E09-04 | Inspect leave and registered insurance-wage/hire-date sample balances. | «أرصدة الإجازات حسب النوع — بمرساة السنة التعاقدية»<br>«أجر التأمين المسجَّل وتاريخ التعيين» | No lesson identified | missing | not yet confirmed | not attempted | — | — | product not built — opening-balance page is demonstration-only |
| CAP-E09-05 | Compare system totals with customer controls and drill into differences. | «المطابقة — إجمالي النظام مقابل ضبط العميل»<br>«مطابق»<br>«تحقّق مطلوب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | product not built — opening-balance page is demonstration-only |
| CAP-E09-06 | Request a reconciliation export; this implementation only flashes a readiness message. | «تقرير المطابقة — جاهز للتنزيل» | No lesson identified | missing | not yet confirmed | not attempted | — | — | product not built — opening-balance page is demonstration-only |

### E-10 — «نهاية الخدمة» — `/employee/end-of-service`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-E10-01 | Choose an employee, termination date, and termination reason for the accrual calculation. | «الموظف»<br>«تاريخ الإنهاء (وبتاريخه يُقرأ الاستحقاق)»<br>«سبب الإنهاء» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-E10-02 | Review service days, last basic wage, applied template, and the trace explaining the accrued amount. | «احتساب مدة الخدمة»<br>«مدة الخدمة المحسوبة (من تاريخ التعيين إلى تاريخ الإنهاء)»<br>«آخر أجر أساسي مسجَّل»<br>«قالب مكافأة نهاية الخدمة المطبَّق»<br>«لماذا هذا الرقم؟» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-E10-03 | Notice that disciplinary termination is flagged for legal review. | «سبب الإنهاء يستوجب مراجعة قانونية» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-E10-04 | Request the final-settlement preview and review its gross, deductions, net, and payable amount. The button caption says approve/pay, while the page renders the server's settlement preview. | «اعتماد التسوية والصرف»<br>«معاينة التسوية جاهزة»<br>«إجمالي التسوية»<br>«الاستقطاعات»<br>«الصافي قبل القطع»<br>«الصافي القابل للصرف» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

**Module: Roster**

### R-1 — «أنواع الشفتات» — `/roster/shift-types`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R01-01 | Filter shift types by site and choose whether retired types are visible. | «الموقع»<br>«إظهار المسحوبة» | P3-L02 (02-shift-types.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R01-02 | Add or edit a shift's code, Arabic name, start/end window, handover moment, site scope, and boundary-day result. | «إضافة نوع شفت»<br>«تعديل نوع الشفت»<br>«بداية النافذة»<br>«نهاية النافذة»<br>«لحظة التسليم»<br>«نطاق الموقع»<br>«ناتج يوم الحد»<br>«حفظ» | P3-L02 (02-shift-types.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R01-03 | Retire an active shift type from future use. | «سحب من الخدمة» | P3-L02 (02-shift-types.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R01-04 | Reinstate a retired shift type for new patterns. | «إعادة للخدمة»<br>«تأكيد الإعادة للخدمة» | P3-L02 (02-shift-types.html) | covered | not yet confirmed | not attempted | — | — | — |

### R-2 — «تعريفات الدورات» — `/roster/cycles`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R02-01 | Browse and select a cycle, including its scope, length, fixed/alternating status, and sequence. | «تعريفات الدورات»<br>«اختر دورة من القائمة» | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R02-02 | Create a cycle with site/department scope, length, anchor date, and cycle code/name. | «دورة جديدة»<br>«الرمز»<br>«الاسم بالعربية»<br>«الموقع»<br>«النطاق»<br>«طول الدورة»<br>«تاريخ بداية الدورة»<br>«حفظ» | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R02-03 | Edit the cycle's ordered shift/rest segments and transition-day rule. | «محرر التسلسل»<br>«الشفت»<br>«عدد الأيام»<br>«قاعدة يوم الانتقال»<br>«حفظ» | P3-L03 (03-cycles-and-patterns.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-R02-04 | Generate patterns for a selected cycle and date interval. | «توليد الأنماط من هذه الدورة»<br>«توليد»<br>«من تاريخ»<br>«إلى تاريخ»<br>«نوع الفترة»<br>«رمز النمط» | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R02-05 | Preview a cycle across a 28-day calendar and open its generated pattern registry when permitted. | «معاينة الدورة على التقويم — 28 يوماً»<br>«أنماط هذه الدورة» | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted | — | — | — |

### R-3 — «سجل الأنماط» — `/roster/patterns`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R03-01 | Filter patterns by period, site, and source cycle. | «الفترة»<br>«الموقع»<br>«الدورة»<br>«إزالة فلتر الدورة» | P3-L03 (03-cycles-and-patterns.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-R03-02 | Inspect a pattern's scope, source, effective period, work/rest totals, and day sequence. | «سجل الأنماط»<br>«الفترة الفعّالة»<br>«المنشأ»<br>«ساعات الفترة»<br>«أيام العمل»<br>«أيام الراحة»<br>«أيام حد مقسومة» | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R03-03 | Open the source cycle for a cycle-generated pattern, if the user can read cycles. | «الدورة المولِّدة»<br>«أنماط هذه الدورة» | P3-L03 (03-cycles-and-patterns.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-R03-04 | Review identical day-sequence pairs and mark a confirmed pair as a duplicate with an optional reason. | «كاشف التكرار — أنماط تتحلّل إلى نفس تسلسل الأيام»<br>«تعليم نمط كتكرار»<br>«سبب (اختياري)»<br>«تعليم» | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted | — | — | — |

### R-4 — «الخطة السنوية (الفوسفات)» — `/roster/yearly-plan`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R04-01 | Select an available annual pattern and plan start date. | «النمط»<br>«تاريخ بداية الخطة»<br>«أنماط الفوسفات المتاحة (اضغط صفاً لتحميل خطته)» | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R04-02 | Generate monthly slices for the selected 403-day plan or reset the local view. | «توليد الشرائح الشهرية»<br>«إعادة الضبط» | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R04-03 | Inspect the calculated plan totals and understand that “required” is derived, not stored. | «طول الخطة»<br>«عدد أشهر الخطة»<br>«إجمالي ساعات الخطة»<br>«أيام حد الدورة»<br>«المطلوب لا يُخزَّن أبداً» | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R04-04 | Select a month to inspect its daily slice, including partial-month edges and cycle boundaries. | «الخطة الكاملة — عرض شهري مصغّر (اضغط شهراً لعرض شريحته)»<br>«الشريحة الشهرية» | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted | — | — | — |

### R-5 — «خط زمن الإسنادات» — `/roster/assignments`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R05-01 | Search employees and filter the assignment timeline by pattern and monthly zoom. | «بحث بالاسم أو الرقم الوظيفي…»<br>«النمط»<br>«التكبير الشهري» | P3-L04 (04-assignments.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R05-02 | Create an assignment for an employee's contract from a start date using an eligible pattern. | «إسناد جديد»<br>«الموظف»<br>«تاريخ البدء»<br>«العقد»<br>«النمط»<br>«إنشاء الإسناد» | P3-L04 (04-assignments.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R05-03 | Inspect a selected dated assignment segment and its reason. | «مقطع الإسناد»<br>«سبب الإسناد» | P3-L04 (04-assignments.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R05-04 | Close/split an assignment segment at an exclusive end date; understand conflicts are decided by the server. | «إغلاق المقطع»<br>«تاريخ الإغلاق»<br>«التعارض يُحسم عند الخادم فقط» | P3-L04 (04-assignments.html) | covered | not yet confirmed | not attempted | — | — | — |

### R-6 — «قلب الروستر (Flip)» — `/roster/flip`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R06-01 | Choose whether the flip targets a whole site, department, or one person. | «نطاق التطبيق»<br>«الموقع بالكامل»<br>«قسم محدد»<br>«شخص واحد» | P3-L05 (05-flip-and-transition-days.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R06-02 | Set the effective date, new pattern, transition-day rule, and required reason. | «تاريخ السريان»<br>«النمط الجديد»<br>«قاعدة يوم الانتقال»<br>«تفصيل السبب» | P3-L05 (05-flip-and-transition-days.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R06-03 | Preview required/rostered hours, estimated pay impact, transition days, and approved days to reopen. | «معاينة الأثر»<br>«المطلوب وساعات الروستر — قبل/بعد، والأثر المالي التقديري»<br>«أيام الانتقال — الشفت الخارج والداخل»<br>«الأيام المعتمدة التي ستُعاد فتحها» | P3-L05 (05-flip-and-transition-days.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R06-04 | Return to setup or confirm the flip after reviewing the preview. | «رجوع للتعديل»<br>«تأكيد القلب» | P3-L05 (05-flip-and-transition-days.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R06-05 | Re-preview when a stale preview blocks confirmation; backdated dates are not previewable. | «معاينة جديدة»<br>«تعذّرت معاينة القلب»<br>«BackdatedFlip»<br>«PreviewStale» | P3-L05 (05-flip-and-transition-days.html) | covered | not yet confirmed | not attempted | — | — | — |

### R-7 — «عرض المطلوب» — `/roster/matloub`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R07-01 | Filter the derived hours view by month, client, site, department, and payroll/billing face. | «الشهر»<br>«العميل»<br>«الموقع»<br>«القسم»<br>«الوجه» | P3-L06 (06-matloub-and-holidays.html) | partial | not yet confirmed | not attempted | — | The guide notes a 2026-only display limit and readonly projection. | product not built — guide records 2026-only R-7 data (Q-36) |
| CAP-R07-02 | Compare required hours with roster hours and see their distinct holiday treatment. | «المطلوب»<br>«roster_hours»<br>«المطلوب لا يُخزَّن أبداً»<br>«إجمالي المطلوب»<br>«إجمالي roster_hours» | P3-L06 (06-matloub-and-holidays.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R07-03 | Drill into a person's contract and day-by-day explanation for a selected month. | «تفصيل الأيام»<br>«المطلوب (الشهر) — PH-exclusive»<br>«roster_hours (الشهر) — PH-inclusive»<br>«الفرق — عطل رسمية» | P3-L06 (06-matloub-and-holidays.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R07-04 | Clear filters and understand this is a read-only projection. | «مسح الفلاتر»<br>«هذه الشاشة للقراءة فقط بحكم البناء» | P3-L06 (06-matloub-and-holidays.html) | partial | not yet confirmed | not attempted | — | — | — |

### R-8 — «الأشهر الخاصة» — `/roster/special-months`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R08-01 | Review registered special windows, unconfirmed pattern lengths, and billing overrides. | «نوافذ خاصة مسجَّلة»<br>«نوافذ غير مؤكدة (س7)»<br>«نوافذ بتجاوز فوترة»<br>«سجل الأشهر الخاصة» | P3-L07 (07-special-periods.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R08-02 | Add or edit a special window for a site and date span. | «إضافة نافذة خاصة»<br>«اسم النافذة»<br>«من تاريخ»<br>«آخر يوم»<br>«الموقع»<br>«النمط»<br>«حفظ» | P3-L07 (07-special-periods.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R08-03 | Choose payroll adjustment mode/value and whether the window's pattern length is unconfirmed. | «وضع القيمة (وجه الرواتب)»<br>«النسبة»<br>«القيمة (ساعات)»<br>«غير مؤكد — طول نمط لم يؤكده العميل صراحةً (س7)» | P3-L07 (07-special-periods.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R08-04 | Override the customer billing face/value for the special window. | «تجاوز وجه الفوترة لهذه النافذة — بدل عقد العميل»<br>«وضع قيمة الفوترة (تجاوز)»<br>«قيمة الفوترة (تجاوز)» | P3-L07 (07-special-periods.html) | partial | not yet confirmed | not attempted | — | — | — |

### R-9 — «إعلان روستر العميل» — `/roster/client-declaration`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R09-01 | Select customer, contract, site, department, and period for the customer declaration. | «العميل»<br>«العقد»<br>«الموقع»<br>«القسم»<br>«الفترة» | P3-L08 (08-client-declaration-and-variance.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R09-02 | Enter declared shift codes/headcount rows manually or paste them from Excel. | «عدد الموظفين المعلن»<br>«إضافة صف»<br>«لصق من Excel»<br>«إضافة الصفوف الملصوقة» | P3-L08 (08-client-declaration-and-variance.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R09-03 | Preview the import and preserve previously stored codes omitted from the new batch. | «معاينة الاستيراد»<br>«رموز محفوظة لهذه الفترة لم تُذكر في هذه الدفعة — تبقى كما هي»<br>«إجمالي عدد الموظفين المعلن» | P3-L08 (08-client-declaration-and-variance.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R09-04 | Confirm the declaration import when the user has import permission. | «تأكيد الاستيراد» | P3-L08 (08-client-declaration-and-variance.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R09-05 | Map customer shift codes to internal roster patterns and identify unmapped codes. | «جدول الربط — رموز العميل ↔ الأنماط الداخلية»<br>«رموز غير مربوطة» | P3-L08 (08-client-declaration-and-variance.html) | covered | not yet confirmed | not attempted | — | — | — |

### R-10 — «فروقات الروستر» — `/roster/variance`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R10-01 | Choose customer/site/department/period and order the variance results. | «العميل»<br>«الموقع»<br>«القسم»<br>«الفترة»<br>«ترتيب حسب» | P3-L08 (08-client-declaration-and-variance.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R10-02 | Compare declared versus roster heads and hours, including under/over coverage. | «عدد الموظفين المعلن»<br>«عدد الموظفين على الروستر»<br>«فارق الساعات الصافي»<br>«نقص/فائض التغطية» | P3-L08 (08-client-declaration-and-variance.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R10-03 | Reverse the result sort direction. | «ترتيب» | P3-L08 (08-client-declaration-and-variance.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R10-04 | Understand empty or failed scopes as no data rather than invented variance. | «لا توجد فروقات لهذا النطاق في هذه الفترة»<br>«تعذّر تحميل الفروقات — لا تُعرض أي بيانات بديلة» | P3-L08 (08-client-declaration-and-variance.html) | covered | not yet confirmed | not attempted | — | — | — |

### R-11 — «أيام الانتقال» — `/roster/transition-days`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-R11-01 | Filter generated transition-day rows by month and applied rule. | «الشهر»<br>«القاعدة المطبّقة» | P3-L05 (05-flip-and-transition-days.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R11-02 | Inspect transition totals, affected employees, generating flips, and the selected row's before/after pattern and hours. | «صفوف الانتقال»<br>«الموظفون المتأثرون»<br>«عدد القلبات المولِّدة»<br>«تفاصيل الصف المحدَّد»<br>«النمط الخارج → الداخل»<br>«الانقسام» | P3-L05 (05-flip-and-transition-days.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-R11-03 | Understand that transition rows are generated and read-only. | «مولَّد تلقائياً — سجل تدقيق حد 6 الساعات» | P3-L05 (05-flip-and-transition-days.html) | covered | not yet confirmed | not attempted | — | — | — |

**Module: Attendance**

### T-1 — «شبكة الدوام الشهرية (موظف × يوم)» — `/attendance/monthly-grid`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T01-01 | Choose site, department, month, exception-only rows, and display density. | «الموقع»<br>«القسم»<br>«الشهر»<br>«الاستثناءات فقط»<br>«الكثافة» | P4-L05 (05-weekly-and-monthly-grid.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-T01-02 | Read the monthly employee-by-day grid and its totals/semantic legend. | «شبكة الدوام — موظف × يوم»<br>«إجمالي الساعات الفعلية»<br>«تنبيهات تجاوز الساعات»<br>«دليل الرموز» | P4-L05 (05-weekly-and-monthly-grid.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T01-03 | Edit a day in hours or from/to mode, record a reason/note for existing-record adjustments, and save. | «الساعات المعتمدة»<br>«من»<br>«إلى»<br>«ساعات»<br>«من–إلى»<br>«نوع التعديل»<br>«رمز السبب»<br>«ملاحظة»<br>«حفظ» | P4-L05 (05-weekly-and-monthly-grid.html); P5-L05 (05-overtime-authorisations.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T01-04 | Inspect a selected day and use “why this number?” on its classification. | «فعلي»<br>«أساسي»<br>«إضافي مفوَّض»<br>«إضافي غير مفوَّض»<br>«راحة»<br>«عطلة»<br>«لماذا هذا الرقم؟» | P4-L05 (05-weekly-and-monthly-grid.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T01-05 | Understand that a fully locked month is display-only and corrections belong to a later period. | «الشهر مقفل»<br>«الدوام للعرض فقط» | P4-L05 (05-weekly-and-monthly-grid.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-T01-06 | Request an Excel export; the implementation currently reports setup only, with no download. | «تصدير»<br>«تم إعداد ملف التصدير (ExcelJS، bidi-safe) — التنزيل الفعلي يتطلب الاتصال بالخادم» | P4-L05 (05-weekly-and-monthly-grid.html) | covered | not yet confirmed | not attempted | — | — | product not built — export action reports setup only; no download is implemented |

### T-2 — «كشف الدوام اليومي للقسم» — `/attendance/daily-sheet`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T02-01 | Select site, department, and day, with previous/next-day navigation. | «اليوم السابق»<br>«اليوم التالي»<br>«الموقع»<br>«القسم»<br>«اليوم المعروض» | P4-L04 (04-daily-sheet-and-signing.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T02-02 | Review the server-filled department/day sheet and its present/absent/exception totals. | «جدول الحضور»<br>«حالة كشف اليوم»<br>«عدد العاملين (الخادم)»<br>«غياب»<br>«استثناءات» | P4-L04 (04-daily-sheet-and-signing.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T02-03 | Accept a roster-external attendance entry or open a cell editor for an exception. | «قبول دوام خارج الروستر — قرار إيجابي»<br>«تعديل / إضافة ملاحظة» | P4-L04 (04-daily-sheet-and-signing.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T02-04 | Edit one employee's approved hours with required reason and supervisor note. | «توثيق وتعديل دوام الموظف»<br>«الساعات المعتمدة الجديدة»<br>«رمز سبب التعديل»<br>«ملاحظة المشرف التفصيلية (سجل التدقيق)»<br>«حفظ» | P4-L04 (04-daily-sheet-and-signing.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T02-05 | Sign off a ready daily sheet; a signed/locked sheet is no longer directly editable. | «اعتماد وتوقيع كشف الدوام اليومي»<br>«الكشف موقَّع»<br>«تراجع»<br>«تعذّر التوقيع» | P4-L04 (04-daily-sheet-and-signing.html) | covered | not yet confirmed | not attempted | — | — | — |

### T-3 — «كشف الدوام الأسبوعي للقسم» — `/attendance/weekly-sheet`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T03-01 | Move to the prior/next week and choose site/department. | «الأسبوع السابق»<br>«الأسبوع التالي»<br>«الموقع»<br>«القسم»<br>«الأسبوع المعروض» | P4-L05 (05-weekly-and-monthly-grid.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T03-02 | Review the department's week view of roster-filled attendance, including empty/exception rows. | «كشف الأسبوع»<br>«لا توجد صفوف»<br>«لا عقود مطابقة في هذا القسم لهذا الشهر — ولا حتى مع إيقاف «عرض الاستثناءات فقط» بالضرورة.» | P4-L05 (05-weekly-and-monthly-grid.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T03-03 | Edit one day's approved hours with reason and supervisor note. | «توثيق وتعديل دوام يوم واحد»<br>«الساعات المعتمدة الجديدة»<br>«رمز سبب التعديل»<br>«ملاحظة المشرف التفصيلية (سجل التدقيق)»<br>«حفظ» | P4-L05 (05-weekly-and-monthly-grid.html) | covered | not yet confirmed | not attempted | — | — | — |

### T-4 — «شهر الموظف الواحد» — `/attendance/employee-month`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T04-01 | Select a person, month, and display density. | «الموظف»<br>«الشهر»<br>«الكثافة» | P4-L06 (06-employee-month-and-signed-sheet.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T04-02 | Compare every contract strip with the person's daily total and identify multi-contract conflicts. | «الشرائط الشهرية — عقد بعقد + الإجمالي الشخصي»<br>«أكثر من عقد له سجل هذا اليوم» | P4-L06 (06-employee-month-and-signed-sheet.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T04-03 | Review actual/payable, required, basic, authorised/unauthorised overtime, rest, and holiday totals. | «جهاز»<br>«فعلي (مدفوع)»<br>«مطلوب»<br>«أساسي»<br>«إض. مفوَّض»<br>«إض. غ.مفوَّض»<br>«راحة»<br>«عطلة» | P4-L06 (06-employee-month-and-signed-sheet.html); P5-L05 (05-overtime-authorisations.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T04-04 | Open a day and inspect classification/source/status by contract; locked columns stay read-only. | «تفاصيل اليوم»<br>«التصنيف والتعديل لكل عقد»<br>«عمود مقفل»<br>«الحالة»<br>«الحضور» | P4-L06 (06-employee-month-and-signed-sheet.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T04-05 | Understand that classification coverage can be partial/stale and can be requested again only with classification permission. | «تفاصيل التصنيف»<br>«حالة التصنيف»<br>«صنِّف الآن»<br>«أعد التصنيف» | P4-L06 (06-employee-month-and-signed-sheet.html) | covered | not yet confirmed | not attempted | — | — | — |

### T-5 — «وحدة استيراد البصمة» — `/attendance/import`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T05-01 | Review import batches and their parsed, quarantined, warning, failed, and superseded counts. | «دفعات الاستيراد»<br>«إجمالي الصفوف المقروءة»<br>«محجوزة إجمالاً»<br>«دفعات بتحذيرات»<br>«دفعات فاشلة/مُستبدلة» | P4-L02 (02-importing-punches.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T05-02 | Upload a file using a template and identify device/site scope, then preview row/column errors. | «رفع ملف»<br>«رفع ملف بصمة جديد»<br>«القالب»<br>«الملف»<br>«الجهاز المصدر»<br>«الموقع»<br>«معاينة» | P4-L02 (02-importing-punches.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T05-03 | Confirm or cancel the import preview, with duplicate and invalid-row refusal information. | «معاينة استيراد البصمة»<br>«صالحة»<br>«غير صالحة»<br>«أعمدة غير مربوطة»<br>«لا يمكن التأكيد بعد»<br>«تأكيد وبدء الاستيراد» | P4-L02 (02-importing-punches.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T05-04 | Review report rows by quarantine, repair, and collapsed-duplicate category. | «الصفوف المحجوزة»<br>«الصفوف المُصلحة»<br>«التكرارات المطوية» | P4-L02 (02-importing-punches.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T05-05 | Rerun a batch with a required reason. | «إعادة تشغيل الدفعة»<br>«سبب إعادة التشغيل»<br>«تأكيد إعادة التشغيل» | P4-L02 (02-importing-punches.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T05-06 | Open template management, punch inspection, or resolve an unknown badge in employee identifier mapping. | «إدارة قوالب الاستيراد»<br>«فاحص البصمات»<br>«ربط البطاقة بموظف» | P4-L02 (02-importing-punches.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-T05-07 | Request a cleaning-report download; this screen currently only flashes a “ready” message. | «تنزيل تقرير التنظيف» | P4-L02 (02-importing-punches.html) | covered | not yet confirmed | not attempted | — | — | product not built — cleaning-report download only flashes a readiness message |

### T-15 — «إدارة قوالب الاستيراد» — `/attendance/import-templates`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T15-01 | Show archived templates and download a sample for a template. | «عرض القوالب المؤرشفة»<br>«تنزيل نموذج» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-T15-02 | Create a new template or edit a custom template as a new version. | «قالب جديد»<br>«قالب استيراد جديد»<br>«تعديل القالب — إصدار جديد»<br>«حفظ القالب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-T15-03 | Configure file type, CSV delimiter/header, worksheet, and date/time format. | «اسم القالب»<br>«نوع الملف»<br>«الفاصل»<br>«صف العناوين»<br>«الملف يحتوي صف عناوين»<br>«اسم الورقة أو رقمها»<br>«طريقة التاريخ والوقت»<br>«صيغة التاريخ»<br>«صيغة الوقت» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-T15-04 | Inspect a sample file's columns and map source columns and biometric status values to Tajwal fields. | «اكتشاف أعمدة العينة»<br>«الربط المرئي: عمود المصدر ← حقل تاجوال»<br>«عمود المصدر»<br>«حقل تاجوال»<br>«القيم في الملف»<br>«تُفسَّر كـ»<br>«دخول»<br>«خروج» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-T15-05 | Archive an active custom template; system templates and read-only users do not get edit/archive controls. | «أرشفة»<br>«تعديل» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### T-6 — «فاحص البصمات» — `/attendance/punch-inspector`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T06-01 | Search/select an employee and choose the punch date. | «بحث»<br>«اسم أو رقم وظيفي…»<br>«الموظف»<br>«التاريخ» | P4-L03 (03-punch-inspector.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T06-02 | Inspect the 24-hour timeline, raw punches, unresolved punches, and pairing decisions. | «الخط الزمني — 24 ساعة»<br>«البصمات الخام»<br>«البصمات غير المحسومة»<br>«قرارات الاقتران» | P4-L03 (03-punch-inspector.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T06-03 | Pair selected entry/exit punches manually with a reason and optional note. | «اقتران يدوي»<br>«بصمة الدخول»<br>«بصمة الخروج»<br>«سبب التعديل»<br>«ملاحظة»<br>«تنفيذ الاقتران اليدوي» | P4-L03 (03-punch-inspector.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T06-04 | Review the repair/audit history for the selected day. | «سجل الإصلاحات والتدقيق» | P4-L03 (03-punch-inspector.html) | covered | not yet confirmed | not attempted | — | — | — |

### T-7 — «إجراءات تحت التحقق» — `/attendance/queues`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T07-01 | Review queue totals by open, overdue, close-blocking, and unassigned counts. | «إجمالي المفتوح»<br>«متأخر عن الموعد»<br>«يحجب إقفال الشهر»<br>«غير مكلَّف» | P5-L02 (02-review-queue-screen.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T07-02 | Choose a queue type/group and filter by site, assignee, or overdue status. | «الموقع»<br>«المكلَّف»<br>«متأخر فقط»<br>«لا بنود في هذا الطابور» | P5-L02 (02-review-queue-screen.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T07-03 | Inspect a selected queue item's subject, owner, detected date, age, deadline, and resolution guidance. | «كيف يُحل هذا البند»<br>«الرقم الوظيفي»<br>«الاسم»<br>«الموقع»<br>«القسم»<br>«التاريخ»<br>«العمر»<br>«موعد الاستحقاق» | P5-L02 (02-review-queue-screen.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T07-04 | Resolve an item with a resolution choice/reference, or defer it with a reason and date. | «الإجراءات»<br>«مرجع الحل»<br>«تأجيل مع سبب»<br>«تأجيل البند مع سبب»<br>«حتى»<br>«سبب التأجيل»<br>«تأكيد التأجيل» | P5-L02 (02-review-queue-screen.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T07-05 | Escalate an item; understand that closed-period records route to later-period correction rather than direct editing. | «تصعيد»<br>«الشهر مقفل — التصحيح عبر الفروقات» | P5-L02 (02-review-queue-screen.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T07-06 | Hand off unknown badge resolution to E-4 or batch review to T-5. | «ربط معرّفات البصمة»<br>«وحدة استيراد البصمة» | P2-L05 (05-devices-and-badges.html); P5-L02 (02-review-queue-screen.html); P5-L03 (03-resolving-attendance-items.html) | partial | not yet confirmed | not attempted | — | — | — |

### T-8 — «إدخال التعديلات والتجاوزات» — `/attendance/adjustments`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T08-01 | Select site, department, and attendance period. | «الموقع»<br>«القسم»<br>«الفترة» | P5-L04 (04-adjustments.html) | partial | not yet confirmed | not attempted | — | The lesson body uses a selectable month; stale summary text elsewhere still says August-only. | missing/outdated lesson — Q-53 is resolved, but INDEX, phase index, lesson summary and authoring notes retain the August-only claim |
| CAP-T08-02 | Record a reasoned change from current to new hours/type for a selected employee/day. | «تسجيل تعديل مسبَّب»<br>«الموظف»<br>«اليوم»<br>«من (الحالي)»<br>«إلى (الجديد)»<br>«رمز السبب»<br>«نوع التعديل»<br>«ملاحظة حرة» | P5-L04 (04-adjustments.html) | partial | not yet confirmed | not attempted | — | The lesson body uses a selectable month; stale summary text elsewhere still says August-only. | missing/outdated lesson — Q-53 is resolved, but INDEX, phase index, lesson summary and authoring notes retain the August-only claim |
| CAP-T08-03 | Save an adjustment or clear the form. | «حفظ»<br>«مسح» | P5-L03 (03-resolving-attendance-items.html); P5-L04 (04-adjustments.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-T08-04 | Understand that a day with no attendance record must first be entered from T-1 or T-2. | «لا سجل لهذا اليوم»<br>«لا سجل لهذا اليوم — أدخله من T-1/T-2» | P5-L04 (04-adjustments.html) | partial | not yet confirmed | not attempted | — | — | — |

### T-9 — «الكشف اليومي الموقَّع» — `/attendance/signed-sheet`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T09-01 | Select the date and one of that day's signed sheets. | «التاريخ»<br>«الكشف»<br>«لا كشف لهذا اليوم» | P4-L06 (06-employee-month-and-signed-sheet.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T09-02 | Review the generated sheet, approval state, totals, and both signature blocks. | «حالة الاعتماد والتوقيع الثنائي»<br>«عدد العقود»<br>«عدد العاملين الحاضرين»<br>«غياب»<br>«استثناءات»<br>«مجموع الساعات (فعلي)»<br>«بانتظار التوقيع» | P4-L06 (06-employee-month-and-signed-sheet.html); P5-L05 (05-overtime-authorisations.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T09-03 | Print the signed artefact; this page does not sign or regenerate it. | «طباعة» | P4-L06 (06-employee-month-and-signed-sheet.html) | covered | not yet confirmed | not attempted | — | — | — |

### T-10 — «الالتقاط دون اتصال» — `/attendance/offline-capture`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T10-01 | Work against the device's provisioned site, day, department, and locally stored roster slice. | «موقع هذا الجهاز»<br>«اليوم»<br>«قسم اليوم»<br>«الشريحة» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T10-02 | Refresh the reference slice when online and understand missing, stale, or out-of-coverage data. | «تحديث الشريحة»<br>«لا يوجد اتصال — تُعرض الشريحة المخزَّنة على الجهاز»<br>«شريحة الروستر المخزَّنة قديمة»<br>«هذا اليوم خارج تغطية الشريحة المخزَّنة» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T10-03 | Review suggested hours, edit exceptions, and restore or zero an employee row. | «كشف الحضور»<br>«استثناءات محرَّرة»<br>«إجمالي الساعات»<br>«إدخال الساعات» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T10-04 | Sign off the day and add the entries plus sign command to the local outbox for later replay. | «توقيع وإضافة للصادر»<br>«ملاحظة على التوقيع (اختياري)»<br>«كشوف هذا الجهاز بانتظار المزامنة» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T10-05 | Understand that a stale slice still allows capture, but its suggestions are not prefilled/accepted automatically. | «شريحة الروستر المخزَّنة قديمة»<br>«لا يوجد اتصال — العمل مستمر محلياً» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |

### T-11 — «حالة المزامنة والبيانات المرجعية» — `/attendance/sync-status`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T11-01 | Choose this device's site/connectivity and replay queued commands when online. | «موقع هذا الجهاز»<br>«الاتصال»<br>«مزامنة» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T11-02 | Refresh the local reference slice and inspect its age/staleness. | «حداثة البيانات المرجعية المخزَّنة»<br>«تحديث»<br>«شريحة الروستر المخزّنة قديمة»<br>«تقترب شريحة الروستر من سقف التقادم — زامن قبل التوجه إلى الموقع» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T11-03 | Read pending outbox depth, last successful sync, and pending conflict counts. | «عمق الصادر»<br>«آخر مزامنة ناجحة»<br>«عمر شريحة الروستر»<br>«تعارضات بانتظار المراجعة» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T11-04 | Inspect queued items, recent sync attempts, and rejected receipts. | «عمق الصادر — العناصر المعلَّقة»<br>«سجل عمليات المزامنة الأخيرة» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T11-05 | Resolve an offline/server conflict by applying the offline version or keeping the server version. | «تعارضات بانتظار المراجعة — هذا الموقع»<br>«اعتماد نسخة الجهاز»<br>«إبقاء نسخة الخادم» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T11-06 | Understand that a failed replay leaves the outbox intact and can be retried online. | «تعذّرت المزامنة — الصادر بقي كما هو، أعد المحاولة حال توفر الاتصال»<br>«لا يوجد اتصال الآن» | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted | — | — | — |

### T-12 — «صحة الأجهزة» — `/attendance/device-health`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T12-01 | Filter device health by site and status; distinguish awaiting credentials, not-polled, silent, warning, and healthy states. | «الموقع»<br>«الحالة»<br>«بانتظار بيانات الدخول»<br>«لم يُسحب بعد»<br>«صامت»<br>«تحذير»<br>«سليم» | P4-L08 (08-device-health-and-travel-matrix.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T12-02 | Inspect a device's last pull, punch count, failures, skipped pulls, open alerts, and applied silence rule. | «حالة كل جهاز»<br>«آخر سحب ناجح»<br>«بصمات آخر 24 ساعة»<br>«الإخفاقات المتتالية»<br>«سحوب متخطاة منذ آخر نجاح»<br>«التنبيهات المفتوحة» | P4-L08 (08-device-health-and-travel-matrix.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T12-03 | Request an immediate pull for pull-connected devices. | «سحب الآن» | P4-L08 (08-device-health-and-travel-matrix.html) | partial | not yet confirmed | not attempted | — | P4-L08 teaches the limitation; source hook sends no request body. | product not built — bodyless pull request does not satisfy the strict trigger schema (app/src/api/devices.ts:197) |
| CAP-T12-04 | Understand that alert-rule add/save and immediate notification currently change local UI state and flash a message only. | «إضافة قاعدة»<br>«حفظ القواعد»<br>«إعلام الآن»<br>«تفعيل تنبيه الآن» | P4-L08 (08-device-health-and-travel-matrix.html) | covered | not yet confirmed | not attempted | — | P4-L08 teaches that alert-rule add/save and immediate notification are not operational. | product not built — alert-rule save/notify changes local UI state only |

### T-13 — «تعارض الروستر مع الدوام» — `/attendance/roster-mismatch`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T13-01 | Select month/site/department, tune tolerance, or return to configured tolerance. | «الشهر»<br>«الموقع»<br>«القسم»<br>«حد التسامح»<br>«العودة إلى القاعدة» | P4-L09 (09-roster-vs-actual.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T13-02 | Show only mismatches and compare assigned pattern, declared roster, and observed actual attendance. | «التعارضات فقط»<br>«المقارنة الثلاثية — النمط × الروستر المصرَّح × الفعلي»<br>«ساعات الروستر»<br>«الروستر المصرَّح»<br>«الفعلي المرصود» | P4-L09 (09-roster-vs-actual.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T13-03 | Open a mismatch in the review queue. | «فتح في الطابور» | P4-L09 (09-roster-vs-actual.html) | covered | not yet confirmed | not attempted | — | — | — |

### T-14 — «الروستر مقابل الفعلي» — `/attendance/roster-vs-actual`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-T14-01 | Compare either a whole department or one employee for a selected month and site/department. | «المستوى»<br>«الشهر»<br>«الموقع»<br>«القسم»<br>«الموظف» | P4-L09 (09-roster-vs-actual.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T14-02 | Limit the view to flagged deviations and inspect daily roster/actual/delta cells. | «الانحرافات فقط»<br>«المقارنة اليومية — الروستر × الفعلي»<br>«الانحراف» | P4-L09 (09-roster-vs-actual.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-T14-03 | Review aggregate flagged days, roster hours, actual hours, and deviations for the chosen level. | «أيام منحرفة»<br>«ساعات الروستر»<br>«الفعلي»<br>«الانحراف» | P4-L09 (09-roster-vs-actual.html) | covered | not yet confirmed | not attempted | — | — | — |

**Module: Payroll**

### P-1 — «لوحة الدورة الشهرية» — `/payroll/cycle-dashboard`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P01-01 | Filter the department/month matrix by site and optionally late-only status. | «الموقع»<br>«كل المواقع»<br>«الأقسام المتأخرة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P01-02 | Compare open, proposed-for-close, closed, and late periods across departments and months. | «مصفوفة الأقسام × الأشهر»<br>«أقسام مقفلة»<br>«مقترحة للإقفال»<br>«مفتوحة»<br>«متأخرة عن اليوم المستهدف» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P01-03 | Select a department/month cell to inspect its period and blockers. | «خلية فترة»<br>«لا عناصر حاجبة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P01-04 | Open a blocker in its attendance review queue. | «طابور المراجعة»<br>«فتح العنصر» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-2 — «تشغيل الرواتب» — `/payroll/run`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P02-01 | Choose version kind, department-month or free-date cycle/period, then start payroll calculation. | «نوع الإصدار»<br>«القسم × الشهر»<br>«الفترة»<br>«احتساب الرواتب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P02-02 | Request an exceptional run despite incomplete classification, with a reason code or note; action is separately permission-gated. | «احتساب رغم نقص التصنيف»<br>«رمز السبب»<br>«ملاحظة تجاوز نقص التصنيف» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P02-03 | Inspect run statuses, per-employee results, run counts, and halted cases. | «تشغيلات الرواتب»<br>«نتائج التشغيل — لكل موظف»<br>«كشوف محتسَبة»<br>«محجوب»<br>«قائمة الحجب — لماذا لا يُحسب النظام قيمة بدلاً منها» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P02-04 | Understand that blocked cases are surfaced rather than estimated as a payroll amount. | «قائمة الحجب — لماذا لا يُحسب النظام قيمة بدلاً منها» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P02-05 | Open an individual queue item or the classification readiness screen for correction. | «طابور المراجعة»<br>«فتح العنصر» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-3 — «مقارنة الإصدارات» — `/payroll/version-diff`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P03-01 | Choose the source and target run versions. | «من إصدار»<br>«إلى إصدار» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P03-02 | Filter changed lines by reason and compare before/after totals. | «السبب»<br>«إجمالي «قبل»»<br>«إجمالي «بعد»»<br>«إجمالي الفرق» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P03-03 | Inspect server-provided per-line differences and their reasons. | «فروق البنود — من الخادم، بالسلاسل التي أرسلها» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-4 — «قسيمة الراتب (السلب)» — `/payroll/payslip`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P04-01 | Select a person, payroll period, and available run version. | «الشخص»<br>«الفترة»<br>«الإصدار»<br>«إصدار تشغيل الرواتب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P04-02 | Switch between concurrent-contract slips and the person-level assembled slip. | «السلب المجمّع للشخص»<br>«العقد الرئيسي»<br>«عقد شقيق» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P04-03 | Understand earnings, deductions, employer/employee social-security shares, net pay, and remaining advances; ask why each line has its value. | «بنود الاستحقاق»<br>«بنود الاستقطاع»<br>«الصافي وباقي السلف»<br>«لماذا هذا الرقم؟» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P04-04 | Apply a manual line override where the slip is editable; frozen/settled/previous-version slips are read-only. | «تعديل يدوي / تجاوز على البند»<br>«القسيمة مقفلة — لا تعديل»<br>«تجاوز» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P04-05 | Open a print preview for the selected payslip. | «معاينة الطباعة»<br>«معاينة طباعة قسيمة الراتب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-5 — «طلبات الإجازات والأرصدة» — `/payroll/leave`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P05-01 | Filter leave requests by employee, as-of date, and status; inspect pending/capped/approved counts. | «الموظف»<br>«كما في»<br>«الحالة»<br>«طلبات بانتظار الموافقة»<br>«طلبات مسقوفة عند الرصيد»<br>«معتمدة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P05-02 | Create a leave request for a type/date span/contract with optional supporting document. | «طلب إجازة جديد»<br>«نوع الإجازة»<br>«من»<br>«إلى»<br>«العقد»<br>«وثيقة مساندة (اختياري)» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P05-03 | Review the applied daily leave tier and balance per employee/type. | «الشريحة المطبَّقة يومياً»<br>«الأرصدة لكل موظف حسب نوع الإجازة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P05-04 | Approve a request with required condition/document and optional note. | «اعتماد طلب إجازة»<br>«الشرط الذي تدعمه الوثيقة»<br>«ملاحظة (اختياري)»<br>«وثيقة الشرط»<br>«تأكيد» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P05-05 | Reject a request from its row. | «رفض» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-6 — «السلف» — `/payroll/advances`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P06-01 | Filter advances by status and inspect request-window open/closed state. | «نافذة الطلب»<br>«الحالة»<br>«نافذة الطلب مغلقة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P06-02 | Create an advance request for an employee and amount while the request window is open. | «طلب سلفة جديدة»<br>«الموظف»<br>«المبلغ المطلوب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P06-03 | Review a request and lower/accept the approved amount without exceeding the requested amount. | «مراجعة السلفة»<br>«المبلغ المعتمد (قابل للتخفيض فقط)»<br>«حفظ المراجعة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P06-04 | Approve the request, issue a voucher, and disburse it. | «اعتماد»<br>«سند الصرف»<br>«رقم السند»<br>«صرف» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P06-05 | Inspect the installment schedule or stage a recovery action. | «الأقساط»<br>«استرجاع السلفة»<br>«نقل المرحلة»<br>«الإجراء التالي في»<br>«حفظ» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P06-06 | Write off an advance with a reason and second approver. | «شطب السلفة»<br>«سبب الشطب»<br>«المعتمد الثاني» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P06-07 | Compare withheld installments with vouchers and inspect reconciliation gaps. | «مطابقة دفتر الأستاذ — المقتطع مقابل السندات»<br>«فجوة المطابقة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-7 — «التسويات والفروقات» — `/payroll/settlements`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P07-01 | Filter classified settlement components by employee and target period. | «الموظف»<br>«الفترة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P07-02 | Create a positive or negative settlement component with category, amount, target period, payslip, and reason. | «تسوية جديدة»<br>«الفئة»<br>«الإشارة»<br>«المبلغ»<br>«الفترة المستهدفة»<br>«قسيمة الراتب»<br>«السبب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P07-03 | Edit a classified settlement component. | «تعديل»<br>«تعديل بند تسوية»<br>«حفظ» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P07-04 | Review total and positive/negative settlement counts. | «صفوف التسويات»<br>«بنود موجبة»<br>«بنود سالبة»<br>«فئات المخالصة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-8 — «تقدير الضمان الاجتماعي» — `/payroll/social-security`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P08-01 | Filter assessments by period/site/warning and inspect coverage/warning totals. | «الفترة»<br>«الموقع»<br>«التنبيه»<br>«عمّال مقيَّمون»<br>«تنبيهات الوعاء»<br>«مشتركون»<br>«غير مشتركين» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P08-02 | Acknowledge a wage-base warning with a required reason. | «إقرار التنبيه»<br>«سبب الإقرار»<br>«تأكيد الإقرار» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P08-03 | Override the assessed base/coverage with a reason and optional note. | «تجاوز قرار التغطية»<br>«الوعاء»<br>«سبب التجاوز»<br>«أساس التغطية»<br>«ملاحظة»<br>«حفظ التجاوز» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P08-04 | Open “why this number?” to inspect the server trace. | «لماذا هذا الرقم؟»<br>«سلسلة الحساب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P08-05 | View or update effective social-security wage bounds and contribution rates. | «حدود الأجر»<br>«الحد الأعلى»<br>«الحد الأدنى»<br>«نسبة العامل»<br>«نسبة صاحب العمل»<br>«حفظ الحدود» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-9 — «دورة التواريخ الحرة» — `/payroll/free-date-cycle`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P09-01 | Select a cycle and inspect its free-date start/end, standard day hours, wage rule, and advance batch. | «اختيار دورة»<br>«إعلان الدورة»<br>«تاريخ البدء»<br>«تاريخ الانتهاء»<br>«ساعات اليوم المعيارية»<br>«قاعدة نموذج الأجر»<br>«دفعة السلف عند المباشرة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P09-02 | Create/update a cycle or close it by decision. | «حفظ»<br>«إغلاق الدورة»<br>«تُغلَق بقرار» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P09-03 | Add a participant with person/contract, work package, direction, personal daily rate, and source document reference. | «إضافة مشارك إلى الدورة»<br>«الشخص»<br>«عقد العمل»<br>«حزمة العمل»<br>«التوجيه»<br>«الأجر اليومي الشخصي»<br>«مفتاح مستند المصدر (المباشرات)» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P09-04 | Review the participant population, work packages, and calendar half-cycles for a cycle spanning months. | «الشريحة السكانية (المشاركون)»<br>«حزم العمل وأوامر الشراء»<br>«أنصاف الشهر — امتداد الدورة عبر شهرين تقويميين» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P09-05 | Review over-window alerts and the single extended settlement summary. | «تنبيهات تجاوز نافذة الدورة»<br>«تسوية واحدة ممتدة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-10 — «الصرف وتعليمات الدفع» — `/payroll/disbursement`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P10-01 | Choose a payment channel and scope for its payment instructions. | «تعليمات الدفع»<br>«نطاق الملف» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P10-02 | Edit the employee's data for the selected disbursement channel or create channel data. | «بيانات القناة»<br>«بيانات قناة الصرف»<br>«حفظ البيانات» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P10-03 | Place an instruction on hold or release held instructions; held net remains in suspense and is excluded from payment files. | «حجز تعليمة دفع («موقف»)»<br>«تأكيد الحجز»<br>«قائمة «موقف» — الموظفون المحجوز صافيهم»<br>«فك الحجز» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P10-04 | Generate a payment file for the chosen channel and scope. | «تصدير ملف الدفع»<br>«ملف مُنشأ» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P10-05 | Download/export the generated payment file or transmit it. | «تصدير (تنزيل)»<br>«إرسال» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P10-06 | Recall a generated file with a required reason. | «سبب الاستدعاء»<br>«استدعاء» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P10-07 | Understand a local channel-scheme refusal or a server validation refusal before release. | «رُفض محليًا قبل الإرسال — مخطط القناة نفسه»<br>«رفض الخادم (422)» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-11 — «إقفال الفترة» — `/payroll/close`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P11-01 | Select a department/month and inspect its close state, target day, and blocker counts. | «القسم × الشهر»<br>«حالة القسم»<br>«بنود حاجبة معلَنة»<br>«اليوم المستهدف»<br>«التأخير عن اليوم المستهدف» | P5-L01 (01-after-capture-map.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-P11-02 | Review the pre-proposal checklist and blocker queue, classified by type and owner. | «قائمة التحقق قبل الاقتراح»<br>«عناصر الطابور الحاجبة للإقفال — بالنوع ومالكها»<br>«عناصر الطابور الحاجبة — من القراءة المخصّصة» | P5-L01 (01-after-capture-map.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-P11-03 | Propose and separately approve closure; status controls prevent actions on a closed period. | «اقتراح الإقفال»<br>«اعتماد الإقفال» | P5-L05 (05-overtime-authorisations.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-P11-04 | Override an eligible blocker with a reason code or required note; understand this removes the blocker item but does not finish a halted payroll run. | «تجاوز بند حاجب»<br>«سبب التجاوز»<br>«ملاحظة التجاوز»<br>«التجاوز يُخرج البند من القائمة لكنه لا يُكمل نسخة الدفع المتوقفة» | P5-L05 (05-overtime-authorisations.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-P11-05 | Withdraw a close proposal with an audited reason. | «سحب اقتراح الإقفال»<br>«سبب السحب»<br>«تأكيد السحب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P11-06 | Reopen a closed department/month with a required reason code and optional note. | «إعادة فتح قسم مقفل»<br>«سبب إعادة الفتح»<br>«ملاحظة (اختياري)»<br>«تأكيد إعادة الفتح» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P11-07 | Hand off a payroll halt to P-2 to fix the cause and rerun. | «عالج السبب ثم أعد التشغيل في P-2» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-12 — «تجميع التسوية» — `/payroll/settlement-assembly`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P12-01 | Choose a person, period, and optional free-date cycle, then assemble the person's slips. | «الشخص»<br>«الفترة»<br>«الدورة»<br>«تجميع قسائم الشخص» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P12-02 | Inspect contributing slips/half-cycles and the one-time rounding before settlement. | «القسائم المكوِّنة (قبل القطع)»<br>«القطع الواحد»<br>«عدد مرات تطبيق القطع على هذه التسوية» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P12-03 | Review the assembled net and resulting payment instruction. | «المجموع قبل القطع (من الخادم)»<br>«تعليمة الصرف — بعد القطع»<br>«تعليمة الصرف» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P12-04 | Approve the settlement payment instruction once ready. | «اعتماد تعليمة الصرف» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### P-13 — «التحويلات الداخلية» — `/payroll/transfers`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-P13-01 | Search transfers by person/payslip and filter transfer kind/date. | «بحث بالشخص أو القسيمة»<br>«نوع الحركة»<br>«التاريخ» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P13-02 | Create a transfer with source/target payslips, kind, hours or amount, and required reason. | «تحويل داخلي جديد»<br>«نوع الحركة»<br>«قسيمة المصدر»<br>«قسيمة الهدف»<br>«عدد الساعات»<br>«السبب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P13-03 | Apply a transfer or void it with a reason. | «تطبيق»<br>«إلغاء الحركة»<br>«سبب الإلغاء» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P13-04 | Inspect the transfer's effects on both parties and the recorded decision/reason. | «أثر الحركة على الطرفين»<br>«القرار والسبب» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-P13-05 | Understand internal transfers as explicit, audited movements rather than silently clearing one payslip amount. | «لم تكن هذه حركات — كانت مسحاً» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

**Module: Billing**

### B-1 — «بنود الفوترة» — `/billing/lines`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-B01-01 | Filter billing lines by contract, period, hour class, billability, or status. | «العقد»<br>«الفترة»<br>«صنف الساعات»<br>«قابل للفوترة»<br>«الحالة»<br>«كل العقود»<br>«كل الأصناف»<br>«كل الحالات» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B01-02 | Inspect why each line was classified, priced, held, and totaled. | «مصدر البند»<br>«الصنف والكمية المصنّفة»<br>«خطوة تحديد السعر»<br>«سبب الاحتجاز»<br>«المبلغ» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B01-03 | Start billing for the selected scope and read any blockers. | «تشغيل الفوترة»<br>«لا يمكن تشغيل الفوترة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B01-04 | Mark a line billable or non-billable with a reason and save. | «قابل للفوترة»<br>«حفظ» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |

### B-2 — «بنّاء الفواتير» — `/billing/invoice-builder`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-B02-01 | Choose the client contract, work package, period, and invoice template. | «العقد»<br>«حزمة العمل»<br>«الفترة»<br>«قالب الفاتورة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B02-02 | Calculate and review the grouped invoice lines preview. | «بنود الفاتورة المجمّعة»<br>«احتساب»<br>«اختر العقد والفترة ثم احتسب المعاينة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B02-03 | Issue the invoice after checking the preview and any blockers. | «إصدار الفاتورة»<br>«تأكيد إصدار الفاتورة»<br>«تأكيد الإصدار» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B02-04 | Treat the invoice period as locked after issue. | «الفترة مقفلة بعد إصدار الفاتورة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B02-05 | Cancel a draft or request invoice supersession for another user to approve. | «إلغاء المسوّدة»<br>«تأكيد الإلغاء»<br>«طلب استبدال الفاتورة»<br>«إرسال الطلب»<br>«اعتماد الطلب»<br>«رفض الطلب» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |

### B-3 — «كتالوج البنود غير العمالية» — `/billing/non-labor`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-B03-01 | Review the non-labour item catalogue and current-period usage. | «كتالوج البنود غير العمالية»<br>«استخدام البنود في الفترة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B03-02 | Add an item with its contract price and billing details. | «بند جديد»<br>«حفظ» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B03-03 | Record item usage for a billing period. | «تسجيل استخدام»<br>«حفظ» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |

### B-4 — «الربحية» — `/billing/profitability`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-B04-01 | Choose scope type/reference and month range, then recalculate profitability. | «نوع النطاق»<br>«من شهر»<br>«إلى شهر»<br>«إعادة الاحتساب» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B04-02 | Compare revenue and cost for the selected scope. | «الربحية» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B04-03 | Review staffing coverage compliance and associated gaps. | «التزام التغطية»<br>«فجوة الشهر الخاص»<br>«فروقات الروستر»<br>«فجوة التغطية»<br>«الكلفة غير المفوترة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |

### B-5 — «كشف الفوترة حسب مصدر التصنيف» — `/billing/sheet`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-B05-01 | Review the selected period’s classification source and parameters. | «مصدر التصنيف ومعاملاته» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B05-02 | Inspect the classification parameters, regular hours, overtime bands, and date overrides. | «مصدر التصنيف ومعاملاته»<br>«الساعات الأساسية»<br>«ساعات إضافية»<br>«نوع الشريحة»<br>«المدى»<br>«التاريخ»<br>«التصنيف» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B05-03 | Inspect daily signed-sheet totals and the difference between signed and calculated time. | «تجميع الكشوف اليومية الموقّعة»<br>«الوقت الفعلي في كامل النطاق»<br>«الفرق بين الوقت الموقّع والمحسوب» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B05-04 | Open the rule trace when the current user has rule-update permission. | «فتح القاعدة في محرّر القواعد» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |

### B-6 — «الإشعارات الدائنة وتعديل الفواتير» — `/billing/credit-notes`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-B06-01 | Start an invoice correction and choose a credit note or next-period adjustment. | «بدء تصحيح جديد»<br>«إشعار دائن»<br>«تسوية الفترة التالية» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B06-02 | Review issued credit notes and available approval/issue/void actions. | «الإشعارات الدائنة»<br>«اعتماد»<br>«إصدار»<br>«إلغاء» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B06-03 | Create a credit note from an issued invoice line, with a reason and note. | «إنشاء إشعار دائن من بند فاتورة صادرة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B06-04 | Void a credit note through its confirmation flow. | «إلغاء» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |
| CAP-B06-05 | Understand that issued invoices cannot be edited directly and self-approval is disabled. | «لا تعديل مباشر على فاتورة صادرة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide reports demo/sample pages and gives no operating steps for this task. | missing/outdated lesson — Q-64 describes B-1–B-6 as demo-only; current pages use API hooks |

### B-7 — «عروض الأسعار» — `/billing/quotations`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-B07-01 | Filter quotations and open a new quotation or its details. | «عرض سعر جديد»<br>«الحالة»<br>«التفاصيل» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-B07-02 | Edit a draft using named-title/grade lines or person lines. | «إضافة بند مسمى ودرجة»<br>«إضافة بند شخص» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-B07-03 | Send, reject, accept, or supersede a quotation. | «إرسال»<br>«رفض»<br>«قبول»<br>«استبدال» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-B07-04 | Review signature evidence and representative name before accepting. | «دليل التوقيع»<br>«اسم ممثل العميل» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-B07-05 | Recognize that a sent quotation is locked against draft edits. | «تحرير» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

**Module: Portal and reports**

### C-1 — «بوابة العميل — الكشف اليومي» — `/portal/client-daily`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-C01-01 | Move between business days and review that day’s employee rows and approval status. | «اليوم السابق»<br>«اليوم التالي»<br>«حالة الاعتماد» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-C01-02 | Approve or reject an individual row; rejection requires a reason. | «اعتماد الصف»<br>«رفض — يتطلب سبباً»<br>«سبب الرفض» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-C01-03 | Approve eligible rows as a batch while flagged rows are excluded; confirm the batch with a reason. | «اعتماد»<br>«تأكيد اعتماد الدفعة»<br>«سبب الدفعة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-C01-04 | Inspect the approval history for a row. | «سجل الاعتماد» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-C01-05 | Read a department’s sheet when its chain has no client-approval station. | «كشف للقراءة فقط» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### C-2 — «بوابة العميل — الكشف الشهري» — `/portal/client-monthly`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-C02-01 | Move between months and review employee-day approval rows. | «الشهر السابق»<br>«الشهر التالي»<br>«حالة الاعتماد» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-C02-02 | Approve or reject an individual day; rejection requires a reason. | «اعتماد الصف»<br>«رفض — يتطلب سبباً»<br>«سبب الرفض» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-C02-03 | Approve eligible rows as a batch while excluding flagged rows. | «اعتماد»<br>«تأكيد اعتماد الدفعة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-C02-04 | Inspect the decision history for a row. | «سجل الاعتماد» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-C02-05 | Read a department’s sheet when no client-approval station applies. | «كشف للقراءة فقط» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### S-1 — «بوابة الموظف» — `/portal/employee`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-S01-01 | View personal profile and attendance by month. | «بياناتي»<br>«دوامي»<br>«الشهر السابق»<br>«الشهر التالي» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-S01-02 | Review a payslip and the person-level net across primary and sibling contracts. | «قسيمتي»<br>«قسيمة راتب»<br>«الصافي — العقد الرئيسي»<br>«الصافي المجمَّع» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-S01-03 | Check the current advance balance and submit a new advance request. | «رصيد سلفتي»<br>«طلب سلفة جديدة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-S01-04 | Review leave balance and submit a leave request with its date range and type. | «طلب إجازة»<br>«طلب إجازة جديد» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-S01-05 | Understand the live balance check and insufficient-balance refusal on a leave request. | «الرصيد المتاح»<br>«الرصيد غير كافٍ» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### N-1 — «مركز الإشعارات» — `/portal/notifications`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-N01-01 | Filter notifications by all, unread, or read status. | «الكل»<br>«غير مقروء»<br>«مقروء» | P1-L02 (02-logging-in-and-navigating.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-N01-02 | Mark every notification as read. | «تحديد الكل كمقروء» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-N01-03 | Open a notification and follow its linked task/screen. | «مركز الإشعارات» | P1-L02 (02-logging-in-and-navigating.html); P1-L10 (10-putting-it-together.html) | partial | not yet confirmed | not attempted | — | — | — |
| CAP-N01-04 | Understand that in-app notifications are the stated notification channel. | «الإشعارات هنا هي القناة الوحيدة لتبليغ المستخدمين» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |

### RP-1 — «مصمّم التقارير» — `/reports/designer`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-RP01-01 | Choose semantic fields and their display order. | «الحقول الدلالية» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP01-02 | Build filter conditions and groups, choosing AND/OR logic. | «المرشّحات»<br>«إضافة شرط»<br>«إضافة مجموعة شروط»<br>«و — الكل»<br>«أو — أي» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP01-03 | Configure groupings and totals, then inspect the preview. | «التجميع»<br>«الإجماليات»<br>«الإجمالي الكلي» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP01-04 | Save a named report template in the current screen session. | «حفظ كقالب»<br>«حفظ التقرير كقالب»<br>«اسم القالب»<br>«حفظ» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP01-05 | Read the warning that preview counts change when filters are active. | «شرط فعّال» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |

### RP-2 — «مشغّل التقارير والتصدير» — `/reports/runner`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-RP02-01 | Search the catalog and switch between running/exporting and schedules. | «بحث في الكتالوج…»<br>«التشغيل والتصدير»<br>«الجدولة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP02-02 | Filter a report by period, client, site, and department, then run it. | «الفترة»<br>«العميل»<br>«الموقع»<br>«القسم»<br>«تشغيل» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP02-03 | Export the displayed results as Excel or PDF. | «تصدير Excel»<br>«تصدير PDF» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP02-04 | Inspect run results/history and rerun after parameters change. | «نتائج التشغيل»<br>«سجل التشغيلات»<br>«أعد التشغيل قبل اعتماد أي رقم» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP02-05 | Create a recurring report schedule and select recipients. | «جدولة جديدة»<br>«جدولة تشغيل متكرر»<br>«إنشاء الجدولة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP02-06 | Read that scheduled runs notify in-app recipients only. | «لا اعتماد على البريد الإلكتروني» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |

### RP-3 — «سجل الاستثناءات والتجاوزات» — `/reports/exceptions`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-RP03-01 | Filter the exception register by type, reason, actor, site, or period. | «النوع»<br>«السبب»<br>«الفاعل»<br>«الموقع»<br>«الفترة»<br>«الكل» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP03-02 | Review exception rows and totals grouped by type. | «الإجماليات حسب النوع» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |
| CAP-RP03-03 | Document a reason, note, and approver for an exception. | «توثيق السبب»<br>«اعتماد السبب» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide says reporting is unavailable; no task walkthrough exists. | product not built — report page uses seed or component-local state |

### RP-4 — «مستكشف سجل التدقيق» — `/reports/audit`

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-RP04-01 | Filter audit events by actor, action, and date range. | «الفاعل»<br>«الإجراء»<br>«من»<br>«إلى»<br>«الكل» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide does not teach audit-event filtering or review. | missing/outdated lesson — P1-L01 says reporting is unavailable; audit events are API-backed |
| CAP-RP04-02 | Choose an entity type or search for a specific entity. | «موظف»<br>«عقد»<br>«يوم دوام»<br>«قسيمة»<br>«فاتورة»<br>«قاعدة» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide does not teach audit-event filtering or review. | missing/outdated lesson — P1-L01 says reporting is unavailable; audit events are API-backed |
| CAP-RP04-03 | Inspect an entity timeline and an event’s before/after values. | «فرق الحقول — قبل / بعد»<br>«بعد» | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted | — | The guide does not teach audit-event filtering or review. | missing/outdated lesson — P1-L01 says reporting is unavailable; audit events are API-backed |

**Module: Home**

### HOME — «دليل شاشات النظام» — /

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-HOME-01 | Search the screen guide by screen title, ID, or summary. | «دليل شاشات النظام»<br>«ابحث في الشاشات…» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | Home screen-card guidance is a demo, not operational data. | product not built — Home is a demonstration guide with hard-coded metrics |
| CAP-HOME-02 | Filter guide cards by device and phase. | «الكل»<br>«سطح مكتب»<br>«لمس ميداني»<br>«مزدوجة»<br>«المرحلة» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | Home screen-card guidance is a demo, not operational data. | product not built — Home is a demonstration guide with hard-coded metrics |
| CAP-HOME-03 | Open a destination by selecting its screen card, whose title comes from app/src/nav/screens.ts. | «عنوان الشاشة (titleAr)» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | Home screen-card guidance is a demo, not operational data. | product not built — Home is a demonstration guide with hard-coded metrics |
| CAP-HOME-04 | Recognize that the guide’s 81/81 demo indicator conflicts with the route registry’s 84 screens. | «حالة النموذج»<br>«81/81»<br>«بيانات تجريبية، بلا قاعدة بيانات» | P1-L02 (02-logging-in-and-navigating.html) | partial | not yet confirmed | not attempted | — | This is a demonstrator surface; its 81/81 metric and the registry count disagree. | missing/outdated lesson — P1-L02 says 82 screens; Home shows 81/81 while screens.ts has 84 entries |

**Module: Authentication**

### LOGIN — «تسجيل الدخول» — AuthBoundary branch (no standalone route)

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-LOGIN-01 | Choose an account realm and enter a username and password. | «النطاق»<br>«اسم المستخدم»<br>«كلمة المرور» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-LOGIN-02 | Submit credentials and read a failed-login message. | «دخول»<br>«تعذّر تسجيل الدخول» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-LOGIN-03 | In development builds only, sign in with a listed demo account. | «دخول كمشرف عام (تجريبي)»<br>«دخول كموارد بشرية (تجريبي)» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

### INVITE — «قبول الدعوة» — /accept-invitation

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-INVITE-01 | Refuse an invitation link without valid user/token query parameters. | «رابط غير صالح» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-INVITE-02 | Set and confirm a password that meets the minimum length, then accept the invitation. | «كلمة المرور»<br>«تأكيد كلمة المرور»<br>«تفعيل الحساب» | P1-L03 (03-roles-and-user-accounts.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-INVITE-03 | Continue to the sign-in screen after activation succeeds. | «تم تفعيل الحساب»<br>«دخول» | P1-L03 (03-roles-and-user-accounts.html) | covered | not yet confirmed | not attempted | — | — | — |

**Module: Shell**

### SHELL — «التنقّل والغلاف» — Global shell around routed pages

| ID | User task (English) | Arabic label(s) | Lesson | Docs | Understanding | Practice | Evidence / confirmation | Gaps / notes | Blocker |
|---|---|---|---|---|---|---|---|---|---|
| CAP-SHELL-01 | Navigate by module and menu group; only links allowed by the current permission set are shown. | «الإدارة والإعدادات»<br>«الموظفون والعقود»<br>«الروستر والمطلوب»<br>«الدوام والحضور»<br>«الرواتب والصرف»<br>«الفوترة والربحية»<br>«البوابات والتقارير» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-SHELL-02 | Use global screen search by Arabic title or screen ID. | «ابحث عن شاشة… (Ctrl+K)» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-SHELL-03 | Open file, operations, reports, and help menu actions, or log out. | «ملف»<br>«عمليات»<br>«تقارير»<br>«مساعدة»<br>«تسجيل الخروج» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-SHELL-04 | Open the notification center from the bell and review unread count. | «مركز الإشعارات» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-SHELL-05 | Read the current screen, phase, session, timezone, and live unread count in the status bar. | «الشاشة»<br>«المرحلة»<br>«Asia/Amman (UTC+03)» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-SHELL-06 | Recognize sidebar counters and top metrics as hard-coded sample values. | «بيانات تجريبية — واجهة عرض فقط»<br>«قواعد الرواتب النشطة: إصدار 7» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-SHELL-07 | See a permission refusal when a loaded identity lacks the route permission. | «هذه الشاشة خارج صلاحياتك الحالية»<br>«مقفل»<br>«راجع الإدارة إذا كان عملك يتطلب الوصول إلى هذه الشاشة.» | P1-L02 (02-logging-in-and-navigating.html) | covered | not yet confirmed | not attempted | — | — | — |
| CAP-SHELL-08 | Park a deep link while signed out, restore it after login, or load the cached principal during a network failure. | «دخول» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |
| CAP-SHELL-09 | Wait for a lazily loaded page under the app shell. | «...جارٍ تحميل الشاشة» | No lesson identified | missing | not yet confirmed | not attempted | — | — | — |

## Business concepts

These concepts are taught by the guide and are not standalone screen actions. Practice does not apply.

| ID | Concept | Lesson(s) | Docs | Understanding | Evidence | Notes |
|---|---|---|---|---|---|---|
| CON-01 | The operating lifecycle from commercial setup through payroll close and billing | P1-L01 (01-what-tajwal-does.html) | covered | not yet confirmed | — | The lifecycle is traced stage by stage; screen procedures are handled in later lessons. |
| CON-02 | Roles, permission boundaries, and data scope | P1-L03 (03-roles-and-user-accounts.html) | covered | not yet confirmed | — | Internal role, scope, field visibility, and account steps; external delegation is overview only. |
| CON-03 | The client-setup sequence and readiness checklist | P1-L10 (10-putting-it-together.html) | covered | not yet confirmed | — | Checklist links contract, site, package, prices, people, holiday recognition, and notification review. |
| CON-04 | Individual onboarding versus bulk entry routes | P2-L01 (01-how-a-person-enters.html) | covered | not yet confirmed | — | E-7 individual entry and E-8 bulk entry are compared, with roles and downstream hand-offs. |
| CON-05 | Effective-dated concurrent contracts and overlap rules | P2-L04 (04-employment-contract.html) | covered | not yet confirmed | — | Successor rows preserve dates; some overlap is allowed and exact duplicates are refused. |
| CON-06 | Badge identity versus employee identity; unknown sightings hand off | P2-L05 (05-devices-and-badges.html); P5-L03 (03-resolving-attendance-items.html) | partial | not yet confirmed | — | Loaded rows are taught; current E-4 pre-import creation conflicts with Q-18. |
| CON-07 | Duplicate merge transfers records and is irreversible | P2-L07 (07-duplicate-merge.html) | covered | not yet confirmed | — | Preview conflicts, choose survivor, record reason, and confirm finality. |
| CON-08 | Roster chain from shift through cycle, pattern, assignment, and required hours | P3-L01 (01-roster-concepts.html) | covered | not yet confirmed | — | The full roster chain and its dependencies are explained; screen procedures follow in later lessons. |
| CON-09 | Shift windows, handover moments, and boundary days | P3-L02 (02-shift-types.html) | covered | not yet confirmed | — | Shift type setup and boundary-day result are taught. |
| CON-10 | Cycle sequence and generation of patterns | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | — | Create ordered cycle segments, generate patterns, and inspect preview. |
| CON-11 | Assignments are effective-dated segments | P3-L04 (04-assignments.html) | covered | not yet confirmed | — | Assign a person from a start date and close/split a dated segment. |
| CON-12 | Roster flip scope, effective date, transition days, and audit | P3-L05 (05-flip-and-transition-days.html) | covered | not yet confirmed | — | Preview and confirm scope/date/rule; edge cases remain noted. |
| CON-13 | المطلوب is a derived projection distinct from roster hours | P3-L06 (06-matloub-and-holidays.html) | covered | not yet confirmed | — | The lesson distinguishes required hours and roster_hours and describes its calculation. |
| CON-14 | Holiday confirmation, customer recognition, and paid-month correction | P3-L06 (06-matloub-and-holidays.html) | partial | not yet confirmed | — | Holiday effects and confirmation are introduced; confirmation semantics remain an open question. |
| CON-15 | Special windows affect payroll and customer-billing faces | P3-L07 (07-special-periods.html) | covered | not yet confirmed | — | Special-month adjustments and billing overrides are taught. |
| CON-16 | Customer declaration is distinct from assigned roster; variance compares them | P3-L08 (08-client-declaration-and-variance.html) | covered | not yet confirmed | — | Declaration import and variance comparison are taught; loose ends are recorded. |
| CON-17 | Punches become paired attendance, then a signed and printable sheet | P4-L01 (01-attendance-concepts.html) | covered | not yet confirmed | — | End-to-end process is walked from device export to T-9 print. |
| CON-18 | Blank cells, zero, suggested hours, actual hours, and sign lock | P4-L04 (04-daily-sheet-and-signing.html) | covered | not yet confirmed | — | Daily sheet steps distinguish blank from zero, proposal from entry, and signing. |
| CON-19 | Offline outbox, manual sync, and conflict resolution | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | — | Prepare, capture, send, and resolve a server/local conflict. |
| CON-20 | Three-way comparison of roster, declaration, actual, and tolerance | P4-L09 (09-roster-vs-actual.html) | covered | not yet confirmed | — | Compare three sources, read tolerance, and choose the source needing correction. |
| CON-21 | A queue decision closes a ticket but does not itself rewrite source records | P5-L01 (01-after-capture-map.html); P5-L03 (03-resolving-attendance-items.html) | covered | not yet confirmed | — | Separate ticket resolution from attendance-data changes. |
| CON-22 | Review first, adjust the source record, then sign | P5-L01 (01-after-capture-map.html) | covered | not yet confirmed | — | The required ordering and the reason for it are taught. |
| CON-23 | Correction, BR-16 estimate, and system-only repair/allowance are distinct | P5-L04 (04-adjustments.html) | covered | not yet confirmed | — | The lesson explains these categories and the append-only correction trace. |
| CON-24 | Attendance hour buckets for basic, authorized, unauthorized, rest, and holiday work | P5-L05 (05-overtime-authorisations.html) | covered | not yet confirmed | — | The lesson reads buckets across attendance views and checks eligibility. |
| CON-25 | Overtime authorization needs scope, dates, cap, reason, and supporting document; unresolved work can block close | P5-L05 (05-overtime-authorisations.html) | covered | not yet confirmed | — | Workflow is taught, but A-17 seed selectors and empty outstanding list constrain live use. |
| CON-26 | Close blockers have separate attendance and payroll hand-offs | P5-L01 (01-after-capture-map.html) | covered | not yet confirmed | — | Attendance blockers are mapped to phase 5; payroll blockers are explicitly handed to later payroll work. |
| CON-27 | Missing exits and department-less crew require explicit hand-offs | P4-L01 (01-attendance-concepts.html); P4-L10 (10-attendance-checklist.html); P5-L03 (03-resolving-attendance-items.html); P5-L06 (06-review-checklist.html) | covered | not yet confirmed | — | The guide gives explicit owner and data hand-offs for missing punch pairs and department-less crews; the on-screen gap remains open. |

## Cross-screen workflows

| ID | Workflow | Screens in order | Capability IDs involved | Lesson(s) | Docs | Understanding | Practice |
|---|---|---|---|---|---|---|---|
| XW-01 | Invite an external client representative, accept the invitation, then sign in. | A-18 → INVITE → LOGIN | CAP-A18-03<br>CAP-A18-06<br>CAP-INVITE-02<br>CAP-INVITE-03<br>CAP-LOGIN-01 | P1-L03 (03-roles-and-user-accounts.html); P1-L02 (02-logging-in-and-navigating.html) | partial | not yet confirmed | not attempted |
| XW-02 | Clone a site profile, then activate it for a site. | A-11 → A-9 | CAP-A11-02<br>CAP-A11-04<br>CAP-A09-04 | P1-L05 (05-sites-and-departments.html) | partial | not yet confirmed | not attempted |
| XW-03 | Use the travel matrix when resolving a potentially impossible punch pair. | A-20 → T-7 | CAP-A20-01<br>CAP-A20-03<br>CAP-A20-04<br>CAP-T07-03<br>CAP-T07-04<br>CAP-T07-05 | P4-L08 (08-device-health-and-travel-matrix.html); P5-L03 (03-resolving-attendance-items.html) | partial | not yet confirmed | not attempted |
| XW-04 | Configure queue SLAs and rule settings, then inspect completeness. | A-19 → A-9/A-10 → A-12 | CAP-A19-02<br>CAP-A19-04<br>CAP-A09-04<br>CAP-A10-04<br>CAP-A12-02<br>CAP-A12-03 | P5-L02 (02-review-queue-screen.html) | partial | not yet confirmed | not attempted |
| XW-05 | Set up a job title/rate, work package, price list, and billing scope. | A-5 → A-4 → B-1/B-2 | CAP-A05-04<br>CAP-A04-03<br>CAP-B01-02<br>CAP-B01-03<br>CAP-B02-01<br>CAP-B02-03 | P1-L06 (06-job-titles-and-grades.html); P1-L08 (08-work-packages-and-price-lists.html); P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted |
| XW-06 | Set up client sites/departments and relate them to commercial contract terms. | A-2 → A-4 | CAP-A02-03<br>CAP-A02-06<br>CAP-A04-01<br>CAP-A04-03 | P1-L05 (05-sites-and-departments.html); P1-L08 (08-work-packages-and-price-lists.html) | partial | not yet confirmed | not attempted |
| XW-07 | Configure approval stations and review client daily/monthly decisions. | A-14 → C-1/C-2 | CAP-A14-03<br>CAP-C01-02<br>CAP-C01-03<br>CAP-C02-02<br>CAP-C02-03 | No lesson identified | missing | not yet confirmed | not attempted |
| XW-08 | Run a report, then review related notifications. | RP-1 → RP-2 → N-1 | CAP-RP01-04<br>CAP-RP02-02<br>CAP-RP02-03<br>CAP-RP02-05<br>CAP-N01-03 | P1-L01 (01-what-tajwal-does.html); P1-L02 (02-logging-in-and-navigating.html) | partial | not yet confirmed | not attempted |
| XW-09 | Open a notification destination from the navigation shell. | N-1 → linked destination | CAP-N01-03<br>CAP-SHELL-04 | P1-L02 (02-logging-in-and-navigating.html); P1-L10 (10-putting-it-together.html) | partial | not yet confirmed | not attempted |
| XW-10 | Register a device and resolve an employee badge identifier. | A-15 → E-4 | CAP-A15-03<br>CAP-A15-04<br>CAP-E04-04 | P2-L05 (05-devices-and-badges.html) | covered | not yet confirmed | not attempted |
| XW-11 | Build an invoice, then issue a correction or credit note. | B-2 → B-6 | CAP-B02-04<br>CAP-B02-05<br>CAP-B06-01<br>CAP-B06-03 | P1-L01 (01-what-tajwal-does.html) | partial | not yet confirmed | not attempted |
| XW-12 | Set queue timing and then inspect the review queue. | A-19 → T-7 | CAP-A19-01<br>CAP-A19-03<br>CAP-T07-02<br>CAP-T07-03 | P5-L02 (02-review-queue-screen.html) | partial | not yet confirmed | not attempted |
| XW-13 | Set a holiday calendar and review its effect on required hours and period close. | A-8 → P-7/P-11 | CAP-A08-06<br>CAP-P07-02<br>CAP-P11-04<br>CAP-P11-06 | P1-L09 (09-holiday-calendar.html); P3-L06 (06-matloub-and-holidays.html); P5-L05 (05-overtime-authorisations.html) | partial | not yet confirmed | not attempted |
| XW-14 | Review overtime authorization and related close blockers. | A-17 → P-11 | CAP-A17-02<br>CAP-A17-03<br>CAP-A17-05<br>CAP-P11-04 | P5-L05 (05-overtime-authorisations.html) | partial | not yet confirmed | not attempted |
| XW-15 | Find an employee, open the file, and manage their contracts. | E-1 → E-2 → E-3 | CAP-E01-05<br>CAP-E02-01<br>CAP-E02-05<br>CAP-E03-01 | P2-L03 (03-employee-file.html); P2-L04 (04-employment-contract.html) | covered | not yet confirmed | not attempted |
| XW-16 | Resolve an imported unknown badge or route the review item to the right screen. | T-5 → E-4 → T-5; T-7 → E-4 or T-5 | CAP-T05-02<br>CAP-T05-03<br>CAP-T05-06<br>CAP-E04-02<br>CAP-E04-04<br>CAP-E04-05<br>CAP-T07-06 | P4-L02 (02-importing-punches.html); P2-L05 (05-devices-and-badges.html); P5-L03 (03-resolving-attendance-items.html) | partial | not yet confirmed | not attempted |
| XW-17 | Generate patterns from a cycle, inspect them, then return to the cycle. | R-2 → R-3 → R-2 | CAP-R02-04<br>CAP-R02-05<br>CAP-R03-03 | P3-L03 (03-cycles-and-patterns.html) | covered | not yet confirmed | not attempted |
| XW-18 | Capture/sign a day offline, sync it, then resolve conflicts. | T-10 → T-11 | CAP-T10-04<br>CAP-T11-01<br>CAP-T11-05 | P4-L07 (07-offline-capture-and-sync.html) | covered | not yet confirmed | not attempted |
| XW-19 | Open a roster mismatch in the review queue and resolve the related item. | T-13 → T-7 | CAP-T13-03<br>CAP-T07-04 | P4-L09 (09-roster-vs-actual.html); P5-L03 (03-resolving-attendance-items.html) | covered | not yet confirmed | not attempted |
| XW-20 | Sign an online daily sheet and view/print it later. | T-2 → T-9 | CAP-T02-05<br>CAP-T09-01<br>CAP-T09-03 | P4-L04 (04-daily-sheet-and-signing.html); P4-L06 (06-employee-month-and-signed-sheet.html) | covered | not yet confirmed | not attempted |
| XW-21 | Open a payroll close blocker in the attendance review queue. | P-1 → T-7 | CAP-P01-04<br>CAP-T07-03<br>CAP-T07-04 | P5-L01 (01-after-capture-map.html); P5-L02 (02-review-queue-screen.html) | partial | not yet confirmed | not attempted |
| XW-22 | Resolve a payroll halt or close blocker, then rerun the payroll process. | P-2 ↔ T-7; P-11 → P-2 | CAP-P02-03<br>CAP-P02-05<br>CAP-P11-07 | P5-L01 (01-after-capture-map.html); P5-L05 (05-overtime-authorisations.html) | partial | not yet confirmed | not attempted |
| XW-23 | Assemble a free-date settlement and use the resulting payment instruction. | P-9/P-4 → P-12 → P-10 | CAP-P09-04<br>CAP-P04-02<br>CAP-P12-01<br>CAP-P12-03<br>CAP-P12-04<br>CAP-P10-01<br>CAP-P10-04 | No lesson identified | missing | not yet confirmed | not attempted |

## Documentation vs product contradictions

Five source-level contradictions were confirmed. The A-17 Q-54 candidate was checked: the site/employee/work-package selectors are seed-backed and the unauthorized-overtime list is typed empty in the current implementation, matching the guide’s demo-list/empty-list warning. The A-17 create/revoke mutations are API-wired, but this does not establish runtime persistence. The Home demonstration-only status also matches the guide; the count differs. “Confirmed” here means the cited guide and client source disagree; it does not verify deployed server behavior.

| # | Where the guide says | What the code shows (path:line) | Affected IDs | Status (confirmed / uncertain) |
|---|---|---|---|---|
| 1 | Guide says billing B-1–B-6 are demo/sample screens and not operational (phase-01/01-what-tajwal-does.html:60,83; Q-64). | API hooks are wired for B-1 through B-6: app/src/pages/billing/B01BillingLines.tsx:109-134; B02InvoiceBuilder.tsx:127-149; B03NonLabor.tsx:96-123; B04Profitability.tsx:408-409; B05BillingSheet.tsx:152-153; B06CreditNotes.tsx:107-118. | CAP-B01-01<br>CAP-B01-02<br>CAP-B01-03<br>CAP-B01-04<br>CAP-B02-01<br>CAP-B02-02<br>CAP-B02-03<br>CAP-B02-04<br>CAP-B02-05<br>CAP-B03-01<br>CAP-B03-02<br>CAP-B03-03<br>CAP-B04-01<br>CAP-B04-02<br>CAP-B04-03<br>CAP-B05-01<br>CAP-B05-02<br>CAP-B05-03<br>CAP-B05-04<br>CAP-B06-01<br>CAP-B06-02<br>CAP-B06-03<br>CAP-B06-04<br>CAP-B06-05 | confirmed |
| 2 | Guide says reporting is unavailable, including the Audit Explorer (phase-01/01-what-tajwal-does.html:84). | RP-4 loads audit events through an API hook: app/src/pages/portal/RP4AuditExplorer.tsx:131,150; its entity selector remains seed-backed. | CAP-RP04-01<br>CAP-RP04-02<br>CAP-RP04-03 | confirmed |
| 3 | Guide says Home displays 82 screens (phase-01/02-logging-in-and-navigating.html:53). | Home says 81/81 at app/src/pages/Home.tsx:36,79-80; the registry contains 84 entries at app/src/nav/screens.ts:68-163. | CAP-HOME-04 | confirmed |
| 4 | Phase 2 says E-4 cannot add a never-seen badge from the screen and directs the learner to a question/system hand-off (phase-02/05-devices-and-badges.html:52,79,131,171; Q-18). | E-4 exposes «ربط بطاقة بموظف قبل الاستيراد» and POST /persons/{id}/identifiers: app/src/pages/employee/E04IdMapping.tsx:675-716; current guide text also repeats the restriction at lines 100,131. | CAP-E04-03<br>CON-06 | confirmed |
| 5 | INDEX, phase-05 index and the lesson summary still say T-8 reaches only August even though Q-53 is resolved (INDEX.md:80; phase-05/index.html:36; phase-05/04-adjustments.html:17; phase-05/NOTES.md:20,64,139,225; docs/operations-guide/PROGRESS.md:307,319,329). | T-8 uses the remembered/selectable period and MonthPicker: app/src/pages/attendance/T08Adjustments.tsx:89,252; Q-53 is resolved in OPEN_QUESTIONS.md:58. | CAP-T08-01<br>CAP-T08-02<br>CAP-T08-03<br>CAP-T08-04 | confirmed |

## Unrouted / hidden functionality

- **Hidden route:** E-2 «ملف الموظف» is a real `/employee/file` route with `hideFromNav: true`; `navTree()` omits it, while the app still maps it as a route. It opens in a selected-person context (`app/src/nav/screens.ts:39-43,90-93,168-181`; `app/src/App.tsx:12-13`).
- **Surfaces outside `screens.ts`:** Home `/` is an App route; Login and invitation acceptance are branches inside `AuthBoundary`, with the invitation path `/accept-invitation` (`app/src/App.tsx:11-15`; `app/src/api/AuthBoundary.tsx:82-122`; `app/src/lib/invitation-link.ts:16`).
- **Embedded helpers, not routes:** A-18 Delegations; A-13 GrantsEditor; A-10 ConditionBuilder and ParamsForm; E-2 PersonTags; E-3 contract logic; R-8 help; R-9 declaration editor/parser; T-1 paste-confirm and attendance logic; T-7 queue payload panels; attendance classification coverage; P-4 Overrides. They render within parent screens (`app/src/pages/...`).
- **Permission-hidden navigation/actions:** Sidebar links require screen permissions; additional gates hide contract links, tag/document actions, E-7 approval controls, E-4 reprocessing links, roster hand-offs/import, T-5 links, and P-2/P-11 override actions. A permission code in `screens.ts` does not identify the role that receives it; role-to-permission assignments were not inventoried (`app/src/shell/Sidebar.tsx:23-50`; A2 report permission-hidden-actions list).
- **Shell shortcuts/actions:** Topbar includes employee lookup (F3), attendance (F2), save (Ctrl+S), global screen search (Ctrl+K), opening balances, menus, and logout; these are not routes (`app/src/shell/TopBar.tsx:8-36,45-89,109-145`).
- **PWA internals:** PWA registration, storage, reference slices, outbox and replay are not standalone routes; T-10/T-11 expose the user-facing surfaces (`app/src/main.tsx:21-35`; `app/src/pwa/*`).

## Uninspected or unknown areas

- The route inventory contains 88 screens and reports rate every top-level screen `inspected`; no screen is marked `shallow`. “Inspected” is limited to the source surfaces described by A1/A2, not a runtime test.
- A1 did not exhaustively trace helper internals outside the cited admin/report components, including E-2 person tags, E-3 contract logic, R-8 help, R-9 declaration editor/parser, T-1 paste confirmation, attendance queue payloads, and P-4 override editor.
- A2 did not exhaustively trace T-7 queue payload panels, the R-9 parser/P-4 override helpers, shared attendance helpers, or PWA implementation details. Other-lane screen internals and permission-hidden actions were outside its scope.
- Runtime backend behavior, API authorization outcomes, contract/schema behavior beyond the cited hooks, production data, deployment state, and browser/device behavior remain unverified. The inventory did not run tests or builds.
- The guide roadmap names Phases 06–11, but their lesson/index pages do not exist at this baseline. Planned scope:

  - **Phase 06:** A-14 approval stations; C-1/C-2 client accept/reject; A-19 queue SLAs; N-1 notification kinds; A-18 client representatives and delegations in depth.
  - **Phase 07:** Payroll dashboard/runs/version comparison/payslips/leave/advances/social security/settlements/transfers/disbursement (P-1…P-13), E-10 end of service, and E-9 opening balances.
  - **Phase 08:** P-11 period close, close proposal/approval, eligible blocker overrides, and reopening.
  - **Phase 09:** Free-date and shutdown cycles, large-scale mobilisation, and the «على راتبه» transfer; the guide assigns no separate screen ID to these items.
  - **Phase 10:** S-1 employee self-service and A-18 delegations in depth.
  - **Phase 11:** A-9…A-12 rules/rule sets/site profiles/completeness and A-16 tags.

**Coverage is NOT complete while this list is non-empty.**
