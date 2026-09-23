# Pagination — exploration inventory (gpt-5.6-luna, read-only, 20 Sep 2026)

Raw inventory behind `pagination-contract.md`. Line numbers are approximate — re-verify before editing. Where Part 3 disagrees with the contract, the contract wins.

**Amended 22 Sep 2026** — this is no longer a pure 20 Sep snapshot. A-15 was wired off `packages/seed-data`: its site pickers now read `GET /sites`, and `GET /api/devices/badges` landed for its enrolled-badge panel, column and KPI. Part 1 gained row 48 (and 48–121 shifted up by one; Part 2's own numbering is untouched), and Part 2 row 16 was rewritten — it claimed «badge data is currently seed/static» and «device filters should become server params», and neither is true any more.

## Part 1

Inventory key:

- `LO` = current `limit`/`offset`; `P` = current 1-based `page` with fixed size 50; `PL` = `page` + `limit`; `L` = `limit` only; `—` = no paging.
- `F` means count/aggregate is currently over the full filtered set; `P-local` means page-local or post-fetch slicing is unsafe.
- `S` marks a `z.strictObject` query schema that currently rejects new query keys.

| # | method+path | controller file:line | service/repo query file:line | current paging style | Zod query schema or inline | `ORDER BY` present? deterministic `id` tie-breaker? | `total_row_count` today | `totals` today | UI hooks that call it | API specs pinning paging/shape |
|---:|---|---|---|---|---|---|---|---|---|---|
| 1 | `GET /api/audit` | `api/src/kernel/audit/audit.controller.ts:17-28` | `api/src/kernel/audit/index.ts:334-357` | LO | inline | `at DESC, id DESC`; yes | separate full count | `{}` | `app/src/api/periods.ts:151-162` → RP4 | `api/test/gates/p0/pagination-row-count.spec.ts:65-221` |
| 2 | `GET /api/overrides/audit` | `api/src/kernel/audit/override.controller.ts:35-54` | controller SQL `api/src/kernel/audit/override.controller.ts:40-53` | LO | inline | `proposed_at DESC`; no | separate full count | `{}` | none found | none |
| 3 | `GET /api/reason-codes` | `api/src/kernel/audit/reason-code.controller.ts:61-89` | controller SQL `api/src/kernel/audit/reason-code.controller.ts:68-89` | LO | inline | `domain, code`; no | separate full count | `{}` | `app/src/api/identity.ts:468-473`; A17, P04, P06, C01 | `api/test/gates/p0/pagination-row-count.spec.ts:65-221` |
| 4 | `GET /api/delegations` | `api/src/kernel/iam/delegation.controller.ts:29-34` | `api/src/kernel/iam/delegation.service.ts:270-287` | — | `packages/contracts/src/users.ts:461-464` S | `from_date DESC, id`; yes | separate full count | `{}` | `app/src/api/delegations.ts:60-70`; A18 | external-lifecycle specs pin shape |
| 5 | `GET /api/users` | `api/src/kernel/iam/user.controller.ts:41-61` | `api/src/kernel/iam/users.admin.service.ts:165-173` | LO, but fetch-all then slice in controller | `packages/contracts/src/users.ts:454-459` S, missing page keys | service returns all; controller slices | `{}` | `app/src/api/users.ts:94-103`; A13 | `api/test/gates/p0/pagination-row-count.spec.ts:65-221` |
| 6 | `GET /api/users/external` | `api/src/kernel/iam/users-admin.controller.ts:94-106` | `api/src/kernel/iam/iam/external.service.ts:440-463` | — | inline | `invited_at DESC, login`; no `id` tie | separate full count | `{}` | `app/src/api/users.ts:152-160`; A18 | external lifecycle specs |
| 7 | `GET /api/roles` | `api/src/kernel/iam/users-admin.controller.ts:243-280` | controller SQL `api/src/kernel/iam/users-admin.controller.ts:258-280` | — | inline | `realm, code`; no | `rows.length` | `{}` | `app/src/api/users.ts:116-121`; A13, A14, P11 | none |
| 8 | `GET /api/roles/:id/field-visibility` | `api/src/kernel/iam/users-admin.controller.ts:283-296` | `api/src/kernel/iam/users.admin.service.ts:568-581` | — | inline | `entity, field`; no | `rows.length` | `{}` | `app/src/api/users.ts:133-140`; A13 | field-visibility specs pin shape |
| 9 | `GET /api/persons/:id/contracts` | `api/src/kernel/identity/contract.controller.ts:67-80` | `api/src/kernel/identity/contract.service.ts:276-284`; repo `contract.repository.ts:207-222` | — | inline | `effective_from, id`; yes | `rows.length` | `{}` | `app/src/api/identity.ts:374-385`; E02, E03 | `api/test/gates/p1/org-crud-dated.spec.ts:1` |
| 10 | `GET /api/sites/:siteId/departments/:departmentId/contracts` | `api/src/kernel/identity/contract.controller.ts:164-182` | `api/src/kernel/identity/contract.service.ts:287-306`; repo `contract.repository.ts:246-289` | LO | inline | `person_id, effective_from, id`; yes | window count before limit; empty-page bug avoided only when rows exist | `{}` | `app/src/pages/roster/R06Flip.tsx:59-75` | identity/rostering specs |
| 11 | `GET /api/identity/merge-candidates` | `api/src/kernel/identity/merge/merge.controller.ts:77-89` | `api/src/kernel/identity/merge/merge.repository.ts:281-312` | LO | inline | `score DESC, detected_at DESC, id`; yes | window count; empty-page bug possible | `{}` | `app/src/api/identity.ts:514-530`; E05 | `api/test/gates/p1/merge.spec.ts:1` |
| 12 | `GET /api/persons/:id/disbursement/history` | `api/src/kernel/identity/onboarding/disbursement.controller.ts:60-75` | `api/src/kernel/identity/onboarding/disbursement.service.ts:130`; repo `disbursement.repository.ts:79-90` | — | inline | `valid_from DESC, id DESC`; yes | bare array | none | none found | none |
| 13 | `GET /api/persons/:id/documents` | `api/src/kernel/identity/onboarding/document.controller.ts:42-53` | `api/src/kernel/identity/onboarding/document.service.ts:136`; repo `document.repository.ts:111-122` | — | inline | `uploaded_at DESC, id DESC`; yes | bare array | none | `app/src/api/identity.ts:412-420`; E02 | onboarding/document specs |
| 14 | `GET /api/onboarding` | `api/src/kernel/identity/onboarding/onboarding.controller.ts:62-70` | `api/src/kernel/identity/onboarding/onboarding.service.ts:132-136`; repo `onboarding.repository.ts:214-245` | P, fixed 50 | `packages/contracts/src/onboarding.ts:303-309` S | `created_at ASC, id ASC`; yes | separate full count | `{}` | `app/src/api/onboarding.ts:118-126`; E07 | onboarding specs |
| 15 | `GET /api/identity/unresolved-badges` | `api/src/kernel/identity/onboarding/unresolved-badge.controller.ts:38-48` | `unresolved-badge.service.ts:80-88`; repo `unresolved-badge.repository.ts:82-112` | P, fixed 50 | `packages/contracts/src/onboarding.ts:592-597` S | `punch_count DESC, last_seen_at DESC, id`; yes | separate full count | `{}` | `app/src/api/identity.ts:489-499`; E04, A15 | onboarding/unresolved-badge specs |
| 16 | `GET /api/persons` | `api/src/kernel/identity/person.controller.ts:97-115` | `api/src/kernel/identity/search.ts:180-253` | LO | inline | `master_job_number NULLS LAST, id`; yes | window count; empty-page bug possible | `{}` | `app/src/api/identity.ts:281-294`; E01, E02, E04, E10, P04-P09, R05, R06, R07, PersonPicker | identity/tenancy specs |
| 17 | `GET /api/persons/:id/identifiers` | `api/src/kernel/identity/person.controller.ts:197-203` | `identifier.service.ts:32`; repo `identifier.repository.ts:52-70` | — | inline | `kind, valid_from DESC`; no | bare array | none | `app/src/api/identity.ts:355-362`; E02, E04 | identity specs |
| 18 | `GET /api/persons/:id/financial-account` | `api/src/kernel/identity/person.controller.ts:225-253` | controller currently constructs empty nested ledgers | — | inline | nested arrays have no SQL order | nested counts are all `0` | nested `totals` exist, all zero | `app/src/api/identity.ts:432-439`; E06 | `app/test/pages/e06.spec.tsx:1` |
| 19 | `GET /api/job-titles` | `api/src/kernel/lookups/job-title.controller.ts:41-48` | `job-title.service.ts:87-92` | — | inline | `code`; no | `rows.length` | `{}` | `app/src/api/lookups.ts:258-270`; A05, E08 | lookup specs |
| 20 | `GET /api/job-titles/:id/grades` | `api/src/kernel/lookups/job-title.controller.ts:95-105` | `job-title.service.ts:135-143` | — | inline | `sort_order, code`; no | `rows.length` | `{}` | `app/src/api/lookups.ts:294-303`; A05, A04 fan-out | lookup specs |
| 21 | `GET /api/job-titles/:id/rates` | `api/src/kernel/lookups/job-title.controller.ts:123-133` | `default-rate.service.ts:42-52` | — | inline | `grade_id, valid_from`; no | `rows.length` | `{}` | `app/src/api/lookups.ts:320-330`; A05 | title-rate specs |
| 22 | `GET /api/lookups/:kind` | `api/src/kernel/lookups/lookups.controller.ts:53-63` | `lookup-catalogue.service.ts:135-147` | — | inline | `code`; no | `rows.length` | `{}` | `app/src/api/lookups.ts:179-188`; A06, reason catalogue | `api/test/gates/p1/lookups.spec.ts:1` |
| 23 | `GET /api/clients` | `api/src/kernel/org/client.controller.ts:30-37` | `client.service.ts:62-77` | — | inline | `code`; no | `rows.length` | `{}` | `app/src/api/org.ts:156-163`; A01-A04, A08, A13 | `api/test/gates/p1/org-crud-dated.spec.ts:1` |
| 24 | `GET /api/clients/:id/commercial-contracts` | `api/src/kernel/org/client.controller.ts:47-54` | `commercial-contract.service.ts:242-260` | — | inline | `code, valid_from`; no | `rows.length` | `{}` | `app/src/api/org.ts:174-184`; fan-out `:198-207`; A01, A03, A04, A08 | org/price-list specs |
| 25 | `GET /api/commercial-contracts/:id/versions` | `api/src/kernel/org/commercial-contract.controller.ts:37-39` | `commercial-contract.service.ts:268-276` | — | inline | `valid_from`; no | bare array | none | no current hook found | none |
| 26 | `GET /api/departments` | `api/src/kernel/org/department.controller.ts:28-35` | `department.service.ts:156-175` | — | inline | `code, opened_on`; no | `rows.length` | `{}` | `app/src/api/org.ts:395-403`; A13, R06, P12 | org specs |
| 27 | `GET /api/price-lists` | `api/src/kernel/org/price-list.controller.ts:61-80` | `price-list.service.ts:181-193` | — | inline | `valid_from DESC`; no | `rows.length` | `{}` | `app/src/api/org.ts:536-568`; A01, A04 | `api/test/gates/p1/price-list-preview-diff.spec.ts:1` |
| 28 | `GET /api/price-lists/:id/items` | `api/src/kernel/org/price-list.controller.ts:91-95` | `price-list.service.ts:207-213` | — | inline | `billing_title_id, grade_id, hour_class`; no | `rows.length` | `{}` | `app/src/api/org.ts:574-589`; A04 | price-list specs |
| 29 | `GET /api/sites` | `api/src/kernel/org/site.controller.ts:29-35` | `site.service.ts:108-118` | — | inline | `code`; no | `rows.length` | `{}` | `app/src/api/org.ts:350-356`, `app/src/api/identity.ts:454-459`, `app/src/api/onboarding.ts:167-172`; many screens | org/device specs |
| 30 | `GET /api/sites/:id/departments` | `api/src/kernel/org/site.controller.ts:45-56` | `department.service.ts:156-175` | — | inline | `code, opened_on`; no | `rows.length` | `{}` | `app/src/api/org.ts:373-385`; `useFanOut` `:216-224`; A02, R06, T screens | org specs |
| 31 | `GET /api/work-packages` | `api/src/kernel/org/work-package.controller.ts:21-29` | `work-package.service.ts:84-102` | — | inline | `created_at DESC, id`; yes | `rows.length` | `{}` | `app/src/api/org.ts:490-498`; A03, E08, P09, P12 | org specs |
| 32 | `GET /api/rule-sets` | `api/src/kernel/rules/rule-set.controller.ts:61-92` | controller SQL `rule-set.controller.ts:63-91` | LO | inline | `created_at DESC, id`; yes | separate full count | `{}` | `app/src/api/rules.ts:197-206`; A09-A12 | `api/test/gates/p0/pagination-row-count.spec.ts:65-221` |
| 33 | `GET /api/rule-sets/:id` — embedded `rules[]` | `api/src/kernel/rules/rule-set.controller.ts:96-115` | `rule-set.service.ts` detail query | — | inline | rule order is payload-defined; no page | detail has no top-level count | embedded rules only | `app/src/api/rules.ts:213-218`; A09, A10, A11 | rule activation/completeness specs |
| 34 | `GET /api/rule-sets/:a/diff/:b` — `added[]`, `removed[]`, `changed[]` | `api/src/kernel/rules/rule-set.controller.ts:122-129` | rule-set diff service invoked by controller | — | inline | diff arrays are generated order; no id tie | embedded counts only | diff arrays, no `totals` | `app/src/api/rules.ts:231-236`; A09 | rule diff specs |
| 35 | `GET /api/rule-templates` | `api/src/kernel/rules/rule-template.controller.ts:17-23` | `template.service.ts:40-46` | LO, post-fetch slice | inline | `kind, code, template_version`; no | `all.length` | `{}` | `app/src/api/rules.ts:243-248`; A10, A11 | `api/test/gates/p0/pagination-row-count.spec.ts:65-221` |
| 36 | `GET /api/site-profiles` | `api/src/kernel/rules/site-profile.controller.ts:28-41` | controller SQL `site-profile.controller.ts:31-39` | LO | inline | `code`; no | separate full count | `{}` | `app/src/api/site-profiles.ts:24-29`; A11, A02 | `api/test/gates/p0/pagination-row-count.spec.ts:65-221` |
| 37 | `GET /api/tags` | `api/src/kernel/rules/tag.controller.ts:68-81` | controller SQL `tag.controller.ts:69-81` | LO | inline | `code`; no | separate full count | `{}` | `app/src/api/tags.ts:69-74`; A16, E01 | `api/test/gates/p0/pagination-row-count.spec.ts:65-221` |
| 38 | `GET /api/tags/:id/members` | `api/src/kernel/rules/tag.controller.ts:94-116` | controller SQL `tag.controller.ts:98-112` | LO | inline | `subject_kind, subject_ref`; no | `COUNT(*) OVER()`; empty page returns `0` | `{}` | `app/src/api/tags.ts:86-94`; A16 | `api/test/gates/p0/pagination-row-count.spec.ts:65-221` |
| 39 | `GET /api/dry-run-reports/:id` — embedded report rows | `api/src/kernel/rules/dry-run-report.controller.ts:37-80` | controller report JSON slicing `:43-80` | LO | inline | stored JSON order; no SQL tie | stored `report.row_count` | `delta` is computed over `allRows`, not page | `app/src/api/rules.ts:260-265`; A09 | `api/test/gates/p0/pagination-row-count.spec.ts:181-225` |
| 40 | `GET /api/completeness-reports/:id` — embedded `rows[]` | `api/src/kernel/rules/completeness-report.controller.ts:22-34` | controller SQL JSON payload | — | inline | stored report order | stored `error_count`/`warning_count` | embedded report counters | `app/src/api/rules.ts:357-365` receives report via POST; A12 | completeness specs |
| 41 | `GET /api/traces/:id` — embedded `steps[]` | `api/src/kernel/rules/tag.controller.ts:262-269` | `api/src/kernel/rules/trace.ts:116-120` | — | inline | trace step order is semantic | no list count | embedded steps | `app/src/api/rules.ts:273-278`; E10, P08 | `api/test/gates/p4/trace-shape.spec.ts:1` |
| 42 | `GET /api/overtime-authorizations` | `api/src/operations/attendance/authorisation/overtime-authorization.controller.ts:154-163` | `overtime-authorization.service.ts:345-379` | P, fixed 50 | `packages/contracts/src/attendance/authorisation.ts:291-315` S | `authorised_at DESC, id`; yes | separate full filtered count | full hours/blocks totals | `app/src/api/authorisations.ts:76-91`; A17 | `api/test/gates/p3/overtime-routes.spec.ts:1` |
| 43 | `GET /api/overtime-authorizations/policy-report` | `.../overtime-authorization.controller.ts:165-169` | same service report path | — | `packages/contracts/src/attendance/authorisation.ts:728-731` S | report/group order | report count | policy aggregates | A17 | overtime specs |
| 44 | `GET /api/overtime/unauthorised` | `.../overtime-authorization.controller.ts:184-191` | same service family | P, fixed 50 | `authorisation.ts:333-351` S | service order | full count | unauthorised seconds/blocking totals | `app/src/api/authorisations.ts:108-117`; A17 | `api/test/gates/p3/overtime-routes.spec.ts:1` |
| 45 | `GET /api/devices` | `api/src/operations/attendance/devices/devices.controller.ts:154-?` | `devices/list.ts:79-126` | — | `packages/contracts/src/attendance/device.ts:172-187` S | `site name, site_id, device name, device.id`; yes | full registry count | active/retired/credentials/connection totals over registry | `app/src/api/devices.ts:55-65`; A15 | `api/test/gates/p3/device-registry-reads.spec.ts:315-?` |
| 46 | `GET /api/devices/health` | `devices.controller.ts:88-96` | `devices/health.ts:359-?` | — | `device.ts:322-332` S | base device order; no page | filtered row count | base health totals; UI further filters locally | `app/src/api/devices.ts:80-89`; T12 | `api/test/gates/p3/fal-c3-device-health.spec.ts:1` |
| 47 | `GET /api/devices/alert-rules` | `devices.controller.ts:99-111` | `devices/alert-rules.ts:47,105-?` | — | inline/body schema | `(site_id IS NULL), site.name_ar, id`; yes | rule rows length | enabled/uncovered totals | A15/T12 configuration | `api/test/gates/p3/device-alert-rules.spec.ts:1` |
| 48 | `GET /api/devices/badges` | `devices.controller.ts:111-117` | `devices/badges.ts:84-145` | PL | `device.ts:253-259` S | `d.serial, pi.valid_from, pi.id`; yes | `device`-filtered row count | `live`/`ended`/`by_device_serial` over the SITE-narrowed estate — never narrowed by `device` (INV-9), which is what lets A15 fill a per-row column from one call | `app/src/api/devices.ts:122-144`; A15 | `api/test/gates/p3/device-enrolled-badges.spec.ts:1` |
| 49 | `GET /api/metrics/attendance` | `metrics.controller.ts:28-32` | `devices/metrics.ts:189-?` | — | `device.ts:801-?` S | queue-kind order | fixed metric row count | dashboard metrics | no direct hook found | `api/test/gates/p3/attendance-metrics.spec.ts:689-?` |
| 50 | `GET /api/travel-matrix` | `travel-matrix.controller.ts:36-40` | `travel-matrix.service.ts:142-185` | — | `device.ts:537-541` S | `site names, site ids`; yes | matrix row count | entity-wide matrix totals | `app/src/api/devices.ts:165-173`; A20 | `api/test/gates/p3/travel-matrix-reads.spec.ts:308-?` |
| 51 | `GET /api/attendance/grid` | `grid/grid.controller.ts:52-61` | `grid.service.ts:324-?` | — fixed monthly grid | `grid.ts:90-105` S | contract/person grouping; not a flat list | contract row count | `column_totals`, grid totals | `app/src/api/attendance.ts:162-171`; T01, T02, T03, T08 | `api/test/gates/p3/daily-sheet-list.spec.ts` is separate; grid specs |
| 52 | `GET /api/attendance/person-month` | `grid/grid.controller.ts:61-65` | `person-month.service.ts:189-?` | — fixed person-month shape | `record.ts:918-922` S | contract order | contract-strip count | month totals | `app/src/api/attendance.ts:186-197`; T04 | `api/test/gates/p4/person-month-buckets.spec.ts:1` |
| 53 | `GET /api/attendance/mismatch` | `comparison.controller.ts:59-63` | `comparison.service.ts:600-?` | — | `grid.ts:716-743` S | comparison order; add id if row-paged | `computed.length` after filter | totals currently over computed set | `app/src/api/attendance.ts:219-232`; T13 | `api/test/gates/p3/roster-mismatch-detector.spec.ts:1` |
| 54 | `GET /api/attendance/roster-vs-actual` | `comparison.controller.ts:68-72` | `comparison.service.ts:751-?` | — fixed comparison grid | `grid.ts:847-870` S | department/person order | row count | `totals`, `column_totals` | `app/src/api/attendance.ts:248-265`; T14 | `api/test/gates/p3/roster-vs-actual.spec.ts:426-?` |
| 55 | `GET /api/imports` | `imports.controller.ts:59-63` | `import.service.ts:1802-1889` | P, fixed 50 | `punch.ts:150-165` S | `imported_at DESC, id DESC`; yes | separate full filtered count | five full-set import totals | `app/src/api/imports.ts:97-113`; T05 | `api/test/gates/p3/import-batch-reads.spec.ts:272-410` |
| 56 | `GET /api/imports/:id/cleaning-report` — grouped report rows | `imports.controller.ts:99-100` | `import.service.ts:1802-?` | — bounded report | inline | report/action order | report group count | action/quarantine totals over report | `app/src/api/imports.ts:129-137`; T05 | import/cleaning specs |
| 57 | `GET /api/punches/unresolved` | `punches.controller.ts:29-?` | `punches.service.ts:70-122` | P, fixed 50 | `punch.ts:547-565` S | `punched_at`; no id tie | separate full count | unresolved totals | identity/T06-related hooks | punch specs |
| 58 | `GET /api/punches` | `punches.controller.ts:74-80` | `punches.service.ts:151-233` | — fixed person/day list | `punch.ts:487-502` S | event `punched_at,id`; pair `in_at,id` | day count | full day punch/pair totals | T06 | `api/test/gates/p3/punch-day-reads.spec.ts:434-?` |
| 59 | `GET /api/review-queue` | `queue.controller.ts:51-56` | `queue.service.ts:162-?` | P, fixed 50; fetch/slice | `queue.ts:493-524` S | `entry_date, id`; yes | full filtered count | open/overdue/unassigned/blocked totals | `app/src/api/queues.ts:158-176`; T07 | `api/test/gates/p3/review-queue-reads.spec.ts:220-320` |
| 60 | `GET /api/classification/summary` | `classification.controller.ts:110-116` | `classification/summary.query.ts:182-203` | — grouped summary | `classification/api.ts:337-355` S | bucket order | group count | classification summary totals | `app/src/api/classification.ts:136-152`; T01 | `api/test/gates/p4/classification-reads.spec.ts:1` |
| 61 | `GET /api/classification/day` — `open_queue_items[]` | `classification.controller.ts:119-123` | classification day query | — fixed day detail | `classification/api.ts:279-283` S | semantic queue order | detail count | day classification totals | `app/src/api/classification.ts:89-96`; T01 | `api/test/gates/p4/person-day-layer.spec.ts:1` |
| 62 | `GET /api/classification/person-day` | `classification.controller.ts:137-143` | person-day query | — fixed person/day detail | `classification/api.ts:295-325` S | semantic order | one/fixed row set | person-day totals | `app/src/api/classification.ts:108-123`; T01 | classification specs |
| 63 | `GET /api/daily-sheets` | `daily-sheets.controller.ts:33-39` | `daily-sheet.service.ts:269-372,657-?` | — | `sync.ts:745-786` S | `sheet_date DESC, site_name_ar, department_name_ar, id`; yes | full mapped count | totals summed over full mapped set | `app/src/api/sheets.ts:96-114`; T09 | `api/test/gates/p3/daily-sheet-list.spec.ts:607-?` |
| 64 | `GET /api/sync/reference-data` — nested reference collections | `sync.controller.ts:65-71` | sync reference slice service | — snapshot payload | `sync.ts:198-217` S | slice payload order | snapshot counts | slice metadata | `app/src/api/sync.ts:89-104`; T10/T11 | `api/test/gates/p3/reference-slice.spec.ts:1` |
| 65 | `GET /api/sync/status` | `sync.controller.ts:74-80` | `sync.service.ts:1637-1712` | L only; not page | `sync.ts:670-683` S | `received_at DESC, idempotency_key DESC`; yes | separate full history count | result counts + `open_conflicts` full | `app/src/api/sync.ts:121-133`; T11 | `api/test/gates/p3/sync-status.spec.ts:611-645` |
| 66 | `GET /api/assignments` | `assignment.controller.ts:27-34` | `assignment.service.ts:234-272` | — | `rostering/assignment.ts:51-57` | `valid_from`; no id | `rows.length` | `{}` | `app/src/api/rostering.ts:687-?`; R05 | assignment specs |
| 67 | `GET /api/cycles` | `cycle.controller.ts:33-39` | `cycle.service.ts:113-136` | —; count window but no limit | inline | `code`; no | window count/all rows | `{}` | `app/src/api/rostering.ts:433-439`; R02 | cycle specs |
| 68 | `GET /api/client-roster-declarations` | `declaration.controller.ts:40-44` | `declaration.service.ts:277-339` | LO | `rostering/declaration.ts:84-89` | `declared_shift_code`; no | window count; empty-page bug | `{}` | `app/src/api/rostering.ts:830-?`; R09 | declaration/variance specs |
| 69 | `GET /api/flips` | `flip.controller.ts:186-193` | `flip.factories.ts:60-91` | — | `rostering/flip.ts:164-169` | `decided_at DESC`; no | `rows.length` | `{}` | `app/src/api/rostering.ts:791-?`; R06 | flip specs |
| 70 | `GET /api/holiday-calendars` | `holiday.controller.ts:35-40` | `holiday.service.ts:370-384` | — | inline | `year DESC`; no | `rows.length` | `{}` | `app/src/api/rostering.ts:??`; A08 | holiday specs |
| 71 | `GET /api/holidays` | `holiday.controller.ts:56-68` | `holiday.service.ts:391-414` | — | inline | `date, day_index`; no id | `rows.length` | `{}` plus `warnings[]` | `app/src/api/rostering.ts:??`; A08 | holiday specs |
| 72 | `GET /api/patterns` | `pattern.controller.ts:37-44` | `pattern.service.ts:188-221` | — | `parseListPatternsQuery` inline; `rostering/pattern.ts` query object | `scope_site_id, code, period_start`; no | `rows.length` | `{}` | `app/src/api/rostering.ts:516-529`; R03, R04, R07 | pattern specs |
| 73 | `GET /api/patterns/duplicates` | `pattern.controller.ts:47-57` | `pattern.service.ts:??` | — | inline | generated score/order; no id guarantee | `rows.length` | `{}` | `app/src/api/rostering.ts:546-554`; R03 | `api/test/gates/p2/dedup-finder.spec.ts:1` |
| 74 | `GET /api/patterns/:id/days` | `pattern.controller.ts:66-75` | `pattern.service.ts:237-289` | — fixed ≤31-day child list | inline | `date`; no id needed | `rows.length` | `{}` | `app/src/api/rostering.ts:574-583`; R04 | yearly-plan specs |
| 75 | `GET /api/required-hours` | `projection.controller.ts:34-42` | projection read service `projections/read.ts:141` | — fixed contract/month projection | `projection.ts:21-42` | contract/period order | contract-period count | projection totals/breakdown | `app/src/api/rostering.ts:1140-1160`; R07 | `api/test/gates/p2/required-hours-faces.spec.ts:1` |
| 76 | `GET /api/roster-hours` | `projection.controller.ts:44-50` | `projections/read.ts:174,222` | — fixed contract/month projection | `projection.ts:21-42` | contract/period order | contract-period count | projection totals/breakdown | `app/src/api/rostering.ts:1163-1187`; R07 | projection specs |
| 77 | `GET /api/shift-types` | `shift-type.controller.ts:26-32` | `shift-type.service.ts:123-149` | —; count window but no limit | inline | `code`; no | window count/all rows | `{}` | `app/src/api/rostering.ts:357-364`; R01/R02 | shift-type specs |
| 78 | `GET /api/special-periods` | `special-period.controller.ts:27-33` | `special-period.service.ts:162-179` | — | inline | `valid_from DESC, id`; yes | `rows.length` | `{}` | `app/src/api/rostering.ts:1000-?`; R08 | special-period specs |
| 79 | `GET /api/transition-days` | `transition-day.controller.ts:22-29` | transition-day service | — | `rostering/flip.ts:191-196` | generated date/order; no id | `rows.length` | `{}` | `app/src/api/rostering.ts:1210-?`; R07/R11 | transition specs |
| 80 | `GET /api/roster-variance` | `variance.controller.ts:22-?` | variance service `variance.ts:165-219` | LO, controller slices full result | `rostering/declaration.ts:84-89` | variance order; add id | service full count before slice | full variance totals | `app/src/api/rostering.ts:1050-1080`; R10 | `api/test/gates/p2/roster-variance-hours.spec.ts:1` |
| 81 | `GET /api/approval-chains` | `approval.controller.ts:128-131` | `chain.service.ts:360-382` | — | `workflow/chain.ts:147-151` S | `scope_kind, scope_ref, valid_from`; no | `rows.length` | `{}` | `app/src/api/workflow.ts:112-123`; A14 | workflow chain specs |
| 82 | `GET /api/approval-chains/resolve` — embedded `stations[]` | `approval.controller.ts:143-151` | chain resolution service | — fixed chain configuration | inline schema in controller | station sequence is semantic | chain count | station configuration | `app/src/api/workflow.ts:133-145`; A14/C01 | workflow specs |
| 83 | `GET /api/approvals/client/pending` | `approval.controller.ts:203-209` | `approval.service.ts:1275-1323` | — | `workflow/client-approval.ts:35-39` S | `opened_at ASC`; no id | response count over full pending set | `pending_person_days`, `oldest` | C01/C02 portal consumers | portal specs |
| 84 | `GET /api/approvals/:station/queue` | `approval.controller.ts:252-258` | `approval.service.ts:1080-1191` | PL; fetch/filter/slice | `workflow/action.ts:160-182` S | `entry_date, id`; yes | full filtered count | flagged count/receipt metadata | portal workflow consumers | approval queue specs |
| 85 | `GET /api/approvals/:subjectKind/:subjectRef/history` | `approval.controller.ts:302-?` | `approval.service.ts:1063-1077` | — | inline | `at DESC`; no id | history length | none | `app/src/api/portal.ts:183-205`; C01 | portal history specs |
| 86 | `GET /api/close-policies` | `close-policy.controller.ts:26-30` | `close-policy.service.ts:186-210` | — | `workflow/close-policy.ts:44-47` S | `department_id NULLS FIRST, valid_from DESC`; no | `rows.length` | `{}` | `app/src/api/close.ts:106-117`; A19/P11 | close-policy specs |
| 87 | `GET /api/queue-slas` | `escalation.controller.ts:54-?` | escalation job/config service | — bounded configuration | inline/no query | config order | config row count | queue SLA config | `app/src/api/workflow.ts:258-263`; A19 | queue SLA specs |
| 88 | `GET /api/notifications` | `notifications.controller.ts:32-39` | `notifications/service.ts:63-105` | PL | `workflow/notification.ts:39-54` S | `created_at DESC, id DESC`; yes | full recipient/kind count, not always same unread filter | `unread_count`; no standard `totals` key | `app/src/api/notifications.ts:72-85`; N01 | notification specs |
| 89 | `GET /api/payments` | `disbursement.controller.ts:163-170` | `instruction.service.ts:179-209` | — | `payroll/payments.ts:92-103` S | `id DESC`; yes | `rows.length` | response lacks `totals` | `app/src/api/disbursement.ts:154-166`; P10 | `api/test/gates/p5/payments-list.spec.ts:119-?` |
| 90 | `GET /api/payments/held` | `disbursement.controller.ts:172-181` | `suspense.service.ts:21-72` | — | `payments.ts:69-73` S | no order | mapped row count | response lacks `totals` | `app/src/api/disbursement.ts:177-188`; P10 | payments-list specs |
| 91 | `GET /api/pay-cycles` | `pay-cycle.controller.ts:98-105` | cycle service | — | `payroll/cycle.ts:71-82` S | service order must be verified/added | `rows.length` | response lacks standard `totals` | `app/src/api/cycles.ts:73-85`; P01/P02/P09/P12 | `api/test/gates/p5/pay-cycles-list.spec.ts:138-?` |
| 92 | `GET /api/pay-cycles/:id/halves` | `pay-cycle.controller.ts:107-114` | cycle service `:659-717` | — fixed exactly two halves | `cycle.ts:102-107` S | half sequence; fixed | `rows.length` | none | `app/src/api/cycles.ts:97-104`; P02/P09/P12 | cycle/settlement-half specs |
| 93 | `GET /api/advances` | `payroll-advance.controller.ts:128-136` | `advances/service.ts:396-421` | — | `payroll/advance.ts:82-92` S | `created_at DESC, id`; yes | `rows.length` | response currently empty/limited totals | `app/src/api/advances.ts:104-115`; P06 | `api/test/gates/p5/advances-list.spec.ts:86-?` |
| 94 | `GET /api/advances/reconciliation` — `unmatched_rows[]` | `payroll-advance.controller.ts:137-144` | `advances/reconciliation.ts:143-162` | — bounded reconciliation | inline | reconciliation order | unmatched length | reconciliation counters | `app/src/api/advances.ts:127-137`; P06 | `api/test/gates/p5/advance-reconciliation-gap.spec.ts:1` |
| 95 | `GET /api/advances/:id/installments` | `payroll-advance.controller.ts:146-154` | `advances/service.ts:348-387` | — | `advance.ts:94-99` S | JS sequence sort; SQL no order | `rows.length` | no standard totals | `app/src/api/advances.ts:146-153`; E06/P06 | advance specs |
| 96 | `GET /api/settlement-components` | `payroll-component.controller.ts:40-48` | `allowances/components.service.ts:350-385` | — | `payroll/settlement.ts:89-99` S | `pl.id DESC`; yes | `rows.length` | response lacks standard `totals` | `app/src/api/settlements.ts:73-85`; P07 | `api/test/gates/p5/settlement-components-list.spec.ts:157-?` |
| 97 | `GET /api/leave-types` | `payroll-leave.controller.ts:74-79` | `leave/types.service.ts:271-288` | — | inline/no query | `code`; no | `rows.length` | response lacks standard `totals` | `app/src/api/leave.ts:105-110`; A07/P05 | `api/test/gates/p5/leave-type-read.spec.ts:1` |
| 98 | `GET /api/leave-types/:id` — embedded `tiers[]`, `conditions[]` | `payroll-leave.controller.ts:81-101` | leave type service detail | — bounded policy detail | `payroll/leave.ts:68-77` S | tier sequence; semantic | detail counters | policy detail | `app/src/api/leave.ts:122-129`; A07 | leave-type-read specs |
| 99 | `GET /api/leave-balances` | `payroll-leave.controller.ts:109-116` | `leave/balances.service.ts:193-222` | — | `payroll/leave.ts:84-94` S | `leave_type.code`; no | `rows.length` | response lacks standard `totals` | `app/src/api/leave.ts:141-154`; P05 | leave specs |
| 100 | `GET /api/leave-requests` | `payroll-leave.controller.ts:134-141` | `leave/requests.service.ts:354-383` | — | `payroll/leave.ts:181-191` S | `requested_at DESC, id`; yes | `rows.length` | response lacks standard `totals` | `app/src/api/leave.ts:162-175`; P05 | `api/test/gates/p5/leave-requests-list.spec.ts:94-?` |
| 101 | `GET /api/overrides` | `payroll-override.controller.ts:49-56` | `overrides/service.ts:582-613` | — | `payroll/overrides.ts:89-106` S | in-memory `ordered`; verify id tie | ordered length | `{}` | `app/src/api/overrides.ts:135-145`; P04/Overrides | `api/test/gates/p5/overrides-list.spec.ts:175-?` |
| 102 | `GET /api/payroll/periods` | `payroll-period.controller.ts:91-95` | `payroll/close/matrix.query.ts:31-139` | — | `payroll/periods.ts:16-21` S | matrix department/month order | `rows.length` | response lacks standard `totals` | `app/src/api/payroll.ts:140-152`; P01, P02, P11 | close specs |
| 103 | `GET /api/payroll/periods/:periodId/close-blockers` — `items[]` | `payroll-period.controller.ts:145-149` | close service | — bounded per-period blockers | inline | queue-kind order | blocker count | blocker metadata | `app/src/api/close.ts:155-162`; P11 | close-blocked specs |
| 104 | `GET /api/payroll/runs` | `payroll-run.controller.ts:61-65` | `run/service.ts:252-280` | — | `payroll/run.ts:79-89` S | run date/id order must be explicit | `rows.length` | response lacks standard `totals` | `app/src/api/payroll.ts:162-174`; P02/P03/P11 | run lifecycle specs |
| 105 | `GET /api/payroll/runs/:runId` — embedded `halts[]` | `payroll-run.controller.ts:70-74` | `run/service.ts:282-?` | — detail diagnostics | `run.ts:??` S | halt reason/subject order | `counts.halted` | run counts | `app/src/api/payroll.ts:186-195`; P02 | run-halts specs |
| 106 | `GET /api/payroll/runs/:runId/payslips` | `payroll-run.controller.ts:79-84` | `run/service.ts:282-304` | — | `payroll/run.ts:92-111` S | payslip/person order must be id-tied | full slips count | gross/deductions/net over all slips; dangerous if page added | `app/src/api/payroll.ts:209-218`; P02 | run statement/count specs |
| 107 | `GET /api/payroll/runs/:runA/diff/:runB` | `payroll-run.controller.ts:89-94` | `run/diff.ts:210-?` | — fixed comparison | `payroll/diff.ts:42-51` S | diff row order; add id | diff row count | before/after/delta full | `app/src/api/payroll.ts:232-240`; P03 | `api/test/gates/p5/run-diff-reasons.spec.ts:1` |
| 108 | `GET /api/payslips/:payslipId` — embedded line arrays | `payroll-run.controller.ts:108-112` | payslip service | — fixed single-payslip detail | inline | line sequence; semantic | line count in detail | payslip totals | `app/src/api/payroll.ts:250-257`; P04 | payslip specs |
| 109 | `GET /api/payslips/:payslipId/trace` — embedded steps | `payroll-run.controller.ts:117-121` | payslip trace service | — fixed trace detail | inline | semantic trace order | embedded count | trace metadata | `app/src/api/payroll.ts:265-272`; P04 | trace specs |
| 110 | `GET /api/persons/:personId/payslip` — assembled line arrays | `payroll-run.controller.ts:126-131` | assembled payslip service | — fixed single-person/month detail | `payroll/run.ts`/assembled schemas | line sequence; semantic | line count | gross/deductions/net | `app/src/api/payroll.ts:280-290`; P04, S01 | payslip specs |
| 111 | `GET /api/ss-assessments` | `payroll-ss.controller.ts:54-58` | `ss/assessment.service.ts:700-747` | — | `payroll/ss.ts:13-24` S | `person_id`; no id tie | `rows.length` | response lacks standard `totals` | `app/src/api/ss.ts:79-89`; P08 | SS specs |
| 112 | `GET /api/ss-wage-bounds` | `payroll-ss.controller.ts:91-95` | `ss/wage-bounds.service.ts:117-131` | — | SS query schema, strict | `valid_from DESC`; no id | `rows.length` | reference/config response | `app/src/api/ss.ts:97-105`; P08 | SS specs |
| 113 | `GET /api/tax-brackets` | `payroll-tax-eos.controller.ts:46-50` | `tax/brackets.service.ts:140-144` | — | `payroll/ss.ts:63-71` S | `sequence`; no id | `rows.length` | reference/config response | no direct hook found | `api/test/gates/p5/tax-brackets-empty-halts.spec.ts:1` |
| 114 | `GET /api/internal-transfers` | `payroll-transfer.controller.ts:40-44` | `transfers/service.ts:315-344` | — | `payroll/transfer.ts:67-74` S | `decided_at DESC, id`; yes | `rows.length` | response lacks standard `totals` | `app/src/api/transfers.ts:70-82`; P13 | `api/test/gates/p5/transfers-list.spec.ts:94-?` |
| 115 | `GET /api/portal/client/departments` | `client-portal.controller.ts:44-47` | `client-portal.service.ts:232-300` | — scoped option list | inline/no query | `site.name_ar, department.name_ar`; no id tie | `rows.length` | no `totals` field | `app/src/api/portal.ts:60-70`; C01/C02 | portal scope specs |
| 116 | `GET /api/portal/client/sheets/daily` — sheet `rows[]` | `client-portal.controller.ts:54-60` | `client-portal.service.ts:100-229` | — fixed daily sheet | `workflow/portal.ts:18-22` S | `entry_date, attendance_record_id`; yes | `mappedRows.length` | `pending_count`, `flagged_count` full sheet | `app/src/api/portal.ts:91-130`; C01 | portal scope/read specs |
| 117 | `GET /api/portal/client/sheets/monthly` — sheet `rows[]` | `client-portal.controller.ts:63-69` | same `readSheet` path | — fixed monthly sheet | `workflow/portal.ts:25-29` S | same | `mappedRows.length` | pending/flagged full month | `app/src/api/portal.ts:91-130`; C02 | portal specs |
| 118 | `GET /api/portal/me` — `contracts[]` | `employee-portal.controller.ts:52-54` | `employee-portal.service.ts:155-208` | — | inline/no query | `effective_from DESC`; no id | contract array length | none | `app/src/api/employee.ts:76-81`; S01 | employee portal specs |
| 119 | `GET /api/portal/me/attendance` | `employee-portal.controller.ts:58-63` | `employee-portal.service.ts:211-233` | — monthly fixed view | `workflow/portal.ts:143-146` S | `entry_date, id`; yes | `rows.length` | none | `app/src/api/employee.ts:89-98`; S01 | portal specs |
| 120 | `GET /api/portal/me/payslip` | `employee-portal.controller.ts:67-71` | `employee-portal.service.ts:235-?` | — fixed assembled payslip | assembled payslip schema | line sequence | detail count | payslip totals | `app/src/api/employee.ts:107-116`; S01 | portal specs |
| 121 | `GET /api/portal/me/advances` | `employee-portal.controller.ts:76-78` | `employee-portal.service.ts:242-248` → advance service | — | response schema has no query | advance order | delegated advance count | response lacks standard totals | `app/src/api/employee.ts:123-129`; S01 | portal specs |
| 122 | `GET /api/portal/me/leave-balances` | `employee-portal.controller.ts:82-84` | `employee-portal.service.ts:250-256` → leave balance service | — | response schema has no query | leave type order | delegated balance count | response lacks standard totals | `app/src/api/employee.ts:136-143`; S01 | portal specs |

### Required flags

Totals currently vulnerable to becoming page-local:

- `GET /api/tags/:id/members`, `GET /api/client-roster-declarations`, and the contract child list use `COUNT(*) OVER()` or equivalent in the same paged query. An empty page cannot recover the count; use the CTE pattern below.
- `GET /api/users`, `GET /api/roster-variance`, `GET /api/approvals/:station/queue`, and the review queue fetch/materialise the full set and slice afterwards. Their current totals are full-set totals, but the pattern is memory-bound and must be replaced.
- `GET /api/dry-run-reports/:id` currently slices report JSON but computes `totals.delta` from `allRows`; preserve that behavior.
- `GET /api/payroll/runs/:runId/payslips` already has full-set `gross`, `deductions`, and `net`; adding `LIMIT` to its existing row query without moving those sums into a full-set CTE would create a Case-L2 defect.
- UI-only page-local aggregates occur in A03, A06, A08, A09, A11, A13, A16, A18, T07, T12, E03, E04, E05, E06, P01, P05, P07, P08, P10, R03, R04, R05, R07, R08, R11, and all currently seed-backed billing/report screens.

Option sources or `useFanOut` consumers:

- `clients`, `sites`, `departments`, `work-packages`, `commercial-contracts`, `price-lists`, `price-list-items`, `job-titles`, `grades`, `rates`, `lookups`, `reason-codes`, `roles`, `tags`, `site-profiles`, `rule-templates`, `holiday-calendars`, `shift-types`, `patterns`, `pay-cycles`, and `persons`.
- `useFanOut` is `app/src/api/query-plumbing.ts:63-78`; it merges each `data.rows` array by id. Callers are `app/src/api/org.ts:198-224` and `app/src/api/name-resolvers.ts`. Paging those requests without an explicit full-set strategy silently truncates the merged options.

Fixed-shape or non-row-paging payloads:

- Monthly grid: `/attendance/grid`; person-month: `/attendance/person-month`.
- Roster comparison: `/attendance/roster-vs-actual`; travel matrix: `/travel-matrix`.
- Attendance dashboard metrics: `/metrics/attendance`.
- Classification day/person-day/summary payloads.
- Required-hours and roster-hours projections.
- Client daily/monthly sheets and employee monthly attendance.
- Pay-cycle halves, approval-chain stations, trace steps, and bounded policy/configuration arrays.
- Mobilization preview and import cleaning reports are bounded previews/reports, not persistent list resources.

Strict query schemas that must be extended or deliberately retained as exemptions:

`packages/contracts/src/attendance/authorisation.ts:291-315,333-351,728-731`; `attendance/device.ts:172-187,322-332,537-541,801-?`; `attendance/grid.ts:90-105,716-743,847-870`; `attendance/punch.ts:150-165,487-502,547-565`; `attendance/queue.ts:493-524`; `attendance/sync.ts:198-217,670-683,745-786`; `onboarding.ts:303-309,592-597`; `payroll/advance.ts:82-99`; `payroll/cycle.ts:71-107`; `payroll/leave.ts:84-94,181-191`; `payroll/overrides.ts:89-106`; `payroll/payments.ts:69-103`; `payroll/periods.ts:16-21`; `payroll/run.ts:79-111`; `payroll/settlement.ts:89-99`; `payroll/ss.ts:13-24,63-71`; `payroll/transfer.ts:67-74`; `workflow/action.ts:160-182`; `workflow/chain.ts:147-151`; `workflow/client-approval.ts:35-39`; `workflow/close-policy.ts:44-47`; `workflow/notification.ts:39-54`; `workflow/portal.ts:18-29,143-146`.

`api/src/platform/http/pagination.ts:8-38`, `app/src/api/query-plumbing.ts:16-30`, `app/src/ui/DataTable.tsx:66-143,176`, and `app/src/ui/Page.tsx:10-56` are the shared current boundaries: the server envelope exists, but the client and table have no page abstraction, no pager, and page-local footer totals.

## Part 2

`DataTable` renders every row it receives (`app/src/ui/DataTable.tsx:99-143`) and its footer computes totals from `rows` (`:134-143`). The table therefore cannot safely own server pagination without receiving server totals separately.

| # | screen + file | hook + endpoint | renders N rows how | browser filtering/sorting | client-side aggregates from rows | search box | selection/bulk state | app spec |
|---:|---|---|---|---|---|---|---|---|
| 1 | A01 Clients — `app/src/pages/admin/A01Clients.tsx:590` | `useClients`, `app/src/api/org.ts:156-184` → `/clients`, contracts, sites | DataTables for clients/contracts/sites | client status/search are server params `A01:286-294`; no row-local filter | none | yes, server `q` | selected client/contract/site; no bulk | `app/test/pages/a01.spec.tsx:1` |
| 2 | A02 Sites — `A02Sites.tsx:393,463` | `useSites`, `useDepartments`, `org.ts:350-385` | two DataTables | sites filtered locally by `query`; departments filtered locally by closed state, `A02:78-100`; move both to server | `outsideCount`, `A02:336` → department totals | yes, currently local | selected site/department | `app/test/pages/a02.spec.tsx:1` |
| 3 | A03 Work packages — `A03WorkPackages.tsx:305,327` | `useWorkPackages`, `org.ts:490-498` | summary table + package DataTable | client/status server; name/PO search local `A03:103-115`; add server `q` | `totalBudget`, remaining, over-budget, per-client budget `A03:107-126` | yes | selected package drawer | `app/test/pages/a03.spec.tsx:1` |
| 4 | A04 Price lists — `A04PriceLists.tsx:505,639,678` | `usePriceLists`, items, contracts, `org.ts:536-589` | list DataTable + fixed title/grade matrix + diff table | grades locally filtered/sorted `A04:153-162`; matrix/diff are bounded | inversion warning rows `A04:195`; server should return `inversion_count` | no | selected list; cell edits; no bulk selection | `app/test/pages/a04.spec.tsx:1` |
| 5 | A05 Job titles — `A05JobTitles.tsx:356,391,419,466` | `useJobTitles`, grades, rates, `lookups.ts:258-330` | title, grade, rate tables | title search is server `q`; grade/rate child lists are currently local views | none except table footer | yes | selected title/grade/rate | `app/test/pages/a05.spec.tsx:1` |
| 6 | A06 Lookups — `A06Lookups.tsx:390` | `useLookup`, `lookups.ts:179-188` | DataTable | archived is server; no row filter beyond selected domain | `archivedShown`, `unreferenced`, `A06:290-291` → server totals | no | selected lookup row | `app/test/pages/a06.spec.tsx:1` |
| 7 | A07 Leave types — `A07LeaveTypes.tsx:327,452,498` | `useLeaveTypes`, `leave.ts:105-129` | type DataTable plus tiers/conditions tables | `rows.filter` search `A07:173`; add server `q` | no global aggregate | yes | selected type; tier edits | `app/test/pages/a07.spec.tsx:1` |
| 8 | A08 Holidays — `A08Holidays.tsx:368,389` | `useHolidayCalendars`, `useHolidays`, `rostering.ts:??` | holiday table + recognition matrix | year server; `liveRows` and warning pairs local `A08:69-75`; filter/summary must be server-backed | affected total `A08:100`, active/warning counts | no | selected holiday; recognition edits | `app/test/pages/a08.spec.tsx:1` |
| 9 | A09 Rule sets — `A09RuleSets.tsx:260,407` | `useRuleSets`, dry-run, diff, `rules.ts:197-265` | rule-set table + dry-run rows | no row filter; diff/dry-run are bounded reports | `pendingCount`, `A09:136`; dry-run totals already server | no | selected rule set; activation | `app/test/pages/a09.spec.tsx:1` |
| 10 | A10 Rule editor — `A10RuleEditor.tsx:167-172,344` | `useRuleSet`, templates, `rules.ts:213-248` | sibling-rule cards/list and template options | siblings filtered/sorted locally; move sibling query/order server-side if unbounded | none | no dedicated search | selected rule/template; form edits | `app/test/pages/a10.spec.tsx:1` |
| 11 | A11 Site profiles — `A11SiteProfiles.tsx:204` | `useSiteProfiles`, `site-profiles.ts:24-29` | custom row list | no row filter | `originalCount`, `clonedCount`, `A11:112-114` → server totals | no | selected profile; clone target | `app/test/pages/a11.spec.tsx:1` |
| 12 | A12 Completeness — `A12Completeness.tsx:267` | completeness report from `useCompleteness`, `rules.ts:357-365` | DataTable of report findings | `onlyBlocking` local `A12:109`; report is bounded but filter should be server-produced if report grows | category counts `A12:220-227` → report totals | no | acknowledgement selection | `app/test/pages/a12.spec.tsx:1` |
| 13 | A13 Users — `A13Users.tsx:506,525,549` | `useUsers`, roles, field visibility, `users.ts:94-140` | users, roles, field-visibility tables | users currently fetched unfiltered; add server search/status | active/suspended/external counts `A13:291-293` → user totals | no visible search | selected user; role/scope edits, no bulk | `app/test/pages/a13.spec.tsx:1` |
| 14 | A13 Grants editor — `admin/A13/GrantsEditor.tsx:215,225` | selected-user grants/scopes plus option hooks | role/scope grant tables | options are client maps; use full option-source requests | none | SearchSelect option search | grant add/remove; no checkbox bulk | `app/test/pages/a13-grants.spec.ts:1` |
| 15 | A14 Approval chains — `A14ApprovalChains.tsx:276` | `useChains`, `useResolveChain`, `workflow.ts:112-145` | chain selector + station rows | station sequence is fixed configuration | stats sums are already server `useApprovalStats`; local reductions `A14:105-108` should remain only over aggregate response | no | selected chain/station edits | `app/test/pages/a14.spec.tsx:1` |
| 16 | A15 Devices — `A15Devices.tsx:335,368` | `useDevices`, `useDeviceBadges`, `useDeviceHealth`, `useSites`, `usePersons`, unresolved badges; `devices.ts:55-144` | devices, enrolled-badge and sighting tables | all server params: site/connection/retired narrow `GET /devices`, and the site OPTIONS themselves are `GET /sites` — both were `packages/seed-data`'s frozen `SITES` until 22 Sep, whose ids never matched `site.id` | none left: device totals and badge totals are both the server's, and the per-row «عدد البطاقات» reads `totals.by_device_serial` (`A15:228`) rather than recounting — the badge data was seed/static until 22 Sep | no | selected device drives `GET /devices/badges?device=` (`A15:139`); no bulk | `app/test/pages/a15.spec.tsx:1` |
| 17 | A16 Tags — `A16Tags.tsx:210,249` | `useTags`, members | tags + members DataTables | as-of is server; no row-local filter | contract/person tag counts `A16:72-73` → tag totals | no | selected tag; membership edits | `app/test/pages/a16.spec.tsx:1` |
| 18 | A17 OT authorisations — `A17OtAuthorisations.tsx:344,368` | `useOvertimeAuthorizations`, unauthorised, `authorisations.ts:76-117` | two DataTables | filters already server-side | totals already server `A17:147-149` | no | selected authorisation/form; no bulk | `app/test/pages/a17.spec.tsx:1` |
| 19 | A18 Delegations — `admin/A18/Delegations.tsx:294` | `useDelegations`, `users.ts:173-183` | DataTable | no row-local filter | open delegation count `A18/Delegations:153` → `totals.open` | no | selected/revoke; no bulk | `app/test/pages/a18-delegations.spec.tsx:1` |
| 20 | A18 External users — `A18ExternalUsers.tsx:413` | `useExternalUsers`, `users.ts:152-160` | DataTable | `filteredReps` local `A18ExternalUsers:109`; move client/status filters to server | active/suspended/invited/due-soon `:191-194` → server totals | no | selected rep; no bulk | `app/test/pages/a18.spec.tsx:1` |
| 21 | A19 Queue SLAs — `A19QueueSlas.tsx:222,246,259` | `useQueueSlas`, review queue stats | three config/queue tables | queue filters come from server totals; config fixed | queue-kind counts local `A19:200-203` only over bounded config/stats | no | selected SLA; edits | `app/test/pages/a19.spec.tsx:1` |
| 22 | A20 Travel matrix — `A20TravelMatrix.tsx:219` | `useTravelMatrix`, `devices.ts:165-173` | fixed site×site matrix | no pageable row list | pending edit count is local form state `A20:86`, not dataset aggregate | no | cell edits; bulk save | `app/test/pages/a20.spec.tsx:1` |
| 23 | T01 Monthly grid — `T01MonthlyGrid.tsx:965,1007` | `useGrid`, `attendance.ts:162-171` | virtualized fixed monthly grid | filters/date are server; row virtualisation is display-only | all totals already server `T01:442-444,1051-1075` | person/site/department selectors, not row search | cell/day selection and paste | `app/test/pages/t01.spec.tsx:1`, `t01-totals.spec.tsx:1` |
| 24 | T02 Daily sheet — `T02DailySheet.tsx:601` | grid/sheet hooks | custom table of a selected day | date/site/department server | server grid totals | no | row/day actions | `app/test/pages/t02.spec.tsx:1` |
| 25 | T03 Weekly sheet — `T03WeeklySheet.tsx:488` | `useGrid`, `attendance.ts:162-171` | DataTable of weekly rows | week/month server | monthly totals are server; weekly derived display is not a global set | no | selected row/day | `app/test/pages/t03.spec.tsx:1` |
| 26 | T04 Employee month — `T04EmployeeMonth.tsx:264` | `usePersonMonth`, `attendance.ts:186-197` | custom contract/day rows | selected person/month server | month totals server `T04:385-393` | PersonPicker | selected contract/day | `app/test/pages/t04.spec.tsx:1` |
| 27 | T05 Import console — `T05ImportConsole.tsx:333,386,392` | `useImports`, cleaning report, `imports.ts:97-137` | import DataTable + quarantine/report tables | list filters/page server; report/quarantine are bounded child views | import totals already server `T05:155-165` | no | selected import/report | `app/test/pages/t05.spec.tsx:1` |
| 28 | T06 Punch inspector — `T06PunchInspector.tsx:246,271` | punches/day query | custom punch rows + DataTable | in/out candidate and repair-history subsets local `T06:123-128`; fixed day exemption | punch totals server `T06:119-123` | person/day selectors | selected punch/pair | `app/test/pages/t06.spec.tsx:1` |
| 29 | T07 Review queues — `T07ReviewQueues.tsx:170,470` | `useReviewQueue`, `queues.ts:158-176` | DataTable | `blocksSelected` local filter `T07:170`; move to `blocks_close=true` server query | queue totals server; visible count must use query total | no | per-row choice, assign/defer/escalate; possible bulk action | `app/test/pages/t07.spec.tsx:1` |
| 30 | T08 Adjustments — `T08Adjustments.tsx:385` | `useGrid`, `attendance.ts:162-171` | fixed contract/month grid | server scope/day | grid totals server | no | selected cell/write | `app/test/pages/t08.spec.tsx:1` |
| 31 | T09 Signed sheet — `T09SignedSheet.tsx:211,284` | `useDailySheets`, `sheets.ts:96-136` | sheet selector list + print DataTable | date/range server; print rows fixed selected sheet | sheet totals server | no | selected sheet/sign | `app/test/pages/t09.spec.tsx:1` |
| 32 | T10 Offline capture — `T10OfflineCapture.tsx:572` | cached/reference slice, `sync.ts:89-104` | DataTable over local slice | no server list filtering; slice is a bounded offline cohort | `rows.length` employee KPI `T10:533`; slice metadata should provide cohort count | no | selected contract/day/offline commands | `app/test/pages/t10.spec.tsx:1` |
| 33 | T11 Sync status — `T11SyncStatus.tsx:473,517` | `useSyncStatus`, `sync.ts:121-133`; local receipts/conflicts | outbox DataTable + conflict list | conflict/rejected filtering local `T11:246-249`; server query/status totals required | `open_conflicts` already server `T11:409-414` | no | conflict resolution actions | `app/test/pages/t11.spec.tsx:1` |
| 34 | T12 Device health — `T12DeviceHealth.tsx:230,287,301` | `useDeviceHealth`, `devices.ts:80-89` | breach cards + device/site tables | site/status local `T12:119-121`; move to server | `breachingRows`, site rollup `T12:119,158` → server totals/by-site | no | selected device/rule edits | `app/test/pages/t12.spec.tsx:1` |
| 35 | T13 Roster mismatch — `T13RosterMismatch.tsx:210,220` | `useMismatch`, `attendance.ts:219-232` | mismatch + site rollup tables | `mismatch_only`, tolerance, scope already server | all totals already server `T13:121-129` | no | selected row | `app/test/pages/t13.spec.tsx:1` |
| 36 | T14 Roster vs actual — `T14RosterVsActual.tsx:69,318` | `useRosterVsActual`, `attendance.ts:248-265` | nested day cells per contract | deviations filter server | totals/column totals server `T14:37-38,257-262` | person selector/search is server | selected contract | `app/test/pages/t14.spec.tsx:1` |
| 37 | B01 Billing lines — `billing/B01BillingLines.tsx:135,144,147` | seed data only | three DataTables | client/site/hour filters local `B01:46-48` | revenue/cost/margin totals `B01:55-75`; no server endpoint | no | selected row | no app spec |
| 38 | B02 Invoice builder — `B02InvoiceBuilder.tsx:133,217` | seed data only | editable invoice lines + preview rows | client/period/package local | labor/non-labor totals and excluded count `B02:79-82` | no | line add/remove | no app spec |
| 39 | B03 Non-labor — `B03NonLabor.tsx:120,130,137` | seed data only | item/override/usage tables | kind/client local `B03:47` | stock value/low stock/kind count `B03:52-54` | no | selected item/edit | no app spec |
| 40 | B04 Profitability — `B04Profitability.tsx:137,159` | seed data only | profitability + drilldown tables | client/period local `B04:39-54` | revenue/cost/margin/trend `B04:41-50` | no | selected client | no app spec |
| 41 | B05 AMCO sheet — `B05AmcoSheet.tsx:164,169` | seed data only | billing rows + daily sheets | band/day local | hours/amount/type/exceptions `B05:88-91` | no | band edits | no app spec |
| 42 | B06 Credit notes — `B06CreditNotes.tsx:126,176` | seed data only | credit-note + candidate-line tables | client/reason/status local `B06:56` | pending count/net adjustment `B06:60-61` | no | selected note/line | no app spec |
| 43 | E01 Employee list — `employee/E01EmployeeList.tsx:308` | `usePersons`, `identity.ts:282-294` | DataTable | site/attendance/status/tag filters are server `E01:80-92` | page-local `rows.length` display `E01:254,282`; replace with `total_row_count` and server facets | yes | selected employee | `app/test/pages/e01.spec.tsx:1` |
| 44 | E02 Employee file — `E02EmployeeFile.tsx:481,623,661` | contracts, identifiers, documents, sites | contract/identifier/document tables | no broad row filter | no global aggregate | no | selected person/tab/document | `app/test/pages/e02.spec.tsx:1` |
| 45 | E03 Contract linking — `E03ContractLinking.tsx:434,456` | `useContracts`, `identity.ts:374-385` | DataTable + timeline rows | contracts are server-scoped; timeline locally maps rows | `activeCount`, `E03:226` → contract totals by status | no | selected contract/edit | `app/test/pages/e03.spec.tsx:1` |
| 46 | E04 ID mapping — `E04IdMapping.tsx:291,317` | persons, identifiers, unresolved badges | person/queue DataTables | person search/site filter server; candidate/site options full-set | `liveChains`, `E04:117` → identifier totals | yes | selected badge/person; map/foreign/dismiss actions | `app/test/pages/e04.spec.tsx:1` |
| 47 | E05 Duplicate merge — `E05DuplicateMerge.tsx:328` | `useMergeCandidates`, `identity.ts:514-530` | DataTable + comparison/mover/conflict lists | status filter server; related preview lists bounded | displayed `rows.length` explicitly says “page only”, `E05:293`; use total | no | selected candidate; merge/dismiss | `app/test/pages/e05.spec.tsx:1` |
| 48 | E06 Financial account — `E06FinancialAccount.tsx:238,275,296,325` | `useFinancialAccount`, `identity.ts:432-439` | four nested DataTables | child lists currently empty; page each nested list or exempt bounded child | posted-installment count `E06:198`; use installment totals | no | selected person | `app/test/pages/e06.spec.tsx:1` |
| 49 | E07 Field onboarding — `E07FieldOnboarding.tsx:401,411,552` | onboarding draft/sites, `onboarding.ts:118-172` | site options, fixed document tiles, OCR findings | fixed wizard; onboarding list belongs separate screen/hook | no unbounded aggregate | no | document tile/form state | `app/test/pages/e07.spec.tsx:1` |
| 50 | E08 Mobilization — `E08Mobilization.tsx:559,605` | mobilization preview + option hooks | editable upload rows + preview rows | upload rows are bounded input/preview, not persistent list | rate-valid/ready/progress totals `E08:150,363-364,519-526`; server preview counts should replace | no | row edits; commit preview | `app/test/pages/e08.spec.tsx:1` |
| 51 | E09 Opening balances — `E09OpeningBalances.tsx:190,199,203,210,214,274` | seed data only | multiple reconciliation DataTables | all local | all totals local `E09:64-89` | no | selected/reconciliation state | no corresponding app spec |
| 52 | E10 End of service — `E10EndOfService.tsx:68-78` | persons, EOS, trace | PersonPicker and trace-step detail, not a persistent row table | person search should be server-side | EOS amount is server response | PersonPicker | selected person | `app/test/pages/e10.spec.tsx:1` |
| 53 | P01 Cycle dashboard — `payroll/P01CycleDashboard.tsx:331,450` | payroll periods, approval stats | matrix rows + period table | site/late local `P01:124-131`; move to period query | closed/proposed/open/late `P01:132-135` → period totals | no | selected period | `app/test/pages/p01.spec.tsx:1`, `p01-workflow-counts.spec.tsx:1` |
| 54 | P02 Payroll run — `P02PayrollRun.tsx:413,434,455,468` | periods, cycles, run/payslips | period/cycle/department tables | selection filters local | run counts should remain server | no | selected cycle/run | `app/test/pages/p02.spec.tsx:1` |
| 55 | P03 Version diff — `P03VersionDiff.tsx:238` | runs/diff, `payroll.ts:162-240` | DataTable | reason filter local `P03:85`; move to diff query if diff can exceed one page | before/after/delta already server | no | selected runs | `app/test/pages/p03.spec.tsx:1` |
| 56 | P04 Overrides — `payroll/P04/Overrides.tsx:80` | `useLineOverrides`, `overrides.ts:135-145` | row list inside payslip-line drawer | local status/type filtering `P04/Overrides:71`; server filter | none | no | selected override/actions | `app/test/pages/p04.spec.tsx:1` |
| 57 | P04 Payslip — `P04Payslip.tsx:154,174,188,197` | assembled/payslip hooks | fixed line arrays per payslip | line groups are detail shape | payslip totals server; do not sum page | PersonPicker | selected line/override | `app/test/pages/p04.spec.tsx:1`, `p04-group-slip-lines.spec.ts:1` |
| 58 | P05 Leave — `P05Leave.tsx:430,479,522` | balances/requests/types, `leave.ts:105-175` | request + balance DataTables, applied-day table | status filter local `P05:214,requestRows.filter`; move status to endpoint | requested/capped/approved counts `P05:436-448` → request totals | no | selected person/request; approve/reject | `app/test/pages/p05.spec.tsx:1` |
| 59 | P06 Advances — `P06Advances.tsx:411,438,526` | advances/reconciliation/installments | advance + reconciliation/installment tables | status filter local `P06` after `:113`; move server | total uses envelope; reconciliation/installment totals need keys | no | selected advance; workflow actions | `app/test/pages/p06.spec.tsx:1` |
| 60 | P07 Settlements — `P07Settlements.tsx:279` | components, persons, lookups | component table + detail/editor | person/period/category/sign filters local `P07:71-78`; server filters | positive count `P07:115` → component totals | no | selected component | `app/test/pages/p07.spec.tsx:1` |
| 61 | P08 Social security — `P08SocialSecurity.tsx:282` | assessments/wage bounds | assessment table | period/site/warning already server | assessed/warnings/covered/unenrolled/overridden `P08:94-98` → assessment totals | no | selected row; override/ack | `app/test/pages/p08.spec.tsx:1` |
| 62 | P09 Free-date cycle — `P09FreeDateCycle.tsx:279,399,404,419` | cycles, persons, work packages, queue | cycle/participant/history tables | participant/history selection; server scope | participant counts should be server; `payslip_ids.map` is bounded detail | no | selected cycle; participant edits | `app/test/pages/p09.spec.tsx:1` |
| 63 | P10 Disbursement — `P10Disbursement.tsx:488,528` | payments/held, `disbursement.ts:154-188` | payment + held tables | channel tabs filter `instructions` locally `P10:counts/currentRows`; add server channel filter or fetch all 500 | channel counts `P10:counts` → payment totals | no | selected instruction/hold | `app/test/pages/p10.spec.tsx:1` |
| 64 | P11 Close — `P11Close.tsx:243,385,388,423` | periods, blockers, policies, audit | period/blocker/audit tables | period window server; blockers selected-period | blocking sum `P11:346` should be server period totals | no | selected period; reopen/override | `app/test/pages/p11.spec.tsx:1`, `p11-two-step.spec.tsx:1` |
| 65 | P12 Settlement assembly — `P12SettlementAssembly.tsx:261,322` | persons/cycles + custom `useP12Assembly`, `P12:50-64` | person/cycle/assembly tables | person selection server option source; halves fixed | half amount sum `P12:332` is fixed two-half detail | PersonPicker | selected person/cycle | `app/test/pages/p12.spec.tsx:1` |
| 66 | P13 Transfers — `P13Transfers.tsx:296` | `useInternalTransfers`, `transfers.ts:70-82` | DataTable | kind/search local `P13:85-?`; move both server-side | status/kind counts `P13:282-284` → transfer totals | yes | selected transfer; apply/void | `app/test/pages/p13.spec.tsx:1` |
| 67 | C01 Client daily — `portal/C01ClientDaily.tsx:323` | client departments/sheet, `portal.ts:60-130` | sheet row table | department/date server | `pending_count`/`flagged_count` server; `rows.length` KPI at `C01:319` must use served count | no | row reject/history + batch approve | `app/test/pages/c01.spec.tsx:1` |
| 68 | C02 Client monthly — `portal/C02ClientMonthly.tsx:315` | client monthly sheet | fixed monthly sheet grid | period/department server | grid row footer currently reduces displayed group; keep server sheet totals | no | row actions | `app/test/pages/c02.spec.tsx:1` |
| 69 | N01 Notifications — `portal/N01Notifications.tsx:148` | `useNotifications`, `notifications.ts:72-85` | custom notification cards | unread filter is server; no local sort | total uses envelope, unread server `N01:28,81` | no | read/read-all mutations, no bulk rows | `app/test/pages/n01.spec.tsx:1` |
| 70 | RP1 Report designer — `portal/RP1ReportDesigner.tsx:537,547` | seed/mock report rows | DataTables/preview rows | filter tree/local matched rows | all report sums local `RP1:54-65,293,476` | yes within designer | selected fields/conditions | no app spec |
| 71 | RP2 Report runner — `portal/RP2ReportRunner.tsx:251,260,292` | seed/mock schedules/history | run/history lists | local schedule/history | duration derived from local rows `RP2:151-152` | no | selected schedule/run | no app spec |
| 72 | RP3 Exceptions — `portal/RP3Exceptions.tsx:221,227` | seed/mock exceptions | table/list | local filters | local exception counts | no | selected exception/reason | no app spec |
| 73 | RP4 Audit explorer — `portal/RP4AuditExplorer.tsx:261` | `useAccountingPeriodAudit`, `periods.ts:151-162` | DataTable | filter query is server; add page to query key | no local aggregate | yes | selected audit row | no dedicated app spec |
| 74 | S01 Employee portal — `portal/S01EmployeePortal.tsx:296,437,530` | employee portal hooks, `employee.ts:76-143` | attendance/payslip/advance/leave lists | period server; payslip/detail arrays fixed | server totals where present; no client re-sum | no | selected tab/person self-service actions | `app/test/pages/s01.spec.tsx:1` |
| 75 | R01 Shift types — `roster/R01ShiftTypes.tsx:261` | `useShiftTypes`, `rostering.ts:357-364` | DataTable | site/retired server | no local aggregate | no | selected type/edit | `app/test/pages/r01.spec.tsx:1` |
| 76 | R02 Cycles — `R02Cycles.tsx:249,363` | cycles/shift types/projection | cycle list + fixed sequence/projection | no broad row filter | sequence is bounded; projection totals server | no | selected cycle/edit | `app/test/pages/r02.spec.tsx:1` |
| 77 | R03 Patterns — `R03Patterns.tsx:146,172` | patterns/duplicates, `rostering.ts:516-554` | pattern DataTable + duplicate cards | period/site server | generated/personal counts and total hours `R03:45-47` → pattern totals | no | selected duplicate/mark action | `app/test/pages/r03.spec.tsx:1` |
| 78 | R04 Yearly plan — `R04YearlyPlan.tsx:272,285,412` | patterns/pattern days | month/day plan tables | period/pattern server; month grouping local fixed year | work/rest/holiday/boundary counts `R04:155-158` are fixed-plan totals | no | selected month/day; slice | `app/test/pages/r04.spec.tsx:1` |
| 79 | R05 Assignment timeline — `R05AssignmentTimeline.tsx:319` | assignments/persons/sites | rendered contract groups | local sort/group/zoom `R05:86,134-151`; filtering must be server | distinct persons `R05:151` → assignment totals | no | selected assignment; split/close | `app/test/pages/r05.spec.tsx:1` |
| 80 | R06 Flip — `R06Flip.tsx:402` | flips + department contracts | flip/history rows | scope/date server; contract list is option source | no global aggregate | no | selected contract/preview/confirm | `app/test/pages/r06.spec.tsx:1` |
| 81 | R07 Matloub — `R07Matloub.tsx:280,322` | required/roster hours/transition days | projection rows + day breakdown | period/face server | `totalRequired`, `totalRoster`, PH affected `R07:157-159` → projection totals | no | selected contract | `app/test/pages/r07.spec.tsx:1` |
| 82 | R08 Special months — `R08SpecialMonths.tsx:272` | special periods/patterns | DataTable | period/site picker server | unconfirmed/override counts `R08:127-128` → special-period totals | no | selected window/edit | `app/test/pages/r08.spec.tsx:1` |
| 83 | R09 Client declaration — `R09ClientDeclaration.tsx:339,318` | declarations/variance/patterns | declaration table + import preview | declaration filters server; preview is bounded | preview mapped/unmapped counts server preview | no | selected declaration/mapping | `app/test/pages/r09.spec.tsx:1` |
| 84 | R10 Variance — `R10Variance.tsx:185` | roster variance, `rostering.ts:1050-1080` | DataTable | period/department/contract server | endpoint totals already full-set | no | selected row | `app/test/pages/r10.spec.tsx:1` |
| 85 | R11 Transition days — `R11TransitionDays.tsx:175` | transition days | DataTable | period/department/contract server | affected people/flip count `R11:79-80` → transition totals | no | selected row | `app/test/pages/r11.spec.tsx:1` |

### Client aggregate replacement register

| Screen | Current page-local calculation | Required server key | Exists today? |
|---|---|---|---|
| A02 | `departments.filter(outside_base_contract)` `A02Sites.tsx:336` | `outside_base_contract_count` | No |
| A03 | budget, remaining, per-client budgets `A03WorkPackages.tsx:107-126` | `budget_total`, `remaining_total`, `budget_by_client` | No; `/work-packages` returns `{}` |
| A04 | inversion warning rows `A04PriceLists.tsx:195` | `inversion_count` | No |
| A06 | archived/unreferenced `A06Lookups.tsx:290-291` | `archived_count`, `unreferenced_count` | No |
| A08 | live rows, warning pairs, affected count `A08Holidays.tsx:69-100` | `active_count`, `warning_pair_count`, `affected_pattern_count` | No |
| A09 | pending rule sets `A09RuleSets.tsx:136` | `pending_count` | No |
| A11 | original/cloned profiles `A11SiteProfiles.tsx:112-114` | `original_count`, `cloned_count` | No |
| A13 | active/suspended/external users `A13Users.tsx:291-293` | `active_count`, `suspended_count`, `external_count` | No |
| A16 | contract/person tag counts `A16Tags.tsx:72-73` | `contract_tag_count`, `person_tag_count` | No |
| A18 Delegations | open rows `A18/Delegations.tsx:153` | `open_count` | No |
| A18 External | status/due-soon counts `A18ExternalUsers.tsx:191-194` | status counters, `due_soon_count` | No |
| T07 | `visibleRows.length` after local `blocksSelected` `T07ReviewQueues.tsx:170,454` | filtered `total_row_count`; queue totals | Queue totals exist, but filter must move server-side |
| T12 | `breachingRows` and `siteRollup` `T12DeviceHealth.tsx:119,158` | `breaching_count`, `by_site` | Breach total exists; `by_site` does not |
| E01 | `rows.length` `E01EmployeeList.tsx:254,282` | `total_row_count`, optional facet counters | `total_row_count` already exists |
| E03 | active contracts `E03ContractLinking.tsx:226` | `active_count` | No |
| E04 | live identifier chains `E04IdMapping.tsx:117` | `live_count` | No |
| E05 | displayed rows `E05DuplicateMerge.tsx:293` | `total_row_count` | Exists; UI currently labels it as page-only |
| E06 | posted installments `E06FinancialAccount.tsx:198` | `posted_count` | No |
| E08 | valid-rate/ready/progress counts `E08Mobilization.tsx:150,363-364` | preview `total_count`, `valid_rate_count`, `ready_count` | Preview has counts, but not these normalized keys |
| P01 | status/late counts `P01CycleDashboard.tsx:132-135` | `closed_count`, `proposed_count`, `open_count`, `late_count` | No |
| P05 | request status/capped counts `P05Leave.tsx:436-448` | request status counters | No |
| P07 | positive component count `P07Settlements.tsx:115` | `positive_count` | No |
| P08 | assessment KPIs `P08SocialSecurity.tsx:94-98` | assessment status/warning counters | No |
| P10 | channel counts `P10Disbursement.tsx:counts` | `by_channel` | No |
| R03 | generated/personal/period hours `R03Patterns.tsx:45-47` | pattern counters and `period_seconds_total` | No |
| R04 | day-kind counts `R04YearlyPlan.tsx:155-158` | yearly-plan totals | Fixed child plan; server can return them in the pattern detail |
| R05 | distinct persons `R05AssignmentTimeline.tsx:151` | `distinct_person_count` | No |
| R07 | required/roster/PH totals `R07Matloub.tsx:157-159` | projection totals | Projection already returns totals, but screen re-sums rows |
| R08 | unconfirmed/override counts `R08SpecialMonths.tsx:127-128` | `unconfirmed_count`, `override_count` | No |
| R11 | affected people/flip count `R11TransitionDays.tsx:79-80` | `affected_people_count`, `flip_count` | No |
| Billing/RP/E09 | all listed local totals | endpoint-specific `totals` | No endpoints; these screens remain seed-backed |

## Part 3

### 1. Canonical query contract

Use `?page=&limit=` with 1-based pages.

- Default: `page=1`, `limit=50`.
- Maximum: `limit=500`.
- `page < 1`, non-integer values, `limit < 1`, non-integer values, or `limit > 500`: `422 ValidationFailed`.
- Do not silently clamp invalid input. Silent clamping makes a user’s requested range differ from the visible URL and conflicts with existing strict validation, especially `api/test/gates/p3/review-queue-reads.spec.ts:66-85` and `api/test/gates/p3/sync-status.spec.ts:611-645`.
- Add one shared schema, for example `packages/contracts/src/pagination.ts`:

```ts
export const pageQuerySchema = z.strictObject({
  page: z.preprocess(
    (v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v),
    z.int().min(1).default(1),
  ),
  limit: z.preprocess(
    (v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v),
    z.int().min(1).max(500).default(50),
  ),
})

export type PageQuery = z.infer<typeof pageQuerySchema>
```

Existing schemas should use `.extend(pageQuerySchema.shape)`, retaining their filters and strictness. Do not duplicate `z.preprocess` variants.

`pageOf()` in `api/src/platform/http/pagination.ts:35-38` should accept the parsed page query and return:

```ts
export type PageWindow = {
  page: number
  limit: number
  offset: number
}

export function pageOf(query: PageQuery): PageWindow {
  return {
    page: query.page,
    limit: query.limit,
    offset: (query.page - 1) * query.limit,
  }
}
```

Migration compatibility:

- Existing `?page=2` callers remain valid and retain the current default size of 50; the existing assertion at `api/test/gates/p3/review-queue-reads.spec.ts:242` continues to mean page two.
- Existing `?limit=&offset=` callers are accepted temporarily through a compatibility parser, but no new UI hook emits `offset`.
- Reject simultaneous `page` and `offset`.
- Translate divisible legacy offsets to the equivalent page. For non-divisible offsets, preserve the legacy offset internally until those callers are removed.
- Mark `offset` deprecated in the API contract and delete it after the migration window.

### 2. Response contract

Keep the existing envelope:

```ts
{
  rows,
  total_row_count,
  totals,
}
```

Do not add a required `page` block now. The client already knows the requested `page` and `limit`, and adding a required response field would break the many existing response schemas and specs.

The client computes:

```ts
totalPages = Math.max(1, Math.ceil(total_row_count / limit))
from = total_row_count === 0 ? 0 : (page - 1) * limit + 1
to = Math.min(page * limit, total_row_count)
```

The server must still return the effective full-set count and aggregates, including when the requested page is beyond the end.

All current non-standard list envelopes must gain `totals: {}` or domain totals. This includes payments, leave, payroll periods/runs, pay cycles, transfers, portal departments, and employee portal lists.

### 3. Server pattern

Use one CTE that materialises the filtered set once, computes full-set aggregates once, and pages only in the final projection. This is preferable to `COUNT(*) OVER()` alone because a page beyond the end has no window row from which to recover the count. It is preferable to independent count/rows/totals queries because the CTE gives one PostgreSQL snapshot and avoids drift between queries.

For `work-package.service.ts:84-102`, the target shape is:

```ts
async list(query: WorkPackageListQuery, page: PageWindow): Promise<ListResponse<WorkPackageRow>> {
  const values: unknown[] = []
  const conditions: string[] = []

  if (query.clientId) {
    values.push(query.clientId)
    conditions.push(`client_id = $${values.length}`)
  }
  if (query.commercialContractId) {
    values.push(query.commercialContractId)
    conditions.push(`commercial_contract_id = $${values.length}`)
  }
  if (query.status) {
    values.push(query.status)
    conditions.push(`status = $${values.length}`)
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const limitParam = values.length + 1
  const offsetParam = values.length + 2

  const { rows } = await appPool().query<{
    rows: WorkPackageRow[]
    total_row_count: string
    budget_total: string | null
    remaining_total: string | null
  }>(
    `
    WITH filtered AS (
      SELECT ${COLUMNS}
      FROM work_package
      ${where}
    ),
    aggregate AS (
      SELECT
        count(*)::int AS total_row_count,
        COALESCE(sum(budget), 0)::numeric AS budget_total,
        COALESCE(sum(budget - consumed), 0)::numeric AS remaining_total
      FROM filtered
    ),
    page AS (
      SELECT *
      FROM filtered
      ORDER BY created_at DESC, id
      LIMIT $${limitParam}
      OFFSET $${offsetParam}
    )
    SELECT
      COALESCE(
        (SELECT jsonb_agg(to_jsonb(page) ORDER BY page.created_at DESC, page.id)
         FROM page),
        '[]'::jsonb
      ) AS rows,
      aggregate.total_row_count,
      aggregate.budget_total,
      aggregate.remaining_total
    FROM aggregate
    `,
    [...values, page.limit, page.offset],
  )

  const aggregate = rows[0]
  return {
    rows: (aggregate?.rows ?? []) as WorkPackageRow[],
    total_row_count: Number(aggregate?.total_row_count ?? 0),
    totals: {
      budget_total: aggregate?.budget_total ?? '0.0000',
      remaining_total: aggregate?.remaining_total ?? '0.0000',
    },
  }
}
```

Implementation details:

- Keep money as strings; use PostgreSQL `numeric` and the project’s existing money mapping.
- Every order must end in a unique deterministic tie-breaker, normally `id`.
- Examples needing tie-breakers: reason codes (`domain, code, id`), sites (`code, id`), departments (`code, opened_on, id`), tag members (`subject_kind, subject_ref, id`), notifications already correct (`created_at DESC, id DESC`), and unresolved punches (`punched_at, id`).
- For aggregates that cannot be represented by simple `sum`, use an aggregate CTE returning JSONB, such as `jsonb_object_agg(client_id, budget_total)`.

### 4. Option-source lists

Use `page=1&limit=500` for option sources and fan-outs.

- The 500 cap remains a security/performance boundary.
- Scope and permission predicates still apply; the endpoint must never bypass tenancy to fill a select.
- Hooks must check `total_row_count <= rows.length`. If not, they must not silently present a truncated select.
- For genuinely larger option populations, require server-side search (`q`) and fetch only matching options.
- `useFanOut` should request `limit=500` for each child query and fail visibly if any child reports more than 500 rows. A future batch endpoint is preferable to hundreds of fan-out requests, but it is not required for the first migration.
- Do not add an unrestricted `all=1` escape hatch; it defeats the max-size protection.

### 5. Client plumbing

Add a shared `usePage()` backed by URL search parameters.

Reasons:

- Back/forward navigation preserves page and filters.
- A page can be bookmarked and reviewed.
- Query keys naturally include the exact URL state.
- The URL exposes the filter/page combination that produced the displayed data.

The hook should expose `page`, `limit`, `setPage`, `setLimit`, and `resetPage`. Any filter change calls `resetPage()` before updating the filter. A debounced search should reset to page 1 when its committed value changes.

Add a shared `<Pager>` beside `RowCount`, not inside `DataTable`:

- Arabic labels: `السابق`, `التالي`, `صفحة N من M`, `عرض X–Y من أصل Z`.
- In RTL, previous is placed on the right with a right-facing chevron; next is placed on the left with a left-facing chevron.
- Buttons have minimum 44×44px touch targets.
- Disable previous on page 1 and next on the last page.
- Hide the pager only when `total_row_count <= limit`; do not hide it merely because the current page has fewer rows.
- `RowCount` must use `total_row_count`, not `rows.length`.

Every hook must pass `{ page, limit, ...filters }`, put the same object in its TanStack Query key, and use:

```ts
placeholderData: keepPreviousData
```

This prevents the table from flashing empty while moving between pages. The visible pager must still use the new query’s page/count, not the previous page’s count.

`DataTable` must stop calculating server totals from `rows` when a server-total footer is supplied. Either pass explicit footer values or disable the local footer for pageable tables.

### 6. Client-side aggregate replacements

The aggregate register above is the complete replacement list. The important existing server-backed totals are:

- T01/T02/T03/T04/T07/T09/T11/T13/T14 already consume server totals; preserve them.
- T05 import totals already satisfy INV-9.
- C01 already has server `pending_count` and `flagged_count`; replace only the visible `rows.length` KPI.
- E01/E05 already have `total_row_count`; stop displaying `rows.length`.
- P03 already uses server diff totals.
- R10 already uses endpoint totals.

Everything marked “No” must be added to the relevant endpoint before paging that screen. In particular, A03 is the clearest existing defect: `A03WorkPackages.tsx:107-126` currently sums only the rows it receives.

### 7. Client-side search/filter/sort

Rules per screen:

- Move filters that define the result set to the API: A02 site search, A03 package name/PO search, A07 leave-type search, A08 active/archive state, A18 external-user filters, T07 `blocks_close`, T12 site/status, P05 request status, P06 advance status, P07 component filters, P10 payment channel, P13 transfer kind/search, R05 pattern/month filters.
- Keep local filtering only for bounded child data: A04 price-list matrix, A09 dry-run report, T01-T04 grid cells, T06 one person/day, E08 upload preview, P04 one payslip, R04 one yearly plan, C02 one monthly sheet.
- Any local `.sort()` over a pageable result must become SQL ordering. R05’s assignment ordering and A10’s sibling-rule ordering are examples.
- Server-side search already exists for E01 persons, A01 clients, A05 job titles, E04 person lookup, and E05 candidate status; include page and filters in their query keys.
- Static billing and report screens cannot become honest pageable screens until their seed arrays are replaced by real endpoints carrying server totals.

### 8. Exemptions

These should explicitly retain their current non-paged shape:

- `/attendance/grid`: monthly grid with day columns and column totals.
- `/attendance/person-month`: fixed month/day detail.
- `/attendance/roster-vs-actual`: comparison grid with nested day cells and column totals.
- `/travel-matrix`: site×site matrix.
- `/metrics/attendance`: fixed dashboard metric rows.
- `/classification/day`, `/classification/person-day`, `/classification/summary`: fixed diagnostic/grouped shapes.
- `/required-hours` and `/roster-hours`: one contract-period projection with nested daily breakdown.
- `/portal/client/sheets/daily` and `/portal/client/sheets/monthly`: one selected sheet, with approval state and sheet-wide counters.
- `/portal/me/payslip`, `/payslips/:id`, and `/persons/:id/payslip`: one payslip’s bounded line groups.
- `/pay-cycles/:id/halves`: exactly two halves.
- `/approval-chains/resolve`: bounded station configuration.
- `/traces/:id`: semantic trace steps, not a searchable table.
- `/patterns/:id/days`: at most one pattern’s day definitions.
- `/mobilization/batches/:id`: a bounded immutable preview whose hash and row set must remain stable.
- `/imports/:id/cleaning-report`: bounded diagnostic report.
- `/sync/reference-data`: an offline snapshot, not an interactive list.
- `/devices/alert-rules` and `/queue-slas`: bounded configuration collections.

All other true list resources—including per-person contracts, documents, identifiers, advances, installments, leave requests, payroll runs, payments, transfers, and option lists—should accept the canonical query even if their normal UI data set is usually below 50 rows.

### 9. Tests

API tests should use a small explicit `limit`, for example `limit=2`, so the assertions are independent of the default:

1. Page 1 and page 2 have disjoint ids.
2. Their union equals the ordered filtered set.
3. `total_row_count` and every `totals` key are identical on both pages.
4. Ordering is deterministic under equal business timestamps.
5. `limit=500` succeeds; `limit=501`, `limit=0`, and non-numeric values return 422.
6. A page beyond the end returns `rows: []`, the full count, and full totals.
7. A changed filter resets the set being counted and does not retain the prior page’s rows.

Existing specs requiring changes:

- `api/test/gates/p0/pagination-row-count.spec.ts:111-152,181-225` currently asserts `offset`; convert it to `page`.
- `api/test/gates/p3/sync-status.spec.ts:611-645` currently asserts `limit`-only behavior and `page=1` as 422; update if sync status becomes canonical page+limit.
- `api/test/gates/p5/pay-cycles-list.spec.ts:138-?`
- `api/test/gates/p5/advances-list.spec.ts:86-?`
- `api/test/gates/p5/settlement-components-list.spec.ts:157-?`
- `api/test/gates/p5/payments-list.spec.ts:119-?`
- `api/test/gates/p5/transfers-list.spec.ts:94-?`
- `api/test/gates/p5/leave-requests-list.spec.ts:94-?`
- `api/test/gates/p5/overrides-list.spec.ts:175-?`

These currently assert that `page=1` or another unknown query key is rejected. Keep the 422 assertions for the explicit fixed-shape exemptions listed above:

- `api/test/gates/p3/attendance-metrics.spec.ts:689-?`
- `api/test/gates/p3/device-registry-reads.spec.ts:315-?`
- `api/test/gates/p3/travel-matrix-reads.spec.ts:308-?`
- `api/test/gates/p3/daily-sheet-list.spec.ts:607-?`
- `api/test/gates/p3/roster-vs-actual.spec.ts:426-?`
- `api/test/gates/p3/punch-day-reads.spec.ts:434-?`

App tests should add:

- pager text `صفحة 2 من M`;
- next click sends `page=2`;
- previous click returns to page 1;
- page 2 has `keepPreviousData` without clearing the table;
- changing a search/filter sends `page=1`;
- row-range text uses `total_row_count`;
- server totals remain unchanged when the page changes.

Existing UI specs most likely needing fixture/query updates are `app/test/pages/a03.spec.tsx:1`, `a06.spec.tsx:1`, `a11.spec.tsx:1`, `a13.spec.tsx:1`, `a18.spec.tsx:1`, `e01.spec.tsx:1`, `e05.spec.tsx:1`, `p01.spec.tsx:1`, `p05.spec.tsx:1`, `p08.spec.tsx:1`, `p10.spec.tsx:1`, `r03.spec.tsx:1`, `r05.spec.tsx:1`, `r08.spec.tsx:1`, `r11.spec.tsx:1`, `t05.spec.tsx:1`, `t07.spec.tsx:1`, and `n01.spec.tsx:1`.

### 10. Work breakdown

| Lane | Files owned | Coverage | Estimated diff | Gate commands |
|---|---|---|---:|---|
| 1. Shared pagination plumbing — must land first | `packages/contracts/src/pagination.ts`; strict query schema extensions that are purely shared; `api/src/platform/http/pagination.ts`; `app/src/api/query-plumbing.ts`; `app/src/ui/DataTable.tsx`; new `app/src/ui/Pager.tsx`; `app/src/ui/Page.tsx` only for footer placement | canonical parser, compatibility parser, `ListResponse`, `usePage`, query-key conventions, `useFanOut` safety | 250–450 lines | `pnpm exec tsc -b`; `pnpm -C api typecheck`; `pnpm -C app typecheck`; `pnpm -C app test`; `pnpm lint`; `pnpm lint:money` |
| 2. Kernel/org/identity/rules API | `api/src/kernel/{audit,iam,identity,lookups,org,rules}/**`; matching contract files under `packages/contracts/src/{users,onboarding,identity,org}`; API specs for those modules | users, persons, contracts, onboarding, lookups, org catalogues, rules, tags, audit | 1,200–1,800 lines | `pnpm exec tsc -b`; `pnpm -C api typecheck`; `pnpm -C api exec vitest run api/test/gates/p0/pagination-row-count.spec.ts api/test/gates/p1/*.spec.ts`; `pnpm lint` |
| 3. Attendance/sync/rostering API | `api/src/operations/attendance/**`; `api/src/operations/rostering/**`; `api/src/surfaces/sync/**`; matching `packages/contracts/src/attendance/**`, `rostering/**`; P2/P3 specs | imports, queue, overtime, punches, sync status, daily sheets, assignments, declarations, variance, and fixed-shape exemptions | 1,500–2,200 lines | `pnpm exec tsc -b`; `pnpm -C api typecheck`; `pnpm -C api exec vitest run api/test/gates/p2/*.spec.ts api/test/gates/p3/*.spec.ts`; `pnpm lint` |
| 4. Workflow/money/portal API | `api/src/surfaces/workflow/**`; `api/src/money/**`; `api/src/surfaces/portals/**`; matching `packages/contracts/src/workflow/**`, `payroll/**`; P5/portal specs | approvals, notifications, payments, advances, leave, payroll, transfers, portal lists, full-set money totals | 1,500–2,300 lines | `pnpm exec tsc -b`; `pnpm -C api typecheck`; `pnpm -C api exec vitest run api/test/gates/p5/*.spec.ts`; `pnpm lint`; `pnpm lint:money` |
| 5. UI screens and hooks | `app/src/api/*.ts` hook modules; `app/src/pages/admin/**`; `attendance/**`; `employee/**`; `payroll/**`; `portal/**`; `roster/**`; no shared plumbing files from lane 1 | pass page/filter to hooks, add Pager, replace row aggregates, move honest filters server-side, mark fixed grids exempt | 2,000–3,000 lines | `pnpm -C app typecheck`; `pnpm -C app test`; `pnpm exec tsc -b`; `pnpm lint` |

Sequencing constraint: lane 1 must land first. Lanes 2–4 can then run in parallel in separate worktrees. Lane 5 can begin hook migration after lane 1’s types and `Pager` API are stable, but its endpoint-specific screens should merge only after the corresponding API lane has landed or its contract fixtures are available.