# Decisions — recorded, shipped defaults, and who confirms

Two kinds of entries. **DD-n** are the PRD's own open decisions (`docs/PRD.md` §11.2, lines 2569–2592). **PD-n** are decisions this plan makes so that sessions never stall; each is reversible and says how.

Rule for sessions: build with the shipped default, tag the parameter `unconfirmed` in the seed where the table says so, and never block on a DD. If the owner confirms a different value, it is a configuration change, not a rebuild.

## PRD decisions (DD)

| # | Decision | Status (2 Sep 2026) | Shipped default in this plan | Bites in | Confirms |
|---|---|---|---|---|---|
| DD-1 | Backend stack | **Recorded by this plan (PD-1)** — Node/TypeScript, NestJS, Drizzle, PostgreSQL 16 | as PD-1 | 0 | owner, at session 0 kickoff (say so in the first message if you want .NET instead; nothing is written yet) |
| DD-2 | Hosting | **Closed** at the third meeting §1.1: one Hostinger VPS, 16 GB RAM, 320 GB HDD, Germany, Linux; app + DB on one box | deployment target = single VPS; no Redis, no MinIO; attachments on a separate volume; off-box backups | 0 | — (open question to counsel: Jordanian personal data hosted in Germany) |
| DD-3 | Qualifying-day value per site | open | `qualifying_day = any_basic_hours` | 5 config | BA + payroll accountant |
| DD-4 | Do allowances enter the OT base? | open, never answered | **no** (OT base = basic rate only); parameter `ot_base_includes_allowances=false`, tagged `unconfirmed` | 5 | customer finance |
| DD-5 | Income-tax brackets and exemptions | **not in the corpus** | `income_tax` template with brackets as parameters; seed = Jordan 2026 statutory brackets from public sources, tagged `unconfirmed`; the run halts the tax line into a queue if the bracket set is empty | 5 | customer's accountant |
| DD-6 | End-of-service formula; SSC-enrolled share | open | `eos` template: service years × last basic wage, one month per year; SSC-enrolled employees accrue only for pre-enrolment service; both parameters `unconfirmed` | 5 (E-10), 8 (migration) | legal counsel |
| DD-7 | SS treatment of شفتات / مقطوع | inference `R6` | `ss_policy.by_employment_type` statutory: daily/hourly/piece ≥ 16 distinct days; monthly always | 5 | SSC account manager |
| DD-8 | Billing default when a contract is silent on Friday/PH | open | `billing_recognition = recognised` for PH listed in the calendar, `not_recognised` otherwise; per contract | 7 | customer commercial |
| DD-9 | Mid-cycle rate change convention | open | effective day at the **old** rate | 5 | customer payroll |
| DD-10 | Cash rounding; allowance cap > 100 %; holiday-calendar ownership; exempt-list ownership; invoice numbering/tax/currency | open | no cash rounding (TRUNC only); allowance cap 100 % with a reasoned override above; calendar owned by HR role; invoice numbering `INV-YYYY-NNNN`, tax 16 %, currency JOD | 5–7 | BA + customer |
| DD-11 | Portal language for foreign client reps | open | Arabic UI with English numerals/labels where the DS already uses Latin; i18n keys exist, no second locale shipped | 6 | customer commercial |
| DD-12 | Migration depth; parallel-run duration | open | opening balances only (no history import); ≥ 2 months parallel run per PRD | 8 | customer + PM |
| DD-13 | Record-retention duration (س35) | deferred | indefinite retention, cold-tier partitions never dropped | 0 (partitioning), 8 | customer + counsel |
| DD-14 | General-allowance denominator | not evidenced | `allowance_proration`: denominator = pattern days, numerator = worked days, 2 dp, `unconfirmed`; case test asserts the corpus cell `144` and is marked `xfail` until confirmed | 5 | BA + payroll accountant |
| DD-15 | Leave-tier accrual window | open | `per_contract_year` | 5 | legal counsel + HR |
| DD-16 | Rounding granularity | open | `rounding.applied_at = per_day` | 3 (rounding), 5 config | customer payroll |
| DD-17 | Midnight/PH `bucket_source` | open | `overtime_first`, plus the mandatory per-occurrence choice | 4 | customer payroll |
| DD-18 | Invoice correction policy per contract | open | `next_period_adjustment` | 7 | customer commercial |

**Still open on the requirements side** (`docs/left-questions.md`): the single question about statements the customer produces today that were not in the 13 files. It gates phase 8's report templates, nothing earlier.

**Open design questions the third meeting left** (`docs/third-meeting/…`): س6 (flip cut-over semantics — phase 2 ships `split_at_handover` with the cut-over shown before confirm), س7 (special periods for other patterns — phase 2 ships 12→9 and 8→6 as the only seeded mappings, others `unconfirmed`), س31 (companies — deferred, dimension reserved), س35 (retention — see DD-13).

## Plan decisions (PD)

| # | Decision | Why | Reversal cost |
|---|---|---|---|
| PD-1 | **Node 24 + TypeScript + NestJS 11 + Drizzle + PostgreSQL 16** (the PRD §2.4 recommendation, updated to the installed Node) | one language across the rules-engine UI and the engine; Zod schemas shared client/server; NestJS modules map 1:1 onto PRD §2.3; `decimal.js` behind a value type with a lint ban closes the float hazard (`R13`) | high after phase 0 — decide at kickoff |
| PD-2 | **No Redis, no MinIO** for v1 | DD-2 closed on a single 16 GB VPS; Postgres carries sessions, rate limits and pg-boss; attachments go to a local volume behind an `ObjectStore` interface | low — adapters |
| PD-3 | **Sessions are signed cookies backed by a Postgres table**; two realms enforced at authorisation | PRD §7.3 realms; no external IdP is available at the customer | low |
| PD-4 | **pnpm workspace monorepo** (`api/`, `app/`, `packages/*`) | pnpm is installed; shared contracts need one lockfile | low |
| PD-5 | **Vitest** for api and app; real Postgres in tests, no in-memory substitute | exclusion constraints, partitions and grants are the invariants; a fake DB cannot prove them | — |
| PD-6 | **`app/` keeps HashRouter and its prototype pages**; screens are wired in place, not rewritten | 28k lines of approved UI; the client clicks through it; rewriting is not the task | — |
| PD-7 | **`app/src/data` moves to `packages/seed-data`** in phase 0 and becomes the seed source | one deterministic dataset the client recognises, used by seeds, tests and unwired screens | low |
| PD-8 | **Override and exceptions ledger are two entities** from phase 0 | third meeting §5.2: the ledger is evidence and must be immutable; the override is an action with state and approval | — |
| PD-9 | **`special_month_adjustment` becomes `special_period_adjustment`** (dated window) | third meeting §3.2 | — |
| PD-10 | **Tags attach to contracts** (`tag.applies_to` includes `contract`); attendance type is a mandatory contract column and never a tag | third meeting §5.4 | — |
| PD-11 | **Classification source is a profile parameter** with `roster_comparison` (phase 4), `checkout_threshold` and `calendar` (phase 7); B-5 is a generic screen | third meeting §2.2 | — |
| PD-12 | **Manual attendance entry stores in/out timestamps** (`manual_in_at`, `manual_out_at`) and synthesises a `punch_pair` with `pairing_method = manual` | third meeting §2.1; without it the entry-day rule and night/day split break | — |
| PD-13 | **The OT-authorisation gate has an effective date** (`ot_authorization_gate_from`, per legal entity, default = go-live); parallel-run months evaluate with the gate off | third meeting §5.1 | — |
| PD-14 | **INV-17 is asserted in phase 5**, where `advance` exists; phase 1's gate records the deviation from PRD §9 | the PRD gates it in P1 against a table P5 creates | — |
| PD-15 | **New screens from the third meeting get ids**: T-14 roster-vs-actual (phase 3), B-7 quotations (phase 7), RP-5 coverage commitment (phase 7 report, phase 8 designer) | they are real scope and need a place in the registry | — |
| PD-16 | **Opus 5 orchestrates every implementation session (plans, writes the failing tests, reviews, commits); Kimi K3 at max effort is the primary implementer; Sonnet 5 is the fallback on quota failure**, sticky for the session | owner's instruction, 2 Sep 2026 | — |
| PD-17 | **Billing declares its own two truncation points through phase 0's single `truncate()`**: `billing_line.amount` at 4 dp and the invoice/credit-note `grand_total` at the currency scale (3 dp JOD, DD-10); the money lint's allowed call-site list grows by exactly these two | PRD `INV-6` was written for payroll; an invoice needs a stated scale too, and an unstated one is how rounding creeps back (phase 7 spec §8) | — |
| PD-18 | **The client approval station is a parallel gate, not a holding station**: the subject advances to the next internal station in the same transaction that opens a `client_approval` item; `payroll_eligible` never references that item; an internal rejection re-opens the client's approval with the reason | PRD §5.6's serial diagram cannot satisfy its own `FR-WFL-4` and §9's "payroll proceeds with client approval outstanding" (phase 6 spec §8, case M2) | medium — a chain-engine change |
| PD-19 | **Migrations are numbered per phase** `0PNN_<slug>.sql` (CONVENTIONS §3) | nine sessions writing migrations into one directory need non-colliding ranges | — |
| PD-20 | **`payslip_line.exact_amount`** (full precision) is stored beside the truncated `amount` so the corpus diff runs at the verification scripts' 1e-9 tolerance | without it every cell shows a systematic 4-dp truncation difference and bucket (d) can never be empty (phase 5 spec §8) | low |
| PD-21 | **Opening-balance reconciliation tolerance is zero**; every difference is either fixed or carries a reasoned `explained` row | the prototype's ±0.5 hid exactly the class of error the reconciliation exists to catch (phase 8 spec §8) | — |
| PD-22 | **An absent attribute satisfies a negative targeting condition.** A subject with no `department` MATCHES `department not_in ['X']`. The SQL compiler must therefore emit `(col IS NULL OR col <> ALL(...))` and keep `not` groups NULL-safe | `not_in` means "everyone matching the rest, except these" (third meeting §4.2), and someone with no department is part of everyone. JavaScript gives this for free; SQL silently drops the row. The two halves disagreeing is how the completeness check reports gaps that are not gaps | — (the property test in `targeting-property.spec.ts` pins it) |
| PD-23 | **`between` on `date_range` is half-open `[from, to)`; `to: null` is open-ended** | the same convention as every dated table (CONVENTIONS §3's `daterange(valid_from, valid_to, '[)')`). A closed upper bound is how two "current" periods both match on the same day | — |
| PD-24 | **`AmbiguousRuleResolution.details.rules` is sorted ascending** | the halt must be reproducible in a test, a log line and a screenshot; two runs naming the same pair in different orders read as two different faults. It is presentation only — nothing may read the order as precedence | — |
| PD-25 | **`project()` treats a missing `field_visibility` row as `visible`** | fail-open here, guarded by a matrix that fails closed: `matrix.spec.ts` asserts every sensitive field has an explicit row for every role, so a new sensitive column fails the suite rather than leaking. Defaulting to hidden instead would silently empty every report the day a column is added | low — one line plus a matrix row |
| PD-26 | **A masked field is `"•••"` with the field named in a sibling `_masked` MAP, `{ national_id: true }`**; a hidden field's KEY is absent | a null still tells a client the field exists and lets it branch on it, so masking must not be a null. A map rather than a list: `row._masked?.[field]` is the natural check, and a map can later carry why a field was masked where a list cannot. Corrected from `string[]` after `field-visibility.spec.ts` pinned the map — the shipped contract wins over the note | low |
| PD-27 | **Login rate limit: 5 failures, then locked for 15 minutes** (`user_account.failed_login_count`, `locked_until`), both configurable | PRD and requirements say only "rate-limited" and a session-protocol rule may not be left to the implementer to invent. These are the values the gate asserts; the customer can change them | low — parameters |
| PD-28 | **`created_by` / `activated_by` / `proposed_by` hold a `user_account.id`, or one of the two reserved actors `'seed'` and `'system'`** | untyped TEXT with no FK precisely because of those two: migrations and seeds write rule sets before any account exists | — |
| PD-29 | **`Principal.roles` carries role CODES, not ids** | permissions are keyed by code, the codes are stable and readable, and a trace or an audit row naming `payroll_accountant` is worth more than one naming a ULID | — |
| PD-30 | **`DryRunReport.rowCount` (service) and `total_row_count` (HTTP) are the same number under two names** | `total_row_count` is a promise to the client that the count spans the whole set, not the page (INV-9). Both are right at their own layer; neither is to be "fixed" to match the other | — |
| PD-31 | **The sidebar and the route guard FAIL OPEN when the session is not yet known**; they filter and lock only against a resolved `permissions` list | neither is the security boundary — the API is, and answers its own 403. A menu that invents a denial the server has not made tells a supervisor they cannot do their job when they can. In the running app the case is unreachable: `AuthBoundary` renders nothing until `/auth/me` resolves, so a screen never mounts without a session; it exists for the 81 render tests, which render page components directly | — |
