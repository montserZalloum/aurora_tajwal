# Human names — what the API now projects (2026-09-20)

Companion to `2026-09-20-human-names-inventory.md`. The three API lanes added the fields below
(additive, optional/nullable); the page lanes consume them. Sections are the lanes' own reports.


## Foundation (app resolvers + contracts label maps)

### Resolvers

All are in `app/src/api/name-resolvers.ts` and return `{ byId: Map<string, string>; isPending: boolean }`.

| Hook | Keyed by | Built on | Pending behavior |
|---|---|---|---|
| `useUserNames` | user id | full `useUsers()` directory; `display_name` | query pending |
| `usePersonNames` | person id | audited `usePersonFiles(ids)` reads | any detail read pending |
| `usePatternNames` | pattern id and code | existing `/patterns/{id}` reads through `useFanOut` | any fan-out read pending |
| `useRoleNames` | role code | `useRoles()` catalogue, `name_ar` | query pending |
| `useSiteNames` | site id and code | `useSites()` | query pending |
| `useDepartmentNames` | department id and code | `useAllDepartments({includeClosed: true})` | query pending |
| `useClientNames` | client id and code | `useClients()` | query pending |
| `useWorkPackageNames` | id, optional `code`, and actual `po_number` reference | `useWorkPackages()`; display name is `name` | query pending |
| `useLeaveTypeNames` | leave-type id and code | `useLeaveTypes()` | query pending |
| `useShiftTypeNames` | shift-type id and code | `useShiftTypes({includeRetired: true})` | query pending |
| `useJobTitleNames` | job-title id and code | `useJobTitles({includeArchived: true})` | query pending |

`app/src/ui/Name.tsx` renders `…` while pending. A missing catalogue entry renders `غير معروف` with the identifier only as a muted `<Code>` hint.

No existing resolver with this shape existed in `org.ts`, `lookups.ts`, or `identity.ts`. Page lanes should reuse the existing catalogue reads:

- `useUsers`, `useRoles` — `app/src/api/users.ts`
- `usePersons`, `usePersonFiles` — `app/src/api/identity.ts`
- `useClients`, `useSites`, `useAllDepartments`, `useWorkPackages` — `app/src/api/org.ts`
- `useJobTitles` — `app/src/api/lookups.ts`
- `useLeaveTypes` — `app/src/api/leave.ts`
- `useShiftTypes`, `usePattern`, `usePatterns` — `app/src/api/rostering.ts`

These support findings including #58, #62, #65, #68, #76, #82, #90, #98, #101, #103, #104, #114, #139, #140, #147–#155, #171, and #173.

### contractLabel

Added in `app/src/lib/names.ts`.

It uses:

- `job_title_id` → resolved job-title name
- `site_id` → resolved site name
- `effective_from` → formatted with `fmtDate`

Example:

`عامل نظافة · موقع عبدون · منذ 01/03/2026`


Label maps: every `*_LABEL_AR` export in `packages/contracts/src` (see the F commit); the contracts spec `label-maps.spec.ts` keeps them exhaustive.


## Kernel (identity, iam, org, rules) — lane B2

### New fields

| Read model (contracts export) | New field | Nullable? | Filled from |
|---|---|---:|---|
| `EmploymentContractRow` | `person_name_ar` | Yes | `person.name_ar` |
| `EmploymentContractRow` | `job_title_ar` | Yes | `job_title.name_ar` |
| `EmploymentContractRow` | `site_name_ar` | Yes | `site.name_ar` |
| `EmploymentContractRow` | `department_name_ar` | Yes | `department.name_ar` |
| `OnboardingDraft` | `person_name_ar` | Yes | `person.name_ar` |
| `MobilizationRowPreview` | `person_name_ar` | Yes | matched `person.name_ar` |
| `MobilizationRowPreview` | `candidate_person_name_ar` | Yes | candidate `person.name_ar` |
| `MobilizationCommitRow` | `person_name_ar` | Yes | committed contract/person name |
| `UserScopeRow` | `scope_label` | Yes | scoped catalogue name |
| `DelegationRow` | `scope_label` | Yes | scoped catalogue name |
| `DelegationRow` | `station_name_ar` | Yes | approval-station role name |
| `RuleSetRow` | `createdByDisplayName` | Yes | `user_account.display_name` |
| `RuleSetRow` | `activatedByDisplayName` | Yes | `user_account.display_name` |
| `DryRunRow` | `person_name_ar` | Yes | `person.name_ar`, UUID/master-job lookup |
| `CompletenessRow` | `cohort_names.person_name_ar` | Yes | `person.name_ar`, UUID/master-job lookup |
| `OnboardingApproval` | `personNameAr` | No | `person.name_ar` |

### Server strings changed

| File:line | Before | After |
|---|---|---|
| `api/src/kernel/iam/delegation.service.ts:405` | `تفويض من ${from_user_id} إلى ${to_user_id}: ${reason}` | `تفويض من ${fromDisplayName} إلى ${toDisplayName}: ${reason}` |
| `api/src/kernel/iam/delegation.service.ts:449` | `انتهى التفويض بين ${from_user_id} و ${to_user_id}: ${reason}` | `انتهى التفويض بين ${fromDisplayName} و ${toDisplayName}: ${reason}` |
| `api/src/kernel/identity/onboarding/onboarding.service.ts:126` | `الرقم الوطني ... مسجّل بالفعل لشخص آخر` | `الشخص «${holderName}» لديه الرقم الوطني ${nationalId} المسجّل مسبقاً` |
| `api/src/kernel/identity/person.service.ts:162,243` | Same raw duplicate-ID wording | Person name first, national ID retained |
| `api/src/kernel/org/commercial-contract.service.ts:294` | `العقد ${id} ...` | `العقد التجاري «${before.code}» (مرجع ${id}) ...` |
| `api/src/kernel/org/department.service.ts:213` | `القسم ${id} ...` | `القسم «${before.name_ar}» (مرجع ${id}) ...` |
| `api/src/kernel/rules/rule.service.ts:281` | `القالب ${rule.templateId} غير موجود` | `القالب المطلوب غير موجود (مرجع القالب: ${rule.templateId})` |

### Deferred (enum label maps now exist)

- `api/src/kernel/audit/index.ts:281` — `AuditEntityType` / `AuditAction`
- `api/src/kernel/iam/external.service.ts:121` — permission/action code
- `api/src/kernel/iam/users.admin.service.ts:99` — IAM grant/scope operation
- `api/src/kernel/identity/onboarding/onboarding.errors.ts:34,61` — onboarding action/entity/status
- `api/src/kernel/rules/dry-run/activation.service.ts:111` — `RuleSetStatus`
- `api/src/kernel/rules/rule.service.ts:85,157,222,232,251` — targeting attributes, field paths, status
- `api/src/kernel/rules/rule.service.ts:291` — `RuleKind`
- `api/src/kernel/rules/completeness/messages.ts:26,47,68` — rule kind/parameter
- `api/src/kernel/rules/completeness/additional-checks.ts:265,278` — leave condition kind; leave type remains catalogue-resolved


## Money (payroll, disbursement, audit actor) — lane B1

### New fields

| Read model (contracts export) | New field | Nullable? | Filled from |
|---|---|---:|---|
| `payCycleRowSchema` | `participant_count`, `payslip_count` | Optional, non-null when present | Scoped participation/payslip counts |
| `payCycleRowSchema` | `opened_by_display_name`, `closed_by_display_name`, `close_decided_by_display_name` | Optional + nullable | `user_account.display_name` |
| `payCycleParticipationRowSchema` | `person_name_ar`, `master_job_number` | Optional + nullable | `person` |
| `payCycleParticipationRowSchema` | `job_title_ar`, `site_name_ar`, `department_name_ar`, `start_date` | Optional + nullable | Employment contract and catalogues |
| `payCycleParticipationRowSchema` | `rate_source_document_filename` | Optional + nullable | `stored_object.original_name` |
| `payrollRunRowSchema` | `year_month`, `period_start`, `period_end` | Optional + nullable | Accounting period/pay-cycle dates |
| `payrollRunRowSchema` | `participant_count`, `payslip_count` | Optional, non-null when present | Run progress and scoped counts |
| `payrollRunRowSchema` | `computed_by_display_name` | Optional + nullable | `user_account.display_name` |
| `payrollRunHaltSchema` | `person_name_ar`, `master_job_number` | Optional + nullable | `person` |
| `payslipRowSchema` | `person_name_ar`, `master_job_number` | Optional + nullable | `person` |
| `payslipRowSchema` | `job_title_ar`, `site_name_ar`, `department_name_ar`, `start_date` | Optional + nullable | Employment contract/catalogues |
| `payCycleHalfSchema` | `payslip_summaries` | Optional array | Payslip id, period, person projection |
| `payCycleHalfSchema.payslip_summaries` | `person_name_ar`, `master_job_number` | Optional + nullable | `person` |
| `payrollRunDiffRowSchema` | Person and contract display fields | Optional + nullable | Payslip/person/employment contract joins |
| `payrollOverrideRowSchema` | `proposed_by_display_name`, `approved_by_display_name` | Optional + nullable | `user_account.display_name` |
| `assembledPayslipResponseSchema` | `person_name_ar`, `master_job_number` | Optional + nullable | Assembled slip rows |
| `leaveRequestRowSchema` | Person and contract display fields | Optional + nullable | Person/employment contract/catalogue joins |
| `leaveRequestRowSchema` | `approved_by_display_name`, `document_filename` | Optional + nullable | User and stored-object joins |
| `advanceRowSchema` | `person_name_ar`, `master_job_number` | Optional + nullable | `person` |
| `advanceRowSchema` | `reviewed_by_display_name`, `approved_by_display_name` | Optional + nullable | `user_account.display_name` |
| `ssAssessmentRowSchema` | `contributing_statement_labels`, `contributing_statement_count` | Optional, non-null when present | Import-batch source filename/storage metadata |
| `ssAssessmentRowSchema` | Posting payslip person/job/period fields | Optional + nullable | Posting payslip/person |
| `settlementRowSchema` | `person_name_ar`, `master_job_number`, `settled_by_display_name` | Optional + nullable | Person and user joins |
| `paymentInstructionRowSchema` | Person/job, settlement period/status | Optional + nullable | Person and settlement |
| `paymentInstructionRowSchema` | `held_by_display_name`, `released_by_display_name` | Optional + nullable | `user_account.display_name` |
| `paymentFileRowSchema` | `original_filename` | Optional + nullable | `stored_object.original_name` |
| `paymentFileRowSchema` | Generated/recalled actor display names | Optional + nullable | `user_account.display_name` |
| `suspenseBalanceRowSchema` | Person/job and cleared-by display name | Optional + nullable | Person and user joins |
| `internalTransferRowSchema` | Person/job and decided/voided display names | Optional + nullable | Person and user joins |
| `internalTransferRowSchema` | Source/target payslip person and period fields | Optional + nullable | Source/target payslip/person joins |
| Audit `AuditEvent` read model | `actorDisplayName` | Optional + nullable | Scoped `user_account.display_name` |

### Server strings changed

| File:line | Before | After |
|---|---|---|
| `api/src/money/payroll/leave/types.service.ts:123-131` | Used the leave-type code/raw identifier with the raw condition kind | Uses leave `name_ar`; condition kind remains raw and deferred |
| `api/src/money/payroll/leave/requests.service.ts:543` | `the ${type.code} balance is exhausted` | `the ${type.name_ar} balance is exhausted` |
| `api/src/money/payroll/close/periods.service.ts:153` | `period ${period.id} is ${period.status}` | `period ${period.year_month} is ${period.status}` |
| `api/src/money/payroll/close/periods.service.ts:187` | `period ${period.id} has no completed payment run` | `period ${period.year_month} has no completed payment run` |

### Deferred (enum label maps now exist)

- `api/src/money/payroll/leave/requests.service.ts:474-496` | `LEAVE_CONDITION_KIND`
- `api/src/money/payroll/leave/types.service.ts:123-131` | `LEAVE_CONDITION_KIND`
- `api/src/money/payroll/close/periods.service.ts:152-153` | `ACCOUNTING_PERIOD_STATUS`
- Page lane: `PAYROLL_RUN_STATUS`, `PARTICIPATION_ROUTING`, `PAYSLIP_LINE_TYPE`, `LEAVE_BALANCE_SOURCE`, `SS_POT_WARNING`, `PAYMENT_INSTRUCTION_STATUS`, `WALLET_PROVIDER`, `PAYSLIP_STATUS`, and `SOURCE_STATUS`.


## Operations + surfaces (attendance, rostering, workflow, sync) — lane B3

### New fields

| Read model / contract export | New field | Nullable? | Filled from |
|---|---|---:|---|
| `ImportBatchRow` | `label` | Optional contract; emitted | Filename, otherwise device/date or date |
| `ReviewQueueItemRow` | `subject` | Optional contract; emitted | Person, job number, date/period, department |
| Attendance grid rows | `pattern_name_ar` | Optional/null | Roster-day pattern join |
| `SliceContract` | `pattern_name_ar` | Optional/null | Roster-day pattern join |
| `DuplicateCandidate` | `pattern_name_ar`, `duplicate_of_pattern_name_ar` | Optional | `roster_pattern.name_ar` |
| `AssignmentRow` | `pattern_name_ar` | Optional | `roster_pattern.name_ar` |
| Assignment conflict segment | `pattern_name_ar`, `person_name_ar`, `department_name_ar` | Optional/null | Pattern/person/department joins |
| `BreakdownEntry` | `pattern_name_ar` | Optional/null | Roster-day projection |
| `SpecialPeriodRow` | `roster_pattern_name_ar` | Optional/null | `roster_pattern.name_ar` |
| Declaration preview/row | `mapped_pattern_name_ar` | Optional/null | Mapped roster pattern |
| `DeclarationRow` | `import_batch_label`, `imported_by_display_name` | Optional/null | Stored batch ref and `user_account.display_name` |
| Flip preview/event | `scope_name_ar`, `new_pattern_name_ar` | Optional/null | Scope catalogue/person and pattern |
| Transition-day preview/row | Outgoing/incoming pattern names and flip summary fields | Optional/null | Patterns, person, event snapshot |
| Overtime authorisation row | `requested_by_display_name`, `authorised_by_display_name` | Optional/null | `user_account.display_name` |
| `ClientPendingResponse.rows` | `person_name_ar`, `department_name_ar` | Optional/null | Person/department joins |

### Server strings changed

- `api/src/operations/attendance/devices/registry.ts:44`  
  `الرقم التسلسلي "${serial}" مسجّل مسبقاً` → `الجهاز «${name}» ذو الرقم التسلسلي «${serial}» مسجّل مسبقاً`
- `api/src/operations/attendance/authorisation/overtime-authorization.service.ts:254`  
  Authorisation ID → person/date/department summary.
- `api/src/operations/attendance/queues/queue.service.ts:364`  
  Queue-item ID → queue subject.
- `api/src/operations/classification/midnight-decision.service.ts:229,240`  
  Queue-item ID → queue subject.
- `api/src/operations/classification/runner.ts:1606`  
  Employment-contract ID → person/date/department summary.
- `api/src/operations/rostering/assignment-support.ts:142`  
  Contract/pattern IDs → person/date/department/pattern summary.
- `api/src/operations/rostering/calendar-support.ts:120`  
  Technical entity string → Arabic entity label.
- `api/src/operations/rostering/flip/confirm.ts:55`  
  Preview ID → effective-date/scope/pattern summary.
- `api/src/operations/rostering/pattern.service.ts:274`  
  Pattern ID → pattern name.
- `api/src/platform/http/idempotency.interceptor.ts:174`  
  Raw idempotency key → generic technical-key message; key remains in details.
- `api/src/surfaces/sync/sync.service.ts:1084`  
  Device client ID → device label.
- `api/src/surfaces/workflow/approval.service.ts:729,759`  
  Attendance-record IDs → record subjects.
- `api/src/surfaces/workflow/client-approval.service.ts:78`  
  Attendance-record ID → record subject.
- `api/src/surfaces/workflow/escalation.job.ts:164,275,351`  
  Record/queue/client-approval IDs → human subjects.

### Deferred (enum label maps now exist)

- `api/src/operations/attendance/queues/queue.service.ts:292` | `ResolutionKind`, `QueueKind`
- `api/src/operations/classification/midnight-decision.service.ts:229` | `QueueKind`
