# Tajwal Operations Guide — Master Index

Statuses: Not discovered · Discovered · Researching · Documented · Verified · Needs clarification.
"Documented" = lesson written (in Arabic, RTL) with labels taken from the built screens. "Verified" = additionally walked in a running browser (none yet).

## Phases

| Phase | Scope | Status | Folder |
|---|---|---|---|
| 01 | Getting started + onboarding a client commercially + reference data + access | Documented | [phases/phase-01/index.html](phases/phase-01/index.html) |
| 02 | People: from a signed hire to a worker who can be rostered (E-1…E-8, A-15) | Documented | [phases/phase-02/index.html](phases/phase-02/index.html) |
| 03 | Rosters and required hours: from the shift type to المطلوب (R-1…R-11, A-8's roster side) | Documented | [phases/phase-03/index.html](phases/phase-03/index.html) |
| 04 | Attendance capture: from the punch and the suggested fill to the signed daily sheet (T-1…T-6, T-9…T-14, A-20, A-15 health) | Documented | [phases/phase-04/index.html](phases/phase-04/index.html) |
| 05 | Resolving what capture raised: review queues (T-7), adjustments to existing records (T-1/T-2 F2, T-8), overtime classification and authorisation (A-17) | Documented | [phases/phase-05/index.html](phases/phase-05/index.html) |
| 06 | Approval chains per client, site and department, internal inbox, client portal, payroll and billing gates | Documented | [phases/phase-06/index.html](phases/phase-06/index.html) |
| 07 | Payroll cycle (leave, advances, run, payslip, SS, settlements, transfers, disbursement) | Discovered | — |
| 08 | Month close and reopen | Discovered | — |
| 09 | Shutdown / free-date cycles | Discovered | — |
| 10 | Employee portal, delegations | Discovered | — |
| 11 | Rules engine for senior admins (rule sets, editor, site profiles, completeness, tags) | Discovered | — |
| — | Billing (demonstration screens only, Q-64), reporting, opening balances (not built) | Not operational in the system | — |

## Workflows

| Area | Workflow | Status | Phase | Guide |
|---|---|---|---|---|
| Orientation | Understand the business and lifecycle | Documented | 01 | [01](phases/phase-01/01-what-tajwal-does.html) |
| Orientation | Log in, navigate, read the shell, handle a locked screen | Documented | 01 | [02](phases/phase-01/02-logging-in-and-navigating.html) |
| Access | Create a staff user, hand over the invitation link, grant role + data scope (name picker with code hint), change field visibility, deactivate / reactivate | Documented (Q-05, Q-07 resolved; pickers truncate at 500 rows Q-39) | 01 | [03](phases/phase-01/03-roles-and-user-accounts.html) |
| Access | Invite / re-verify / offboard a client representative; delegations | Documented (overview) — full lesson in phase 06/10 | 01 | [03](phases/phase-01/03-roles-and-user-accounts.html) |
| Clients | Register a client | Documented | 01 | [04](phases/phase-01/04-register-client-and-contract.html) |
| Clients | Create the first commercial contract | Documented — A-1 «إنشاء عقد» | 01 | [04](phases/phase-01/04-register-client-and-contract.html) |
| Clients | Amend a started contract (successor); archive / unarchive a client («إظهار المؤرشفين» → «إلغاء الأرشفة», no reason) | Documented (updated 2026-09-21) | 01 | [04](phases/phase-01/04-register-client-and-contract.html) |
| Sites | Create a site | Built (A-2 «موقع جديد», super_admin/project_manager) | 01 | [05](phases/phase-01/05-sites-and-departments.html) |
| Sites | Edit a site | Not built (system team) | 01 | [05](phases/phase-01/05-sites-and-departments.html) |
| Sites | Create, edit, close, reopen a department | Documented | 01 | [05](phases/phase-01/05-sites-and-departments.html) |
| Reference | Add a job title, grades, dated default rates; archive / unarchive a title or grade (optional reason; grades stay live under an archived title) | Documented (updated 2026-09-21) | 01 | [06](phases/phase-01/06-job-titles-and-grades.html) |
| Reference | Add / edit / archive / unarchive lookup values (7 lists — «شركات الصرافة» added 2026-09-22) | Documented (updated 2026-09-21) | 01 | [07](phases/phase-01/07-reference-lists.html) |
| Commercial | Create a work package («حزمة عمل جديدة»: client, optional contract, name, PO, dates, budget cap, initial status), read packages, change package status | Documented (Q-03 resolved 2026-09-21; initial-status options Q-38) | 01 | [08](phases/phase-01/08-work-packages-and-price-lists.html) |
| Commercial | Create a price list, add title × grade rows, edit a draft with preview, activate, copy to a new dated list | Documented (Q-04 resolved 2026-09-20) | 01 | [08](phases/phase-01/08-work-packages-and-price-lists.html) |
| Reference | Create a year calendar, holidays/blocks, confirm / unconfirm a block (impact dialog, paid-payroll lock), archive / unarchive, per-contract recognition | Documented (rewritten 2026-09-21 for block confirmation; per-row block operations Q-35) | 01 | [09](phases/phase-01/09-holiday-calendar.html) |
| Onboarding | End-to-end client onboarding checklist + verification + morning checks | Documented | 01 | [10](phases/phase-01/10-putting-it-together.html) |
| People | Understand how a person enters the system, job numbers, statuses, who does what | Documented | 02 | [01](phases/phase-02/01-how-a-person-enters.html) |
| People | Register a single hire in the field (E-7): photos → OCR → temporary file → HR approval / rejection | Documented (HR queue «بانتظار الاعتماد» + review view since 2026-09-21; rejected-draft resubmit off-screen, Q-52) | 02 | [02](phases/phase-02/02-field-onboarding.html) |
| People | Find a person (E-1) and complete the employee file (E-2): identity, SS, disbursement channel, documents | Documented (bank/exchange-house pickers and document type/title/expiry since 2026-09-22; nationality / status gaps, Q-16, Q-21) | 02 | [03](phases/phase-02/03-employee-file.html) |
| People | Create, amend (successor), close, set primary employment contract; concurrent contracts (E-3) — site/department/title chosen by name | Documented (no grade / contract-type / work-package field, Q-17 narrowed 2026-09-21) | 02 | [04](phases/phase-02/04-employment-contract.html) |
| People | Register / retire a device (A-15); map, mark foreign, dismiss an unresolved badge; end a badge's validity (E-4) | Documented (a never-seen badge cannot be mapped from a screen, Q-18) | 02 | [05](phases/phase-02/05-devices-and-badges.html) |
| People | Bulk mobilisation sheet (E-8): header, rows, preview, commit; what remains afterwards | Documented (department not written to contracts, Q-20) | 02 | [06](phases/phase-02/06-bulk-mobilisation.html) |
| People | Duplicate merge (E-5): rescan, choose survivor, preview, execute with reason; «ليسا نفس الشخص» | Documented | 02 | [07](phases/phase-02/07-duplicate-merge.html) |
| People | People checklist (single hire + crew), verification, hand-offs, financial account (E-6 read-only) | Documented | 02 | [08](phases/phase-02/08-people-checklist.html) |
| People | Move a person between states (probation → active, suspend, archive) | Not built on screen (Q-16) | 02 | [03](phases/phase-02/03-employee-file.html) |
| People | Pre-assign a badge to a new hire | Not built on screen (Q-18) | 02 | [05](phases/phase-02/05-devices-and-badges.html) |
| People | End of service (E-10), opening balances (E-9) | Deferred to the payroll phase / not built | 07 | — |
| Rosters | Understand the roster chain, the sidebar module, who does what, on-screen vs hand-off | Documented | 03 | [01](phases/phase-03/01-roster-concepts.html) |
| Rosters | Create / edit / retire a shift type (window, midnight, handover) | Documented (no used-shift guard, Q-32) | 03 | [02](phases/phase-03/02-shift-types.html) |
| Rosters | Create a cycle (first piece), verify the sequence and the 28-day projection, generate patterns, read the registry and the yearly plan, mark a duplicate, generate a monthly slice | Documented (multi-piece sequence / department scope / crew offsets are hand-offs Q-28; authored patterns Q-31; rule not used by generation Q-33) | 03 | [03](phases/phase-03/03-cycles-and-patterns.html) |
| Rosters | Read the assignment timeline; split and close a segment; the department-must-match rule (empty for empty) | Documented (no liveness check Q-23; crew department Q-20) | 03 | [04](phases/phase-03/04-assignments.html) |
| Rosters | Place a worker's first segment | Documented — R-5 «إسناد جديد» (Q-29 resolved 2026-09-23) | 03 | [04](phases/phase-03/04-assignments.html) |
| Rosters | Flip a roster (preview → confirm), read the transition days | Documented (empty-scope flip, crew unreachable one by one, Q-34) | 03 | [05](phases/phase-03/05-flip-and-transition-days.html) |
| Rosters | Read المطلوب and ساعات الروستر per contract-month; the two faces; how holidays change them | Documented (2026 only on R-7, Q-36; confirmation semantics Q-37) | 03 | [06](phases/phase-03/06-matloub-and-holidays.html) |
| Rosters | Create / edit a special period (Ramadan) with payroll and billing faces | Documented (no archive; always site scope, Q-36) | 03 | [07](phases/phase-03/07-special-periods.html) |
| Rosters | Enter a client declaration (typed or pasted from Excel), preview / confirm it, map codes to patterns, read the variance | Documented (import adds/updates, never deletes; no file upload; entry is super_admin / project_manager / site_manager — not `data_entry`, Q-65 resolved; R-10 loose ends Q-42) | 03 | [08](phases/phase-03/08-client-declaration-and-variance.html) |
| Rosters | Enter a client declaration from a file / by hand | By hand or Excel paste on R-9 «إدخال إعلان العميل» (Q-30 resolved); real file upload not built | 03 | [08](phases/phase-03/08-client-declaration-and-variance.html) |
| Rosters | Roster checklist, verification walk, hand-offs, morning / monthly checks | Documented | 03 | [09](phases/phase-03/09-roster-checklist.html) |
| Attendance | Understand the attendance chain (punch → pair → record → daily sheet → signature), sources, entry day, blank ≠ zero, who does what, the crew limitation | Documented | 04 | [01](phases/phase-04/01-attendance-concepts.html) |
| Attendance | Import a punch file (T-5): upload, batch statuses, cleaning report, quarantine, duplicate file, failed batch, rerun after a badge is mapped | Documented (pull cannot bring punches Q-45; T-5 loose ends Q-47) | 04 | [02](phases/phase-04/02-importing-punches.html) |
| Attendance | Inspect one person-day's punches (T-6), night shift on its entry day, manual pairing of two punches with a reason | Documented (an entry with no exit cannot be closed on T-6, Q-47) | 04 | [03](phases/phase-04/03-punch-inspector.html) |
| Attendance | Daily department sheet (T-2): suggested fill, capture exceptions, accept out-of-roster, sign and lock the day | Documented (open items don't block signing Q-49; no signer/note Q-48; crew not capturable Q-20) | 04 | [04](phases/phase-04/04-daily-sheet-and-signing.html) |
| Attendance | Weekly sheet (T-3) and monthly grid (T-1): legend, totals, F2 entry, Ctrl+D, paste from Excel, day detail | Documented (alert counter and export stubs Q-51) | 04 | [05](phases/phase-04/05-weekly-and-monthly-grid.html) |
| Attendance | Per-employee month (T-4, read-only) and the printed signed sheet (T-9, two signature blocks) | Documented (client signature on paper only, default template Q-48) | 04 | [06](phases/phase-04/06-employee-month-and-signed-sheet.html) |
| Attendance | Offline capture on a tablet (T-10) and sync status (T-11): prepare the slice, capture, sign locally, «مزامنة الآن», conflicts, rejected receipts, staleness | Documented (sending is manual Q-44) | 04 | [07](phases/phase-04/07-offline-capture-and-sync.html) |
| Attendance | Device health (T-12) and the travel-time matrix (A-20); A-15's health KPIs | Documented (pull/silence not running Q-45; NUR missing from A-20 Q-50) | 04 | [08](phases/phase-04/08-device-health-and-travel-matrix.html) |
| Attendance | Roster vs attendance: three-way comparison (T-13), day-by-day roster vs actual (T-14), alerts raised at capture and where they go | Documented (T-13 queue items generated for finished months; band from «سياسة السماحية» — Q-46 resolved 2026-09-25) | 04 | [09](phases/phase-04/09-roster-vs-actual.html) |
| Attendance | Attendance checklist: setup at a site, daily routine by role, weekly/monthly checks, hand-offs, verification walk | Documented | 04 | [10](phases/phase-04/10-attendance-checklist.html) |
| Attendance | Capture attendance for department-less contracts (the E-8 crew) | Not built on screen (Q-20) | 04 | [04](phases/phase-04/04-daily-sheet-and-signing.html) |
| Attendance | Pull punches from a device; configure silence alert rules | Not working in this version (Q-45) | 04 | [08](phases/phase-04/08-device-health-and-travel-matrix.html) |
| Review | Understand what needs a decision after capture: review item vs adjustment vs authorisation; the order of work (review and adjust before signing); the five close blockers; who does what | Documented | 05 | [01](phases/phase-05/01-after-capture-map.html) |
| Review | Read and manage the review queue (T-7): rail of 28 kinds, KPIs, filters, due time/overdue, assign, defer, escalate | Documented (assignment not displayed Q-61; automatic escalation may be off Q-60) | 05 | [02](phases/phase-05/02-review-queue-screen.html) |
| Review | Resolve attendance-side review items (badges, unpaired/orphan punches, >20 h / >16 h / >24 h, attribution, geographic, sync conflict, stale reference, roster mismatch, midnight/PH choice) | Documented (a resolution closes the ticket only Q-62; missing exit has no screen Q-47) | 05 | [03](phases/phase-05/03-resolving-attendance-items.html) |
| Review | Adjust an existing record (T-1/T-2 F2 before signing; T-8 after): kinds, reason codes, note, the 1-hour discretion ceiling, trace | Documented (T-8 reaches only آب 2026 Q-53; no recall Q-55; closed month not refused Q-56; reason list Q-57) | 05 | [04](phases/phase-05/04-adjustments.html) |
| Review | Overtime: how hours split into buckets; the unauthorised-overtime item; authorise / revoke on A-17 | Documented (A-17 dialog lists demo data, outstanding list empty Q-54; rest-day work never needs authorisation Q-58; consumption/expiry Q-59; correction does not close the item Q-63) | 05 | [05](phases/phase-05/05-overtime-authorisations.html) |
| Review | Review checklist: daily sweep, before signing, weekly, before month close, hand-offs | Documented | 05 | [06](phases/phase-05/06-review-checklist.html) |
| Review | Payroll-side queue kinds (negative net, tax brackets missing, roster exceeds nominal, negative rest gap, cycle-window breach, advances, SS pot) and billing kinds | Discovered — greyed on T-7 («لم يُشحن الكاشف بعد»); belong to Phases 7–8 | 07 | — |
| Workflow | Configure a dated chain for a client, site or department; submit one daily sheet, route and return through the actual path; approve internally or on the client portal; understand payroll and billing gates | Documented (rotation assignment Q-66; signed-before-chain example Q-67) | 06 | [01](phases/phase-06/01-chain-concepts.html), [02](phases/phase-06/02-configure-client-chain.html), [03](phases/phase-06/03-sign-and-send.html), [04](phases/phase-06/04-internal-inbox.html), [05](phases/phase-06/05-client-portal.html), [06](phases/phase-06/06-payroll-billing-gates.html) |
| Payroll | Cycle dashboard, run/versions, payslip, leave, advances, settlements, SS, transfers, disbursement, held | Discovered | 07 | — |
| Payroll | Propose/approve close, override blocker, reopen | Discovered | 08 | — |
| Payroll | Free-date cycle, mobilisation at scale, على راتبه | Discovered | 09 | — |
| Portals | Employee self-service; delegations in depth | Discovered | 10 | — |
| Rules | Rule sets, rule editor, site profiles (clone/apply), completeness, tags | Discovered | 11 | — |

## HTML pages

| Page | Phase | Status |
|---|---|---|
| README.html | — | Documented |
| phases/phase-01/index.html | 01 | Documented |
| phases/phase-01/01-what-tajwal-does.html | 01 | Documented |
| phases/phase-01/02-logging-in-and-navigating.html | 01 | Documented |
| phases/phase-01/03-roles-and-user-accounts.html | 01 | Documented |
| phases/phase-01/04-register-client-and-contract.html | 01 | Documented |
| phases/phase-01/05-sites-and-departments.html | 01 | Documented |
| phases/phase-01/06-job-titles-and-grades.html | 01 | Documented |
| phases/phase-01/07-reference-lists.html | 01 | Documented |
| phases/phase-01/08-work-packages-and-price-lists.html | 01 | Documented |
| phases/phase-01/09-holiday-calendar.html | 01 | Documented |
| phases/phase-01/10-putting-it-together.html | 01 | Documented |
| phases/phase-02/index.html | 02 | Documented |
| phases/phase-02/01-how-a-person-enters.html | 02 | Documented |
| phases/phase-02/02-field-onboarding.html | 02 | Documented |
| phases/phase-02/03-employee-file.html | 02 | Documented |
| phases/phase-02/04-employment-contract.html | 02 | Documented |
| phases/phase-02/05-devices-and-badges.html | 02 | Documented |
| phases/phase-02/06-bulk-mobilisation.html | 02 | Documented |
| phases/phase-02/07-duplicate-merge.html | 02 | Documented |
| phases/phase-02/08-people-checklist.html | 02 | Documented |
| phases/phase-03/index.html | 03 | Documented |
| phases/phase-03/01-roster-concepts.html | 03 | Documented |
| phases/phase-03/02-shift-types.html | 03 | Documented |
| phases/phase-03/03-cycles-and-patterns.html | 03 | Documented |
| phases/phase-03/04-assignments.html | 03 | Documented |
| phases/phase-03/05-flip-and-transition-days.html | 03 | Documented |
| phases/phase-03/06-matloub-and-holidays.html | 03 | Documented |
| phases/phase-03/07-special-periods.html | 03 | Documented |
| phases/phase-03/08-client-declaration-and-variance.html | 03 | Documented |
| phases/phase-03/09-roster-checklist.html | 03 | Documented |
| phases/phase-04/index.html | 04 | Documented |
| phases/phase-04/01-attendance-concepts.html | 04 | Documented |
| phases/phase-04/02-importing-punches.html | 04 | Documented |
| phases/phase-04/03-punch-inspector.html | 04 | Documented |
| phases/phase-04/04-daily-sheet-and-signing.html | 04 | Documented |
| phases/phase-04/05-weekly-and-monthly-grid.html | 04 | Documented |
| phases/phase-04/06-employee-month-and-signed-sheet.html | 04 | Documented |
| phases/phase-04/07-offline-capture-and-sync.html | 04 | Documented |
| phases/phase-04/08-device-health-and-travel-matrix.html | 04 | Documented |
| phases/phase-04/09-roster-vs-actual.html | 04 | Documented |
| phases/phase-04/10-attendance-checklist.html | 04 | Documented |
| phases/phase-05/index.html | 05 | Documented |
| phases/phase-05/01-after-capture-map.html | 05 | Documented |
| phases/phase-05/02-review-queue-screen.html | 05 | Documented |
| phases/phase-05/03-resolving-attendance-items.html | 05 | Documented |
| phases/phase-05/04-adjustments.html | 05 | Documented |
| phases/phase-05/05-overtime-authorisations.html | 05 | Documented |
| phases/phase-05/06-review-checklist.html | 05 | Documented |

## Persistent files

SYSTEM_MAP.md · GLOSSARY.md · OPEN_QUESTIONS.md · PROGRESS.md · CHANGELOG.md · phases/phase-01/NOTES.md · phases/phase-02/NOTES.md · phases/phase-03/NOTES.md · phases/phase-04/NOTES.md
