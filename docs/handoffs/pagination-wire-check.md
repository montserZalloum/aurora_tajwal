# Pagination wire check

Integration audit for lane 8. The query-schema column is the exact strict query
shape in `packages/contracts`; `P` means `{page,limit}`. A hook may send a subset
of an endpoint's accepted keys. A row marked `local` keeps the UI-only filter out
of the URL and applies it after the server response. `DataTable` means the screen
passes the whole totals object through but does not read a named key.

## Admin, organisation and lookups

| Hook | Endpoint | Hook sends | Strict schema accepts | Mismatch / disposition | Screen totals read → `*ListTotalsSchema` |
|---|---|---|---|---|---|
| `useClients` | `/clients` | `status,q,P` | `status,q,include_archived,P` | OK; no `include_archived` needed | DataTable only → `{}` |
| `useClientCatalogue` | `/clients` | `P` | `status,q,include_archived,P` | OK; option source | DataTable only → `{}` |
| `useCommercialContracts` | `/clients/:id/commercial-contracts` | `as_of,P` | `as_of,P` | OK | DataTable only → `{}` |
| `useCommercialContractsOfClients` | `/clients/:id/commercial-contracts` | `P` | `as_of,P` | OK; fan-out option source | fan-out projection → `{}` |
| `useSites` | `/sites` | `client,P` | `client,include_archived,P` | Fixed: removed UI-only `q`; A02 filters locally from a bounded page | DataTable only → `{}` |
| `useDepartments` | `/sites/:id/departments` | `as_of,include_closed,P` | `site,as_of,include_closed,P` | Fixed: removed UI-only `status`; A02 filters open/closed locally | `outside_base_contract_count` → `departmentListTotalsSchema` |
| `useAllDepartments` | `/departments` | `as_of,include_closed,P` | `site,as_of,include_closed,P` | Fixed: removed UI-only `status` | DataTable/option source → `departmentListTotalsSchema` |
| `useDepartmentsOfSites` | `/sites/:id/departments` | `P` | `site,as_of,include_closed,P` | OK; fan-out option source | fan-out projection → `departmentListTotalsSchema` |
| `useWorkPackages` | `/work-packages` | `client,contract,status,q,P` | `client,contract,status,q,P` | OK | `budget_total,consumed_total,remaining_total,by_client` → `workPackageListTotalsSchema` |
| `usePriceLists` | `/price-lists` | `contract,P` | `contract,as_of,P` | OK | DataTable only → `{}` |
| `usePriceListsOfContracts` | `/price-lists` | `contract,P` | `contract,as_of,P` | OK; fan-out option source | fan-out projection → `{}` |
| `usePriceListItems` | `/price-lists/:id/items` | `P` | `P` | OK | `inversion_count` → `priceListItemListTotalsSchema` |
| `useGradesOfTitles` | `/job-titles/:id/grades` | `P` | `include_archived,q,P` | OK; fan-out option source | fan-out projection → `{}` |
| `useLookup` | `/lookups/:kind` | `include_archived,q,P` | `include_archived,q,P` | OK | `archived_count,unreferenced_count` → `lookupListTotalsSchema` |
| `useJobTitles` | `/job-titles` | `include_archived,billing_only,q,P` | `include_archived,billing_only,q,P` | OK | DataTable only → `{}` |
| `useJobTitleGrades` | `/job-titles/:id/grades` | `include_archived,q,P` | `include_archived,q,P` | OK | DataTable only → `{}` |
| `useTitleRates` | `/job-titles/:id/rates` | `as_of,P` | `as_of,P` | OK | DataTable only → `{}` |
| `useRuleSets` | `/rule-sets` | `status,kind,P` | `kind,status,P` | OK | `pending_count` → `ruleSetListTotalsSchema` |
| `useRuleTemplates` | `/rule-templates` | `kind,P` | `kind,P` | OK | DataTable only → `{}` |
| `useSiteProfiles` | `/site-profiles` | `P` | `P` | OK | `original_count,cloned_count` → `siteProfileListTotalsSchema` |
| `useTags` | `/tags` | `P` | `P` | OK | `contract_tag_count,person_tag_count` → `tagListTotalsSchema` |
| `useTagMembers` | `/tags/:id/members` | `as_of,P` | `as_of,P` | OK | DataTable only → `{}` |
| `useUsers` | `/users` | `realm,status,P` | `realm,status,P` | OK; `q` is explicitly local | `active_count,suspended_count,external_count` → `userListTotalsSchema` |
| `useRoles` | `/roles` | `P` | `realm,P` | OK | DataTable only → `{}` |
| `useFieldVisibility` | `/roles/:id/field-visibility` | `P` | `P` | OK | DataTable only → `{}` |
| `useExternalUsers` | `/users/external` | `client,P` | `client,P` | OK; `q/status` are explicitly local | `active_count,suspended_count,invited_count,due_soon_count` → `externalUserListTotalsSchema` |
| `useDelegations` (users) | `/delegations` | `scope,P` | `scope,P` | OK | `open_count` → `delegationListTotalsSchema` |
| `useDelegations` (delegations.ts) | `/delegations` | `scope,P` | `scope,P` | OK; separate A18 delegation tab hook | `open_count` → `delegationListTotalsSchema` |

## Identity, onboarding and portal

| Hook | Endpoint | Hook sends | Strict schema accepts | Mismatch / disposition | Screen totals read → `*ListTotalsSchema` |
|---|---|---|---|---|---|
| `usePersons` | `/persons` | `q,site,attendance_type,status,tag,P` | `q,scope,site,attendance_type,status,tag,include_drafts,P` | OK; `scope/include_drafts` intentionally absent | DataTable only → `{}` |
| `useIdentifiers` | `/persons/:id/identifiers` | `P` | `P` | OK | `live_count` → `personIdentifierListTotalsSchema` |
| `useContracts` | `/persons/:id/contracts` | `as_of,P` | `as_of,P` | OK | `active_count` → `personContractListTotalsSchema` |
| `useDocuments` | `/persons/:id/documents` | `P` | `P` | OK | DataTable only → `{}` |
| `useSiteCatalogue` | `/sites` | `P` | `client,include_archived,P` | OK; option source | DataTable/lookup only → `{}` |
| `useReasonCodes` | `/reason-codes` | `domain,P` | `domain,P` | OK; option source | option source → `{}` |
| `useUnresolvedBadges` | `/identity/unresolved-badges` | `site_id,status,P` | `site_id,status,P` | OK | DataTable only → endpoint empty totals `{}` |
| `useMergeCandidates` | `/identity/merge-candidates` | `status,P` | `status,P` | OK | DataTable only → `{}` |
| `useOnboardingDrafts` | `/onboarding` | `status,P` | `status,site_id,P` | OK | DataTable only → `{}` |
| `useSites` (onboarding) | `/sites` | `P` | `client,include_archived,P` | OK; option source | option source → `{}` |
| `useClientDepartments` | `/portal/client/departments` | `P` | `P` | OK | DataTable/option source → `{}` |
| `useHistory` | `/approvals/:subject_kind/:subject_ref/history` | `P` | `P` | OK | timeline only → `{}` |
| `useClosePolicies` | `/close-policies` | `department_id,P` | `department_id,P` | OK; option-page default | DataTable only → `{}` |
| `useNotifications` | `/notifications` | `unread,kind,P` | `unread,kind,P` | OK | `unread_count` → `notificationListTotalsSchema` |
| `useMyAdvances` | `/portal/me/advances` | `P` | `P` | OK | DataTable only → `{}` |
| `useMyLeaveBalances` | `/portal/me/leave-balances` | `P` | `P` | OK | DataTable only → `{}` |
| `useAudit` | `/audit` | `entity_type,entity_id,actor_id,from,to,P` | `entity_type,entity_id,actor_id,from,to,P` | OK; RP4 now uses this hook | timeline only → audit `{}` |
| `useAccountingPeriodAudit` | `/audit` | `entity_type,entity_id,P` | `entity_type,entity_id,actor_id,from,to,P` | OK; narrowed audit read | timeline only → audit `{}` |

## Attendance and device operations

| Hook | Endpoint | Hook sends | Strict schema accepts | Mismatch / disposition | Screen totals read → endpoint totals |
|---|---|---|---|---|---|
| `useMismatch` | `/attendance/mismatch` | `period,site,department,person,contract,tolerance_seconds,mismatch_only,P` | same keys + `P` | OK | `roster_hours,declared_hours,actual_hours,deviation_vs_roster,deviation_vs_declared,mismatch_count` → inline `MismatchResponse.totals` |
| `useImports` | `/imports` | `site,device,status,source_kind,from,to,P` | same keys + `P` | OK | `parsed_rows,quarantined_punches,batches_with_warnings,failed_batches,superseded_batches` → inline import totals |
| `useUnresolvedPunches` | `/punches/unresolved` | `device,site,period,status,P` | `device,site,period,status,P` | OK | `quarantined,foreign_candidate,distinct_badges,distinct_devices,earliest_punched_at,latest_punched_at` → inline unresolved-punch totals |
| `useReviewQueue` | `/review-queue` | `kind,age,overdue,assigned,site,department,blocks_close,P` | same keys + `P` | OK; `blocks_close` is retained | `open,overdue,deferred,escalated,blocks_close,unassigned` → `reviewQueueListTotalsSchema` |
| `useDevices` | `/devices` | `site,connection,include_retired,P` | `site,connection,include_retired,P` | OK | `active,retired,without_credentials,by_connection` → endpoint `DeviceListResponse.totals` |
| `useDeviceHealth` | `/devices/health` | `site,status,breaching_only,P` | `site,status,breaching_only,P` | OK; UI status labels map to English wire enum | `breaching,never_succeeded,awaiting_credentials,not_polled,open_alerts,punches_last_24h,breaching_count,by_site` → `deviceHealthListTotalsSchema` |
| `useSyncStatus` | `/sync/status` | `device_client_id,since,P` | `device_client_id,since,P` | OK; `result` remains a local projection | every `SyncResult` key + `open_conflicts` → inline `SyncStatusResponse.totals` |
| `useDailySheets` | `/daily-sheets` | `department,site,date,from_date,to_date,status,P` | same keys + `P` | OK | `by_status,headcount,actual,exception_count` → inline daily-sheet totals |
| `useOvertimeAuthorizations` | `/overtime-authorizations` | `site,scope_kind,status,P` | `scope_kind,scope_ref,department,site,status,period,P` | OK; unused filters are not invented | `ceiling_hours,uncapped_count,consumed,authorised_count,revoked_count,expired_count` → inline authorisation totals |
| `useUnauthorisedOvertime` | `/overtime/unauthorised` | `period,P` | `period,department,site,person,contract,blocks_close,P` | OK; `blocks_close` is available for callers and not dropped by the hook contract | `unauthorised,contract_count,blocking_count` → inline unauthorised totals |

## Payroll and money

| Hook | Endpoint | Hook sends | Strict schema accepts | Mismatch / disposition | Screen totals read → `*ListTotalsSchema` / endpoint totals |
|---|---|---|---|---|---|
| `useAdvances` | `/advances` | `cycle,person,P` | `cycle,person,P` | OK; `status` is local | `by_status,outstanding_total` → `advanceListTotalsSchema` |
| `useAdvanceInstallments` | `/advances/:id/installments` | `P` | `P` | OK | `posted_count` → `installmentListTotalsSchema` |
| `usePayCycles` | `/pay-cycles` | `status,from,to,P` | `status,from,to,P` | OK | no named totals → `{}` |
| `usePayCycleParticipants` | `/pay-cycles/:id/participants` | `P` | `P` | OK | response schema has no totals member; no screen totals read |
| `usePayrollPeriods` | `/payroll/periods` | `site,from,to,P` | `site,from,to,P` | OK; `late` is local | `closed_count,proposed_count,open_count,late_count` → `payrollPeriodListTotalsSchema` |
| `usePayrollRuns` | `/payroll/runs` | `period,cycle,P` | `period,cycle,P` | OK | no named totals → `{}` |
| `usePayrollRunPayslips` | `/payroll/runs/:id/payslips` | `halted,P` | `halted,P` | OK | `gross,deductions,net` → `payslipListTotalsSchema` |
| `useLineOverrides` | `/overrides` | `subject,status,P` | `subject,status,P` | OK; UI-only `type` is removed from the URL | no named totals → empty override totals |
| `useLeaveTypes` | `/leave-types` | `P` | `P` | OK | no named totals → `{}` |
| `useLeaveBalances` | `/leave-balances` | `person,as_of,P` | `person,as_of,P` | OK | no named totals → `{}` |
| `useLeaveRequests` | `/leave-requests` | `person,as_of,P` | `person,as_of,P` | OK; `status` is local | `requested_count,approved_count,rejected_count,capped_count` → `leaveRequestListTotalsSchema` |
| `useSettlementComponents` | `/settlement-components` | `person,period,P` | `person,period,P` | OK | `positive_count,negative_count` → `settlementComponentListTotalsSchema` |
| `usePaymentInstructions` | `/payments` | `scope,channel,status,P` | `scope,channel,status,P` | OK | `amount_total,by_channel` → `paymentListTotalsSchema` |
| `useHeldPayments` | `/payments/held` | `scope,channel,P` | `scope,channel,P` | OK | no named totals → `{}` |
| `useInternalTransfers` | `/internal-transfers` | `person,period,P` | `person,period,P` | Fixed: `kind`/`q` are UI-only and now filter the bounded local projection in P13 | `by_status,by_kind` → `internalTransferListTotalsSchema` |
| `useSsAssessments` | `/ss-assessments` | `period,site,warning,P` | `period,site,warning,P` | OK | `assessed_count,warning_count,covered_count,unenrolled_count,overridden_count` → `ssAssessmentListTotalsSchema` |
| `useSsWageBounds` | `/ss-wage-bounds` | `as_of,P` | `as_of,P` | OK | no named totals → `{}` |

## Rostering

| Hook | Endpoint | Hook sends | Strict schema accepts | Mismatch / disposition | Screen totals read → `*ListTotalsSchema` / endpoint totals |
|---|---|---|---|---|---|
| `useShiftTypes` | `/shift-types` | `site,include_retired,P` | `site,include_retired,P` | OK | DataTable only → `{}` |
| `useCycles` | `/cycles` | `site,department,P` | `site,department,P` | OK | DataTable only → `{}` |
| `usePatterns` | `/patterns` | `site,department,period,person,include_retired,P` | same keys + `P` | OK; `period_kind/cycle` stay local | `generated_count,personal_count,period_seconds_total` → `patternListTotalsSchema` |
| `usePatternDuplicates` | `/patterns/duplicates` | `site,period,P` | `site,period,P` | Fixed: added page/limit and option-page default | no named totals → `{}` |
| `useAssignments` | `/assignments` | `contract,person,department,period,P` | same keys + `P` | OK; UI-only `pattern` is local | `distinct_person_count` → `assignmentListTotalsSchema` |
| `useFlips` | `/flips` | `scope_kind,scope_ref,period,P` | `scope_kind,scope_ref,period,P` | OK | DataTable only → `{}` |
| `useHolidayCalendars` | `/holiday-calendars` | `year,P` | `year,P` | OK; option page is `1/500` | DataTable only → `{}` |
| `useHolidays` | `/holidays` | `id,calendar_id,year,P` | `id,calendar_id,year,P` | Fixed: removed UI-only `archived`; archive view is local/projection | `active_count,warning_pair_count,affected_pattern_count` → `holidayListTotalsSchema` |
| `useSpecialPeriods` | `/special-periods` | `id,scope_ref,P` | `id,scope_ref,P` | Fixed: removed UI-only `site`/`period` | `unconfirmed_count,override_count` → `specialPeriodListTotalsSchema` |
| `useDeclarations` | `/client-roster-declarations` | `department,period,contract,P` | `department,period,contract,P` | OK | DataTable only → `{}` |
| `useRosterVariance` | `/roster-variance` | `period,department,contract,P` | `period,department,contract,P` | OK | `declared_heads,employed_heads,declared_seconds,roster_seconds,head_gap,seconds_gap` → endpoint-local totals |
| `useTransitionDays` | `/transition-days` | `contract,department,period,P` | `contract,department,period,P` | Fixed: removed UI-only `rule` | `affected_people_count,flip_count` → `transitionDayListTotalsSchema` |

## Workflow

| Hook | Endpoint | Hook sends | Strict schema accepts | Mismatch / disposition | Screen totals read → `*ListTotalsSchema` |
|---|---|---|---|---|---|
| `useChains` | `/approval-chains` | `scope_kind,scope_ref,P` | `scope_kind,scope_ref,P` | OK; option-page default | DataTable only → `{}` |

## Totals and screen checks

The explicit totals mismatches found and corrected were:

- N01 and the shell now read `data.totals.unread_count`; the old top-level
  `unread_count` read was removed.
- R07 now reads the canonical projection keys
  `required_seconds_total`, `roster_seconds_total`, and
  `public_holiday_affected_count`; aliases are not accepted.
- A08, R11, T11, A18, and T12 keep their presentation-only filters local when
  the strict schema has no corresponding key.
- RP4 now renders the normalized `/audit` hook and its real paged timeline; the
  previous static entity-picker pager is gone.

The option-source regression spec is `app/test/api/option-page-hooks.spec.tsx`: one
case per paged hook module asserts the no-argument/default call contains the exact
`page=1&limit=500` pair. Hooks with required scope inputs pass only those inputs and
still omit their page window so the option-page branch is exercised.

Every paged hook above either returns `truncated` from `total_row_count > rows.length`
or is an intentional fan-out projection that exposes the same signal. No strict
endpoint is sent a UI-only key after this audit.
