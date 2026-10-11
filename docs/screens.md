# Tajwal — Screen List

**Derived from `PRD.md` §6 (Screen catalog).** That section remains the source of truth for field-level content; this file is the flat build list — every screen, its device class, its delivery phase, and what it is for.

**82 screens** in v1 — the 81 `PRD.md` §6.7 and §9 assert plus T-14, added by the third meeting (§4.1, PD-15) and landed by P3-T17. The application shell — menu taxonomy, sidebar grouping, status bar (`DS-01`–`DS-08`) — is a **P0 design deliverable covering all 81**, not a screen in this list.

## Counts

| Module | Screens | Phase(s) |
|---|---:|---|
| A — Administration & configuration | 20 | P0, P1, P2, P3, P5, P6 |
| E — Employee & contracts | 10 | P1, P5, P8 |
| R — Rostering | 11 | P2 |
| T — Attendance | 13 | P3 |
| P — Payroll | 13 | P5 |
| B — Billing | 6 | P7 |
| C / S / RP / N — Portals & reporting | 8 | P6, P8 |
| **Total** | **82** | 81 in `PRD.md` §6.7 + T-14 (third meeting §4.1, PD-15) |

## Device classes (PRD §6.0(1))

| Class | Rules | Screens |
|---|---|---|
| **Touch** (tablet, field) | targets ≥44 px, `text-sm` base, one primary action per view, offline where marked | T-2, T-3, T-8, T-9, T-10, T-11, E-7, E-8, C-1, C-2, S-1, R-6 (approve/preview only) |
| **Dual** (responsive, one component set) | desktop layout collapses to the touch layout at breakpoint — never a separate screen | T-1, T-4, T-7, P-1 |
| **Desktop** (ERP density) | `text-xs`, `font-mono` numerics, `DS-10`/`DS-11`, keyboard-first | everything else |

Every screen must eventually carry, beyond its fields: **device class · required permission · empty / loading / error / locked / offline states · its place in the navigation tree.**

Three cross-cutting constraints apply to all of them:
- **`DS-56` (compressed density) beats `DS-54` (44 px) on T-1's desktop layout.** The tablet surface is T-2/T-3, not a squeezed month grid. (§6.0(2))
- **The day axis is LTR inside an RTL page.** Day 1 leftmost, ascending rightwards; name column on the right, totals at the far right. Applies to every calendar strip, grid header and timeline in R-* and T-*. (§6.0(3))
- **Arabic is exempt from `DS-12`/`DS-21`/`DS-41`** (`uppercase`, `tracking-widest`) — replaced by `font-semibold` + `text-slate-500`. The rules still apply to Latin strings (job numbers, codes, IBANs). (§6.0(4))

---

## A — Administration & configuration (20)

| # | Screen | Device | Phase | Key content |
|---|---|---|---|---|
| A-1 | Clients & commercial contracts | Desktop | P1 | Client, contract period, price list, invoice template, holiday recognition, special-month billing face, billable default — **dated** |
| A-2 | Sites & departments | Desktop | P1 | Site, profile, geo; department open/close dates, outside-base-contract flag, price override — `department` is a **dated** entity |
| A-3 | Work packages / POs | Desktop | P1 | Client, contract, PO number, period (`FR-BIL-9`) |
| A-4 | Price lists | Desktop | P1 | Billing title × grade (or all grades) × hour class → rate; effective-dated |
| A-5 | Job titles & grades | Desktop | P1 | Title, grade, is-billing-title, effective-dated rates (`FR-EMP-6`) |
| A-6 | Lookups | Desktop | P1 | Departments, nationalities, contract types, banks (**lookup, not free text**), reason codes, allowance types, settlement categories, non-labor kinds — own screen each |
| A-7 | Leave types | Desktop | P5 | Entitlement, accrual, carry-over/expiry, **tier table**, cap, documentation, counts-toward-rest-week, direct grant (`FR-PAY-15`) |
| A-8 | Holiday calendar | Desktop | P2 | Year, dates, block, length; **per-client recognition** (`BR-22`, `FR-FRI-11`) |
| A-9 | Rule sets | Desktop | P0 | Version list, status, effective range, diff vs previous, dry-run report, activate (§4.4 guardrails 2–3) |
| A-10 | Rule editor | Desktop | P0 | Layer 1 targeting builder (conditions + AND/OR + tags) · Layer 2 priority · Layer 3 template + parameters — the query builder, scoped to where it is safe |
| A-11 | Site profiles | Desktop | P0 | Four shipped profiles; clone-and-adjust (§4.4 guardrail 4) |
| A-12 | Configuration completeness | Desktop | P0 | Gaps, ambiguities, missing defaults, premium-inversion failures — each linked to its editor; **blocking** (§4.6) |
| A-13 | Users, roles, scopes, field visibility | Desktop | P1 | Role matrix, data scope, per-field visibility (§4.9) |
| A-14 | Approval chains | Desktop | P6 | Per client: a default client chain plus optional site and department chains (PD-720; a more specific chain replaces the inherited one completely). Inheritance tree with badges «تتبع سلسلة العميل», «تتبع سلسلة الموقع», «سلسلة خاصة بالموقع», «سلسلة خاصة بالقسم»; actions «إنشاء سلسلة خاصة», «إنهاء التخصيص», «حذف السلسلة الخاصة» (only for a chain no approval uses); required/skippable stations, preparer/final validation, approver pools and station SLAs; coverage panel «أقسام بلا سلسلة سارية», one row per department |
| A-15 | Devices & enrollment | Desktop | P3 | Device registry, serial → site binding, badge assignment source (`FR-ATT-10`) |
| A-16 | Tags | Desktop | P0 | Tag catalog, what each applies to, current membership (§4.1) |
| A-17 | Overtime authorisations | Desktop | P3 | Scope (person-day / person-period / contract / department / package), period, hours ceiling, **attached document**, reason, authoriser; outstanding-unauthorised list (`FR-ATT-6`, §5.3.8) |
| A-18 | External users & delegations | Desktop | P1 / P6 | Client-rep invitations, re-verification due dates, sponsor, offboarding; delegations with scope and dates (§3.2.9, `FR-WFL-2`) |
| A-19 | Queue SLAs & escalation | Desktop | P6 | Per queue kind: due-after, escalates-to, blocks-close; per station: turnaround, escalation role (§5.6) |
| A-20 | Travel-time matrix | Desktop | P3 | Site pairs → minimum travel minutes, feeding the geographic-implausibility check (`FR-ATT-5`) |

## E — Employee & contracts (10)

| # | Screen | Device | Phase | Key content |
|---|---|---|---|---|
| E-1 | Employee list | Desktop | P1 | Master job number, name, site(s), type, status; **F3 = search by job number** (`DS-55`) |
| E-2 | Employee file | Desktop | P1 | Identity, national ID, nationality, **hire date**, disbursement data, registered insurance wage, fingerprint-exempt flag, tags, documents |
| E-3 | Contract linking | Desktop | P1 | All concurrent contracts side by side: effective ranges, job title and optional grade, rates, billing rates, attendance types, OT-eligible flag; overlap warnings |
| E-4 | ID mapping | Desktop | P1 | Badge × device/site → job number with validity periods; unresolved badges |
| E-5 | Duplicate merge | Desktop | P1 | Candidate pairs (**never name-matched alone**), preview of what moves, execute with reason |
| E-6 | Financial account | Desktop | P1 | Current advance, old advances, balance, suspense balance, leave balances |
| E-7 | Field onboarding | **Touch** | P1 | Document photos → temporary file → OCR assist → approval |
| E-8 | Bulk mobilization (كشف المباشرات) | **Touch** | P1 | Name, national ID, ID/passport, profession + grade, daily rate, start date, readiness, notes |
| E-9 | Opening balances | Desktop | P8 | As-of date; advance **plans** with posted/unposted installments, withheld-but-unvouchered amounts, suspense balances, leave per type with contract-year anchor, insurance wage, hire date; **plan-level reconciliation against control totals** (§5.11) |
| E-10 | End of service | Desktop | P5 | Service computation from `hire_date`, last wage, template applied, accrual to date, settlement on termination |

## R — Rostering (11) — all P2

| # | Screen | Device | Key content |
|---|---|---|---|
| R-1 | Shift types | Desktop | Window, crosses-midnight, nominal hours, **handover moment** |
| R-2 | Cycle definitions | Desktop | Length, boundary day, shift sequence (fixed/flipping), transition-day rule |
| R-3 | Pattern registry | Desktop | Scoped by (site/department, period); generated vs authored; **deduplication finder** |
| R-4 | Yearly plan (Phosphate) | Desktop | 403-day plan view; generate monthly slices; boundary-day splits visible |
| R-5 | Assignment timeline | Desktop | Per employee, dated segments on a calendar strip; drag to split; conflicts blocked |
| R-6 | Flip — **permanent** pattern change («قلب الروستر — تغيير دائم للنمط») | **Touch** (approve/preview only) | Scope (site/department/person), effective date, new pattern, transition-day rule, reason; **preview of المطلوب and pay impact**, list of approved days that will re-open. For a temporary cover (24 h then rest) use R-12 |
| R-7 | المطلوب view | Desktop | Per person/month, derived, with the segment breakdown that produced it — **read-only by construction**; shows المطلوب **and** `roster_hours` side by side (`PRD-INV-22`) |
| R-8 | Special months | Desktop | Month, pattern, value-or-ratio, payroll face, billing face |
| R-9 | Client roster declaration | Desktop | Imported client plan (D/N/OFF, "12*2") and its mapping to internal patterns |
| R-10 | Roster variance | Desktop | Client-declared coverage vs employed reality, priced (`BR-24`) |
| R-11 | Transition days | Desktop | The `transition_day_override` rows a flip generated: date, outgoing/incoming pattern, hours, rule applied — read-only, generated; the audit trail for the 6-hour boundary day |
| R-12 | Temporary coverage exception («استثناء تغطية مؤقت») | Desktop | Covering employee, cover date, absent colleague + covered shift/position, compensating rest (default: next scheduled work day); **before/after table of the window's days with totals and the difference — request blocked unless balanced (difference = 0)**; request → approve by a different user → reject / cancel / revoke; list with the full before/after trail (PD-579) |

## T — Attendance (13) — all P3

The heart of the product.

| # | Screen | Device | Key content |
|---|---|---|---|
| **T-1** | **Monthly attendance grid (employee × day)** | **Dual** | **The most-used screen in the system.** Sticky header, frozen name column, `font-mono` compact cells; semantic tints; manual-adjustment corner mark; source flag per cell; **F2 = enter attendance** (`DS-56`, `DS-57`, `DS-55`). Full spec below |
| T-2 | Daily department sheet | **Touch** | One department/day sheet; edit/return handling; sign refuses when the department has no valid effective chain (no fallback to a higher level); a chain line names the governing chain and its level; sender picks one allowed destination with «أرسِل إلى»; actual path, current station, returned edit authority and change diff |
| T-16 | Approval inbox | Desktop | Sheet-level queue with «أُعيدت إليك» first, station/date/scope filters, actual route and history; approve to one allowed destination or «إرجاع مع سبب» (mandatory); temporary returned-holder edits, changed-sheet diff, dual/carry-through and common-route batch across valid sheets |
| T-3 | Weekly department sheet | **Touch** | Same, one week |
| T-4 | Per-employee month | **Dual** | One person across all contracts; per-contract split visible; selecting a day opens a drawer with that department/day sheet’s approval path and station status («مسار اعتماد الكشف») |
| T-5 | Import console | Desktop | Batch list, source, window, row counts, quarantined, **cleaning report**, re-run |
| T-6 | Punch inspector | Desktop | Raw punches for a person/day, pairing decisions, exact seconds, the repair applied and by whom |
| T-7 | Review queues | **Dual** | Unpaired · orphan · >20 h span · >16 h and >24 h person-day · attribution ambiguous · unknown badge · foreign candidate · department-string mismatch · roster mismatch · midnight/PH choice (both computations **priced**) · punch-state breach · cross-statement duplicate · unauthorised overtime · geographic implausibility · negative rest gap · advance recovery. Aged with **due dates and escalation** (`A-19`), assignable, each with the candidate computations where a choice is required |
| T-8 | Adjustment/override entry | **Touch** | From → to, reason code, note, ceiling check, actor |
| T-9 | Signed daily sheet | **Touch** | Generated per client template, both-party signature blocks (`FR-ATT-7`) |
| T-10 | Offline capture | **Touch** | The supervisor's working surface where «ما فيها بث»: today's department, suggested fill pre-loaded, edit exceptions, sign off — **fully functional with no connection** (§7.2) |
| T-11 | Sync & reference-data status | **Touch** | Outbox depth, last successful sync, **age of the cached roster slice** with an explicit staleness warning, conflicts awaiting review (§7.2) |
| T-12 | Device health | Desktop | Per device: last successful pull, punches in the last 24 h, failures, silent-since alerts (§7.7) |
| T-13 | Roster/attendance mismatch | Desktop | Three-way comparison: assigned pattern vs client-declared roster vs actual punches, configurable tolerance (§7-11; JPMC rest-day shifts, Tadamon 260-vs-310) |
| T-14 | Roster vs actual | Desktop | Two levels — department (every contract, roster hours by day vs actual by day, deviation cells highlighted) and employee (one month, two facing rows per contract); day axis LTR; totals with row counts (third meeting §4.1, PD-15; landed P3-T17) |

### T-1 in detail (PRD §6.4.1)

Every other screen here can stay a table row for now. T-1 cannot — it is where adoption is won or lost.

- **A row is a contract, not a person.** Rows for the same person group under one name header carrying the person's day totals — which is also where the >16 h and >24 h person-level alerts surface, since no single contract row can show them.
- **A cell carries four facts at ~45 px, with stated precedence:** value (payable hours, `font-mono`, LTR, 1 dp; **blank ≠ `0`**, `PRD-INV-7`) always visible · background tint (absence red-200 · approved leave sky-200 · PH amber-200 · rest slate-200 · out-of-roster violet-200 — owner, 27 Sep 2026: the -50s were indistinguishable) · corner mark (manual adjustment/override, 4 px triangle, top-inline-start) · underline (source flag: solid آلي · dashed يدوي · dotted مقترح · double مرحّل). **Site colour lives on the row-group header, not the cell.** Locked cells use `DS-59` plus a «مقفل» column-header state.
- **Editing:** `F2` opens the **segment editor** — the day is written as one or more complete IN→OUT segments, never as a typed hour total, and the typed-hours mode is removed; the cell shows the **derived** hours plus the origin of each segment, and a change that does not change what happened is a separate adjustment (reason code + note), never an edit of the times (PD-673) · `Enter` commits and moves down · `Tab` along the day axis · `Esc` reverts · `Ctrl+D` fills down the suggested value. A «بلا أوقات» cell survives **only** for legacy pre-cut-over rows (PD-673). **Paste from Excel is matched by position, validated cell by cell, and presented as a diff to confirm — never applied silently.**
- **Totals are part of the screen.** Per row: actual · المطلوب · basic · OT (authorised / unauthorised) · rest · holiday. Per column: department day total and headcount present. Every total states its row count (`PRD-INV-9`) and is computed **server-side over the full set, never the rendered page**.
- **A night shift renders once, on its entry day** (`BR-5`), with a crossing marker; a `BR-5a` holiday split shows in the tooltip and the trace.
- **Scale:** 456 rows × 31 days = **14,136 cells**. Row virtualization mandatory; sticky frozen name column and day header; §7.1's performance budget is stated against this size.

## P — Payroll (13) — all P5

| # | Screen | Device | Key content |
|---|---|---|---|
| P-1 | Cycle dashboard | **Dual** | Departments × months, close state, blocking queue counts, target-day alert |
| P-2 | Payroll run | Desktop | Compute, per-employee results, error/blocked list (negative net, continuity, missing rule) |
| P-3 | Version diff | Desktop | v1↔v2↔v3, per employee, per line, with reasons |
| P-4 | Payslip (السلب) | Desktop | Basic · rest entitlement · holiday allowance · OT by type · allowances · deductions with **both SS shares** · net · remaining advances; **"Why this number?" on every line**. For a multi-contract person, the **person-level assembly** of sibling slips with a per-contract breakdown showing which contract carries the person-level deductions (§3.2.6) |
| P-5 | Leave requests & balances | Desktop | Request, approve, document, cap-at-balance indicator, tier applied |
| P-6 | Advances | Desktop | Request window, request, review (amount adjustable), approve, voucher, installments, **ledger reconciliation** |
| P-7 | Settlements & فروقات | Desktop | Typed categories, ± amounts, target period (edits `settlement_component` lines) |
| P-8 | SS assessment | Desktop | Aggregated days across statements, coverage basis, pot vs actual wage warning, overrides |
| P-9 | Free-date cycle | Desktop | Declare start/end mode, population, work packages + POs, pay model, advance batch, per-month halves, single settlement |
| P-10 | Disbursement | Desktop | Payment instructions by channel; **held («موقف») list with suspense balances**; per-channel required-field validation; payment file export |
| P-11 | Close | Desktop | Propose → approve, department × month, snapshot, reopen with reason; blockers list owner and «أيام بانتظار الاعتماد» person-day count/details derived from unsigned, in-flight, returned, missing-chain or invalidated daily sheets, including person, date and current station/status (`A-19`) |
| P-12 | Settlement assembly | Desktop | A person's slips — free-date per-month halves and concurrent-contract siblings — assembled into one settlement; `TRUNC` applied once; one payment instruction (§5.5.8). Distinct from P-7 |
| P-13 | Internal transfers | Desktop | «نقل» and «على راتبه» as explicit move transactions: source, target, hours or amount, decided by, reason (`IR-8`, `BR-18`) |

## B — Billing (6) — all P7

| # | Screen | Device | Key content |
|---|---|---|---|
| B-1 | Billing lines | Desktop | Classified hours priced at sale rates; billable flag; cost-charged-to department |
| B-2 | Invoice builder | Desktop | Per client/package/period; aggregated by title; non-labor lines; template preview |
| B-3 | Non-labor catalog | Desktop | Materials, tools, machinery, scaffolding, refractories with contract prices |
| B-4 | Profitability | Desktop | Revenue vs same-workers cost per contract/package/period, incl. special-month gap and roster variance |
| B-5 | AMCO-style billing sheet | Desktop | 3 rows per employee, check-out-time OT rule (`billing_ot` parameters visible), daily sheet consolidation |
| B-6 | Credit notes & invoice revisions | Desktop | Corrections against an issued invoice: source record, adjusting line, reason code, second approver, resulting document (`PRD-INV-19`, §5.7.1a) |

## C / S / RP / N — Portals & reporting (8)

| # | Screen | Device | Phase | Key content |
|---|---|---|---|---|
| C-1 | Client portal — daily sheet (`/portal/client-daily`) | **Touch** | P6 | Client-scoped read-only sheet view and route/history; approve or return with mandatory reason only when the path reaches that client station; no attendance edits; optional common-route batch preserves per-sheet actions |
| C-2 | Client portal — monthly sheet | **Touch** | P6 | Monthly grouping of the client’s daily sheets and their individual routes/actions; approve or return each eligible sheet with reason; no separate monthly approval state and no attendance edits |
| S-1 | Employee portal | **Touch** | P6 | Own data, attendance, slip, advance balance, leave request |
| N-1 | Notification centre | Desktop | P6 | In-system notifications are the **only** channel (§4.11 rules out email dependency): assignments, escalations, rejections, close-state changes, device-silent alerts |
| RP-1 | Report designer | Desktop | P8 | Semantic fields, filters (Layer-1 idiom), grouping, totals with row counts — the Crystal Reports replacement |
| RP-2 | Report runner & exports | Desktop | P8 | Run, schedule, Excel/PDF |
| RP-3 | Exceptions & overrides ledger | Desktop | P8 | Every deviation with actor, reason, delta — the report that replaces ~200 invisible cells |
| RP-4 | Audit explorer | Desktop | P8 | Entity timeline, before/after, reason, actor |

---

## Build order

Screens do not ship module by module; they ship with the phase that makes them meaningful (`PRD.md` §9).

| Phase | Screens delivered |
|---|---|
| **P0 — Foundation** | Application shell + navigation taxonomy for all 81 · A-9, A-10, A-11, A-12, A-16 |
| **P1 — Org & identity** | A-1…A-6, A-13, A-18 (external-user lifecycle) · E-1…E-8 |
| **P2 — Rostering** | A-8 · R-1…R-12 |
| **P3 — Attendance** | A-15, A-17, A-20 · T-1…T-14 |
| **P4 — Classification** | No new screens (feeds T-7 queue kinds and P-4's trace) |
| **P5 — Payroll** | A-7 · E-10 · P-1…P-13 |
| **P6 — Workflow & portals** (parallel with P5) | A-14, A-19, A-18 (delegations) · C-1, C-2, S-1, N-1 |
| **P7 — Billing** | B-1…B-6 |
| **P8 — Reporting & migration** | E-9 · RP-1…RP-4 |

**Six screens carry most of the front-end risk** and are why the plan assumes 3 FE rather than 2 — 180–250 days between them alone (§9): **T-1** (14,136-cell virtualized grid), **RP-1** (report designer), **A-10** (rule targeting builder), **R-4** (403-day plan view), **R-5** (drag-to-split timeline), **T-10/T-11** (offline PWA).

**Earliest useful value is the end of P3**: ingestion, cleaning, the monthly grid and offline capture — a working attendance system replacing the most error-prone manual step, before any payroll runs.

## Open notes

- **T-11's device class is inferred.** §6.0(1)'s Touch list predates it; §6.4 tags the row `(v1.1, touch)`. Listed here as Touch — worth confirming when §6.0's table is next revised.
- **A-18 spans two phases** — invitations and re-verification land with P1's external-user lifecycle, delegations with P6's approval chains. One screen, two deliveries.
