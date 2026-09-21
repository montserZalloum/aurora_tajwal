=== INVENTORY BEGIN ===

## 1. RESOLUTION MACHINERY

- `app/src/api/query-plumbing.ts:63-78` — `useFanOut()`: deduplicates IDs and performs cached catalogue reads. Use for per-row foreign-key resolution.
- `app/src/api/org.ts:154-652` — `useClients`, `useSites`, `useDepartments`, `useWorkPackages`, `usePriceLists`, `useGradesOfTitles`; mostly return `name_ar`, except contracts/price lists often expose only `code`.
- `app/src/api/lookups.ts:179-294` — `useLookup`, `useJobTitles`, `useJobTitleGrades`; lookup rows contain `id`, `code`, `name_ar`, `name_en`.
- `app/src/ui/SearchSelect.tsx` — visible `label` should be the human name; `hint` can carry a code.
- `app/src/ui/PersonPicker.tsx` — resolves people to `name_ar`; job number is deliberately shown as a secondary identifier.
- `app/src/api/identity.ts:921-1002` — Arabic maps for person status, identifier kind, pay-rate kind, disbursement channel, document kind, merge status/signal/entity, advance status, and sighting status.
- `app/src/api/attendance.ts:95-105` — `PERSON_DAY_ALERT_AR`, `ADJUSTMENT_KIND_AR`.
- `app/src/api/queues.ts:86` — exhaustive `QUEUE_KIND_AR`.
- `app/src/api/rostering.ts:218` — `DAY_KIND_AR`.
- `app/src/api/rules.ts:36` — `RULE_SET_STATUS_AR`.
- `app/src/api/workflow.ts:86` — `STATION_KIND_AR`.
- `app/src/api/payroll.ts:79` — `PAYROLL_VERSION_KIND_AR`.
- `packages/contracts/src/payroll/enums.ts:238-244` — `PAYMENT_CHANNEL_LABEL_AR`.
- `packages/contracts/src/attendance/enums.ts:453-458` — `PASTE_ROW_STATUS_LABELS`.
- `packages/contracts/src/workflow/enums.ts:129-139` — `SUBJECT_FLAG_REASON_AR`.
- `app/src/pages/admin/rule-editor/vocab.ts:9-54` — rule targeting attributes, operators, scopes, and kinds.
- `app/src/lib/api-errors.ts:messageOf` — selects Arabic API `messageAr` before English `messageEn`; server strings therefore reach users verbatim.
- `app/src/ui/Modal.tsx:27`, `Card.tsx:33`, `Field.tsx:19` — visibly render supplied `refId`; entity IDs passed there are human-facing.
- `app/src/ui/Trace.tsx` — diagnostic “لماذا هذا الرقم؟” view; `ruleRef` is intentionally identifier-oriented and excluded below.
- `app/src/ui/DataTable.tsx` — all `cell` renderers and column headers are visible surfaces.

## 2. FINDINGS TABLE

Repeated occurrences with the same entity and fix are grouped in one row.

### Admin

| # | path:line | surface | what is printed | entity/enum | name available how | grade | OBSERVED/INFERRED |
|---:|---|---|---|---|---|---|---|
| 1 | `app/src/pages/admin/A01Clients.tsx:222` | option | `{ value: form.priceListId, label: form.priceListId, ... }` | price list ID | `usePriceListsOfContracts`; current row has only `code`, not `name_ar` | SMALL | OBSERVED |
| 2 | `app/src/pages/admin/A01Clients.tsx:251` | cell | `<Code>{form.invoiceTemplateId}</Code>` | invoice-template ID | No invoice-template entity/read endpoint found; product naming decision required | DECISION | OBSERVED |
| 3 | `app/src/pages/admin/A01Clients.tsx:652` | cell | `<Code>{current.price_list_id}</Code>` | price-list FK | Resolve through `usePriceListsOfContracts`; add/use a human label | SMALL | OBSERVED |
| 4 | `app/src/pages/admin/A01Clients.tsx:656` | cell | `<Code>{current.invoice_template_id}</Code>` | invoice-template ID | No name source found | DECISION | OBSERVED |
| 5 | `app/src/pages/admin/A01Clients.tsx:723` | cell | `<Code>{current.holiday_recognition_policy_id}</Code>` | holiday-policy ID | No policy catalogue/read model found | DECISION | OBSERVED |
| 6 | `app/src/pages/admin/A01Clients.tsx:811,849,875` | title | `refId={selected?.id}` / `refId={current?.id}` | client/contract IDs | Selected client/contract already has human fields; stop passing entity IDs as `refId` | TRIVIAL | OBSERVED |
| 7 | `app/src/pages/admin/A02Sites.tsx:179` | cell | `{s.client_id}` | client FK | `useClients`, `client.name_ar` | SMALL | OBSERVED |
| 8 | `app/src/pages/admin/A02Sites.tsx:217` | cell | `{d.price_list_override_id}` | price-list FK | Price-list catalogue exists, but this page lacks the required fan-out | MEDIUM | OBSERVED |
| 9 | `app/src/pages/admin/A02Sites.tsx:289` | cell | `{selectedSite.client_id}` | client FK | `useClients` already available | SMALL | OBSERVED |
| 10 | `app/src/pages/admin/A02Sites.tsx:496` | cell | `{dept.site_id}` | site FK | Parent `selectedSite` already contains `name_ar` | TRIVIAL | OBSERVED |
| 11 | `app/src/pages/admin/A03WorkPackages.tsx:355` | title | `{drawerPkg.id}` | work-package ID | `drawerPkg.name` is already available | TRIVIAL | OBSERVED |
| 12 | `app/src/pages/admin/A03WorkPackages.tsx:360` | cell | `contracts.byId.get(...)?.code ?? drawerPkg.commercial_contract_id` | contract ID | Contract catalogue has `code`; add client/name context or a contract name | SMALL | OBSERVED |
| 13 | `app/src/pages/admin/A04PriceLists.tsx:292,331` | cell | `gradeName(row.gradeId)` | grade ID | `GradeRow` already has `code`/name; helper currently returns only `code` | SMALL | OBSERVED |
| 14 | `app/src/pages/admin/A04PriceLists.tsx:366` | option | `{c.code}` | commercial-contract code | Contract has no `name_ar`; use client name plus code only if product approves | DECISION | OBSERVED |
| 15 | `app/src/pages/admin/A07LeaveTypes.tsx:539,556` | cell | `{finding.condition_kind}` / `{windowKind}` | condition enum | Existing `CONDITION_LABEL` at lines 25-28 is unused here | TRIVIAL | OBSERVED |
| 16 | `app/src/pages/admin/A08Holidays.tsx:199,237` | cell | `<Code>{h.block_id}</Code>` / `{h.block_id}` | holiday-block ID | No block-name field; decide whether to show holiday name/date instead | DECISION | OBSERVED |
| 17 | `app/src/pages/admin/A08Holidays.tsx:250` | cell | `{client?.name_ar ?? contract.client_id}` | client FK | `useClients`; remove raw fallback or add explicit loading state | SMALL | OBSERVED |
| 18 | `app/src/pages/admin/A09RuleSets.tsx:188,189,305,306` | cell | `{r.created_by}` / `{r.activated_by}` | user IDs | Add user display-name read/fan-out | MEDIUM | OBSERVED |
| 19 | `app/src/pages/admin/A09RuleSets.tsx:193` | cell | `{r.subject.person_id ?? '—'}` | person ID | Person catalogue/`PersonPicker` resolver | MEDIUM | OBSERVED |
| 20 | `app/src/pages/admin/A09RuleSets.tsx:196` | cell | `{r.subject.site}` | site ref | Likely site ID; verify API semantics, then use `useSites` | SMALL | INFERRED |
| 21 | `app/src/pages/admin/A09RuleSets.tsx:200` | cell | `{[r.subject.department, r.subject.attendance_type]...}` | department ref and attendance type | Department catalogue; attendance type already has Arabic values | SMALL | INFERRED |
| 22 | `app/src/pages/admin/A09RuleSets.tsx:307` | cell | `{detail.forkedFromId}` | rule-set ID | `detail.name` is already available | SMALL | OBSERVED |
| 23 | `app/src/pages/admin/A09RuleSets.tsx:364` | badge | `<RefTag>{entry.rule.templateId}</RefTag>` | rule-template ID | Resolve template version to code/name | MEDIUM | OBSERVED |
| 24 | `app/src/pages/admin/A10RuleEditor.tsx:208` | cell | `<Code>{existingRule?.id ?? 'قاعدة جديدة'}</Code>` | rule ID | Rule name/code or omit ID; API already has rule context | SMALL | OBSERVED |
| 25 | `app/src/pages/admin/A11SiteProfiles.tsx:119` | cell | `{template?.code ?? rule.templateId}` | template ID | `useRuleTemplates`; use template code/name | SMALL | OBSERVED |
| 26 | `app/src/pages/admin/A11SiteProfiles.tsx:244` | cell | `{p.cloned_from_id}` | profile ID | Profile row has `name_ar` | SMALL | OBSERVED |
| 27 | `app/src/pages/admin/A11SiteProfiles.tsx:254` | cell | `{p.rule_set_id}` | rule-set ID | Rule-set detail/name resolver | SMALL | OBSERVED |
| 28 | `app/src/pages/admin/A12Completeness.tsx:61-64,141` | cell | `cohort.site, cohort.department, ... cohort.person_id` | cohort IDs/codes | API cohort needs name-bearing fields or per-kind fan-out | MEDIUM | INFERRED |
| 29 | `app/src/pages/admin/A12Completeness.tsx:143` | cell | `{r.kind ?? '—'}` | rule kind | `KIND_LABEL_AR` already exists | TRIVIAL | OBSERVED |
| 30 | `app/src/pages/admin/A12Completeness.tsx:148` | badge | `{r.rules.map((id) => <RefTag ...>{id}</RefTag>)}` | rule IDs | API should include rule name/code or app should resolve them | MEDIUM | OBSERVED |
| 31 | `app/src/pages/admin/A12Completeness.tsx:188` | cell | `{ruleSetId}` | rule-set ID | Draft/detail name already exists | SMALL | OBSERVED |
| 32 | `app/src/pages/admin/A13Users.tsx:281` | cell | `{SCOPE_KIND_LABEL[scope.scope_kind]} <Code>{scope.scope_ref}</Code>` | scope ref | Existing scope-specific catalogue hooks | SMALL | OBSERVED |
| 33 | `app/src/pages/admin/A13/GrantsEditor.tsx:108` | cell | `{s.scope_ref}` | scope ref | Resolve according to `scope_kind` | SMALL | OBSERVED |
| 34 | `app/src/pages/admin/A15Devices.tsx:132,227` | toast/title | ``flash(`أُوقف الجهاز ${selected.serial}...`)`` / `{selected.serial}` | device serial | Device name is available in the row; retain serial only as secondary hint | DECISION | OBSERVED |
| 35 | `app/src/pages/admin/A16Tags.tsx:148,288` | cell/toast | `{m.subject_ref}` / ``${membershipModal.member.subject_ref}`` | tag membership subject ref | Resolve by `subject_kind`; generic resolver/API projection needed | DECISION | OBSERVED |
| 36 | `app/src/pages/admin/A17OtAuthorisations.tsx:217,247` | toast/cell | `${created.id}` / `{a.id}` | overtime-authorisation ID | Use scope/person/date summary or a friendly authorization reference | SMALL | OBSERVED |
| 37 | `app/src/pages/admin/A17OtAuthorisations.tsx:257-258` | cell | `{a.scope_ref}` / `{a.department_id}` | scope/department IDs | Resolve scope kind and department name | MEDIUM | OBSERVED |
| 38 | `app/src/pages/admin/A17OtAuthorisations.tsx:278` | cell | `{a.authorised_by}` | user ID | User display-name lookup | SMALL | OBSERVED |
| 39 | `app/src/pages/admin/A17OtAuthorisations.tsx:501` | title | ``title={revokeId ? `إلغاء التفويض ${revokeId}`...}`` | authorization ID | Use authorization summary or omit opaque ID | SMALL | OBSERVED |
| 40 | `app/src/pages/admin/A18/Delegations.tsx:162,171` | cell | `{row.from_user_id}` / `{row.to_user_id}` | user IDs | Display names are already fetched nearby; use them consistently | SMALL | OBSERVED |
| 41 | `app/src/pages/admin/A18/Delegations.tsx:182-183` | cell | `{row.scope_ref}` / `{row.station_id}` | scope/station IDs | Source comments identify this as a phase-6 gap; add scope/station names | MEDIUM | OBSERVED |
| 42 | `app/src/pages/admin/A18/Delegations.tsx:324` | cell | `{meQuery.data.user.id}` | current-user ID | Current user display name already exists | TRIVIAL | OBSERVED |
| 43 | `app/src/pages/admin/A18/Delegations.tsx:333` | option | `{s.kind} — {s.ref}` | scope kind/ref | Map kind and resolve ref by catalogue | MEDIUM | OBSERVED |
| 44 | `app/src/pages/admin/A19QueueSlas.tsx:126,159` | cell | `{k.escalates_to_role}` / `roleNameOf(...)` | role code/ID | Existing role resolver; remove raw fallback | SMALL | OBSERVED |
| 45 | `app/src/pages/admin/A20TravelMatrix.tsx:127` | cell | `header: c.id` | site ID | `r.name` is already the human-readable value | TRIVIAL | OBSERVED |

### Attendance

| # | path:line | surface | what is printed | entity/enum | name available how | grade | OBSERVED/INFERRED |
|---:|---|---|---|---|---|---|---|
| 46 | `app/src/pages/attendance/T01/PasteConfirmModal.tsx:106` | cell | `{r.employment_contract_id}` | employment-contract ID | Same row contains person name/job number | TRIVIAL | OBSERVED |
| 47 | `app/src/pages/attendance/T01/PasteConfirmModal.tsx:152` | cell | `{preview.anchor.employment_contract_id}` | employment-contract ID | Anchor row/person context already available | TRIVIAL | OBSERVED |
| 48 | `app/src/pages/attendance/T01MonthlyGrid.tsx:980,1032` | title | `siteNameById.get(...) ?? item.group.site_id` | site ID | `useSites` map is already loaded | SMALL | OBSERVED |
| 49 | `app/src/pages/attendance/T01MonthlyGrid.tsx:1035` | cell | `{row.pattern_code}` | roster-pattern code | Pattern catalogue/read model can provide `name_ar` | SMALL | OBSERVED |
| 50 | `app/src/pages/attendance/T01MonthlyGrid.tsx:1037` | cell | `{row.employment_contract_id}` | employment-contract ID | Row contains person/job context | TRIVIAL | OBSERVED |
| 51 | `app/src/pages/attendance/T02DailySheet.tsx:646` | cell | `{row.pattern_code}` | roster-pattern code | Pattern catalogue | SMALL | OBSERVED |
| 52 | `app/src/pages/attendance/T04EmployeeMonth.tsx:302,463` | cell | `{row.employment_contract_id}` | employment-contract ID | Person/job information is already available | TRIVIAL | OBSERVED |
| 53 | `app/src/pages/attendance/T05ImportConsole.tsx:283,349,356,439` | cell/toast | `{b.id}` / `{selected.id}` / ``${selected.id}`` / `{duplicateBatchId}` | import-batch ID | Batch filename/source/date exists; add a friendly batch label | MEDIUM | OBSERVED |
| 54 | `app/src/pages/attendance/T05ImportConsole.tsx:301` | cell | `{q.review_item_id}` | review-queue item ID | Queue row needs a subject/name projection | MEDIUM | OBSERVED |
| 55 | `app/src/pages/attendance/T07ReviewQueues.tsx:518` | title | `refId={detail.id}` | queue-item ID | Card should use person/subject summary; ID may remain diagnostic only | SMALL | OBSERVED |
| 56 | `app/src/pages/attendance/T10OfflineCapture.tsx:185` | cell | `name: employee?.name_ar ?? contract.person_id` | person ID | Cached local slice normally has `name_ar`; remove raw fallback | SMALL | OBSERVED |
| 57 | `app/src/pages/attendance/T11SyncStatus.tsx:88,90,92,254` | cell | ```${command.payload.contract_id} — ${command.payload.entry_date}``` | contract/person/department IDs | Cached slice has names, or add names to sync read model | MEDIUM | OBSERVED |
| 58 | `app/src/pages/attendance/T11SyncStatus.tsx:300,303` | option | `<option value={site}>{site}</option>` | site ID | `useSites`; current-ID fallback should resolve or say unavailable | SMALL | OBSERVED |
| 59 | `app/src/pages/attendance/T11SyncStatus.tsx:119,534` | cell | `return 'idempotency_key' in ref ? ref.idempotency_key : item.subject_key` | idempotency/subject key | Technical key needs a human subject projection; whether to show key is a product decision | DECISION | OBSERVED |
| 60 | `app/src/pages/attendance/T11SyncStatus.tsx:102,551` | cell | `return JSON.stringify(value)` / `{text}` | open evidence values | Evidence schema is intentionally open; cannot verify whether each value is an ID/code | MEDIUM | INFERRED |
| 61 | `app/src/pages/attendance/T12DeviceHealth.tsx:130-144` | toast | `${d.serial}` | device serial | Row has `d.name`; toast can use name with serial secondary | DECISION | OBSERVED |
| 62 | `app/src/pages/attendance/T13RosterMismatch.tsx:72` | cell | `siteNameById.get(r.site_id) ?? <Code>{r.site_id}</Code>` | site ID | Sites map is already present | SMALL | OBSERVED |
| 63 | `app/src/pages/attendance/T13RosterMismatch.tsx:82` | cell | `{r.pattern_code}` | roster-pattern code | `pattern_label_ar` is nullable; API should provide pattern name | MEDIUM | OBSERVED |
| 64 | `app/src/pages/attendance/T14RosterVsActual.tsx:140-141` | cell | `{row.employment_contract_id}` / `{row.pattern_code}` | contract ID/pattern code | Person/job data exists; pattern name requires catalogue/read-model field | MEDIUM | OBSERVED |

### Billing

| # | path:line | surface | what is printed | entity/enum | name available how | grade | OBSERVED/INFERRED |
|---:|---|---|---|---|---|---|---|
| 65 | `app/src/pages/billing/B02InvoiceBuilder.tsx:107` | option | `{p}` | work-package code | `useWorkPackages`; rows have name/title | SMALL | OBSERVED |
| 66 | `app/src/pages/billing/B02InvoiceBuilder.tsx:121,160,167,203` | cell/title | `<Code>{existing?.id}</Code>` / `<Code>{invoiceId}</Code>` | invoice ID | No human invoice-number/name field found; decide whether to show document number/client/period | DECISION | OBSERVED |
| 67 | `app/src/pages/billing/B03NonLabor.tsx:87` | cell | `{u.invoiceId}` | invoice ID | Usage row lacks friendly invoice reference | DECISION | OBSERVED |
| 68 | `app/src/pages/billing/B04Profitability.tsx:58` | cell | `{r.packageId}` | work-package code | Work-package catalogue/name | SMALL | OBSERVED |
| 69 | `app/src/pages/billing/B05AmcoSheet.tsx:113,125` | cell | `<Code>classification_source = billing_rule_set</Code>` / `<Code>billing_ot = by_checkout_time</Code>` | technical/business rule codes | No Arabic maps; decide whether these are operator-facing or technical metadata | DECISION | OBSERVED |
| 70 | `app/src/pages/billing/B06CreditNotes.tsx:79,80,134,143,170` | cell/title | `{n.id}` / `{n.sourceInvoiceId}` / `{inv.id}` / `{selectedNote.id}` | credit-note/invoice IDs | Add document numbers or client/period labels | DECISION | OBSERVED |

### Employee

| # | path:line | surface | what is printed | entity/enum | name available how | grade | OBSERVED/INFERRED |
|---:|---|---|---|---|---|---|---|
| 71 | `app/src/pages/employee/E01EmployeeList.tsx:192` | badge | `{t}` | tag code | Tag catalogue has `name_ar` | SMALL | OBSERVED |
| 72 | `app/src/pages/employee/E02EmployeeFile.tsx:218` | cell | `{c.id}` | employment-contract ID | Contract read model has no human number/name | MEDIUM | OBSERVED |
| 73 | `app/src/pages/employee/E02EmployeeFile.tsx:240` | badge | `PAY_RATE_KIND_AR[c.pay_rate_kind] ?? c.pay_rate_kind` | pay-rate enum | Map exists; fallback should be impossible or use an explicit unknown label | TRIVIAL | OBSERVED |
| 74 | `app/src/pages/employee/E02EmployeeFile.tsx:257` | badge | `{t}` | contract tag code | Tag catalogue/name | SMALL | OBSERVED |
| 75 | `app/src/pages/employee/E03ContractLinking.tsx:248,252,361,379,390,411,510` | cell/toast/error | raw contract IDs in table, supersession, warnings, result, prose, and error | employment-contract ID | API needs contract number/name or person/date context | MEDIUM | OBSERVED |
| 76 | `app/src/pages/employee/E03ContractLinking.tsx:518-525` | option | `value={addForm.site_id}` / `department_id` / `job_title_id` | site/department/job-title IDs | Replace raw text inputs with `SearchSelect` using existing hooks | MEDIUM | OBSERVED |
| 77 | `app/src/pages/employee/E05DuplicateMerge.tsx:352-353` | option | `label: personA?.master_job_number ?? pair.person_a_id` | person ID fallback | Person name is available; job number is acceptable secondary code | SMALL | OBSERVED |
| 78 | `app/src/pages/employee/E07FieldOnboarding.tsx:535` | cell | `{draft.person_id}` | person ID | Draft/person row should include `name_ar` | MEDIUM | OBSERVED |
| 79 | `app/src/pages/employee/E07FieldOnboarding.tsx:598` | cell | `{approval.personId}` | person ID | Approval response should include person name | MEDIUM | OBSERVED |
| 80 | `app/src/pages/employee/E08Mobilization.tsx:430` | cell | `{applied.person_id}` | person ID | Commit result lacks person name; add projection | MEDIUM | OBSERVED |
| 81 | `app/src/pages/employee/E08Mobilization.tsx:645` | cell | `{r.candidate_person_id ?? r.person_id}` | person ID | Incoming row has a name; candidate person needs name projection | MEDIUM | OBSERVED |
| 82 | `app/src/pages/employee/E10EndOfService.tsx:165` | cell | `{person?.sites.join(' · ')}` | site IDs | `useSites`/site-name map | SMALL | OBSERVED |
| 83 | `app/src/pages/employee/E10EndOfService.tsx:168` | badge | `{person?.status}` | person status | `PERSON_STATUS_AR` already exists | TRIVIAL | OBSERVED |
| 84 | `app/src/pages/employee/E10EndOfService.tsx:217` | cell | `{eos.template_parameters.wage_base}` | wage-base enum | No confirmed app label map; product wording may be needed | DECISION | OBSERVED |
| 85 | `app/src/pages/employee/E10EndOfService.tsx:265` | error | `{f.path}` | technical field path | Map server fields to Arabic labels or omit implementation paths | TRIVIAL | OBSERVED |

### Payroll

| # | path:line | surface | what is printed | entity/enum | name available how | grade | OBSERVED/INFERRED |
|---:|---|---|---|---|---|---|---|
| 86 | `app/src/pages/payroll/P01CycleDashboard.tsx:213` | cell | `{b.owner_role}` | role code | Role catalogue/resolver | SMALL | OBSERVED |
| 87 | `app/src/pages/payroll/P02PayrollRun.tsx:146,346` | cell | `{h.accounting_period_id}` / `{selectedCell.accounting_period_id...}` | accounting-period ID | `year_month` is already available; use it or period name | SMALL | OBSERVED |
| 88 | `app/src/pages/payroll/P02PayrollRun.tsx:235,240` | cell | `{p.person_id}` / `{p.employment_contract_id}` | person/contract IDs | Payslip row currently lacks names; contract/person projection required | MEDIUM | OBSERVED |
| 89 | `app/src/pages/payroll/P02PayrollRun.tsx:281` | cell | `{h.person_id}` | person ID | Person catalogue/`PersonPicker` | MEDIUM | OBSERVED |
| 90 | `app/src/pages/payroll/P02PayrollRun.tsx:328` | cell | `{departmentName.get(cell.department_id) ?? cell.department_id}` | department ID | Department map already loaded | SMALL | OBSERVED |
| 91 | `app/src/pages/payroll/P02PayrollRun.tsx:335` | title | `{cycle.id} · {cycle.period_start}...` | pay-cycle ID | Cycle has dates but no display name; decide friendly cycle label | DECISION | OBSERVED |
| 92 | `app/src/pages/payroll/P02PayrollRun.tsx:354,388` | badge | `{RUN_STATUS_LABEL[run.status] ?? run.status}` | payroll-run status | Existing map should be exhaustive | TRIVIAL | OBSERVED |
| 93 | `app/src/pages/payroll/P03VersionDiff.tsx:94,96` | cell | `{r.person_id}` / `{r.employment_contract_id}` | person/contract IDs | Diff read model needs name-bearing fields | MEDIUM | OBSERVED |
| 94 | `app/src/pages/payroll/P03VersionDiff.tsx:101` | cell | `{r.line_type}` | payslip-line enum | `P04/vocab.ts` contains line-type labels | TRIVIAL | OBSERVED |
| 95 | `app/src/pages/payroll/P03VersionDiff.tsx:133-136` | cell | `{ref.override_id}` / `{ref.transfer_id}` / `{ref.rule_ids.join(', ')}` | override/transfer/rule IDs | Add named evidence refs or explicit “technical reference” treatment | DECISION | OBSERVED |
| 96 | `app/src/pages/payroll/P04/Overrides.tsx:85,90` | cell | `{row.proposed_by}` / `{row.approved_by}` | user IDs | Override API row only has IDs; add display names | MEDIUM | OBSERVED |
| 97 | `app/src/pages/payroll/P04Payslip.tsx:287,368,395,447` | cell | employment-contract ID/suffix in cards and table | employment-contract ID | Payslip assembly needs person/contract display fields | MEDIUM | OBSERVED |
| 98 | `app/src/pages/payroll/P05Leave.tsx:158-160` | option | `{c.id}` | employment-contract ID | Contract catalogue lacks human number/name | DECISION | OBSERVED |
| 99 | `app/src/pages/payroll/P05Leave.tsx:181` | cell | `{documentKey}` | object-storage key | Document response has no filename; add filename or decide to hide key | DECISION | OBSERVED |
| 100 | `app/src/pages/payroll/P05Leave.tsx:285` | cell | `{person?.master_job_number ?? r.person_id}` | person ID fallback | Person name already available; job number can remain secondary | SMALL | OBSERVED |
| 101 | `app/src/pages/payroll/P05Leave.tsx:294,360` | cell | `typeById.get(... )?.name_ar ?? r.leave_type_id` | leave-type ID | `useLookup`; fallback should not be shown | TRIVIAL | OBSERVED |
| 102 | `app/src/pages/payroll/P05Leave.tsx:374` | cell | `{b.source}` | leave-balance source enum | No Arabic map found | SMALL | OBSERVED |
| 103 | `app/src/pages/payroll/P06Advances.tsx:313,334,481` | cell | `{r.person_id}` / `personName.get(...) ?? reviewTarget.person_id` | person ID | Person map exists; add names to all paths | MEDIUM | OBSERVED |
| 104 | `app/src/pages/payroll/P06Advances.tsx:580` | option | `placeholder="معرّف المستخدم المعتمد"` | user ID input | Use user/person picker instead of requesting opaque ID | MEDIUM | OBSERVED |
| 105 | `app/src/pages/payroll/P07Settlements.tsx:204` | cell | `{r.personId}` | person ID | Same row already has person name | TRIVIAL | OBSERVED |
| 106 | `app/src/pages/payroll/P07Settlements.tsx:211` | cell | `{...?.name_ar ?? r.categoryId}` | category ID | Category lookup is loaded | TRIVIAL | OBSERVED |
| 107 | `app/src/pages/payroll/P07Settlements.tsx:215` | cell | `{r.lineType}` | settlement-line enum | Use `PAYSLIP_LINE_TYPE_AR` | TRIVIAL | OBSERVED |
| 108 | `app/src/pages/payroll/P08SocialSecurity.tsx:167` | cell | `{s}` | statement ID | No statement name/number field found | DECISION | OBSERVED |
| 109 | `app/src/pages/payroll/P08SocialSecurity.tsx:194` | cell | `{r.posting_payslip_id}` | payslip ID | Use person/period/date or named payslip reference | MEDIUM | OBSERVED |
| 110 | `app/src/pages/payroll/P08SocialSecurity.tsx:201-203,243` | badge/cell | `{r.pot_warning}` / `{w}` | social-security warning enum | `WARNING_LABEL` exists but is unused in these surfaces | TRIVIAL | OBSERVED |
| 111 | `app/src/pages/payroll/P09FreeDateCycle.tsx:56,273,324,340` | cell/title | `{c.id}` / `{candidate.id}` / `{cycle.id}` | pay-cycle IDs | Dates exist, but no cycle display name | DECISION | OBSERVED |
| 112 | `app/src/pages/payroll/P09FreeDateCycle.tsx:80` | cell | `{h.accounting_period_id}` | accounting-period ID | Use `year_month` | SMALL | OBSERVED |
| 113 | `app/src/pages/payroll/P09FreeDateCycle.tsx:88` | cell | `{id}` | payslip ID | Use person/contract/period context | MEDIUM | OBSERVED |
| 114 | `app/src/pages/payroll/P09FreeDateCycle.tsx:96-98` | cell | `{p.person_id}` / `{p.employment_contract_id}` / `{p.work_package_id}` | person/contract/package IDs | Person/org catalogues or enriched read model | MEDIUM | OBSERVED |
| 115 | `app/src/pages/payroll/P09FreeDateCycle.tsx:102` | cell | `{p.routing}` | participation-routing enum | No Arabic map found | SMALL | OBSERVED |
| 116 | `app/src/pages/payroll/P09FreeDateCycle.tsx:113` | cell | `{p.rate_source_document_key}` | document-storage key | Add filename/display reference or omit technical key | DECISION | OBSERVED |
| 117 | `app/src/pages/payroll/P09FreeDateCycle.tsx:118` | cell | `{b.id}` | breach/queue-item ID | Add subject/name projection | MEDIUM | OBSERVED |
| 118 | `app/src/pages/payroll/P10Disbursement.tsx:206-207,255-256` | cell | `{r.instruction.person_id}` / `{...settlement_id}` | person/settlement IDs | Payment read model currently exposes IDs only | MEDIUM | OBSERVED |
| 119 | `app/src/pages/payroll/P10Disbursement.tsx:270` | badge | `{row.status}` | payment-instruction status | No Arabic status map found | SMALL | OBSERVED |
| 120 | `app/src/pages/payroll/P10Disbursement.tsx:367` | option | `{provider}` | wallet-provider code | Add provider label map | SMALL | OBSERVED |
| 121 | `app/src/pages/payroll/P10Disbursement.tsx:360,396` | error | `{field}` / `String(field.path ?? '')` | technical field/path | Map server fields to Arabic labels | TRIVIAL | OBSERVED |
| 122 | `app/src/pages/payroll/P10Disbursement.tsx:553` | cell | `{exportFile.data.storageKey}` | export-storage key | Use filename/download state; storage key is not a human name | DECISION | OBSERVED |
| 123 | `app/src/pages/payroll/P11Close.tsx:204-206,391-392,426-428` | cell | `{item.kind}` / `{item.owner_role}` / `{item.queue_item_id}` | queue kind/role/item ID | Kind map exists; role resolver and queue subject projection needed | MEDIUM | OBSERVED |
| 124 | `app/src/pages/payroll/P11Close.tsx:245,330` | cell | `{departmentName.get(...) ?? row.department_id}` | department ID | Department map already loaded | SMALL | OBSERVED |
| 125 | `app/src/pages/payroll/P11Close.tsx:483-484` | cell | `{event.action}` / `{event.actorId}` | audit action/user ID | Audit read model needs actor name and action label | MEDIUM | OBSERVED |
| 126 | `app/src/pages/payroll/P11Close.tsx:465` | title | `{paymentRun.id}` | payment-run ID | Use run name/period/status or explicit friendly reference | DECISION | OBSERVED |
| 127 | `app/src/pages/payroll/P12SettlementAssembly.tsx:80,83,325` | cell | `{s.id}` / `{s.employment_contract_id}` / `{payslipId}` | payslip/contract IDs | Settlement read model needs person/contract labels | MEDIUM | OBSERVED |
| 128 | `app/src/pages/payroll/P12SettlementAssembly.tsx:109` | badge | `{s.status}` | payslip status | `PAYSLIP_STATUS_AR` exists | TRIVIAL | OBSERVED |
| 129 | `app/src/pages/payroll/P12SettlementAssembly.tsx:235,249` | cell | `{assembled.person_id}` / `{settlement.id}` | person/settlement IDs | Add names and a settlement reference | DECISION | OBSERVED |
| 130 | `app/src/pages/payroll/P12SettlementAssembly.tsx:315` | cell | `{settlement.settled_by}` | user ID | User display-name resolver | SMALL | OBSERVED |
| 131 | `app/src/pages/payroll/P13Transfers.tsx:180-181,438` | cell/title | `{r.person_id}` / `{r.id}` / `title={selected ? \`${selected.id}\` : ''}` | person/transfer IDs | Transfer row needs person name and friendly transfer reference | DECISION | OBSERVED |
| 132 | `app/src/pages/payroll/P13Transfers.tsx:188,193,313,329,450,455` | cell | source/target payslip IDs | payslip IDs | Use person/period/payslip display labels | MEDIUM | OBSERVED |
| 133 | `app/src/pages/payroll/P13Transfers.tsx:207,461` | cell | `{r.decided_by}` / `{selected.decided_by}` | user ID | User display-name resolver | SMALL | OBSERVED |
| 134 | `app/src/pages/payroll/P13Transfers.tsx:318,334,397,404` | badge/cell | `{line.line_type}` / `{line.source_status}` | line/status enums | Line-type map exists; source-status map is missing or incomplete | SMALL | OBSERVED |

### Portal

| # | path:line | surface | what is printed | entity/enum | name available how | grade | OBSERVED/INFERRED |
|---:|---|---|---|---|---|---|---|
| 135 | `app/src/pages/portal/C01ClientDaily.tsx:207` | badge | `{RECORD_STATUS_LABEL[r.status] ?? r.status}` | attendance-record status | Existing map should be exhaustive | TRIVIAL | OBSERVED |
| 136 | `app/src/pages/portal/N01Notifications.tsx:209-210` | cell | `{selected.entity_type}` / `{selected.entity_id}` | notification entity type/ID | Notification API needs display subject/type labels | MEDIUM | OBSERVED |
| 137 | `app/src/pages/portal/RP1ReportDesigner.tsx:208` | option | `{enumOptions(f.id).map((o) => ... {o})}` | dynamic enum value | `enumOptions` returns raw values; add field-specific label maps | MEDIUM | OBSERVED |
| 138 | `app/src/pages/portal/RP1ReportDesigner.tsx:199` | cell | `return String(raw)` | dynamic report field | Selected fields can be pattern/status/source codes; field metadata must carry formatters | MEDIUM | INFERRED |
| 139 | `app/src/pages/portal/RP2ReportRunner.tsx:61` | cell | `{الحزمة: r.packageId}` | work-package code | Work-package catalogue/name | SMALL | OBSERVED |
| 140 | `app/src/pages/portal/RP2ReportRunner.tsx:71` | cell | `{النمط: r.patternCode}` | pattern code | Pattern catalogue/name | SMALL | OBSERVED |
| 141 | `app/src/pages/portal/RP2ReportRunner.tsx:81` | cell | `{رقم_السلفة: r.id}` | advance ID | Row has person context but no friendly advance reference | DECISION | OBSERVED |
| 142 | `app/src/pages/portal/RP2ReportRunner.tsx:86` | cell | `{رقم_التسوية: r.id}` | settlement ID | Add settlement number/name or person/period label | DECISION | OBSERVED |
| 143 | `app/src/pages/portal/S01EmployeePortal.tsx:228,230-231` | cell | `{c.id}` / `{c.site_id}` / `{c.department_id}` | contract/site/department IDs | Enrich contract read model and resolve org refs | MEDIUM | OBSERVED |
| 144 | `app/src/pages/portal/S01EmployeePortal.tsx:271` | badge | `{r.status}` | attendance status | No label map used on this surface | SMALL | OBSERVED |
| 145 | `app/src/pages/portal/S01EmployeePortal.tsx:366` | cell | `{s.employment_contract_id.slice(-6)}` | contract ID suffix | Contract display label/name is absent | DECISION | OBSERVED |
| 146 | `app/src/pages/portal/S01EmployeePortal.tsx:533,601` | card/option | `{b.leave_type_id.slice(-8)}` | leave-type ID | `useLookup` leave-type name | SMALL | OBSERVED |

### Roster

| # | path:line | surface | what is printed | entity/enum | name available how | grade | OBSERVED/INFERRED |
|---:|---|---|---|---|---|---|---|
| 147 | `app/src/pages/roster/R01ShiftTypes.tsx:126,180` | cell | `sites.find(... )?.name_ar ?? id` / `{siteNameOf(s.site_id)}` | site ID | Sites query already exists | SMALL | OBSERVED |
| 148 | `app/src/pages/roster/R02Cycles.tsx:100,263` | cell | `...?.name_ar ?? id` / `{siteNameOf(c.scope_site_id)}` | site ID | Sites catalogue | SMALL | OBSERVED |
| 149 | `app/src/pages/roster/R02Cycles.tsx:105,270` | cell | `shiftById.get(id)?.name_ar ?? id` / `{shiftLabel(...)}` | shift-type ID | Shift catalogue/name | SMALL | OBSERVED |
| 150 | `app/src/pages/roster/R02Cycles.tsx:444` | cell | `<Code>{pattern.code}</Code>` | generated-pattern code | Pattern row has no friendly name in this summary | SMALL | OBSERVED |
| 151 | `app/src/pages/roster/R03Patterns.tsx:34,78` | cell | site-name fallback to raw ID | site ID | Sites catalogue | SMALL | OBSERVED |
| 152 | `app/src/pages/roster/R03Patterns.tsx:38,101` | cell | `patterns.find(... )?.code ?? id` / `<Code>{codeOf(...)}</Code>` | pattern code/ID | Pattern has `name_ar` | SMALL | OBSERVED |
| 153 | `app/src/pages/roster/R03Patterns.tsx:180,182` | cell | `{d.code}` / `{d.duplicate_of_code}` | duplicate-pattern codes | Duplicate read model lacks names | MEDIUM | OBSERVED |
| 154 | `app/src/pages/roster/R05AssignmentTimeline.tsx:61,269,344,357,381` | title/option/cell | ```${seg.pattern_code}...``` | pattern code | Pattern catalogue/name | MEDIUM | OBSERVED |
| 155 | `app/src/pages/roster/R05AssignmentTimeline.tsx:326,379` | cell | `{person?.name_ar ?? group.personId}` | person ID | Person map exists | SMALL | OBSERVED |
| 156 | `app/src/pages/roster/R05AssignmentTimeline.tsx:382` | cell | `{selectedSeg.department_id ?? '—'}` | department ID | Department catalogue | SMALL | OBSERVED |
| 157 | `app/src/pages/roster/R06Flip.tsx:167` | cell | `{f.scope_kind}` | flip-scope enum | No Arabic map found | SMALL | OBSERVED |
| 158 | `app/src/pages/roster/R06Flip.tsx:168` | cell | `{f.authorised_role}` | role code | Role catalogue/map | SMALL | OBSERVED |
| 159 | `app/src/pages/roster/R06Flip.tsx:170` | cell | `{f.id}` | flip-event ID | No human flip reference found | DECISION | OBSERVED |
| 160 | `app/src/pages/roster/R06Flip.tsx:213,323` | cell | `{personById.get(c.person_id)?.name_ar ?? c.person_id}` | person ID | `personById` already exists | SMALL | OBSERVED |
| 161 | `app/src/pages/roster/R06Flip.tsx:276,327-328` | cell | `{report.new_pattern_code}` / `{td.outgoing_pattern_code}` | pattern codes | Pattern names not present in report rows | MEDIUM | OBSERVED |
| 162 | `app/src/pages/roster/R06Flip.tsx:350,361` | cell | `{report.reopen_source}` | reopen-source enum | No Arabic map found | SMALL | OBSERVED |
| 163 | `app/src/pages/roster/R06Flip.tsx:360` | cell | `{d.station}` | station kind | `STATION_KIND_AR` exists | TRIVIAL | OBSERVED |
| 164 | `app/src/pages/roster/R06Flip.tsx:382` | toast | `{confirmMutation.data.id}` | flip-event ID | Use effective date/scope/pattern summary | DECISION | OBSERVED |
| 165 | `app/src/pages/roster/R07Matloub.tsx:66,72` | title/cell | `${transition.outgoing_pattern_code...}` / `entry.pattern_code` | pattern codes | Pattern names/catalogue | MEDIUM | OBSERVED |
| 166 | `app/src/pages/roster/R07Matloub.tsx:183` | cell | `{p.jobNumber ?? p.personId}` | person ID fallback | Job number is a deliberate secondary code; person name should be primary | SMALL | OBSERVED |
| 167 | `app/src/pages/roster/R08SpecialMonths.tsx:225` | cell | `... ? siteNameOf(w.scope_ref) : w.scope_ref` | generic scope ref | Site resolution exists, but non-site scope semantics require verification | DECISION | INFERRED |
| 168 | `app/src/pages/roster/R08SpecialMonths.tsx:228` | cell | `{w.roster_pattern_code}` | pattern code | Pattern name absent from row | MEDIUM | OBSERVED |
| 169 | `app/src/pages/roster/R09ClientDeclaration.tsx:61,200,209` | cell | `{entry.mapped_pattern_code}` / `{r.mapped_pattern_code ?? r.mapped_pattern_id}` | pattern code/ID | Patterns query has names | SMALL | OBSERVED |
| 170 | `app/src/pages/roster/R09ClientDeclaration.tsx:276` | cell | `{latestBatch.import_batch_ref}` | import reference | Batch filename/date can form friendly label | SMALL | OBSERVED |
| 171 | `app/src/pages/roster/R09ClientDeclaration.tsx:278` | cell | `{latestBatch.imported_by}` | user ID | User display-name lookup | SMALL | OBSERVED |
| 172 | `app/src/pages/roster/R09ClientDeclaration.tsx:285` | error | `{f.path}` | technical field path | Map to Arabic field labels | TRIVIAL | OBSERVED |
| 173 | `app/src/pages/roster/R11TransitionDays.tsx:100,198` | cell | `{person?.name ?? t.person_id}` / `{... ?? selected.person_id}` | person ID | Person name resolver | SMALL | OBSERVED |
| 174 | `app/src/pages/roster/R11TransitionDays.tsx:106-107,199` | cell | outgoing/incoming pattern codes | pattern code | Pattern catalogue/name | SMALL | OBSERVED |
| 175 | `app/src/pages/roster/R11TransitionDays.tsx:115,202` | cell | `{t.flip_event_id}` / `{selected.flip_event_id}` | flip-event ID | Use effective date/scope/pattern summary | DECISION | OBSERVED |

### Shell + UI + PWA

| # | path:line | surface | what is printed | entity/enum | name available how | grade | OBSERVED/INFERRED |
|---:|---|---|---|---|---|---|---|
| 176 | `app/src/shell/Sidebar.tsx:164` | cell | `{me.roles[0] ?? me.realm}` | role/realm code | Realm has `REALM_LABEL_AR`; role needs catalogue/map | SMALL | OBSERVED |
| 177 | `app/src/shell/StatusBar.tsx:59` | cell | `الجلسة: نشطة (المستخدم 104)` | placeholder user ID | Demo/static value; replace with current user name or omit | DECISION | OBSERVED |
| 178 | `app/src/pwa/replay.ts:62` | toast/error | ``return `${error.code}: ${error.messageEn || ...}``` | API error code | `messageOf` can surface the Arabic human message; code should be secondary or hidden | SMALL | OBSERVED |

### API server strings

| # | path:line | surface | what is printed | entity/enum | name available how | grade | OBSERVED/INFERRED |
|---:|---|---|---|---|---|---|---|
| 179 | `api/src/kernel/iam/delegation.service.ts:370` | notification | ``bodyAr: `تفويض من ${input.from_user_id} إلى ${input.to_user_id}: ${reason}``` | user IDs | Query user display names when composing, or snapshot names into notification | SMALL | OBSERVED |
| 180 | `api/src/kernel/iam/delegation.service.ts:412` | notification | ``bodyAr: `انتهى التفويض بين ${revoked.from_user_id} و ${revoked.to_user_id}: ${reason}``` | user IDs | Same user-name resolver | SMALL | OBSERVED |
| 181 | `api/src/surfaces/workflow/client-approval.service.ts:65` | notification | ``bodyAr: `أعاد تعديل لاحق على السجل ${recordId}...` `` | attendance-record ID | Record context/name projection | MEDIUM | OBSERVED |
| 182 | `api/src/surfaces/workflow/approval.service.ts:719,749` | notification | ``bodyAr: `تم رفض السجل ${record.id}...``` / ``رفض العميل ... ${record.id}`` | attendance-record ID | Include person/date/site or snapshot record subject | MEDIUM | OBSERVED |
| 183 | `api/src/surfaces/workflow/escalation.job.ts:134` | notification | ``bodyAr: `تجاوز السجل ${recordId}...``` | attendance-record ID | Record subject projection | MEDIUM | OBSERVED |
| 184 | `api/src/surfaces/workflow/escalation.job.ts:221` | notification | ``bodyAr: `تجاوز البند ${itemId}...``` | review-queue item ID | Queue subject/name projection | MEDIUM | OBSERVED |
| 185 | `api/src/surfaces/workflow/escalation.job.ts:281` | notification | ``bodyAr: `تجاوز بند موافقة العميل ${itemId}...``` | client-approval item ID | Add client/person/date context; exact wording is a product choice | DECISION | OBSERVED |
| 186 | `api/src/kernel/audit/index.ts:281` | error | ``messageAr: `السبب مطلوب لإجراء حساس: ${event.entityType}.${event.action}``` | entity/action codes | Arabic entity/action map | SMALL | OBSERVED |
| 187 | `api/src/kernel/iam/external.service.ts:121` | error | ``... ${what}`` | permission/action code | Map permission/action codes to Arabic labels | SMALL | OBSERVED |
| 188 | `api/src/kernel/iam/users.admin.service.ts:99` | error | ``... لـ ${what} ...`` | grant/scope code | Existing scope resolver; add human label | SMALL | OBSERVED |
| 189 | `api/src/kernel/identity/onboarding/onboarding.errors.ts:34` | error | ``... ${action}`` | onboarding action code | Arabic action map | SMALL | OBSERVED |
| 190 | `api/src/kernel/identity/onboarding/onboarding.errors.ts:61` | error | ``${args.action} ... ${args.entity} ... ${args.status}`` | action/entity/status codes | Arabic maps or structured error details | SMALL | OBSERVED |
| 191 | `api/src/kernel/org/commercial-contract.service.ts:293` | error | ``العقد ${id}`` | contract ID | Contract code/name is available | SMALL | OBSERVED |
| 192 | `api/src/kernel/org/department.service.ts:213` | error | ``القسم ${id}`` | department ID | Department `name_ar` | SMALL | OBSERVED |
| 193 | `api/src/kernel/rules/dry-run/activation.service.ts:102` | error | ``مجموعة القواعد ${set.status}`` | rule-set status | `RULE_SET_STATUS_AR` | TRIVIAL | OBSERVED |
| 194 | `api/src/kernel/rules/rule.service.ts:38,86,158,222,232` | error | ``fields.map((field) => field.path).join('، ')`` | field paths/attribute names | Targeting attribute and field-label maps | SMALL | OBSERVED |
| 195 | `api/src/kernel/rules/rule.service.ts:251` | error | ``مجموعة القواعد بحالة ${set.status}`` | rule-set status | `RULE_SET_STATUS_AR` | TRIVIAL | OBSERVED |
| 196 | `api/src/kernel/rules/rule.service.ts:279` | error | ``messageAr: `القالب ${rule.templateId} غير موجود``` | template ID | Resolve template code/name | MEDIUM | OBSERVED |
| 197 | `api/src/kernel/rules/rule.service.ts:291` | error | ``${template.kind}.${template.code}`` / `${rule.kind}` | template/rule codes | Existing `KIND_LABEL_AR`; template code may remain secondary | SMALL | OBSERVED |
| 198 | `api/src/kernel/rules/completeness/messages.ts:26,47,68` | error | raw rule kind/parameter interpolation | rule kind/parameter | A12 has kind labels; parameter labels need a map | SMALL | OBSERVED |
| 199 | `api/src/kernel/rules/completeness/additional-checks.ts:265,278` | error | raw leave-type code/condition kind | leave type/condition | Leave lookup and `CONDITION_LABEL` | SMALL | OBSERVED |
| 200 | `api/src/money/payroll/leave/requests.service.ts:450` | error | ``${condition}`` | condition kind | Existing condition label map | TRIVIAL | OBSERVED |
| 201 | `api/src/money/payroll/leave/types.service.ts:120,126` | error | raw condition kind/leave code | condition/leave type | Condition map and leave catalogue | SMALL | OBSERVED |
| 202 | `api/src/money/payroll/close/periods.service.ts:152` | error | ``${period.status}`` | accounting-period status | Arabic period-status map | TRIVIAL | OBSERVED |
| 203 | `api/src/operations/attendance/authorisation/overtime-authorization.service.ts:247` | error | ``${id}`` | overtime-authorisation ID | Use scope/person/date summary; whether ID is needed is a decision | DECISION | OBSERVED |
| 204 | `api/src/operations/attendance/queues/queue.service.ts:291` | error | ``${input.resolution_kind}`` / `${before.kind}` | resolution/queue kind | Existing queue/resolution maps | SMALL | OBSERVED |
| 205 | `api/src/operations/attendance/queues/queue.service.ts:363` | error | ``${before.id}`` | queue-item ID | Queue subject/name projection | MEDIUM | OBSERVED |
| 206 | `api/src/operations/rostering/pattern.service.ts:274` | error | ``${id}`` | pattern ID | Pattern code/name | MEDIUM | OBSERVED |
| 207 | `api/src/operations/classification/runner.ts:1601` | error | ``${record.employment_contract_id}`` | employment-contract ID | Contract/person context | MEDIUM | OBSERVED |
| 208 | `api/src/operations/rostering/flip/confirm.ts:55` | error | ``${previewId}`` | flip-preview ID | Use effective date/scope/pattern summary | MEDIUM | OBSERVED |
| 209 | `api/src/operations/rostering/assignment-support.ts:123-130` | error | ``${conflicting.pattern_code} (#${conflicting.id}...)`` | pattern/contract IDs | Add pattern and contract names; codes may be secondary | MEDIUM | OBSERVED |
| 210 | `api/src/surfaces/sync/sync.service.ts:1083` | error | ``${deviceClientId}`` | tablet/device client ID | Device label/serial/name resolver | MEDIUM | OBSERVED |
| 211 | `api/src/platform/http/idempotency.interceptor.ts:174` | error | ``${key}`` | idempotency key | Technical key should normally be omitted or explicitly labelled | DECISION | OBSERVED |
| 212 | `api/src/operations/rostering/calendar-support.ts:116` | error | ``${entity}`` | technical entity string | Call-site semantics were not fully verifiable; add an entity-label map if human-facing | SMALL | INFERRED |
| 213 | `api/src/kernel/identity/person.service.ts:150,230`; `api/src/kernel/identity/onboarding/onboarding.service.ts:121` | error | ``${national_id}`` / ``${nationalId}`` | national identifier | Legal identifier may be necessary to resolve duplicate; product/security decision required | DECISION | OBSERVED |
| 214 | `api/src/operations/attendance/devices/registry.ts:43` | error | ``${serial}`` | device serial | Serial may be needed to identify the conflict, but device name should accompany it | DECISION | OBSERVED |

No human-facing PDF/XLSX/CSV builder was observed in the inspected API sources. `api/src/money/disbursement/file.service.ts:52-78` generates machine-to-bank CSV and is excluded. The UI storage-key findings remain human-facing.

## 3. UNTRANSLATED VOCABULARIES

These are vocabularies for which I found no Arabic label map covering the raw values. Page-local maps that already cover the values are omitted.

| contract path | enum | values |
|---|---|---|
| `packages/contracts/src/attendance/enums.ts:74-80` | `RESOLUTION_REASONS` | `unknown_badge`, `ambiguous_badge`, `no_device`, `matched_identifier`, `department_string_mismatch` |
| `packages/contracts/src/attendance/enums.ts:372-388` | `OT_POLICY_MODES` | `required`, `required_above_threshold`, `not_required` |
| `packages/contracts/src/attendance/enums.ts:380-388` | `OT_COVERAGE_REASONS` | `pre_gate_date`, `department_not_required`, `below_threshold`, `authorised`, `ceiling_exhausted`, `no_authorisation`, `contract_not_eligible` |
| `packages/contracts/src/attendance/enums.ts:420-421` | `TRAVEL_MATRIX_SOURCES` | `computed`, `edited` |
| `packages/contracts/src/attendance/enums.ts:441-442` | `SYNC_RESULTS` | `applied`, `duplicate`, `conflict_queued`, `rejected` |
| `packages/contracts/src/classification/source.ts:28-30` | `ROSTER_DAY_KINDS` | `work`, `rest`, `public_holiday`, `unassigned` — the first three have a roster map; `unassigned` does not |
| `packages/contracts/src/classification/source.ts:49-50` | `MIDNIGHT_SPLIT_SOURCES` | `overtime_first`, `basic_first` |
| `packages/contracts/src/classification/source.ts:58-60` | `CONCURRENCY_CHECK_KINDS` | `time_overlap`, `day_sum_only` |
| `packages/contracts/src/classification/source.ts:78-106` | classification run enums | triggers: `manual`, `attendance_change`, `roster_change`, `authorisation_change`, `holiday_change`, `midnight_decision`, `payroll_run`, `rule_activation`; scopes: `department`, `site`, `person`, `contract`, `record`, `legal_entity`; statuses: `running`, `complete`, `failed` |
| `packages/contracts/src/onboarding.ts:244-245` | `ONBOARDING_STATUSES` | `in_progress`, `submitted`, `approved`, `rejected` |
| `packages/contracts/src/onboarding.ts:337-338` | `MOBILIZATION_BATCH_STATUSES` | `previewed`, `committed`, `abandoned` |
| `packages/contracts/src/payroll/enums.ts:53-64` | `PAYSLIP_HOUR_CLASSES` | `basic`, `overtime`, `unauthorised_overtime`, `rest_day`, `holiday`, `holiday_allowance`, `rest_entitlement`, `leave`, `transfer` |
| `packages/contracts/src/payroll/enums.ts:91-101` | deduction enums | types: `ss_employee`, `income_tax`, `advance_repayment`, `eos_accrual`; statuses: `reserved`, `posted` |
| `packages/contracts/src/payroll/enums.ts:104-105` | `REST_PRORATION_KINDS` | `weekly`, `monthly`, `none` |
| `packages/contracts/src/payroll/enums.ts:139-144` | cycle enums | statuses: `draft`, `open`, `closed`; routing: `direct`, `على_راتبه` |
| `packages/contracts/src/payroll/enums.ts:153-154` | `LEAVE_BALANCE_SOURCES` | `opening`, `accrual`, `request`, `adjustment` |
| `packages/contracts/src/payroll/enums.ts:179-196` | recovery enums | statuses: `none`, `in_recovery`, `written_off`, `recovered`; stages: `detected`, `contacted`, `deduction_scheduled`, `escalated`, `legal`, `closed` |
| `packages/contracts/src/payroll/enums.ts:209-226` | social-security enums | bases: `monthly_salaried`, `daily_threshold_met`, `first_month_below_16`, `below_threshold`, `not_enrolled`, `enrolled_override`; warnings have a page-local map |
| `packages/contracts/src/payroll/enums.ts:252-273` | payment-file/suspense enums | payment statuses: `incomplete`, `normal`, `موقف`, `موقف_للمخالصة`, `تمت_المخالصة`, `transferred_على_راتبه`; file statuses: `generated`, `transmitted`, `recalled`; suspense sources: `hold`, `recall`, `opening_withheld_unvouchered`, `opening_held` |
| `packages/contracts/src/payroll/enums.ts:276-281` | transfer enums | `نقل_department_hours`, `على_راتبه_cycle_to_monthly`; statuses: `draft`, `applied`, `void` |
| `packages/contracts/src/payroll/enums.ts:315-321` | wallet/policy enums | wallet providers: `orange_money`, `zain_cash`; negative-net policy: `halt` |
| `packages/contracts/src/rostering/cycle.ts:29-30` | `TRANSITION_DAY_RULES` | `double_shift`, `enforced_rest`, `split_at_handover` |
| `packages/contracts/src/rostering/flip.ts:28-29` | `FLIP_SCOPE_KINDS` | `site`, `department`, `contract` |
| `packages/contracts/src/rostering/pattern.ts:31-32` | `BOUNDARY_ROLES` | `incoming`, `outgoing`, `both` |
| `packages/contracts/src/rostering/special-period.ts:29-33` | special-period enums | scopes: `legal_entity`, `client`, `site`, `department`; adjustment kinds: `explicit_hours`, `ratio` |
| `packages/contracts/src/workflow/enums.ts:44-45` | `STATION_GATES` | `payroll`, `invoice` |
| `packages/contracts/src/workflow/enums.ts:51-62` | approval enums | subjects: `attendance_record`, `accounting_period`, `leave_request`, `advance`; decisions: `approve`, `reject`, `reopen`, `propose`, `withdraw` |
| `packages/contracts/src/workflow/enums.ts:143-146` | `OFFBOARDED_SIDES` | `tajwal`, `client` |

Diagnostic/identifier-oriented vocabularies were not counted as ordinary untranslated UI findings: `Trace.tsx`, E04 identifier mapping, T06 punch inspection, and RP4 audit explorer intentionally expose identifiers as their subject matter.

## 4. PAGES/MODULES WITH NO FINDINGS

- `app/src/pages/Home.tsx`
- `app/src/pages/Login.tsx`
- `app/src/pages/AcceptInvitation.tsx`
- `A05JobTitles.tsx`
- `A06Lookups.tsx`
- `A14ApprovalChains.tsx`
- `A18ExternalUsers.tsx`
- `A13/grants.ts`
- `A18/reverify-state.ts`
- `admin/rule-editor/ConditionBuilder.tsx`
- `admin/rule-editor/ParamsForm.tsx`
- `admin/rule-editor/paramSchema.ts`
- `admin/rule-editor/targeting.ts`
- `admin/rule-editor/vocab.ts`
- `attendance/T01/logic.ts`
- `attendance/T02/logic.ts`
- `attendance/T03WeeklySheet.tsx`
- `attendance/T06PunchInspector.tsx` — diagnostic punch evidence view
- `attendance/T07/logic.ts`
- `attendance/T08Adjustments.tsx`
- `attendance/T09SignedSheet.tsx`
- `attendance/cell-styles.ts`
- `attendance/hours-draft.ts`
- `attendance/queue-payloads/MidnightPhChoice.tsx`
- `attendance/queue-payloads/UnauthorisedOvertime.tsx`
- `attendance/site-department-scope.ts`
- `attendance/useReasonCatalogue.ts`
- `billing/B01BillingLines.tsx`
- `employee/E02/logic.ts`
- `employee/E03/logic.ts`
- `employee/E04IdMapping.tsx` — identifier-mapping surface
- `employee/E06FinancialAccount.tsx`
- `employee/E09OpeningBalances.tsx`
- `payroll/P04/vocab.ts`
- `portal/C02ClientMonthly.tsx`
- `portal/RP3Exceptions.tsx`
- `portal/RP4AuditExplorer.tsx` — identifier-oriented audit explorer
- `roster/R04YearlyPlan.tsx`
- `roster/R10Variance.tsx`
- `app/src/shell/AppShell.tsx`
- `app/src/shell/ScreenGate.tsx`
- `app/src/shell/TopBar.tsx`
- `app/src/shell/icons.ts`
- `app/src/ui/Badge.tsx`
- `app/src/ui/Button.tsx`
- `app/src/ui/Card.tsx`
- `app/src/ui/DataTable.tsx`
- `app/src/ui/Field.tsx`
- `app/src/ui/InvitationLinkModal.tsx`
- `app/src/ui/Num.tsx`
- `app/src/ui/Page.tsx`
- `app/src/ui/PersonPicker.tsx`
- `app/src/ui/SearchSelect.tsx`
- `app/src/ui/Tabs.tsx`
- `app/src/ui/Trace.tsx` — diagnostic trace view
- `app/src/nav/screens.ts`
- `app/src/pwa/cache.ts`
- `app/src/pwa/capture.ts`
- `app/src/pwa/db.ts`
- `app/src/pwa/device.ts`
- `app/src/pwa/index.ts`
- `app/src/pwa/online.ts`
- `app/src/pwa/outbox.ts`
- `app/src/pwa/register.ts`
- `app/src/pwa/staleness.ts`

## 5. SUGGESTED LANE SPLIT

1. **Entity/name resolution and read-model enrichment** — findings `1–14, 16–23, 25–28, 30–45, 46–64, 71–82, 86–91, 93, 96–103, 105–109, 113–119, 123–146, 147–176`.  
   Files: `app/src/api/org.ts`, `lookups.ts`, identity/payroll contracts and read models, affected admin/attendance/employee/payroll/portal/roster pages. Effort: large.

2. **Central Arabic vocabulary maps and formatter reuse** — findings `15, 29, 49, 51, 62–64, 73, 83–85, 92, 94, 101–102, 106–107, 110, 115, 119–121, 128, 134–145, 149, 157–163, 172, 186–205`.  
   Files: `app/src/api/*.ts`, page-local vocab files, `packages/contracts/src/*/enums.ts`, server validation/error builders. Effort: medium-to-large.

3. **Payroll, audit, notification, and workflow projections** — findings `18–23, 30, 40–45, 88–97, 103, 108–134, 136, 143–146, 179–210`.  
   Files: payroll contracts/read models, `api/src/surfaces/workflow/**`, audit read models, notification composers, payroll pages. Effort: large.

4. **Reports, exports, storage references, and technical identifiers** — findings `65–70, 95, 98–99, 108, 111–122, 131–142, 159, 164, 170–172, 177–178, 211–214`.  
   Files: billing/report/payroll export surfaces, PWA replay, storage-key consumers, server error/notification strings. Effort: medium, with product decisions.

Collision points:

- Lane 1 and Lane 3 will collide on payroll/identity contracts, API read models, `app/src/api/org.ts`, and user-name projections.
- Lane 2 and Lane 3 will collide on `api/src/kernel/rules/rule.service.ts`, completeness messages, and `app/src/lib/api-errors.ts`.
- Lane 3 and Lane 4 will collide on `P10Disbursement.tsx`, `RP2ReportRunner.tsx`, and shared export/read-model contracts.

## 6. OPEN QUESTIONS

- For invoices, settlements, payslips, credit notes, advances, flip events, queue items, and storage objects with no human name: should the UI show a business document number, a person/date summary, or omit the identifier entirely?
- Should technical identifiers such as object-storage keys, idempotency keys, import references, and rule IDs ever be visible outside diagnostic views?
- When a notification or audit event is created, should it snapshot the human names at event time or resolve current names later?
- For generic scope references, is the intended label always the referenced entity’s Arabic name, or should scope kind and code remain as secondary context?
- Should business codes such as pattern codes, package codes, and contract codes remain visible as secondary hints beside names?
- Should national IDs and device serials remain in duplicate/conflict errors for operational disambiguation, or be masked with a human name and last digits?
- Should `StatusBar.tsx` remove the placeholder user ID `104`, or should it use the authenticated user’s display name?
- Are B05 technical classification fields intended for operators or only for developer diagnostics?
- Is RP4 intentionally exempt from the programme because identifiers are the audit subject, or should it also receive human-readable entity labels?
- Is E04/T06 similarly exempt permanently, or only while the diagnostic workflows remain identifier-oriented?

## 7. COVERAGE STATEMENT

- Walked file-by-file: all files under `app/src/pages/**`, `app/src/shell/**`, `app/src/ui/**`, `app/src/pwa/**`, and `app/src/nav/**`.
- Read the shared resolution sources: `app/src/lib/format.ts`, `reason-text.ts`, `api/query-plumbing.ts`, `api/org.ts`, `api/lookups.ts`, `ui/SearchSelect.tsx`, `ui/PersonPicker.tsx`, `ui/Badge.tsx`, `ui/DataTable.tsx`, `ui/Trace.tsx`, and label maps under `app/src` and `packages/contracts/src`.
- API coverage was targeted/source-driven: searched all `api/src` human-facing error, notification, workflow, audit, export, sync, and read-model builders, then opened the relevant files and exact lines. It was not a line-by-line walk of every API source file.
- Contract coverage was targeted at enum declarations, shared label maps, and affected read shapes; it was not a line-by-line walk of every contract schema.
- `docs/CONVENTIONS.md` was absent; `docs/phases/CONVENTIONS.md`, `AGENTS.md`, and project instructions were read.
- Excluded logs, console output, test fixtures, seed data, routes, `data-*`, `key`, non-content `aria-*`, deliberate code-next-to-name displays, and diagnostic identifier views.
- No files were edited, created, deleted, staged, or committed. Test suites and typecheck were not run.

=== INVENTORY END ===