# Tajwal — Product Requirements Document (Technical)

**Workforce, Attendance, Payroll & Billing platform for International Tejwal for Investment (تجوال)**

| | |
|---|---|
| **Version** | **1.1 — 16 Aug 2026** (supersedes 1.0 of the same day; see §12.4) |
| **Status** | Draft for internal engineering review → customer architecture sign-off |
| **Owns** | *How* the system is built. |
| **Does not own** | *What* it must do — that is `docs/requirements.md` v1.1, which remains the requirements source of truth. |
| **Companion documents** | `docs/requirements.md` (functional requirements, evidence-tagged) · `docs/left-questions.md` (customer-facing open items) · `design-guidelines.md` (UI/UX law) · `analysis/*` (cell-level evidence) · `verification-scripts/*` (12 reproduction units) |

---

## 0. How to read this document

This PRD **does not restate** the functional requirements. It references them by their stable IDs (`FR-EMP-15`, `BR-6a`, case `E5`, …) and answers the questions `requirements.md` deliberately left to design:

- What are the modules, and where do the seams fall?
- What is the data model, and which invariants are enforced by *schema* rather than by *code* or by *configuration*?
- How is the three-layer rules engine (`§9.4`) actually built?
- What runs where, in what order, with what failure behaviour?
- What are the screens? (§4.11 promised a screen-catalog annex and never produced it — §6 here is that annex.)
- How do we prove it correct before it touches a payroll?
- In what order do we ship it, and what gates each phase?

**Conventions.** `FR-*` / `BR-*` / `IR-*` / `س*` / case IDs `A1–L10` are references into `requirements.md`. `PRD-*` and `PRD-INV-*` IDs are introduced here. **Architectural drivers are `AD-1`…`AD-9` (§2.1) — never `D1`…`D9`, because `D1`–`D7` are already case IDs in the requirements' case bank.** A bare `D<n>` anywhere in this document is a case reference. **Phosphate's roster patterns are also called `A1`–`A4` and `B1`–`B4`**, which collide with case ids `A1`–`A10` and `B1`–`B9`: pattern names appear only inside §5.2 and always beside a shift or cycle word, and case references are always written as `` case `A1` ``. Where both appear in one sentence (§5.2.1) the case form is backticked and the pattern form is not. Arabic domain terms are kept verbatim, as in the requirements. Confidence tags are **not** repeated here — where this document makes a design choice on top of an `[I]` or `[Q]` requirement, it says so inline.

**Sub-item references.** `FR-PAY-17` and a few other requirements are written as unlabelled lists (a)–(f). Where this document needs to point at one item it writes `FR-PAY-17(b)` — a **positional** reference into that list, not an ID that exists in `requirements.md`. *(v1.1: v1.0 wrote `FR-PAY-17(b)`, which reads as a citable ID and is not one. Do not grep for it.)*

**Standing rule for implementers.** Where this PRD and `requirements.md` disagree on *what*, `requirements.md` wins and this document is wrong and must be fixed. Where they disagree on *how*, this document wins.

**Reading v1.1.** Corrections to v1.0 are marked inline, with the defect stated before the fix. That is deliberate and it is not self-flagellation: several of these errors were *reachable only by doing the arithmetic*, and a reader who does not know what was wrong cannot tell whether the current text is the careful version or the next accident. §12.4 carries the full list.

---

## 1. Product overview

### 1.1 The problem, stated in the customer's own numbers

Tajwal runs a ~650-permanent-employee manpower business — with surges past **456 workers mobilized at once** (one settlement ≈ **165,604 JOD** net) — on thirteen Excel workbooks, Crystal Reports, and institutional memory. The forensic pass reproduced **every computed cell of every payroll file to 1e-9** and found that the files are internally perfect and operationally unsafe. Both facts matter, and they point in the same direction.

What the corpus proves is wrong today — each item is a *design driver*, not a complaint:

| Failure observed | Money seen | What it demands of the system |
|---|---|---|
| Business rules implemented by hand-typing constants over formulas — **~200 override cells with no author, no reason, no date** | scattered | Overrides become first-class reasoned records (`BR-16`) |
| The continuity check existed as a column and **nobody looked at it** — JPMC's seven monthly rows had their OT link deleted | **1,185 JOD** unpaid OT | Continuity becomes a **hard block**, not a column (`BR-21`, §7-1) |
| Friday inside the Eid block paid twice | **64 h total, 8 people** | No-double-dip enforced structurally (`FR-FRI-8`, `BR-6a`) |
| 456 shutdown workers with **no social security at all**, cycle spanning two calendar months | unquantified exposure | SS day aggregation across statements is architecture, not config (`BR-9b`) |
| «موقف» (payment hold) is a **text tag inside a total that gets disbursed** | 568.33 JOD | Holds must actually hold funds (`FR-PAY-17(b)`) |
| Filtered/`SUBTOTAL`-amputated totals hiding live rows | **42,368 JOD** hidden in one file | Aggregates must be filter-proof and range-proof (§7-6) |
| Advances withheld beyond vouchers, self-labelled «سلم لم توزع» | **6,470 JOD** | Ledger↔withholding reconciliation (`FR-PAY-10`) |
| 16 vouchers with no employee number | **780 JOD** permanently un-deductible | Voucher key validation (§7-8) |
| Absence typed as `0` satisfying a `COUNT` threshold ⇒ negative net | **−59.62 JOD** | Zero-vs-blank unified; negative net blocked (`BR-9e`, §7-4) |
| **The previous vendor's engagement ended** on the roster flip — root cause: storing المطلوب as a number when one Phosphate pattern ranges **168–204 across one year** | the contract | المطلوب is **never stored** (`FR-ROS-3b`) — a schema-level prohibition |

### 1.2 Product vision

> One attendance record, captured once, classified once, priced twice — for the worker and for the client — under rules the company authors itself, with every dinar traceable to the rule that produced it.

### 1.3 The single architectural bet

`requirements.md` §2 states the finding this whole system rests on:

> Underneath enormous surface variety, the customer's payroll runs on **one portable engine plus a per-(site, month) parameter matrix plus per-person manual overrides.** The only rule surviving unchanged across all payroll files is the daily classification identity (`BR-1`). Everything else varies — at least **six concrete implementations of "daily-wage"** exist.

Therefore: **build a configurable rules engine, not a codification of any file's formulas.** Every hard-coded pay constant is a future defect. The corresponding risk — that configuration becomes a programming language only the vendor can operate — is answered by the four guardrails in §4.4, which are load-bearing and not polish.

### 1.4 Goals

| ID | Goal | How we know it happened |
|---|---|---|
| **G1** | Every disbursed amount is explainable | 100% of payslip lines carry a resolution trace (§4.5) |
| **G2** | No silent deviation from a computed value | 100% of overrides carry actor + reason + timestamp; exceptions report is non-empty and reviewed |
| **G3** | Tajwal configures a new site without us | At UAT, a Tajwal payroll accountant configures a new site from a profile, unaided, and a dry run matches expectation |
| **G4** | The roster flip is a non-event | Mid-month flip for a single employee, including a 6-hour boundary day, executes end-to-end with correct المطلوب and re-approval of touched days |
| **G5** | Payroll and billing are one record, two prices | Zero double entry; profitability per contract/package available on demand |
| **G6** | The known failure modes become impossible | Each item in §1.1 has an automated test proving the system rejects it |
| **G7** | Reporting stops being a project | The contract-renewal profitability analysis drops from ~1 week of manual work to on-demand |

### 1.5 Non-goals (v1)

Explicitly out of scope, per `requirements.md` §1 and §14: statutory record-retention *duration* policy (س35 — the system supports indefinite retention; the policy is the customer's); quarterly reports; the contracting module's internals; the **warehousing & logistics module** for Golden Triangle/Cementra (near-certain future scope — its payroll files have already arrived; the data model must not preclude it); automated import of legacy history (**ruled out by the customer 16 Aug — see `FR-MIG-1`/`FR-MIG-2` and §5.11**); an email-dependent notification path (in-system notifications suffice, `§4.11`).

### 1.6 Success metrics

| Metric | Baseline (today) | Target |
|---|---|---|
| Payslip lines with a full resolution trace | 0% | 100% |
| Continuity-invariant violations reaching a closed payroll | ≥2 known (JPMC 385.5 h, Golden 786.96 JOD) | **0**, structurally |
| Deviations from computed values that carry a reason | ~0 of ~200 | 100% |
| The same work paid twice across statements or cycles | unguarded | **0** — per-record uniqueness structurally, cross-record by a **detector** into the review queue (`PRD-INV-4`; the cross-record half is detective, not preventive, and §8.1 says so) |
| Payment instructions issued for a «موقف» employee | 1 known (568.33 JOD) | **0**, structurally |
| Punch auto-pairing without human review | ~89% (11% orphan events) | ≥99% (99.6% already validated against Phosphate) |
| Department monthly close, attendance-cutoff → payment version | days–weeks, opaque | ≤3 working days, with a status visible to all stations |
| Profitability analysis at contract renewal | ~1 week manual | on demand, <60 s |
| New-site configuration by Tajwal staff without vendor code | impossible | routine (G3) |
| Reports produced against configuration rather than code | 0 (Crystal Reports) | 100% of the new template set |

### 1.7 Personas and their primary job

Eight base roles (`§4.9`), of which five drive daily load:

| Persona | Device / context | Primary job | Design consequence |
|---|---|---|---|
| **Site supervisor / department engineer** (مشرف موقع) | Tablet, at Shidiya (4.5 h drive) or Attarat (2.25 h) — **«ما فيها بث»** | Confirm the day's attendance as IN→OUT segments: accept the suggested segments, edit exceptions only; a fixed-pay exempt contract — flagged exempt **and** `pay_rate_kind = 'monthly'` **and** `fixed_salary_no_premiums` resolved on that date (PD-673) — needs nothing to fill | **Offline-first attendance capture**; touch targets ≥44 px; large type (`DS-54`) |
| **Payroll accountant** (محاسب رواتب) | Desktop, HQ | Run the month; resolve queues; produce versions 1–3; propose close | Maximum density (`DS-10`, `text-xs`, `font-mono`); F2/F3 shortcuts; the employee×day grid (`DS-56`) is the most-used screen in the product |
| **Project manager** (مدير مشروع) | Desktop/tablet | Own the roster; authorise flips (`FR-ROS-6a`); grant discretionary hours within a ceiling | Flip authority + reasoned-override UI with visible bounds |
| **Client representative** (ممثل العميل) | External portal, own client only | Approve/return the daily sheet when it reaches the client station; inspect route/history | Scoped external identity; rotating and dual approvers; full-chain completion gates payroll and billing (`FR-WFL-1…4`) |
| **HR / Super Admin** | Desktop | Employee files, contracts, permissions, configuration, audit | Field-level visibility; every sensitive action gated + logged |

Plus **the employee** (self-service portal: own data, attendance, slip, advance balance — `FR-EMP-12`) and **finance** (close approval, payment files, reconciliation).

---

## 2. System architecture

### 2.1 Architectural drivers

The forces that actually shape the design, in priority order. Everything in §2.3–§2.5 is downstream of these.

| # | Driver | Source | Consequence |
|---|---|---|---|
| **AD-1** | Rules vary per (client, contract, site, department, month, person, record) and must be authored by the customer | `§9`, customer flexibility directive | A rules engine with a scope chain is the *core module*, not a utility |
| **AD-2** | Recomputing May 2026 in 2027 must use May's rules | `§9.4` guardrail 2 | **Everything is effective-dated and versioned; nothing is edited in place** |
| **AD-3** | Records are potential court evidence | `§4.11` | No hard delete; append-only audit; exact device minutes preserved (`FR-ATT-14`) |
| **AD-4** | Remote sites have no connectivity | `§4.11` | Offline-capable capture client with an idempotent command outbox |
| **AD-5** | Money correctness is existential | §1.1 | Exact decimal arithmetic end-to-end; integer-second durations; `TRUNC(net,2)` only at the payment boundary |
| **AD-6** | The same record must price twice without double entry | `BR-15` | Classification output is a shared read model consumed by payroll **and** billing |
| **AD-7** | Scale is small; complexity is large | 650 + 456 surge | **Modular monolith.** Distributed services would buy nothing and cost transactional integrity |
| **AD-8** | Arabic-first RTL with LTR numerics | `design-guidelines.md` `DS-50`/`DS-51` | Bidi handling is a platform concern, decided once |
| **AD-9** | Configuration must be operable by non-programmers | `§9.4` failure analysis | Templates over formulas; completeness checks; dry runs; site profiles |

### 2.2 System context

```mermaid
graph TB
    subgraph External
        BT["BioTime devices<br/>(Tajwal-owned)"]
        FILO["Client devices — FILO<br/>(.xls, client-assigned badges)"]
        XL["Excel / CSV uploads"]
        BANK["Bank / exchange house<br/>/ mobile wallet payment files"]
        CIV["Civil Status API<br/>(Abu Ghazi track — if it materializes)"]
    end

    subgraph Tajwal Platform
        ING["Ingestion &<br/>punch cleaning"]
        CORE["Core: identity · rostering ·<br/>classification · payroll · billing"]
        RULES["Rules engine<br/>(targeting · resolution · computation)"]
        RPT["Report generator"]
    end

    subgraph Users
        SUP["Site supervisor<br/>(offline tablet)"]
        PAY["Payroll / HR / PM<br/>(desktop)"]
        CLI["Client rep<br/>(external portal)"]
        EMP["Employee<br/>(self-service)"]
    end

    BT --> ING
    FILO --> ING
    XL --> ING
    ING --> CORE
    RULES <--> CORE
    CORE --> RPT
    CORE --> BANK
    CIV -.-> CORE
    SUP <--> CORE
    PAY <--> CORE
    CLI <--> CORE
    EMP --> CORE
```

### 2.3 Module map

A **modular monolith**: one deployable, one database, hard module boundaries enforced in code (each module exposes an explicit public API; cross-module reads go through it; no cross-module foreign keys except to the Identity and Org kernels). This preserves the transactional integrity payroll needs (AD-7) while keeping a services split available later along the seams already drawn.

```mermaid
graph TD
    subgraph Kernel
        ID["<b>identity</b><br/>person · contract · ID mapping<br/>merge · tags"]
        ORG["<b>org</b><br/>legal entity · client · commercial contract<br/>site · department (dated) · work package"]
        RUL["<b>rules</b><br/>targeting · resolution · templates<br/>versions · dry run · trace"]
        AUD["<b>audit</b><br/>append-only events · overrides<br/>reason codes · retention"]
    end

    subgraph Operations
        ROS["<b>rostering</b><br/>shift types · cycle generator<br/>patterns · assignments · المطلوب<br/>holidays · special months"]
        ATT["<b>attendance</b><br/>ingestion · cleaning · pairing<br/>attribution · suggested fill<br/>manual entry · review queues"]
        CLS["<b>classification</b><br/>BR-1 engine · per-contract +<br/>per-person-day · continuity"]
    end

    subgraph Money
        PAY["<b>payroll</b><br/>pay models · rest &amp; holiday allowance<br/>leave · allowances · advances<br/>SS · tax · EOS · settlements<br/>cycles · versions · close"]
        DIS["<b>disbursement</b><br/>channels · statuses · suspense<br/>payment files · vouchers"]
        BIL["<b>billing</b><br/>sale pricing · invoices<br/>non-labor lines · profitability<br/>roster variance"]
    end

    subgraph Surfaces
        WFL["<b>workflow</b><br/>chains · stations · approvals<br/>rejection · close approval"]
        RPT["<b>reporting</b><br/>semantic layer · templates<br/>Excel/PDF export"]
        PRT["<b>portals</b><br/>client · employee"]
        SYNC["<b>sync</b><br/>offline outbox · idempotency<br/>reference-data cache"]
        MIG["<b>migration</b><br/>opening balances · as-of dates<br/>reconciliation report"]
    end

    ID --> ROS
    ORG --> ROS
    RUL --> ROS
    ROS --> ATT
    ATT --> CLS
    CLS --> PAY
    CLS --> BIL
    PAY --> DIS
    RUL --> PAY
    RUL --> BIL
    WFL --> ATT
    WFL --> PAY
    SYNC --> ATT
    AUD -.-> PAY
    AUD -.-> ATT
    AUD -.-> RUL
    PAY --> RPT
    BIL --> RPT
    MIG --> PAY
```

**Dependency law:** arrows point one way. `classification` never imports `payroll`. `billing` and `payroll` are **siblings** reading the same classification output — this is `BR-15` expressed as a module boundary, and it is what makes "one record, two prices, no double entry" structural rather than aspirational.

### 2.4 Technology stack

The **frontend stack is already law** (`design-guidelines.md` §8) and is not reopened here:

React 18 + TypeScript (Vite) · Tailwind CSS · Radix/shadcn-ui · **TanStack Table** (non-negotiable for the dense ERP grids) · TanStack Query · React Hook Form + Zod · Lucide · Recharts · i18next with full `dir` support.

The backend is not specified anywhere in the corpus. **Recommendation, requiring sign-off:**

| Layer | Choice | Why |
|---|---|---|
| **Runtime / framework** | **Node 22 + TypeScript, NestJS** | One language across the rules-engine UI and the engine itself; Zod schemas shared between client and server (a rule definition validates identically in both places); module system maps 1:1 onto §2.3 |
| **Database** | **PostgreSQL 16** | `NUMERIC` exact decimals; `tstzrange` + exclusion constraints for effective-dating and overlap prevention; `JSONB` for rule payloads with schema validation; row-level security available for field-level visibility |
| **ORM / query** | Drizzle (or Prisma) + hand-written SQL for the payroll read models | Payroll aggregation is set-oriented; do not fight an ORM for it |
| **Money & hours** | `decimal.js` behind a `Money` / `Hours` value type; durations stored as **integer seconds** | See `PRD-INV-5` |
| **Jobs / queues** | pg-boss (Postgres-backed) | One durable store; a payroll run must be transactionally consistent with its inputs |
| **Cache / sessions** | Redis | Reference data for offline clients, rate-limiting, session store |
| **Object storage** | S3-compatible (MinIO on-prem) | Onboarding document photos (`FR-EMP-8`), signed daily sheets, import files retained as evidence |
| **PDF** | Headless Chromium (Playwright) rendering the same React components | RTL/bidi correctness comes free; one design system for screen and paper |
| **Excel** | ExcelJS | Per-client statement & invoice templates, report exports |
| **Auth** | OIDC-capable local IdP; separate external-user realm for the client portal | Client reps must never share an identity space with staff |
| **Offline client** | PWA — service worker + IndexedDB (Dexie) + command outbox | Attendance capture only; see §7.2 |

**The alternative worth naming:** if the delivery team has .NET depth, **C#/.NET 8 + EF Core + PostgreSQL** maps onto this design equally well and gives native `decimal` — removing the single largest arithmetic hazard in the Node option. The trade is losing the shared-schema unity with the React configuration UI. Either is defensible; **decide once, in Phase 0, and record the decision here.** What is *not* defensible is IEEE-754 floats anywhere near money or hours.

### 2.5 Deployment topology

```
                    ┌─────────────────────────────────────────┐
   Internet ──TLS──▶│ Reverse proxy (nginx)                    │
                    │  · /app      staff SPA                   │
                    │  · /portal   client + employee portals   │
                    │  · /api      REST + SSE                  │
                    └───────────────┬─────────────────────────┘
                                    │
        ┌───────────────────────────┼──────────────────────────┐
        │                           │                          │
   ┌────▼──────┐            ┌───────▼───────┐          ┌───────▼──────┐
   │ app (N×)  │            │ worker (2×)   │          │ scheduler    │
   │ NestJS    │            │ ingest·close  │          │ device pull  │
   │ stateless │            │ reports·PDF   │          │ backups      │
   └────┬──────┘            └───────┬───────┘          └───────┬──────┘
        └────────────┬──────────────┴──────────────────────────┘
                     │
        ┌────────────▼───────────┬──────────────┬────────────────┐
        │ PostgreSQL 16          │ Redis        │ S3 / MinIO     │
        │ primary + streaming    │              │ versioned      │
        │ replica (read reports) │              │ WORM-ish       │
        └────────────────────────┴──────────────┴────────────────┘
```

- **Hosting:** on-premise or Jordan-region cloud. Driver: payroll and national-ID data plus the customer's ISO-9001 documentation posture. Decide with the customer in Phase 0.
- **Environments:** dev · staging (holds a full anonymized corpus replica) · **parallel-run** (production data, production rules, no payment output — see §8.2) · production.
- **BioTime pull:** the scheduler polls each device/BioTime server on a configurable cadence with a deliberate **overlap window into the next month** (`FR-ATT-1`) so month-crossing night shifts are never missed. Site links are unreliable by assumption; pulls are idempotent and re-runnable (§5.3).

---

## 3. Domain model

### 3.1 Bounded contexts and the language boundary

Seven contexts, matching §2.3: **Org**, **Identity**, **Rostering**, **Attendance**, **Classification**, **Money** (payroll · disbursement · billing), **Governance** (rules · workflow · audit).

One deliberate vocabulary rule, because the corpus proves the alternative fails: **«يوميات» is never a system-wide concept.** It is a value of `attendance_type` whose *meaning* is entirely supplied by the pay-model template resolved for that contract — six live implementations exist (`§4.6`). Likewise **«نسبة الجمعة» does not exist as an entity**; the entity is `rest_entitlement`, computed by `BR-6a`, and the legacy name survives only as a display label. Code that names a concept after one site's spreadsheet column has already reproduced the Excel chaos.

### 3.2 Core aggregates

#### 3.2.1 Org & commercial

```
legal_entity(id, name, tax_id, is_default)
    -- FR-PAY-17(f): dimension exists from day one, initialised to exactly one row.
    -- All evidence is consistent with a single disburser; hard-coding one would be structural.

client(id, legal_entity_id, name_ar, name_en, tags[])
commercial_contract(id, client_id, code, valid_from, valid_to,
                    price_list_id, invoice_template_id,
                    holiday_recognition_policy_id,      -- FR-FRI-11, FR-BIL-3
                    special_month_billing_face,          -- FR-ROS-5a(c)
                    billable_default)
site(id, client_id, name_ar, geo, timezone='Asia/Amman', profile_id)
department(id, site_id, name_ar, opened_on, closed_on NULL,   -- dated: Cementra التشدير/الشافطة/الغسيل
           outside_base_contract bool, price_list_override_id)
work_package(id, client_id, commercial_contract_id, po_number, name, valid_range)
    -- FR-BIL-9. The shutdown ran 9 packages with client PO numbers; one settlement
    -- spanned two client entities (OMCO 866 / AMCO 66). Billing keys on the package.
price_list(id, commercial_contract_id, valid_from) 
price_list_item(price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
```

#### 3.2.2 Identity

```
person(id, master_job_number UNIQUE, name_ar, name_en, national_id, passport_no,
       nationality_id, hire_date NOT NULL,          -- FR-MIG-2: EOS is impossible without it
       birth_date, gender, status, archived_at,
       ss_registered_wage NUMERIC(18,4), ss_enrolled bool, ss_number,
       fingerprint_exempt bool,                      -- FR-EMP-11
       primary_contract_id,                          -- fallback target for FR-EMP-15 step 4
       tags[])                                       -- §9.4: «دائم» «يوجد بصمه» «مصري الجنسيه» …

person_identifier(id, person_id, kind, value, scope_device_id, scope_site_id,
                  valid_from, valid_to)
    kind ∈ {internal_reference, client_badge, biotime_id, statement_serial, national_id}
    -- FR-EMP-1. Hussam = 82308 internally = TB121 on the Attarat device;
    -- BioTime IDs 8–68 are a disjoint space. UNIQUE(kind, value, scope, period).

employment_contract(id, person_id, site_id, department_id, work_package_id NULL,
                    job_title_id, grade_id, attendance_type,   -- شهري|شفتات|يوميات|مقطوع
                    effective_from, effective_to,
                    pay_rate_kind, pay_rate,        -- monthly salary | daily | hourly
                    billing_title_id, billing_rate,  -- FR-BIL-1: billing title ≠ internal title
                    overtime_eligible bool DEFAULT true,        -- BR-21
                    pay_model_override_id NULL, tags[])
    -- FR-EMP-2: many concurrent contracts per person. Rates live HERE, never on the title
    -- («ممكن ميكانيكي يكون فيه أربعة ريتات»).

job_title(id, name_ar, name_en, is_billing_title)
grade(id, job_title_id, code)          -- LP welder 40/day vs HP 80
person_merge(surviving_person_id, merged_person_id, merged_at, actor_id, reason)
    -- FR-EMP-5: history moves, nothing is lost, the merged id keeps resolving.
```

#### 3.2.3 Rostering

```
shift_type(id, site_id NULL, code, name_ar, window_start time, window_end time,
           crosses_midnight bool, nominal_hours, handover_moment time NULL)
    -- FR-ROS-3a. Phosphate morning 06:00–18:00 handover 12:00 ⇒ boundary split 6+6.
    --            Phosphate evening 18:00–06:00 handover 18:00 (edge) ⇒ whole transfer.
    --            A site declaring 10:00 generates 4+8 with no code change.

cycle_definition(id, scope_id, code, cycle_length_days, boundary_day,
                 shift_sequence jsonb,     -- [{shift_type, days}], fixed or flipping
                 transition_day_rule)      -- FR-ROS-6b: double_shift | enforced_rest | split_at_handover (default)

roster_pattern(id, scope_site_id, scope_department_id NULL, code, name_ar,
               period_kind,               -- monthly slice | date range | yearly plan
               period_start, period_end,
               generated_from_cycle_id NULL, generator_version)
    -- BR-14: pattern identity = (name, site/department, month). Cross-file joins on a
    -- bare pattern name are invalid: M = 200 h at GAS but 168 h at Cementra/Maint (B1);
    -- KK = 31d/248h in May and 26d/208h in July at the SAME site (B2).

pattern_day(roster_pattern_id, date, day_kind, hours NOT NULL)
    day_kind ∈ {work, rest, public_holiday}
    -- A public_holiday day CARRIES ITS HOURS (the hours the pattern would have
    -- demanded). Those hours are excluded from المطلوب (§5.2.3) but INCLUDED in
    -- `roster_hours` for BR-6a (§5.5.2). The two are DIFFERENT QUANTITIES and v1.0
    -- used one word for both — the defect corrected in v1.1. See PRD-INV-22.

pattern_assignment(id, person_id, employment_contract_id, roster_pattern_id,
                   valid_from date, valid_to date, reason, flip_event_id NULL,
                   EXCLUDE USING gist (employment_contract_id WITH =,
                                       daterange(valid_from, valid_to) WITH &&))
    -- FR-ROS-3c: a DATED SEGMENT, never a (employee, month) field. This is the only
    -- model in which a mid-month flip for ONE employee is representable.

transition_day_override(id, employment_contract_id, date PRIMARY KEY-part,
                        hours NOT NULL, day_kind, rule_applied,
                        outgoing_pattern_id, incoming_pattern_id, flip_event_id,
                        UNIQUE (employment_contract_id, date))
    -- v1.1, FR-ROS-6b. WITHOUT THIS THE TRANSITION DAY IS UNREPRESENTABLE: the
    -- EXCLUDE constraint above gives the date to exactly ONE segment, and §5.2.3
    -- reads pattern_day from that one segment — so a split_at_handover day (6 outgoing
    -- + 6 incoming) silently loses the outgoing 6 h from المطلوب at every flip, and a
    -- double_shift day (18 h) belongs to no pattern at all. §5.2.3 reads this table
    -- FIRST and falls back to the segment. Written by the flip, never by hand.

flip_event(id, actor_id, authorised_role, decided_at, effective_from,
           scope, transition_day_rule_applied, reason,
           compensation_allowance_rule_id NULL)   -- FR-ROS-6a; NULL = off (FR-PAY-14 default)

special_month_adjustment(id, scope_ref, month, roster_pattern_id NULL,
                         adjust_kind,            -- explicit_hours | ratio
                         adjust_value,           -- e.g. 0.75 (Ramadan default, NOT a rule)
                         payroll_face, billing_face)     -- FR-ROS-5a: two independent faces

holiday_calendar(id, year, legal_entity_id)
holiday(id, calendar_id, date, name_ar, block_id, length_days)   -- BR-22: data, not a rule
client_holiday_recognition(commercial_contract_id, holiday_id, recognised bool, billing_treatment)

client_roster_declaration(id, commercial_contract_id, department_id, period,
                          declared_shift_code, declared_headcount, raw_source)
    -- BR-24. Maint's client declares 24/39 on 12×2 while payroll computes monthly 8h+OT.
    -- Both are correct: coverage commitment vs employment agreement. The gap is the margin.
```

**`required_hours` (المطلوب) appears in no table.** It is a computed projection (§5.2.3). Enforcement is **three mechanisms, not one** (v1.1 — the CI grep alone was too weak: a developer writing `target_hours` defeats it):

1. **No write path exists.** There is no `PUT`/`POST` on `/api/required-hours` and no service method that accepts it as an argument; the projection is refreshed only by its own refresh function. This is the load-bearing control.
2. **The refresh runs inside the payroll run's transaction**, not asynchronously beside it. §7.1's <2 s budget is for the *interactive* preview; a payroll run recomputes from `pattern_assignment` + `transition_day_override` within its own snapshot. A stale stored المطلوب can therefore never reach money.
3. **CI check** rejecting any column matching `required_hours|matloob|target_hours|mandatory_hours` outside the projection namespace — plus a review checklist item, since no pattern list is complete.

⚠ **One stored required-hours number survives by design:** `all_or_prorate.threshold_hours` in `rule.parameters` (§4.3). It is a *contractual threshold*, not a derived roster figure, and it is validated against the computed المطلوب at dry-run time with a warning on divergence.

#### 3.2.4 Attendance

```
import_batch(id, source_kind, source_file_key, device_id NULL, site_id,
             imported_by, imported_at, window_start, window_end,
             row_count, quarantined_count, status, checksum UNIQUE)
    -- Idempotent: re-importing the same file is a no-op. Files retained in object storage
    -- as evidence (AD-3). BioTime exports carry NO site identity — the import attaches it (FR-ATT-1).

punch_event(id, import_batch_id, device_serial, device_name, raw_badge,
            punched_at timestamptz, punch_state,     -- check_in | check_out
            work_code,                                -- FR-EMP-15 step 1: already in the export, unused today
            temperature, mask, data_source,
            person_id NULL, resolution_status,        -- resolved | quarantined | foreign_candidate
            foreign_evidence jsonb,                   -- what made us think so, verbatim
            NATURAL KEY (device_serial, raw_badge, punched_at, punch_state))
    -- FR-ATT-2 (FILO) also lands here, synthesised from first-in/last-out rows;
    -- night shifts arrive as two one-sided rows (212/213 observed) and are re-paired.
    -- resolution_status='foreign_candidate': other contractors on the client device (C9).
    -- v1.1 CORRECTION — 'foreign' was a TERMINAL state reached by matching a client
    -- department STRING, which (a) violates PRD-INV-8 in spirit and (b) meant a Tajwal
    -- employee whose department was typed differently left payroll SILENTLY, because
    -- 'foreign' is not 'quarantined' and PRD-INV-18's queue never fired on it.
    -- The string is now EVIDENCE, not a verdict: a foreign_candidate whose badge does
    -- NOT resolve to a person is quarantined into review_queue(foreign_candidate) and
    -- cleared in bulk per device+period; one whose badge DOES resolve to a live Tajwal
    -- person is ALWAYS resolved and raises `department_string_mismatch` instead.
    -- Cleared candidates are retained, never deleted (PRD-INV-10).

punch_pair(id, in_event_id NULL, out_event_id NULL, in_at, out_at NOT NULL, entry_date date,
           duration_seconds int NOT NULL,             -- EXACT. FR-ATT-14.
           pairing_method, origin, confidence, review_item_id NULL)
    -- PD-673 R1/R6: a punch_pair IS a complete IN→OUT segment: out_at and duration_seconds are
    -- NOT NULL (the event ids stay nullable — typed and repaired segments carry fewer events).
    -- An IN-only or OUT-only punch is evidence plus an incomplete-day queue item, never an
    -- open segment. origin ∈ device | device_repaired | supervisor_typed | roster_suggestion_accepted.
    -- BR-5: entry_date = date of the first entry punch, in Asia/Amman, across month end;
    -- PD-673 R1: later segments of a day follow the shift-grouping rule (study §16).
    -- Machine-validated at 99.6% (C3: ناجح 31-07 17:44 → 01-08 06:00 credits to 31 July).

attendance_record(id, person_id, employment_contract_id, site_id, department_id,
                  work_package_id NULL, entry_date date,
                  device_seconds int,                 -- Σ effective segments (PD-673 R3)
                  payable_seconds int,                -- after rounding + adjustments (FR-ATT-12)
                  source_flag,                        -- FR-ATT-11: آلي | يدوي | مقترح | مرحّل
                  billable bool, cost_charged_to_department_id,   -- FR-BIL-4
                  out_of_roster bool GENERATED,       -- v1.1, FR-ATT-6: no pattern_day of
                                                      -- kind=work covers this date for this
                                                      -- contract (rest day, PH, or unassigned)
                  status, current_station_id,
                  UNIQUE (person_id, employment_contract_id, entry_date))
    -- PD-673 R1/R3: an attendance-based day is one or more complete IN→OUT segments on the
    -- contract; `device_seconds` is the SUM of the effective segments and is never typed.
    -- PD-673 R4: no path creates or changes attendance TIMES from an hour total, and a typed
    -- zero is not attendance — absence, leave, rest, PH and exempt are day states (R10).
    -- FR-ATT-5: bound to four keys — employee, site, contract/title, entry date.
    -- Concurrency plausibility (FR-ATT-5, geographic adjacency) is evaluated against
    -- site.geo — see §5.4.5.

overtime_authorization(id, scope_kind, scope_ref, from_date, to_date,
                       hours_ceiling NUMERIC(10,2) NULL,
                       document_key NOT NULL,          -- object-storage key; the «مستند مساند»
                       reason_code_id, requested_by, authorised_by, authorised_at,
                       status, revoked_by, revoked_at)
    scope_kind ∈ {person_day, person_period, contract_period,
                  department_period, work_package}
    -- v1.1, FR-ATT-6 [C] — ABSENT FROM v1.0 ENTIRELY. "Out-of-roster attendance is not
    -- auto-counted; overtime is approved ONLY with an attached supporting document."
    -- Without it every overtime hour in the system is ungated. Corpus exposure at the
    -- observed rate: 2,586 h (Cementra) + 385.5 h (JPMC) in two months.
    -- document_key is NOT NULL BY SCHEMA: an authorisation without its document
    -- cannot exist. See PRD-INV-21 and §5.3.8.

attendance_adjustment(id, attendance_record_id, from_seconds, to_seconds,
                      reason_code_id, note, actor_id, at, kind)
    kind ∈ {grace, discretion, correction, repair}
    -- FR-ATT-14: grace is AUTOMATIC and rule-based (default 15 min, adds no hours);
    -- discretion is a PM's reasoned override under BR-16 with a configurable ceiling.
    -- The current practice conflates them; the system must not.
    -- PD-673 R8: an hour change that does not change what happened is an ADJUSTMENT —
    -- `discretion` (raise) or `approved_reduction` — on every origin, and `correction`
    -- is retired for new rows; a correction of what happened is a segment change.

review_queue_item(id, kind, severity, subject_ref, site_id, department_id,
                  detected_at, aged_since, due_at, escalates_to_role_id,
                  escalated_at, assigned_to, resolution, resolved_by, resolved_at)
    kind ∈ {unpaired_punch, orphan_out, over_20h_span, over_16h_person_day,
            over_24h_person_day, attribution_ambiguous, unknown_badge,
            foreign_candidate, department_string_mismatch,
            roster_mismatch, midnight_ph_choice, punch_state_breach,
            cross_statement_duplicate, unauthorised_overtime,
            geographic_implausibility, negative_rest_gap, advance_recovery}
    -- v1.1: due_at + escalation are SCHEMA, not process. A queue with aging and no due
    -- date is a queue nobody clears; §1.6's ≤3-working-day close has no other mechanism
    -- behind it. Ageing policy per kind lives in the rules engine (kind=queue_sla).
```

#### 3.2.5 Classification

```
day_classification(id, attendance_record_id, employment_contract_id, person_id,
                   entry_date, roster_hours, actual_hours,
                   basic_hours, overtime_hours, rest_day_hours, holiday_hours,
                   ph_allowance_hours,
                   authorised_overtime_hours, unauthorised_overtime_hours,  -- v1.1, FR-ATT-6
                   midnight_split_applied bool, midnight_split_source,      -- v1.1, BR-5a
                   rule_version_id, trace_id,
                   CHECK (basic + overtime + rest_day + holiday = actual_hours),
                   CHECK (authorised_overtime + unauthorised_overtime = overtime_hours))
    -- BR-1 + the continuity invariant as a DATABASE CHECK CONSTRAINT. Violations are
    -- impossible to persist, not merely warned about. §7-1 promotes it to a hard block;
    -- in the corpus it existed as a column and was the only witness to 1,185 JOD (AD-3).
    -- v1.1: overtime is SPLIT at classification time by FR-ATT-6 authorisation cover.
    -- Both halves are classified (so BR-1 holds and the hours stay visible); only the
    -- authorised half is priced at a premium. Unauthorised OT is a queue item, never a
    -- silent zero and never a silent payment. UNIQUE(attendance_record_id).
    -- midnight_split_source ∈ {overtime_first, basic_first} — WHICH BUCKET the PH hours
    -- are drawn from when a shift crosses into a holiday (§5.4.3). Recorded per record
    -- because it changes the money and v1.0 left it unstated.

person_day_classification(person_id, entry_date,
                          total_actual_hours, statutory_basic, statutory_overtime,
                          contract_count, contributing_contract_ids[],
                          trace_id)
    -- FR-EMP-16. عتويل: 248 + 248 = 496 h = 16 h/day for 31 days with ZERO overtime
    -- under per-contract measurement. Jordanian labour law bounds the PERSON's hours
    -- (Art. 57/59). Pay and bill per contract; retain this layer as the compliance view.
    -- Same single pass, and this is the figure a labour inspector asks for.
```

#### 3.2.6 Payroll & disbursement

```
pay_cycle(id, kind, legal_entity_id, period_start, period_end,
          end_mode,                    -- planned_editable | open_closed_by_decision (FR-PAY-16)
          status, opened_by, closed_by, work_package_ids[])
    kind ∈ {monthly, free_date}
    -- FR-PAY-16: a free-date cycle is first-class — declared start, editable-or-open end,
    -- its own population, pay model, advance batch, one settlement. NOT scoped to one client.

accounting_period(id, department_id, year_month, status, proposed_by, approved_by,
                  closed_at, reopened_count)
    -- BR-19(1): the accounting close is ALWAYS per calendar month, per department.
    -- A free-date cycle's half for that month closes with the month like any other input.
    -- Nothing waits; only disbursement waits for cycle end.

payroll_run(id, accounting_period_id, pay_cycle_id, version_kind, sequence,
            computed_at, computed_by, rule_snapshot_id, input_snapshot_id, frozen bool)
    version_kind ∈ {audit, post_audit, payment}     -- FR-PAY-9: three saved versions + diff
    -- «أخاف حدا يعدل وما أعرف» — the diff function is the answer to that sentence.

payslip(id, payroll_run_id, person_id, employment_contract_id,
        is_person_primary bool,           -- v1.1: carries the person-level deductions
        gross NUMERIC(18,4), deductions NUMERIC(18,4), net NUMERIC(18,4),
        trace_id)
    -- v1.1: net_payable REMOVED from payslip. TRUNC(net,2) is applied ONCE, on the
    -- `settlement` that aggregates this person's slips for the cycle (BR-13, PRD-INV-6).
    -- Truncating per slip and again per settlement is two truncations, and a free-date
    -- cycle's two monthly halves would have taken exactly that path.

    -- v1.1 — PERSON-LEVEL MONEY ON PER-CONTRACT SLIPS. This was undefined in v1.0 and
    -- the default behaviour was a DOUBLE DEDUCTION. Social security is ONE subscription
    -- per person (BR-9c) and the advance ledger is central (BR-12), but `payslip` is
    -- keyed per contract and two contracts in two departments produce two independently
    -- computed, independently closed runs — both of which would read the same
    -- ss_assessment and deduct 7.5 % (75.00 JOD on a 1,000 pot).
    -- THE RULE: person-level deductions (ss_employee, income_tax, advance_repayment,
    -- eos_accrual) post to EXACTLY ONE slip per person per month — the slip of
    -- person.primary_contract_id, or, if that contract is inactive this month, the
    -- earliest-starting active contract (deterministic, recorded in the trace).
    --   * PRD-INV-20 enforces the uniqueness.
    --   * A run whose primary slip is NOT in its own accounting period reserves the
    --     deduction and posts it when the primary period runs; the reservation is
    --     visible, so the deduction can never be silently lost either.
    --   * PRD-INV-12 (negative net) is evaluated on the PERSON's summed net across
    --     sibling slips, not on the primary slip alone — otherwise a man with 900 JOD
    --     on contract B is halted because contract A carries all his deductions.
    --   * FR-PAY-7's single «السلب» is the person-level assembly of sibling slips;
    --     §6.5 P-4 renders it with a per-contract breakdown.
    -- UNIQUE (payroll_run_id, employment_contract_id)

payslip_line(id, payslip_id, line_type, hour_class NULL, quantity, unit_rate,
             amount NUMERIC(18,4), rule_id, rule_version_id, trace_id, is_override,
             override_reason_code_id, override_actor_id)
    line_type ∈ {basic, rest_entitlement, holiday_allowance, overtime, rest_day_work,
                 holiday_work, allowance_general, allowance_personal, allowance_purpose,
                 bonus, leave_pay, difference_positive, difference_negative,
                 advance_repayment, penalty, ss_employee, ss_employer_display,
                 income_tax, eos_accrual, settlement_component, transfer_in, transfer_out}
    -- v1.1: `settlement` renamed to `settlement_component` here, because `settlement`
    -- is now an ENTITY (below). The A-6 lookup «فئات المخالصة» supplies its categories.
    -- FR-PAY-8: فروقات become TYPED categories, ± signed (−40 clawback observed;
    -- +21.75 = one month's SS refund; +12.083 = one M-day of a 290 salary).

rest_entitlement(payslip_id,
                 employed_days,          -- v1.1: calendar days the CONTRACT was live
                 calendar_days,          -- the month's days, retained for display
                 roster_hours,           -- PH-INCLUSIVE pattern hours over employed_days
                 gap_hours,
                 proration_kind, completion_ratio, entitled_hours,
                 CHECK (gap_hours >= 0),                    -- v1.1
                 CHECK (entitled_hours <= gap_hours))       -- v1.1
    -- BR-6a: gap_hours = MAX(0, 8 × employed_days − roster_hours); entitled = gap × ratio.
    -- The 248 cap becomes STRUCTURALLY UNBREAKABLE because the allowance is derived
    -- from the gap rather than added to it (BR-7).
    --
    -- v1.1 CORRECTS THREE DEFECTS in the v1.0 formula, each of which paid real money:
    --  (1) EMPLOYMENT-PERIOD SCOPING. v1.0 used the month's calendar_days with no
    --      employment bound, so a monthly employee hired on the 20th scored
    --      gap = 248 − 80 = 168 with ratio ≈ 1 ⇒ 600 ÷ 248 × 248 = 600.00 — a full
    --      month's salary for ten days' work. Mirror case for a mid-month leaver.
    --      employed_days = the days the contract was actually live in the month.
    --  (2) NEGATIVE GAP. Golden's 16 h guard runs المطلوب 256 in a 31-day month:
    --      8 × 31 − 256 = −8. v1.0 rejects a negative allowance when arguing against
    --      the person-level reading and then produces one from its own per-contract
    --      formula. MAX(0, ·) + CHECK, and a `negative_rest_gap` queue item so the
    --      configuration is looked at rather than silently clamped.
    --  (3) roster_hours IS PH-INCLUSIVE and is NOT المطلوب. See §5.5.2 and PRD-INV-22.

leave_type(id, code, name_ar, annual_entitlement_days, accrual_rule,
           carries_over bool, expires_with_contract_year bool,
           balance_cap_days, requires_document bool, direct_grant bool,
           counts_toward_rest_week bool)                    -- FR-FRI-12 default per type
leave_tier(leave_type_id, sequence, from_day, to_day, pay_percentage,
           condition_kind, condition_evidence_required bool)
    condition_kind ∈ {none, hospitalised, medical_committee, <extensible>}
    -- v1.1: tiers 2 and 3 of the statutory sick schedule are CONDITIONAL, not day
    -- ranges ("14 full IF hospitalised / 14 half BY medical committee"). v1.0's
    -- (from_day, to_day, pct) table could not express them, and §4.6's contiguity
    -- assertion then forced days 15–28 to be filled UNCONDITIONALLY at 100 % — paying
    -- a non-hospitalised employee full salary on sick day 20, up to 28 days per case.
    -- Contiguity is now asserted per condition_kind, not across the whole table.
leave_accrual_window(leave_type_id, window_kind)
    window_kind ∈ {per_contract_year, per_request, lifetime}
    -- v1.1: over WHAT does from_day accumulate? Unstated in v1.0, and `per_request`
    -- lets an employee reset to tier 1 indefinitely. Ships as per_contract_year
    -- [D, DD-15 — confirm with counsel].
leave_balance(person_id, leave_type_id, as_of, opening_days, accrued, taken, adjusted, available)
leave_request(id, person_id, employment_contract_id, leave_type_id, from_date, to_date,
              days, status, document_key, approved_by, capped_at_balance bool)
    -- BR-10a: balance in DAYS. One leave day = the roster hours of the day actually taken.
    -- BR-10b: pay = roster_hours × basic_hourly_rate × tier_pct. One formula, every site.

advance(id, person_id, requested_amount, approved_amount, voucher_no NOT NULL,
        pay_cycle_id, channel, disbursed_at, installment_plan_id NULL,
        recovery_status, recovery_opened_at)          -- v1.1, FR-PAY-10 / case H2
    recovery_status ∈ {none, in_recovery, written_off, recovered}
advance_installment(advance_id, sequence, due_period, amount, posted_payslip_line_id NULL)
    -- BR-12: balance = total − POSTED repayments, never future-scheduled ones
    -- (Tadamon's 2,650 "remaining" mirage, H6). Every voucher carries the person key (H4).
advance_recovery(id, advance_id, opened_at, opened_by, last_known_contact,
                 stage, next_action_due, actor_id, outcome, written_off_by,
                 write_off_reason_code_id, write_off_approved_by)
    stage ∈ {detected, contacted, deduction_scheduled, escalated, legal, closed}
    -- v1.1 — case H2 (السبايله): an advance holder absent from EVERY pay cycle. v1.0
    -- named "a recovery workflow" twice and gave it no states, no actor, no aging and
    -- no write-off path — for the one case where money has left the company and no
    -- payroll row exists to reclaim it from. Detection is automatic (an open advance
    -- with no payslip for N periods, N configurable); write-off needs top permission,
    -- a reason code and a second approver, and posts to the exceptions ledger.

ss_assessment(person_id, year_month, employment_types[],
              aggregated_days,                -- v1.1: COUNT(DISTINCT entry_date)
              contributing_contract_ids[], contributing_statement_ids[],
              covered bool, coverage_basis, pot NUMERIC(18,4),
              employee_share, employer_share,
              posting_payslip_id,             -- v1.1: WHICH slip carries the deduction
              override_id NULL, trace_id)
    -- BR-9b: days aggregated across EVERY site, statement and cycle in the calendar month
    -- BEFORE any threshold. Not configurable off. Resolves G2's "five deducted, six not".
    -- v1.1 CORRECTION: aggregated_days is COUNT(DISTINCT (person_id, entry_date)), NOT a
    -- SUM of per-contract day counts. v1.0's pseudocode summed, so a man on two
    -- concurrent contracts scored 62 days in a 31-day month — and, the case that
    -- actually costs: a man working 8 REAL days on two contracts scored 16 and crossed
    -- the statutory threshold he does not meet. §5.5.9 already claimed the system
    -- "prevents double-counting a day"; v1.1 makes the code agree with the claim.

settlement(id, pay_cycle_id, person_id, legal_entity_id, period_ref,
           payslip_ids[],                     -- ALL of this person's slips being paid together:
                                              -- the per-month halves of a free-date cycle AND
                                              -- the sibling slips of concurrent contracts
           gross NUMERIC(18,4), deductions NUMERIC(18,4), net NUMERIC(18,4),
           net_payable NUMERIC(18,2),         -- TRUNC applied ONCE, here and nowhere else
           settled_at, settled_by, work_package_ids[],
           UNIQUE (pay_cycle_id, person_id, period_ref))
    -- v1.1, FR-PAY-16 / BR-19 / FR-EMP-16. "One settlement" was unrepresentable in v1.0:
    -- a free-date cycle closes as per-calendar-month halves (accounting_period is monthly)
    -- producing two payslips, while payment_instruction was 1:1 with a payslip. There
    -- was no key for the single settlement the shutdown actually paid — and TRUNC(net,2)
    -- would have applied twice instead of once.
    -- It aggregates across CONTRACTS as well as across halves, so the multi-contract
    -- person receives ONE payment instruction and PRD-INV-12's "summed net across
    -- sibling slips" has an entity to sum on. A single-contract monthly cycle produces
    -- a settlement holding exactly one payslip, so the path is uniform.

payment_instruction(id, settlement_id, person_id, channel, status,
                    amount NUMERIC(18,2), channel_data jsonb,
                    held_by, held_at, held_reason_code_id,
                    released_by, released_at, suspense_balance_id)
    channel ∈ {bank, cash, exchange_house_علاونة, wallet_محفظة}
    status  ∈ {normal, موقف, موقف_للمخالصة, تمت_المخالصة, transferred_على_راتبه}
    -- FR-PAY-17: channel and status are SEPARATE FIELDS (today one column holds
    -- 12 bank spellings alongside both statuses). A «موقف» net is computed, EXCLUDED
    -- from the payment file, and parked in a visible suspense balance.
    -- Segregation of duties: held_by ≠ released_by, enforced.
    -- v1.1: keyed on settlement, not payslip — see above.

internal_transfer(id, person_id, from_ref, to_ref, kind, hours, amount,
                  source_attendance_record_ids[], target_payslip_id,
                  decided_by, decided_at, reason)
    kind ∈ {نقل_department_hours, على_راتبه_cycle_to_monthly}
    -- v1.1, IR-8 + §7-9 + BR-18. The requirement is explicit that «نقل» must be modelled
    -- as an EXPLICIT TRANSFER TRANSACTION that MOVES rather than copies; v1.0 mentioned
    -- it twice in passing and gave it no entity, while «على راتبه» got a full one.
    -- The transfer is the only way hours or an amount leave one payroll object for
    -- another: the source is marked transferred with a payable of zero and stays
    -- VISIBLE, the target receives a typed line, and PRD-INV-4's duplicate detector
    -- reads this table to distinguish a legitimate move from a double payment.

suspense_balance(person_id, amount, opened_at, reason, cleared_at)
bank(id, name_ar, name_en, swift)   -- §7-7: a LOOKUP, never free text
```

#### 3.2.7 Billing

```
billing_line(id, source_kind, attendance_record_id NULL, work_package_id,
             commercial_contract_id, billing_title_id, grade_id, hour_class,
             classification_source,                    -- v1.1
             quantity, unit_rate, amount, billable bool, invoice_id NULL,
             adjusts_billing_line_id NULL, credit_note_id NULL)   -- v1.1
    hour_class ∈ {regular, overtime, overtime_holiday, rest_pay, holiday_unworked, non_labor}
    classification_source ∈ {day_classification, billing_rule_set}
    -- v1.1 — THE ONE DECLARED EXCEPTION TO "ONE RECORD, TWO PRICES". For every client
    -- but AMCO, hour_class is derived from day_classification (BR-15, AD-6) and
    -- classification_source = 'day_classification'. AMCO's contract prices overtime by
    -- CHECK-OUT TIME (19:00 ⇒ 2 h, 20:00 ⇒ 3 h) and treats ALL Friday hours as
    -- OT-Holiday — neither is derivable from the roster. For AMCO the hour_class comes
    -- from a billing-side rule set reading punch times directly, and
    -- classification_source = 'billing_rule_set'. This must be stated in the schema:
    -- v1.0 said AMCO "must be modelled as a billing-side rule set" and then supplied no
    -- template and no marker, so a developer would wire AMCO through day_classification
    -- and ship wrong invoices with PRD-INV-1 still green. See §4.3 `billing_ot` and §5.7.3.

non_labor_item(id, commercial_contract_id, kind, description, uom, unit_rate)
    -- FR-BIL-2: materials, consumables, rented tools, crane, dump truck, scaffolding, refractories
invoice(id, commercial_contract_id, work_package_id NULL, period, template_id,
        status, issued_at, issued_by, number, total, tax, currency,
        superseded_by_invoice_id NULL)
    status ∈ {draft, issued, credited, superseded, cancelled}
invoice_line(invoice_id, billing_title_id, hour_class, quantity, unit_rate, amount)
    -- FR-BIL-1: aggregated BY TITLE, no names.

credit_note(id, invoice_id, number, reason_code_id, note, issued_at, issued_by,
            total, tax, currency, approved_by)
credit_note_line(credit_note_id, billing_title_id, hour_class, quantity, unit_rate, amount)
    -- v1.1 — THE CORRECTION PATH THAT DID NOT EXIST. Attendance is re-openable by
    -- design (FR-ROS-6 re-opens approved days at EVERY roster flip; FR-PAY-8 فروقات
    -- correct payroll after close), and v1.0 gave billing no equivalent: `invoice_id`
    -- was a plain nullable FK, there was no credit note, no revision, no reversal line,
    -- and no invariant protecting invoiced revenue. The system's most-exercised
    -- correction workflow had an undefined effect on issued revenue.
    -- THE RULE (PRD-INV-19): once `invoice.status = issued`, its billing_lines are
    -- IMMUTABLE. A later correction never edits them — it posts a NEW dated
    -- billing_line carrying `adjusts_billing_line_id`, which lands either on a credit
    -- note against the issued invoice or on the next period's invoice, per the
    -- commercial contract's `correction_policy`. Both paths are visible in profitability
    -- against the period the WORK belongs to, not the period the paperwork moved in.
profitability_snapshot(scope_ref, period, revenue, labour_cost, non_labour_cost,
                       special_month_gap, roster_variance, margin)
    -- FR-ROS-5a(d): the payroll-face/billing-face gap posts as its OWN line.
    -- BR-24: the client-roster/employee-roster variance is a profitability instrument.
```

#### 3.2.8 Rules & governance

> **تاريخ القرار:** attendance chain completion gates close/payment progression and billing (PD-650…PD-658); audit/post-audit runs and previews remain available.

```
rule_set(id, name, status, effective_from, effective_to, version, created_by,
         superseded_by, activated_at, dry_run_report_id)
    -- AD-2 / §9.4 guardrail 2: versioned and effective-dated, NEVER edited in place.

rule(id, rule_set_id, kind, targeting jsonb, priority int,
     template_id, parameters jsonb, scope_level, notes)
    kind ∈ {pay_model, rest_proration, ph_multiplier, rest_day_multiplier,
            holiday_allowance, ot_rule, ot_authorization, rounding,
            allowance_proration, ss_policy, ss_allocation, leave_policy,
            qualifying_day, grace_policy, transition_day, midnight_ph_default,
            billing_recognition, billing_ot, fingerprint_exempt_policy,
            queue_sla, correction_policy, …}
    -- Layer 1 targeting (closed attribute set + tags), Layer 2 priority, Layer 3 template.
    -- v1.1 ADDS SIX KINDS that v1.0 had as hard-coded values or as columns. The
    -- completeness check (§4.6) iterates over KINDS — so a parameter that is not a kind
    -- is invisible to it, which is how each of these escaped:
    --   rest_day_multiplier      — requirements §9.1 lists it as a per-site/per-person
    --                              parameter and case D5 shows طه حسن and عبد العظيم with
    --                              rest hand-changed to ×1.5. v1.0 had ph_multiplier and
    --                              NO rest-day counterpart, and §5.4.2 printed the matrix
    --                              as fixed values.
    --   holiday_allowance        — §5.5.3's "8 h × ph_days" was a constant. See §5.5.3.
    --   ot_authorization         — FR-ATT-6 (§5.3.8).
    --   ss_allocation            — which slip carries the person-level deduction.
    --   billing_ot               — AMCO's check-out-time rule (§5.7.3).
    --   fingerprint_exempt_policy— FR-EMP-11 is a CATEGORY, not a boolean: fixed salary,
    --                              NO overtime, NO rest entitlement, allowances allowed,
    --                              suggested hours for documentation only. v1.0 stored
    --                              `fingerprint_exempt bool` on `person` and gave the
    --                              category none of its four stated pay properties.
    --                              The column stays as the TARGETING attribute; the
    --                              behaviour is this rule.

rule_template(id, kind, code, parameter_schema jsonb, implementation_key,
              template_version int, supersedes_template_id NULL,
              compatible_with_snapshots_from date)
    -- Layer 3 is an ENUMERATED template, never a free formula. Verification proved
    -- "daily-wage" has SIX implementations, not unlimited ones — the space is small
    -- and enumerable, so (day_divisor, rate_source, ot_rule) covers all six and their successors.
    -- v1.1 — TEMPLATE VERSIONING. Guardrail 2 and PRD-INV-15 forbid editing an activated
    -- rule set, and AD-2 requires that re-running May 2026 in 2030 still resolve May's
    -- rules. So what happens when a vendor release changes a template's parameter_schema?
    -- v1.0 had no answer: activated sets could neither be backfilled nor left alone.
    -- THE RULE: templates are versioned and never mutated. A new template version is a
    -- NEW row; activated rule sets keep pointing at the version they were activated
    -- against, and that version's implementation is retained for as long as any snapshot
    -- references it. Removing a template version requires proving no live snapshot
    -- resolves to it — a migration gate, checked in CI.

tag(id, code, name_ar, applies_to)          -- person | contract | record | department
resolution_trace(id, subject_ref, produced_value, steps jsonb, computed_at)
    -- §4.5. Not logging: a first-class, queryable, retained structure.

override(id, subject_ref, computed_value, applied_value, reason_code_id, note,
         actor_id, at, approved_by NULL, rule_id NULL)
    -- BR-16 (the Kayed rule). Every deviation is reproducible in reports.

reason_code(id, domain, code, name_ar, requires_note, requires_approval)
audit_event(id, at, actor_id, actor_role, entity_type, entity_id, action,
            before jsonb, after jsonb, reason, ip, station)
    -- Append-only. No UPDATE, no DELETE grant on this table for the application role.

approval_chain(id, legal_entity_id, client_id, name_ar, valid_from, valid_to NULL,
               created_by, created_at)
    -- One ordered, dated chain at a scope: client (the default), site or department
    -- (PD-720). Attendance resolves the most specific chain valid on the sheet date via
    -- attendance_effective_chain_id(); a more specific chain replaces the inherited one.
    -- Versions of one scope never overlap. An in-flight instance pins its chain version;
    -- ending or archiving a chain never moves it.
approval_station(id, chain_id, sequence, role_id, station_kind, is_external,
                 required, allows_dual, rotating, turnaround_sla_hours,
                 escalates_to_role_id)
    -- Includes the preparer station. `required` controls allowed forward skips; the
    -- sender selects one allowed destination. Every attendance station holds the sheet.
approval_instance(id, daily_sheet_id, chain_id, cycle, state, current_station_id,
                   current_station_since, submitted_fingerprint, approved_fingerprint,
                   started_by, started_at, completed_at)
    -- One pinned-chain instance per daily sheet and cycle. state ∈ {at_station,
    -- returned, completed, superseded}.
approval_instance_step(instance_id, ordinal, station_id, group_id, entered_at,
                       entered_by_action_id, popped_at NULL, popped_by_action_id NULL)
    -- Append-only actual path; rejection pops the active group and appends a return
    -- group. A carried approval records each configured station satisfied in one group.
approval_action(id, legal_entity_id, subject_kind, subject_ref, instance_id NULL,
                station_id NULL, group_id NULL, actor_id, acting_for_user_id NULL,
                delegation_id NULL, decision, reason_code_id NULL, note, at,
                batch_id NULL, carried bool)
    -- Daily-sheet actions include approve, reject and submit; every rejection has a
    -- reason. Other workflow subjects may use this shared ledger without an instance.
approval_sheet_snapshot(instance_id, action_id, fingerprint, rows, captured_at)
    -- Immutable content snapshot and fingerprint at each hand-over and completion.
approval_instance_event(id, instance_id, cycle, event_type, actor_id NULL, source,
                        reason_code_id NULL, details, created_at)
    -- Append-only change/reconciliation/invalidation evidence, including per-worker diffs.
approval_batch(id, station_id, actor_id, at, scope_ref, subject_count,
               excluded_flagged_count, filter jsonb, reason, view_receipt_id NULL)
    -- An optional common-route batch writes per-sheet actions and paths in one
    -- transaction; it never replaces per-sheet workflow evidence.
```

#### 3.2.9 Identity & access (IAM)

v1.0 had **no user, role, scope or external-user entity anywhere in §3.2 and no IAM module in §2.3**, while P0 delivered "auth + RBAC skeleton", A-13 was a screen, and §7.3 made separate identity realms and field-level visibility first-class. The entity was simply missing. It is a kernel module (§2.3), depended on by every other.

```
user_account(id, realm, login, display_name, person_id NULL, client_id NULL,
             status, mfa_enrolled, last_login_at,
             created_by, deactivated_by, deactivated_at, deactivation_reason)
    realm  ∈ {staff, external}          -- SEPARATE REALMS, §7.3. A staff scope cannot
                                        -- be granted to an external identity by any
                                        -- configuration path; the check is on realm,
                                        -- not on role membership.
    status ∈ {invited, active, suspended, deactivated}

role(id, code, name_ar, realm, is_system)
    -- the eight base roles of §5.8, extensible

permission(id, code, module, action, is_sensitive)
role_permission(role_id, permission_id)

user_role(user_account_id, role_id, granted_by, granted_at, valid_from, valid_to)
    -- DATED. A role grant expires; it is not revoked by memory.

data_scope(id, user_account_id, scope_kind, scope_ref, valid_from, valid_to)
    scope_kind ∈ {client, site, department, work_package}
    -- Applied as a MANDATORY predicate on every query in the operations and money
    -- modules — server-side, not a UI filter.

field_visibility(role_id, entity, field, visibility)
    visibility ∈ {visible, masked, hidden}
    -- §7.3: salary, ss_registered_wage, national_id and bank coordinates are each
    -- independently maskable. Enforced by projection filtering server-side.

delegation(id, from_user_id, to_user_id, scope_ref, station_id NULL,
           from_date, to_date, reason, created_by)
    -- v1.1 — "rotating and dual approvers" is a stated requirement (FR-WFL-2) and v1.0
    -- gave it no mechanism. A delegation is dated, scoped, logged, and appears on the
    -- approval action so the record shows who acted FOR whom.

external_user_link(user_account_id, client_id, contact_email, verified_at,
                   reverify_due_at, sponsor_contact, offboarded_at, offboarded_reason)
    -- v1.1 — CLIENT-REP LIFECYCLE. A client rep is an employee of the CLIENT, not of
    -- Tajwal, so nothing in Tajwal's HR events ever deactivates them: an ex-employee of
    -- Phosphate would keep approving sheets indefinitely. Therefore: every external
    -- account carries a re-verification date (default 90 days, configurable per
    -- contract), lapses to `suspended` if not re-verified, and can be offboarded by the
    -- client's own delegated admin as well as by Tajwal. Commercial-contract expiry
    -- cascades to suspension of its external accounts.
```

### 3.3 Structural invariants

These are the difference between a system that *has* rules and a system that *cannot* break them. Each is enforced at the lowest possible level — schema first, then application, then test. **None of them is configurable.**

| ID | Invariant | Enforced by | Source |
|---|---|---|---|
| **PRD-INV-1** | `basic + overtime + rest_day + holiday = actual_hours` for every classified day | `CHECK` constraint on `day_classification` | `BR-1`, §7-1 |
| **PRD-INV-2** | المطلوب is never persisted | **(1)** no write path exists — no `PUT`/`POST` on the projection, no service method taking it as an argument; **(2)** the projection refreshes *inside* the payroll run's transaction, so a stale value cannot reach money; **(3)** CI check rejecting `required_hours\|matloob\|target_hours\|mandatory_hours` outside the projection namespace + schema review. *(v1.1: the grep alone was defeated by any synonym.)* | `FR-ROS-3b` — *the failure that ended the previous vendor's engagement* |
| **PRD-INV-3** | No two pattern assignments overlap for one contract | `EXCLUDE USING gist` on `(contract, daterange)`; the transition day is carried by `transition_day_override`, which §5.2.3 reads *before* the segment | `FR-ROS-3c`, `FR-ROS-6b` |
| **PRD-INV-4** | **The same work is never paid twice.** A given `attendance_record` produces at most one payable line, and a given person-day is never paid on two *different* records that describe the same hours | `UNIQUE(attendance_record_id)` on derived payable lines; a cross-statement/cross-cycle duplicate **detector** into the review queue, which consults `internal_transfer` to distinguish a legitimate «نقل» move from a double payment | §7-9, `FR-PAY-13`, `IR-8` |
| **PRD-INV-5** | No IEEE-754 float touches money or hours | Durations are `int` seconds; money is `NUMERIC(18,4)`; a `Money`/`Hours` value type with a lint rule banning bare arithmetic operators on them | AD-5 |
| **PRD-INV-6** | **Nothing rounds; everything truncates, at two declared points only** — a `payslip_line` truncates to its `NUMERIC(18,4)` scale, and `settlement.net_payable = TRUNC(net, 2)`. There is no third | One truncation function, called from exactly two places; a lint rule bans `round`/`toFixed` on `Money`; unit-tested against the 7 corpus files | `BR-13`, `FR-PAY-6` |
| **PRD-INV-7** | **Absence = no record + a day state**, so it has exactly one representation and a zero can never satisfy a count threshold | **No record expresses absence, leave, rest, PH or exempt — no typed zero is attendance (PD-673 R10)**; count predicates read the record's existence and the day's `day_kind`, never a typed numeric value; a record whose payable an adjustment reduces to 0 is a reduced day, not absence | §7-4, case `G4` (**−59.62 JOD**) |
| **PRD-INV-8** | No join is keyed on a name, anywhere — **and no free-text string ever produces a terminal verdict about a person** | Code review + a static check on query text; every join uses `person_id`. The client-department string that identifies foreign contractors is **evidence into a queue**, never a status: a badge that resolves to a live person is always resolved (§3.2.4) | §7-5, case `A5`, case `C9` |
| **PRD-INV-9** | Aggregates are filter-proof and range-proof | Totals computed by the server from the full result set, never from a UI-visible page or a fixed cell range; every total states its row count | §7-6, case `L2` (**42,368 JOD hidden**) |
| **PRD-INV-10** | Nothing is hard-deleted | `DELETE` revoked for the application role on every business table; archival is a status | §4.11, AD-3 |
| **PRD-INV-11** | Every parameter resolves to a value; no parameter resolves to empty | Configuration completeness check (§4.6) at rule-set activation, blocking | `§9.4` guardrail 1 |
| **PRD-INV-12** | Net below zero is never persisted as a payment | Payroll run halts the affected payslip into a reasoned decision queue. **Evaluated on the person's summed net across sibling slips**, not per slip — otherwise the multi-contract person is halted merely because one slip carries all his person-level deductions (§3.2.6) | `BR-9e`, `FR-EMP-16` |
| **PRD-INV-13** | A held («موقف») amount never enters a payment file | Payment file generation reads `status = normal` only; held amounts post to `suspense_balance` | `FR-PAY-17(b)`, case `I3` |
| **PRD-INV-14** | Whoever applies a hold cannot lift it | `held_by ≠ released_by` constraint + permission split | `FR-PAY-17(d)` |
| **PRD-INV-15** | A rule version is never edited after activation | `UPDATE` blocked on activated `rule_set`; changes create a successor version | `§9.4` guardrail 2 |
| **PRD-INV-16** | **The premium *denominator* can never resolve above the basic denominator** — i.e. no pricing basis makes a premium hour cheaper than a basic hour *for the same rate source* | Configuration-time validation on the `(basic_denominator, premium_denominator)` pair | `BR-3`, case `D6` |
| **PRD-INV-17** | Every advance voucher carries a person key | `NOT NULL` + FK | §7-8, case `H4` (**780 JOD**) |
| **PRD-INV-18** | Unknown badges are quarantined, never dropped and never auto-created | `resolution_status='quarantined'` + review queue; a `foreign_candidate` that resolves to a live person is never terminal (see `INV-8`) | §7-13, case `C9` |
| **PRD-INV-19** | **An issued invoice's billing lines are immutable** | `UPDATE`/`DELETE` blocked on `billing_line` where `invoice.status = issued`; corrections post as new dated lines carrying `adjusts_billing_line_id`, onto a credit note or the next period | `FR-BIL-1`, `FR-ROS-6` *(new in v1.1)* |
| **PRD-INV-20** | **One social-security deduction per person per month, and one income-tax line** | A `person_month_deduction(person_id, year_month, line_type)` ledger with a `UNIQUE` key, written as the line posts. *(v1.1 note: this cannot be a constraint on `payslip_line` — that table has neither `person_id` nor `year_month`, and the duplicates it must stop live in **different** `payroll_run`s in different `accounting_period`s. A per-table `UNIQUE` would have looked like enforcement and been none.)* The posting slip is decided by `ss_allocation` and recorded on `ss_assessment.posting_payslip_id` | `BR-9c`, `FR-EMP-16` *(new in v1.1)* |
| **PRD-INV-21** | **No overtime hour is priced at a premium without an authorisation covering it, and no authorisation exists without its document** | `overtime_authorization.document_key NOT NULL`; `day_classification` splits authorised/unauthorised OT with a `CHECK`; the pay model prices only the authorised half; the remainder is a queue item | `FR-ATT-6` *(new in v1.1)* |
| **PRD-INV-22** | **`roster_hours` (PH-inclusive, for `BR-6a`) and `required_hours` (المطلوب, PH-exclusive) are distinct named quantities and are never substituted for each other** | Distinct types in the domain layer; the projection exposes both; a lint rule forbids assigning one to the other | `BR-4`, `BR-6a` *(new in v1.1 — the conflation cost 3.2 % of a salary per public holiday, §5.5.3)* |

> ⚠ **Two v1.1 corrections to this table, set out here rather than crammed into a cell.**
>
> **`PRD-INV-4` was stated as a *unique partial index on `(person_id, entry_date)` over payable records*, which makes the multi-contract person unrepresentable.** عتويل holds two concurrent 248-hour contracts (§5.4.4), `attendance_record` is correctly keyed `(person, contract, entry_date)` (§3.2.4), and §5.5.9 explicitly permits one person in several statements in one month. That index rejects the second row and takes half the design with it. The requirement was never "one contract per person-day"; it was "the same hours are not paid twice" — which is a per-record uniqueness **plus** a detector, not a per-person constraint. Note honestly that the detector half is *detective, not preventive* (§8.1).
>
> **`PRD-INV-16` was stated as a blanket "premium hourly rate ≥ basic hourly rate", which rejects the Shidiya / JPMC / GAS daily-wage configuration**: basic is `(hours ÷ 8) × 14` ⇒ 1.75 JOD/h while overtime is a negotiated **flat 1 JOD/h**. Those files are units inside the §8.2 parallel-run gate, which demands an empty bucket (d) — so the invariant as written made the document's own acceptance gate unpassable. The defect `BR-3` actually names is the *denominator* inversion (GAS: PH 1.754 against basic 1.859–2.014, drifting month to month with المطلوب and with no contractual event behind it). A flat negotiated OT rate below basic is a commercial term, not an Excel accident: it raises a **configuration warning requiring acknowledgement**, not a rejection. The GAS premium difference the narrowing *creates* is itself an expected delta in §8.2, row 10.

### 3.4 The temporal model

Three different kinds of time exist and are routinely confused; the system separates them explicitly.

| Kind | Meaning | Examples | Stored as |
|---|---|---|---|
| **Validity time** | When the fact was true in the business | contract effective dates, pattern assignment segments, department open/close, price lists, SS wage bounds | `valid_from`/`valid_to` or `daterange`, with exclusion constraints |
| **Decision time** | When the rule that governs was in force | rule set versions, statutory parameters | `rule_set.effective_from`, snapshotted per payroll run |
| **Transaction time** | When the system was told | audit events, import batches, punch ingestion | `timestamptz`, append-only |

**Recomputation law (AD-2):** a payroll run stores `rule_snapshot_id` and `input_snapshot_id`. Re-running May 2026 in 2027 resolves rules as of May 2026 and produces the same numbers, or the difference is itself a reportable event. This is what makes the three-version diff (`FR-PAY-9`) meaningful rather than decorative.

**Timezone:** all business dates are computed in `Asia/Amman`. The entry-day rule (`BR-5`) and the midnight/PH classification split (`BR-5a`) both depend on local midnight, so this is not a display concern.

### 3.5 Identity resolution

Four parallel ID chains exist per person (`FR-EMP-1`, case `A1`). Resolution order when a punch arrives:

```
resolve(device_serial, raw_badge, punched_at):
    site       := device_registry[device_serial].site         # BioTime exports carry NO site identity
    entry_date := provisional_entry_date(device_serial, raw_badge, punched_at)
                  # BR-5: the day of the FIRST entry punch of the shift, in Asia/Amman.
                  # For an out-punch this is the pending in-punch's date; if no in-punch
                  # is pending, it is the punch's own local date.
    candidate  := person_identifier WHERE kind IN (client_badge, biotime_id)
                                      AND value = raw_badge
                                      AND scope matches (device or site)
                                      AND entry_date ∈ [valid_from, valid_to)
    if exactly one  -> resolved
    if none         -> quarantine(unknown_badge)              # NEVER auto-create (§7-13)
    if many         -> quarantine(ambiguous_badge)            # a badge reused across periods
```

⚠ **v1.1 — validity is evaluated on `entry_date`, not on `punched_at`.** v1.0 tested `punched_at ∈ [valid_from, valid_to)`, which breaks in exactly the two places this system is built to survive: the **06:00 out-punch of a night shift** whose badge validity expires at midnight is quarantined, orphaning a legitimately paired shift; and a **badge reassigned at month start** attributes a whole month-crossing shift to its new holder. `BR-5` is unambiguous that the day is the entry day, and identity must follow the same clock as the money.

Badge numbers are assigned by whoever owns the device, so uniqueness holds only within `(kind, scope, period)` — never globally. Client-device files additionally contain **other contractors' staff** (case `C9`: Tejwal Housekeeping, TOPKEY, BMD…). The client-department string marks them `resolution_status='foreign_candidate'` — **evidence, not a verdict** (`PRD-INV-8`, §3.2.4): a candidate whose badge resolves to a live Tajwal person is resolved and raises `department_string_mismatch` instead of leaving payroll silently. Nothing is discarded either way.

---

## 4. The rules engine

This is the core module. §9.4 of `requirements.md` decided its shape; this section specifies its build.

### 4.1 Three layers, deliberately different in kind

The customer proposed an Azure-DevOps-style query builder. That model is exactly right for one layer and unsafe for the other two, because an ADO query is a **selector**: it answers "which items match?" and returns a set. Payroll must also *resolve* and *compute*.

| Layer | Mechanism | Data shape | Why not a query builder |
|---|---|---|---|
| **1 — Targeting** | Conditions + AND/OR + **tags**, over a *published, closed* attribute set: `site, department, contract_type, attendance_type, job_title, grade, nationality, tag, date_range` | `targeting jsonb`, compiled to SQL | — it *is* one, as proposed |
| **2 — Resolution** | Explicit `priority` / specificity; the resolver returns **exactly one** rule per kind | `priority int` + scope level | AND/OR carries no precedence; two matching rules (PH ×1.5 vs a category's ×1.25) yield non-determinism, and non-determinism in payroll means pay that changes between runs for no visible reason |
| **3 — Computation** | **Parameterised templates**: choose a pay model from an enumerated list, then fill its named parameters | `template_id` + `parameters jsonb` validated against `parameter_schema` | `salary ÷ (8 × calendar_days) × (basic + rest + holiday)` cannot be expressed in AND/OR at all — and the space is *enumerable*: "daily-wage" has six implementations, not unlimited ones |

### 4.2 Scope chain and resolution

```
system → client → commercial_contract → site → department → month → person → record
```

Resolution for a given `(rule_kind, subject, date)`:

1. Load the `rule_set` version active on `date` (decision time).
2. Evaluate every rule of that `kind` whose targeting matches the subject.
3. Order by `(scope_level DESC, priority DESC)`.
4. **Exactly one must remain after the ordering.** A tie on both scope level and priority is a *configuration defect*: the resolver **raises `AmbiguousRuleResolution` and halts the run**, naming both rules and the subject. It does **not** fall through to a `rule_id` tiebreak.
5. Emit a `resolution_trace` step recording: which rules matched, which won, on what scope, at what priority.

> ⚠ **v1.1 correction.** v1.0 ordered by `(scope_level DESC, priority DESC, rule_id)` and then asserted in the next line that a tie is "never resolved arbitrarily at run time". `rule_id` **is** arbitrary resolution — insertion order deciding pay — and the fall-through was reachable in practice, because §4.6's cohort enumeration could not see every targeting attribute (see §4.6). Two rules that tie must stop the run, not quietly pick the older one. A halt at run time is loud and rare; a silent tiebreak is quiet and permanent, and "pay that changes between runs for no visible reason" is the exact failure this layer exists to prevent.

Per-person overrides (`§9.2`) enter as rules at `scope_level = person`; per-record deviations enter as `override` records, not as rules — because a record-level deviation is a *decision*, and decisions carry reasons.

### 4.3 Computation template catalog

The enumerated Layer-3 templates. Each ships with a parameter schema, a reference implementation, and a golden-case test drawn from the corpus.

#### Pay models (`rule_kind = pay_model`)

| Template | Parameters | Formula | Corpus witness |
|---|---|---|---|
| `monthly` | — | `salary ÷ (8 × calendar_days) × (basic + rest_entitlement + holiday_allowance)` | `E1` Waleed 600 → 599, live-verified |
| `shifts` | `premium_denominator` (default = basic denominator, `BR-3`) | `basic × (salary ÷ المطلوب)`; premiums on the premium denominator | GAS, Phosphate |
| `daily_wage` | `day_divisor` ∈ {8,12,16} · `rate_source` ∈ {fixed_site_rate, ratio, personal_hourly, salary_div_days, rate_div_12, personal_flat_day} · `ot_rule` | `(basic ÷ day_divisor) × rate` + OT per rule | **all six observed variants** (§4.6): Shidiya/JPMC/GAS `(basic÷8)×14`, OT flat 1 JD/h · Cementra main `hours×18/16` · Cementra Other `hours × personal` · Golden `(basic÷12)×(salary÷27)`, OT on 290 · Shutdown `hours × rate ÷ 12` · Phosphate ≡ shifts |
| `lump_sum` (مقطوع) | `amount` · `year_end_bonus_discretionary` | fixed while service stands; punches are documentation only | `FR-EMP-4` |
| `all_or_prorate` | `threshold_hours` | full salary if `hours ≥ المطلوب`, else prorate | Tadamon |
| `flat_cycle` | `daily_rate` · `standard_day_hours` (default 12) | `hours × rate ÷ standard_day` — **no premiums**, but classification still runs (`BR-20`) | Shutdown, 456 rows |

`BR-20` is the non-obvious one: the shutdown engine pays without classifying, so an empty roster would make every one of 74,850 hours "rest-day work" and collapse `BR-1`. Giving the cycle a **declared standard day** keeps the invariant intact while the pay model simply declines to grant a premium — and yields, for the first time, the number of overtime hours Tajwal pays at plain rate. That figure is invisible today and directly useful in pricing.

#### Other template families

| Kind | Templates | Default | Reference |
|---|---|---|---|
| `rest_proration` | `weekly` (Sat–Thu, **weighted by available days**: `Σ_weeks worked ÷ Σ_weeks available`) · `monthly` (worked days ÷ pattern days) · `none` (ratio = 1). Parameters on `weekly`: **`min_qualifying_days`** (below which a week contributes 0) · `partial_week_handling` ∈ {`weighted`, `excluded`} | `weekly`, `min_qualifying_days = 0`, `weighted` — per site profile; **Cementra profile sets `min_qualifying_days = 3`** | `BR-6a`, `FR-FRI-2`, cases `E5`, `E8` |
| `ot_rule` | `multiplier` · `flat_per_hour` · `same_rate` · `manual_amount` · `none` | `multiplier 1.25` | §4.4 matrix, `BR-21` |
| `ot_authorization` | `required` (no premium without a covering `overtime_authorization`) · `required_above_threshold` (`threshold_hours_per_period`) · `not_required` (legacy, must be explicitly chosen and is reported) | **`required`** — the statutory/contractual position (`FR-ATT-6`) | `FR-ATT-6` *(new in v1.1)* |
| `ph_multiplier` | `multiplier` (person-resolvable, `BR-25`) | `1.5` | `BR-2` |
| `rest_day_multiplier` | `multiplier` (person-resolvable, same mechanism as `ph_multiplier`) | `1.5` monthly · `1.25` shifts · `1.0` daily-wage — **per attendance type in each site profile, not hard-coded** | requirements §9.1, case `D5` *(new in v1.1)* |
| `holiday_allowance` | `roster_hours_of_day` (the day's own pattern hours) · `fixed_hours_per_day` (legacy) · `none`. Parameters: `denial_cutoff` (`BR-22`) · `requires_continuity` | **`roster_hours_of_day`** — the only value that returns exactly `8 × calendar_days` under `BR-6a` on every pattern length (§5.5.3) | `BR-8`, `BR-22`, `FR-FRI-7` *(new in v1.1)* |
| `rounding` | `exact_minutes` (no rounding, integer-second precision) · `nearest_quarter` · `nearest_half` · `nearest_hour` — **symmetric only**. Parameter: **`applied_at`** ∈ {`per_day`, `per_month_total`} | `exact_minutes`; `per_day` is the `applied_at` schema default inside a rule. No rule means no rounding; other granularities require an explicit customer/site/profile policy | `FR-ATT-14`, PD-697, case `C7` |
| `grace_policy` | `lateness_grace_minutes` (adds no hours) · `discretion_ceiling_hours` · `first_day_back_allowance` | 15 min / 1.0 h / own reason code | `FR-ATT-14` |
| `qualifying_day` | `any_basic_hours` · `min_hours_threshold` | `any_basic_hours` (the formula practice — consistent across every file) | `FR-FRI-4` |
| `allowance_proration` | `pattern_days` denominator; `personal` = never prorated. Parameter: `rounding_dp` | pattern days, 2 dp | `BR-11` (⚠ denominator not evidenced — DD-14, §5.5.5) |
| `ss_policy` | `by_employment_type` (statutory) · `day_threshold` (legacy) | statutory: daily/hourly/piece ≥16 days; monthly-salaried always (first month 16+) | `BR-9a` |
| `ss_allocation` | `primary_contract` · `highest_pot_contract` · `earliest_active_contract` | `primary_contract`, falling back to `earliest_active_contract` | `BR-9c`, `PRD-INV-20` *(new in v1.1)* |
| `leave_policy` | tier table `(sequence, from_day, to_day, pct, condition_kind)` — **conditions are first-class, not day ranges**; `accrual_window` ∈ {`per_contract_year`, `per_request`, `lifetime`} | 14 full / 14 full **if hospitalised** / 14 half **by medical committee**; `per_contract_year` | `FR-PAY-15`, §17 |
| `transition_day` | `double_shift` · `enforced_rest` · `split_at_handover` — all three write a `transition_day_override` | `split_at_handover` | `FR-ROS-6b` |
| `midnight_ph` | `split_at_midnight` · `uniform_by_entry_day` — **plus a mandatory per-occurrence choice either way**. Parameter: **`bucket_source`** ∈ {`overtime_first`, `basic_first`} | `split_at_midnight`, **`overtime_first`** | `BR-5a` |
| `billing_recognition` | per holiday, per contract: recognised / not / special treatment | per commercial contract | `FR-FRI-11`, `FR-BIL-3` |
| `billing_ot` | `from_classification` (default — `hour_class` mirrors `day_classification`) · `by_checkout_time` (`standard_day_hours` · `checkout_bands[]` · `weekday_as_holiday[]`) | `from_classification`; **AMCO's contract sets `by_checkout_time`** | `FR-BIL-6`, `BR-15` *(new in v1.1)* |
| `fingerprint_exempt_policy` | `fixed_salary_no_premiums` (no OT, no rest entitlement, allowances allowed, hours documentary) · `standard` | `standard`; the exempt cohort is targeted by the `fingerprint_exempt` attribute. **Exempt is one dated per-contract predicate (PD-673 R9): flagged exempt AND `employment_contract.pay_rate_kind = 'monthly'` AND this policy resolving to `fixed_salary_no_premiums` on that date.** A flagged person on daily/hourly pay or a non-fixed policy is a configuration conflict — refused at write time and listed by the §4.6 data-quality check — and is billed from attendance | `FR-EMP-11` *(new in v1.1)* |
| `correction_policy` | `credit_note` · `next_period_adjustment` · `client_choice` | `next_period_adjustment` | `FR-BIL-1`, `PRD-INV-19` *(new in v1.1)* |
| `queue_sla` | per `review_queue_item.kind`: `due_after_hours` · `escalates_to_role` · `blocks_close` bool | 48 h, department head, `blocks_close = false` except `unauthorised_overtime` and `negative_rest_gap` | §1.6, §5.6 *(new in v1.1)* |

> **On `rest_proration.weekly` — v1.1 changes the weighting, and it is a money change.** v1.0 used an **unweighted mean of weekly ratios**, which gives a 2-day boundary week the same weight as a 6-day week. May 2026 begins on a Friday, so its Sat–Thu weeks are **[6, 6, 6, 6, 2]**: one absence costs `40 × (1/6) ÷ 5 = 1.33 h` in a full week but `40 × (1/2) ÷ 5 = 4 h` in the stub — **three times the deduction for the same event**, with no contractual difference behind it. Worse, May 1 2026 is a Friday standing alone in a week with **zero** available in-month days, so the unweighted form divides by zero and `n_weeks` is ambiguous (5 or 6) — in a month that supplies **six of the twelve parallel-run units**. Weighting by available days removes both: `Σ worked ÷ Σ available` over the weeks with at least one available day. The claim in §5.5.2 that abolishing cross-boundary weeks leaves the Attarat/Golden conflict "no surface to appear on" is only true under the weighted form; the unweighted form relocated the artifact inside the month rather than removing it.
>
> **On `rounding.applied_at` — a parameter v1.0 omitted.** For an explicitly configured rounding policy, "nearest quarter, symmetric" does not say *what* is rounded. Rounding each day and summing is not rounding the month's total: over 26 days the two differ by up to ±3.25 h. The schema defaults `applied_at` to `per_day` within a rounding rule; `exact_minutes` keeps punch-derived seconds exact, and an absent/disabled rule means no rounding. A configured `per_month_total` policy rounds the payroll month total while each attendance day stays exact.
>
> **On `midnight_ph.bucket_source` — likewise.** With `A = 14`, `R = 12`, and 6 hours falling calendar-wise inside the holiday, §5.4.1 has already produced basic 12 + OT 2. The holiday hours are the *last* hours worked — the same hours the overtime bucket claims. Drawing them from overtime first prices 2 h at the PH rate and 4 h moved out of basic; drawing them from basic first prices all 6 at the PH rate and leaves OT untouched. The difference is `hours × (ph_multiplier − ot_multiplier) × rate` at every 24/7 site on every public holiday. `overtime_first` ships as the default (it does not silently upgrade ordinary overtime into holiday premium), and the choice is surfaced with both computations at the mandatory per-occurrence confirmation.

### 4.4 The four guardrails

Not polish. Drop any one and unbounded configuration becomes a faster route to the same silently-wrong pay the Excel corpus produces today (`§15` risk).

| # | Guardrail | Implementation |
|---|---|---|
| **1** | **Every parameter ships with a value.** "Not a fixed rule" never means "empty field" — an empty parameter resolving to zero is precisely the −59.62 disease | `parameter_schema` marks every field required with a default; activation-time completeness check (§4.6); statutory items default to the legal value and record every override with author and reason |
| **2** | **Versioned, effective-dated, never edited in place** | `PRD-INV-15`; editing an active set forks a draft successor |
| **3** | **Dry run before activation** | Apply the draft version to the last closed month and show the **per-employee money difference** before commit. This is what turns configuration from a gamble into a decision. Blocking: a rule set cannot be activated without a dry-run report attached |
| **4** | **Site profiles** | Phosphate · Maint · Golden · Shutdown ship as four ready-made profiles. A new site is configured by picking the nearest and adjusting, not by filling forty fields from blank |

### 4.5 "Why this number" — the resolution trace

Mandatory, not a nicety (`§9.4`). For any computed amount, the trace answers: which rule matched, why it won, which parameters were used, and **which scope each was inherited from**.

```jsonc
// Monthly employee, salary 600, May 2026. May 2026 begins on a FRIDAY, so its
// Sat–Thu weeks are [6, 6, 6, 6, 2] = 26 available days ⇒ pattern 8h × 26 = 208
// roster hours. He missed one day: 25 days worked.
{
  "subject": { "payslip_line": 88213, "person": 4471, "period": "2026-05" },
  "produced_value": { "amount": "576.9230", "currency": "JOD" },   // exact 576.923076…,
                                                                    // TRUNCATED to the line's 4 dp
  "steps": [
    { "kind": "pay_model", "matched": ["r_monthly_default", "r_maint_monthly"],
      "won": "r_maint_monthly", "because": "scope=site(Maint) > scope=system",
      "template": "monthly", "rule_set_version": 7 },
    { "kind": "parameter", "name": "calendar_days", "value": 31,
      "from": "computed(period)" },
    { "kind": "parameter", "name": "employed_days", "value": 31,
      "from": "employment_contract#9912 live for the whole period" },
    { "kind": "parameter", "name": "salary", "value": "600.0000",
      "from": "employment_contract#9912 (effective 2026-01-01)" },
    { "kind": "input", "name": "basic_hours", "value": "200.0000",
      "from": "day_classification rollup (25 worked days × 8h)" },
    { "kind": "input", "name": "rest_entitlement", "value": "38.4615",
      "from": "BR-6a weekly proration: gap 40h × ratio 0.961538",
      "detail": { "employed_days": 31, "roster_hours": 208,
                  "roster_hours_note": "PH-inclusive pattern hours; NOT المطلوب (PRD-INV-22)",
                  "gap": "MAX(0, 8 × 31 − 208) = 40",
                  "proration": "weekly (Sat–Thu), weighted by available days",
                  "weeks": [ {"worked": 6, "available": 6}, {"worked": 6, "available": 6},
                             {"worked": 6, "available": 6}, {"worked": 6, "available": 6},
                             {"worked": 1, "available": 2} ],
                  "min_qualifying_days": 0,
                  "ratio": "Σworked ÷ Σavailable = 25 ÷ 26 = 0.961538" } },
    { "kind": "input", "name": "holiday_allowance", "value": "0.0000",
      "from": "BR-8 + FR-FRI-11: this contract's holiday calendar recognises no PH\n               inside the period. NOT an assertion that May 2026 has none." },
    { "kind": "input", "name": "authorised_overtime_hours", "value": "0.0000",
      "from": "FR-ATT-6: no out-of-roster hours this period" },
    { "kind": "formula", "expr": "600 ÷ (8 × 31) × (200 + 40 × 25/26 + 0)",
      "note": "computed at full precision from the RATIO, not from the displayed\n               38.4615 — displaying a truncated input and then multiplying it\n               would give 576.92298, a third number",
      "value": "576.9230" },
    { "kind": "rounding", "line_amount": "576.9230", "net_payable": "576.92",
      "note": "TWO truncations, both stated (v1.1): the line stores the exact\n               value TRUNCATED to its NUMERIC(18,4) scale; net_payable\n               truncates to 2 dp (PRD-INV-6). Neither ever rounds." },
    { "kind": "override", "applied": false }
  ]
}
```

> **v1.1 fixed three things in this example, and each was a real defect rather than a typo.**
> **(a)** v1.0 listed *five* Sat–Thu weeks of six available days = 30, in a month whose roster it simultaneously gave as 208 hours = 26 days. May 2026 has [6,6,6,6,2]. The document's single end-to-end worked example — the one artifact demonstrating goal `G1` — described a month that does not exist.
> **(b)** The ratio is now **weighted by available days**. Under v1.0's unweighted mean the same single absence produced **577.42** if it fell in a full week and **570.97** if it fell in the two-day stub — a 6.45 JOD swing decided by the calendar, not by the employee.
> **(c)** v1.0 printed `577.42`, a *rounding* of 577.4194, in a document whose `PRD-INV-6` says "cut, never rounded". v1.1 states **both** truncation points explicitly — the line truncates to its `NUMERIC(18,4)` scale (576.9230, not 576.9231) and `net_payable` truncates to 2 dp — because "TRUNC appears exactly once" was itself imprecise: storing a line at four decimals is already a truncation, and leaving it unstated is how a rounding creeps back in.

*Sanity checks the reader can run.* With perfect attendance the same employee scores `basic 208 + rest 40 + holiday 0 = 248 = 8 × 31`, and `600 ÷ 248 × 248 = 600.00` — the full contractual salary, exactly. That is `BR-7` in one line: **"completion to 248" is the algebraic condition for being paid in full**, not a discovered design.

And the weighted form has a second property worth stating, because it is the strongest argument that it is the right one: for a monthly employee on a plain 8-hour pattern it collapses to **`salary × worked_days ÷ available_days`**. Here `600 × 25 ÷ 26 = 576.923076…` — exactly the figure above. A man who worked 25 of 26 available days is paid 25/26 of his salary. No proration rule should need more defending than that, and the unweighted form does not have this property.

**Surfaced in the UI** as a "Why this number?" popover on every amount in the payslip, the grid, and the invoice — and included in the exceptions report. A forty-parameter engine without this is neither operable nor auditable.

### 4.6 Configuration completeness check

Runs at rule-set activation and blocks it. Proves that **every case has exactly one rule of each kind** — rejecting both gaps and overlaps *before* payroll runs.

**The cohort must be the resolver's own subject, not a convenient subset of it.** v1.0 enumerated `site × department × attendance_type × period` — but §4.1's targeting also ranges over `contract_type, job_title, grade, nationality, tag, date_range`, and §4.2 admits rules at `scope_level = person`, which are the *highest* scope and therefore always win. A check blind to those attributes validates a winner that is **not the run-time winner**, and that blindness is exactly what made §4.2's `rule_id` fall-through reachable. The two defects were one defect.

```
# COHORTS ARE DERIVED FROM THE DATA, NOT FROM A FIXED ATTRIBUTE LIST.
cohorts := SELECT DISTINCT (site, department, attendance_type, contract_type,
                            job_title, grade, nationality, tag_set, person_id)
           FROM live employment_contracts × active periods
           -- every attribute §4.1 can target on, projected from the actual population.
           -- person_id is included because person-scope rules exist and outrank all others.
           -- Equivalence-class reduction keeps this tractable: two contracts with the
           -- same targeting-attribute vector are ONE cohort. Corpus scale ≈ 10³ classes.

for each rule_kind:
    for each cohort:
        matches := rules of this kind whose targeting matches the cohort
        if |matches| = 0                                  -> ERROR  gap
        if |matches| > 1 and top two tie on (scope, prio) -> ERROR  ambiguous
                                                          #  (this is the SAME condition
                                                          #   §4.2 halts on at run time —
                                                          #   the check exists so it is
                                                          #   found at activation instead)
        for each parameter of the winner:
            if no value and no default                    -> ERROR  missing default
    additionally:
        # PRD-INV-16 / BR-3 — DENOMINATORS, not rates:
        assert premium_denominator <= basic_denominator for every resolved cohort
        warn  if a resolved premium hourly rate < basic hourly rate
              -> requires explicit acknowledgement, because a negotiated flat OT rate
                 below basic is a real commercial term (Shidiya/JPMC/GAS: basic 1.75,
                 OT flat 1.00) and rejecting it would make §8.2's own gate unpassable
        assert leave tiers are contiguous WITHIN each condition_kind and cover [1, max_days]
        assert leave_accrual_window is set for every leave_type
        assert every referenced price_list_item exists for every billing title in use
        assert every commercial_contract has a correction_policy          # PRD-INV-19
        assert every queue_item kind has a queue_sla                      # §5.6
        assert ss_allocation resolves to exactly one contract per multi-contract person
        assert every cohort with overtime_eligible=true resolves an ot_authorization rule
```

The check output is a report, not a boolean: each error names the cohort, the kind, and the rules involved, and links straight to the editor. **It is the deliverable that makes `PRD-INV-11` true**; without the cohort correction above it merely appeared to.

---

## 5. Functional design by module

### 5.0 The end-to-end pipeline

Everything below is a station on this line. Read it once and the module design follows.

```mermaid
flowchart LR
    A["punch / upload /<br/>suggested fill /<br/>manual entry"] --> B["clean &amp; pair<br/>(exact seconds)"]
    B --> C["attribute to<br/>(person, contract, entry day)"]
    C --> D["round at pay time<br/>+ adjustments"]
    D --> E["classify<br/>per contract"]
    E --> E2["classify<br/>per person-day<br/>(compliance)"]
    E --> F["approve<br/>(chain)"]
    F --> G["payroll<br/>compute"]
    F --> H["billing<br/>price"]
    G --> I["versions 1–3<br/>+ diff"]
    I --> J["close<br/>(dept × month)"]
    J --> K["payment file<br/>TRUNC(net,2)"]
    H --> L["invoice"]
    G --> M["profitability"]
    L --> M
```

Two properties of this line are load-bearing. **Classification happens once** and feeds payroll and billing as siblings (`BR-15`, AD-6). And **rounding happens at D, never at B** — exact device minutes are preserved because the records are potential court evidence (`FR-ATT-14`, AD-3).

---

### 5.1 Identity & contracts

**Covers:** `FR-EMP-1` … `FR-EMP-16`.

**Multi-contract is the normal case, not an edge case.** One person holds many concurrent contracts, each a full `(site, title+grade+effective date, pay rate, billing rate, attendance type)` tuple. The *linking screen* (§6.2) shows them together. The system rejects simultaneous attendance in two places and detects in/out overlap across contracts (`FR-EMP-2`) — but see the honest limit in §5.4.4.

**Punch → contract attribution (`FR-EMP-15`).** The decisive finding was that **no such mechanism exists today**: every multi-contract person in the corpus is at Cementra, which has no machine attendance at all, and what happens there is *declaration at statement-row level*, not attribution. So this had to be designed. The chain, ordered, each step individually switchable per site:

```
attribute(punch, person, date):
    1. work_code on the punch maps to a contract          # the BioTime export ALREADY carries
                                                          # a Work Code field — the capability
                                                          # exists in the hardware and is unused
    2. exactly one active contract whose roster window contains the punch time
                                                          # عطوه's real case: two departments
                                                          # literally named «سلامة عامة صباحي»
                                                          # and «سلامة عامة مسائي»
    3. exactly one contract active that day               # the overwhelming majority
    4. -> review_queue(attribution_ambiguous)             # supervisor classifies.
                                                          # Configurable fallback (e.g. first N
                                                          # hours to the primary contract) is
                                                          # OFFERED in the queue, never applied silently.
```

Step 4 is a queue, never a default. Because the chain absorbs all four candidate answers, the engine is frozen without waiting on the customer.

**Merge (`FR-EMP-5`).** Duplicate accounts merge by moving all history to the surviving master job number — attendance, classifications, payslips, advances, leave, identifiers, audit — without losing an hour. The merged ID remains resolvable forever (a redirect row), because external references (client badges, old vouchers) will keep arriving. ≥5 deliberate duplicates exist in Cementra alone, plus 4 spelling-variant ghost rows in the shutdown (case `A6`).

**Lookups (`FR-EMP-6`).** Departments, nationalities, contract types, job titles, grades, banks, reason codes, leave types, allowance types, settlement categories, non-labor item kinds — all managed from their own screens, all effective-dated where rates attach. Titles carry grades with different rates (LP welder 40/day, HP 80) and effective-dated changes («تم تحويل مسماه إلى فني سقايل من 29-4»).

**Field onboarding (`FR-EMP-8`).** Site engineer photographs documents → temporary file (draft person) → HR approval promotes it. Manual entry with OCR assist on the document images; Civil Status API integration behind a feature flag if the Abu Ghazi track materializes. Draft persons cannot hold contracts or receive payments.

**Structured dates (`FR-EMP-13`).** Hire and transfer dates are typed columns. Today they live *inside name strings* — Tadamon's SITE sheet has «رجب عبد الحميد سليمان\ 10-6-2026». This is also the `FR-MIG-2` dependency: without `hire_date`, end-of-service silently returns zero for every existing employee.

**No trainee entity (`FR-EMP-14`).** «تدريب التعبئة» is a job title on an ordinary contract. Every observed peculiarity is explained by rules confirmed elsewhere (no SS ⇐ `BR-9a` first-month rule; no allowances ⇐ proration over one day ≈ 0; no Eid allowance ⇐ the discontinuity forfeiture). Do not build one.

**The fingerprint-exempt category is a rule, not a flag (`FR-EMP-11`)** *(v1.1)*. The requirement gives this cohort four pay properties — fixed full salary, **no overtime**, **no rest entitlement**, allowances and bonuses permitted, and suggested hours kept for documentation only. v1.0 carried `person.fingerprint_exempt bool` and a field on screen E-2, and stopped there: no targeting rule, no template, no classification behaviour. A column alone gives the category none of its four properties, and under this engine's own doctrine a pay behaviour that is not a rule is invisible to the completeness check and unreachable by the trace. The boolean therefore remains as a **targeting attribute**, and the behaviour lives in `fingerprint_exempt_policy` (§4.3). **PD-673 R9 makes "exempt" a dated, per-contract predicate, not the flag:** flagged exempt **and** `pay_rate_kind = 'monthly'` **and** `fingerprint_exempt_policy` resolved to `fixed_salary_no_premiums` on that date. A passing contract has no segment requirement — nothing is created to compensate a missing punch and missing punches raise no incomplete exception (PD-673) — while punches they do make are stored and shown as evidence. **Billing follows the commercial contract's terms; attendance is optional evidence (PD-673 R13, OD-1)** — a monthly price bills `lump_sum`, a person-level monthly price a `fixed_staff` line, an hourly price a `roster_required` line from المطلوب × the hourly rate — and never `actual_attendance`. A flagged person whose contract fails the predicate is a configuration conflict, attendance-based until corrected, refused at write time and listed by the data-quality check (PD-673 R9).

---

### 5.2 Rostering & the المطلوب engine

**Covers:** `FR-ROS-1` … `FR-ROS-9`, `BR-4`, `BR-14`, `BR-17`.

This module killed the previous vendor. The failure was **not** the 6-hour transition days — it was storing المطلوب as a number when a single Phosphate pattern ranges **168–204 across one year** (A1: 168 Jan/Feb/Jun/Jul/Dec, 174 Nov, 186 Aug, 192 Apr/Sep, 198 Mar/May, 204 Oct). Any regression toward a stored required-hours field reopens the same wound (`PRD-INV-2`).

#### 5.2.1 The generalized cycle generator (`FR-ROS-3a`)

A cycle is `(length, boundary_day, sequence of shift types across cycles: fixed or flipping)`. Each shift type carries a **time window** and a **handover moment**.

```
generate_boundary_day(outgoing_shift, incoming_shift, handover):
    w := incoming_shift.window                       # e.g. 06:00–18:00
    if handover strictly inside w:
        outgoing_hours := handover − w.start          # proportional split
        incoming_hours := w.end − handover
    else:                                             # handover on the window edge
        transfer the shift whole
```

**Phosphate is one instance of the parameter space, not a special case:**

| Shift | Window | Handover | Result |
|---|---|---|---|
| Morning | 06:00–18:00 | 12:00 — *inside* | **6 + 6** ✓ |
| Evening | 18:00–06:00 | 18:00 — *on the edge* | whole transfer, no split ✓ |
| Hypothetical site | 06:00–18:00 | 10:00 | 4 + 8, **no code change** |

**Arithmetic closure, from the 403-day plan** (`FR-ROS-3a`, case `B3`): morning block = `6 + (6 × 12) + 6 = 84 h` over 8 calendar days = `7 × 12`; evening block = `7 × 12 = 84 h` over 7 days. Then A1 = 84 × 2 = **168** ✓, B1 = 48+6+6+72+6+6+60 = **204** ✓, A2 = **168** ✓, B2 = **204** ✓. Holds on 58/58 boundary Sundays for fixed-morning A1/B1 and 0/58 for fixed-evening A2/B2; flipping A3/A4/B3/B4 carry it exactly in their morning cycles.

**The 6-hour day is a property of the morning block boundary, not of the pattern.** It is *generated*, never stored — which is why a site that changes its handover time needs a configuration change and not a data migration.

Applies to any shift length (8/10/12/16 — Golden's S1/S2 16-hour guard shifts are real, case `B9`) and any cycle length (7×7, 4×4, 4×3×4, 12×2, 6×1, 5×2, mirrored pairs GAS1/GAS2, 12h×27d dailies).

#### 5.2.2 Assignment as dated segments (`FR-ROS-3c`)

An employee's month = **the sum of his assignment segments**. A `(employee, month) → pattern` model cannot express a mid-month flip for a single employee — and the customer has confirmed that a flip may target one individual and the system must absorb it. Segments are non-overlapping per contract (`PRD-INV-3`).

**Flip execution (`FR-ROS-6`, `FR-ROS-6a`, `FR-ROS-6b`):**

```
flip(scope, from_date, new_pattern, actor, reason):
    require actor has role = project_manager (configurable role, not hard-coded)
    require from_date ≥ today                       # forward-only from the edit day
    close the current assignment segment at from_date − 1
    open a new segment from from_date
    resolve the transition day by the configured rule, and WRITE IT DOWN as a
    transition_day_override(contract, from_date, hours, kind, outgoing, incoming):
        double_shift      -> 18h day; raises the >16h alert (FR-ATT-9), does not block
        enforced_rest     -> 0h day
        split_at_handover -> per FR-ROS-3a  [default]
    recompute المطلوب for every affected (person, contract, month)
    offer instant recalculation of pay impact
    every TOUCHED APPROVED DAY re-enters approval at its first station
    record flip_event(actor, reason, effective_from, rule_applied)
    if flip_event.compensation_allowance_rule_id is set:          # FR-PAY-14, off by default
        grant the configured allowance to the affected population
```

> ⚠ **v1.1 — the transition day had to become a stored fact, or the flip lost 6 hours every time.** `PRD-INV-3`'s exclusion constraint gives the transition date to **exactly one** assignment segment, and §5.2.3 reads `pattern_day` from that one segment. So a `split_at_handover` day — 6 hours owed to the outgoing pattern and 6 to the incoming — could only ever contribute the incoming 6, and an 18-hour `double_shift` day belonged to no pattern at all. As written, v1.0 silently produced **an unearned المطلوب shortfall at every flip** — one of the two leaks §5.2.2 claims to close, reintroduced by the constraint meant to prevent the other. `transition_day_override` (§3.2.3) is written by the flip, read first by `required_hours`, and never edited by hand.

**And the flip may now carry a compensation allowance (`FR-PAY-14`)** — an optional allowance type triggered by the flip event, **off by default**. Heard once and unconfirmed, so it is modelled rather than asked: a later "yes" costs a configuration flag instead of a redesign. v1.0 omitted it.

**The temporary coverage exception is NOT a flip (PD-579, R-12).** The client's operational case — a 12-hour worker covers an absent colleague's shift as well as his own (≈ 24 h), rests on a shift he was rostered to work, and returns to his rotation — is a *redistribution* of the hours the roster already demands, not overtime and not a pattern change. It is modelled as a bounded, governed day override:

```
coverage_exception(contract, window ≤ 31 days, absent colleague, covered shift, reason):
    baseline := rostering_day(contract, window)          # the walk, both faces
    require Σ proposed.required = Σ baseline.required     # 12+12 → 24+0 ✓ ; 24+12 ✗
    require no PH day, no face-divergent special period, no closed/proposed month
    requested → approved by a DIFFERENT user (four eyes) → refresh + reclassify + reopen touched days
    precedence: approved exception day > transition_day_override > segment pattern_day > none
    after the window: the walk reads the untouched segment — back on the rotation automatically
    the roster under the window changes later (holiday, special period, pattern day) → invalidated, reverted, reclassified
```

Nothing about the assignment, the pattern, the cycle or the crew offset changes; punches are never touched. A flip or an assignment edit over a live exception window is refused, and so is an assignment edit that would change the roster of a closed month.

#### 5.2.3 المطلوب — computed, never stored (`FR-ROS-3b`, `BR-4`)

**Two quantities, two names, never interchanged (`PRD-INV-22`).** v1.0 used *roster hours* for both of the following and the conflation paid 3.2 % of a salary per public holiday (§5.5.3):

| Quantity | Public holidays | Consumed by |
|---|---|---|
| **`required_hours`** (المطلوب) | **excluded** — a PH day demands nothing of the employee | attendance completion, `shifts` pay model, absence, `all_or_prorate` |
| **`roster_hours`** | **included at the day's pattern hours** | `BR-6a`'s gap (§5.5.2) |

```
required_hours(person, contract, period, face = payroll):     # المطلوب — PH-EXCLUSIVE
    total := 0
    for each date in period:
        ovr := transition_day_override(contract, date)          # v1.1 — read FIRST
        if ovr is not null:
            total += apply_special_month_adjustment(ovr.hours, period, ovr, face)
            continue
        seg := pattern_assignment covering (contract, date)     # dated segment
        if seg is null: continue
        day := pattern_day(seg.pattern, date)
        if day.kind = public_holiday: continue                  # PH days leave المطلوب
        if day.kind = rest:           continue
        h := day.hours
        h := apply_special_month_adjustment(h, period, seg.pattern, face)
        total += h
    total −= ph_adjacent_absence_reduction(person, period)       # FR-ROS-4 / case E10
    return total                                                 # 168 → 160 around the Eid block,
                                                                 # so holiday absentees never look short

roster_hours(person, contract, period):                        # PH-INCLUSIVE — for BR-6a only
    same walk, but a public_holiday day contributes day.hours instead of being skipped,
    and ph_adjacent_absence_reduction is NOT applied (it is an attendance-completion
    concession, not a change in what the pattern demanded).
    Restricted to the days the contract was actually live in the period — see
    `employed_days` in §5.5.2.
```

Exposed as a materialized projection refreshed on any plan, assignment, transition-override, holiday, or special-month change — never as a writable column, and **recomputed inside the payroll run's own transaction** so a stale projection can never reach money (`PRD-INV-2`). The *billing face* of the same computation uses `face = billing`, which may differ (`FR-ROS-5a`).

#### 5.2.4 Special months (`FR-ROS-5a`, `BR-17`)

Any month, either direction, two independent faces:

- **Any month** can carry an adjustment, not only Ramadan.
- Per pattern, as an **explicit hours value or a ratio**, and it may **increase as well as decrease**.
- The `×0.75` that reproduces both observed reductions (8→6, 12→9, therefore 10→7.5) is a **suggested Ramadan default, not a rule** — offered and freely overwritten.
- **Payroll face** (what the employee is credited: reduced hours count as a full day) and **billing face** (what the client is invoiced — a client may refuse the reduction: «لا دخل لي، أنا أحاسبكم على العشر ساعات»).
- **The gap between the two faces posts as its own line in the profitability report** (§5.7.4), so the cost or gain of a special month is visible per contract instead of buried.

A ratio-or-value covers every described case. No formula language is introduced here (`§9.4` layer 3).

#### 5.2.5 Client-roster translation and the variance report (`FR-ROS-8`, `BR-24`)

The client's plan (D/N/OFF codes, duty strings `"12*2"` / `"6*1"`) is translated into internal patterns (MHD1–MHD19). This is a **mapping with an intentional gap, not a reconciliation.** Maint's client declares 24 of 39 workers on 12×2 while payroll computes all of them as monthly 8h + 1.25 OT — and **both are correct**, because the client roster is a *coverage commitment* and the employee's ديل is an *employment agreement*. In manpower contracting they diverge structurally: the client buys coverage, the contractor employs people.

Both objects are modelled; the **variance report is a profitability instrument, not an audit one** — it shows where 12-hour posts are being covered with 8h+OT labour, and at which rates that wins or loses.

Also here: **pattern deduplication tooling** (`FR-ROS-9`) — M ≡ MHD4 and MHD1 ≡ MHD12 are cell-for-cell identical today.

---

### 5.3 Attendance ingestion & cleaning

**Covers:** `FR-ATT-1` … `FR-ATT-14`. «الأتيندنس بالنسبة إلنا مصاري».

**Six entry methods**, all producing the same `attendance_record` with a distinguishing `source_flag` (`FR-ATT-11`: آلي / يدوي / مقترح / مرحّل — «هذا الفلاج بيهمني أنا»):

> **PD-673 — every one of these six methods captures IN→OUT, never hours.** An attendance-based day's attendance is one or more **complete segments** `[in_at, out_at)`; paid hours are **derived** from those segments plus rules, and no method types a total in place of clocks (PD-673 R1, R3). Evidence — a `punch_event`, a `punch_pair`, a raw import row — is never deleted and no write changes a punch's instant (R2).

1. Device auto-pull (BioTime)
2. Excel/CSV upload
3. **Suggested segments** from the roster — a 12h-shift worker is offered 12, not 8, as an IN/OUT the supervisor accepts; the supervisor edits exceptions only (`FR-ATT-11` + «المقترح» in the requirements' glossary — *v1.1: v1.0 cited `FR-ATT-1`, which is the BioTime ingestion interface and says nothing about suggested fill*; PD-673 R5 makes the suggestion **segments**, never device evidence)
4. Manual per-employee month screen
5. Manual per-department daily/weekly screen
6. Permissioned fingerprint correction

Cadence is daily, at most weekly. **Monthly batching is excluded** (`FR-ATT-8`).

#### 5.3.1 BioTime interface (`FR-ATT-1`)

Per-employee section headers `Employee: <latin> <arabic> [<id>] Department: <dept>[<id>]`, then punch rows: Date · Time · Punch State (Check In/Out) · Mask · Temperature · **Work Code** · device Serial + Name · Data Source. The export window **deliberately extends into the next month** to capture month-crossing night shifts. Exports carry **no site/company identity — the import must attach it** from the device registry.

`Work Code` is step 1 of the attribution chain (`FR-EMP-15`) and is unused today.

#### 5.3.2 FILO / client-device interface (`FR-ATT-2`)

`.xls` (BIFF) format. Columns: badge · name · **client department** (encodes the billing bucket, and contains other contractors' people) · date · first-in · last-out · total.

**Night shifts arrive split across two rows** (212/213 sample rows one-sided, total blank). The re-pairing engine joins the out-only row at date `D` to the in-only row at `D−1` and attributes to the entry day.

> ⚠ **Gap to close in Phase 3:** FILO night-split ingestion has **no verification script yet** (the file arrived 15 Aug, outside the July verification scope). Building one is a Phase-3 deliverable, not optional — it is the only ingestion path with no independent check.

#### 5.3.3 Cleaning engine (`FR-ATT-3`)

**Declared rules + a permissioned review screen. Never silent correction.** Every action is itemised in a cleaning report attached to the import batch.

| Rule | Default | Observed | Behaviour |
|---|---|---|---|
| Same-state duplicates within a window | 3 min | 49 collapsed | Collapse, itemise |
| Sub-minute in/out noise pairs | 5 min | 13 (TEJ465 16:51→16:52, case `C2`) | Discard, itemise |
| Orphan punches | — | ~11% of events: 798 in vs 762 out, 172 unpaired | **Review queue with aging. Never dropped.** |
| Over-long spans | >20 h | — | Flag; do not auto-close |
| Roster-aware pairing | oldest-pending-in ≤ 20 h | **99.6% validated** against Phosphate | Auto-pair; residue queued |
| Punch-state alternation | — | 1,318 correct vs 14 breaches | Monitor, surface |

Case `C6` is the reason this must be rule-driven rather than clerical: علي ابو شوشة, In-with-no-Out, was credited **12 h on day 1 and 0 on day 30** — the same state, opposite outcomes, decided by whoever was looking.

#### 5.3.4 Rounding, grace, and discretion (`FR-ATT-14`)

**Never round on capture; do not round by default.** Attendance, classification, payroll and billing use exact punch-derived integer seconds by default. `exact_minutes` is the historical mode name for no rounding at one-second precision.

- **Payable rounding default: none.** When a customer/site/profile explicitly configures rounding, the supported modes are `{nearest_quarter, nearest_half, nearest_hour}` plus `exact_minutes`, and rounding is symmetric — never always-up or always-down.
- **The granularity of application is a parameter, not an implementation accident** *(v1.1)*. For an explicit policy, `rounding.applied_at ∈ {per_day, per_month_total}`: rounding each day and summing is **not** rounding the month's total, and over 26 days the two diverge by up to **±3.25 hours**. No rule means no rounding; within an enabled rule, `exact_minutes` preserves punch-derived seconds and `applied_at` defaults to `per_day`. An explicit monthly-total policy keeps attendance days exact and rounds the payroll class sums.
- **Grace ≠ discretion**, which current practice conflates. A *grace period* is automatic and rule-based (default 15 min of lateness not penalised, **adding no hours**). A project manager's 0.5–1 h is **discretion — a reasoned override under `BR-16`** with a configurable ceiling, as is the first-day-back-from-leave allowance, which gets its own reason code. **PD-673 R8: the ceiling and note apply to a raise on every origin, including a typed or accepted roster suggestion, and a raise is no longer called a "correction"; the paired kind is `approved_reduction` (reason + approver). Both are signed deltas that survive clock corrections, and neither may be posted while a `segment_conflict` is open.**
- The corpus contains mixed hand-entered cells (**11h22m→11.5 beside 5h40m→6 in one file**, case `C7`); it does not establish a universal payable-hours rule. Configure rounding only where the customer requires it (PD-697).

`FR-ATT-12`: device hours and payable hours are **separate stored layers** with the adjustment log between them.

#### 5.3.5 Alerts (`FR-ATT-9`)

- **>16 h/day → alert, never block.** Client reality includes 18 h and 22 h days.
- **>24 h/day → hard flag.** Nothing catches physically impossible entries today (two 24 h cells at Maint; SUMIF merges reaching 16 h from two sheets).
- **Both run on the person's day total summed across contracts and statements, not on the row.** عتويل's 16-hour days never trip a row-level alert because no single row exceeds 8. This extends validation §7-3 from cross-statement to cross-contract.
- **Geographic implausibility (`FR-ATT-5`)** *(v1.1 — omitted from v1.0 entirely)*. `site.geo` was stored and never used. Two time-stamped records for one person at two sites are checked against a **travel-time matrix** derived from the site coordinates (Shidiya is a 4.5-hour drive, Attarat 2.25; the Qatrana case in `FR-ATT-5` is precisely a *plausible* adjacency that must not be flagged). A pair whose separation is shorter than the minimum travel time raises `geographic_implausibility` into the review queue — an alert with the two records side by side, never an automatic rejection, because a legitimate badge-sharing or clock-drift explanation exists and only a human has it. Sites with no coordinates simply do not participate; the matrix is data, not code.

#### 5.3.6 Mixed sources within a site (`FR-ATT-13`)

Real and must be modelled per employee: Tadamon runs a manual SITE sheet *and* three «يوجد بصمه» employees punching on Phosphate's devices. Source assignment is a per-employee attribute, not a per-site one. This is also what makes the Cementra device decision a deployment question rather than a design blocker.

#### 5.3.7 Import idempotency and evidence

Every import batch stores a checksum; re-importing the same file is a no-op. The source file itself is retained in object storage. Batches are reversible only by a compensating batch, never by deletion (`PRD-INV-10`).

#### 5.3.8 Out-of-roster attendance and overtime authorisation (`FR-ATT-6`) *(new in v1.1)*

> **This requirement is tagged `[C]` — confirmed by the customer — and v1.0 did not implement it in any form.** There was no authorisation entity, no document link, no workflow station, and no out-of-roster marker on `attendance_record`; `day_classification` computed overtime unconditionally. Every overtime hour in the system was ungated. At the corpus's own observed rate that is 2,586 hours (Cementra) plus 385.5 hours (JPMC) in two months, priced by nobody's decision.

The requirement has two halves and they are separate mechanisms:

**(1) Out-of-roster attendance is not auto-counted.** `attendance_record.out_of_roster` is generated: no `pattern_day` of kind `work` covers this date for this contract. Such a record is *captured and classified* — it is evidence, and suppressing it would be exactly the `IFERROR`-silent-zero disease of §5.8 — but it does not become payable hours until a station accepts it. The day sheet shows it distinctly, and it goes to the supervisor as a positive decision rather than a default.

**(2) Overtime is priced at a premium only under a covering authorisation carrying its document.**

```
classify_overtime(record, day_class):
    ot := day_class.overtime_hours
    policy := resolve(ot_authorization, subject=record, date=record.entry_date)
    if policy = not_required:
        authorised := ot                       # legacy sites; the CHOICE is reported
    else:
        cover := overtime_authorization covering (person|contract|department|package,
                                                  entry_date, status=authorised)
                 with remaining ceiling
        authorised   := MIN(ot, cover.remaining_hours)   # 0 if no cover
    unauthorised := ot − authorised
    persist both on day_classification            # CHECK: they sum to overtime_hours
    if unauthorised > 0: review_queue(unauthorised_overtime, blocks_close = true)
```

Three properties matter and each was a live failure mode in the corpus:

- **The hours never disappear.** Both halves are classified, so `PRD-INV-1` holds, the hours remain visible to billing and to the labour-compliance layer, and nobody can make an inconvenient overtime hour vanish by declining to approve it. What authorisation controls is the *premium*, not the *existence*.
- **The document is a schema constraint, not a process step.** `overtime_authorization.document_key` is `NOT NULL`: an authorisation without its «مستند مساند» cannot be persisted. This is the difference between a requirement and a habit.
- **Unauthorised overtime blocks the close by default** (`queue_sla.blocks_close`). It is the one queue kind where the alternative — closing a month with priced-but-unapproved premium hours — is the failure the requirement exists to prevent. A site may lower it, and the lowering is itself a reported configuration decision.

Authorisation may be granted ahead of the work (a department's shutdown week, a work package) or after it (a specific person-day, retroactively, with a reason code). Both are the same entity at different `scope_kind`s, so a site that plans and a site that reacts use one mechanism.


---

### 5.4 Classification engine

**Covers:** §4.4, `BR-1`, `BR-2`, `BR-3`, `BR-5`, `BR-5a`, `BR-20`, `BR-21`, `FR-EMP-16`.

This is the one rule that survives unchanged across every payroll file in the corpus. It is also the smallest module in the system, which is the point.

#### 5.4.1 The identity (`BR-1`)

For every employee × day, with `R` = roster hours (or PH, or 0/blank = rest) and `A` = actual hours:

```
if   R = PH            ->  holiday_hours  = A
elif R = 0 (rest day)  ->  rest_day_hours = A
else                   ->  basic    = MIN(A, R)
                           overtime = MAX(A − R, 0)

INVARIANT (hard, PRD-INV-1):  basic + overtime + rest_day + holiday = A
```

Present as a check column in every corpus file; here it is a database constraint. `BR-21` promotes it from column to **hard block** because in the corpus it was the only witness to JPMC's 1,185 JOD — and nobody was looking at it.

#### 5.4.2 Multiplier matrix (`BR-2`)

**Every cell below is a shipped *default*, not a constant.** The table states what the site profiles carry out of the box; each value resolves through the rules engine and down to the person.

| Hour class | Monthly | Shifts | Daily-wage | Resolved by |
|---|---|---|---|---|
| Within roster | 1.00 | 1.00 | hourly rate | `pay_model` |
| Above roster | 1.25 | 1.25 | per site (six variants, §4.3) | `ot_rule` × `ot_authorization` |
| Rest-day work | 1.50 | 1.25 | plain rate (no multiplier) | **`rest_day_multiplier`** *(v1.1)* |
| PH work | 1.50 | 1.50 | — (their patterns carry no PH) | `ph_multiplier` |
| Unworked-PH allowance | the day's roster hours, ×1 within basic | not entitled | not entitled | **`holiday_allowance`** *(v1.1)* |

PH marked on the pattern flows to everyone on it; daily-wage patterns are never marked. The PH multiplier is configurable under permission and **resolves down to the person** (`BR-25`).

> ⚠ **v1.1 — the rest-day multiplier was the only cell in this table with no rule behind it.** Requirements §9.1 lists rest-day and PH multipliers *together* as per-site/per-person parameters, and case `D5` shows طه حسن and عبد العظيم with their rest hours hand-changed to ×1.5 — a personal deal that already exists in the live data. v1.0 created `ph_multiplier` as a `rule.kind` and gave rest-day work fixed numbers in prose. Because §4.6's completeness check iterates over *kinds*, a value that is not a kind is invisible to it: the omission could not have been caught by the very mechanism built to catch omissions. `rest_day_multiplier` is now a kind with the same person-level resolution as `ph_multiplier`.

**Premium denominator (`BR-3`):** the observed split — shifts basic on `salary ÷ المطلوب` while every premium ran on `salary ÷ 248` — is an **Excel accident, not a contract**. It made a premium hour *cheaper* than a basic hour at GAS (PH 1.754 against basic 1.859–2.014, case `D6`), and it drifts with المطلوب so the same worker's premium ratio changes month to month with no contractual event. The premium denominator therefore **defaults to the basic denominator**, and `PRD-INV-16` rejects any configuration where the *premium denominator exceeds the basic denominator*.

> ⚠ **v1.1 narrows `PRD-INV-16`, and the narrowing is load-bearing.** v1.0 stated it as a blanket "a premium hourly rate can never resolve below the basic hourly rate", which **rejects a live corpus configuration**: Shidiya/JPMC/GAS pay basic `(hours ÷ 8) × 14` = 1.75 JOD/h with overtime at a negotiated **flat 1.00 JOD/h**. Those are §8.2 parallel-run units required to reconcile with an empty bucket (d), so the invariant as written made the document's own acceptance gate unpassable. A flat negotiated OT rate below basic is a commercial term; a denominator that silently reprices premiums as المطلوب drifts is a defect. The first now raises a warning requiring acknowledgement; only the second is rejected.

#### 5.4.3 Midnight crossing onto a public holiday (`BR-5a`)

Attribution and classification are **separated**:

- the **date** stays the entry day, so المطلوب, absence and roster matching are untouched;
- **classification splits at local midnight** — hours falling calendar-wise inside the PH are classified as holiday work, and the remainder is classified against the entry day's own pattern day (ordinary work when the entry day is not the PH; the reverse orientation below when it is);
- the continuity invariant survives unchanged, because the day's buckets still sum to that day's actual hours. Only the distribution changes.

**Which bucket the holiday hours are drawn from is a parameter (`midnight_ph.bucket_source`)** *(v1.1 — unstated in v1.0, and it changes the money)*. The split is a **second pass over the output of §5.4.1**, not a replacement for it:

```
# A = 14 actual, R = 12 roster ⇒ §5.4.1 gives basic 12, overtime 2.
# 6 of the 14 hours fall calendar-wise inside the public holiday.
holiday := 6
draw 6 hours into holiday_hours, in the order given by bucket_source:
    overtime_first [default] -> take 2 from overtime, then 4 from basic
                                ⇒ basic 8 · overtime 0 · holiday 6
    basic_first              -> take 6 from basic
                                ⇒ basic 6 · overtime 2 · holiday 6
PRD-INV-1 holds either way: 8+0+6 = 6+2+6 = 14.
```

The holiday hours are physically the *last* hours worked — the same hours the overtime bucket claims — so without a stated order two engineers implement two different payslips. The difference is `hours × (ph_multiplier − ot_multiplier) × rate`, at every 24/7 site on every public holiday. `overtime_first` ships as the default because it does not silently promote ordinary overtime into holiday premium; the resolved source is stored on `day_classification.midnight_split_source` and appears in the trace.

**The reverse orientation — the entry day is the PH and the shift crosses out of it — has no bucket-order ambiguity** *(v1.1, `PD-349`; resolves `P4-Q1`)*. Attribution stays on the entry date (`BR-5`), but `BR-5a` classifies by the **physical local-midnight segments**: only the seconds physically inside the PH are holiday work, and the post-midnight non-PH seconds are ordinary work measured against the entry PH pattern day's **carried roster hours `R`**. A recognised PH roster day is *converted from an underlying work day* and retains that day's scheduled seconds (`PRD-INV-22`, §5.2.3) — only an unassigned day has no roster cover (a rest day is a cover of zero seconds), so a PH day is never `R = null`. With the same `A = 14`, `R = 12`, and `PH = 6`:

```
# the entry day is the PH; its pattern day was converted from a work day and carries R = 12
holiday  := 6                       # the seconds physically inside the PH
basic    := MIN(8, R) = 8           # the post-midnight non-PH segment against the carried R
overtime := MAX(8 − R, 0) = 0
rest_day := 0
# overtime_first and basic_first are identical ⇒ weighted-hours delta = 0
```

Both `bucket_source` candidates therefore equal **basic 8 · overtime 0 · rest 0 · holiday 6**, and the mandatory per-occurrence choice is still queued recording both identical distributions. `bucket_source` orders the draw **only** when a work day's first pass crosses *into* a PH; it never invents a next-day roster attribution.

**PH on a roster rest day (PD-621, QP1-091).** The roster stays `rest` with zero scheduled seconds. In either crossing direction, the physically in-PH seconds are `holiday_work`; the other seconds remain `rest_day_work` from the entry day's rest cover. No second rest premium is added to the holiday seconds. Both source orders coincide, but the choice still opens. A confirmed holiday must be recognised for the contract's client.

**A choice is mandatory at every occurrence.** The system detects each crossing touching a holiday, queues it (`midnight_ph_choice`), and presents **both computations, priced** to an authorized user before close. The choice is recorded with a reason and enters the audit log. A site/contract default exists, **and the case is still surfaced for confirmation even when the default applies.**

*Why this was decided rather than discovered:* the corpus contains no instance, so no further analysis would have produced it. But the case is guaranteed to recur — at any 24/7 site with mirrored A/B crews it happens every public holiday, and under a literal entry-day reading the evening crew working the PH eve earns **zero** holiday premium for 6 real holiday hours while the crew starting on the holiday earns 12 hours at ×1.5 for the same 6.

#### 5.4.4 Two layers: per contract and per person-day (`FR-EMP-16`)

Both are computed in the **same single pass** and both are retained.

| Layer | Used for | Why |
|---|---|---|
| **Per contract** | Pay and billing | Each contract has its own rate and its own client |
| **Per person-day** | Compliance / exposure | Jordanian labour law (Art. 57) sets normal hours at 8/day and 48/week and prices overtime at ≥125% (Art. 59/a) — and **overtime is a worker-level concept: the statute bounds the person's hours, not the contract's** |

عتويل's May is the case: two rows of `248 + 248 = 496 hours` — **16 h/day for 31 consecutive days — with zero overtime**, because each contract was measured against its own 248-hour roster. Per-contract classification erases eight overtime hours a day by construction. At Cementra this costs nothing today because the pay model is flat regardless (2,586 OT hours already paid without premium), **but classification is what feeds billing, compliance reporting and any future OT rule — a defect at the source is inherited by everything downstream.** Neither figure is queryable today.

#### 5.4.5 The honest limit on concurrency detection (§7-2)

`FR-EMP-2` requires rejecting simultaneous attendance in two places. **This is currently unenforceable on the only population it targets:** Cementra records daily hour totals with no times at all, and Cementra is where every multi-contract person in the corpus works.

Two consequences, both design-level:

1. Concurrency detection **requires time-stamped attendance**; where a record has no times it degrades explicitly to a **day-sum check** (`Σ hours across contracts ≤ 24`, with the >16 h alert above it) and the UI says which check is running. **There is no totals-only _site_ mode** — untimed is a property of the **record**, not of the site (PD-126, and PD-673 R4: no product path creates or changes attendance times from an hour total, and no `times_unknown = true` is written after cut-over). The day-sum check is the fallback for **legacy rows only**.
2. Getting a device onto Cementra is a **design dependency, not an audit nicety** — it gates a rule the customer has already confirmed he wants. Tracked in §11 as a deployment decision.
3. Where times *do* exist, the check is three-way and the third leg is new in v1.1: same-instant overlap · impossible person-day total · **geographic implausibility** against the travel-time matrix (§5.3.5, `FR-ATT-5`). A pair of records 30 minutes apart at Shidiya and Attarat is not an overlap by the clock and is still impossible; v1.0 stored `site.geo` and never read it.

Operational enforcement of overlapping timed attendance across contracts is ruled by **PD-661**.

> **PD-673 — the day-sum fallback is legacy-only, and there are no open pairs.** New attendance is segments: effective segments of one **person** never overlap, enforced by a `DEFERRABLE INITIALLY DEFERRED` exclusion constraint over attributed, non-superseded, non-held segments (PD-673 R7). A device segment that overlaps an effective segment of any origin is stored **held** — kept, never counted — and opens a `segment_conflict` item that blocks close until resolved (PD-673 R7). An IN-only or OUT-only punch is **never an open segment**: it is evidence plus an incomplete-day queue item, following `absence_policy.incomplete_day`, repaired only by a T-6 repair that types the missing instant (PD-673 R6). The day-sum check above therefore survives only as the fallback for **legacy rows** (`0300` era) until they convert.

---

### 5.5 Payroll engine

**Covers:** §4.5, §4.6, `FR-FRI-*`, `FR-PAY-*`, `BR-6`…`BR-13`, `BR-18`, `BR-19`, `BR-22`, `BR-23`.

#### 5.5.1 The displayed-basic identity

**Displayed basic = shift-hours value + rest entitlement + holiday allowance**, so an employee meeting المطلوب sees the full contractual salary. Division is always by the **actual month's days** — `nominal_day_hours × calendar_days`, where the nominal defaults to 8 and `8 × 31 = 248` is the number `BR-7` is named after. *(v1.1 makes the nominal an explicit parameter rather than a constant baked into the phrase "8 ×": it is the quantity the whole identity balances against, and §5.5.2–§5.5.3 both break silently when a roster exceeds it.)*

#### 5.5.2 Rest entitlement — one derived quantity (`BR-6a`, `BR-7`)

The single most consequential simplification in the whole design. Both "competing" models — Cementra's weekly ratio and Maint's rest-day allowance — compute the same quantity, **paid rest hours**, and differ only in how they prorate a short period.

```
gap_hours       = MAX(0, nominal_day_hours × employed_days − roster_hours)
paid_rest_hours = gap_hours × completion_ratio

  nominal_day_hours : the contractual nominal day, default 8            (v1.1)
                      roster_hours > nominal × employed_days  ->  queue:
                      roster_exceeds_nominal. See §5.5.3 — it means the
                      `monthly` pay model is the wrong model for this contract.
  employed_days     : calendar days the CONTRACT was live in the period  (v1.1)
  roster_hours      : PH-INCLUSIVE pattern hours over those days, NOT المطلوب
                                                            (v1.1, PRD-INV-22)

completion_ratio by proration template:
    weekly   :  Σ_weeks worked_days ÷ Σ_weeks available_days      # WEIGHTED (v1.1)
                week boundary = Sat–Thu (IR-2)
                available_days = the EMPLOYEE'S OWN pattern work days in that
                                 week — NOT the week's calendar days      (v1.1)
                weeks with zero available days do not enter either sum
                a week with worked_days < min_qualifying_days contributes 0 worked
    monthly  :  worked_days ÷ pattern_days
    none     :  1
```

> ⚠ **`available_days` is the employee's roster, not the calendar** *(v1.1 — and this one matters more than it looks)*. `IR-2` fixes the week as **Sat–Thu**; v1.0 and the first draft of this correction both then took *availability* from that window too. On a 6-day 8-hour pattern the two coincide, which is why it reads as harmless. On any other pattern it is not: a monthly-attendance-type employee on 12-hour shifts — **§5.5.2's own worked example**, المطلوب 168 over 14 pattern days inside 26 Sat–Thu days — scores `14 ÷ 26 = 0.538` at *perfect attendance*, giving `168 + 80 × 0.538 = 211.08` of 248 = **85.1 % of his salary for missing nothing**. With availability read from his own pattern he scores `14 ÷ 14 = 1`, `168 + 80 = 248`, full salary — which is exactly what §5.5.2 says two paragraphs down that the model produces. The proration measures *how much of what was asked of him he did*; the calendar never asked him for anything.

> ⚠ **v1.1 corrects four defects in this formula. Each of them paid or withheld real money, and none was caught by the corpus because the corpus never exercised the case.**
>
> **(1) The period was the month, not the employment.** v1.0 used `calendar_days` with no employment bound. A monthly employee on 600 hired on **20 May** has an assignment segment covering ten days ⇒ `roster_hours ≈ 80`, and he worked every available day since hire ⇒ ratio ≈ 1. The v1.0 formula gives `gap = 248 − 80 = 168` and `600 ÷ 248 × (80 + 168) = **600.00**` — **a full month's salary for ten days' work.** The mid-month leaver is the mirror image. `employed_days` closes it: `gap = MAX(0, 8 × 12 − 80) = 16`, and he is paid `600 ÷ 248 × 96 = 232.26` — his ten days plus his proportionate rest. v1.0's one-line assurance that "the new hire's first rest allowance is full regardless of a partial week (`FR-FRI-5`)" is about an 8-hour *cap on one week's allowance*, not about the 168 hours the unbounded model produced.
>
> **(2) The gap could go negative, and clamping it is not enough.** Any monthly-attendance-type contract whose roster demands more than the nominal — `roster_hours > 8 × employed_days` — produces a negative gap. The document rejects a negative allowance when arguing against the person-level reading two paragraphs below, and then produced one from its own per-contract formula. But a clamp alone would hide the real problem: with `gap = 0` the employee is credited `roster_hours ÷ (8 × employed_days)` of his salary, above 100 %, with no overtime anywhere — because the `monthly` model's divisor **is** a declared nominal and his pattern exceeds it. So: `MAX(0, ·)` plus a `CHECK`, plus `nominal_day_hours` as an explicit parameter, plus a **`roster_exceeds_nominal`** queue item that says the pay model is wrong for this contract rather than that the arithmetic is. (`negative_rest_gap` remains for the residual cases.) The corpus offers no confirmed instance — Golden's 16-hour guards are `daily_wage` and receive no rest entitlement at all under `BR-6`/`BR-23` — but the configuration is one form away at any site, and v1.0 would have paid it silently.
>
> **(3) `roster_hours` is not المطلوب.** They differ by exactly the public holidays, and using المطلوب here double-counts every PH day — see §5.5.3, which is where the 3.2 % overpayment came from. `PRD-INV-22` now keeps them apart by type.
>
> **(4) The weekly ratio is weighted by available days.** The unweighted mean gave a 2-day boundary week the same weight as a 6-day week, so one absence cost **1.33 h** or **4 h** depending only on where in the month it fell — and it divided by zero on a month beginning on a Friday, which May 2026 does. Full argument and the May 2026 decomposition are in §4.3. The weighted form also has the property that makes it defensible to a worker: on a plain 8-hour monthly pattern it reduces to `salary × worked_days ÷ available_days`.
>
> **And one parameter that was missing rather than wrong: `min_qualifying_days`.** Case `E5` records Cementra's live scale as `6⇒8, 5⇒6.66, 4⇒5.33, 3⇒4, **else 0**` — linear down to three days and then a floor. v1.0's purely linear template pays a man who worked one day in a week one sixth of that week's rest hours where the practice pays nothing. The floor ships at `0` (no floor) everywhere and at `3` in the Cementra profile, which is what reproduces the file.

Four consequences fall out for free:

1. **The 248 cap becomes structurally unbreakable** — the allowance is *derived from the gap* rather than added to it. `BR-7`: given the confirmed monthly formula, setting `basic + rest + holiday = 8 × calendar_days` returns exactly the nominal salary, so "completion to 248" is **the algebraic condition for being paid in full**, not a discovered design. The verification's "0 violations in 42 rows / 10 exact hits" is the footprint of a gap being computed, not of remarkable discipline.
2. **The month-boundary Friday contradiction disappears** (`FR-FRI-10`): no weeks are counted across the boundary at all, so the Attarat-computes / Golden-drops conflict has no surface to appear on. `IR-3` is withdrawn.
3. **The two-rest-day 16 h ÷ 5 case falls out automatically** (`FR-FRI-9`, Awni's 3-day week = 9.6 exactly) — such an employee's gap is simply larger.
4. **Nobody "fills slots" any more.** Human generosity beyond the rule survives only as a reasoned, reportable override — which turns *"what is your unwritten rule?"* into *"how often did you override the rule, and why?"*, a question a report answers.

> ⚠ **The latent trap this removes.** Maint's observation *"filled slot count = the pattern's rest-day count"* is true by coincidence and false as a rule. For a monthly employee on 12 h shifts with المطلوب = 168: the rest-day reading gives `(31 − 14) × 8 = 136 h`; the gap reading gives `248 − 168 = 80 h`. Only 80 is right — `168 + 80 = 248` = full salary, while 136 would pay **1.226 salaries**. Maint's staff are all on 8-hour patterns, so the two readings coincide there and would have diverged silently the first time the heuristic reached a 12-hour site.

**Entitlement scope (`BR-6`, `BR-23`):** monthly staff only — confirmed 4× live that shifts, daily and lump-sum receive none. New hire's first rest allowance is full regardless of a partial week (`FR-FRI-5`, «وإلا ما بيكمل راتبه»). A worked Friday stacks: actual Friday hours **and** the full ratio (`FR-FRI-6`, reversing v1.0 FRI-005 — never implement from v1). Computed **per contract**: عتويل's two 248-hour contracts each give `(248 − 248) × ratio = 0`, which is right; a person-level reading would give `(248 − 496)`, a negative allowance, which is meaningless.

**Leave's effect on the week count (`FR-FRI-12`)** is a parameter on `(scope × leave type)`, because live practice genuinely differs by site and neither side is wrong. Shipped: annual ✓, sick ✓, bereavement ✓, **unpaid ✗**. The paid/unpaid boundary is ours, not theirs — no corpus file distinguishes it, yet it is the only line that holds: unpaid leave is an interruption by mutual agreement, while paid leave is authorized absence inside a continuing relationship, and reducing rest pay for it penalises the worker twice for one event. Historical rows migrate as-is, tagged "computed against the current parameter", **never retro-corrected**.

#### 5.5.3 Holiday allowance (`BR-8`, `BR-22`, `FR-FRI-7`, `FR-FRI-8`)

```
if attendance_type = monthly
   and attended before the PH block
   and attended ≥ 1 day after the block
   and attended_days_in_window ≥ denial_cutoff          # BR-22 parameter, default 0
then holiday_allowance = Σ over PH days of pattern_day(date).hours   at ×1 within basic
                                                         # v1.1: THE DAY'S OWN ROSTER HOURS,
                                                         # not a flat 8
else 0                                                   # discontinuity forfeits the WHOLE allowance
actual PH work stacks on top at ×1.5
```

> ⚠ **v1.1 — the flat `8 h × ph_days` broke the 248 cap, and it broke it by falling into the exact trap §5.5.2 documents one page earlier.**
>
> §5.2.3 removes public-holiday days from المطلوب, so if `roster_hours` is read as المطلوب the `BR-6a` gap has **already widened by that day's hours** — and v1.0 then added a flat 8 on top. Monthly employee, 8-hour pattern, salary 600, 31-day month, one public holiday, full attendance:
>
> ```
> basic 200 + gap (248 − 200) 48 + allowance 8 = 256
> 600 ÷ 248 × 256 = 619.35 JOD  =  103.2 % of the contractual salary
> ```
>
> **The algebra, so the fix can be checked rather than believed.** Write `C` = employed days, `N` = the contractual nominal day (8 unless configured otherwise, below), `R` = PH-inclusive roster hours, `Σh` = the PH days' own pattern hours, `n` = the number of PH days, `A` = the allowance. At full attendance `basic = R − Σh` and `gap = MAX(0, N·C − R)`, so:
>
> | Reading | Total credited | At `C=31`, one PH |
> |---|---|---|
> | v1.0 — المطلوب as `roster_hours`, flat `8n` | `8C + 8n` | **256 = 103.23 %** |
> | PH-inclusive roster, flat `8n` | `8C + n(8 − h)` | 8 h: 248 = 100 % · **12 h: 244 = 98.4 %** · 16 h: 240 = 96.8 % |
> | **v1.1 — PH-inclusive roster, `A = Σh`** | `MAX(R, N·C)` | **248 = 100 %, on every pattern length** |
>
> Two things fall out that v1.0 got wrong in both directions. The overpayment is `n ÷ C` and is **independent of pattern length** — it does not "grow on a 12-hour pattern"; what varies by pattern length is the *underpayment* of the middle reading (98.4 % is the 12-hour figure, 100 % the 8-hour one). And `A = Σh` returns the nominal exactly **whenever `R ≤ N·C`** — which is precisely the precondition for the `monthly` pay model applying at all.
>
> **The precondition is now enforced, not assumed** *(and this is the deeper defect underneath the arithmetic)*. `monthly` divides by `8 × calendar_days`, so that product **is** a declared nominal. A pattern demanding more than the nominal makes `basic` alone exceed it, the gap clamps to zero, and the employee is credited `R ÷ (N·C)` of his salary with no overtime anywhere — the model is simply the wrong one for him, holidays or no holidays. Therefore: `nominal_day_hours` is an explicit parameter of `monthly` and of `rest_proration` (default **8**), and `roster_hours > nominal_day_hours × employed_days` raises **`roster_exceeds_nominal`** into the review queue at configuration and at run time. It is a configuration error, and it is now impossible to hold silently.
>
> And the shape of the original error is the point: `8` was calibrated on حسام's 8-hour pattern, exactly as Maint's "filled slot count = rest-day count" was calibrated on Maint's 8-hour patterns. §5.5.2's own warning — *"true by coincidence and false as a rule … would have diverged silently the first time the heuristic reached a 12-hour site"* — applied to the paragraph after it. The allowance is now a template (`holiday_allowance`, §4.3) with `roster_hours_of_day` as the default and `fixed_hours_per_day` retained only for a site that can show a contract saying so.

Hussam: `48 + 14×1.5` (case `E2`). Hussam II broke off pre-Eid ⇒ **0** (case `E3`). Awni didn't return ⇒ **0** (case `E4`). Cementra denied the whole 48 h at 1–2 attended days — the unwritten cutoff becomes the `denial_cutoff` parameter, set to 3 in the Cementra profile to reproduce observed practice while every other site keeps the default of 0.

**Public-holiday length is calendar data, not a rule** (`BR-22`): entered per year with per-client recognition (`FR-FRI-11`), which covers the national-team-match and Ramadan-recognition disputes.

**No double-dip (`FR-FRI-8`):** a Friday inside the PH span pays via the holiday allowance and **leaves the week count**. Golden violated this in May — 48 h lump including Friday 29 *plus* slot F5 also paid = 64 h double for 8 people (case `E7`). Under `BR-6a` the violation cannot recur **for a monthly employee**, because the Friday is inside the gap that the allowance already consumed.

> ⚠ **v1.1 — the "cannot recur" claim needs its population stated, or it is not true.** Rest entitlement is monthly-staff-only (`BR-6`, `BR-23`: shifts, daily and lump-sum receive none) and §4.3 places Golden under `daily_wage`, while §5.4.2 denies daily-wage the unworked-PH allowance entirely. So for a *daily-wage* population there is no gap to consume and the structural argument does not apply — a flat-rate engine can still pay a Friday twice if two lines both reference it. The general guard is therefore not `BR-6a` but **`PRD-INV-4`'s per-record uniqueness**: one `attendance_record` produces at most one payable line of a given class, whatever the pay model. (That half *is* structural; `INV-4`'s cross-record half is a detector — §8.1.) `BR-6a` closes it for monthly staff *structurally*; `INV-4` closes it for everyone else *by construction*. §8.2's expected delta for case `E7` must be computed against Golden's actual attendance types, not assumed — see §8.2.

#### 5.5.4 Leave (`FR-PAY-2`, `FR-PAY-15`, `BR-10a`, `BR-10b`)

**Balance is held in days, not hours.** One leave day = **the roster hours of the day actually taken**, for that employee. The entire four-rule confusion in the corpus was born of storing leave in hours under inconsistent day-units.

```
leave_pay = roster_hours_of_that_day × basic_hourly_rate × tier_percentage
```

One formula reproduces every site:

| Site shape | Substitution | Result |
|---|---|---|
| Monthly, 8 h day | `8 × salary/248` | `salary/31` — a full day ✓ |
| Shifts, 12 h day, المطلوب 168 | `12 × salary/168` | `salary/14` — he works 14 days, so one working day ✓ |
| Golden 16 h guard at 256 | `16 × salary/256` | `salary/16` ✓ |
| Daily-wage | `hours × rate` | ✓ |

It also makes Golden's "leave plugs the salary gap" behaviour an **automatic correct result instead of a manual patch** (صابرين: 160 + 8 = 168 ⇒ 500), because leave hours equal exactly the roster hours that went missing.

**The four "rules" were three encodings of one rule.** `÷248 ÷3` with 24 h units ⇒ `24/3 = 8` ⇒ `8 × salary/248 = salary/31`. Golden's full rate with 8 h units ⇒ the same `salary/31`. Phosphate's `÷240` with 8 h units ⇒ `salary/30` — **a fixed 240 where the other three all divide by that employee's own annual-hours basis.** That is the objection: not that 240 differs from 248, but that it is a constant where the rule is a computed quantity, so it silently drifts with the length of the month. It overpays **3.33 %** in a 31-day month (and the system therefore pays **3.23 %** less than the file — the two figures are reciprocals, not the same number; v1.0 quoted one for the other). A probable defect, reported for the record. Only Tadamon's `÷2` genuinely differs, and per customer decision each site keeps operating as it does today, with the shipped default for any new site being full pay per statute and the override logged.

**Leave type is a configured entity** (`FR-PAY-15`) with: annual entitlement · accrual · **carry-over and expiry** (annual yes; **sick no — it lapses with the contract year by law**, while the corpus wrongly carries an opening sick balance like an annual one) · a **tier schedule**, open length · balance cap · required documentation · whether it counts toward the rest week · direct grant with no accrual (bereavement — «تم إضافة 24 بدل وفاه»). No corpus file models more than one sick-pay tier; this is a capability gap, not a disagreement.

> ⚠ **v1.1 — the tier table needed a condition column, and an accrual window.** The three shipped statutory rows are *"14 full / 14 full **if hospitalised** / 14 half **by medical committee**"*: tiers 2 and 3 are **conditions, not day ranges**. v1.0's `(from_day, to_day, pct)` could not express them, and §4.6's contiguity assertion then *forced* days 15–28 to be filled — unconditionally at 100 %. The result: an employee on sick day 20 with no hospitalisation and no committee referral is paid full salary, up to 28 days per case. `leave_tier` now carries `condition_kind` and `condition_evidence_required`, and contiguity is asserted **within each condition**, not across the table.
>
> And the window was missing entirely: over what does `from_day` accumulate — the request, the contract year, or the employment? v1.0 did not say, and `per_request` lets an employee reset to tier 1 indefinitely by taking leave in separate requests. `leave_accrual_window` ships as `per_contract_year` (`DD-15`, to be confirmed with counsel).

**Caps apply symmetrically to all types** (§7-12) — Phosphate caps annual but not sick, an asymmetry rather than a policy.

**Leave and attendance never both pay a day** (PD-765, PD-771). Approving any paid leave (tier percentage > 0) over a workday with payable attendance is refused; attendance that arrives after the approval is kept, raises one review item per date and holds only that employee's payroll, and freeze and close stay blocked until the conflict clears. Wrong attendance is cleared by an audited hours reduction. If the employee genuinely worked, the approved leave is corrected through the maker-checker leave correction (PD-772, an explicit extension of PD-698): the original is kept as `superseded`, the balance and payroll are reconciled, and no attendance is created.

#### 5.5.5 Allowances (`FR-PAY-1`, `BR-11`)

```
general_allowance    = amount × (days_with_basic>0 ÷ pattern_days)   # live cell = 144.00 exactly
                                                                     # ⚠ 150 ÷ 26 × 25 = 144.23, NOT 144.
                                                                     # 144 fits 150 ÷ 25 × 24 exactly, so the
                                                                     # denominator is NOT evidenced by this cell.
                                                                     # DD-14: confirm (denominator, numerator) at
                                                                     # configuration; ships as pattern_days.
personal_allowance   = amount                                        # never prorated
purpose_allowance    = per definition (transport, …)
bonus                = per grant
```

An allowance change marks the affected payroll runs (PD-770). A frozen payment run whose inputs changed before close is kept unchanged but cannot be settled, paid or closed until a new sequence is frozen; money already transmitted stays final and the signed difference is acknowledged at close and carried as a فروقات component (PD-774).

PH days don't count toward the numerator; a worked 6-hour transition day counts as a **full day** by the live formula. Personal fixed allowances are owner-set (4 × 50 JD Housekeeping at Cementra; 250/485/100/`=50+90` at JPMC/Phosphate) and are per-person overrides (`§9.2`). Whether allowances enter the OT base is a **deferred configuration decision** — see §11.

#### 5.5.6 Deductions, social security, tax, end-of-service

**Social security (`BR-9a`…`BR-9e`).** Configuration is open per the customer's decision; the statutory position ships as **default values with logged overrides**. This costs the customer no flexibility and records that the system was delivered configured to the law.

```
coverage(person, month):
    days := COUNT(DISTINCT entry_date)                             # v1.1 — DISTINCT, not Σ
            over attendance for this person across EVERY site, statement and cycle
            in the calendar month                                  # BR-9b, NOT configurable off
    if any active contract is monthly-salaried (شهري, and — our reading — شفتات, مقطوع):
        covered unless this is the person's FIRST month and days < 16
    else (يوميات / hourly / piece):
        covered iff days ≥ 16
    pot   := person.ss_registered_wage, validated against effective-dated bounds
             (ceiling 3,733 JOD for 2026; 3,668 in 2025, indexed annually)
    employee_share := pot × 7.5%      employer_share := pot × 14.25%   # displayed on the slip
    exactly ONE subscription per person regardless of contract count    # BR-9c

post(person, month):                                               # v1.1 — WHICH SLIP
    target := resolve(ss_allocation, person, month)                # default: primary_contract,
                                                                   # else earliest active contract
    if target's accounting_period has not run yet:
        reserve the deduction, visibly, and post when it runs
    post ss_employee to target ONLY                                # PRD-INV-20
    record ss_assessment.posting_payslip_id
```

> ⚠ **v1.1 fixes two defects here, and the second one deducted twice from real people.**
>
> **`days` must be a DISTINCT count of person-days.** v1.0 wrote `Σ attendance days across every site, statement and cycle` — a *sum*, not a set. عتويل's two concurrent contracts give **62 days in a 31-day month**. The harmless case is a man already over the threshold; the case that costs is a man who worked **8 real days on two contracts**, scored 16, and crossed a statutory threshold he does not meet. §5.5.9 already claimed the system "aggregates per person for SS thresholds **and prevents double-counting a day**" — the pseudocode did the opposite of its own prose.
>
> **Nothing said which payslip carries the deduction.** `BR-9c` gives one subscription per person; `payslip` is keyed per contract; `accounting_period` is per department × month, so two contracts in two departments produce **two independently computed, independently closed runs**, both reading the same `ss_assessment`. The default behaviour of the v1.0 model is that both deduct 7.5 % — **75.00 JOD on a 1,000 pot**, every month, invisibly. The same hole applied to income tax, to advance repayment from a central ledger, and to how `PRD-INV-12` evaluates a negative net across sibling slips. `ss_allocation` (§4.3) + `PRD-INV-20` + the reservation mechanism close all four; see §3.2.6.

`BR-9b` resolves the corpus's "five days deducted, six not" puzzle in one line: the five-day man had **seven shutdown days that month**. The six coded threshold variants of Group `G` become **six site configurations, not six rules** — and the corpus's variants never agreed with each other precisely because they applied a day count indiscriminately to every employment type, which the customer's own `نوع الدوام` field already distinguishes.

Divergence between the registered pot and actual pay raises a **warning requiring a reason** — the corpus holds both directions (عمر السكري 300 of 1,280; معتز 1,000 of 900).

**`BR-9e` — negative net is blocked, never computed.** A deduction may be legally due and still exceed the entitlement; the system halts and routes to a reasoned decision (carry forward / employer absorbs / documented suspension). Separately, **zero must never decide money** (`PRD-INV-7`).

**Income tax** (`FR-PAY-4`): effective-dated bracket + exemption tables, evaluated on the taxable base defined per legal entity. **The brackets are not in the corpus** — they must be supplied by the customer's accountant at configuration (§11).

**End-of-service** (`FR-PAY-4`, `FR-MIG-2`): a configurable template on `years_of_service × last_wage` with a statutory default requiring legal confirmation. **It cannot be computed without service history**, which manual migration does not supply — hence `hire_date` is `NOT NULL` and is the mandatory migration minimum.

> ⚠ **Ask counsel one question before sizing this** *(v1.1, `DD-6`)*: under current Jordanian practice, how much of the gratuity survives for an employee enrolled in social security, and for which slice of service? If the answer is "little, for enrolled staff", then EOS is a small module and `FR-MIG-2`'s hire-date urgency is driven by *entitlements and seniority* rather than by a large accrued liability; if the answer is "materially, for pre-enrolment or non-enrolled service", the migration must capture enrolment dates as well as hire dates. The two answers imply different migration scopes, and `R6` already records that our statutory readings are secondary sources. Do not size or code this from the PRD.

**Advances (`FR-PAY-10`, `BR-12`).** Request window → request → review (amount adjustable, 50→40 observed) → approval + payment voucher → same-month deduction usually, scheduled installments rarely (`=1000/3`). One **central company-wide ledger** tied to vouchers and statement numbers; multiple advances per period (2 in 8 days; up to 3 in a shutdown). Three additions the corpus forces:

- **Ledger vs withheld must balance** — the shutdown withheld **6,470 JOD above vouchers**, self-labelled «سلم لم توزع».
- **Every voucher carries the employee key** — 16 of 206 were numberless and thus permanently un-deductible (`PRD-INV-17`).
- **Remaining balance excludes future scheduled installments** — Tadamon's 2,650 "remaining" was a mirage.

**Recovery (`H2`, السبايله)** *(v1.1 — v1.0 named this twice and specified nothing)*. An advance holder who is absent from every pay cycle is the one case where money has left the company and no payroll row exists to reclaim it from, so it needs states rather than a phrase.

```
detect   : an open advance with no payslip for N consecutive periods (N configurable,
           default 2) -> advance.recovery_status = in_recovery
                       + review_queue(advance_recovery, owner = payroll accountant)
stages   : detected -> contacted -> deduction_scheduled -> escalated -> legal -> closed
each stage carries an actor, a date, a next_action_due, and a note.
re-entry : if the person reappears on any payroll, the balance resumes deduction
           automatically and the recovery closes as `recovered`.
write-off: top permission + reason code + a SECOND approver; posts to the exceptions
           ledger (RP-3) and to the advances reconciliation report. Never a delete.
```

#### 5.5.7 Settlements, differences, and mid-cycle changes

**فروقات become typed categories, ± signed** (`FR-PAY-8`): a −40 clawback; recurring patterns like `+21.75` (one month's SS refund) and `+12.083` (one M-day of a 290 salary — an April retro). Free-text amounts are not accepted.

**Mid-cycle rate/title change (`FR-PAY-11`):** hours before the effective date at the old rate, after at the new. Today this is done with twin rows carrying a `"1"` name suffix; in both dated corpus cases **the effective day itself was paid at the OLD rate** — shipped as the default convention, configurable, and flagged for confirmation at configuration.

#### 5.5.8 Free-date cycles and the three things called "closing" (`FR-PAY-16`, `BR-19`)

A free-date cycle (the shutdown: 13 Apr – 17 May) is a first-class entity with a declared start; an end that is **either planned-and-editable or open, closed by decision** (both are real); an opening/closing authority; **work packages with their own client and PO** — a cycle is *not* scoped to one client (OMCO 866 and AMCO 66 were paid in one settlement); a population; a pay model; an advance batch; one settlement. Attendance recorded outside the declared window **raises an alert rather than being absorbed silently**.

`BR-19` separates the three things the corpus calls "closing", and the per-calendar-month bookkeeping halves the customer already invented turn out to be **the mechanism**, not an Excel artifact:

| | What | When |
|---|---|---|
| 1 | **Accounting close** | always per calendar month, per department — the cycle's half for that month closes with the month, like any other input |
| 2 | **Settlement and disbursement** | at cycle end, possibly spanning months |
| 3 | **Thresholds and aggregations** (SS, advances) | on the calendar month, reading the closed halves |

**Therefore nothing waits:** the monthly close proceeds on schedule and only *payment* waits for the cycle to end. Once a calendar month is closed, the cycle cannot post hours into it without an authorised reopen; late corrections flow through **فروقات**, which is both their existing practice and the cleaner path. This is also the answer to the retroactive memo: the shutdown's 118 workers whose April rate memos arrived late are repriced through typed فروقات against the closed half, not by reopening it.

**And "one settlement" needs an entity, or it is only a sentence** *(v1.1)*. The cycle closes as per-calendar-month halves — `accounting_period` is monthly by `BR-19` — producing **two payslips** for one worker, while v1.0 keyed `payment_instruction` 1:1 on a payslip. There was therefore no key for the single settlement the shutdown actually paid, and `TRUNC(net, 2)` would have applied **twice instead of once**. The `settlement` entity (§3.2.6) aggregates them, carries the **only** `net_payable` in the model, and is what the payment instruction points at. It aggregates across **contracts** as well as across halves — so the multi-contract person also receives one instruction, and `PRD-INV-12`'s "summed net across sibling slips" has something to sum on. A single-contract monthly cycle produces a settlement holding exactly one payslip, so there is one path, not two.

**«على راتبه» is routing, not rate-blanking (`BR-18`), and «نقل» is a transfer transaction (`IR-8`).** Today the merge is performed by manually wiping the day-rate, so the only guard against double payment is an employee's attention. Instead both are `internal_transfer` records (§3.2.6): the amount or the hours **move** — the source stays visible with status `transferred` and a payable of zero, the target receives a typed line, and the two are linked. Double payment becomes **impossible by construction** rather than forbidden by discipline, and `PRD-INV-4`'s duplicate detector reads this table so that a legitimate move is never reported as a duplicate and a duplicate is never excused as a move. §7-9's requirement is precisely *"«نقل» transfers must move, not copy"*, and v1.0 satisfied it only with a detector. Combined with the bookkeeping halves, the April portion routes to April's payroll and the May portion to May's, with no ambiguity.

#### 5.5.9 Versions, close, and payment (`FR-PAY-9`, `FR-WFL-5`, `FR-PAY-17`)

```
compute → version 1 (audit) → version 2 (post-audit) → version 3 (payment)
        → diff between any two versions, per employee, per line
        → close snapshot (department × month)
        → payment file
```

The diff function is the direct answer to «أخاف حدا يعدل وما أعرف». Post-close edits require top permission with a mandatory reason and full logging; **close is at department level**, proposed by the payroll accountant and approved by finance/HR — a two-step chain matching their existing three versions. The target day-of-month raises an **alert, not a lock**, while a missed target day is an alert, incomplete daily-sheet approval remains a close/payment progression blocker under PD-656.

**Disbursement (`FR-PAY-17`):**

- **Channel and status are separate fields** — structural, not configurable. Today one column holds 12 bank spellings alongside «موقف للمخالصة» and «تمت المخالصة», with «موقف للمخالصة» also appearing in the IBAN column.
- **«موقف» must actually hold:** net computed, **excluded from the payment file**, parked in a visible suspense balance on the employee's account (`PRD-INV-13`).
- **Per-channel required fields:** bank ⇒ IBAN + Swift + bank **from a lookup, not free text** · wallet ⇒ provider + phone · **علاونة ⇒ exchange house + recipient reference** (today literally nothing, against **141,220 JOD**) · cash ⇒ voucher + signature.
- **Segregation of duties:** whoever applies a hold may not lift it (`PRD-INV-14`).
- Channels are extensible by design, so **the mobile wallet ships as a full channel** (Orange Money / Zain Cash, found in JPMC July and never mentioned by the customer) and any site not using it simply disables it.
- **`net_payable = TRUNC(net, 2)`** — cut, not rounded, confirmed in 7 files. Applied **once, on the `settlement`**, never per half of a free-date cycle.
- **Cross-statement dedup** (`FR-PAY-13`, `PRD-INV-4`): the same person may legitimately appear in several statements in one month (GAS + shutdown; «نقل» transfers) and may legitimately hold several concurrent contracts, so the guard is a **detector plus per-record uniqueness**, not a uniqueness constraint on `(person, day)` — see `PRD-INV-4`. SS thresholds aggregate the person's **distinct** days (§5.5.6); payable lines are unique per `attendance_record`; and `internal_transfer` distinguishes a move from a duplicate. Nothing does any of the three today.

---

### 5.6 Approval workflow

**Covers:** `FR-WFL-1` … `FR-WFL-5`, §6. Attendance approval is routed on a signed department/day sheet. **تاريخ القرار:** the earlier per-record subject and parallel client gate were superseded by PD-650…PD-658.

Each department has an effective approval chain on every sheet date: its own department chain, else its site's, else its client's (PD-720). A more specific chain replaces the inherited one completely, with its own stations, count and order. Every active department must resolve to a valid chain, and a chain may be internal-only. A missing or invalid effective chain refuses T-2 signing and is a configuration blocker; an invalid chain never falls back to a less specific one. The preparer and final station are required; intermediate stations may be skippable. At every hand-off, the sender chooses one allowed forward destination; the active instance pins its chain version and records the actual path. Same-user carry-through counts consecutive eligible stations once while keeping each station in path/history. Dual, rotating, delegated approvers and station SLAs remain supported.

```mermaid
stateDiagram-v2
    [*] --> at_station: sign daily sheet at preparer
    at_station --> at_station: approve; choose one allowed forward station
    at_station --> completed: approve final station
    at_station --> returned: reject with mandatory reason; pop active path group
    returned --> at_station: internal holder edits if eligible, then resubmits/routes
    completed --> superseded: meaningful content change
    superseded --> returned: new cycle starts at preparer
```

A rejection returns the whole sheet to the immediately preceding active group on its actual path; the preparer cannot reject. Returned internal holders receive temporary, additive edit authority until the sheet is sent onward. The grant does not remove ordinary edit rights, and client/external stations never edit. Changes while in flight leave the instance at its current station and show the receiving approver a per-worker before/after diff. A meaningful change after completion supersedes that cycle and starts a new one at the preparer. Each hand-over and completion stores an immutable sheet snapshot and content fingerprint; payroll/billing gates re-check the fingerprint, and a reconciliation sweep repairs changes that bypassed a writer hook.

Client representatives act on the same daily-sheet station in C-1/C-2. They can approve or return with a reason and inspect the route/history; they cannot edit. The monthly portal groups its daily-sheet decisions. A batch may process multiple sheets only when a common destination is valid for each; actions and route steps remain recorded per sheet. Exceptions do not turn a sheet rejection into a per-worker workflow position.

**Payroll and billing gates.** Calculations, audit/post-audit runs and previews may proceed before chain completion. Department close, payment-run start and freeze wait for every in-scope sheet to have a current completed chain. Settlement is allowed only from a frozen payment-version run. Billing-run lines, invoice preview and invoice issue likewise wait for the full chain; `billing.invoice.issue_without_client_approval` is retired and no override bypasses this gate. A changed completed sheet is not eligible again until its new cycle completes.

Station SLAs and escalation remain configured on `approval_station`; queue-kind SLAs remain configured on `queue_sla`. Breaches raise in-system notifications and appear in the relevant work queues. A delayed client station holds the sheet and therefore keeps both payroll progression and invoice issue blocked.

### 5.7 Billing & profitability

**Covers:** `FR-BIL-1` … `FR-BIL-9`, `BR-15`, `BR-24`.

#### 5.7.1 One record, two prices

The same approved attendance produces payroll at the worker rate **and** an invoice at the sale rate, with **no double entry**. Invoices are aggregated **by title, without names**, in classes Regular / OT / OT-Holiday; billing titles may differ from internal ones (Expact Housekeeping); prices come from the annual commercial contract; both hourly and monthly-lump pricing are supported.

**The rule has exactly one declared exception, and it is named in the schema** *(v1.1)*. `billing_line.classification_source` is `day_classification` for every client except AMCO, whose contract prices overtime by check-out time and calls all Friday hours "holiday" — neither derivable from a roster (§5.7.3). Writing the exception down is not pedantry: without the marker, a developer implementing AMCO would naturally route it through `day_classification`, produce wrong invoices, and see `PRD-INV-1` stay green the whole time, because the continuity identity is about hours summing, not about which contract's definition of overtime was used.

#### 5.7.1a Corrections after an invoice is issued *(new in v1.1)*

The system's most-exercised correction paths all reach billing and v1.0 defined none of them: a roster flip re-opens approved days (`FR-ROS-6`); a late punch or a rejected day changes hours after close; فروقات correct payroll retroactively (`FR-PAY-8`). On the billing side `invoice_id` was a nullable FK, `invoice` had a status, and there was no credit note, no revision, no reversal, and no invariant protecting issued revenue.

```
issued invoice -> its billing_lines are IMMUTABLE (PRD-INV-19)

a correction NEVER edits them. It posts a NEW dated billing_line carrying
adjusts_billing_line_id, and lands per the contract's correction_policy:

  credit_note              -> credit note against the issued invoice, its own number,
                              reason code, and a second approver
  next_period_adjustment   -> a signed line on the next invoice, labelled with the
                              period the WORK belongs to          [default]
  client_choice            -> the commercial owner decides per occurrence
```

Both paths post against **the period of the work**, not the period of the paperwork, so profitability per package and per contract stays truthful even when the correction arrives three months late. Every correction line appears in the exceptions ledger (RP-3) with its source record, and an invoice that has been credited or superseded says so on its face rather than in someone's memory.

#### 5.7.2 Billable, non-billable, and cost transfer (`FR-BIL-4`)

A per-record `billable` flag decides invoice entry. Paid-but-not-billed («على حساب الشركة» — 2/7/10/8-hour entries observed) charges cost to the home department or transfers it to the benefiting one — a permanent worker joining a shutdown is *paid, not billed*. All of it surfaces in profitability.

#### 5.7.3 Non-labor lines and the AMCO billing model

`FR-BIL-2`: materials, consumables, rented tools, machinery (crane, dump truck), scaffolding, refractories — priced from the contract.

`FR-BIL-6` — **AMCO is a fifth system, hours-only, and is modelled as a billing-side rule set rather than a special case:** 3 rows per employee (Regular / OT / OT-Holiday); classification purely calendrical (**all Friday hours → OT-Holiday — "Holiday" means *Friday* on the billing side**); standard day 10 h = 8 + 2; **OT determined by check-out time** (19:00 ⇒ 2 h, 20:00 ⇒ 3 h; night 20:00 → 07:00/08:00 ⇒ 2/3 h). Pipeline: 31 signed daily sheets (client-countersigned, HK/SV job codes, night section, tenth-of-hour partials) → monthly consolidation → invoice. Note the paper defect the system must not inherit: the signed monthly total is **arithmetically wrong by 0.6 h** because hh:mm was read as decimal (`6.3` meaning 15:30).

**And it needs an actual template, not a description** *(v1.1 — v1.0 said "model it as a billing-side rule set" and then supplied none, so §4.6's completeness check could not see it and screen B-5 was a name with no parameters).* The `billing_ot` kind (§4.3):

```
billing_ot = by_checkout_time {
    standard_day_hours   : 10                    # 8 + 2 at AMCO
    regular_hours        : 8
    checkout_bands       : [ {at: "19:00", ot_hours: 2},
                             {at: "20:00", ot_hours: 3} ]
    night_bands          : [ {from: "20:00", to: "07:00", ot_hours: 2},
                             {from: "20:00", to: "08:00", ot_hours: 3} ]
    weekday_as_holiday   : [friday]              # the whole day, all hours
    partial_hour_unit    : 0.1                   # tenths, as the signed sheets record
    time_parsing         : hh:mm                 # NOT decimal — see the 0.6 h defect above
}
```

Every one of those numbers is a contract term and every one of them will differ at the next client who bills this way, which is the argument for the template. `classification_source = 'billing_rule_set'` on the resulting lines, so profitability and the invoice both know where the hours came from.

#### 5.7.4 Profitability (`FR-BIL-7`) and the two variance lines

Invoice versus the same workers' payroll cost per period — replacing roughly a week of manual work at contract renewals. Two lines that do not exist anywhere today and both come free from the model:

| Line | Source | What it tells them |
|---|---|---|
| **Special-month gap** | `FR-ROS-5a(d)` | The cost or gain of a Ramadan-style adjustment per contract, instead of buried |
| **Roster variance** | `BR-24` | Where 12-hour posts are covered with 8h+OT labour, and at which rates that wins or loses |

#### 5.7.5 Work package / PO as a first-class dimension (`FR-BIL-9`)

The shutdown ran **9 work packages carrying the client's own PO numbers** («mhd p.o :om106252»), and one settlement spanned **two client entities**. Billing therefore keys on the package, not the cycle, and profitability becomes available per package. The monthly model has no equivalent dimension today; without it a multi-client cycle **cannot be invoiced correctly at all**.

#### 5.7.6 Bulk mobilization (`FR-BIL-5`)

The كشف المباشرات screen: name · national ID · ID/passport · profession + grade · daily rate · start date · readiness · notes («بينزلوا بيلاقوا بصمتهم جاهزة»). A 364-row live example exists including effective-dated title changes and «مصري الجنسيه» / «دائم» flags — the latter two becoming tags (§4.1).

---

### 5.8 Users, permissions, audit

**Covers:** `requirements.md` §4.9 (prose, no `FR-` IDs — *v1.1: v1.0 cited "`FR-*` §4.9", pointing at an empty ID space*), `BR-16`, §8.

Eight base roles: Super Admin · project manager · site manager · site supervisor · department head · **external client rep** · HR · payroll accountant. Plus data scopes (site/department/client), **field-level visibility**, and central-or-delegated user administration. The entities are in §3.2.9 — *v1.1 added them; v1.0 described this module in prose and gave it no data model and no place in the module map, which is why the client-rep lifecycle below had nowhere to live.*

**Sensitive operations** — reopening a closed month, merges, roster changes, close overrides, rule activation, hold release — are gated by top permission with full audit (user, reason, time).

**External identity is a lifecycle, not a login** *(v1.1)*. A client rep is an employee of **the client**, so no Tajwal HR event ever deactivates them: left alone, a rep who quit Phosphate keeps approving Phosphate's sheets indefinitely, and nothing in the system would ever notice. Therefore:

- **Provisioning** is by invitation from the commercial owner or the client's own delegated admin, into the `external` realm — never by cloning a staff account. Realm is checked at authorisation, so no configuration path can give an external identity a staff scope.
- **Re-verification** on a cadence (default 90 days, per contract): the sponsor confirms the person is still theirs, or the account lapses to `suspended` on its own. Silence deactivates; it does not extend.
- **Offboarding** is available to both sides, and **commercial-contract expiry cascades** to suspension of that contract's external accounts.
- **Cover is a dated `delegation`**, scoped and logged, with the approval record showing who acted for whom. The requirement for rotating and dual approvers is met by delegation and station configuration — never by a shared password, which is what happens by default when the system offers nothing.
- **Every external session is scoped by a mandatory predicate** and every access to person-identifying data is audited, including reads.

**The override doctrine (`BR-16`) is the module's reason for existing.** Every exception in the corpus is a hand-typed cell. Here, any deviation from a computed value is a first-class reasoned, logged override — who, why, when — **reproducible in reports**. The exceptions report is the deliverable that turns ~200 invisible decisions into a reviewable list.

Error and exception handling (§8 of the requirements) maps onto concrete behaviours:

| Situation | Behaviour |
|---|---|
| Unpairable punches | Review queue **with aging**; never silently dropped |
| Broken references | **Fail loudly.** The corpus is full of `IFERROR`-masked dead lookups (`#REF!` deductions at JPMC, dead «باقي السلف» everywhere, shifted-row reads where employees read a *neighbour's* data). Silent-zero must be impossible |
| Negative net | Blocked pending review (`BR-9e`) |
| Advance without payroll presence | Recovery workflow |
| Missing source documents | Flagged at rate-assignment time (118 shutdown workers had no April memos) |
| Template drift | New rows/entities always instantiate **from current configuration**, never from copied stale rows — three formula generations coexist in single columns today |

---

### 5.9 Reporting

**Covers:** §4.11, `FR-BIL-7`.

A **flexible report generator replacing Crystal Reports**, built on three pieces:

1. **A semantic layer** — curated, named read models (attendance day, classified day, payslip line, billing line, SS assessment, override, resolution trace) with Arabic field labels, so a report author never writes SQL against physical tables.
2. **A template designer** — columns, groupings, filters (reusing the Layer-1 targeting UI so the company learns one query idiom), totals with **explicit row counts** (`PRD-INV-9`), and per-client statement/invoice layouts.
3. **Export** — Excel (ExcelJS) and PDF (server-rendered React, RTL-correct).

> **Dependency:** the report templates are **the new forms the customer will supply** («انسَ القديم»), not the current reports. They have not arrived. This is the single largest external dependency on the delivery plan (§9) and is tracked in §11.

**Shipped fixed reports** (not template-authored, because each is an invariant of the design): profitability per contract/package · roster variance (`BR-24`) · special-month gap · exceptions & overrides ledger · SS coverage and override exceptions · advances ledger reconciliation · opening-balance reconciliation (`FR-MIG-1`) · cleaning report per import batch · cross-statement duplicate surveillance · the payroll version diff.

Also required: **deliverables documentation as numbered records / instructions / forms** per the customer's ISO-9001-style quality system.

---

### 5.10 Portals

**Employee self-service (`FR-EMP-12`):** own data, attendance, slip (السلب), advance balance. Read-only in v1 except for leave and advance requests. The slip shows basic, rest entitlement, holiday allowance, OT by type, allowances, deductions **with both SS shares**, net, and remaining advances (`FR-PAY-7`).

**Client portal (`FR-WFL-2`):** external identity realm, scoped strictly to the client's own sites/departments; daily and monthly sheets with history; approve/reject with reason; dual and rotating approvers. **Portal language for foreign client reps** is a second-tier design-time decision (§11).

---

### 5.11 Migration & opening balances

**Covers:** §4.10, `FR-MIG-1`, `FR-MIG-2`.

> **The customer has ruled that legacy data is entered manually, not imported** (16 Aug): *"the old data will be migrated manually — what isn't implemented doesn't concern me; what matters is that the system is flexible."*

This has three consequences, all deliberate.

**(1) The data-quality catalog served two purposes; only one dies.** It was both *a list of checks to run against imported data* and *a list of failure modes the new system must make impossible*. Manual entry retires the first. **The second survives intact** and is already encoded as `PRD-INV-4` … `PRD-INV-9` and §7 of the requirements — no name-keyed joins, no silent zeros, no filter-blind totals, an unambiguous zero-vs-blank, no live row escaping a total. Read the catalog as **negative requirements, not as an import pipeline**.

**(2) Opening balances become a first-class function (`FR-MIG-1`) — and they are entered at the level of the *plan*, not of a number** *(v1.1)*. v1.0's minimum was "advance balance" as a single figure, which cannot represent any of the four things the corpus actually contains at a cutover. The minimum set:

| Opening item | Why a single number fails |
|---|---|
| **Advance plans**, not advance balances | An `=1000/3` plan with 1 of 3 installments posted has a *balance* of 666.67 and a *schedule* that determines the next two payslips. And the system's own rule is that the remaining balance **excludes** future installments (`BR-12`, the Tadamon 2,650 mirage) — so a lone number is ambiguous about which of the two it is |
| **Withheld-but-unvouchered amounts** | «سلم لم توزع» — 6,470 JOD in the shutdown. Money held against no voucher is neither an advance nor nothing; it opens as a suspense balance with its own reason |
| **Suspense balances for held employees** | 568.33 JOD «موقف» must arrive as held, not as paid |
| **Leave balances per type, with the accrual anchor** | A balance without its contract-year anchor cannot age, expire, or tier correctly (§5.5.4) |
| **Registered insurance salary · hire date** | `FR-MIG-2`; plus enrolment date if `DD-6` says pre-enrolment service matters |
| **In-flight `internal_transfer` and open review items** | Anything mid-flight at the cutover instant, or it silently completes as nothing |

Manual entry for 650+ employees carries its own error rate, so it is followed by a **reconciliation report** comparing entered totals against control figures the customer supplies (total outstanding advances, total leave liability, total held). *Flexibility does not protect against a mistyped balance; a reconciliation report does.* And **budget the customer's own effort**: 650 employees at ~4 minutes each is 45–65 person-hours of somebody's month, and it appears nowhere in §9 (see §9's staffing note).

**(3) ⚠ End-of-service cannot be computed without service history (`FR-MIG-2`).** EOS is `years of service × last wage`. If service history is not entered, the system **cannot produce an EOS figure for any existing employee**, and the records run back to roughly 2017. The minimum keyed in for every current employee is the **hire date**; anything richer (salary history) only improves accuracy. This is a requirement, not a question — it is the difference between EOS working and silently returning zero.

**(4) Pre-go-live history will not exist in the system.** Any report spanning the cutover — profitability comparisons, year-over-year, service-based entitlements — works forward from go-live only. State this to the customer before they ask a system with no 2017 data to report on 2017.

**Hour-total history is not attendance (PD-673 R12, OD-5).** No historical period and no source holding only hour totals or money is converted into attendance records or given invented IN/OUT; pre-cut-over rows stay as they are and are never re-timed. Such data goes to the **migration / opening-history path** — the tables above — and, until that path exists, is simply not imported as attendance. Manual capture is always complete segments, so **no path creates a payable IN-only record**.

**Migration of the ~200 manual overrides:** where historical rows are keyed in, any value that deviated from the rule is entered **as a flagged override, not as a fact**, so the exceptions ledger is correct from day one.

---

## 6. Screen catalog

The annex promised in `§4.11` and never produced. **Fields now, layouts later** — but four things had to be decided before any of these can be built, and v1.0 left all four open while asserting that they were settled.

### 6.0 The four decisions this catalog rests on *(new in v1.1)*

**(1) Device class per screen — assigned, not asserted.** v1.0 called the two device classes "not negotiable" and then tagged no screen with one. The assignment:

| Class | Rules | Screens |
|---|---|---|
| **Touch** (tablet, field) | targets ≥44 px, `text-sm` base, one primary action per view, works offline where marked | **T-2, T-3, T-8, T-9, E-7, E-8, C-1, C-2, S-1, T-10 (new), R-6** (approve/preview only) |
| **Desktop** (ERP density) | `text-xs`, `font-mono` numerics, `DS-10`/`DS-11`, keyboard-first | everything else |
| **Dual** | responsive within one component set; the desktop layout collapses to the touch layout at breakpoint, never a separate screen | **T-1, T-4, T-7, P-1** |

Every screen row must eventually carry, in addition to its fields: device class · required permission · empty / loading / error / **locked** / **offline** states · its place in the navigation tree.

**(2) `DS-54` (44 px) vs `DS-56` (compressed density) — the conflict is real and T-1 is where it bites.** They cannot both hold on a 31-day grid: at `p-2.5` a month is ≈31 × 45 px plus frozen columns ≈ **1,600 px**, which scrolls horizontally on a 1366 px laptop; at 44 px touch targets it is **1,364 px of day columns alone on a 1024 px tablet**. **Resolution: `DS-56` wins on T-1's desktop layout, and the touch layout is not a squeezed month — it is a different view.** A tablet gets T-2 (one day) or T-3 (one week) as its primary surface, with the month available read-only and horizontally scrollable. Nobody edits a 31-day grid with a finger, and pretending otherwise is how both rules get broken at once.

**(3) The day axis stays LTR, and the page stays RTL.** In an RTL layout, does day 1 sit rightmost? **No.** `DS-51` keeps numbers, amounts and hours LTR inside Arabic context, and a date axis is a number line: day 1 is **leftmost**, ascending rightwards, in every calendar strip, grid header and timeline in §6.3 and §6.4 — while the page, sidebar, name column and reading order remain RTL. The name column is therefore on the **right**, the day columns run left-to-right beside it, and totals sit at the far right next to the names. This is the same convention Arabic spreadsheets and Arabic calendars already use, so it matches what the payroll accountant expects rather than what a naive `dir="rtl"` produces. **It was undecided in v1.0 and it changes every layout in §6.3 and §6.4**, which is why it is here and not in a later design pass.

**(4) Arabic is exempt from three DS rules, and the exemption must be written down.** §7.5 adopted `design-guidelines.md` wholesale. But `DS-12`/`DS-21`/`DS-41` specify `uppercase` and `tracking-widest`, and **Arabic has no letter case, while letter-spacing breaks Arabic glyph joining** — `tracking-widest` on Arabic text produces disconnected letterforms that read as broken rendering, not as emphasis. In Arabic contexts those rules are replaced by weight and colour (`font-semibold`, `text-slate-500`); they continue to apply to Latin strings — job numbers, codes, IBANs — which are already `font-mono` and already LTR.

### 6.1 Administration & configuration

| # | Screen | Key content | Notes |
|---|---|---|---|
| A-1 | Clients & commercial contracts | client, contract period, price list, invoice template, holiday recognition, special-month billing face, billable default | dated |
| A-2 | Sites & departments | site, profile, geo; department open/close dates, outside-base-contract flag, price override | `department` is a **dated** entity |
| A-3 | Work packages / POs | client, contract, PO number, period | `FR-BIL-9` |
| A-4 | Price lists | billing title × grade × hour class → rate | effective-dated |
| A-5 | Job titles & grades | title, grade, is-billing-title, effective-dated rates | `FR-EMP-6` |
| A-6 | Lookups | departments, nationalities, contract types, banks (**lookup, not free text**), reason codes, allowance types, settlement categories, non-labor kinds | own screens each |
| A-7 | Leave types | entitlement, accrual, carry-over/expiry, **tier table**, cap, documentation, counts-toward-rest-week, direct grant | `FR-PAY-15` |
| A-8 | Holiday calendar | year, dates, block, length; **per-client recognition** | `BR-22`, `FR-FRI-11` |
| A-9 | **Rule sets** | version list, status, effective range, diff vs previous, dry-run report, activate | §4.4 guardrails 2–3 |
| A-10 | **Rule editor** | Layer 1 targeting builder (conditions + AND/OR + tags) · Layer 2 priority · Layer 3 template + parameters | the query builder the customer asked for, exactly where it is safe |
| A-11 | **Site profiles** | four shipped profiles; clone-and-adjust | §4.4 guardrail 4 |
| A-12 | **Configuration completeness** | gaps, ambiguities, missing defaults, premium-inversion failures — each linked to its editor | §4.6, blocking |
| A-13 | Users, roles, scopes, field visibility | role matrix, data scope, per-field visibility | `§4.9` |
| A-14 | Approval chains | dated ordered chains per client (default), site or department (PD-720); inheritance tree; required/skippable stations, preparer, approver pools, dual/rotating and SLA settings; coverage per department | `FR-WFL-1/2` |
| A-15 | Devices & enrollment | device registry, serial → site binding, badge assignment source | `FR-ATT-10` |
| A-16 | Tags | tag catalog, what each applies to, current membership | §4.1 |
| **A-17** | **Overtime authorisations** *(v1.1)* | scope (person-day / person-period / contract / department / package), period, hours ceiling, **attached document**, reason, authoriser; outstanding-unauthorised list | `FR-ATT-6`, §5.3.8 |
| **A-18** | **External users & delegations** *(v1.1)* | client-rep invitations, re-verification due dates, sponsor, offboarding; delegations with scope and dates | §3.2.9, `FR-WFL-2` |
| **A-19** | **Queue SLAs & escalation** *(v1.1)* | per queue kind: due-after, escalates-to, blocks-close; per station: turnaround, escalation role | §5.6 |
| **A-20** | **Travel-time matrix** *(v1.1)* | site pairs → minimum travel minutes, for the geographic-implausibility check | `FR-ATT-5` |

### 6.2 Employee & contracts

| # | Screen | Key content |
|---|---|---|
| E-1 | Employee list | master job number, name, site(s), type, status; **F3 = search by job number** (`DS-55`) |
| E-2 | Employee file | identity, national ID, nationality, **hire date**, disbursement data, registered insurance wage, fingerprint-exempt flag — **a targeting attribute only; the exempt test is the dated per-contract predicate on E-3, and a flag/pay conflict is refused at write time and listed as a data-quality item (PD-673 R9)** — tags, documents |
| E-3 | **Contract linking** | all concurrent contracts side by side with effective ranges, rates, billing rates, attendance types, OT-eligible flag; **the exempt verdict is resolved per contract and per date here** — `monthly` pay **and** `fixed_salary_no_premiums` — and the contract's **billing quantity follows the commercial contract's terms** (`lump_sum` / person-level `fixed_staff` / hourly `roster_required`), never its attendance (PD-673 R13) — overlap warnings |
| E-4 | ID mapping | badge × device/site → job number, with validity periods; unresolved badges |
| E-5 | Duplicate merge | candidate pairs (never name-matched alone), preview of what moves, execute with reason |
| E-6 | Financial account | current advance, old advances, balance, suspense balance, leave balances |
| E-7 | Field onboarding | document photos → temporary file → OCR assist → approval |
| E-8 | Bulk mobilization (كشف المباشرات) | name, national ID, ID/passport, profession + grade, daily rate, start date, readiness, notes |
| E-9 | **Opening balances** | as-of date; **advance *plans* with posted/unposted installments**, withheld-but-unvouchered amounts, suspense balances, leave per type **with contract-year anchor**, insurance wage, hire date (+ enrolment date if `DD-6` requires); **reconciliation against control totals** *(v1.1: plan-level, not a single number — §5.11)* |
| **E-10** | **End of service** *(v1.1)* | service computation from `hire_date`, last wage, template applied, accrual to date, settlement on termination — P5 delivers EOS and v1.0 gave it no screen |

### 6.3 Rostering

| # | Screen | Key content |
|---|---|---|
| R-1 | Shift types | window, crosses-midnight, nominal hours, **handover moment** |
| R-2 | Cycle definitions | length, boundary day, shift sequence (fixed/flipping), transition-day rule |
| R-3 | Pattern registry | scoped by (site/department, period); generated vs authored; **deduplication finder** |
| R-4 | **Yearly plan** (Phosphate) | 403-day plan view; generate monthly slices; boundary-day splits visible |
| R-5 | **Assignment timeline** | per employee, dated segments on a calendar strip; drag to split; conflicts blocked |
| R-6 | **Flip** | scope (site/department/person), effective date, new pattern, transition-day rule, reason; **preview of المطلوب and pay impact**, list of approved days that will re-open |
| R-7 | المطلوب view | per person/month, derived, with the segment breakdown that produced it — **read-only by construction**; shows المطلوب **and** `roster_hours` side by side, because they differ by the public holidays and confusing them is `PRD-INV-22` |
| **R-11** | **Transition days** *(v1.1)* | the `transition_day_override` rows a flip generated: date, outgoing/incoming pattern, hours, rule applied — read-only, generated, and the audit trail for the 6-hour boundary day |
| R-8 | Special months | month, pattern, value-or-ratio, payroll face, billing face |
| R-9 | Client roster declaration | imported client plan (D/N/OFF, "12*2") and its mapping to internal patterns |
| R-10 | **Roster variance** | client-declared coverage vs employed reality, priced (`BR-24`) |

### 6.4 Attendance — the heart of the product

| # | Screen | Key content |
|---|---|---|
| **T-1** | **Monthly attendance grid (employee × day)** | **the most-used screen in the system.** Sticky header, frozen name column, `font-mono` compact cells; semantic tints — absence red-light, approved leave blue-light, PH amber-light, rest slate-light; **manual-adjustment corner mark**; source flag per cell; **F2 = enter attendance** (`DS-56`, `DS-57`, `DS-55`) |
| T-2 | Daily department sheet | one department, one day; the suggested **segment** (IN/OUT) pre-loaded per row, `Enter` accepts it, editing opens a segment sheet; exempt rows greyed; device or mixed days read-only; sign-off (PD-673 R1, R5) |
| T-3 | Weekly department sheet | same, one week |
| T-4 | Per-employee month | one person across all contracts; per-contract split visible |
| T-5 | Import console | batch list, source, window, row counts, quarantined, **cleaning report**, re-run |
| T-6 | **Punch inspector** | raw punches for a person/day, pairing decisions, exact seconds, the repair that was applied and by whom |
| T-7 | **Review queues** | unpaired · orphan · >20 h span · >16 h and >24 h person-day · attribution ambiguous · unknown badge · **foreign candidate** · **department-string mismatch** · roster mismatch · **midnight/PH choice** (both computations **priced**) · punch-state breach · cross-statement duplicate · **unauthorised overtime** · **geographic implausibility** · **negative rest gap** · **advance recovery**. Aged with **due dates and escalation** (`A-19`), assignable, each with the candidate computations where a choice is required |
| T-8 | Adjustment/override entry | **adjustments, not attendance**: `discretion` ↑ (reason, note, `BR-16` ceiling above the day's effective segment seconds) · `approved_reduction` ↓ (reason, approver); from → to hours, actor. **The hours-only "correction" is retired — a correction of what happened is a segment change (PD-673 R8)** |
| T-9 | Signed daily sheet | generated per client template, both-party signature blocks (`FR-ATT-7`) |
| **T-10** | **Offline capture** *(v1.1, touch)* | the supervisor's actual working surface at a site with «ما فيها بث»: today's department, the suggested **segments** pre-loaded (IN/OUT per row, offline-composed, never an hours total), edit exceptions, sign off — **fully functional with no connection**. §7.2 specifies it and P3 delivers it; v1.0 listed no screen for it (PD-673 R1) |
| **T-11** | **Sync & reference-data status** *(v1.1, touch)* | outbox depth, last successful sync, **age of the cached roster slice** with an explicit staleness warning, conflicts awaiting review. §7.2's staleness rule is meaningless without a surface that shows it |
| **T-12** | **Device health** *(v1.1)* | per device: last successful pull, punches in the last 24 h, failures, silent-since alerts. §7.7 requires the alert; a silent device is indistinguishable from a site with no attendance |
| **T-13** | **Roster/attendance mismatch** *(v1.1)* | the three-way comparison §7-11 requires: assigned pattern vs client-declared roster vs actual punches, with a configurable tolerance — JPMC's rest-day shifts and Tadamon's 260-vs-310 are the reference cases. v1.0 had the queue-kind literal and no detector |

#### 6.4.1 T-1 in full — the monthly attendance grid *(new in v1.1)*

Every other screen in this catalog can be a row in a table for now. This one cannot: it is the screen the payroll accountant lives in, it is where adoption is won or lost, and a single row of "key content" is not enough to build it from. The questions below were all unanswered in v1.0 and each of them changes the component.

**What a row is.** A row is a **contract**, not a person. E-3 and T-4 already split by contract, and a person with two concurrent contracts genuinely has two different rosters, two different المطلوب figures and two different classifications on the same day (§5.4.4). Rows for the same person are visually grouped under one name header with the person's day totals on the group row — which is also where the >16 h and >24 h person-level alerts (§5.3.5) surface, since no single contract row can show them.

**What a cell contains.** Four facts, one cell, ~45 px wide, and a stated precedence so they never compete:

| Layer | Encodes | How | Precedence |
|---|---|---|---|
| Value | payable hours, derived from the day's segments | `font-mono`, LTR, 1 dp; blank = no record; absence, leave, rest, PH and exempt show as **day states**, never as a typed `0` (`PRD-INV-7`, PD-673 R10 — a zero must not look like a blank day) | always visible |
| Background tint | day kind / status | absence red-200 · approved leave sky-200 · PH amber-200 · rest slate-200 · out-of-roster violet-200 (owner, 27 Sep 2026: the -50s were indistinguishable) | 1 |
| Corner mark | manual adjustment or override applied | 4 px triangle, top-inline-start | 2 |
| Underline | source flag (`FR-ATT-11`) | solid = آلي · dashed = يدوي · dotted = مقترح · double = مرحّل | 3 |

Site colour (`DS-24`/`DS-53`) belongs to the **row group header**, not the cell — a fifth encoding inside 45 px is unreadable, and the site does not change day to day. **Locked (closed) cells** use the `DS-59` treatment: disabled styling plus a "مقفل" state on the column header, so a closed month reads as closed before anyone tries to type into it.

**Editing.** `F2` opens the cell editor in place. **PD-673 R1/R4: F2 is the segment editor, not an hours box — the typed-hours mode is removed.** The editor carries one to many IN/OUT rows per segment (`ends_next_day` for a midnight-crossing or 24 h segment), prefilled from the effective typed/accepted segments or the fresh roster suggestion; reason code and note appear when the edit is an adjustment (`T-8`'s fields inline rather than a modal round-trip). On a device segment the editor is read-only with a link to T-6, because superseding device evidence is a T-6 act only (PD-673 R7). `Enter` commits and moves down; `Tab` moves along the day axis; `Esc` reverts. `Ctrl+D` accepts the suggested segments. **Paste from Excel** is promised in §7.1 and needs its semantics stated here: a pasted block is matched by position, validated cell by cell, and presented as a **diff to confirm** — never applied silently, because a paste is the single fastest way to overwrite a month; a numeric cell pastes as a `discretion`, never as an attendance time (PD-673 R8).

**Totals are part of the screen, not a footer.** Per row: actual · **المطلوب** · basic · OT (authorised / unauthorised, §5.3.8) · rest · holiday. Per column: department day total and headcount present. Every total states its row count (`PRD-INV-9`) and is computed server-side over the full set, never over the rendered page — the 42,368 JOD hidden by a filter in case `L2` is exactly what that rule exists to prevent.

**A night shift renders once, on its entry day** (`BR-5`), with a crossing marker; when `BR-5a` splits it across a holiday boundary the cell shows the split in its tooltip and the trace. One physical night is one cell, because a supervisor counts nights, not calendar segments.

**Scale.** 456 rows × 31 days = **14,136 cells** in a shutdown department. Row virtualization is mandatory (TanStack Table + a virtualizer), the frozen name column and the day header are sticky, and the performance budget in §7.1 is stated against this size, not against a 30-person department.

### 6.5 Payroll

| # | Screen | Key content |
|---|---|---|
| P-1 | Cycle dashboard | departments × months, close state, blocking queue counts, target-day alert |
| P-2 | **Payroll run** | compute, per-employee results, error/blocked list (negative net, continuity, missing rule) |
| P-3 | **Version diff** | v1↔v2↔v3, per employee, per line, with reasons |
| P-4 | Payslip (السلب) | basic · rest entitlement · holiday allowance · OT by type · allowances · deductions with **both SS shares** · net · remaining advances; **"Why this number?" on every line**. *(v1.1)* For a multi-contract person this is the **person-level assembly** of sibling slips with a per-contract breakdown, showing which contract carries the person-level deductions (§3.2.6) — `FR-PAY-7` asks for one slip and the model produces N |
| P-5 | Leave requests & balances | request, approve, document, cap-at-balance indicator, tier applied |
| P-6 | Advances | request window, request, review (amount adjustable), approve, voucher, installments, **ledger reconciliation** |
| P-7 | Settlements & فروقات | typed categories, ± amounts, target period |
| P-8 | SS assessment | aggregated days across statements, coverage basis, pot vs actual wage warning, overrides |
| P-9 | **Free-date cycle** | declare start/end mode, population, work packages + POs, pay model, advance batch, per-month halves, single settlement |
| P-10 | Disbursement | payment instructions by channel; **held («موقف») list with suspense balances**; per-channel required-field validation; payment file export |
| P-11 | Close | propose → approve, department × month, snapshot, reopen with reason; **blocking queue items listed by kind with their owners** (`A-19`) |
| **P-12** | **Settlement assembly** *(v1.1)* | a person's slips — a free-date cycle's per-month halves and any concurrent-contract siblings — assembled into one settlement; `TRUNC` applied once; one payment instruction — §5.5.8. *(Distinct from P-7 «Settlements & فروقات», which edits `settlement_component` lines.)* |
| **P-13** | **Internal transfers** *(v1.1)* | «نقل» and «على راتبه» as explicit move transactions: source, target, hours or amount, decided by, reason — `IR-8`, `BR-18` |

### 6.6 Billing

| # | Screen | Key content |
|---|---|---|
| B-1 | Billing lines | classified hours priced at sale rates; billable flag; cost-charged-to department |
| B-2 | Invoice builder | per client/package/period; aggregated by title; non-labor lines; template preview |
| B-3 | Non-labor catalog | materials, tools, machinery, scaffolding, refractories with contract prices |
| B-4 | **Profitability** | revenue vs same-workers cost per contract/package/period, incl. special-month gap and roster variance |
| B-5 | AMCO-style billing sheet | 3 rows per employee, check-out-time OT rule (`billing_ot` parameters visible), daily sheet consolidation |
| **B-6** | **Credit notes & invoice revisions** *(v1.1)* | corrections against an issued invoice: source record, adjusting line, reason code, second approver, resulting document — `PRD-INV-19`, §5.7.1a |

### 6.7 Portals & reporting

| # | Screen | Key content |
|---|---|---|
| C-1 | Client portal — daily sheet | client-scoped sheet, route/history; approve or return with reason only at the client station; read-only attendance; per-sheet audit (§5.6) |
| C-2 | Client portal — monthly sheet | monthly grouping of daily sheets and their individual approval paths/actions |
| S-1 | Employee portal | own data, attendance, slip, advance balance, leave request |
| RP-1 | Report designer | semantic fields, filters (Layer-1 idiom), grouping, totals with row counts |
| RP-2 | Report runner & exports | run, schedule, Excel/PDF |
| RP-3 | **Exceptions & overrides ledger** | every deviation with actor, reason, delta — the report that replaces ~200 invisible cells |
| RP-4 | Audit explorer | entity timeline, before/after, reason, actor |
| **N-1** | **Notification centre** *(v1.1)* | in-system notifications are the only channel (`§4.11` rules out email dependency), so they need a surface: assignments, escalations, rejections, close-state changes, device-silent alerts. P6 delivers notifications and v1.0 listed no screen |

**Still missing by design, not by oversight:** the application shell itself — menu taxonomy, sidebar grouping, status bar (`DS-01`–`DS-08`) — is a single design deliverable in P0 covering all **81** screens above, not a row in this table. It is called out here so it is not mistaken for something this catalog already provides.

---

## 7. Non-functional requirements

### 7.1 Scale and performance

The data is small; the computation is not. Sizing from `§4.11` and the corpus:

| Dimension | Volume | Peak |
|---|---|---|
| Permanent employees | ~650 | — |
| Surge population | +456 mobilized at once | one settlement ≈ 74,850 h / 165,604 JOD net |
| Sites / clients | ~13 active | — |
| Punch events | ~2,000–2,600/day | ~80,000/month |
| Attendance records | ~20,000 person-days/month | ~34,000 during a shutdown |
| Payslip lines | ~15–25 per payslip | ~25,000/month |
| Concurrent staff users | ~30 | ~60 at close |

**Every budget below states the dataset it is measured against** *(v1.1 — v1.0's budgets were unfalsifiable: "one department" is 30 people or 456 depending on the month, and "profitability report" named no scope at all).* All are measured against a **seeded three-year dataset**: ~2.9M punches, ~720k attendance records, ~900k resolution traces, three shutdown cycles.

| Target | Dataset | Budget |
|---|---|---|
| Monthly attendance grid, first paint | **456 rows × 31 days = 14,136 cells** (shutdown department) | < 1.5 s |
| Monthly attendance grid, first paint | 40 rows × 31 days (typical department) | < 600 ms |
| Grid cell edit → persisted + reclassified | any | < 300 ms |
| Paste-from-Excel into the grid | 456 × 31 block, validated | < 3 s to the confirm-diff |
| Full payroll run, one department | 456 employees, ~25 lines each | < 30 s |
| Full payroll run, all departments | ~1,100 employees | < 5 min (background job with progress) |
| المطلوب recomputation after a flip | 456-person cohort, one month | < 2 s |
| Import of one BioTime month | ~80k punches incl. cleaning and pairing | < 3 min |
| Profitability report | one commercial contract, 12 months, three years of history in the table | < 60 s |
| "Why this number?" trace retrieval | three-year trace table | < 200 ms |
| Client-portal daily sheet, first paint | 456 rows | < 1.5 s |

**These are tested, not asserted** — §8.5 makes performance a validation layer with its own gates in P3, P5 and P7. A budget nobody measures is a wish.

**Bulk entry is first-class**, not an afterthought: keyboard-driven grid entry with F2/F3, paste-from-Excel into the grid with validation and a confirm-diff (§6.4.1), and per-department daily/weekly bulk screens. The mobilization register alone runs to 364 rows in one sitting.

### 7.2 Offline and synchronization (AD-4)

**Scope of offline: attendance capture only.** Payroll, billing, configuration and approvals beyond the first station require connectivity. This is deliberate — an offline payroll run cannot resolve rules against a version it may not have.

```
Reference data (read-only, cached):  employees in scope · contracts · today's roster slice
                                     · suggested fill · reason codes · leave state
Captured offline:                    attendance records, adjustments, supervisor sign-off
Transport:                           command outbox, each command carrying a
                                     client-generated idempotency key
On reconnect:                        replay in order; server is authoritative;
                                     conflicts (the same person-day edited centrally
                                     meanwhile) → review queue, never last-writer-wins
Staleness:                           the client shows the age of its reference data and
                                     DEGRADES rather than refuses when the roster slice
                                     is older than a configurable window (default 7 days)
```

Records created offline keep `source_flag` and carry both the local capture time and the sync time; the audit event records both. **Last-writer-wins is prohibited on money-bearing data** — a silently overwritten attendance edit is exactly the class of failure §1.1 catalogues.

**Degrade, never refuse** *(v1.1)*. v1.0 said the client "refuses to suggest fill from a roster slice older than 7 days", which fails on precisely the trip it was written for: Shidiya is a 4.5-hour drive with «ما فيها بث», and a tablet that last synced ten days ago must still be able to record a day's attendance. A refusal there does not protect the data — it sends the supervisor back to paper, and paper is what this system exists to replace. So:

- **Capture always works.** A stale client still records attendance; the records carry `source_flag = يدوي` rather than `مقترح`, and the suggested fill is shown greyed with its age rather than pre-applied.
- **The staleness is on the record, not just on the screen.** Records captured against a reference slice older than the window are tagged, and on sync they are re-validated against the authoritative roster; any that disagree go to the review queue instead of being trusted.
- **Sync-before-you-drive is a workflow, not a hope.** T-11 shows the reference-data age and a one-tap refresh, and the tablet warns when the age approaches the window while a connection still exists — in town, before the drive, which is the only moment the warning is actionable.

**Two operational realities to design for rather than discover.** Uncommitted capture lives on a tablet covered by no RPO — so the outbox is durable across app restarts, sync is attempted opportunistically, and the depth of the outbox is visible on T-11 rather than buried. And **PWA storage on iPadOS can be evicted** by the OS under storage pressure; the client therefore treats its cache as disposable and its outbox as sacred (separate stores, outbox written first and synced first), and device-provisioning guidance for supervisors' tablets is part of P3's deliverable, not an afterthought at rollout.

### 7.3 Security and permissions

- Staff and **external client reps live in separate identity realms**; a client rep can never be granted a staff scope by configuration error.
- **Field-level visibility** (`§4.9`) is a first-class permission dimension, not a UI convenience — salary, registered insurance wage, national ID, and bank coordinates are each independently maskable per role. Enforced server-side (projection filtering), with the UI reflecting rather than implementing it.
- Data scopes: client → site → department, resolved per user, applied as a mandatory predicate on every query in the operations and money modules.
- **Segregation of duties** enforced where money moves: hold vs release (`PRD-INV-14`); close proposal vs close approval; advance approval vs voucher issuance; rule authoring vs rule activation.
- Secrets (device credentials, bank file keys) in a managed secret store, never in configuration tables.
- All access to person-identifying data is audited, including reads of the employee file by non-owning roles.
- **The authorisation matrix is tested, not merely described** *(v1.1)*. Eight roles × ~15 modules × field-level visibility is the surface that decides whether a client rep can see another client's national IDs, and v1.0 listed the controls without a single test behind any of them. An **authorisation invariant suite** — every (role, scope, entity, field) combination asserted allowed or denied, generated from the matrix so it cannot drift from it — ships with P1 and grows with P6. It belongs in §8 alongside the money invariants; a permission defect and a payroll defect are the same class of failure with different victims.
- **A threat model in P0** (once `DD-2` sets the perimeter) and an **external penetration test before P9**, scoped to the client portal and the payment-file path.

### 7.4 Audit, retention, evidentiary handling (AD-3)

Records are **potential court evidence**. Therefore:

- **No hard delete anywhere** (`PRD-INV-10`); archival is a status transition.
- The audit log is **append-only** at the database-grant level, records `before`/`after`, actor, role, reason, station and IP, and is itself never editable.
- **Original device data is immutable**: raw punches and the imported source files are retained as received; every transformation is a derived record with a link back.
- **Retention duration is deferred** (س35) — the system supports indefinite retention with a configurable archival tier; the policy is the customer's to set.
- Reports and payment files are reproducible from their snapshot: a payroll run stores its rule snapshot and input snapshot, so any historical figure can be regenerated and shown to be unchanged.

**Partitioning and archival are P0 schema work, not a later concern** *(v1.1)*. "Indefinite retention with no hard delete" plus "audit every read of an employee file" is a growth commitment, and v1.0 promised a configurable archival tier while designing none. The three tables that grow without bound, sized from §7.1:

| Table | Growth | Treatment |
|---|---|---|
| `punch_event` | ~80k/month ⇒ ~1M/year | range-partitioned monthly on `punched_at` |
| `resolution_trace` | one JSONB per payslip line × 3 versions ⇒ **~900k rows/year** and the largest by bytes | range-partitioned monthly on `computed_at`; steps compressed; oldest partitions moved to a cold tablespace, never dropped |
| `audit_event` | unbounded — it records reads as well as writes | range-partitioned monthly; read-events subject to a shorter cold-tier threshold than write-events, since they carry less evidentiary weight |

Partitioning is trivial at schema-creation time and a downtime event to retrofit — which is the whole reason it is stated here and gated in P0 rather than left to P8's "archival tier".

### 7.5 Localization, RTL, and typography

Governed by `design-guidelines.md`; the load-bearing items:

- **Full RTL flip** (`DS-50`): sidebar on the right, tables right-anchored, directional icons mirrored.
- **Numbers, amounts and hours stay LTR** inside Arabic context with `font-mono` (`DS-51`) — rates, decimal hours (207.75), JOD amounts, job numbers, badge numbers.
- Arabic font with real weight support (IBM Plex Sans Arabic or Cairo) at the same density sizes (`DS-52`).
- **Site/project colours** replace the reference model's department colours on roster and statement screens; **employment-type colours** (شهري · شفتات · يوميات · مقطوع) on cards and badges (`DS-53`).
- **Negatives always red-500 and `font-mono`; every settlement item carries its category badge** (`DS-58`) — required because فروقات are typed, not free numbers.
- **Closed statements read as closed at a glance** (`DS-59`): disabled field styling + a "مقفل" badge + dark window header. Locking must be *visible*, not discovered through an error message.
- **Density rules `DS-10`/`DS-11` are load-bearing too** and belong in this list: §6 and §1.7 both depend on them and v1.0 omitted them here.
- **Three DS rules are suspended in Arabic contexts** (§6.0): `DS-12`/`DS-21`/`DS-41`'s `uppercase` and `tracking-widest` — Arabic has no letter case and letter-spacing breaks glyph joining. They still apply to Latin strings (codes, IBANs, job numbers), which are `font-mono` and LTR already.
- **The day axis is LTR inside an RTL page** (§6.0). This is a layout law, not a per-screen choice.
- **Digit set: Western Arabic numerals (0–9) everywhere**, in UI, exports and PDFs — matching every source document in the corpus and every bank file format. Arabic-Indic numerals are not offered, because a mixed corpus is worse than either choice. *(v1.1: `DS-51` said "LTR numerics" and never said which glyphs.)*
- English is available for interface chrome; the **portal language for foreign client reps** is a second-tier decision (§11).
- **Bidi correctness is verified where it silently breaks, not where it is obvious** *(v1.1)*: the two paths with no browser to catch mistakes are **Playwright-rendered PDFs** and **ExcelJS exports**. Both get a bidi regression suite — Arabic text with embedded LTR numerics, mixed-direction table cells, RTL column order — attached to P8. Screen RTL is checked continuously; paper and spreadsheets are checked by nobody unless this is written down.

### 7.6 Availability, backup, disaster recovery

| Item | Target |
|---|---|
| Availability (business hours) | 99.5% |
| RPO | ≤ 15 min (streaming replication + WAL archiving) |
| RTO | ≤ 4 h |
| Backup verification | automated monthly restore drill into the staging environment |
| Payroll-close window | no planned maintenance during a department's close window |

Object storage (documents, import files, generated PDFs) is versioned and included in the backup set — those are evidence.

### 7.7 Observability

- **Business-level metrics first:** open review-queue items by kind and age · continuity violations blocked · overrides per period per actor · negative-net halts · quarantined badges · unpaired-punch rate (the ≥99% target) · payroll run duration · close cycle time per department.
- Structured logs correlated by `trace_id` — the same identifier that carries the resolution trace, so a support question ("why did this man get this number?") and an engineering question ("what did the run do?") resolve through one key.
- Every scheduled device pull reports success/failure per device; a site that has not reported in N hours raises an operational alert, because a silent device is indistinguishable from a site with no attendance.

---

## 8. Validation and acceptance strategy

This is the section that decides whether the system is trusted enough to pay 650 people. It has **five** layers — v1.0 had four and measured none of its own non-functional budgets — and the second one is unusual and is the strongest asset this project has.

### 8.1 Layer 1 — The invariant suite

Every entry in §3.3 (`PRD-INV-1` … `PRD-INV-22`) has a test that attempts the violation and asserts it is **structurally impossible**, not merely absent. These tests run on every commit and are the definition of done for Phase 0–5.

Examples: attempt to persist a `day_classification` whose buckets don't sum → constraint error. Attempt to add a `required_hours` column → CI failure. Attempt to release a hold as the user who applied it → permission error. Attempt to activate a rule set with a cohort matching zero rules → activation blocked with the cohort named.

> **Two invariants are partly detective and the suite must not pretend otherwise** *(v1.1)*. `PRD-INV-4`'s per-record half is preventive (a unique constraint); its cross-record half — the same hours reaching payroll through two different records in two statements — is a **detector into the review queue**, because the legitimate and the illegitimate case are distinguishable only by intent, which is what `internal_transfer` records. `PRD-INV-9` is likewise enforced by construction in the query layer rather than by the schema. Their tests assert *detection*, not impossibility, and the acceptance report states the difference. An invariant suite that overstates its own strength is the same failure mode as a continuity column nobody reads.

### 8.2 Layer 2 — The corpus parallel-run gate

**We have something almost no payroll project has: 12 verification units that reproduce every computed cell of every customer payroll file to 1e-9, plus an enumerated ledger of ~200 hand-override cells with rule-value and delta.**

The gate: **run the new system over the same raw inputs, for the same months, and reconcile every difference against a closed ledger of explanations.**

```
for each of the 12 corpus units (6 × May 2026, 6 × July 2026):
    load raw inputs (roster, punches, salaries, ledgers) into the parallel-run environment
    configure the site profile to match that site's observed parameters
    run the payroll
    diff system output against the customer file, cell by cell
    every difference MUST fall into exactly one bucket:
        (a) a documented manual override from the exception ledger
            -> the system reproduces it as a FLAGGED OVERRIDE with a reason,
               and the amount matches
        (b) one of the six reported financial findings, which the system
            DELIBERATELY computes differently
            -> the delta must equal the reported figure, to the cent
        (c) a rounding/rule difference traceable to a configuration choice
            -> documented and accepted, or the configuration is wrong
        (d) anything else
            -> A DEFECT. Blocks the phase.
```

Bucket (b) is the elegant part: the findings become **positive test assertions**, because we know their exact values. The table below carries **ten rows: the six findings of §11.4, three further differences the design introduces deliberately, and one flagged override** — v1.0 presented nine rows as "the six findings", which is how two of them ended up with no delta at all. **Every row must state which share of which line the delta is measured on** *(v1.1 — v1.0's table had seven rows for "the six findings", two of §11.4's six carried no delta at all, and one row's figure was measured on a different line from the one a cell-diff sees; bucket (b) demands agreement "to the cent" and cannot be satisfied by an ambiguous assertion).*

| # | Finding | Measured on | Expected system-vs-file delta |
|---|---|---|---|
| 1 | JPMC July: OT link deleted on 7 monthly rows | overtime line, 7 rows | system pays **+385.5 h ≈ +1,185 JOD** |
| 2 | Golden May: Friday 29 inside Eid paid twice, 8 people | rest/holiday lines, 8 rows | system pays **−64 h total** (8 h each) **≈ −142.74 JOD**. ⚠ Compute against Golden's actual attendance types before asserting: if the eight are daily-wage, `BR-6a` does not apply and the guard is `PRD-INV-4` — see §5.5.3 |
| 3 | Cementra: SS skipped | `ss_employee` line (per affected person, summed over the population) | **+7.5 % of each pot** on `ss_employee`, and **+14.25 %** on the display-only `ss_employer_display`. v1.0's single "+217.50" was the *combined* 21.75 % on a 1,000 pot — a figure that appears on **no** line a cell-diff against the customer file can see. The head-count and the pots come from the file; the assertion is per line, per person |
| 4 | GAS: wrongful SS + undeducted advances | `ss_employee` / `advance_repayment` | **−43.50 JOD** SS, **+200 JOD** deduction |
| 5 | Tadamon: annual leave computed then dropped from gross | gross | system pays the omitted allowance |
| 6 | Phosphate: leave denominator ÷240 instead of ÷(8 × month days) | `leave_pay` line, 31-day months | ⚠ **The delta depends on the population and must be established before it is asserted.** If the affected employees are `monthly`, ÷240 overpays 3.33 % and the system pays **3.23 % less** (the reciprocal is not the same number). If they are `shifts` — §4.3 places Phosphate under `shifts`, المطلوب 168–204 — then §5.5.4's formula gives `12 × salary ÷ 168 = salary/14` against the file's `salary/30`, and the delta is an order of magnitude larger. Same population defect as row 2; v1.0 carried it in both |
| 7 | **456 shutdown workers with no social security at all** | `ss_employee` lines, shutdown cycle | ⚠ **no expected delta was ever computed.** It must be, before P5's gate can pass: coverage per §5.5.6 across the cycle's two calendar-month halves, summed. Until then this is bucket (c), not bucket (b) |
| 8 | **Registered pots diverging from actual pay, both directions** | none — no money moves | asserted as **warnings raised with reasons required**, not as a delta. Counted and named in the acceptance report |
| 9 | Shutdown r418 نورالدين: hand rate 20 vs all sources 40 | daily rate | reproduced as a flagged override (**−313.33**), not as a fact |
| 10 | **GAS: premium denominator** — `BR-3` deliberately moves premiums from `÷248` onto the basic denominator | OT / PH / rest-day lines at GAS | ⚠ **v1.1 adds this row.** `PRD-INV-16` *forbids* configuring GAS's observed inversion, so §8.2's instruction to "match that site's observed parameters" cannot be followed there — every GAS premium cell differs **by design** and needs an expected delta, or the unit fails its own gate on a difference the document intends. Delta = `premium_hours × salary × (1/المطلوب − 1/248)`, computed per employee from the file |

> ⚠ **Read the caution in `requirements.md` §11 before using the scripts.** The verification scripts reproduce the files **bug-for-bug** — broken self-checks, filtered totals and all. **They are evidence extractors, not reference implementations of payroll rules.** The gate compares against the *customer files*, using the scripts' exception ledgers as the explanation source; it does not treat script output as correct behaviour.

Two coverage caveats to state honestly: **FILO night-split ingestion has no verification unit yet** (Phase 3 must build one), and **Cementra and JPMC have no machine attendance evidence at all** while Tadamon's grid is template-generated — so for those sites the gate proves *computation*, not *input truth*. That distinction is `requirements.md` §2's evidence ladder and must appear in the acceptance report, not be quietly averaged away.

### 8.3 Layer 3 — The case bank

`§10` of the requirements declares its Excel-derived cases to be **stable references for acceptance tests**. Each becomes a named automated test.

| Group | Cases | Proves | Phase gate |
|---|---|---|---|
| **A** Identity & contracts | A1–A10 | four parallel ID chains · multi-contract persons · name-key breakage · effective-dated titles · merge · hire dates | 1 |
| **B** Rosters & patterns | B1–B9 | pattern scoping by site **and** month · the 403-day decode with 58/58 boundary Sundays · personal patterns · month-boundary reassignment · 16 h shifts · rest-day diversity | 2 |
| **C** Attendance & punches | C1–C10 | cleaning parameters · noise pairs · 260 midnight crossings incl. 9 across July→August · FILO night re-pairing · device pathologies · inconsistent repair · no-rounding-rule · foreign-contractor filtering · check-out-time OT | 3 |
| **D** Classification & OT | D1–D7 | daily-wage flat-dinar OT · **multi-contract 496 h with zero OT** and its person-day counterpart · deleted-OT detection · personal flat rates and multipliers · the premium-denominator inversion | 4 |
| **E** Rest pay & holidays | E1–E12 | the monthly golden case (Waleed 600→599) · allowance stacking · discontinuity forfeiture · the two-rest-day 9.6 case · the stepped weekly formula and its windows · manual generosity as override · the double-dip violation · the denial cutoff · PH/absence interaction | 5 |
| **F** Leave | F1–F6 | the ÷3 identity · full-rate site with cap asymmetry · the ÷2 site · leave-as-filler · silent denial becoming a reasoned override · the mass-grant migration flag | 5 |
| **G** Social security | G1–G8 | six thresholds becoming six configurations · cross-statement day aggregation · enrollment-over-formula · **zero-vs-blank deciding money** · pots diverging both ways · one subscription per person · counter-range | 5 |
| **H** Advances | H1–H7 *(v1.1: the requirements' Group H is H1–H7; v1.0's gate cited H1–H10)* | cross-cycle aggregation · multi-advance and recovery · ledger reconciliation · voucher keys · policy-by-deletion · installment/balance rules · cancelled advance as override | 5 |
| **I** Channels & statuses | I1–I7 | channel set at scale · «على راتبه» routing · **a hold that actually holds** · wallet schema · status/channel separation · channel volatility | 5 |
| **J** Shutdown cycle | J1–J6 | free-date cycle mechanics · package/PO dimension · flat engine **with classification still running** · source-vs-consolidation authority · two price layers · permanent-staff bridging | 5 |
| **K** Billing & parallel sheets | K1–K6 | sale-rate statements · billed-not-paid persons · the AMCO evidence chain · SV substitution · the billable flag | 7 |
| **L** Data quality | L1–L10 | headers lying about semantics · filtered totals · shifted-row references · stale template blocks · off-by-one dates · fully manual rows · overrides · broken text dates · unit ambiguity · unexplained anchors | continuous — each is a **negative** test |
| **M** Workflow & access *(new in v1.1)* | authored, not corpus-derived | daily-sheet subject · dated chains at client, site or department level (most specific wins) · required/skippable routing and actual-path rejection · full-chain payroll/billing gates with fingerprint invalidation · per-sheet batch evidence · delegation and dual approval · **the authorisation matrix: every (role, scope, entity, field) allowed/denied** · external re-verification lapse · contract expiry cascading to portal accounts | 6 |

> **Group M exists because P6 was the only phase in v1.0 with no case bank at all.** Approvals, external identity and the client portal were gated by "rejection semantics exact" and payroll "demonstrably" proceeding — both author-judged. These cases have no corpus behind them, so they are *authored* rather than extracted, and that is stated rather than hidden: an authored case is weaker evidence than a reproduced cell, and the acceptance report says so.

### 8.4 Layer 4 — Pilot and UAT

1. **Single-site pilot**: **Phosphate**, because it is the only site that is machine-backed (99.6% of 1,054 attendance cells match punch-derived days) and it exercises the hardest rostering path (403-day plan, 6-hour boundary days, flips, المطلوب 168–204).
2. **Parallel run**: at least **two full months** where the system and the Excel process run side by side, differences reconciled weekly through the §8.2 bucket rule. Payment continues from the existing process until the ledger of differences is empty of bucket (d). **Budget this honestly: it doubles the payroll team's monthly workload for the duration**, and that is customer effort, not vendor effort — see §9.
3. **Configuration UAT (`G3`)**: a Tajwal payroll accountant configures a new site from the nearest profile, unaided, and the dry run matches **a written expectation recorded before the run** — *v1.1: "matches their expectation" is not a testable gate if the expectation is only in their head.* **If this fails, the guardrails failed**, and that is a release blocker rather than a training issue.
4. **Operational UAT**: a supervisor completes a full week of offline capture at a remote site, including a stale-reference-data day, and syncs without loss.
5. **Statutory revalidation** *(new in v1.1)*: the corpus is May and July **2026**, and at go-live the evidence is 16–18 months old. Before cutover, the shipped statutory defaults — SS ceiling and rates, minimum wage, income-tax brackets, leave tiers — are re-checked against the values in force **at go-live**, and the parallel run uses those, not 2026's. Nothing else in §8 or §9 would have caught this: every gate compares against 2026 files, which is correct for proving the *engine* and useless for proving the *parameters*.

### 8.5 Layer 5 — Performance, security, and access *(new in v1.1)*

§7.1 states eleven performance budgets and §7.3 states a security posture; v1.0's four validation layers measured **none of them**. Correctness testing that ignores whether the system is usable at shutdown scale, or whether a client rep can read another client's national IDs, is not a complete acceptance strategy.

| What | How | Gate |
|---|---|---|
| **Performance** | a seeded three-year dataset (§7.1) in the parallel-run environment; each budget an automated assertion | P3 (grid, import), P5 (payroll run), P7 (profitability) |
| **Authorisation matrix** | generated from the role/scope/field matrix so it cannot drift from it; every combination asserted allowed or denied | P1, extended P6 |
| **Threat model** | once `DD-2` fixes the perimeter | P0 |
| **Penetration test** | external, scoped to the client portal and the payment-file path | before P9 |
| **Accessibility** | contrast and focus audit against the density tokens (`text-xs` base, `text-[9px]` badges, slate-400 on white all need checking); keyboard path for every action on T-1; no meaning carried by colour alone | P0 tokens, per-phase audit |
| **Bidi in exports** | Arabic + embedded LTR numerics through the PDF and Excel paths (§7.5) | P8 |
| **Disaster recovery** | a **measured** failover: RTO ≤4 h demonstrated, not asserted; MinIO restore included | P9, pre-cutover |

---

## 9. Delivery plan

**Assumed team shape** (state and adjust): 1 tech lead · 3 backend · **3 frontend** · **2 QA/analyst** · 1 BA/PM who owns configuration and the customer dependencies. Durations are indicative for that shape; the **sequence and the gates are the real content** and do not change with team size.

> ⚠ **v1.1 rebuilt this plan's arithmetic. v1.0's schedule did not satisfy its own final gate, and four of its assumptions did not survive being multiplied out.**
>
> **(1) Durations are calendar days**, stated explicitly — v1.0 left `45d` ambiguous between calendar and working days, which is a six-month error bar in a fifteen-month plan.
>
> **(2) P9 was arithmetically impossible.** Its gate is "bucket (d) empty for **two consecutive months**". A month's result exists only after that month closes (+~3 working days per §1.6) and is reconciled: `30 + 15 + 30 + 15 = **90 days minimum**` — *before* the Phosphate pilot, configuration UAT (`G3`, a release blocker), operational UAT, statutory revalidation, training across 13 sites × 5 stations, DR rehearsal, and cutover. And the gate has **zero defect tolerance**: one bucket-(d) finding in month 2 restarts the counter, costing ≥45 days. P9 is now **165 days**.
>
> **(3) Two front-end assumptions were off by a factor.** v1.0 gave 2 FE ≈ 566 effective days for **81 screens** — 7 days each, in a set containing a Crystal-Reports replacement (RP-1), a rule targeting builder (A-10), a 403-day plan view (R-4), a drag-to-split timeline (R-5), an offline PWA, and T-1. Those six alone are 180–250 days. Hence 3 FE and an explicit shell deliverable in P0. Likewise **1 QA could not own the case bank's 98 cases, 22 invariants, 12 parallel units, the new Group M, the authorisation matrix, and UAT for 81 screens** at 2.8 days per case with no regression, exploratory, performance or security time.
>
> **(4) There is now a stabilisation phase and a contingency.** Nine phases with zero float, no integration/hardening window, no defect-fix allowance and no hypercare is not a plan, it is a hope with dates on it.
>
> **And two dependencies were inside the phases that needed them:** `DD-1` (backend stack) sat in P0's *exit* gate while P0 delivers the schema, the rules core and the audit spine — all stack-dependent from day one; and `DD-2` (hosting) carries **8–12 weeks of hardware procurement lead time** that appeared nowhere. Both move to a pre-P0 mobilisation phase, **PM** — the id avoids the screen id `P-1`.

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat %b %Y
    section Mobilise
    PM Stack + hosting decision, procurement, team   :pm, 2026-09-01, 30d
    section Foundation
    P0 Platform, rules core, audit, shell            :p0, after pm, 55d
    section Core
    P1 Org, identity and IAM                         :p1, after p0, 45d
    P2 Rostering and required-hours                  :p2, after p1, 60d
    P3 Attendance and ingestion                      :p3, after p2, 70d
    P4 Classification                                :p4, after p3, 40d
    section Money
    P5 Payroll engine                                :p5, after p4, 90d
    P6 Workflow, portals and access                  :p6, after p4, 60d
    P7 Billing and profitability                     :p7, after p5, 50d
    section Launch
    P8 Reporting and migration                       :p8, after p7, 50d
    P8b Hardening and integration                    :p8b, after p8, 30d
    P9 Pilot, parallel run, cutover                  :p9, after p8b, 165d
    P10 Hypercare                                    :p10, after p9, 60d
```

**Critical path: 685 calendar days from 2026-09-01 ⇒ go-live 17 July 2028, plus 60 days of hypercare** — against v1.0's implied 2027-11-25, which was **five days before a month end, inside the close window §7.6 forbids maintenance in**. A 15 % contingency on top puts the honest range at **Q3–Q4 2028** (788 days ⇒ 2028-10-28). This is not a slower plan; it is the same plan with the arithmetic done. Compressing it means cutting scope explicitly — the candidates are billing (P7) and the report designer (P8), both of which can follow a payroll-only go-live — not shortening gates.

| Phase | Delivers | Exit gate (all must hold) | Blocked by |
|---|---|---|---|
| **PM — Mobilise** *(v1.1)* | `DD-1` backend stack · `DD-2` hosting + **hardware procurement started** · environments · team onboarded · threat model · report-template escalation to the customer | Both decisions **recorded in §2.4/§2.5**; procurement ordered; four environments reachable | — |
| **P0 — Foundation** | Repo, CI, schema baseline **including partitioning**, **IAM kernel** (`user`, `role`, `scope`, `field_visibility`, realms), **audit spine**, effective-dating primitives, **rules engine core** (targeting · resolution · trace · versions · dry run · completeness check · **template versioning**), tags, money/hours value types, i18n + RTL shell, **the application shell and navigation taxonomy for all 81 screens**, design-system components incl. accessibility tokens | `INV-5`, `INV-10`, `INV-15` green. **And the rules engine is exercised for real, not trivially** *(v1.1 — v1.0's gate was "a trivial rule resolves and emits a trace", for the module every later phase inherits)*: a rule set with **overlapping targeting across ≥3 scope levels including a person-scope rule** resolves deterministically; a deliberate tie **halts** with both rules named (§4.2); the **completeness check rejects a seeded gap and a seeded ambiguity** with the cohort named (`INV-11`); a **dry run reports a per-employee money difference**; a template version change leaves an activated snapshot resolving unchanged | PM |
| **P1 — Org & identity** | Clients, commercial contracts, sites, **dated departments**, work packages, titles/grades, price lists, persons, employment contracts, ID mapping, merge, lookups, field onboarding, **external-user lifecycle** | Case group **A** green; `INV-8`, `INV-17` green; a person with 2 concurrent contracts is representable and queryable; **the authorisation matrix suite is green** (§8.5) | P0 |
| **P2 — Rostering** | Shift types, **cycle generator with handover splits**, pattern registry, **dated assignment segments**, **`transition_day_override`**, flips with transition rules and the optional compensation allowance, **المطلوب *and* `roster_hours` projections**, holidays, special months, client-roster declaration | Case group **B** green; the Phosphate 403-day plan regenerates A1 = 168/174/186/192/198/204 across the year **exactly**; 58/58 boundary Sundays; `INV-2`, `INV-3`, **`INV-22`** green; a single-employee mid-month flip executes end to end (**G4**) **and the transition day's outgoing hours appear in المطلوب** | P1 |
| **P3 — Attendance** | BioTime importer, **FILO importer + night re-pairing + its new verification unit**, cleaning engine, review queues **with SLA/escalation**, suggested fill, manual entry incl. **the monthly grid (T-1 per §6.4.1)**, source flags, adjustments/overrides, attribution chain, **overtime authorisation (§5.3.8)**, geographic-implausibility check, **offline PWA + T-10/T-11** | Case group **C** green; pairing ≥99% against `Transaction_July`; `INV-7`, `INV-18`, **`INV-21`** green; a week of offline capture **including a stale-reference day** syncs losslessly; **the T-1 performance budget met at 456 × 31** | P2 |
| **P4 — Classification** | `BR-1` engine, per-contract **and** per-person-day layers, continuity as a DB constraint, **midnight/PH split with `bucket_source` and mandatory choice**, multiplier matrix **incl. `rest_day_multiplier`**, authorised/unauthorised OT split, `BR-20` declared standard day | Case group **D** green; `INV-1` green; عتويل's 496 h produces 0 contract-OT **and** the correct person-day statutory overtime; a PH-crossing night reproduces both `bucket_source` computations and records the choice | P3 |
| **P5 — Payroll** | All six pay-model templates, `BR-6a` rest entitlement **with employment scoping, gap floor and weighted proration**, holiday allowance **as a template**, leave engine **with conditional tiers**, allowances, advances **+ recovery**, SS **+ allocation**, tax, EOS, settlements **as an entity**, `internal_transfer`, channels + statuses + suspense, versions + diff + close | Case groups **E, F, G, H, I, J** green; `INV-4`, `INV-6`, `INV-11`…`INV-14`, `INV-16`, **`INV-20`** green; **§8.2 parallel-run gate passes on all 12 units with an empty bucket (d)**; the payroll-run performance budget met | P4; **`DD-4`…`DD-7`, `DD-9`, `DD-14`, `DD-15` answered *before* the phase opens, not during it** |
| **P6 — Workflow, portals & access** | Dated client approval chains with SLA/escalation and required/skippable stations, sheet routing and per-sheet common-route batch, client and employee portals, **delegation and external-user lifecycle**, notification centre, two-step close | **Case group M green** *(v1.1 — this phase had no case bank at all)*; sheet-level routing with actual-path rejection and mandatory reasons; every department resolves to a valid dated chain (department, site or client); full-chain completion gates close, payment-run start/freeze and billing; audit/post-audit runs and previews remain available; the authorisation matrix green at portal scope | P4 (parallel with P5) |
| **P7 — Billing** | Dual pricing, invoice aggregation and templates, non-labor lines, billable flag + cost transfer, package/PO dimension, **AMCO `billing_ot` template**, **credit notes / invoice revision**, profitability, roster variance | Case group **K** green; one attendance record priced twice with **zero** double entry; **a corrected day after invoice issuance produces a credit note or a next-period adjustment, and `INV-19` is green**; profitability < 60 s on the seeded dataset | P5 |
| **P8 — Reporting & migration** | Report generator + semantic layer, fixed reports, **plan-level opening balances + reconciliation**, hire-date capture, override migration, PDF/Excel bidi suite | Reconciliation report matches customer control totals; **EOS returns a figure that a hand calculation confirms** *(v1.1 — "a real figure" passes on a wrong non-zero number)*; bidi suite green on PDF and Excel | P7; **⚠ new report templates from the customer** |
| **P8b — Hardening** *(v1.1)* | Integration, defect burn-down, performance tuning, penetration test, DR rehearsal, runbooks, training materials and environment | Open defect count below threshold; §8.5 gates green; **runbooks exist for the five failure modes below**; training environment stood up | P8 |
| **P9 — Pilot & cutover** | Phosphate pilot, **≥2-month parallel run**, configuration UAT, statutory revalidation, training, cutover | §8.4 **all five** layers; bucket (d) empty for two consecutive months; go/no-go criteria met | P8b |
| **P10 — Hypercare** *(v1.1)* | Elevated support, first two closes run with the vendor present, Excel decommission decision | Two closes completed without vendor intervention | P9 |

**Critical path:** PM → P0 → P1 → P2 → P3 → P4 → P5 → P7 → P8 → P8b → P9 → P10. **P2 and P5 remain the two phases where schedule pressure is most dangerous** — P2 because it is where the previous vendor died, P5 because it is where the parallel-run gate lives.

**Earliest useful value:** at the end of **P3** the customer already has device ingestion, cleaning, the monthly grid, and offline capture — a working attendance system replacing the most error-prone manual step, before any payroll runs. Consider shipping that as a supervised pilot.

**Runbooks are a P8b deliverable, drafted from P5** *(v1.1 — v1.0 had none, for a system that pays 650 people)*. The five that will actually be needed:

1. **A payroll run dies at employee 400 of 650.** Is the run resumable? Idempotent? §2.4 asserts transactional consistency and says nothing about restartability. Answer: runs are re-entrant, produce a new `payroll_run` row rather than mutating the failed one, and the failed run is retained as evidence.
2. **A device goes dark for five days across a month boundary.** Backfill path, the overlap-window re-pull, and the manual fallback with the correct `source_flag`.
3. **A wrong rule parameter is found after 300 payslips.** Guardrail 2 forbids editing the activated set, so recovery is: fork a successor version → dry run → activate → re-run → diff → فروقات for anything already disbursed. This sequence must be written down before someone improvises it at 11 p.m.
4. **A payment file has already been transmitted to the bank.** What is recallable, what becomes a suspense balance, what becomes next month's فروقات.
5. **A closed month must be reopened.** Who may, what re-approves, what re-invoices, what the audit shows afterwards.

**Customer dependencies that gate phases** (see §11): new report templates → P8 · BioTime credentials → P3 · Cementra device decision → P3 deployment config · control totals for reconciliation → P8 · income-tax brackets → **P5, and P5 cannot open without them** · June 2026 files → strengthens P5's gate.

**Customer effort is real effort and it is unbudgeted in v1.0.** None of the following is vendor work, and all of it lands on a payroll team that still has a payroll to run: **650 opening balances** at ~4 minutes each ≈ 45–65 person-hours · **~200 override migrations** · user provisioning across 13 sites × 5 stations · configuration UAT · training · and the largest by far, **a parallel run that doubles the payroll team's monthly workload for two or more months**. Name an owner on the customer side for each, in **PM**.

---

## 10. Risks

Carried forward from `requirements.md` §15 with the mitigation expressed as a design commitment rather than an intention.

| # | Risk | Impact | Mitigation in this design |
|---|---|---|---|
| **R1** | **Regression toward a stored المطلوب** — the exact failure that ended the previous vendor's engagement | Fatal to the engagement | `PRD-INV-2` as a CI check, plus P2's exit gate regenerating 168–204 across a year |
| **R2** | **The flexibility mandate's inverse failure**: a configuration surface nobody at Tajwal can operate without us | Silently wrong pay, at wider reach than Excel | The four guardrails are **phase-gated deliverables, not polish**; `G3` is a release blocker |
| **R3** | Manual migration replaces import-corruption risk with **hand-keying error across 650+ opening balances**, which leaves no trace to diff against | Wrong balances from day one | `FR-MIG-1` reconciliation against customer-supplied control totals; without that report there is **no check at all** |
| **R4** | Three sites (Cementra, JPMC/Shadeeh, AMCO) have **no machine attendance evidence**; Tadamon's is template-generated | Go-live baselines built on unverifiable numbers | Evidence ladder stated in the acceptance report; concurrency detection degrades **explicitly** (§5.4.5); Cementra device decision tracked as a design dependency |
| **R5** | **~200 manual-override cells are live money decisions with no audit trail** | Migrating them as facts launders errors into the new system | Migrated as **flagged overrides**, never as facts (§5.11) |
| **R6** | The statutory readings are **secondary sources, not law text** — notably the inference that شفتات and مقطوع are monthly-salaried for SS | Compliance exposure | Confirm with the customer's SSC account manager or counsel before coding; shipped as an overridable default with the override logged |
| **R7** | **v2 docs and the written customer answer round are not in the repo** — four v3 rules have v3 itself as their only evidence trail | Undetected requirement drift | Flagged at design review for each of the four; re-confirm at configuration |
| **R8** | The Fathom auto-summary of meeting 2 contains **two design-breaking errors** (rates-at-title-level inverted; OCR misquoted) | Wrong data model | **Never design from it.** Rates live on the contract (`FR-EMP-2`) |
| **R9** | Every "configurable" answer is a **deferred business decision that will return during configuration** | Schedule surprise | Scheduled explicitly in §11 with owners and the phase by which each must be settled |
| **R10** | New report templates have not arrived and gate P8 | Late-cycle rework of the report generator | Build the semantic layer and designer against the *fixed* reports first; escalate the template delivery now, not in P7 |
| **R11** | FILO night-split ingestion has **no verification unit** | An unchecked ingestion path feeding payroll | P3 deliverable, gated |
| **R12** | June 2026 files absent ⇒ cross-month continuity (balances, advances, «نقل») unverified | A class of month-boundary defects untested | Request the files; meanwhile construct synthetic month-boundary cases from May→July |
| **R13** | Float arithmetic creeping into money or hours | Cent-level drift that destroys trust in the whole system | `PRD-INV-5`: integer seconds, `NUMERIC`, value types, lint rule. *(v1.1: this is **not** the argument for choosing .NET — `decimal.js` behind a value type with a lint ban closes the hazard completely. Choose the stack on team depth, `DD-1`.)* |
| **R14** | Untracked v1-era gaps (invoice tax/numbering, profitability dimensions) documented in `analysis/docs-analysis.md` §B.4 | Late scope | Surface at each design review; §11 carries the known ones |
| **R15** *(v1.1)* | **The corpus is May and July 2026.** At go-live the gate evidence is ~20 months old; SS ceilings, minimum wage and tax brackets will have moved | The engine passes its gate and the *parameters* are silently stale — wrong pay on day one, with a green acceptance report | Statutory revalidation as an explicit §8.4 step before cutover; statutory values are effective-dated data, so the correction is configuration and not code — provided somebody is tasked with looking |
| **R16** *(v1.1)* | **P5's seven input decisions (`DD-4`…`DD-7`, `DD-9`, `DD-14`, `DD-15`) were due "P5"** — arriving during the phase they gate. Income-tax brackets are not in the corpus at all | The largest phase starts blind and reworks | All moved to "before P5 opens"; P5 does not open without them, and that is a schedule fact rather than a preference |
| **R17** *(v1.1)* | **Configuration and business decisions are counted as "one open question"** while §11.2 lists eighteen | The customer believes requirements are closed and is surprised by a decision round during configuration | §11.1 reframed honestly; §11.2 carries owners and phases |
| **R18** *(v1.1)* | **The parallel run doubles the customer's payroll workload for two months**, unbudgeted anywhere in v1.0 | The parallel run is quietly shortened or skipped — removing the single strongest piece of evidence this project has | Named customer owners in **PM**; P9 sized at 165 days with the effort stated |

---

## 11. Open items and decisions needed

### 11.1 One open *requirements* question — and eighteen business decisions that are not the same thing

*v1.1 reframes this section. v1.0's heading was "The one open question to the customer", and §11.2 then listed thirteen decisions on the next line (now eighteen). Both statements were true and the pairing was misleading: it invited the customer to believe the discovery phase had closed, when what closed was the question of **what shape the system must have**. What remains open is **what values go into it** — and those will arrive as a decision round during configuration whether or not anyone scheduled one (`R9`, `R17`).*

**The one open requirements question**, which is not about how the system should work:

> **Is there any statement, report or document you produce regularly today — for yourselves or for a client — that did not appear in the thirteen files you sent us?**

It survives because it points at a **function we may be missing**, not at historical numbers: one of the parallel sheets beside the payroll tabs may be a document they still produce (the JPMC family's hours derive from no source we can identify — case `K3`). **A missing parameter is a setting; a missing function is a rebuild.**

**And eighteen deferred business decisions** (§11.2), each of which is a value inside a model that already exists — so none of them changes the design, and every one of them changes somebody's pay. They are scheduled, owned, and gated, because the alternative is discovering them one at a time during P5.

### 11.2 Decisions we owe, by phase

| # | Decision | Owner | Needed by |
|---|---|---|---|
| **DD-1** | **Backend stack**: Node/NestJS (stack unity, shared Zod) vs .NET. *(v1.1: decide on **team depth**, not on native `decimal` — `decimal.js` behind a value type with a lint ban closes that hazard completely, `R13`.)* | Tech lead + customer IT | **PM — it is an input to P0, not an output** |
| **DD-2** | Hosting: on-premise vs Jordan-region cloud. **Carries 8–12 weeks of hardware procurement lead time if on-premise** | Customer IT | **PM** |
| **DD-3** | Qualifying-day value per site (`FR-FRI-4` ships `any_basic_hours`) | BA + payroll accountant | P5 config |
| **DD-4** | Do allowances enter the OT base? (`FR-PAY-1`, never answered) | Customer finance | **before P5 opens** |
| **DD-5** | Income-tax brackets and exemptions — **not present in the corpus**; tax cannot be built before they land | Customer's accountant | **before P5 opens** |
| **DD-6** | End-of-service: the formula, **and how much of the gratuity survives for an SSC-enrolled employee, for which slice of service** — the answer sets the migration's minimum (§5.5.6) | Legal counsel | **before P5 opens** |
| **DD-7** | SS treatment of شفتات / مقطوع (our inference, `R6`) | SSC account manager | **before P5 opens** |
| **DD-8** | Billing default when a contract is silent on Friday/PH recognition (`FR-BIL-3`) | Customer commercial | P7 |
| **DD-9** | Mid-cycle rate change: is "effective day at the OLD rate" the intended convention? | Customer payroll | **before P5 opens** |
| **DD-10** | Cash rounding to denominations; allowance cap >100%; holiday-calendar administration ownership; exempt-list ownership; invoice numbering/tax/currency | BA + customer | P5–P7 |
| **DD-11** | Portal language for foreign client reps | Customer commercial | P6 |
| **DD-12** | Migration depth (how far back) and parallel-run duration | Customer + project manager | P8 |
| **DD-13** | Record-retention duration (س35, deferred by the customer) | Customer + counsel | before go-live |
| **DD-14** *(v1.1)* | **The general-allowance denominator is not evidenced by its own example.** `150 ÷ 26 × 25 = 144.23`, but the live cell is exactly `144`, which fits `150 ÷ 25 × 24`. Confirm `(denominator, numerator)` and the rounding granularity against the file before coding `BR-11` | BA + payroll accountant | **before P5 opens** |
| **DD-15** *(v1.1)* | **Leave-tier accrual window**: does `from_day` accumulate per request, per contract year, or per employment? `per_request` lets an employee reset to tier 1 indefinitely. Ships as `per_contract_year` | Legal counsel + customer HR | **before P5 opens** |
| **DD-16** *(v1.1; system default settled by OD-6 / PD-697)* | No rounding is the system default at exact integer-second precision. If rounding is required, a customer/site/profile explicitly selects the supported symmetric mode and `applied_at` (`per_day` or `per_month_total`); those points can differ by up to ±3.25 h over 26 days. | System default settled; customer payroll selects only when configuring an explicit policy | P5 config, if needed |
| **DD-17** *(v1.1)* | **Midnight/PH `bucket_source`**: are the holiday hours drawn from overtime first or from basic first? Ships as `overtime_first` | Customer payroll | P5 config |
| **DD-18** *(v1.1)* | **Invoice correction policy per contract**: credit note, next-period adjustment, or per-occurrence choice (`PRD-INV-19`) | Customer commercial | P7 |

### 11.3 Deliverables still awaited from the customer

| Item | Gates | Status |
|---|---|---|
| **New report/statement templates** («انسَ القديم») | **P8** — the report generator is built on them | ⚠ most urgent |
| BioTime credentials | P3 | pending |
| Cementra device decision (device vs manual) | P3 deployment config; also gates concurrency validation (§5.4.5) | pending — system supports both per employee |
| Control totals for opening-balance reconciliation | P8 | pending |
| June 2026 files; Attarat/Phosphate months 5–6 regulars | strengthens P5 gate | promised, not delivered |
| Warehousing & logistics module meeting (Golden Triangle / Cementra) | future scope — data model must not preclude it | pending |

### 11.4 Findings reported for the record, not awaiting an answer

Six financial findings were surfaced and need no answer from us; what the customer does about them is theirs, but the record must show they were raised — and each doubles as a **positive assertion in the parallel-run gate** (§8.2): JPMC's **1,185 JOD** unpaid overtime across seven monthly employees · Golden's Friday-inside-Eid paid twice (**64 hours total, eight people at 8 h each**) · **456 shutdown workers with no social security at all** · registered insurance salaries diverging from actual pay in both directions · Tadamon's annual-leave allowance computed then dropped from gross · Phosphate's ÷240 leave denominator overpaying **3.33 %** in 31-day months.

> *v1.1:* two of these six had **no expected delta computed** (the 456 uncovered workers; the diverging pots), while §8.2's bucket (b) requires agreement to the cent. The 456-worker figure must be computed before P5's gate can pass; the diverging pots are asserted as **warnings raised**, not as a money delta, because no money moves. See the corrected §8.2 table.

---

## 12. Appendices

### 12.1 API surface sketch

REST + SSE. Every mutating endpoint accepts an `Idempotency-Key`; every money-producing response carries a `trace_id`.

```
# Identity, org & access
GET    /api/persons?scope=&q=                     POST /api/persons
GET    /api/persons/{id}/contracts                POST /api/persons/{id}/contracts
POST   /api/persons/{id}/identifiers              POST /api/persons/merge
GET    /api/clients /sites /departments /work-packages          (CRUD, dated)
GET    /api/users?realm=                          POST /api/users/invite            # v1.1
POST   /api/users/{id}/deactivate                 POST /api/users/{id}/reverify     # v1.1
POST   /api/users/{id}/reactivate                 # the way back; same permission as deactivate
POST   /api/delegations                           GET  /api/delegations?scope=      # v1.1

# Rostering
POST   /api/cycles/{id}/generate                  # -> patterns + boundary-day splits
GET    /api/patterns?site=&period=
PUT    /api/assignments                           # dated segment; overlap rejected
POST   /api/flips                                 # preview=true returns المطلوب + pay delta
GET    /api/required-hours?person=&period=        # PROJECTION — read-only, no PUT exists
GET    /api/roster-hours?person=&period=          # v1.1 — PH-inclusive, ALSO read-only
GET    /api/transition-days?contract=&period=     # v1.1 — generated, read-only
GET    /api/roster-variance?contract=&period=

# Attendance
POST   /api/imports                               # multipart; returns batch + cleaning report
GET    /api/imports/{id}/cleaning-report
GET    /api/attendance/grid?department=&period=   # the T-1 grid payload
PUT    /api/attendance/{id}                       # -> adjustment record, reason required
POST   /api/attendance/paste                      # v1.1 — returns a DIFF to confirm, applies nothing
POST   /api/attendance/suggest?department=&date=
GET    /api/review-queue?kind=&age=&overdue=      POST /api/review-queue/{id}/resolve
POST   /api/overtime-authorizations               # v1.1 — multipart; document REQUIRED
GET    /api/overtime-authorizations?scope=&period=
GET    /api/devices/health                        # v1.1 — last pull, silent-since
POST   /api/sync/outbox                           # offline replay, idempotency-keyed
GET    /api/sync/reference-data?site=&as_of=      # v1.1 — returns its own age

# Classification & payroll
POST   /api/classification/run?scope=&period=
GET    /api/classification/person-day?person=&date=
POST   /api/payroll/runs                          # {period, department, version_kind}
GET    /api/payroll/runs/{a}/diff/{b}
GET    /api/payslips/{id}                         GET /api/payslips/{id}/trace
GET    /api/persons/{id}/payslip?period=          # v1.1 — the ASSEMBLED السلب across siblings
POST   /api/payroll/periods/{id}/propose-close    POST .../approve-close
POST   /api/settlements                           # v1.1 — assembles a cycle's monthly halves
POST   /api/internal-transfers                    # v1.1 — «نقل» / «على راتبه»: MOVES, not copies
POST   /api/advances/{id}/recovery                # v1.1 — open / advance stage / write off
POST   /api/payments/files                        # excludes موقف by construction
POST   /api/payments/{id}/hold                    POST /api/payments/{id}/release

# Approvals
POST   /api/approvals/{station}/act                     # daily_sheet approve; one allowed next station
POST   /api/approvals/{station}/batch                   # common route across valid sheets; per-sheet actions
POST   /api/approvals/{subjectKind}/{subjectRef}/reject # daily_sheet; mandatory reason, prior active path group

# Rules
GET    /api/rule-sets                             POST /api/rule-sets/{id}/fork
POST   /api/rule-sets/{id}/completeness-check
POST   /api/rule-sets/{id}/dry-run                # -> per-employee money difference
POST   /api/rule-sets/{id}/activate               # blocked without a dry-run report

# Billing & reporting
POST   /api/invoices                              GET /api/profitability?scope=&period=
POST   /api/invoices/{id}/credit-notes            # v1.1 — issued lines are immutable (INV-19)
GET    /api/reports/{key}/run                     POST /api/report-templates
```

**Two API-level laws** *(v1.1)*: there is **no write path to a projection** — `required_hours`, `roster_hours` and `transition_days` are `GET`-only, and that absence is the primary enforcement of `PRD-INV-2`, ahead of any CI grep. And **no endpoint applies a bulk change without returning what it will do first** — paste returns a diff, batch approval returns each sheet outcome, a flip preview returns the pay delta. A bulk write that reports only success is how 14,136 cells get overwritten by one keystroke.

### 12.2 Traceability

| Requirement area | `requirements.md` | This PRD | Acceptance |
|---|---|---|---|
| Employee, contracts, IDs | §4.1 | §3.2.2, §5.1, §6.2 | Group A |
| Rosters & patterns | §4.2 | §3.2.3, §5.2, §6.3 | Group B |
| Attendance capture | §4.3 | §3.2.4, §5.3, §6.4 | Group C |
| Classification | §4.4 | §3.2.5, §5.4 | Group D |
| Rest pay & holidays | §4.5 | §5.5.2–5.5.3 | Group E |
| Payroll | §4.6 | §3.2.6, §5.5, §6.5 | Groups F–J |
| Approval workflow | §4.7 | §5.6 | **Group M** *(authored — no corpus artifacts)* |
| Billing | §4.8 | §3.2.7, §5.7, §6.6 | Group K |
| Permissions & audit | §4.9 | §3.2.8, **§3.2.9**, §5.8, §7.3–7.4 | **Group M** + the authorisation matrix (§8.5) |
| Migration | §4.10 | §5.11 | Group L (as negative tests) |
| UI / NFR | §4.11 + `design-guidelines.md` | **§6.0**, §6, §7 | §8.4, **§8.5** |
| Business rules | §5 (`BR-1`…`BR-25`) | §4.3, §5.2–5.5 | all groups |
| Validation rules | §7 (1–14) | §3.3 (`PRD-INV-1`…`PRD-INV-22`) | §8.1 |
| Configuration | §9 | §4 | §8.4 layer 3 (`G3`) |
| **Overtime authorisation** *(v1.1)* | `FR-ATT-6` | §3.2.4, §5.3.8, §4.3 | `INV-21`, group C |
| **Geographic adjacency** *(v1.1)* | `FR-ATT-5` | §5.3.5, §5.4.5, screen A-20 | group C |
| **«نقل» as a transfer** *(v1.1)* | `IR-8`, §7-9 | §3.2.6, §5.5.8, screen P-13 | group I |
| **Flip compensation allowance** *(v1.1)* | `FR-PAY-14` | §3.2.3, §5.2.2 | group B |
| **Fingerprint-exempt category** *(v1.1)* | `FR-EMP-11` | §4.3, §5.1 | group A |
| **Rest-day multiplier** *(v1.1)* | requirements §9.1, case `D5` | §4.3, §5.4.2 | group D |

### 12.3 Glossary (system spellings)

Domain terms are defined in `requirements.md` §3.2 and are not restated. What follows is only the mapping from customer vocabulary to **system identifiers**, because the naming choice is a design decision (§3.1):

| Customer term | System name | Note |
|---|---|---|
| المطلوب | `required_hours` | a **projection**, never a column; **PH-exclusive** |
| ساعات النمط (شاملة العطل) | `roster_hours` | *v1.1* — **PH-inclusive**, the `BR-6a` gap's input. Distinct from المطلوب by `PRD-INV-22`; conflating them cost 3.2 % of a salary per public holiday in v1.0 |
| مستند مساند | `overtime_authorization.document_key` | *v1.1* — `NOT NULL`: no authorisation without its document (`FR-ATT-6`) |
| اليوم الحدّي عند القلب | `transition_day_override` | *v1.1* — generated by the flip; the only place a 6+6 or an 18 h day can live |
| نسبة الجمعة / بدل الراحة المدفوعة | `rest_entitlement` | the legacy name is a display label only |
| بدل العطلة | `holiday_allowance` | |
| الاستمرار | continuity invariant | `PRD-INV-1` |
| المقترح | `source_flag = suggested` | |
| يوم الدخول | `entry_date` | Asia/Amman |
| يوميات / شهري / شفتات / مقطوع | `attendance_type` | meaning supplied by the resolved pay-model template |
| الشت داون | `pay_cycle.kind = free_date` | not a special case |
| على راتبه | `payment_instruction.status = transferred` | routing, never rate-blanking |
| موقف / موقف للمخالصة / تمت المخالصة | `payment_instruction.status` | separate from `channel` |
| فروقات | `payslip_line.line_type = difference_±` | typed, ± signed |
| العلاونة / محفظة | `channel = exchange_house / wallet` | each with its own required-field schema |
| الديل | the contract's agreed pattern + target | |
| السلب | payslip | |
| قابل للفوترة | `billable` | per record |
| المباشرات | bulk mobilization register | |
| راتب الضمان | `ss_registered_wage` | person-level, may exceed actual pay |

### 12.4 Document change log

| Version | Date | Change |
|---|---|---|
| 1.0 | 16 Aug 2026 | Initial technical PRD, derived from `requirements.md` v1.1 (post-decision-round, one open question). Adds: module architecture, data model, structural invariants, rules-engine build spec, screen catalog (the §4.11 annex), the corpus parallel-run acceptance gate, phased delivery plan. |
| **1.1** | **16 Aug 2026** | **Internal review pass. Every numeric example in v1.0 was independently recomputed and every requirement reference re-traced to its line in `requirements.md`.** The architecture is unchanged — `BR-6a` as a derived gap, المطلوب as a projection, the parallel-run gate, the invariant table and the payroll/billing sibling law all stand. What changed is listed below. |

**v1.1 — six defects that paid or withheld money**

| # | Where | Defect | Fix |
|---|---|---|---|
| 1 | `PRD-INV-4` (§3.3) | A unique index on `(person_id, entry_date)` over payable records made **the multi-contract person unrepresentable** — the population §5.4.4, §5.5.9 and `FR-EMP-16` are built around | Restated as per-`attendance_record` uniqueness + a duplicate **detector** that consults `internal_transfer` |
| 2 | §5.5.3 | `holiday_allowance = 8 h × ph_days` on top of a gap already widened by the PH day ⇒ **619.35 JOD on a 600 salary = 103.2 %**, on every pattern length; the same "true by coincidence on 8-hour patterns" trap §5.5.2 warns about | Allowance = the day's own roster hours, against a PH-inclusive `roster_hours`; `holiday_allowance` becomes a template; `PRD-INV-22` separates the two quantities. Algebra and the three readings tabulated in §5.5.3 |
| 3 | §5.5.2 | No employment-period bound ⇒ **a full month's salary for ten days' work** for a mid-month hire; and no floor ⇒ a **negative** gap wherever a roster exceeds the nominal | `employed_days`; `MAX(0, gap)` + `CHECK`; **`nominal_day_hours` as an explicit parameter** + a `roster_exceeds_nominal` queue item, because clamping alone would silently credit >100 % of salary |
| 4 | §4.3, §5.5.2 | Unweighted weekly mean ⇒ one absence costs **1.33 h or 4 h** depending on where in the month it falls, and **divides by zero** in a month starting on a Friday (May 2026 — six of the twelve gate units). And `available_days` read from the **calendar** pays a 12-hour-shift employee **85.1 %** of his salary for perfect attendance | Weighted by available days, with `available_days` taken from **the employee's own pattern**; reduces to `salary × worked ÷ available` on a uniform pattern. Plus `min_qualifying_days` for case `E5`'s floor |
| 5 | §5.5.6 | SS day aggregation was a **sum, not a distinct count** ⇒ 8 real days on two contracts scored 16 and crossed the threshold | `COUNT(DISTINCT (person, entry_date))` |
| 6 | §3.2.6, §5.5.6 | **Nothing said which payslip carries a person-level deduction** ⇒ two sibling runs both deduct 7.5 % (**75 JOD** on a 1,000 pot). Same hole for tax, advances, and negative-net evaluation | `ss_allocation` rule + `PRD-INV-20` + a reservation mechanism; `INV-12` evaluated on the person |

**v1.1 — seven structural contradictions**

`PRD-INV-16` narrowed to the *denominator* inversion (as written it rejected the Shidiya/JPMC/GAS configuration and made §8.2's own gate unpassable) · `transition_day_override` added, without which `PRD-INV-3` silently deleted 6 hours from المطلوب at every flip · §4.6's cohort enumeration widened to every targeting attribute including person scope, and §4.2's `rule_id` tiebreak replaced by a halt · `PRD-INV-2` given a real enforcement (no write path + in-transaction refresh) instead of a defeatable grep · badge validity evaluated on `entry_date` not `punched_at` · `midnight_ph.bucket_source` specified · `foreign` demoted from verdict to evidence, closing the hole where a Tajwal employee left payroll silently.

**v1.1 — eight requirements that had no design**

`FR-ATT-6` overtime authorisation with a mandatory document (`[C]`, entirely absent — §5.3.8, `INV-21`) · `rest_day_multiplier` as a rule kind (requirements §9.1, case `D5`) · `IR-8` «نقل» as an explicit transfer transaction · `FR-EMP-11` fingerprint-exempt as a policy rather than a boolean — *amended by PD-673 (2 Oct 2026): exempt is a dated per-contract predicate (flag AND `pay_rate_kind = 'monthly'` AND `fingerprint_exempt_policy = fixed_salary_no_premiums` on that date), a passing contract needs no segments, and billing follows the commercial contract's terms — attendance is optional evidence, never the quantity source (§4.3, §5.1)* · `FR-PAY-14` flip compensation allowance · `FR-ATT-5` geographic adjacency · `FR-BIL-6` AMCO's `billing_ot` template **plus its declared exception to "one record, two prices"** · the advance recovery workflow (case `H2`).

**v1.1 — product gaps closed**

The IAM kernel (§3.2.9 — v1.0 had **no user entity at all**) and the client-rep lifecycle · credit notes and `PRD-INV-19` (corrections after invoice issuance had no path) · daily-sheet approval routing, per-sheet batch actions and station SLAs/escalation · plan-level opening balances · table partitioning as P0 schema work · rule-template versioning · §8.5 performance, security, authorisation, accessibility and DR testing · §6.0's four screen-catalog decisions (device class, `DS-54`/`DS-56`, the LTR day axis, the Arabic typography exemption) and the full T-1 specification (§6.4.1) · 14 new screens (81 in total).

**v1.1 — verification pass on the corrections themselves**

The v1.1 edits were then re-verified adversarially, and **six of them were wrong on first draft** — recorded here because the same discipline the document demands of the system applies to the document: the `holiday_allowance` fix was claimed to hold "on every pattern length" without stating its precondition (`roster ≤ nominal`), and its supporting sentence had the 12-hour case backwards; `available_days` was read from the calendar rather than the employee's pattern, which pays a 12-hour-shift worker 85.1 % for perfect attendance; the corrected trace printed a **rounded** 576.9231 inside the correction that bans rounding; `PRD-INV-20` was expressed as a `UNIQUE` on a table holding neither of its key columns; `settlement` collided with an existing `line_type`; and `payslip.net_payable` survived, leaving the double truncation the settlement entity was added to remove. All six are fixed above. **A correction that is not itself checked is just a second draft.**

**v1.1 — plan and record**

Critical path re-derived: **685 days ⇒ 17 July 2028**, because P9's own gate needed ≥90 days before its other four deliverables even began; `DD-1`/`DD-2` moved to a new **PM** mobilisation phase (they were inputs sitting in P0's exit gate, and on-premise hosting carries 8–12 weeks of procurement); P8b hardening and P10 hypercare added; P0's gate strengthened from "a trivial rule resolves"; P6 given case group **M**; FE and QA capacity corrected; customer effort named. Editorial: architectural drivers renamed `AD-1`…`AD-9` (they collided with case IDs `D1`–`D7`); `H1–H10` → `H1–H7`; §8.2's finding table given per-line measurement and its two missing deltas; `64 h × 8` → `64 h total`; `150 ÷ 26 × 25 = 144` corrected to 144.23 and raised as `DD-14`; `~3.3 %` → `3.23 %`; `1.22` → `1.226`; §4.5's trace rebuilt on May 2026's real week structure; §11.1 reframed as one requirements question **plus eighteen scheduled business decisions**.
