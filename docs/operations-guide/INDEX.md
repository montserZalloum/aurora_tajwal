# Tajwal Operations Guide — Master Index

Statuses: Not discovered · Discovered · Researching · Documented · Verified · Needs clarification.
"Documented" = lesson written (in Arabic, RTL) with labels taken from the built screens. "Verified" = additionally walked in a running browser (none yet).

## Phases

| Phase | Scope | Status | Folder |
|---|---|---|---|
| 01 | Getting started + onboarding a client commercially + reference data + access | Documented | [phases/phase-01/index.html](phases/phase-01/index.html) |
| 02 | People: from a signed hire to a worker who can be rostered (E-1…E-8, A-15) | Documented | [phases/phase-02/index.html](phases/phase-02/index.html) |
| 03 | Rosters and required hours | Discovered | — |
| 04 | Attendance capture and the daily sheet (incl. offline, import, devices) | Discovered | — |
| 05 | Cleaning, review queues, adjustments, overtime authorisation, mismatch reports | Discovered | — |
| 06 | Approval chains, client portal, queue SLAs, notifications | Discovered | — |
| 07 | Payroll cycle (leave, advances, run, payslip, SS, settlements, transfers, disbursement) | Discovered | — |
| 08 | Month close and reopen | Discovered | — |
| 09 | Shutdown / free-date cycles | Discovered | — |
| 10 | Employee portal, delegations | Discovered | — |
| 11 | Rules engine for senior admins (rule sets, editor, site profiles, completeness, tags) | Discovered | — |
| — | Billing, reporting, opening balances | Not built in the system | — |

## Workflows

| Area | Workflow | Status | Phase | Guide |
|---|---|---|---|---|
| Orientation | Understand the business and lifecycle | Documented | 01 | [01](phases/phase-01/01-what-tajwal-does.html) |
| Orientation | Log in, navigate, read the shell, handle a locked screen | Documented | 01 | [02](phases/phase-01/02-logging-in-and-navigating.html) |
| Access | Create a staff user, hand over the invitation link, grant role + data scope, change field visibility, deactivate / reactivate | Documented (Q-05 resolved 2026-09-20) | 01 | [03](phases/phase-01/03-roles-and-user-accounts.html) |
| Access | Invite / re-verify / offboard a client representative; delegations | Documented (overview) — full lesson in phase 06/10 | 01 | [03](phases/phase-01/03-roles-and-user-accounts.html) |
| Clients | Register a client | Documented | 01 | [04](phases/phase-01/04-register-client-and-contract.html) |
| Clients | Create the first commercial contract | Covered — A-1 «إنشاء عقد» (added 2026-09-19; lesson 04 predates it) | 01 | [04](phases/phase-01/04-register-client-and-contract.html) |
| Clients | Amend a started contract (successor); archive a client | Documented | 01 | [04](phases/phase-01/04-register-client-and-contract.html) |
| Sites | Create a site | Built (A-2 «موقع جديد», super_admin/project_manager) | 01 | [05](phases/phase-01/05-sites-and-departments.html) |
| Sites | Edit a site | Not built (system team) | 01 | [05](phases/phase-01/05-sites-and-departments.html) |
| Sites | Create, edit, close, reopen a department | Documented | 01 | [05](phases/phase-01/05-sites-and-departments.html) |
| Reference | Add a job title, grades, dated default rates | Documented | 01 | [06](phases/phase-01/06-job-titles-and-grades.html) |
| Reference | Add / edit / archive lookup values (6 lists) | Documented | 01 | [07](phases/phase-01/07-reference-lists.html) |
| Commercial | Read work packages; change package status | Documented (creation Q-03) | 01 | [08](phases/phase-01/08-work-packages-and-price-lists.html) |
| Commercial | Create a price list, add title × grade rows, edit a draft with preview, activate, copy to a new dated list | Documented (Q-04 resolved 2026-09-20) | 01 | [08](phases/phase-01/08-work-packages-and-price-lists.html) |
| Reference | Create a year calendar, holidays/blocks, per-contract recognition | Documented | 01 | [09](phases/phase-01/09-holiday-calendar.html) |
| Onboarding | End-to-end client onboarding checklist + verification + morning checks | Documented | 01 | [10](phases/phase-01/10-putting-it-together.html) |
| People | Understand how a person enters the system, job numbers, statuses, who does what | Documented | 02 | [01](phases/phase-02/01-how-a-person-enters.html) |
| People | Register a single hire in the field (E-7): photos → OCR → temporary file → HR approval / rejection | Documented (no queue/resume, Q-19) | 02 | [02](phases/phase-02/02-field-onboarding.html) |
| People | Find a person (E-1) and complete the employee file (E-2): identity, SS, disbursement channel, documents | Documented (bank channel / nationality / status gaps, Q-16, Q-21) | 02 | [03](phases/phase-02/03-employee-file.html) |
| People | Create, amend (successor), close, set primary employment contract; concurrent contracts (E-3) | Documented (identifier inputs, no grade field, Q-17) | 02 | [04](phases/phase-02/04-employment-contract.html) |
| People | Register / retire a device (A-15); map, mark foreign, dismiss an unresolved badge; end a badge's validity (E-4) | Documented (a never-seen badge cannot be mapped from a screen, Q-18) | 02 | [05](phases/phase-02/05-devices-and-badges.html) |
| People | Bulk mobilisation sheet (E-8): header, rows, preview, commit; what remains afterwards | Documented (department not written to contracts, Q-20) | 02 | [06](phases/phase-02/06-bulk-mobilisation.html) |
| People | Duplicate merge (E-5): rescan, choose survivor, preview, execute with reason; «ليسا نفس الشخص» | Documented | 02 | [07](phases/phase-02/07-duplicate-merge.html) |
| People | People checklist (single hire + crew), verification, hand-offs, financial account (E-6 read-only) | Documented | 02 | [08](phases/phase-02/08-people-checklist.html) |
| People | Move a person between states (probation → active, suspend, archive) | Not built on screen (Q-16) | 02 | [03](phases/phase-02/03-employee-file.html) |
| People | Pre-assign a badge to a new hire | Not built on screen (Q-18) | 02 | [05](phases/phase-02/05-devices-and-badges.html) |
| People | End of service (E-10), opening balances (E-9) | Deferred to the payroll phase / not built | 07 | — |
| Rosters | Shift types, cycles, patterns, assignments, flip, المطلوب, special months, client declaration, variance | Discovered | 03 | — |
| Attendance | Devices, import, monthly grid, daily/weekly sheet, offline capture & sync, signed sheet | Discovered | 04 | — |
| Attendance | Punch inspector, review queues (26 kinds), adjustments, OT authorisation, travel matrix, mismatch reports | Discovered | 05 | — |
| Workflow | Approval chains, stations, client portal approve/reject, queue SLAs, notification centre | Discovered | 06 | — |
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

## Persistent files

SYSTEM_MAP.md · GLOSSARY.md · OPEN_QUESTIONS.md · PROGRESS.md · CHANGELOG.md · phases/phase-01/NOTES.md · phases/phase-02/NOTES.md
