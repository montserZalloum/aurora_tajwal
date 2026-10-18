# WORKFLOWS — the operational workflows of Tajwal

Commit `cc909cb0`, 28 Sep 2026. Every workflow the five lanes identified, with duplicates across lanes **merged**. Each entry records: **trigger; prerequisites; screens in order; key actions; output; approvals / segregation of duties; downstream effects; exceptional branches; how success is verified; evidence tier (L5)**. Exception branches are kept in full; none is trimmed. Citations are `path:line` from the lanes or from source. Code wins over docs; `VERIFIER-NOTES.md` corrections are applied.

Evidence tiers (L5 §2): **(a)** code only; **(b)** automated tests; **(c)** live E2E/QA run; **(d)** real customer data; **(e)** not operationally verified. `c(+d)` means the screen/workflow is tier (c) but its engine is additionally corpus-diffed against a real workbook.

Index:

| ID | Workflow | Origin lanes | Tier |
|---|---|---|---|
| WF-01 | Organisation setup | L1 §4.1 | c |
| WF-02 | Reference-data & catalogue configuration | L1 §2 (A-5/A-6/A-7/A-16/A-21) | c |
| WF-03 | Rule-engine lifecycle | L1 §4.2; L5 rules | c |
| WF-04 | IAM provisioning (invite → accept → grant) | L1 §4.3 | c |
| WF-05 | External representative lifecycle | L1 §4.4 | c |
| WF-06 | Delegation (cover for absence) | L1 §4.5 | c |
| WF-07 | Approval chains & queue SLAs | L1 §4.6 | c |
| WF-08 | Overtime authorisation (INV-21) | L1 §4.7 | c |
| WF-09 | Leave-type configuration → leave request/balance | L1 §4.8; L4 P-5 | c |
| WF-10 | Holiday calendar → pattern/classification/recognition | L1 §4.9; L4 A-8 | d |
| WF-11 | Travel-time matrix → geographic implausibility | L1 §4.11 | c |
| WF-12 | Notification flow | L1 §4.12 | c |
| WF-13 | Field onboarding | L2 W-E1 | c |
| WF-14 | Bulk mobilization surge | L2 W-E2 | c(+d) |
| WF-15 | Employment contract lifecycle | L2 W-E3 | c(+d) |
| WF-16 | Duplicate resolution | L2 W-E4 | c(+d) |
| WF-17 | Device/badge → person mapping | L2 W-E5 | c(+d) |
| WF-18 | Roster definition → assignment | L2 W-R1 | c(+d) |
| WF-19 | Flip and its audit trail | L2 W-R2 | c |
| WF-20 | Client declaration → variance | L2 W-R3 | c(+d) |
| WF-21 | Special period → projections | L2 W-R4 | c |
| WF-22 | End of service | L2 W-E6 | b |
| WF-23 | Employee financial-account read | L2 W-E7 | b |
| WF-24 | Fingerprint import → punches → records → classification | L3 W1 | d |
| WF-25 | Attendance → classification | L3 W2 | d |
| WF-26 | Daily capture and sign-off | L3 W3 | c |
| WF-27 | Exception resolution (review queue) | L3 W4 | c(+d) |
| WF-28 | Device estate and pulls | L3 W6 + L1 §4.10 | c(+d) |
| WF-29 | Payroll monthly cycle | L4 WF-1 + L3 W5 | d |
| WF-30 | Month close (incl. withdraw) | L4 WF-2 + L1 §4.13 | c |
| WF-31 | Advances lifecycle | L4 WF-5 | c(+d) |
| WF-32 | Internal transfers and settlement supersede | L4 WF-6 | c |
| WF-33 | Billing monthly cycle | L4 WF-3 | c(+d) |
| WF-34 | Client portal approval | L4 WF-4 | c |
| WF-35 | Credit-note / post-issue correction second approval | L1 §4.14; L4 B-6 | c |
| WF-36 | Payment instruction hold/release (disbursement) | L1 §4.15; L4 P-10 | c |
| WF-37 | Roster change / assignment lifecycle (split, close, re-assign; cycle-backed PD-580) | L2 §2.16; L2 §2.24; L3 §2.9 | c |
| WF-38 | Yearly / monthly roster planning and المطلوب projection (R-4 slices, R-7) | L2 §2.15; L2 §2.18; L5 §3 | c(+d) |
| WF-39 | Temporary coverage exceptions — **absent at `cc909cb0`** | L2 §2.23; L5 §3 | e |
| WF-40 | Manual attendance entry and corrections (T-1 F2, paste, T-2/T-3, T-8) | L3 §2.1-2.9; L3 W2 | c |
| WF-41 | Attendance pairing and punch repair (T-6) | L3 §2.6; L5 §3 | c(+d) |
| WF-42 | Attendance review: daily sign-off (T-2/T-9) and monthly employee review (T-4) | L3 W3; L3 §2.2/2.4/2.9 | c |
| WF-43 | Overtime as a classification outcome (authorised vs unauthorised) | L3 W2; L3 §2.7; L5 §3 | c |
| WF-44 | Rest-day work (classification bucket, roster-null, multipliers) | L5 §3; L3 §3 | c(+d) |
| WF-45 | Public holidays in classification and pay (midnight/PH decisions) | L3 §2.7; L1 §4.9; L5 §3 | d |
| WF-46 | Absence (derivation, policies G-21, leave vs absence, payroll effect) | L5 §3; L4 §2 P-4; L3 §2.4 | c |
| WF-47 | Classification coverage gate and out-of-roster / midnight-PH decisions | L3 W2/W5; L4 §1.4 Q1 | d |
| WF-48 | Roster-mismatch and variance controls (T-13, T-14, R-10) | L3 §2.13/2.14; L2 W-R3 | c(+d) |
| WF-49 | Payslip line override ledger (propose → approve → apply) | L4 §2 P-4; L1 §4.15 | c |
| WF-50 | Negative-net handling (carry / employer-bears / suspension) | L4 §2 P-2/P-4; L5 §3 | c |
| WF-51 | Payroll rerun and the version chain (audit → post_audit → payment) | L4 §1.4 Q1; L5 §3 | d |
| WF-52 | Post-close corrections (فروقات, reopen, locks) | L4 §1.4 Q2/Q3; L5 §3 | c |
| WF-53 | Reports and control screens (RP-1…RP-4, P-1, A-12) | L4 §2; L5 §2 | c / e (RP-1…3) |

**Requested topic → WF id(s).** Every topic the owner asked for maps to at least one dedicated entry:

| Requested topic | WF id(s) |
|---|---|
| Roster changes (re-assignment / editing or ending a `pattern_assignment`; cycle-backed assignments PD-580), distinct from flip | **WF-37** (flip is WF-19) |
| Yearly / monthly roster planning (R-4 yearly plan, R-7 المطلوب, R-8 special months) | **WF-38** (R-8 special-period sub-flow is WF-21) |
| Temporary coverage exceptions | **WF-39** (absent at this commit) |
| Manual attendance entry and corrections (T-1 F2, paste, T-2/T-3 manual commit, T-8, reason rules, `PUT /attendance/{id}`) | **WF-40** (daily sign-off is WF-26/WF-42) |
| Attendance pairing and punch repair (T-6) | **WF-41** |
| Daily attendance review (T-2/T-9 sign-off) and monthly employee review (T-4, T-1 coverage footer) | **WF-42** |
| Overtime as an attendance/classification outcome (authorised vs unauthorised split, A-17 link) | **WF-43** (the authorisation document itself is WF-08) |
| Rest-day work (classification bucket, roster null / rest day, multipliers) | **WF-44** |
| Public holidays as they affect attendance classification and pay (midnight/PH decisions in T-7) | **WF-45** (calendar maintenance is WF-10) |
| Absence (how derived, policies G-21 / «بلا سياسة غياب», leave vs absence, payroll) | **WF-46** |
| Classification coverage gate and the midnight-PH / out-of-roster decisions | **WF-47** (the classification engine is WF-25) |
| Roster-mismatch detection (T-13, PD-546), roster vs actual (T-14), client-declaration variance (R-10) as controls | **WF-48** (declaration import is WF-20) |
| Payroll overrides (P-4 override ledger) | **WF-49** (split out of WF-36) |
| Negative-net handling (carry / employer-bears / suspension; who approves) | **WF-50** |
| Payroll rerun / version chain (audit → post_audit → payment) and withdraw | **WF-51** (close+withdraw is WF-30) |
| Post-close behaviour (فروقات in a later month via P-7, reopen via P-11, what is locked) | **WF-52** |
| Reports and control screens (RP-1…RP-4 prototypes/audit, P-1 matrix, A-12 completeness) as read/control workflows | **WF-53** |

---

## WF-01 — Organisation setup (client → contract → site → department → price list → work package)

- **Trigger:** a new client relationship.
- **Prerequisites:** `legal_entity` (default `default_legal_entity_id()`, `0101_org.sql:33`).
- **Screens in order:** **A-1** (client + first contract) → **A-2** (sites, departments; optionally apply a site profile A-11) → **A-4** (price list for the contract) → **A-3** (work packages/POs) → **A-5** (job titles/grades/rates as substrate) / **A-6** (lookups).
- **Key actions:** A-1 «عميل جديد»/«إنشاء عقد»/«إصدار جديد للعقد»; A-2 «موقع جديد»/«قسم جديد»/«تغيير البروفايل» (reason)/«إغلاق القسم» (reason); A-4 «قائمة جديدة»/«مراجعة التغييرات»→«تأكيد الحفظ»/«اعتماد القائمة»/clone; A-3 «حزمة عمل جديدة»/«تحديث الحالة».
- **Output:** effective-dated `commercial_contract`, `site`, `department`, `price_list`/`price_list_item`, `work_package`.
- **Approvals / SoD:** none at setup; writes are permission-bounded to `super_admin`/`project_manager` (A-1/A-3/A-4) and `site_manager` for departments (A-2). A-2's profile apply and department close are reason-sensitivity acts (422 without reason; `site-profile.apply.ts:165-168`; `department.service.ts:210-218`).
- **Downstream effects:** roster/attendance key on site+department (`0101_org.sql:160-165`); billing keys on contract + `price_list_item` (B-1, `0703`); E-3 contracts; A-8 holiday recognition keyed on contract.
- **Exceptional branches:** a write that takes a contract out of "live today" runs the external-user expiry cascade in-transaction (`commercial-contract.service.ts:61-64,156,251`); an all-unchanged successor is refused («الإصدار الجديد لا بدّ أن يغيّر بنداً واحداً على الأقل…», `A01Clients.tsx:584-588`); a second department close is 409 `DatedRowStarted`.
- **Verify success:** the version timeline on A-1 and status labels (contract «مقفل» when started, `billing_terms_unconfirmed`); price-list «سارية» after activation; `GET` reload reflects the new rows.
- **Evidence tier:** c (L5 §3 "Org/client setup", "Sites/departments", "Commercial contracts & price lists").

---

## WF-02 — Reference-data & catalogue configuration

- **Trigger:** the system needs its reference catalogues (job titles/grades/rates, nationalities, contract types, banks, exchange houses, allowance types, settlement categories, non-labor kinds, SS/advance reasons, leave types, tags, reason codes).
- **Prerequisites:** none (each catalogue is created on its own screen).
- **Screens in order:** **A-5** (job titles/grades/effective-dated rates) → **A-6** (9 lookup tabs) → **A-7** (leave types) → **A-21** (reason codes) → **A-16** (tags) — in any order as needed.
- **Key actions:** A-5 «إضافة مسمى»/«إضافة درجة»/«إضافة سعر»; A-6 «إضافة عنصر» per tab; A-7 «نوع إجازة جديد» + tier ladder; A-21 «إضافة رمز»; A-16 «تاغ جديد»/«إضافة عضوية».
- **Output:** `job_title`/`grade`/`job_title_grade_rate`; the nine lookup tables; `leave_type`/`leave_tier`/`leave_accrual_window`; `reason_code`; `tag`/`tag_membership`.
- **Approvals / SoD:** A-5 title writes = HR + super_admin; rates = `payroll_accountant`+`hr` (`matrix.ts:1071-1097`); A-6 HR + super_admin (`matrix.ts:1047-1064`); A-7 writes HR + super_admin only (`matrix.ts:2073-2078`); A-16 catalogue = hr, memberships = site_manager; A-21 create = super_admin. Reason-sensitivity: A-5/A-6 reasons optional; A-16 membership requires a reason; A-21 has no statuses.
- **Downstream effects:** all catalogues feed E-2/E-3 (person/contract), A-4 (price-list cells), A-10 (rule targeting/parameters), P-5/P-7/P-8/P-6 (leave/settlement/SS/advance), B-3 (non-labor).
- **Exceptional branches:** nothing deletes — rows archive (INV-10; `A06Lookups.tsx:37-52`); A-5 rate write closes the open predecessor and opens a successor (`default-rate.service.ts:69-141`); A-7 non-contiguous tier days per condition → 422 with `details.errors[]`; A-21 has list+create only (no edit/archive). PD-571: `ss`/`advance` reason domains live in A-6, not A-21.
- **Verify success:** the row appears as «سارية» (rates) / live (lookups) / with its ladder (leave types).
- **Evidence tier:** c (all these screens are c in L5 §2).

---

## WF-03 — Rule-engine lifecycle (fork → edit → completeness → dry-run → activate)

- **Trigger:** a rule/rate/config change that must affect future calculations.
- **Prerequisites:** an existing rule set (the system set is active; `rule_set_one_active_system`).
- **Screens in order:** **A-9** fork → **A-10** edit layers → **A-12** completeness (errors must be zero; warnings acknowledged by the activator) → **A-9** dry-run → **A-9** activate.
- **Key actions:** «تفريع» (`POST /rule-sets/{id}/fork`); rule create/update/archive; «تشغيل فحص الاكتمال» + «إقرار صريح»; «تشغيل جاف»; «تفعيل» (reason required).
- **Output:** a versioned `rule_set` transition `draft → dry_run_ready → active`, superseding the prior active set.
- **Approvals / SoD:** **authoring ≠ activation.** Authoring (`rules.rule_set.fork|retire|rebase`, `rules.rule.create|update|archive`, `rules.site_profile.apply`, `rules.site_profile.clone|update`) held by `hr`/`payroll_accountant` (`matrix.ts:646-692`); activation (`rules.rule_set.activate`) + acknowledgement (`rules.completeness_report.acknowledge`) held by `super_admin`/`project_manager` (`:653-658,704-709`); the two sets are disjoint (`RULE_AUTHORING_PERMISSIONS` `matrix.ts:2606-2616`, `RULE_ACTIVATION_PERMISSIONS` `:2618-2621`). Runtime guardrail `AuthorActivatorSame` (409) stops the same person activating their own set **while more than one staff account exists** (`activation.service.ts:436-453`; `VERIFIER-NOTES.md:18`). `rules.rule_set.activate` is SENSITIVE (reason required, `matrix.ts:496-498`); `super_admin` is deliberately denied authoring (`matrix.ts:607-615`).
- **Downstream effects:** rule parameters drive attendance classification/payroll/OT gating (`activation.service.ts:584-606`); A-19's queue-kind rules ride this path.
- **Exceptional branches:** dry run may be partial/`not_previewable` (`0728:23-29`); activation backdated to a closed/proposed month refused (`A09RuleSets.tsx:1065-1071`); a stale draft requires rebase first (`:721-731`); completeness errors can never be acknowledged away (`checker.ts:692-698`).
- **Verify success:** A-9 status «نشط»; diff tabs; A-12 report `blocked=false`.
- **Evidence tier:** c (L5 §3 "Rules engine"; rules-engine runs 01/02 — see COVERAGE-GAPS §3).

---

## WF-04 — IAM provisioning (invite → accept → grant → first login)

- **Trigger:** a new staff or external user.
- **Prerequisites:** a session with `iam.users.invite`/`iam.external.invite` (staff) or `portals.external_admin.invite` (external); for ESS a person id.
- **Screens in order:** **A-13** «دعوة مستخدم» (staff) or **A-18** «دعوة ممثل جديد» (external, client-bound) → `InvitationLinkModal` shows the one-time link → recipient opens `/accept-invitation` → **Login**.
- **Key actions:** invite, copy link, accept (set a 12-char password), then A-13 grant role + set scope (both SENSITIVE, reason required).
- **Output:** `user_account(status invited→active)` + `user_role`/`data_scope` rows.
- **Approvals / SoD:** a user may not widen their own reach — `SelfGrant` 409 when `userAccountId === actor.userAccountId` (`users.admin.service.ts:641,726`); the UI also locks the self row («مقفل — حسابك», `A13Users.tsx:428,441`). `iam.users.grant_role`/`iam.users.set_scope`/`iam.role.set_field_visibility` are SENSITIVE, held by `super_admin` only (`matrix.ts:507-509,1369-1388`).
- **Downstream effects:** `/auth/me` returns `roles`, `permissions`, `scopes`, `field_visibility` that drive Sidebar/ScreenGate and the API's `project()` masking.
- **Exceptional branches:** resend mints a fresh token invalidating the old (`phase1.ts:182-190`); deactivate/reactivate requires a reason; an offboarded account cannot be reactivated (`users.admin.service.ts:585-588`); a person-less ESS account is refused even at `/portal/me` (`employee-portal.service.ts:165-171`).
- **Verify success:** A-13 account status «نشط»; the invitee can log in; the sidebar shows the granted screens.
- **Evidence tier:** c (L5 §2 A-13).

---

## WF-05 — External representative lifecycle (invite → reverify → offboard)

- **Trigger:** a client needs delegated access.
- **Prerequisites:** a session with `iam.external.invite` and a client.
- **Screens in order:** **A-18** «دعوة ممثل جديد» → accept → periodic «إعادة التحقق» → «إنهاء الخدمة».
- **Key actions:** invite (role hard-wired `external_client_rep`, scope `client`), reverify (no reason), offboard (reason required, SENSITIVE).
- **Output:** `user_account` external realm; `external_user_link`; re-verify clock `reverify_due_at`.
- **Approvals / SoD:** re-verify refuses self (`external.service.ts:700-708`); offboard is terminal; offboarding closes all delegations either direction and all `data_scope` (`:828-851`).
- **Downstream effects:** C-1/C-2 client approval; N-1 notifications.
- **Exceptional branches:** "silence deactivates" — a lapsed re-verify suspends with reason «انتهاء مدة إعادة التحقق» (`external.service.ts:59`); reverifying a contract-expiry-suspended rep revives only if a live contract exists (`:729-759`).
- **Verify success:** A-18 re-verify countdown buckets; status «نشط»/«موقوف»/«أُنهي».
- **Evidence tier:** c (L5 §2 A-18; P6 browser).

---

## WF-06 — Delegation (cover for an approver's absence)

- **Trigger:** an approver is absent.
- **Prerequisites:** a recipient, a scope within the delegator's own scopes, dates.
- **Screens:** **A-18** التفويضات «تفويض جديد» → «إنهاء مبكر».
- **Key actions:** create (reason required), early-end (reason required).
- **Output:** dated `delegation` row.
- **Approvals / SoD:** `delegation_not_to_self` (`0105:108`); a delegation never crosses the staff/external realm (`0603:35-52`); a live delegation from the holder **taints** the approval even when the actor holds the station independently (`approval.service.ts:333-346`); the actor's own right is preferred over a delegation (`:361-367`).
- **Downstream effects:** the approval engine's `assertStationAuthorization` (`approval.service.ts:353-392`).
- **Exceptional branches:** delegation validity is inclusive `[from, to]` (`Delegations.tsx:249-256`); expired delegations are indistinguishable from none (`approval.service.ts:349-351`).
- **Verify success:** delegation row status active/upcoming/ended/revoked.
- **Evidence tier:** c (L5 §2 A-18; P6).

---

## WF-07 — Approval chains & queue SLAs (workflow engine configuration)

- **Trigger:** configure who approves attendance sheets / payroll close / invoices.
- **Prerequisites:** roles exist; a chain per (entity, scope) can be created via the API (no A-14 UI for creation).
- **Screens:** **A-14** (stations, client-approval toggle → fork), **A-19** (turnaround + escalation, queue-kind SLAs read-only via rules).
- **Key actions:** station edit (SENSITIVE, `workflow.approval_chain.update`), «اعتماد العميل مفعّل» toggle (forks a dated successor), «تحرير الإعدادات»/«حفظ الإعدادات».
- **Output:** dated `approval_chain` + `approval_station`; `queue_sla` rules.
- **Approvals / SoD:** the approval engine's dual station requires **two DISTINCT** approvers — `sameApproverTwice` 409, keyed on `coalesce(acting_for_user_id, actor_id)` (`approval.service.ts:560-571`); batch approval is **not supported** at a dual station (`batch.service.ts:69-77`); every rejection carries a reason (`0601:199-201`). A-19's queue-kind rules have **no write route** here (locked DS-59; edits via A-9/A-10).
- **Downstream effects:** attendance workflow (`attendance_record.status in_chain/approved`), payroll close, invoice issue, client approvals (C-1/C-2).
- **Exceptional branches:** toggling client approval forks rather than edits so in-flight subjects keep their chain (`0601:66-68`); resolution picks the most specific chain valid on the entry date (`0601:59-65`).
- **Verify success:** A-14 shows the new chain; A-19 shows turnaround.
- **Evidence tier:** c (L5 §2 A-14/A-19; P6 browser).

---

## WF-08 — Overtime authorisation (INV-21)

- **Trigger:** overtime is expected for a scope/period.
- **Prerequisites:** a reason code (**A-21**; the `overtime_authorization` domain seeds no codes — R2-008); a staff requester account; sites/departments; a PDF/image document.
- **Screens:** **A-17** «تفويض جديد» (or T-7's retroactive link «منح تفويض بأثر رجعي — A-17», `UnauthorisedOvertime.tsx:157-164`) → «إلغاء التفويض».
- **Key actions:** authorise (scope/period/ceiling + mandatory document), revoke (reason).
- **Output:** `overtime_authorization` `authorised`; a classification trigger hook fires in the same txn (`overtime-authorization.service.ts:146-155`).
- **Approvals / SoD:** the creating session is `authorised_by`; `requested_by` must be a live staff account and **must differ** from the authoriser — 409 `SegregationOfDuties` («لا يجوز أن يكون طالب الساعات الإضافية هو نفسه من يعتمدها», `overtime-authorization.controller.ts:95-104`; DB `CHECK requested_by <> authorised_by`, `0303:80`).
- **Downstream effects:** attendance classification/payroll OT consumption (`consumed_seconds`); T-7's `unauthorised_overtime` queue; A-12 policy report.
- **Exceptional branches:** authorisation in a closed month refused (`authorisation-support.ts:361-382`); revoke of a non-authorised row 409; the outstanding list is a deliberate phase-3 empty zero with the detector deferred to phase 4 (`overtime-authorization.service.ts:412-422`); A-17 is unusable until someone adds an OT reason code (R2-008).
- **Verify success:** A-17 status «نشط»; consumed/ceiling; T-7 count drops.
- **Evidence tier:** c (L5 §3 "Overtime"; run-02 C08).

---

## WF-09 — Leave-type configuration → leave request/balance

- **Trigger:** define entitlements, then file/decide leave.
- **Prerequisites:** none at type level; for a request, a person + live contract.
- **Screens:** **A-7** «نوع إجازة جديد» + tier ladder → **P-5** (leave requests) / **S-1** (employee files a request).
- **Key actions:** create type (accrual, cap, carry-over, documentation, rest-week counting, direct grant, accrual window); file/decide requests.
- **Output:** `leave_type` + `leave_tier` + `leave_accrual_window`; `leave_balance`/`leave_request`; approval writes one `leave_balance` movement with `source:'request'` and stores `tier_applied` (`requests.service.ts:586-598`).
- **Approvals / SoD:** none at type level; request decisions are `payroll.leave.decide` (hr, project_manager); request = site_manager/department_head/hr (`matrix.ts:2080-2097`).
- **Downstream effects:** payslip `leave_pay` lines; E-9 opening balances; S-1 shows the balance.
- **Exceptional branches:** non-contiguous tier days per condition → 422 with `details.errors[]`; balance-exhausted 409 `LeaveBalanceExhausted`; a beyond-balance request is capped, not refused (`requests.service.ts:533-563`); a multi-contract employee's S-1 leave request silently uses `contracts[0]` (`employee-portal.service.ts:190-195`).
- **Leave vs attendance (PD-765, PD-771):** approving any leave that payroll would pay (sick always; other kinds when a day prices above 0%) is refused while positive payable attendance exists on one of its rostered leave workdays; attendance arriving later raises one T-7 item per person/date, holds that person's payroll at zero and blocks freeze/close. Rest days, public holidays and unrostered dates in the range never conflict; unpaid/all-zero leave never conflicts.
- **Correcting an approved leave (PD-772):** approved leave stays final to approve/reject/cancel. When the employee genuinely worked, P-5 «تصحيح إجازة معتمدة» (`payroll.leave.correct`) proposes cancel or retained sub-ranges with reason `employee_worked` and a note; a second user (`payroll.leave.correct_approve`, not the proposer or their delegate) approves or rejects; the proposer may withdraw. Removed dates must be attended or non-working; retained dates must be unattended. Approval supersedes the original (kept with its snapshot), creates replacement approvals, reverses and re-takes balance, queues classification, stales/outdates payroll runs (PD-774) and closes the T-7 items by re-measurement. Refused for dates in proposed/closed months (withdraw/reopen first). Later same-year requests keep their tier snapshots; the dialog lists any whose tier position shifts.
- **Verify success:** A-7 shows the type with its ladder; S-1 shows the balance; P-5 shows the decision.
- **Evidence tier:** c (L5 §3 "Payroll preparation", A-7/P-5).

---

## WF-10 — Holiday calendar → pattern/classification/recognition

- **Trigger:** a public holiday.
- **Prerequisites:** a holiday calendar for the year.
- **Screens:** **A-8** «تقويم سنة جديدة» → «عطلة جديدة» → «تأكيد العطلة» → recognition matrix → «أرشفة».
- **Key actions:** `POST /holiday-calendars` (one per entity/year, `0200:593`); `POST /holidays` (one row/day, client sends `block_id`/`length_days`/`day_index`, `:527-547`); confirm/unconfirm; `PUT /holidays/:id/recognition` (upserts and fires classification hooks, `holiday.service.ts:258-303`); archive/unarchive. **Create converts matching `pattern_day.day_kind` `work → public_holiday` and awaits `drainRefreshQueue` so classification/المطلوب refresh in-txn (`holiday.service.ts:189-200`); archive reverts and drains (`:306-324`); unarchive re-converts (`:334-345`). Confirm/unconfirm stamp per member in one txn, one audit event per row (`:356-383,651-745`; `0610:37-78`). The UI archives/restores block members sequentially (`A08Holidays.tsx:465-496`).** Payslips untouched; the next run re-reads `day_classification` (`A08Holidays.tsx:146-162`).
- **Output:** `holiday` rows; `pattern_day.day_kind` flips work↔public_holiday; `client_holiday_recognition` (PK `(commercial_contract_id, holiday_id)` = per contract, `0200:617-626`).
- **Approvals / SoD:** none; archive/unarchive/unconfirm are **impact-gated** and refuse a settled-payroll month (`HolidayInPaidPayroll`, `holiday.service.ts:555-633,716-721`); **no reason text is collected** — the impact meaning is shown instead (`A08Holidays.tsx:163-182`); confirm is disabled while `locked || loading || impact.isError || !row || pending` (`:218`).
- **Downstream effects:** R-7 المطلوب, R-10 variance, B-5 billing face, P-2 payroll, classification (`holiday.service.ts:189-200,258-303`).
- **Exceptional branches:** missing recognition rows are reported, not written — DD-8 default `resolved_recognised: true` (`holiday.service.ts:442-447`); a holiday block touching a month already PAID is locked (`payroll_paid`, PD-482); `HolidayInPaidPayroll` 409 detail `paid_period_refs` surfaced («الأشهر: …», `A08Holidays.tsx:92-95,1078-1080,961-963`); a new-holiday block is pre-checked against paid payroll (`:372-380`); impact tiers `none/rosters/calculations/payroll_unpaid/payroll_paid` (`:98-132`; `contracts/src/rostering/holiday.ts:133-161`); the archive filter is a client-side projection while paging is server-side (`:288-296`); a contract with no recognition row is reported but never written (`holiday.service.ts:442-447`).
- **Verify success:** calendar badge «مؤكد/مؤكد جزئياً/غير مؤكد»; impact tiers in the modal; recognition cells «معترف / غير معترف / لم يُجب العميل بعد» (`:727`).
- **Evidence tier:** **d** (L5 §3 "Public holidays"; run-02 B01 on real Maint May; A-8 archive/add/confirm + CL-07 recognition).

---

## WF-11 — Travel-time matrix → geographic implausibility

- **Trigger:** need to detect impossible punch sequences between sites.
- **Prerequisites:** sites with coordinates.
- **Screens:** **A-20** edit cells → «حفظ التعديلات»; results surface in **T-7**.
- **Key actions:** set minimum minutes per site pair (preview then commit, keyed by sorted unordered pair).
- **Output:** `travel_time_matrix` rows.
- **Approvals / SoD:** none; `0` is a legal «لا حدّ» distinct from empty «not evaluated».
- **Downstream effects:** server geographic check (`0304:198-217`); T-7 `geographic_implausibility`.
- **Exceptional branches:** unevaluated cells are counted in `pairs_not_evaluated` (target zero); A-20 always loads the full matrix ignoring its server `site` filter.
- **Verify success:** coverage KPIs (`pairs_not_evaluated` → 0, `sites_without_geo` → 0).
- **Evidence tier:** c (L5 §3 "Fingerprint devices" family; A-20).

---

## WF-12 — Notification flow (generate → deliver → read)

- **Trigger:** any producer event (assignment, escalation, rejection, close-state change, device-silent, invitation, reverification, delegation, client-approval-pending, batch-completed, close-target, contract-expired, classification-missing).
- **Prerequisites:** a recipient account.
- **Screens:** **N-1**; badge in StatusBar/TopBar.
- **Key actions:** filter by kind/read, mark one/all read.
- **Output:** `notification` rows + dedupe side rows + post-commit SSE push.
- **Approvals / SoD:** none; recipient is always the session's own account.
- **Downstream effects:** the N-1 list and unread count; the SSE badge rises (`StatusBar.tsx:35-49`).
- **Exceptional branches:** the `invitation` notification sets no `link` (drawer offers only «إغلاق») and fires only for external invites with a sponsor (`external.service.ts:591-605`); TopBar's bell badge is hardcoded «7» while StatusBar shows the live count.
- **Verify success:** the N-1 list and unread count; the SSE badge rises.
- **Evidence tier:** c (L5 §3 "Notifications").

---

## WF-13 — Field onboarding to employable person (E-7 → HR queue → approved person)

- **Trigger:** a site engineer/HR meets a worker in the field and starts E-7.
- **Prerequisites:** a `site` (`onboarding_draft.site_id NOT NULL`, `0104:87`); the actor needs `identity.onboarding.create`.
- **Screens in order:** **E-7** (capture → draft → documents → OCR → submit) → E-7 review panel / HR queue → approve or reject.
- **Key actions:** `POST /onboarding` creates the draft `person(status='draft')`; document upload; OCR; submit (`identity.onboarding.submit`); approve (`identity.onboarding.approve`) mints the master job number and promotes to `probation`.
- **Output:** a `person` with a `master_job_number` and an `internal_reference` identifier, visible in E-1; a candidate for a contract in E-3.
- **Approvals / SoD:** site roles (site_manager/site_supervisor/department_head/data_entry) hold create+submit but NOT approve/reject; approval and rejection are HR alone (`matrix.ts:1261-1287`). The service refuses `PUT /onboarding/{id}` once approved (`onboarding.service.ts:203-211`).
- **Downstream effects:** E-1/E-2 (file), E-3 (contracts), then rostering (WF-18).
- **Exceptional branches:** rejected → «تصحيح وإعادة الإرسال» (`E07:584-597`); a draft is not employable and cannot hold a contract (`contract.service.ts:116-127`); offline blocks submit/capture (`E07:791-800`); OCR is advisory only (`onboarding.service.ts:264-268`).
- **Verify success:** E-7 review shows «اعتُمدت» + the minted job number (`E07:570-578`); E-1 lists the person as «تحت التجربة».
- **Evidence tier:** c (L5 §2 E-7).

---

## WF-14 — Bulk mobilization surge (E-8 → persons + contracts)

- **Trigger:** a project needs hundreds of workers at once.
- **Prerequisites:** a `site`; `attendance_type`; job titles in the catalog; actor has `identity.mobilization.create`.
- **Screens in order:** **E-8** alone (paste rows → «معاينة الكشف» → «تثبيت الكشف»).
- **Key actions:** `POST /mobilization/batches` (preview, creates nobody) → `POST …/{id}/commit {preview_hash}`.
- **Output:** `new_person` rows become persons (`probation`) + daily contracts; readiness chips become tag memberships; `duplicate_candidate`/`invalid` rows are left for a human with no creation (`mobilization.service.ts:411-485`).
- **Approvals / SoD:** create vs commit are separate codes (`identity.mobilization.create` / `.commit`); both held by the same site/PM roles per the matrix, so the guard is the preview hash, not a different person.
- **Downstream effects:** E-1/E-2/E-3; then rostering.
- **Exceptional branches:** a `شهري`/`شفتات` batch is refused because the sheet rate is daily (`mobilization.service.ts:132-152`); `PreviewStale` on a moved population (`:361-374`); no reopen — a wrong sheet means a new batch (`E08:352-361`).
- **Verify success:** commit result badges `أُنشئ`/`مطابق لسجل قائم`/`مرشّح تكرار`/`غير صالح` (`E08:103-108`); E-1 then lists the new persons.
- **Evidence tier:** c(+d) (L5 §2 E-8; real shutdown `المباشرات` sheet, 118 workers, undated).

---

## WF-15 — Employment contract lifecycle (E-3)

- **Trigger:** a contract is needed for an approved person, or a rate/period changes, or the contract ends.
- **Prerequisites:** person (not draft), site, job title; for close a live reason code.
- **Screens in order:** **E-3** only (create / amend / close / set-primary / allowances).
- **Key actions:** `POST /persons/{id}/contracts`; `POST /contracts/{id}/amend` (close+successor sharing zero days); `POST /contracts/{id}/close`; `set-primary`; allowance create/amend/end.
- **Output:** dated contract rows; exactly one live primary (PRD-INV-20/BR-9c); recurring allowances as separate effective-dated rows.
- **Approvals / SoD:** create/amend/close held by `project_manager` + `hr`; `set_primary` **hr only** (`matrix.ts:1161-1184`); allowance manage `project_manager` + `hr` (`matrix.ts:1196-1201`). Reason codes are mandatory on close and on allowance writes.
- **Downstream effects:** rostering (assignment requires a contract), payroll/attendance.
- **Exceptional branches:** same-post overlap → 409 inline on the date fields (`identity.ts:392-397`); broader overlap → advisory warning, saves (`E03:607-624`); `مقطوع` is never OT-eligible (`common.ts:193-206`); closed-month amend/close refused 409 `PeriodClosed` (E2E-013).
- **Verify success:** the row and «اعتُمد التعديل — صفّان بتاريخين، بلا يوم مشترك» (`E03:626-659`).
- **Evidence tier:** c(+d) (L5 §2 E-3).

---

## WF-16 — Duplicate resolution (E-5)

- **Trigger:** duplicates detected by scan or offered by the system on a NID collision.
- **Prerequisites:** `identity.merge.read`; reason codes loaded.
- **Screens in order:** **E-5** (scan → select pair → choose survivor → preview → execute).
- **Key actions:** `POST /persons/merge-candidates/scan`; `POST /persons/merge/preview`; `POST /persons/merge` (reason code + note ≥3 + ack + matching preview hash); `…/dismiss`.
- **Output:** one surviving person; the merged row archived with `merged_into_person_id`; the job number redirects to the survivor; movers relocated.
- **Approvals / SoD:** read `project_manager`/`internal_auditor`/`hr`; preview HR (+super_admin); execute and dismiss **HR alone** (`matrix.ts:1202-1228`).
- **Downstream effects:** all person-scoped data (contracts, identifiers, attendance, payroll) moves to the survivor (`merge/movers.ts:191-645`).
- **Exceptional branches:** stale preview → 409; identifier collisions closed at merge date; exclusion-constraint collision → 409 (`merge.service.ts:101-119`); self-merge refused (`identity.ts:753-767`); two primaries → raw 500 (QA-161).
- **Verify success:** «اكتمل الدمج» callout naming survivor/merged (`E05:263-286`); the merged job number later resolves to the survivor in E-1's F3 lookup.
- **Evidence tier:** c(+d) (L5 §2 E-5).

---

## WF-17 — Device/badge → person mapping (T-5 import → E-4 → attendance)

- **Trigger:** the attendance importer meets a badge that resolves to nobody, or a new badge must be pre-registered.
- **Prerequisites:** an approved (not draft/archived) person; for manual add a device from A-15 or a site.
- **Screens in order:** **T-5** import console (quarantine row «ربط البطاقة بموظف») or **T-7** unknown-badge callout → **E-4** → back to the batch.
- **Key actions:** `POST /identity/unresolved-badges/{id}/map` (creates a `client_badge` scoped to the sighting device, `unresolved-badge.service.ts:145-158`); manual `POST /persons/{id}/identifiers`; `mark-foreign`; `dismiss` (reason).
- **Output:** a live `person_identifier`; quarantined punches reprocessed (`unresolved-badge.service.ts:185-186`).
- **Approvals / SoD:** read broad; map/mark/dismiss held by `hr` + `data_entry` (`matrix.ts:1245-1250`).
- **Downstream effects:** attendance import resolution (`identity.resolve.run`, HR only, `matrix.ts:1232-1237`).
- **Exceptional branches:** draft/archived person → 422; already-owned badge within the same `(kind,value,scope,period)` → 409; a badge held elsewhere shows «عرض ربط «{name}» لإنهائه» (`E04:980`); the device picker needs `attendance.device.manage` OR `attendance.import.run`, which E-4's own write roles (`hr`, `data_entry`) lack — a free-text fallback patches it (`E04:857-872`).
- **Verify success:** the queue row leaves `open` (`مربوطة`/`بطاقة شركة أخرى`/`مستبعدة`) and the reprocess note names the batch (`E04:84-124`).
- **Evidence tier:** c(+d) (L5 §2 E-4; run-01 B06).

---

## WF-18 — Roster definition → assignment (R-1 → R-2 → R-3 → R-5)

- **Trigger:** a site's roster must be defined and men assigned.
- **Prerequisites:** `shift_types` (R-1); a `cycle_definition` scoped to the site (+dept) (R-2); a generated or authored `roster_pattern` for the period (R-3/R-4); an `employment_contract` (person+site+job title) whose department matches. Full chain in DEPENDENCIES §1 Q2.
- **Screens in order:** **R-1** «أنواع الشفتات» → **R-2** «تعريفات الدورات» (`توليد`) → **R-3** «سجل الأنماط» (inspect / mark duplicates) → **R-5** «خط زمن الإسنادات» (`إسناد جديد`). **R-4** «الخطة السنوية» generates monthly slices from a yearly plan.
- **Key actions:** `POST /shift-types`; `POST/PUT /cycles`; `POST /cycles/{id}/generate`; `PUT /assignments` (open or split); `POST /assignments/{id}/close`.
- **Output:** a dated `pattern_assignment` per contract; many derived projection caches (`rostering_projection`) refreshed by the queue.
- **Approvals / SoD:** shift-type write/retire, cycle write/generate, pattern write/mark-duplicate and assignment write/close are distinct codes; the matrix distributes them across `super_admin`/`project_manager`/`site_manager`/`hr`.
- **Downstream effects:** R-7 `المطلوب`, attendance (T-1/T-2), payroll, billing.
- **Exceptional branches:** pattern scope/department mismatch → 422; personal pattern to another person → 409; overlapping segment → 409 (`assignment-support.ts:161-216`); generated pattern days cannot be edited → 409 `GeneratedPattern` (`pattern.service.ts:337-350`); `PUT /assignments` on a segment's own start → 409 (Q-P2-1, open).
- **Verify success:** R-5 renders the segment («فُتح مقطع الإسناد» / «قُسِم المقطع القائم وفُتح المقطع الجديد»); R-7 recomputes.
- **Evidence tier:** c(+d) (L5 §3 cycles/patterns/assignment).

---

## WF-19 — Flip (R-6) and its audit trail (R-11)

- **Trigger:** a roster must change pattern from a date forward.
- **Prerequisites:** a live pattern for scope/period; actor has `rostering.flip.preview`.
- **Screens in order:** **R-6** setup → R-6 `معاينة الأثر` → R-6 `تأكيد القلب` → **R-11** `أيام الانتقال`.
- **Key actions:** `POST /flips?preview=true`; `POST /flips` (preview id + reason).
- **Output:** the covering assignment closed at `effective_from`, a new segment on the new pattern, `transition_day_override` rows, a `flip_event`, refreshed projections.
- **Approvals / SoD:** `site_manager` may preview and may **not** confirm; confirm is refused by name (`rostering.flip.confirm`) — `flip.controller.ts:50-53,159-164`, `matrix.ts:1554-1570`.
- **Downstream effects:** R-5 (segment), R-11 (audit rows), R-7 (recomputed المطلوب), T-13 roster-mismatch detector (PD-546).
- **Exceptional branches:** backdated date → 409 `BackdatedFlip`; stale preview → 409 `PreviewStale` + «معاينة جديدة»; empty reopen list is explicitly not "nothing reopens" (`R06:401-407`); QA-107 (`split_at_handover` on a rest day crashes 500).
- **Verify success:** «تم تأكيد القلب» (`R06:435-439`) and the row in R-11.
- **Evidence tier:** c (L5 §3 "Roster flip").

---

## WF-20 — Client declaration → variance (R-9 → R-10)

- **Trigger:** the client's plan arrives (import or typed sheet).
- **Prerequisites:** a commercial contract, a department, a period; `rostering.declaration.import`.
- **Screens in order:** **R-9** «إدخال إعلان العميل» / import (`معاينة` → `تأكيد الاستيراد`) → map each code to an internal pattern → **R-10** «فروقات الروستر».
- **Key actions:** `POST /client-roster-declarations/import` (preview then `?confirm=true`); `PUT …/{id}/mapping`.
- **Output:** declaration rows (add/update, never delete); a mapped pattern per code; the variance table.
- **Approvals / SoD:** import/set-mapping only `super_admin`/`project_manager`/`site_manager`; `data_entry` explicitly denied (`matrix.ts:1622-1649`, `0208_declaration_import_not_data_entry.sql:12-14`).
- **Downstream effects:** R-10 (declared vs employed); P-3 classification (out of lane).
- **Exceptional branches:** pattern not of the declaration's department → 422; unmapped codes highlighted (`R09:423-425`); the priced column is a phase-7 stub; seed writes `'12*2'` but the validator refuses it (422, L6:69).
- **Verify success:** «تم الاستيراد — كُتب على الجدول» (`R09:417-419`); R-10 shows the gap (a gap of zero is "no difference", a true negative).
- **Evidence tier:** c(+d) (L5 §2 R-9/R-10; Maint/JPMC roster sheets).

---

## WF-21 — Special period → projections (R-8 → R-7)

- **Trigger:** a reduction window (e.g. Ramadan) affects required hours.
- **Prerequisites:** a site; a pattern for the site's months (optional).
- **Screens in order:** **R-8** «إضافة نافذة خاصة» → **R-7** «عرض المطلوب».
- **Key actions:** `POST/PUT /special-periods`.
- **Output:** a dated window with payroll face (and optional billing override); the projection walk applies it on the next read.
- **Approvals / SoD:** write `super_admin`/`project_manager`/`site_manager`; readers broader (`matrix.ts:1586-1599`).
- **Downstream effects:** R-7's المطلوب changes for the affected month.
- **Exceptional branches:** overlapping window → 409 naming the conflicting window; `scope_kind` is hard-coded `'site'` in the UI although the DB accepts legal_entity/client/site/department.
- **Verify success:** R-7's المطلوب changes for the affected month.
- **Evidence tier:** c (L5 §2 R-8).

---

## WF-22 — End of service (E-10)

- **Trigger:** an employee leaves.
- **Prerequisites:** a person with a `hire_date`; a monthly-wage last contract.
- **Screens in order:** **E-10** «احتساب» → «اعتماد التسوية والصرف» (preview) → settlement write (phase 5/T13, not on this screen).
- **Key actions:** `GET /eos/{id}`; `POST /eos/{id}/terminate`.
- **Output:** an upserted `eos_accrual` row + a settlement preview. **No settlement row is written here** (`eos/service.ts:372-396`).
- **Approvals / SoD:** read `payroll.eos.read`; terminate `payroll.eos.terminate` (`payroll-tax-eos.controller.ts:63,73`).
- **Downstream effects:** the later settlement write (T13) consumes the accrual.
- **Exceptional branches:** `فصل تأديبي` triggers a legal-review callout, values unchanged (`E10:159-163`); daily/hourly last contract → 422 `eos_wage_base_unsupported`; QA-157 (`ss_enrolled_from` NULL → EOS 0).
- **Verify success:** «معاينة التسوية جاهزة» + the four settlement stats (`E10:267-297`).
- **Evidence tier:** b (L5 §2 E-10; no EOS evidence in any customer file).

---

## WF-23 — Financial account read (E-6)

- **Trigger:** a query about advances/suspense/leave for a person.
- **Prerequisites:** a person id.
- **Screens in order:** **E-6** only; read-only. Returns empty until phase 5 (`person.controller.ts:213-263`).
- **Key actions:** none (no form, no mutation, no confirm).
- **Output:** none.
- **Approvals / SoD:** none.
- **Downstream effects:** none.
- **Exceptional branches:** loading, genuinely-empty and failed are three distinct renders; QA-17 notes E-6 returns literals for every person despite P5 landing.
- **Verify success:** the phase-5 note («تصل بيانات هذا القسم مع المرحلة 5 …») is the correct empty answer.
- **Evidence tier:** b (L5 §2 E-6).

---

## WF-24 — Import a fingerprint file → punches → records → classification (T-5)

- **Trigger:** an operator uploads a file on T-5.
- **Prerequisites:** an active import template (system templates seeded `0320:141-181`); a device registered for device formats (and named for `filo_xls`, V-L3-1); a site for `csv_upload`; the file.
- **Screens in order:** **T-5** (upload/preview/confirm) → T-5 cleaning report → **T-7** (quarantine) or **E-4** (badge mapping) → **T-1**/**T-4** (records) → **T-7** (midnight/OT) → **P-11** (close).
- **Key actions:** `POST /import-previews` → `POST /import-previews/{id}/confirm` → server runs `ingest` → `clean` → `resolve` → `pair` → `attribute` → `payable` → enqueue classification (`import.service.ts:1960-1991`).
- **Output:** `import_batch` + `punch_event` + `punch_pair` + `attendance_record` + `classification_request`.
- **Approvals / SoD:** import is `attendance.import.run` (project/site manager, not supervisor — `matrix.ts:1722-1727`); punch pairing is the supervisor's (`matrix.ts:1713-1717`); adjustments are a different role from capture (`matrix.ts:1704-1709`).
- **Downstream effects:** classification, payroll (payable seconds), billing, T-7 queue.
- **Exceptional branches:** duplicate checksum → existing batch, 200 (`import.service.ts:1682-1687,1857-1858`); unknown device serial → whole batch `failed` for non-FILO sources (V-L3-1; `:1730-1758`); declared-window rejection → warning, not drop (`:140-165`); pipeline failure after ingest commit → batch marked `failed` but punches/pairs kept (`:1992-2021`).
- **Verify success:** T-5 batch status + cleaning report counts; T-1/T-4 records; coverage callout.
- **Evidence tier:** **d** (L5 §3 "Attendance import"; real Transaction_July, FILO_20260815).

---

## WF-25 — Attendance → classification (W2)

- **Trigger:** import (async `classification_request`), an interactive write (synchronous hook), a rule activation, or a manual enqueue/run.
- **Prerequisites:** an activated rule set with `classification_source` (+ `midnight_ph`, `ot_authorization`); attendance records.
- **Screens:** **T-1**/**T-4** coverage callout «صنِّف الآن»/«أعد التصنيف»; **T-7** for `midnight_ph_choice`/`unauthorised_overtime`; **P-11** for the coverage gate.
- **Key actions:** `POST /classification/run|reclassify`, `POST /classification/requests`, `POST /classification/midnight-ph/{id}/decide`.
- **Output:** `day_classification`, `person_day_classification`, `classification_run`, queue items.
- **Approvals / SoD:** `classification.run.execute` is held by `payroll_accountant`/`project_manager`, not field roles (`matrix.ts:1828-1833`); `classification.midnight_ph.decide` adds `hr` (`matrix.ts:1837-1839`).
- **Downstream effects:** payroll prices the buckets; billing lines; T-1/T-4 totals.
- **Exceptional branches:** no active rule set → coverage `failed`; ambiguity/no-rule → subject **halted**, prior classification untouched (`runner.ts:835-863,947-952`); unregistered source → halt (`sources/index.ts:44-53`); locked period → `locked_skipped` (`runner.ts:843-847`); E2E-004 phantom holiday was fixed in code (`runner.ts:1304`).
- **Verify success:** T-1/T-4 bucket totals; coverage status complete/partial/none/stale/empty (`coverage.ts:80-88`).
- **Evidence tier:** **d** (L5 §3 "Classification").

---

## WF-26 — Daily capture and sign-off (T-2 online, T-10 offline)

- **Trigger:** supervisor opens a day's sheet.
- **Prerequisites:** department + day; a `daily_sheet` row; reason codes; for T-10 a cached reference slice.
- **Screens:** **T-2** (online) or **T-10** (offline) → **T-11** (replay) → **T-9** (print) → **C-1** (client portal).
- **Key actions:** manual entry/adjustment, accept out-of-roster, sign (`POST /daily-sheets/{id}/sign` or a `sheet_sign` outbox command).
- **Output:** records + a signed `daily_sheet`; offline commands replayed by `POST /sync/outbox`.
- **Approvals / SoD:** signing requires `.manage`; `signed_sheet.read` may print but not sign (`daily-sheets.controller.ts:47`).
- **Downstream effects:** classification, payroll, billing; the client's own view is C-1.
- **Exceptional branches:** offline conflict → `sync_conflict` queue item, both versions retained, never last-writer-wins (`sync.ts:563-593`); stale slice → degrade, never refuse (`sync.ts:326-352`); sign-off does not lock through the offline channel on T-2 (T-10 handles offline).
- **Verify success:** sheet status chips; T-11 receipts (`applied/duplicate/conflict_queued/rejected`).
- **Evidence tier:** c (L5 §3 "Daily sheet signing").

---

## WF-27 — Exception resolution (review queue T-7)

- **Trigger:** a detector raises a queue item.
- **Prerequisites:** a `queue_sla` rule (due/escalation/block); the underlying data fixable on its own screen.
- **Screens:** **T-7** → the fixing screen (**T-6**, **T-1/T-2/T-8**, **E-4**, **A-17**, **P-4**) → T-7 resolve.
- **Key actions:** assign/defer (date+reason)/escalate/resolve (admissible kind per queue kind).
- **Output:** resolved `review_queue_item`.
- **Approvals / SoD:** no explicit second-approver gate inside T-7; close-blocking is derived from the rule.
- **Downstream effects:** P-11 close (only `unauthorised_overtime` and `negative_rest_gap` block by rule; plus `classification_missing` from live coverage) (`close/support.ts:194-305`; `queue.ts:51-65`).
- **Exceptional branches:** closed period → read-only («الشهر مقفل — التصحيح عبر الفروقات», `T07:648`); `negative_net` routes to the payslip (`T07:653-665`); `detector_shipped=false` kinds greyed «لم يُشحن الكاشف بعد»; `unassigned` filter has no URL parameter; QA-124 (auto-picks first reason), QA-117 (undecided midnight choice does not block close).
- **Verify success:** rail counts, item status, close blocker list.
- **Evidence tier:** c(+d) (L5 §3 "Daily review / queues"; run-02 C15/D09/D302).

---

## WF-28 — Device estate and pulls (A-15 / T-12 / T-5)

- **Trigger:** scheduled or manual pull; a new fingerprint reader at a site; a silence alert.
- **Prerequisites:** a registered device bound to a site; credentials for polled devices.
- **Screens:** **A-15** (enrol/edit/retire), **T-12** (health/pull), **T-5** (device picker).
- **Key actions:** enrol (serial, model, site, location, card-attribution source, poll minutes), retire (reason); `POST /devices/{id}/pull` with no client window (`device.ts:322-339`).
- **Output:** `device` rows; punches resolve their site via `device.site_id`; `device_pull`/`device_alert`.
- **Approvals / SoD:** none; retirement is a status change, never delete (INV-10).
- **Downstream effects:** T-5 import batches, T-12 device health, E-4 unresolved-badge mapping, T-7 queue items, A-20 travel pair.
- **Exceptional branches:** no credentials → `skipped_no_credentials`, not a successful zero (`device.ts:492-503`); not polled → no silence alert (`device.ts:377-409`); an unknown serial fails the batch at the database for non-FILO sources (V-L3-1); T-12's alert-rule editing and «إعلام الآن» are local-only toasts while `PUT /devices/alert-rules` exists server-side (`T12:139-146,320-321,336,397`).
- **Verify success:** device appears with its site; cards dialog lists the serial's badges; T-12 silence/punch counts/alerts.
- **Evidence tier:** c(+d) (L5 §3 "Fingerprint devices").

---

## WF-29 — Payroll monthly cycle (the core flow)

- **Trigger:** a month is open; attendance approved and classified.
- **Prerequisites (L4 §1.4 Q1; L3 W5):**
  - **An OPEN subject:** an `accounting_period` with `status ∈ {open, reopened}` (`run/service.ts:143-149`), or a `pay_cycle` (`:157-171`). A month with no row yet is **created `open` by the first run** (PD-400, `run/service.ts:110-133`). A `proposed`/`closed` period is 409 `PeriodClosed` (`:143-148`; P-2 hides the start button, `P02PayrollRun.tsx:572-573`).
  - **An active system rule set** effective at the month's last day; else `NoRuleResolves` (`run/service.ts:174-194`).
  - **Complete live classification coverage** for the run's own contract/period population (`run/service.ts:222-299`); any `missing + stale > 0` throws `ClassificationIncomplete` (409) and audits a `reject` (`:609-638,475-500`). The only way through is `classification_override` **plus** `payroll.run.override_classification` **plus** a mandatory reason (`:639-692,336-380`).
  - **An active person/contract/attendance/roster/rule population** (`run/inputs.ts:19-32`); a missing/ambiguous rule per subject is a per-subject HALT (`P02PayrollRun.tsx:96-160`; `run/service.ts:931-977`).
  - **For close/versioning:** a completed payment run (see WF-30/WF-51).
- **Screens in order (L4 WF-1):** **P-1** (matrix: open + blockers) → **P-2** (run audit → results → resolve halts, possibly override, record negative-net decisions) → re-run post_audit → payment version → **P-3** (compare versions) → **P-4** (per-person payslip review; overrides) → **P-7** (فروقات) → **P-12** (assemble + settle) → **P-10** (disbursement) → **P-11** (close). **P-1/P-11 consume attendance/classification** (L3 W5).
- **Key actions:** start run (compute); record negative-net decision; propose/approve close. **The month-end review collectBlockers reads open queue items (resolved `blocks_close`), the live 0408 coverage for the department-month, and halted slips (`close/support.ts:194-360`)** (L3 W5).
- **Output:** payslips, settlements, one payment instruction per settlement, a frozen payment run; the collection yields a blocker list with owners (L3 W5).
- **Approvals / SoD:** run compute = accountant; negative-net/line-override propose+apply = accountant, approve = governing side (a **DIFFERENT** actor); close propose = accountant ONLY, approve = governing side and **NEVER** the accountant (`matrix.ts:1916-1931`; `periods.service.ts:69,182-186`; segregation survives delegation `:185-193`); release of a held payment = a different actor (`instruction.service.ts:323-332`); the classification waiver `payroll.run.override_classification` is held only by super_admin + project_manager, accountant denied (`matrix.ts:1870-1877`); the classification-gate owner defaults to `payroll_accountant` (`coverage-reconcile.ts:27-37`) (L3 W5).
- **Downstream effects:** billing (`billing_line` reads completed/frozen runs), profitability, RP-3/RP-4. **A closing month is refused while any blocker stands** unless an approved override waves a single item (`close/support.ts:168-177`) (L3 W5).
- **Exceptional branches:** classification-incomplete refusal + guarded override; halted slips (11 reasons); rerun after fail/halt (new row, `resumed_from_run_id`, PD-374); negative-net decision (carry / employer-bears / documented suspension); overrides refused at proposal time on a frozen run; **a classification-coverage gap raises/repairs a `classification_missing` item (`coverage-reconcile.ts:100-296`)**; **closed months skip reclassification (`classification-coverage-reader.ts:81-95`)**; E2E-010 (slip-summation across versions — fixed); E2E-R02-013 (overrides dropped on re-run — fixed `e1bb5106`); E2E-R02-009/012 (negative-net halt not clearable — fixed `efa132b2`).
- **Verify success:** P-2 run status `completed`; P-11 status badge; P-10 instruction status; P-4 slip status; **P-11 blocker list with owners** (L3 W5).
- **Evidence tier:** **d** (L5 §3 "Payroll run"; corpus cell-level on 10 workbooks; run-02 May Maint).

*(The run-rerun/version chain and the close+withdraw path are given their own entries WF-51 and WF-30; negative-net and overrides their own WF-50 and WF-49.)*

---

## WF-30 — Month close (incl. withdraw) — PD-547 / E2E-009

- **Trigger:** payment run complete; operator proposes close.
- **Prerequisites:** latest payment run frozen in P-2; all positive slips settled in P-12; current P-10 file(s) for positive instructions; no close blockers; a close-policy role (PD-689…691).
- **Screens:** **P-11** propose → (optionally «سحب الاقتراح») → approve.
- **Key actions:** freeze the final payment run in P-2 with a reason → settle in P-12 → generate current P-10 files → `propose-close`, `approve-close` (snapshots the already-frozen run), `withdraw-close`, `reopen`, `override-blocker`.
- **Output:** `status='closed'`, a frozen snapshot, an `approval_action` row, a `close_state_change` notification.
- **Approvals / SoD:** approver ≠ proposer and not a delegate of the proposer (`periods.service.ts:188-193`); row-level `accounting_period_segregation` CHECK (`0502:53`); `payroll.period.propose_close` vs `.approve_close` matrix-split (`matrix.ts:2633-2639`). The Row-01 verification confirmed the proposer's approve button is enabled but the server refuses with 403 (`VERIFICATION-REPORT.md:69`) — a UI-affordance gap, not a security hole.
- **Downstream effects:** all post-close locks (DEPENDENCIES; L4 §1.4 Q2); billing may proceed.
- **Exceptional branches:** a halted or completed-but-unfrozen latest run cannot be proposed for close — finish P-2 freeze and its P-12/P-10 dependants first (`run_not_frozen`); withdraw an existing proposal before corrections. E2E-013/014/015/016 post-close gaps remain open in the QA registers.
- **Inputs changed after freeze (PD-774):** an allowance change or an approved-leave correction after the payment freeze marks the frozen run outdated (P-2/P-11 show the cause and time); propose/approve, P-12 and P-10 refuse it. While a close is proposed the change itself is refused (E-3 allowance write, leave correction): withdraw the proposal first. Remedy: start a new payment sequence (it carries the outdated run's P-7 components) → freeze → settle (unsent settlements refresh) → void a generated file with a reason and regenerate → propose/approve. If money was already transmitted, the new freeze records a per-person transmitted difference; a non-zero one must be acknowledged with a reason on P-11 (`payroll.settlement.settle`) before close; it holds only that person's settlement and file, never the rest of the run, and is later carried as a G-19 فروقات line linked on P-7. Open leave/attendance conflicts (PD-771) are non-overridable close blockers.
- **Verify success:** P-2 frozen status; P-12 settled result; P-10 current file; P-11 status badge, frozen-run snapshot, and audit timeline.
- **Evidence tier:** c (L5 §3 "Month close", "Rerun / withdraw").

---

## WF-31 — Advances lifecycle (P-6)

- **Trigger:** an open request window.
- **Prerequisites:** a person; a window open (`payroll.advance.request`).
- **Screens:** **P-6** (request → review → approve → voucher → disburse → installments/reschedule); recovery/write-off; feeds **P-4** `advance_repayment` lines.
- **Key actions:** each step invalidates `['advances']`; disburse materialises `advance_installment` rows (`advances/service.ts:306-408`).
- **Output:** `advance` + `advance_installment` rows; deduction lines on the payslip.
- **Approvals / SoD:** the five step permissions are held by different role sets: request = site_manager/department_head/hr/payroll_accountant; review = accountant; approve = super_admin/project_manager/hr; voucher/disburse = accountant; write-off = super_admin/project_manager (`matrix.ts:2024-2070`); write-off additionally requires a reason AND a second registered approver distinct from the actor (`recovery.service.ts:60-218`); recovery stages are ordered (`رُصد → تم التواصل → جُدول الاقتطاع → صُعِّد → إجراء قانوني → مغلق`).
- **Downstream effects:** P-4 deduction lines; P-12 settlement.
- **Exceptional branches:** voucher needs a non-blank unique `voucher_no` (INV-17); approve needs an `approved_amount`; disburse needs a voucher; rescheduling refuses closed/proposed months (`advances/service.ts:472-487,908-939`); QA-48 (reopen reassemble collision); E2E-R02-007 (instalment scheduling UI — fixed `214d4531`).
- **Verify success:** the advance status chips and the reconciliation gap empty state «لا توجد فجوات — كل الاقتطاعات مطابقة لسندات».
- **Evidence tier:** c(+d) (L5 §2 P-6; advances `سلف` 206 May rows).

---

## WF-32 — Internal transfers and settlement supersede (P-13)

- **Trigger:** hours/amount must move between payroll objects before settlement.
- **Prerequisites:** both source and target slips exist.
- **Screens:** **P-13** preview → create → apply (sensitive) → void.
- **Key actions:** `POST /internal-transfers/preview` (read-only), `POST /internal-transfers` (draft), `POST …/{id}/apply`, `POST …/{id}/void` (reverses, never deletes — INV-10).
- **Output:** `transfer_out`/`transfer_in` lines; both slips re-derived; any settlement containing either slip **superseded**, which requires **P-12** re-assembly (`transfers/support.ts:351-377`).
- **Approvals / SoD:** write = super_admin/hr/accountant; apply = super_admin/accountant (HR denied) (`matrix.ts:2002-2015`); apply is sensitive; a frozen run blocks apply (409 `PeriodClosed`, `transfers/service.ts:127-150,523-524,582-583`).
- **Downstream effects:** P-12 re-assembly; P-10 instruction.
- **Exceptional branches:** the form has no amount field (only hours; the amount branch is unreachable, D78); the period filter is a dead control; a preview failure silently stops the chained create.
- **Verify success:** the row status `draft`/`applied`/`void`; the drawer «أثر الحركة على الطرفين».
- **Evidence tier:** c (L5 §2 P-13).

---

## WF-33 — Billing monthly cycle (PD-543 gate)

- **Trigger:** month classified; run billing.
- **Prerequisites:** complete classification coverage (NO override); a completed/frozen payroll run for payroll-derived components.
- **Screens:** **B-1** run → **B-2** preview/create/issue → **B-4** profitability; corrections via **B-6**; **B-5** for the sheet/source view.
- **Key actions:** «تشغيل الفوترة», set billable, build invoice, issue (number), record non-labor usage (B-3).
- **Output:** `billing_line` rows, issued invoices, price lists (from accepted quotations B-7), snapshots.
- **Approvals / SoD:** invoice issue is a distinct permission from manage; client approval may gate issue with a sensitive override (`billing.invoice.issue_without_client_approval`, no UI); credit-note approve must differ from the preparer.
- **Downstream effects:** profitability, client portal, billing corrections.
- **Exceptional branches:** classification incomplete → red callout, no override; held/no-rate lines; a post-issue correction routed to credit note or next period; a stale draft → 409 `draft_stale`; a live issued invoice for the scope locks the period with a Link to B-6.
- **Verify success:** B-1 run counts, B-2 issued badge, B-4 snapshot KPIs.
- **Evidence tier:** c(+d) (L5 §3 "Billing"; P7 walk 125/127; AMCO hours matched to signed paper).

---

## WF-34 — Client portal approval (external realm)

- **Trigger:** an internal chain station completes and the next station is `client_rep`.
- **Prerequisites:** an opened `client_approval`; `client_approval_enabled`; in-scope department.
- **Screens:** **C-1** (daily) / **C-2** (monthly).
- **Key actions:** approve one, reject with reason, bulk approve except flagged.
- **Output:** `approval_action` rows + `client_approval` state; notifications. It never moves `attendance_record.current_station_id`.
- **Approvals / SoD:** `external_client_rep` view+act+batch; `external_client_admin` read-only (`matrix.ts:2358-2379`); staff roles denied by the realm prefix (`index.ts:244-248`); scoping is `client_id` from `external_user_link` PLUS a live `data_scope` row (foreign department → 403 and audited).
- **Downstream effects:** billing's client-approval gate may block invoice issue; payroll NEVER reads `client_approval` (`0602:47-58`).
- **Exceptional branches:** no item → «لم يصل بعد»; read-only sheet when `client_approval_enabled=false`; over-threshold batch `ExceptionsNotViewed` (the portal never writes a `station_view_receipt`, so the path is unreachable from the portal); a dual client station keeps the batch button enabled but the server refuses 409; an employee-month is approved day-by-day while the batch button approves the whole department-month (two granularities coexist).
- **Verify success:** row badges; the history drawer (C-1 only).
- **Evidence tier:** c (L5 §3 "Portals"; P6 browser).

---

## WF-35 — Credit-note / post-issue correction second approval

- **Trigger:** a post-issuance correction is detected or chosen.
- **Prerequisites:** an issued invoice and an eligible `invoiced` original line.
- **Screens:** **B-6** (with links from B-2's locked-period callout and back to B-2 on supersede notes).
- **Key actions:** «بدء تصحيح جديد»; correction route buttons «إشعار دائن»/«تسوية الفترة التالية»; credit-note «اعتماد»/«إصدار»/«إلغاء»; `routeCorrection` is the automatic path (draft invoice → adjust the draft; else policy `credit_note` → create and link a correction credit note; else `next_period_adjustment` → the next period's draft; a non-draft `client_choice` parks `awaiting_choice` + a queue item).
- **Output:** `credit_note` + correction + negative adjustment line + override/exception-ledger entry.
- **Approvals / SoD:** `credit_note_second_approver CHECK (approved_by IS NULL OR approved_by <> prepared_by)` (`0704:239`); `billing.credit_note.manage` vs `.approve` are matrix-split and the CHECK still forbids one ACTOR doing both (`0704:258`; `matrix.ts:582`); approve returns 422 `SecondApproverRequired` if preparer = approver (`credit-note.service.ts:422-428`).
- **Downstream effects:** B-4 profitability; the corrected document.
- **Exceptional branches:** the create wizard sends only `billing_line_id` (quantity overrides unreachable).
- **Verify success:** credit-note status `draft`/`pending_second_approval`/`approved`/`issued`/`void`.
- **Evidence tier:** c (L5 §2 B-6).

---

## WF-36 — Payment instruction hold/release (disbursement, P-10)

*(Split out of the original combined entry on orchestrator review; the override-ledger half is now WF-49.)*

- **Trigger:** a payment instruction must be held (a dispute / an unpaid settlement) or a held instruction released.
- **Prerequisites:** a settled settlement produced a payment instruction (P-12); a `person_disbursement_profile` for complete coordinates.
- **Screens:** **P-10** only.
- **Key actions:** hold (`موقف` / «إيقاف الصرف» / «حجز»); release («رفع الحجز»); channel-data PUT; `generate` → `export` → `transmit` → `recall`/`void`; the file query reads only `status='normal' AND payment_file_id IS NULL` — held money is excluded by construction (INV-13, `file.service.ts:385-404`).
- **Output:** hold inserts a `suspense_balance` + sets `status='موقف'` (`instruction.service.ts:279-306`); release clears the balance (`:310-359`); `payment_file` per scope × channel (`file.service.ts:109-178`).
- **Approvals / SoD:** hold = `disbursement.instruction.hold` (`disbursement.controller.ts:164`); release = `.release` (`:176`) and **must be a DIFFERENT actor than the holder** — `payment_instruction_hold_release_segregated CHECK (held_by IS NULL OR released_by IS NULL OR held_by <> released_by)` (INV-14, `0510:151`; `instruction.service.ts:52,323-332`); channel-data = `.channel_data.write` (`:187`); file generate/export/void = `.file.generate` (`:90,110,154`), transmit = `.file.transmit` (`:128`), recall = `.file.recall` (`:137`).
- **Downstream effects:** advances the exclusion equation; the generated file excludes held money; recall/void free instructions.
- **Exceptional branches:** a person without a disbursement profile gets a `cash` instruction with empty coordinates, listed `incomplete` (`instruction.service.ts:121-175`); recall moves instructions back to «موقف» with a recall suspense (`file.service.ts:281-329`); void frees instructions (`:331-381`); «إيقاف الصرف» targets `holdRow ?? currentRows[0]` — the first instruction, not all rows (`P10Disbursement.tsx:202-213`); the held card's «رفع الحجز» only renders when the held list is empty (`:592-596`); the in-session generated-file state is lost on reload (`:131,638`); after filing, an instruction cannot be re-coordinated — only recall/void frees it (`instruction.service.ts:258-277,377-393`).
- **Verify success:** the instruction status chips; the held card; the generated-file row.
- **Evidence tier:** c (L5 §3 "Exceptions/overrides ledger", "Overrides → exceptions ledger"; L4 §2 P-10).

---

## WF-37 — Roster change / assignment lifecycle (split, close, re-assign; cycle-backed PD-580)

- **Trigger:** a contract's roster must change without a flip preview/confirm — a mid-month reassignment, an end of a segment, or a new pattern chosen.
- **Prerequisites (L2 §2.16, §1.1 q2):** an `employment_contract` (person + site + job title; department must match, `0200:476-522`, `0311:327-382`); a `roster_pattern` for the site(+dept) and period (generated or authored); no overlapping segment (`pattern_assignment_no_overlap`, `0200:375-379`); post-0735 the stored pattern is the cycle's continuous pattern.
- **Screens:`** **R-5** (assignment timeline); **R-2**/**R-3** to inspect/choose patterns; **R-7** recomputes.
- **Key actions:** `PUT /assignments` (same call for «إسناد جديد» and «تقسيم المقطع»; body `{employment_contract_id, department_id, roster_pattern_id, valid_from, valid_to:null, reason:null}`, `R05:186-196,427-434`; `putAssignmentSchema` half-open `assignment.ts:24-43`); `POST /assignments/{id}/close` (sets exclusive `valid_to`, keeps the row — INV-10, `closeAssignmentSchema` `assignment.ts:45-50`). A write whose `valid_from` falls inside a standing segment **splits** it; else **opens** (`assignment.controller.ts:38-43`). `reason` is always `null` — R-5 imposes no reason rule.
- **Output:** dated `pattern_assignment` segments; refreshed `rostering_projection`; server runs `ensureCycleCoverage` then `drainRefreshQueue` in the same tx on put (`assignment.service.ts:337-351`), `drainRefreshQueue` on close (`:353-362`); client invalidates assignments + both projections (`rostering.ts:838-842,859-863`).
- **Approvals / SoD:** `rostering.assignment.write` (`assignment.controller.ts:44`) and `rostering.assignment.close` (`:56`) are distinct codes; the screen **never pre-checks** overlap — the DB EXCLUDE returns 409 `AssignmentOverlap` (`assignment-support.ts:50-51,168-170`).
- **Downstream effects:** R-7 المطلوب; R-11/T-13; attendance suggestions and classification's `roster_comparison`; payroll.
- **Exceptional branches:** same-day split guard raises overlap (`assignment.service.ts:193-213`); department ≠ contract department → 422 «قسم المقطع لا يطابق قسم العقد …» (`assignment-support.ts:176-184`); pattern-scope mismatch → 422 «النمط لا يناسب عقد الموظف …» (`:189-204`); personal pattern to another person → 409 «هذا النمط شخصي ولا يجوز إسناده لهذا الشخص …» (`:208-216`); `PUT /assignments` on a segment's own start → 409 (Q-P2-1, open); generated pattern days cannot be edited → 409 `GeneratedPattern` (`pattern.service.ts:337-350`); «إسناد جديد» needs a person → live contracts on the start date → contract → eligible pattern (client filters by `patternFitsDepartment`, personal patterns only for their person, `R05:114-148,201-223`); contract empties «— لا عقد سارٍ في هذا التاريخ —» / «— اختر موظفاً أولاً —» (`R05:209`); creation flash «قُسِم المقطع القائم وفُتح المقطع الجديد» / «فُتح مقطع الإسناد» (`R05:667-670`).
- **PD-580 note:** the assignment insert is redirected to the cycle's continuous `period_kind='cycle'` pattern and the window filled (`assignment.service.ts:151-153,340-348`); migration `0735_cycle_backed_assignments.sql:21-33,74-118`; flip confirm `flip/confirm.ts:141-142,394-395`; app-visible changes are on R-2/R-3 only (`git show --stat 0f91cc0b`); R-5/R-6/R-7 are transparent.
- **Verify success:** R-5 renders the segment (`فُتح مقطع الإسناد` / `قُسِم المقطع القائم وفُتح المقطع الجديد`, `R05:667-670`); R-7 recomputes.
- **Evidence tier:** c (L2 §2.16; P2 walk item 5; run-01 B05; run-02 B12/D04).

---

## WF-38 — Yearly / monthly roster planning and المطلوب projection (R-4, R-7)

- **Trigger:** a yearly plan must be sliced to months, or required hours read for a period.
- **Prerequisites:** a `yearly_plan` pattern (R-2/R-3) for R-4; a `period` for R-7; an employment contract (row grain is per contract, `projection.ts:74-92`).
- **Screens:** **R-4** (yearly-plan viewer + one-month-per-click slice) → **R-3** registers the slice patterns → **R-5** assigns → **R-7** المطلوب read. **R-8** special windows feed R-7 (WF-21).
- **Key actions:** R-4 «توليد الشرائح الشهرية» → `POST /patterns/{id}/slices` `{months:[selectedMonthKey]}` — **one month per click, no confirm, no reason, no preview** (`R04:164-168`; `sliceSchema` months 1–24 `pattern.ts:131-135`); each slice is a separate `roster_pattern` (`period_kind='monthly_slice'`, `sliced_from_pattern_id` back to the plan) carrying a copy of that month's `pattern_day` rows, idempotent (`generator/slices.ts:1-19,93-105,191-218`). R-7 reads `GET /required-hours?person&contract&department&site&client&period&face` (`rostering.ts:1426-1447`), `GET /roster-hours?...` (no `face`, `:1455-1475`), `GET /transition-days?...` (`:1479-1501`). R-7 has **no writes** — enforced by `app/test/r07-has-no-mutations.spec.ts:6-23` and GET-only controllers (`projection.controller.ts:17-30`).
- **Output:** `monthly_slice` patterns + `pattern_day` copies; `المطلوب` and `roster_hours` derived on every read and stored nowhere (`projection.ts:6-19`; `R07:38-42,415-419`). `roster_hours` is PH-inclusive with no absence concession; `المطلوب` is PH-exclusive and carries the PH-adjacent absence reduction.
- **Approvals / SoD:** R-4's registry permission is `.read` but the slice calls `rostering.pattern.write` (`pattern-slice.controller.ts:26`) — **no client-side write check** (`R04:202`), so read-only holders hit 403. R-7 is read-only by construction; `R10…` no. R-7's face `Segmented` «الرواتب»/«الفوترة» applies to المطلوب only (`R07:401-407`).
- **Downstream effects:** R-5 assignment; attendance suggestions; classification `roster_comparison`; payroll; R-10.
- **Exceptional branches:** R-4 list error «تعذّر تحميل قائمة الأنماط»; slice error «تعذّر توليد الشرائح الشهرية»; days error «تعذّر تحميل أيام الخطة»; empty plans «لا توجد خطط سنوية لهذه الفترة» / «اختر تاريخ بداية آخر من الشريط أعلاه.» (`R04:270-273`); R-4 docs say **403-day plan / 58 boundary Sundays** but the code displays a **dynamic** length and generic boundary count (`R04:130,161,246`); if no PH fell on a work day R-7 says «لا فرق بين الرقمين هذا الشهر — وهذا نتيجة، لا خطأ» (`R07:491-494`); day rows empty «لا توجد أيام موظَّفة ضمن هذا الشهر لهذا الموظف»; override without a transition row «جارٍ التحميل…»; `source:'none'` «بلا إسناد» (`R07:87,135`); read error «تعذّرت قراءة المطلوب»; the R-11 rule filter is client-side over the loaded page only (`rostering.ts:1486-1490`).
- **Verify success:** the slice appears in R-3; R-7 recomputes `المطلوب` for the month.
- **Evidence tier:** c(+d) (L5 §3 "Yearly/monthly roster planning"; Phosphate 403-day `Roster`; P2 walk items 1/8).

---

## WF-39 — Temporary coverage exceptions — **ABSENT at `cc909cb0`**

- **Trigger:** none at this commit — the feature is reserved, not present. Recorded here so it is never described as existing.
- **Prerequisites:** n/a.
- **Screens:** **none.** R-12 «استثناء تغطية مؤقت» / PD-579 is not in `app/src/nav/screens.ts` (the registry ends at R-11, `screens.ts:121`); not in `docs/screens.md` (ends R-11, `:91`), `docs/screens-ar.md` (`:91`), or PRD §6.3 (`:2130-2140`) (`L2 §2.23`).
- **Key actions:** none.
- **Output:** none.
- **Approvals / SoD:** n/a.
- **Downstream effects:** none at this commit. When it lands it will likely add an R-12 screen and a `rostering.coverage_exception.*` permission surface (`L2 §8.9`). `docs/phases/DECISIONS.md:871` reassigns PD-580 to cycle-backed assignments, and commit `4d9c978d` states "PD-579 is taken by the coverage-exception branch".
- **Exceptional branches / evidence of absence:** `grep "PD-579"` over `api app docs packages` returns **no matches** in this tree; grep for `temporary coverage` / `غطاء مؤقت` / `coverage exception` finds nothing. The work exists on branch **`issues/coverage-exception`** (commits `b6f10c8d`, `40f9f27c`, `70fc8d14`, `4a05680e`, `567e76e9`, `19a3cc60`), none of which are ancestors of HEAD (`L2 §2.23`). L5 §3 records the workflow as **(e) for the registered product — No route/screen at `cc909cb0`**.
- **Verify success:** n/a.
- **Evidence tier:** e (absent; branch-only).

---

## WF-40 — Manual attendance entry and corrections (T-1 F2, paste, T-2/T-3, T-8)

- **Trigger:** a supervisor enters or corrects attendance by hand (blank cell, wrong from/to, an out-of-roster day).
- **Prerequisites (L3 §2.1/2.8):** a selected `department`; contracts attributed (else «لا توجد صفوف»); a reason code in domain `attendance_correction` for F2 discretion (`T01MonthlyGrid.tsx:188`); for T-8 an **existing** record and a non-null `version`.
- **Screens:** **T-1** (F2 create-from-to, Ctrl+D suggest, Excel paste), **T-2**/**T-3** (manual commit), **T-8** (adjustment), **T-10** (offline), **T-6** (repair). **A-21** supplies the reason codes.
- **Key actions:** `POST /attendance/manual` — F2 create-from-to on a blank cell (`api/attendance.ts:295-308`; reason optional on create); `PUT /attendance/{id}` — adjustment on an existing record carrying `expected_version` (`:320-336`; reason required); `POST /attendance/{id}/accept-out-of-roster` — positive decision on an out-of-roster day (`:346-362`); `POST /attendance/suggest` — Ctrl+D suggestion, writes nothing (`:370-388`); `POST /attendance/paste` then `POST /attendance/paste/{diff_id}/apply` — Excel-style block paste, position-matched; first call writes nothing, apply requires a reason code and `expected_change_count` (`api/attendance.ts:395-424`; `PasteConfirmModal.tsx`; `grid.ts:567-589`).
- **Output:** `attendance_record` / `attendance_adjustment` rows. Every write invalidates and refetches the grid (`api/attendance.ts:302-303,330-332,357-358,419-421`); the server records an `audit_event`, bumps `attendance_record.version`, recomputes payable, and **synchronously reclassifies** (write hook `write-hooks.ts:5-25`).
- **Approvals / SoD:** T-1 create/accept = `.manage` (`manual-entry.controller.ts:52-53,71-73`); adjust = `attendance.adjustment.create` (`:61-62`); suggest = `.read` (`paste.controller.ts:60-62`); paste preview = `.manage` (`:70-72`); paste apply requires `.manage` **OR** `.adjustment.create` and re-checks per row (`:81-96`). **T-8 is gated `attendance.adjustment.create`; `site_supervisor` is deliberately denied** — segregation from the capture role (`matrix.ts:1704-1709`). T-8 kinds: تصحيح/تقدير (BR-16)/إصلاح — `grace` excluded (`api/attendance.ts:103-110`); the server refuses a `discretion` above BR-16's ceiling without an approved override, 422 `DiscretionCeilingExceededDetails` (`record.ts:424-543`).
- **Downstream effects:** classification (synchronous reclassify); payroll payable seconds; billing; T-7.
- **Exceptional branches:** T-1 needs a department («اختر قسماً»; «الشبكة تعرض قسماً واحداً في كل مرة — «كل الأقسام» لا خادم لها», `T01:928-933`); locked columns/cells read-only, per-cell lock from a signed sheet; a fully closed month shows «الشهر مقفل» (`T01:914-918`); T-8 with no record «لا سجل لهذا اليوم — أدخله من T-1/T-2» (`T08:319-321`); a reason code is mandatory and a note when `discretion`/`requires_note`; manual entry is refused up front on a closed month with 409 `PeriodClosed` (`manual-entry.service.ts:80-85`; PD-565); **the unmerged manual-attendance programme (`issues/manual-attendance*`, commit `cc38bb3a`) is NOT implemented** — MA-1 (one write-admissibility rule), MA-2 (mandatory reason on manual create), MA-3 (new `مصلح` source flag / `manual_completion` pairing method) and MA-4 (T-6 three-shape repair) do not exist at this commit (`L3 §8.1`; do not describe them as existing).
- **Verify success:** grid reload reflects the change; T-4 totals; classification coverage callout.
- **Evidence tier:** c (L3 §3 "Manual attendance corrections"; P3 walk item).

---

## WF-41 — Attendance pairing and punch repair (T-6)

- **Trigger:** punches are unpaired/orphan, or a pair needs manual correction.
- **Prerequisites:** a person and date selected; reason codes in scope; raw punches present.
- **Screens:** **T-6** (punch inspector); **T-7** for unpaired/orphan kinds; **E-4**.
- **Key actions:** `POST /punches/pair` — writes a `punch_pair` with `pairing_method = manual_pair` and a `cleaning_action`, with a **mandatory reason code** (`T06:146-171,382`; `punches.controller.ts:41-58`; `punch.ts:842-920`). It writes **no attendance record or classification itself** in this commit (L3 §8.7).
- **Output:** a `punch_pair` row; a later import rerun is what attributes it (branch design doc; absent here).
- **Approvals / SoD:** T-6 gated `attendance.punch.manage` (`screens.ts:130`); held by `site_supervisor`/`site_manager`/`project_manager`; `department_head` denied (`matrix.ts:1713-1717`).
- **Downstream effects:** T-7 `unpaired`/`orphan` queue kinds; T-8; E-4; classification (only after attribution).
- **Exceptional branches:** the contract documents that a repair with **exactly one real event** has no valid method (`punch.ts:879-886`); the manual-pair path does not accept a typed `out_at` in the screen although `manualPairSchema` accepts it (`punch.ts:887-907`); `include_cleaned=true` always (`T06:35-37`); QA-134 (`correction` above device seconds bypasses the ceiling), QA-147 (a machine pair onto a manual key double-counts); no `GET /attendance/{id}` reflection; run-01 pairing 1050/1054 = 99.6% on real data.
- **Verify success:** pairing labels `PUNCH_STATE_LABEL` (دخول/خروج), `CLEANING_STATE_LABEL` (معتمدة/مطوية/مستبعدة), `PAIRING_METHOD_LABEL`, `PAIR_CONFIDENCE_LABEL` (`T06:53-88`); T-7 items clear.
- **Evidence tier:** c(+d) (L5 §3 "Pairing"; real Transaction_July raw punches; run-01 B09/B11).

---

## WF-42 — Attendance review: daily sign-off (T-2/T-9) and monthly employee review (T-4)

- **Trigger:** the end of a day's sheet (sign-off) or a monthly per-employee review.
- **Prerequisites:** a `daily_sheet` row and department+day (T-2); an employee plus `classification.run.execute` for classification detail (T-4).
- **Screens:** **T-2** sign-off → **T-9** print; **T-4** monthly review; **T-1** coverage footer.
- **Key actions:** T-2 «اعتماد وتوقيع الكشف اليومي» → `POST /daily-sheets/{id}/sign` (`T02:383-410,468-476`; `daily-sheets.controller.ts:47-56`); T-9 «طباعة» → `window.print()` (`T09:196`); T-4 reads (day facts, month totals); coverage callout «صنِّف الآن»/«أعد التصنيف» on T-1/T-4.
- **Output:** a signed `daily_sheet` (supervisor_signed; the client signature stays pending in phase 3, `sync.ts:946-950`); T-4 day facts.
- **Approvals / SoD:** signing requires `.manage`; `signed_sheet.read` may print but **not** sign (`daily-sheets.controller.ts:47`); T-2 list/print accept `.manage` OR `.signed_sheet.read` (`:32-55`).
- **Downstream effects:** T-9's signed artifact; C-1 client view; classification; B-5 signed-vs-computed difference.
- **Exceptional branches:** T-2's sign button is disabled until a `daily_sheet` exists with hint «لا كشف لهذا اليوم بعد» (`T02:417-425,472-473`); a signed sheet locks the day («الكشف موقَّع», `:564-568`); T-4 classification detail needs `classification.run.execute` else «لا تملك صلاحية عرض تفاصيل التصنيف.» (`T04:517-520`); closed month «الشهر مقفل» (`T04:299-303`); **T-4 exposes the attendance policies (G-21)** — day facts present/absent/pending/rest/public_holiday/leave/exempt/not_rostered/not_employed/upcoming/not_assessed and lateness counts are shown on **T-4 only**, the grid T-1 is not wired for them (`day-facts.ts`; `T04:94,146-169`); `not_assessed` explicitly «بلا سياسة غياب» (`T04:164`); blank ≠ zero footer (`T02:576-580`); E2E-012 (stale buckets until payroll), E2E-015 (no closed-day lock on T-1/T-4 — open), E2E-004 (phantom holiday — fixed in code).
- **Verify success:** sheet status chips «مفتوح/موقَّع من المشرف/موقَّع من العميل/مقفل» (`T09:55-60`); T-4 month totals «أيام مسجَّلة/صفرية/خارج الروستر/بانتظار قبول/معدَّلة» (`T04:485-489`).
- **Evidence tier:** c (L3 W3; P3 walk; run-01 B08/B11; T-9 AMCO signed paper c(+d)).

---

## WF-43 — Overtime as a classification outcome (authorised vs unauthorised)

*(The authorisation document itself is WF-08; this entry is the classification/pay consumption side.)*

- **Trigger:** an attendance day carries overtime hours; classification splits authorised from unauthorised OT.
- **Prerequisites:** an activated rule set containing `ot_authorization`; attendance records; optionally an OT authorisation (A-17) when the department policy requires one; a reason code for the queue item.
- **Screens:** **T-4** (OT readout), **T-7** (`unauthorised_overtime` card), **A-17** (authorisation = WF-08; the retroactive link is from the T-7 card), **P-4** (OT lines).
- **Key actions:** classification consumes `consumed_seconds` against an authorisation ceiling; T-7 resolves `unauthorised_overtime` by linking to A-17 «منح تفويض بأثر رجعي — A-17» (`UnauthorisedOvertime.tsx:157-164`) or accepting the unauthorised outcome; A-17 authorises (document mandatory) / revokes (reason).
- **Output:** day_classification OT buckets; `overtime_authorization.consumed_seconds`.
- **Approvals / SoD:** `classification.run.execute` = `payroll_accountant`/`project_manager` (`matrix.ts:1828-1833`); `classification.midnight_ph.decide` adds `hr` (`:1837-1839`); **no explicit second-approver gate inside T-7**; close-blocking for `unauthorised_overtime` is derived from the queue rule (`queue.ts:51-65`).
- **Downstream effects:** payroll prices the OT buckets; T-7 count; A-12 policy report; close gate.
- **Exceptional branches:** `hours_ceiling` CHECK (`0303:101-102`) and «الصفر حظر وليس سقفًا» vs the UI's `min={0}` permitting a zero the contract refuses (`authorisation.ts:72-75`); revoke of a non-authorised row 409; closed-month OT authorisation refused; **the outstanding list is a deliberate phase-3 empty zero** with the detector deferred to phase 4 (`overtime-authorization.service.ts:412-422`); QA-121 (payroll prices *stored* classification, never re-runs); run-01 produced 22 `accepted_unauthorised`; run-02 C08 created a `QA-OT-01` authorization for a DERIVED midnight case (`journey-log.md:377-380`); R2-008 (OT reason domain unseeded → A-21); R2-006/R2-009 (`requested_by` semantics — fixed).
- **Verify success:** T-4 OT readout; T-7 count drops; A-12 policy report.
- **Evidence tier:** c (L5 §3 "Overtime"; P3/P4 walks; run-01 B09/C04; run-02 C08).

---

## WF-44 — Rest-day work (classification bucket, roster-null, multipliers)

- **Trigger:** attendance on a rest day — either a roster-null day or a `rest` `day_kind` — under a rest multiplier.
- **Prerequisites:** an activated rule set with the rest-day multiplier kind; attendance records; optionally a roster (roster-null is a valid classification input; out-of-roster days are supported) (`L3 §3`).
- **Screens:** **T-1**/**T-2** (accept out-of-roster), **T-4** (buckets), **T-7** (roster/classification queue kinds), **P-4** (rest pay line), **A-8** (PH vs rest interaction).
- **Key actions:** classification applies the rest multiplier; T-1/T-2 accept an out-of-roster day (`POST /attendance/{id}/accept-out-of-roster`); A-8's holiday create flips `pattern_day.day_kind` work↔public_holiday.
- **Output:** `day_classification` with a rest bucket; payslip rest line.
- **Approvals / SoD:** accept = `.manage`; adjust = `.adjustment.create`; classification = `classification.run.execute`; no separate approver.
- **Downstream effects:** payroll (`rest_pay`); billing (`bills_rest_pay`, a 0701 contract parameter); A-8.
- **Exceptional branches:** out-of-roster is a third state (`grid.ts:186-199`); the roster-null classification split (`api/src/operations/classification/**/roster-comparison.ts:53-62`; `VERIFIER-NOTES.md:7`); QA-107 (`split_at_handover` on a rest day crashes 500); rules-engine QA proved config→activation→result for `rest_day_multiplier` (`L5 §1.3a`); run-01 accepted 4 rest days on real Phosphate data.
- **Verify success:** T-4 rest bucket; P-4 rest line.
- **Evidence tier:** c(+d) (L5 §3 "Rest-day work"; P2/P4 walks; run-01 B09).

---

## WF-45 — Public holidays in classification and pay (midnight/PH decisions)

*(Calendar maintenance and per-contract recognition are WF-10; this entry is how holidays and midnight crossings are classified and paid.)*

- **Trigger:** a recognised public holiday affects a work day, or an overnight shift crosses midnight into/out of a PH, and a midnight/PH ambiguity needs a human decision.
- **Prerequisites:** an activated rule set containing `midnight_ph`; confirmed holidays (A-8 / WF-10); attendance records; a reason code for the decision (`L3 §2.7`).
- **Screens:** **T-7** (`midnight_ph_choice` decision payload), **A-8** (recognition matrix), **T-4**/**T-1** (buckets/totals), **P-4** (PH allowance line), **B-5** (billing face).
- **Key actions:** `POST /classification/midnight-ph/{item}/decide` (reason mandatory; a locked period disables it) via `MidnightPhChoice` (`queue-payloads/MidnightPhChoice.tsx:112,240-248`); classification computes the PH bucket and the holiday allowance (`holiday-allowance.ts:9-67`).
- **Output:** `midnight_ph_decision`; `day_classification` PH bucket; payslip PH line.
- **Approvals / SoD:** `classification.midnight_ph.decide` held by `payroll_accountant`/`project_manager`/`hr` (`matrix.ts:1837-1839`); no second-approver gate inside T-7; close-blocking derived from the rule.
- **Downstream effects:** payroll; billing (`client_holiday_recognition.billing_treatment`); T-1/T-4 totals; A-8 impact tiers.
- **Exceptional branches:** QA-113 (spurious holiday on every night), QA-117 (an undecided midnight choice does not block close), QA-124 (auto-picks the first reason), QA-119 (deciding role denied); E2E-004 phantom holiday — **fixed in code** (`runner.ts:1304-1317` splits only a PH-touching crossing); E2E-012 (orphaned `midnight_ph_choice` items stay open; T-1/T-4 stale until payroll reclassifies — open); `person_day_classification` statutory day is hard-coded to 8 h until phase 5 (`runner.ts:157-158`); `allowance`/`phAllowance` are classification outputs consumed by phase 5; no attendance screen displays `ph_allowance` directly (`L3 §8.9-8.10`); run-02 B01 archived/added/confirmed a real 6-day PH block and CL-07 recognition on Maint May.
- **Verify success:** T-7 item status; T-4 PH bucket; P-4 PH line; A-8 impact tier.
- **Evidence tier:** **d** (L5 §3 "Public holidays"; run-02 B01; Maint May 2026 real PH block `SALARY!AD4:AI4`).

---

## WF-46 — Absence (derivation, policies G-21, leave vs absence, payroll effect)

- **Trigger:** a work day with no attendance, a leave day, or an unrostered absence.
- **Prerequisites:** an activated rule set with the absence policy; attendance records; a roster for required hours; leave types for leave.
- **Screens:** **T-4** (day facts: absent/pending/leave/exempt/not_rostered/not_employed/upcoming/not_assessed), **T-1** (grid day tint), **P-4** (absence effect), **P-5** (leave decisions).
- **Key actions:** absence is a **read-time attendance day fact**, not a classification bucket: `attendanceDayFacts()` resolves the `absence_policy` rule kind of the rule set in effect on each date and labels an unattended work day `pending` (held by an unresolved review item) or `absent`; with no absence policy in effect the day reads `not_assessed` (`api/src/operations/attendance/facts/day-facts.ts:65-66,399`). Its only consumers at `cc909cb0` are T-4's person-month read (`api/src/operations/attendance/grid/person-month.service.ts`) and the rules dry-run preview (`api/src/kernel/rules/dry-run/kind-preview.ts`) — payroll does **not** read the absence fact (no `absence_policy`/`attendanceDayFacts` reference under `api/src/money/**`); pay follows classified hours, so an absent day simply contributes no hours. [orchestrator-verified] a leave day is a **distinct fact** fed by P-5's approved leave; absence reduces `المطلوب` (the projection carries the PH-adjacent absence reduction, `projection.ts:6-19`).
- **Output:** T-4 day-fact statuses (absent / pending / leave / not_assessed …) computed on read — nothing is stored for absence itself; approved leave rows (P-5); R-7 absence reduction in the projection.
- **Approvals / SoD:** absence itself is not an approval; leave decisions are `payroll.leave.decide` (hr, project_manager); classification = `classification.run.execute`.
- **Downstream effects:** T-4 display; R-7 المطلوب; R-10 variance. Payroll is affected only indirectly (no classified hours ⇒ nothing paid for the day; leave via its own lines).
- **Exceptional branches:** `not_assessed` explicitly «بلا سياسة غياب» — no absence policy resolved (`T04:164`); leave vs absence are distinct facts; a beyond-balance leave request is capped, not refused (`requests.service.ts:533-563`); QA-121 (an unclassified month prices as zero); run-01 recorded a 29 Jul absence MATCH on real Phosphate data; QA-105 (billing face of the absence reduction unsettled).
- **Verify success:** T-4 day facts; R-7 reduction; P-4 effect.
- **Evidence tier:** c (L5 §3 "Absence"; run-01 B11).

---

## WF-47 — Classification coverage gate and out-of-roster / midnight-PH decisions

*(The classification engine itself is WF-25; this entry is the coverage gate and the two decision kinds it raises.)*

- **Trigger:** a month is checked for classification completeness before payroll or billing; a coverage gap, or an out-of-roster / midnight-PH ambiguity, is raised.
- **Prerequisites:** an activated rule set containing `classification_source` (+ `midnight_ph`, `ot_authorization`); attendance records.
- **Screens:** **T-1**/**T-4** coverage callout (`ClassificationCoverageCallout`), **T-7**, **P-11** (coverage gate), **B-1** (billing gate).
- **Key actions:** `POST /classification/run|reclassify`, `POST /classification/requests`, `POST /classification/midnight-ph/{id}/decide`; a coverage gap **raises/repairs a `classification_missing` item** (`coverage-reconcile.ts:100-296`); the coverage read gives complete/partial/none/stale/empty (`coverage.ts:80-88`).
- **Output:** `classification_run`/`classification_request`; coverage status; the `classification_missing` queue item.
- **Approvals / SoD:** `classification.run.execute` = `payroll_accountant`/`project_manager`; `classification.midnight_ph.decide` adds `hr`; the classification-gate owner defaults to `payroll_accountant` (`coverage-reconcile.ts:27-37`); the payroll waiver needs `payroll.run.override_classification` (super_admin/pm only, `matrix.ts:1872-1877`); **billing has NO override** (`classification-gate.ts:33-35`).
- **Downstream effects:** the payroll run gate (§1.4 Q1); the billing run gate (PD-543); the close gate reading the **live 0408** coverage.
- **Exceptional branches:** no active rule set → coverage `failed` with «لا توجد مجموعة قواعد فعّالة لهذا الشهر» (`classification-coverage-reader.ts:44,253`); ambiguity/no-rule → the subject is **halted**, prior classification untouched (`runner.ts:835-863,947-952`); unregistered source → halt (`sources/index.ts:44-53`); locked period → `locked_skipped` (`runner.ts:843-847`); closed months skip reclassification (`classification-coverage-reader.ts:81-95`); **whether any bootstrap schedules `sweepClassificationCoverageGaps()` is unverified** (`coverage-reconcile.ts:304`; `L3 §8.3`); `classification_missing`'s `queue_sla` defaults are code-side (PD-542).
- **Verify success:** coverage status; P-11/B-1 gate; T-1/T-4 bucket totals.
- **Evidence tier:** **d** (L5 §3 "Classification"; P4 browser items 2/3/5; run-01 B08/B11).

---

## WF-48 — Roster-mismatch and variance controls (T-13, T-14, R-10)

- **Trigger:** a control review of the assigned pattern vs the client-declared roster vs actual fingerprints, or of declared vs employed coverage.
- **Prerequisites:** a `period` and site→department (T-13/T-14); a client (R-10); client declarations (R-9) and assignments (R-5) as inputs.
- **Screens:** **T-13** (three-way mismatch), **T-14** (roster vs actual, department/employee levels), **R-10** (declared vs employed variance); **R-9** is the declaration import (WF-20).
- **Key actions:** reads only — `GET /attendance/mismatch?period&site&department&person&contract&tolerance_seconds&mismatch_only` (`api/attendance.ts:224-251`), `GET /attendance/roster-vs-actual?period&department=|&person=` (`:262-284`), `GET /roster-variance?period&client&site&department&contract` (`rostering.ts:1382-1409`). T-13's tolerance defaults to each row's resolved `grace_policy.roster_mismatch_tolerance_hours` (`grid.ts:731-735`); T-14's tolerance is the applied band (no slider). T-13 «فتح في الطابور» links to T-7 (`T13:125`).
- **Output:** mismatch/variance rows. Declared side = `Σ heads` and `Σ heads × dutyHours × 3600 × days` (`variance.ts:82-115`); employed side = `count(DISTINCT employment_contract_id)` with a segment intersecting the period, `roster_seconds = COALESCE(sum(pd.seconds),0)` (`:117-162`); R-10's `الأثر المسعّر` column is locked and filled in phase 7 (`R10:162-168,264-266`).
- **Approvals / SoD:** none (read-only). T-13/T-14 gate on `attendance.roster_mismatch.read`; R-10 gates on `rostering.variance.read` with `site_supervisor` denied (`matrix.ts:1652-1657`).
- **Downstream effects:** T-7 (the mismatch detector raises queue items), R-10/B-4 (variance), PD-546.
- **Exceptional branches:** T-14 requires exactly one of department/person («اختر قسماً أو موظفاً», `T14:275-279`; `grid.ts:868-891`); R-10 requires a client (`enabled: !!effectiveClientId`, `R10:86`); T-13 tolerance slider 0–48 h (`T13:177-185`); T-14 «الانحرافات فقط» (`T14:254`); R-10 empty «لا توجد فروقات لهذا النطاق في هذه الفترة … سكون، لا صفر.» (`R10:210-225`); **QA-142 (the `roster_mismatch` detector has no route/scheduler)**; QA-105 (billing face of the absence reduction unsettled); QA-106 (Tadamon `T` 260 vs 310); PD-546's detector runs off-request after imports (`import.service.ts:1991`); R-10's docs say priced (BR-24) but the code computes no price and reads no overtime (`R10:162-168`).
- **Verify success:** T-13 verdict «تعارض/متوافق», «عمل بيوم راحة», «لم يُصرَّح» (`T13:109-118`); T-14 deviation cells; R-10 gap (a gap of zero is "no difference", a true negative).
- **Evidence tier:** c(+d) (L5 §2 T-13/T-14/R-10; P3 walk; real Maint 24/39 declared vs 42 paid).

---

## WF-49 — Payslip line override ledger (propose → approve → apply)

*(Split out of the original combined WF-36 on orchestrator review; the payment hold/release half remains WF-36.)*

- **Trigger:** a line/SS/other deviation must be recorded on a computed slip.
- **Prerequisites:** a computed slip (P-4); for SS, a P-8 assessment with a computed row.
- **Screens:** **P-4** (override strip / modal / void), **P-8** (SS override / acknowledge-warning), **P-2** shares the negative-net dialog (`NegativeNetDecisionDialog`).
- **Key actions:** propose → approve → apply/void. `apply` is the **ONLY** writer of `payslip_line.is_override` (`overrides/service.ts:1265-1271`); it re-derives the slip totals and **supersedes the settlement containing the slip** (`:352-364`); an `exception_ledger_entry` is written by trigger on `applied`/`void` (PD-356). The SS override proposes through the phase-0 override service and is honoured only after a **DIFFERENT** actor approves (`assessment.service.ts:785-816`); acknowledge-warning requires a mandatory reason and refuses a no-warning row (`:824-891`); wage bounds PUT writes `source:'P-8 manual'`, `confirmed:false`.
- **Output:** an `override` row + ledger entry; an adjusted `payslip_line`.
- **Approvals / SoD:** `OVERRIDE_PROPOSAL_PERMISSIONS` vs `OVERRIDE_APPROVAL_PERMISSIONS` (`matrix.ts:2623-2630`): `payroll_accountant`/`site_manager` propose; `super_admin`/`project_manager`/`department_head`/`hr` approve; propose and apply are themselves split for `super_admin`. P-8 override = `payroll.ss.override`; acknowledge = `payroll.ss.acknowledge_warning`; bounds = `payroll.ss.manage_bounds` (super_admin only, `matrix.ts:2106-2129`).
- **Downstream effects:** payslip net; P-12 settlement superseded → re-assembly; P-10 instruction.
- **Exceptional branches:** an applied override on a frozen run is refused up front — proposal reads as the closed period (`overrides/service.ts:309-342`); a locked slip («القسيمة مقفلة — لا تعديل») disables «تجاوز»; a historical version is read-only (`P04:338,419-430,465-486`); closed-month `PeriodClosed` at propose/approve/apply; E2E-016 (P-4 offers per-line overrides on the frozen close snapshot; propose/approve accepted, only apply refuses — open); E2E-R02-013 (applied overrides persist across run versions — fixed `e1bb5106`); a non-admin reader clicking «حدود الأجر» gets a 403 with no UI pre-check.
- **Verify success:** the override ledger row; the P-4 line tone.
- **Evidence tier:** c (L5 §3 "Exceptions/overrides ledger", "Overrides → exceptions ledger"; run-01 C04; run-02 D205/D207/D404).

---

## WF-50 — Negative-net handling (carry / employer-bears / suspension)

- **Trigger:** a computed slip's net is negative (BR-9e).
- **Prerequisites:** a computed run; a reason (a reason code or a ≥3-char note).
- **Screens:** **P-2** (halt list, «سجّل القرار») and **P-4** (`NegativeNetDecisionPanel`) share `NegativeNetDecisionDialog` (`mode:'p2'|'p4'`, `P04/NegativeNetDecision.tsx`); **T-7** carries the `negative_net` item.
- **Key actions:** record a decision — RC-P08 «ترحيل إلى الشهر التالي» (carry), RC-P09 «تتحمله الشركة» (employer-bears), RC-P10 «تعليق موثّق» (documented suspension) — with a note required (`P04/NegativeNetDecision.tsx:18-34,98-166`). The service may insert `payroll_negative_net_decision` / `_carried` / `_suspension`, resolve the queue item, or suspend slips with `net=0` (`overrides/service.ts:943-1063`).
- **Output:** a decision row; a carried or suspended state; the halt cleared.
- **Approvals / SoD:** propose+apply = accountant; approve = governing side (a DIFFERENT actor), per the override split (`matrix.ts:2623-2630`); the halt itself is a per-subject HALT reason in P-2 (`P02PayrollRun.tsx:96-160`).
- **Downstream effects:** the run clears the halt; a later month recovers the carried amount; a suspension holds the slip.
- **Exceptional branches:** `stale` decision warning «القرار السابق لم يعد مطابقاً للصافي الحالي — يلزم قرار جديد» (`P04/NegativeNetDecision.tsx:209-220`); E2E-R02-009 (May audit halted by unrelated non-cohort `negative_net` slips) and E2E-R02-012 (negative-net decision cannot be recorded with its advertised options and cannot clear the halt) — both **fixed `efa132b2`**; run-02 D301-D304/D403/D404 recorded+applied **13 decisions** and cleared the halt (`journey-log.md:611-656,679-689`); PD-578.
- **Verify success:** the halt cleared; the four settlement stats; the T-7 item resolved.
- **Evidence tier:** c (L5 §3 "Negative net"; run-01 verification named it; run-02 D3/D4 exercised it live).

---

## WF-51 — Payroll rerun and the version chain (audit → post_audit → payment)

- **Trigger:** the run failed/halted and must be rerun; or a later version kind is computed.
- **Prerequisites:** an open/reopened period; an active rule set; complete classification; the preceding version completed (for post_audit/payment).
- **Screens:** **P-2** (version-kind control «تدقيق» audit / «ما بعد التدقيق» post_audit / «الصرف» payment, `app/src/api/payroll.ts:96-100`), **P-3** (diff), **P-12**/**P-10**.
- **Key actions:** `POST /payroll/runs` with a version kind; **each version kind freezes the preceding one** (`PRECEDING_VERSION_KIND`, `run/service.ts:55-59,574-584`); a re-run after a `failed`/`halted` run **INSERTs a new row** with `resumed_from_run_id` and the next sequence; the failed row is never mutated (PD-374, `run/service.ts:46-52,567-572`); the run is synchronous and progress is polled from `GET /payroll/runs/{id}` (PD-292, `app/src/api/payroll.ts:232-257`).
- **Output:** a new `payroll_run` row; the version chain; P-3 diff reasons `تغيير مجموعة قواعد` / `تجاوز مسبَّب` / `بند مخالصة` / `إعادة فتح يوم` / `نقل داخلي` / `تغيّر مدخل` (`P03:32-39`).
- **Approvals / SoD:** start uses `payroll.run.compute`; freeze uses `payroll.run.freeze` with a reason and audit (`payroll-run.controller.ts`). P-2 freezes before settlement; P-11 only snapshots the already-frozen latest run.
- **Downstream effects:** a P-13 apply supersedes settlements → re-assembly; negative-net decisions are pre-close; overrides must persist across versions.
- **Exceptional branches:** rerun drops applied pre-close overrides (E2E-R02-013 — fixed `e1bb5106`); E2E-010 (P-4/portal/P-12 sum every version's slip and open the oldest, halted one — fixed); a halted slip's blocker names its own halt reason (E2E-008 — fixed, `P11Close.tsx:132`); P-2's sidebar gate is a **write** code so read-only roles cannot see the run screen (see WF-29); E2E-R02-008/PD-576 (P-1/P-2 cannot navigate beyond the rolling 3-month window — fixed `65dc1aee`); QA-79 (decision-record lag).
- **Stale causes (PD-770, PD-774):** a non-frozen run is stale after an allowance change (`payroll_run_stale_allowance`) or an approved-leave correction (`payroll_run_stale_leave_correction`); freeze refuses it and start never auto-freezes it; recompute into a fresh sequence. A frozen run's outdated marker is permanent history; the blocker clears only when a newer frozen, non-outdated sequence is latest.
- **Verify success:** P-2 run status; P-3 diff; P-11 snapshot.
- **Evidence tier:** **d** (L5 §3 "Payroll run", "Rerun / withdraw"; run-02 D203-D209b/D405-D407).

---

## WF-52 — Post-close corrections (فروقات, reopen, locks)

- **Trigger:** a closed month needs a correction.
- **Prerequisites:** a closed month; a reason code for reopen; a later open period for فروقات.
- **Screens:** **P-7** (settlement components into a later period), **P-11** («إعادة الفتح»), **B-6** (credit notes / next-period adjustment), **B-2** (supersede). **P-6** advance recovery/write-off remains available.
- **Key actions:** P-7 creates/edits a typed ± `settlement_component` with an A-6 category and a target period; the server refuses a closed period / frozen run and re-derives slip totals and supersedes affected settlements (`components.service.ts:64-75,135-145,400-424,563,359-376`). P-11 «إعادة الفتح» sets `status='reopened'`, increments `reopened_count`, supersedes the month's `settlement` rows (`periods.service.ts:333-339`), and writes a `phase_7_correction_event` (`:350-354`); a reason code is mandatory; `withdraw-close` returns a proposed month (`:233-294`). B-6 creates a credit note or a next-period adjustment.
- **Output:** a later-period `settlement_component`; a reopen event; superseded settlements; a billing correction.
- **Approvals / SoD:** reopen = `super_admin`/`project_manager` (`matrix.ts:1925-1934`); settlement component = `payroll.settlement_component.write` (hr + payroll_accountant); credit-note approve ≠ preparer (`0704:239`); close proposer ≠ approver (`periods.service.ts:69,182-186`).
- **Downstream effects:** corrected later payslips; corrected invoices; profitability.
- **Exceptional branches:** «After a month closes the path is فروقات, never an edit» (`closed-month-controls.spec.ts:16-17`); P-2 post-close text «للتصحيح بعد الإقفال استخدم بند فروقات (تسوية)، أو أعد فتح الفترة» (`P02PayrollRun.tsx:589`); **what is locked:** new payroll runs, payslip line edits, attendance inputs (`locked_days`), queue resolves/defer/escalate, contract amend/close into the month, import reruns, OT authorisations, settlement-component writes, and filed disbursement instructions (recall/void only); contract amendments/close dated AFTER the closed month are accepted; advances rescheduling refuses closed/proposed months; P-13 apply is refused under a frozen run; a holiday block touching a paid month is locked (PD-482); **E2E-013/014/015/016 post-close gaps remain open** in the QA registers.
- **Transmitted differences (PD-774):** an acknowledged difference stays listed on P-7 until a G-19 component in a later open period links it (category and tax/SS treatment chosen by the human; never auto-created); a later successor supersedes an unlinked difference and nets amounts already linked; a superseded row cannot be linked.
- **Verify success:** P-11 status; the P-7 line appears in a later payslip; the B-6 document.
- **Evidence tier:** c (L5 §3 "Post-close", "Month close", "Rerun / withdraw"; run-02 D215/D307).

---

## WF-53 — Reports and control screens (RP-1…RP-4, P-1, A-12)

*(Read/control workflows — no business data is created here.)*

- **Trigger:** a read/control review — run a report, inspect the month matrix, or check configuration completeness.
- **Prerequisites:** for RP-4, the audit read API plus entity instances; for P-1, a served matrix; for A-12, a draft/dry_run_ready rule set (or any active).
- **Screens:** **RP-4** (audit explorer, **live**), **RP-1**/**RP-2**/**RP-3** (prototypes, no server), **P-1** (cycle-dashboard matrix), **A-12** (completeness).
- **Key actions:** RP-4 `GET /audit?entity_type&entity_id&actor_id&from&to&page&limit` (`app/src/api/audit.ts:82-112`) + `GET /rule-sets`; P-1 `GET /payroll/periods` + one `GET /approvals/stats`, with each blocking count linking to **T-7** `/attendance/queues?kind=` (`P01CycleDashboard.tsx:80-83,244-255`); A-12 `POST /rule-sets/{id}/completeness-check` + `POST /completeness-reports/{id}/acknowledge` (the report arrives from the mutation response and lives in local state — no `GET /completeness-reports/{id}`, `:152-160`).
- **Output:** RP-4 audit timeline; P-1 matrix; A-12 completeness report (transient local state).
- **Approvals / SoD:** A-12 run = hr/payroll_accountant/super_admin/pm, acknowledge = **super_admin/pm only** (`matrix.ts:693-709`); P-1 read = `payroll.period.read`; RP-4 read = `audit.audit_event.read` (super_admin/pm/payroll_accountant/internal_auditor, `matrix.ts:808-813`).
- **Downstream effects:** **A-12 blocks activation** (the server gate is in `activation.service.ts:377-401`), not close — the registry wording «حاجب للإقفال» is stale; P-1 links to close-blocking queue kinds; RP-4 reviews approvals/overrides.
- **Exceptional branches:** **RP-1/RP-2/RP-3 are unreachable for every real role** (their `reporting.*` codes are unbacked, `ScreenGate` fails closed) yet TopBar links them unconditionally (`TopBar.tsx:24-30`); RP-1/RP-2 exports are toasts with no file (`RP2ReportRunner.tsx:166-169`); RP-3 reads seed including 150 synthetic rows, **not** the real `override`/`exception_ledger_entry`/`billing_correction` tables (`RP3Exceptions.tsx:14,39-103`); RP-4 has five of six entity pickers from seed (`RP4AuditExplorer.tsx:13,48-55`), `ip` is omitted though the server returns it (`app/src/api/audit.ts:23-36`; `api/src/kernel/audit/index.ts:383`), and «يوم دوام»/«قسيمة» entity types read empty (`AUDIT_ENTITY_TYPES` lacks them, `audit.ts:92-139`); A-12's report is not re-fetched on mount and the A-9 `?set=` hand-off has no UI (`A12:124-127,152-160`); P-1's SLA/blocking cells render «—» (not 0) when the stats read returns nothing (`P01:144-148,211-233`); E2E-R02-008/PD-576 period navigation fixed; rules-engine run-02 R2-002 found the RP-4 rule picker served demo data (fixed `1c9bdb09`).
- **Verify success:** RP-4 timeline; P-1 matrix; A-12 `blocked` flag.
- **Evidence tier:** c for RP-4/P-1/A-12; **e** for RP-1/RP-2/RP-3 (no server; P8 not started).
