# SCREEN-RELATIONSHIPS — typed edges between screens

Commit `cc909cb0`, 28 Sep 2026. Merged from L1 §5, L2 §5, L3 §5, L4 §5; `VERIFIER-NOTES.md` corrections applied. Edge types:

- **`navigates-to`** — an actual `navigate()` / `<Link>` / `<a>` in code, with the link citation.
- **`creates-data-for`** — the first screen's writes are consumed by the second (FK, service read, or derived projection), with the citation.
- **`alternative-or-exception-of`** — same job by another route, or the handler for the first screen's exception.
- **`reviews-output-of`** — a read-only/review screen whose input is produced by the first.

`Home` is the universal navigator: it renders every registry screen unfiltered by permission and calls `nav(s.path)` (`Home.tsx:22-27,94-97`); catch-all `*` → `/` (`App.tsx:15`); TopBar «مساعدة → دليل الشاشات» → `/` (`TopBar.tsx:32`). These are not repeated per edge. The sidebar filters `navTree()` by `me.permissions` (`Sidebar.tsx:34-50,56`).

---

## 1. Navigation edges (actual code)

### 1.1 Cross-module links

| From | → | Link target / citation |
|---|---|---|
| **A-19** Queue SLAs | **A-9/A-10** | `Link to="/admin/rule-sets"` «إدارة عبر مجموعات القواعد (A-9/A-10)» (`A19QueueSlas.tsx:224-226`) |
| **A-12** Completeness | **A-10** | server-built `fix_link` rendered as `<a>` «افتح المحرّر» (`A12Completeness.tsx:109-120,258`; `messages.ts:15-21`) |
| **B-5** Billing sheet | **A-10** | billing-classification source deep link (`B05BillingSheet.tsx:81-88`) — needs `rules.rule.update` else 403 |
| **A-17** OT authorisations | **A-21** | `Link to="/admin/reason-codes"` shown when the reason catalogue is empty (`A17OtAuthorisations.tsx:738-740`) |
| **T-7** Review queue (payload) | **A-17** | `Link to="/admin/ot-authorisations"` «منح تفويض بأثر رجعي — A-17» (`queue-payloads/UnauthorisedOvertime.tsx:157-164`) |
| **T-7** Review queue | **E-4** | `/employee/id-mapping` (`T07ReviewQueues.tsx:602-609`) |
| **T-7** Review queue | **T-5** | `/attendance/import` (`T07ReviewQueues.tsx:607`) |
| **T-7** Review queue | **P-4** | `/payroll/payslip?person_id=&period=` for `negative_net` (`T07ReviewQueues.tsx:131-141,659`) |
| **T-5** Import console | **E-4** | `<Link to="/employee/id-mapping?badge=&device=&returnTo=">` «ربط البطاقة بموظف» (`T05ImportConsole.tsx:394-406`) |
| **T-5** Import console | **T-15** | `navigate('/attendance/import-templates')` (`T05ImportConsole.tsx:428`) |
| **T-5** Import console | **T-6** | `navigate('/attendance/punch-inspector')` (`T05ImportConsole.tsx:429`) |
| **T-5** Import console | ~~T-7~~ | `<a href='/attendance/review-queues?item=…'>` — **broken route** (`T05ImportConsole.tsx:384`; the real route is `/attendance/queues`, see NAVIGATION-GAPS NG-01) |
| **T-13** Roster mismatch | **T-7** | `Link to="/attendance/queues"` «فتح في الطابور» (`T13RosterMismatch.tsx:125`) |
| **P-1** Cycle dashboard | **T-7** | each blocking count → `/attendance/queues?kind=` (`P01CycleDashboard.tsx:80-83,244-255`) |
| **P-2** Payroll run | **T-7** | per halt row (`P02PayrollRun.tsx:449-463`) |
| **P-2** Payroll run | **P-11** | `/payroll/close?department=&period=` «افتح جاهزية التصنيف» (`P02PayrollRun.tsx:348-350,662-666`) |
| **P-11** Close | **T-7 / P-2** | blocker rows (`P11Close.tsx:340,728-736`) |
| **B-2** Invoice builder | **B-6** | `Link to="/billing/credit-notes"` on the locked-period callout (`B02InvoiceBuilder.tsx:361`) |
| **B-6** Credit notes | **B-2** | `Link to="/billing/invoice-builder"` on supersede notes (`B06CreditNotes.tsx:347`) |
| **E-4** Badge mapping | **T-5** | `/attendance/import`, `returnTo` batch, shown only to `attendance.import.run` holders (`E04IdMapping.tsx:93-102`) |
| **TopBar** bell | **N-1** | `nav('/portal/notifications')` (`TopBar.tsx:102-104`) |

### 1.2 Workforce / roster links

| From | → | Citation |
|---|---|---|
| **E-1** | **E-2** | `/employee/file?id=…` (`E01EmployeeList.tsx:170,381`) |
| **E-1** | **E-3** | `/employee/contracts?person=…` «إدارة العقود» (`E01EmployeeList.tsx:372`) |
| **E-2** | **E-3** | `/employee/contracts?person=…` (`E02EmployeeFile.tsx:733`) |
| **R-2** | **R-3** | `/roster/patterns?site=&period=&cycle=` (`R02Cycles.tsx:262`) |
| **R-3** | **R-2** | `/roster/cycles?cycle=` «فتح الدورة» (`R03Patterns.tsx:136`) |
| **TopBar** File menu | **E-1** | «سجل الموظفين» (F3) (`TopBar.tsx:12`) |
| **TopBar** File menu | **E-2 (no id)** | «ملف موظف جديد» (Ctrl+N) — lands on a blank workspace, **not** a create form (`TopBar.tsx:13`; `E02:103,112-116,617`; `VERIFIER-NOTES.md:14`) |
| **TopBar** File menu | **E-9** | «الأرصدة الافتتاحية» (`TopBar.tsx:14`) |
| **N-1** notification | **E-7** | backend deep link `link: /employee/field-onboarding?draft=${draft.id}` (`notifications/subscriptions.ts:140,159`) |

### 1.3 TopBar report links (unconditional)

| From | → | Citation |
|---|---|---|
| **TopBar** «تقارير» | **RP-1** | `TopBar.tsx:25` |
| **TopBar** «تقارير» | **RP-2** | `TopBar.tsx:26` |
| **TopBar** «تقارير» | **RP-3** | `TopBar.tsx:27` |
| **TopBar** «تقارير» | **RP-4** | `TopBar.tsx:28` |
| **TopBar** | **B-4** | `الربحية` (`TopBar.tsx:29`) |

RP-1/RP-2/RP-3 are linked unconditionally even though their codes are unbacked and `ScreenGate` locks them (L4 §6). RP-4's code is real.

### 1.4 Screens with no in-app inbound link (sidebar/Home only)

L1 §6.1 lists A-1…A-11, A-13…A-16, A-18, A-20 as having no in-app inbound link except sidebar/Home. L2 §6.2/§6.4 adds E-5, E-6, and most rostering screens (`/roster/shift-types`, `/roster/assignments`, `/roster/flip`, `/roster/matloub`, `/roster/special-months`, `/roster/variance`, `/roster/transition-days`). L4 §6 adds P-3, P-5, P-6, P-7, P-8, P-9, P-12, P-13 (no inbound or outbound `navigate()`/`Link`). The full list is in NAVIGATION-GAPS.

**Repo-wide grep note (L1 §5.1):** no other `navigate()`/`Link` targets any A-1…A-11, A-13…A-16, A-18, A-20, S-1, N-1 path. Most workspace relationships are conveyed by prose callouts, not links (L1 §6.1-2).

---

## 2. Data-flow edges (`creates-data-for`)

### 2.1 Organisation & configuration

| Producer | Consumed by | Citation |
|---|---|---|
| A-1 client/contract | A-2, A-3, A-4, A-8, A-14, E-3, B-* | FK chain `0101_org.sql:33-83`; recognition `0200:617` |
| A-2 site/department | R-3/R-5, T-1/T-2, A-15 (device site), A-20 (travel pair), E-* | `0101_org.sql:138,160-165`; `0304:37` |
| A-4 `price_list_item` | B-1 `billing_line` | `0703:103,161` |
| A-3 work_package | B-1 `billing_line` | `0703:70` |
| A-5 title/grade | A-4 price-list cells, E-3 contracts, E-8 mobilization | `0102:185-186`; `E08:62` |
| A-6 lookups | E-2 (nationality/bank/exchange-house), P-7 (settlement categories), P-8 (ss reasons), P-6 (advance reasons), A-3/A-4 (non-labor kinds) | `E02:704,860,932` |
| A-7 leave_type | P-5 leave requests/balances, P-4 payslip, E-9 | `0506:95,126` |
| A-8 holidays | R-7 المطلوب, R-10 variance, B-5 billing face, P-2 payroll, classification | `holiday.service.ts:189-200,258-303` |
| A-9 active rule_set | attendance classification, payroll, A-19 queue kinds | `activation.service.ts:584-606` |
| A-10 rules | A-9 dry-run/activation | `rule-set.controller.ts` |
| A-11 site_profile | A-2 `site.profile_id` and a new draft rule_set | `site-profile.apply.ts:239-246` |
| A-12 completeness_report | A-9 activation gate | `activation.service.ts:377-401` |
| A-13 user/role/scope | the whole authz surface, Sidebar/ScreenGate, `project()` masking | `0005_iam.sql:117-168` |
| A-14 approval_chain/station | approval engine, P-1/P-11 close, C-1/C-2 client station | `0601` |
| A-15 device | T-5 imports, T-12 health, E-4 badge mapping, T-7 queue | `0304:76-86` |
| A-16 tag | A-10 targeting | `A10RuleEditor.tsx:136-138` |
| A-17 OT authorisation | attendance classification, payroll OT, T-7, A-12 | `0303`; `overtime-authorization.service.ts:146-155` |
| A-18 external user/delegation | C-1/C-2, the approval engine's station authorization | `external.service.ts`; `approval.service.ts:353-392` |
| A-20 travel matrix | T-7 geographic implausibility | `0304:198-217` |
| A-21 reason codes | A-17 OT reasons, T-* adjustments, P-* payroll, E-5 merge, P-11 reopen, B-6 credit notes | `A21ReasonCodes.tsx:56-67` |

### 2.2 Workforce & roster

| Producer | Consumed by | Citation |
|---|---|---|
| E-7 person(draft) | E-1/E-2 (approve promotes) | `onboarding.service.ts:315-357` |
| E-8 persons+contracts | E-1/E-2/E-3 | `mobilization.service.ts:411-485` |
| E-3 employment_contract | R-5 (assignment FK) | `0200:363` |
| E-3 contract_allowance | payroll | `0513:26` |
| E-4 person_identifier | T-5 import resolve / attendance | `unresolved-badge.service.ts` |
| E-5 merge | moves all person-scoped data → E-1/E-2/E-3/R-5/attendance/payroll | `merge/movers.ts` |
| R-1 shift_type | R-2 (cycle `shift_sequence`) | `0200:143-146` |
| R-2 cycle_definition + patterns | R-3/R-5/R-7 | `generator/yearly-plan.ts` |
| R-4 yearly plan → monthly_slice patterns | R-5/R-7 | `generator/slices.ts` |
| R-5 pattern_assignment | R-7/R-11/attendance/payroll | `0200:359`; `0201` |
| R-6 flip_event + transition_day_override + assignment changes | R-5/R-7/R-11/T-13 | `flip/confirm.ts:19-37,324-433` |
| R-8 special_period_adjustment | R-7 (projection walk) | `special-period.service.ts:35-40` |
| R-9 client_roster_declaration | R-10 + classification | `variance.ts:82-115` |
| S-1 leave/advance request | P-5/P-6 queues and N-1 notifications to hr/payroll | `employee-portal.service.ts:122-153` |
| E-9 (planned, prototype) | would consume advances/suspense/leave/SS (reads seed) | `E09OpeningBalances.tsx:13` |

### 2.3 Attendance & classification

| Producer | Consumed by | Citation |
|---|---|---|
| T-5 import | T-1, T-4, T-7, E-4 | `import.service.ts:1960-1991` |
| T-1 records | T-4, T-8, P-11, B-5 | `attendance_record` FK |
| T-15 templates | T-5 | `0320`; `import-template.service.ts:619-664` |
| classification coverage | reviews T-1/T-4 and P-11 via the live 0408 read | `coverage-reconcile.ts:270-305`; `classification-coverage-reader.ts` |
| T-9 signed sheet | documents T-2/T-10 sign-off | `T09SignedSheet.tsx:26-49` |
| T-12 device pulls | reviews output of device pulls | `devices.controller.ts:90-96` |

### 2.4 Payroll, close, billing, portals

| Producer | Consumed by | Citation |
|---|---|---|
| P-2 runs | P-3, P-4, P-12 | `run/service.ts` |
| P-2/P-11 shared modal | `NegativeNetDecisionDialog` (`P02:825-834`) | `P04/NegativeNetDecision.tsx` |
| P-4 payslip | override/negative-net decisions feed the ledger | `overrides/service.ts` |
| P-6 advances | P-4 `advance_repayment` lines | `P06Advances.tsx` |
| P-8 SS | P-4 `ss_employee`/`ss_employer_display` | `assessment.service.ts` |
| P-9 cycles | P-2, P-12 | `cycles/service.ts` |
| P-12 settlement | P-10 payment instruction | `settlement.service.ts:166-229` |
| P-13 transfers | supersedes P-12 settlements → re-assembly | `transfers/support.ts:351-377` |
| P-2 payroll run | freezes the selected final payment version before settlement | `payroll-run.controller.ts`, `run/service.ts` |
| P-11 close | snapshots the already-frozen P-2 run after P-12 settlement and P-10 file readiness | `periods.service.ts` |
| B-1 billing lines | B-2, B-4, B-5, B-6 | `0703` |
| B-7 accepted quotation | writes the contract price list consumed by B-2 | `quotations/service.ts:197-210` |
| C-1/C-2 approvals | B-2 via the billing client-approval gate | `invoice-client-approval.ts:22-113` |
| RP-4 audit explorer | reviews audit trail of P-4, P-11, B-2, C-1/C-2 | `audit.controller.ts` |
| P-7 (conceptually) | RP-3 — but RP-3 actually reads seed (no code edge) | L4 §5 |

---

## 3. Alternative / exception / review edges

| Edge | Meaning | Citation |
|---|---|---|
| **A-2 `alternative-or-exception-of` A-11** | a site can be created blank or have a profile applied | `A02Sites.tsx:158-159`; `site-profile.apply.ts` |
| **A-6 `alternative-or-exception-of` A-21** | `ss`/`advance` reasons live in A-6, all other domains in A-21 (PD-571) | `A21ReasonCodes.tsx:70-73` |
| **A-9 `reviews-output-of` A-9** | diff against the previous version and against the active version | `A09RuleSets.tsx:806-859` |
| **A-12 `reviews-output-of` A-10** | completeness findings | `A12Completeness.tsx` |
| **ScreenGate LockedScreen `alternative-or-exception-of` any screen** | URL access without the permission shows the locked card | `ScreenGate.tsx:28-31` |
| **E-4 `alternative-or-exception-of` T-5/T-7** | unresolved badges | `A15Devices.tsx:376-380`; `T05ImportConsole.tsx:394-406` |
| **E-2 `alternative-or-exception-of` E-1** | one person (row vs file) | L2 §5 |
| **E-7 `alternative-or-exception-of` E-8** | person creation (one man vs a cohort) | L2 §5 |
| **E-5 `alternative-or-exception-of` E-1** | duplicate cleanup | `merge.service.ts` |
| **R-3 `reviews-output-of` R-2** | generated patterns; mark duplicate (never merge) | `R03Patterns.tsx:441-442` |
| **R-10 `reviews-output-of` R-9** | declared vs employed | `variance.ts` |
| **R-11 `reviews-output-of` R-6** | flip audit trail | `R11TransitionDays.tsx:157-165` |
| **R-7 `reviews-output-of` R-5/R-8/R-6** | المطلوب derived from assignments/special periods/flip overrides | `projection.ts:6-19` |
| **E-10 `reviews-output-of` E-3** | last wage from the contract | `eos/service.ts` |
| **E-6 `reviews-output-of` P-6/P-5** | phase-5 advances/leave | `person.controller.ts:213-263` |
| **T-14 `alternative-or-exception-of` T-13** | month contract-level vs day granularity, same permission | `comparison.controller.ts:58,67` |
| **C-1 `alternative-or-exception-of` C-2** | same wire, day vs month | L4 §5 |
| **B-6 `alternative-or-exception-of` B-2** | post-issue correction vs direct edit | `corrections/detector.ts:1093-1164` |
| **P-13 `alternative-or-exception-of` P-7** | explicit move vs a typed settlement component | L4 §5 |
| **T-7 `alternative-or-exception-of` core ops** | exception handling for A-17/A-20/core ops (unauthorised OT, geographic implausibility, midnight/PH choice) | L1 §5.3 |
| **P-7 `alternative-or-exception-of` P-2/P-4** | the post-close correction path vs an edit | `closed-month-controls.spec.ts:16-17` |
| **A-17 `alternative-or-exception-of` T-7** | retroactive authorisation entered from the queue | `UnauthorisedOvertime.tsx:157-164` |

---

## 4. Screens that look unrelated in the sidebar but belong to one workflow

Sidebar grouping hides several real relationships (L1 §6.10; L2 §6.5; L3 §6.4; L4 §6). These pairs/triples sit in different modules or groups yet are one workflow:

1. **Device estate: A-15 (admin / «الأجهزة والدوام») ↔ T-12 (attendance / «الميدان والمزامنة») ↔ T-5 (attendance / «البصمة والتنظيف») ↔ E-4 (employee / «الهوية والربط») ↔ T-7 (attendance / «البصمة والتنظيف»).** A device must exist (A-15) before an import can resolve a punch to a site (T-5); health/pull is T-12; unknown badges route to E-4; exceptions land in T-7. T-12's alert-rule editing belongs on A-15 (`T12:139-146`; L3 §6.4).
2. **Holiday calendar: A-8 (admin / «المرجعيات») ↔ R-7 (roster / «المطلوب والفروقات») ↔ P-2 (payroll) ↔ B-5 (billing).** A-8 both flips `pattern_day.day_kind` (feeding R-7/classification) and carries a per-contract billing recognition matrix (feeding B-5/P-2) (L1 §6.10; `holiday.service.ts:189-200,258-303`).
3. **Reason codes: A-21 (admin / «المرجعيات») ↔ A-17 (admin / «الأجهزة والدوام») ↔ T-7 (attendance).** A-17's form requires a reason code A-21 creates; the whole end-to-end flow is the T-7 `unauthorised_overtime` card linking back to A-17 (L1 §6.10; `A17OtAuthorisations.tsx:738-740`; `UnauthorisedOvertime.tsx:157-164`).
4. **Rule engine: A-9/A-10/A-11/A-12/A-16 (admin / «محرّك القواعد») ↔ B-5 (billing) ↔ B-1/B-2 (billing) ↔ T-* classification.** B-5 deep-links to A-10; classification of every attendance day is driven by the active rule set (L1 §5.1; `B05BillingSheet.tsx:84`).
5. **Employee financial account: E-9 (employee / «الهوية والربط») is really a P8 payroll/migration screen.** It shares a group with E-4/E-5 but belongs to the payroll migration lifecycle (L2 §6.5).
6. **Flip audit trail: R-11 (roster / «التخطيط والإسناد») is R-6's audit output, while R-8/R-9/R-10 sit in «المطلوب والفروقات».** R-11 belongs with R-6, not with the variance trio (L2 §6.5).
7. **Profitability: B-4 (billing / «التحليل») belongs to the billing flow** (B-1 → B-2 → B-4/B-5), not to a separate analysis module (L4 §6).
8. **Billing corrections: P-7 فروقات (payroll) ↔ B-6 credit notes (billing) ↔ P-12 re-assembly.** The same post-close correction concept has a payroll face (P-7) and a billing face (B-6); a P-13 apply also forces P-12 re-assembly (L4 §5-6).
9. **Declared-vs-actual comparison: R-9/R-10 (roster) ↔ T-13/T-14 (attendance).** R-9 declares the client plan; T-13 compares assigned pattern vs declared vs fingerprints; R-10 compares declared vs employed (L2 §5 cross-domain; `roster-mismatch-detector.job.ts`).
10. **Client sheet: C-1/C-2 (portal) ↔ T-2/T-9 (attendance) ↔ B-2 (billing).** The client approves the same wire T-2 signs and T-9 prints; the client approval gates B-2 invoice issue (L4 §5).
11. **Employee self-service: S-1 (portal) ↔ P-5/P-6 (payroll) ↔ N-1 (notifications).** S-1 leaves/advances enter the P-5/P-6 queues and notify `hr`/`payroll_accountant` (`employee-portal.service.ts:122-153`).
12. **One sidebar entry, multiple operational surfaces: A-13 (users/roles/grants) and A-18 (reps/delegations) each have tabs with no URL state, so a tab cannot be linked** (L1 §6.12). E-2's five tabs, E-7's wizard modes, R-2's dialogs, R-5's drawers have the same property.
13. **`ss`/`advance` reasons: A-6 ↔ A-21.** They look like separate catalogues but a single reason vocabulary split by PD-571 (A-6 owns `ss`/`advance`, A-21 owns everything else) (D9; `A21ReasonCodes.tsx:70-73`).

---

## 5. ASCII flow per major chain

### 5.1 Organisation setup

```
A-1 client ──▶ A-1 contract chain ──▶ A-4 price list ──▶ A-3 work package
   │                 │                                  │
   │                 └── price_list_id ◀─────────────────┘
   ▼
A-2 site ──▶ A-2 department ──▶ (A-11 profile apply)
   │
   └──▶ A-8 recognition matrix (per contract) ──▶ A-5/A-6 substrates
```

### 5.2 Workforce onboarding → contract

```
E-7 field onboarding ─┐
E-8 bulk mobilization ─┼──▶ person (draft→probation) ──▶ E-3 employment_contract
POST /persons (API) ──┘                                     │
E-4 badge/device mapping ──▶ person_identifier              └──▶ E-1/E-2 file
E-5 duplicate merge (exception of E-1)
```

### 5.3 Roster → attendance → classification → payroll → close → billing (master flow)

```
R-1 shift_type ─▶ R-2 cycle ─▶ R-3 pattern ─▶ R-5 assignment ─▶ R-7 المطلوب
                                                    │              │
                                                    ▼              │
E-3 contract ─────────────────────────────▶ T-1/T-2 capture ◀─────┘
                                                    │
        T-5 import ──▶ punch_event ──▶ punch_pair ──▶ attendance_record
                                                    │
                                                    ▼
                                 day_classification / person_day_classification
                                                    │
                       T-7 review queue ◀───────────┤
                                                    ▼
P-1 ─▶ P-2 run ─▶ P-3 diff ─▶ P-4 payslip ─▶ P-7 فروقات ─▶ P-12 settlement
                                                                    │
                                                                    ▼
                                                     P-10 instruction ─▶ P-11 close
                                                                              │
                                          B-1 billing lines ◀─────────────────┘
                                                  │
                                                  ▼
                                          B-2 invoice ─▶ B-4 profitability
                                                  ▲
                                                  │ (client-approval gate)
                                          C-1 / C-2 client portal
```

### 5.4 Rule engine

```
A-9 fork ─▶ A-10 edit rules ─▶ A-12 completeness ─▶ A-9 dry-run ─▶ A-9 activate
   ▲                                                                │
   └──────────── B-5 deep link to A-10 ◀── classification source ────┘
A-11 site_profile (clone/apply) ─▶ A-2 site.profile_id
A-16 tags ─▶ A-10 targeting
```

### 5.5 Exception handling loop (T-7)

```
detector (import / punch / mismatch / OT / classification)
        │
        ▼
   T-7 review_queue_item
        │  admissible resolutions
        ├──▶ T-6 punch inspector (pairing)
        ├──▶ T-1/T-2/T-8 (manual/adjust)
        ├──▶ E-4 (badge mapping)
        ├──▶ A-17 (retroactive OT authorisation)
        ├──▶ P-4 (negative_net → payslip)
        └──▶ T-11 (sync conflict: server_version_kept / offline_version_applied)
        │
        ▼
   resolution ─▶ close gate (P-11)
```

### 5.6 Billing corrections

```
B-1 lines ─▶ B-2 draft ─▶ B-2 issue ─▶ invoice
                              │
              correction detected (routeCorrection)
                              │
        ┌─────────────────────┼─────────────────────┐
        ▼                     ▼                     ▼
  draft invoice       credit_note policy     next_period_adjustment
  (adjust draft)      ─▶ B-6 credit note     ─▶ next period draft
                            │ (second approver)
                            ▼
                      issued credit note ─▶ B-4 profitability
```

### 5.7 Client portal approval

```
internal chain station completes ─▶ client_approval (pending)
        │
        ▼
C-1 (daily) / C-2 (monthly)
   ├── approve one ──▶ approval_action + state=approved
   ├── reject with reason ──▶ state=rejected + notify creator pool
   └── batch "all except flagged" ──▶ approval_batch + N actions
        │
        ▼
B-2 invoice-issue client-approval gate
(payroll NEVER reads client_approval — 0602:47-58)
```
