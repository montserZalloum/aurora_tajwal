# L6 — Build state, known debt, audit reports and handoffs

> Read-only discovery report. Sources: `docs/phases/STATUS.md` (named sections only, per the lane brief); `docs/reports-for-phases-1-to-3-implementation/{README.md,AGENT-BRIEFING.md,2026-09-05-*.md,2026-09-05-verified-findings.json}`; `docs/handoffs/*.md` (5 files); `docs/phases/{phase-3-attendance,phase-5-payroll}/tasks.md`; `api/test/corpus/{expected-deltas.json,harness.ts,profiles.ts,out/*.md}`; `analysis/README.md`. Today is 2026-09-17; HEAD at the time of this pass is `085011b` (per the session's git status). A handful of file-existence/`git log` read-only checks were run to date-stamp claims that would otherwise be frozen at 5 Sep 2026 — each is marked **[re-verified 17 Sep]** where done; everything else carries the date of its source document and should be treated as of that date, not as current fact.

## How to read this report

- The 5 Sep 2026 reports (`docs/reports-for-phases-1-to-3-implementation/2026-09-05-*.md`) are a point-in-time audit at tree `4f7e0df`/`b5bc6e5`, when phase 3 was 3 of 12 spec-writing waves in and phases 4–5 had not started. Phase 3 is now fully implemented (all waves + T05…T34 landed) and phase 4 is done; phase 5 is in progress. Findings from that audit are cited as **[5-Sep]** and, where I could re-check them cheaply and read-only against the current tree, marked accordingly. Where I could not (most seed/code content is outside this lane's assigned sources), they are carried forward with an explicit **unconfirmed-since-5-Sep** flag — do not treat them as current fact without a fresh grep.
- `STATUS.md`'s own **Carried forward** register (read here in full, lines 1727–2192) is the live, continuously-updated register and is treated as authoritative over the 5-Sep snapshot wherever the two disagree.
- Verdict legend inherited from the 5 Sep reports: `confirmed` = the adversarial verifier reproduced the claim; `corrected` = substance right, a detail (line number, count) fixed; `refuted` = false; `verifier-omission` = the reader missed it, the verifier found it fresh.

---

## 1. Build state per domain

| Domain | Landed | Partial | Not started | Latest gate verdict | Pointer |
|---|---|---|---|---|---|
| **D0** Platform (IAM, RBAC, audit, rules engine, tags, site profiles) | Phases 0–1 done: 24 rule kinds, 10 roles, 1,090→1,592-cell permission matrix, `Repository.writeAudited()` single write path, `tag_membership`, four site profiles | `TemplateRegistry.retire()` a no-op (CF-8); pg-boss never constructed in production so partition maintenance / lapse-reverify / contract-expiry crons never fire automatically (critical, still true **[re-verified 17 Sep]** — see §5); A-11's clone button posts to a route no controller serves | — | Phase 0 GREEN `c6c4d9e` 2 Sep; Phase 1 GREEN `2ba3cb4`/`e9f8a6b` 3 Sep | `STATUS.md:7-8`; `2026-09-05-verified-findings.json` critic gaps[1] |
| **D1** Org & commercial setup | Phase 2 done: clients, commercial contracts, sites, dated departments, POs, price lists, job titles, lookups, holiday calendar | MAINT site profile parameterised against the wrong site (05/maint corpus contradicts it on pay-model/PH/rest — **unconfirmed-since-5-Sep**); `HOLIDAYS_2026` seeds a corpus-contradicted 1 May and omits 2026-05-26 (**unconfirmed-since-5-Sep**); GAS-scoped 12 h shift and the 16 h shift are **still** missing from `SHIFT_TYPES` — this is stated on the *current* Phase-2 row of `STATUS.md`'s own Phases table, not just the 5-Sep report; `rest_proration.min_qualifying_days` seeded 0 not Cementra's 3 (**unconfirmed-since-5-Sep**) | — | Phase 2 GREEN `73088e4` 3 Sep — perf baseline **superseded, never re-measured** (CF-44, still open, no re-baseline seen in any source read) | `STATUS.md:9` (current Phases-table note: "two shift types still missing … carried-forward item 18"); `2026-09-05-state-of-the-build.md` §4.3 |
| **D2** Employees & contracts | Phase 1 done: persons, employment contracts, ID mapping, duplicate merge, financial account | `reverify()` cannot un-suspend a lapsed account (CF-13); client's delegated admin cannot reach `offboard` over HTTP (CF-14); submitted onboarding draft still editable post-submit (CF-16); `POST /identity/resolve` has no HTTP test (CF-12); `forPerson`/`listIdentifiersFor` scope on `legal_entity` only (CF-9); `ContractService.list()` unaudited (CF-10); two-live-commercial-contracts-in-a-period picked by `LIMIT 1` (CF-11) | Field onboarding/mobilization edge cases beyond phase 1 scope; E-9 migration (phase 8) | Phase 1 GREEN, same as D0 | `STATUS.md` carried-forward 9–14 |
| **D3** Rostering & المطلوب | Phase 2 done: shift types, cycles, patterns, yearly plan, assignments, flips, required hours, variance, transition days, client declaration | Q-P2-1 open owner blocker (`PUT /assignments` on a segment's own start); CF-18…20, 22–26, 28, 29, 44 (below) all still open per the current carried-forward register | — | Phase 2 GREEN, same as D1 | `STATUS.md` §Open blockers, §Carried forward items 18–29, 44 |
| **D4** Attendance capture & ingestion | **All** of phase 3's implementer waves landed (P3-T05…T34, ~30 task rows) — BioTime/CSV importer, FILO BIFF8 reader, cleaning/pairing (≥99% roster-aware), attribution/payable/alerts, review queue + SLA/escalation, OT authorisation, grid API + manual entry + paste + suggest, devices/travel matrix/metrics, sync server + offline PWA, all 14 T screens wired, roster-mismatch detector | Gate is **PARTIAL/RED**, not re-run since (see below) | AMCO check-out-clock decoding (deferred to phase 7 by PD-142); BioTime live pull (no credentials, customer-owed) | **PARTIAL / RED**, `P3-T22`, 13 Sep 2026, base `3119ef2`. Automated suites all green; root `pnpm gate` RED on the a09 baseline; manual walk: items 2/3/6/7/8/9/10/12 green, item 1 (raw OOXML upload) PARTIAL/RED, items 4/5 PARTIAL, **item 11 (offline sync/tablet enrollment) RED** — no `sync_device_client` enrollment route, `sync_reference_slice.issued_to = NULL`, cold offline start lands on login. Owner granted a **sequencing waiver** the same day to let phase 4 start; phase 3 was never re-gated to green | `STATUS.md` "P3-T22 gate run (13 Sep 2026)"; `phase-3-attendance/tasks.md` Gate section (`P3-T22` row + "attempt record") |
| **D5** Hour classification engine | Phase 4 **done**, GREEN `c5bd8be` 17 Sep 2026, closed out under the phase-3 sequencing waiver | Debt carried forward *unchanged into "done"*: a09 baseline; the shared `createAuditWriter()` non-default-entity attribution limitation; batch import classifies by a scoped run, not per record (by design); T-1's trace popover renders English step-keys, not Arabic prose (DS-11 residue — a phase-5 polish item); T-4's strips card is a bounded scroll region that clips on a 1,000 px viewport (cosmetic) | — | GREEN 17 Sep 2026 `c5bd8be`, `gate.md` §6a | `STATUS.md:11`; `docs/handoffs/2026-09-16-p4-close-out.md` |
| **D6** Payroll | Phase 5 **in progress**: T01–T26, T28, T29, T17b, FIX-01…07, T27-H/B1/B2 landed (run lifecycle, all pay models, rest/holiday allowance, leave, allowances, SS, advances, tax/EOS, settlements/channels/hold-release, transfers, close, overrides, free-date cycles, all wave-3 screens, the 12-unit corpus fixture extraction and profile derivation) | **T27's own exit criterion — the corpus parallel-run gate — is far from green**: **512 unresolved bucket-(d) defects** across the 10 payroll-bearing units as of the freshest committed `out/` reports (§4). Seed-vs-corpus contradictions the 5-Sep critic flagged as phase-5's top risk (MAINT profile, `HOLIDAYS_2026`, `rest_proration`) are **unconfirmed-since-5-Sep** — nothing in this lane's sources shows them corrected | T30 (final gate/hand-off) not started; T27's burn-down explicitly "continuing" per the current Phases table | No phase-5 gate run yet. Phase-4 `gate:phase 4` re-run GREEN as phase-5's own preflight (36/173 tests) | `STATUS.md:12`; `phase-5-payroll/tasks.md` Wave 4 + Gate; `api/test/corpus/out/*.md`; git log `16e8157`, `06d7c8c`, `085011b` |
| **D7** Workflow & approvals | not started | — | Approval chains/stations, SLAs & escalation (platform-wide, not phase-3's queue SLA), delegation, external users, notifications, two-step close | — | `STATUS.md:13` |
| **D8** Portals | not started as dedicated screens | 40 of 81 prototype screens still read the seed-data shim as of 5 Sep (**unconfirmed-since**, phase 3/4/5 wiring since then reduces this count but no source in this lane re-measures it) | Client portal, employee self-service | — | `STATUS.md:13`; `AGENT-BRIEFING.md` §5 |
| **D9** Billing & profitability | not started | AMCO's calendar/checkout classification source has zero code consumers; its corpus unit runs clean (0/0/0/0) only because it carries no payslip lines to reconcile (§4) | Billing lines, dual pricing, invoices, non-labor, credit notes, quotations, coverage commitment, profitability | — | `STATUS.md:14`; `2026-09-05-verification-traceability.md` table (b) |
| **D10** Reporting, audit explorer, exceptions ledger | not started | — | Report designer/runner — explicitly blocked on customer report templates, which the PRD calls "most urgent" and which are still `pending` in every source read | — | `STATUS.md:15`; `decisions-and-open-items.md` table (c) |
| **D11** Migration & opening balances | not started | — | Opening balances, data-quality tooling, hire-date capture; PD-21 sets reconciliation tolerance to **zero**, and the control totals it needs are still a pending customer deliverable | — | `decisions-and-open-items.md` table (c) |
| **DX** Cross-cutting | Effective-dating/temporal model (D1–D3), money/hours branded types, RTL/i18n conventions all landed and gated | `docs/PRD.md`/`docs/requirements.md` frozen at the initial commit **except one propagated PD since 5 Sep** — `5271569` "P4-FIX-01: resolve reverse holiday crossing semantics" (14 Sep 2026) edited both files for PD-349 **[re-verified 17 Sep]**; the other ~180 PDs remain un-propagated. `api/Dockerfile` still does not exist **[re-verified 17 Sep]**. 15 customer workbooks are still tracked in git against `CONVENTIONS.md`'s own rule **[re-verified 17 Sep]**. GitNexus index freshness last independently confirmed 5 Sep at `4f7e0df` — not re-checked here | — | — | §5, §6, §7 below; `git log -- docs/PRD.md` |

---

## 2. Known-defect and debt register

### 2.1 Open blockers (owner-only questions), as `STATUS.md` states them today

| Id | Question | Domain | Status as stated in `STATUS.md` today | Pointer |
|---|---|---|---|---|
| Q-P2-1 | `PUT /assignments` on the standing segment's own start: refuse `409 AssignmentOverlap`, or replace-in-place? | D3 | **OPEN.** Shipped behaviour is the refusal (PD-90); the owner may prefer replace-in-place. Nothing is blocked either way. | `STATUS.md` §Open blockers |
| Q-P3-1 | Defer `c10-checkout-time-kept.spec.ts` to phase 7, or commission a fifth AMCO corpus extraction? | D4/D9 | **Presented as fully OPEN in `STATUS.md`'s current Open-blockers section — but this is contradicted by `STATUS.md`'s own task log and by `phase-3-attendance/tasks.md`, both of which record PD-142 as having SPLIT and closed it on 4 Sep 2026** (CSV-validator half → P3-T05, now landed; check-out-clock half → phase 7). See §7 row 1. | `STATUS.md` §Open blockers (Q-P3-1 text unchanged since 4 Sep) vs `phase-3-attendance/tasks.md` §P3-T03a table |
| Q-P4-2 | After a v2 rule set activates, what resolves a record dated before its `effective_from`? | D5 | **RESOLVED 16 Sep 2026 by PD-351 / P4-FIX-14** (`801a95d`) — a superseded system set still governs its closed window; `activate()` closes the predecessor; every as-of resolver reads `active` and `superseded`. Kept in the register for the record. | `STATUS.md` §Open blockers |

### 2.2 `STATUS.md`'s live Carried-forward register (items 1–51), grouped by domain, as it reads today

Legend: **CLOSED** / **HALF-CLOSED** exactly as the item's own text marks it; **OPEN** where the text carries no closure marker. Where the item's *own text* is stale relative to a task that has since landed, that is flagged and cross-referenced into §7 rather than resolved here (per the lane's rule 4: record ambiguity, don't adjudicate).

**D0 — Platform**

| # | Item | Status | Pointer |
|---|---|---|---|
| 1 | `api/Dockerfile` does not exist; `docker-compose.prod.yml` build will fail | OPEN **[re-verified 17 Sep — still absent]** | carried-forward 1 |
| 2 | Dry run is synchronous; spec describes a pg-boss job over SSE | OPEN | carried-forward 2 |
| 3 | 74 screen permission codes were invented by P0-T11; each phase should correct its own | OPEN, partially closing (phase 3 added 13 real attendance codes, 135→148, PD-164) | carried-forward 3 |
| 7 | PD-32 `$PROFILE` token; phase 1 must find rules by token | stale text ("apply(profile, site) must find them by the TOKEN") describing something phase 1 already landed — STATUS's own annotation calls this "stale — P1 landed `apply()`" | carried-forward 7 |
| 8 | `TemplateRegistry.retire()` a no-op on the unpinned path | OPEN | carried-forward 8 |
| 17 | GitNexus index stale (as of the phase-1 close) | OPEN as stated; not independently re-checked in this pass | carried-forward 17 |

**D1/D3 — Org, commercial, rostering**

| # | Item | Status | Pointer |
|---|---|---|---|
| 9–16 | Nine phase-1 residues: `forPerson`/`listIdentifiersFor` scope, `ContractService.list()` unaudited, commercial contract `LIMIT 1`, `POST /identity/resolve` no HTTP test, `reverify()` cannot un-suspend, client admin cannot `offboard` over HTTP, `PriceListItemsDiffResponse` in the controller not `packages/contracts`, submitted onboarding draft still editable | all OPEN | carried-forward 9–16 |
| 18 | Two shift types (GAS 12 h, Golden/GAS 16 h) missing from `SHIFT_TYPES` | **OPEN — still cited on the current Phases-table row for Phase 2** | `STATUS.md:9`; carried-forward 18 |
| 19 | BR-20's "declared 12-hour day" has nowhere to live | OPEN | carried-forward 19 |
| 20 | `previewFlip` mints a `ulid()` even for the seed's row; TTL nothing prunes | OPEN | carried-forward 20 |
| 21 | Absence-reduction seam keyed by contract vs (contract, period, face) | Text reads OPEN ("Phase 3 owns the re-key… the phase that first has a non-zero number to put in it"), **but `P3-T00c` (landed `c95695d`, PD-migration 0297) is exactly this re-key and has been landed since 4 Sep 2026** — see §7 row 2 | carried-forward 21; `phase-3-attendance/tasks.md` P3-T00c row |
| 22 | `special-period.ts` has no callers; SQL twin can drift silently | OPEN, re-verified at HEAD by the 5-Sep pass (3 exports, 0 importers) | carried-forward 22 |
| 23 | Four phase-2 write routes reachable from no screen, no test | OPEN | carried-forward 23 |
| 24 | Seed writes `declared_shift_code = '12*2'`, the API's validator refuses it (422) | OPEN | carried-forward 24 |
| 25 | `inv-02-ci-grep.spec.ts` doesn't pin `lint:money`'s target list; no `.tsx` scanned | OPEN | carried-forward 25 |
| 26 | Perf's generate budget measured only on the non-draining branch (regeneration once measured 4,151 ms vs the same 3,000 ms budget, in a source comment, not `gate.md`) | OPEN | carried-forward 26 |
| 28 | R-10's department filter rebuilds options from its own filtered result (rough edge, not broken) | OPEN | carried-forward 28 |
| 29 | Duplicate finder's "cell" narrower than `spec.md` §315 | OPEN (deliberate narrowing; needs one sentence or a widened signature) | carried-forward 29 |
| 40 | Six of eight sites had NO roster in August 2026 (208/286 contracts NULL `day_kind`) | **CLOSED by P3-FIX-02 / PD-124** | carried-forward 40 |
| 44 | Phase 2's three perf budgets (673/59/21 ms) measured on data since proven wrong (six sites with no roster) | **OPEN** — `pnpm perf` never re-run on the corrected seed in any source this lane read; PD-149 makes every perf header record its tree, but the phase-2 numbers themselves are not re-baselined | carried-forward 44 |

**D4 — Attendance**

| # | Item | Status | Pointer |
|---|---|---|---|
| 27 | `compensation_allowance_rule_id` (FR-PAY-14) plumbed through five layers, always `null` | OPEN — phase 5's to close | carried-forward 27 |
| 30 | Phase 3's two stated dependencies on phase 2 (event on assignment/override/holiday; day-grain roster read) do not exist | Text reads OPEN, **but `P3-T00a` (`38a6eea`, PD-117) and `P3-T00b` (`eb9d36e`, PD-118) closed exactly these two gaps on 4 Sep 2026** — see §7 row 2 | carried-forward 30; `phase-3-attendance/tasks.md` P3-T00a/b rows |
| 31 | Numeric block cell on a no-record day: fabricate times, or write `times_unknown`? | **CLOSED by PD-126** — writes a `times_unknown` record; fabrication withdrawn | carried-forward 31 |
| 32 | T-10's `CaptureRow` cannot emit from-to; totals-only site mode | **CLOSED by PD-126** — rebuilt toward from-to; the site-mode half is refused (capture mode is per-RECORD, not per-site) | carried-forward 32 |
| 33 | Reference slice carries no records/versions, said to BLOCK P3-T13/T19 | **HALF-CLOSED** per the item's own text ("the SHAPE is closed; the PRODUCER is unbuilt… owned by P3-T26"); **P3-T26 has since landed** (`1a545d9`/`8e2f242`, `GET /api/sync/reference-data`) — see §7 row 2 | carried-forward 33 |
| 34 | Deferral doesn't move `due_at`; escalation job would escalate a deferred item; `aged_since` contradiction | **HALF-CLOSED by PD-155** (job excludes `deferred`; deferral doesn't move `due_at`). The `aged_since` half is explicitly still OPEN — no PD has ever ruled it | carried-forward 34 |
| 35 | Nothing writes `overtime_authorization.status = 'expired'`; no uniqueness/overlap constraint on authorisations | Text reads OPEN. `P3-T28` (landed) adds a tenant-scoped, audited **revoke** endpoint — a different lifecycle transition from an automatic "expired" state — so this item's uniqueness-constraint half is **plausibly still open**; not confirmed closed by any source read | carried-forward 35 |
| 36 | Two homes/semantics for the OT authorisation gate date: `legal_entity` per-DAY (phase 3, shipped) vs `payroll_setting` per-PERIOD (phase-5 spec) | OPEN — phase 3 ships the per-day rule; phase 5 must reconcile | carried-forward 36 |
| 37 | A non-polled device (`client_device`/`export_file`) raises a permanent unclearable `silent` alert; `has_credentials=false` double-raises | **HALF-CLOSED by PD-154** (`awaiting_credentials` suppresses `silent`); the `client_device`-never-polls half stands (item 42) | carried-forward 37 |
| 38 | `payable()` never reads out-of-roster acceptance (spec §2.8) | OPEN — `record.ts` encodes it as a withheld-seconds trace step; the spec should say so outright | carried-forward 38 |
| 39 | Fourteen smaller schema/contract gaps (nullable `department_id` on the grid's own index key; `POST /attendance/suggest` writes nothing; `GridCell.locked`/`locked_days` no phase-3 source; bare-TEXT `assigned_to`/`resolved_by`; nullable SLA columns; `useQueueKinds` no endpoint; no travel-matrix DELETE; `clock_drift` has no detector; overloaded `data_source`; FILO minute-resolution collision; no `daily_sheet_template` table; CONVENTIONS §4 defines no pagination) | OPEN — `locked_days` narrowed by PD-143 (asserted `[]`) | carried-forward 39 |
| 41 | Prototype import history credits a suspended account (`U-160`, موقوف) with an upload 8 days after its last sign-in | OPEN — "only the customer can say which" (permissions hole vs corpus typo) | carried-forward 41 |
| 42 | Two device-health gaps: `ATR-DEV-01` (a `client_device`) never writes a `device_pull` so `silent_since` grows forever; `has_credentials=false` raises two alerts for one fact | **HALF-CLOSED by PD-154**; the `client_device`-never-polls half stands | carried-forward 42 |
| 43 | `0304`'s `COMMENT ON TABLE` and spec §1.3 name a travel formula that cannot produce spec §6's 270 min; the seed's own comment names the wrong site pair | OPEN — needs a `COMMENT ON` in a later migration (a merged migration is never edited) | carried-forward 43 |
| 45 | `b4-personal-patterns.spec.ts` intermittently stalls 30 s (~1 run in 2–3); one run returned a 401 body shaped like a local Ollama endpoint's envelope, not this app's | **OPEN, "parked" by the owner.** Standing rule: a red on a phase-0/1/2 file is a re-run candidate before it is a regression | carried-forward 45 |
| 46 (bold) | Client was told «ستة عشر» (16) review-queue kinds; PD-146 rules twenty | **OPEN — owner's call** whether/how the client is told. (T-7's own screen text is corrected by P3-T17, landed — but that is the *code*, not the *client relationship* decision the item is actually about.) | carried-forward 46 |
| 47 | Both `docs/handoffs/` files were deleted from the working tree during a session; cause never established | OPEN/unexplained, but moot — both files are tracked and present | carried-forward 47 |
| 49 | Two phase-3 debts the specs record against themselves: `inv-09-grid-totals` cannot assert `groups_with_alerts` (no phase-3 fixture produces a person-day alert — vacuous `expect(0).toBe(0)`); `GET /api/attendance/{id}` has no contract at all | OPEN | carried-forward 49 |
| 50 | Two T-1 UX behaviours the T14 brief decided, owner may want otherwise: Tab-only reachability of kind/reason-code/note fields; a note typed against an unchanged hours value is discarded on Enter | OPEN | carried-forward 50 |
| 51 | T-2's queued sign intent while the day's sheet list is still loading | **[CLOSED by PD-291]** — confirm button disabled until the list lands | carried-forward 51 |

**DX — Test/tooling/process** (48, and the un-bolded 46–48 that duplicate the numbering — a known documentation defect, see §7 row 4)

| # | Item | Status | Pointer |
|---|---|---|---|
| 48 | `pnpm gate` ran green twice consecutively on the T03a tree | Evidence, not an action item; does not disprove the flake in item 45 | carried-forward 48 |
| 46 (plain) | "One vitest at a time" holds across **sessions**, not only lanes — a second Claude Code session running `pnpm gate` produced the exact catalogued failures | OPEN as a standing rule (see §5) | carried-forward 46 (plain) |
| 47 (plain) | `scratchpad/p3-t03b-wave.js` has no attempt cap; will re-dispatch a non-returning agent forever (one wave hit 22 attempts against 6 results) | OPEN — cap attempts before reusing the script | carried-forward 47 (plain) |
| 48 (plain) | `pnpm -C app typecheck` is `tsc -b` and cannot run concurrently; vitest transpiles past type errors, so a lane can report "typecheck clean" and be wrong | OPEN — run `pnpm typecheck` serially after any app-side fan-out | carried-forward 48 (plain) |

### 2.3 Findings raised 5 Sep 2026 that are on **no** register in `STATUS.md` today

The 5-Sep critic explicitly recommended adding carried-forward items 49–58 for the following (`decisions-and-open-items.md` table (b) rows NEW-1…NEW-10, plus the critic's `gaps`). `STATUS.md`'s current Carried-forward register (read here in full) stops at item 51 and its content is entirely different from what was recommended — **none of the ten recommended additions below appears to have been acted on**. Three were independently re-verified as still true on 17 Sep 2026 (marked); the rest are unconfirmed-since-5-Sep because verifying them needs sources outside this lane's list.

| Id (5-Sep) | Finding | Domain | Status | Pointer |
|---|---|---|---|---|
| NEW-1 | PRD/requirements never updated for ~180 of ~182 decisions; §12.4 change log stops at v1.1 | DX | **Still true in aggregate [re-verified 17 Sep]** — one PD (PD-349) was propagated on 14 Sep (`5271569`, "P4-FIX-01: resolve reverse holiday crossing semantics"), the rest were not | `git log -- docs/PRD.md` |
| NEW-2 | Fourth-meeting reconciliation into `requirements.md`/`PRD.md` never happened; the commit that delivered it says "that reconciliation is the next step" | D1/DX | unconfirmed-since-5-Sep | `decisions-and-open-items.md` table (b) |
| NEW-3 | Client was told «81 شاشة» `مثبت`; PD-15 makes it 84 | D8/DX | unconfirmed-since-5-Sep (owner-relationship decision) | ditto |
| NEW-4 | `HOLIDAYS_2026` still seeds a corpus-contradicted 1 May holiday and misses 2026-05-26 | D1/D6 | unconfirmed-since-5-Sep — **directly relevant to phase 5's corpus gate** (§4) | ditto |
| NEW-5 | 15 customer workbooks tracked in git against `CONVENTIONS.md` §7 | DX | **Confirmed still true [re-verified 17 Sep]** — `git ls-files docs/files-sent-from-them` returns 15 | `git ls-files docs/files-sent-from-them` |
| NEW-6 | `STATUS.md`'s task log lags HEAD by several commits | DX | Structurally still the pattern today, though the specific 5-Sep lag has long since been overtaken by newer commits | — |
| NEW-7 | DD-2's counsel question (Jordanian personal data hosted in Germany) has no owner on any plan register | DX | unconfirmed-since-5-Sep | ditto |
| NEW-8 | PRD §11.4's 456-uncovered-worker delta — **refuted as "owned by nobody"** by the verifier: it is `g7-shutdown-456-coverage-computed.spec.ts`, phase-5 `gate.md:60`/`:138`; only the residue (no `tasks.md` row names `g7`) stands | D6 | residue open | ditto |
| NEW-9 | `ot_authorization` ships `required` against third-meeting §1.2, tagged `unconfirmed`, with **no DD and no PD** | D4/D6 | unconfirmed-since-5-Sep | ditto |
| NEW-10 | 8 of the 11 `unconfirmed` rule-parameter tags are asserted by nothing (only DD-5/DD-6/DD-14 are gate-checked) | D0/D6 | unconfirmed-since-5-Sep | ditto |

Critic `gaps` not folded into the register above and also independently spot-checked:

| Finding | Domain | Status | Pointer |
|---|---|---|---|
| pg-boss is never constructed in production (`new PgBoss(` exists only in doc-comments; `main.ts` registers nothing) | D0/DX | **Confirmed still true [re-verified 17 Sep]** — `grep -rn "new PgBoss(" api/src` returns only the two comment lines in `partition-maintenance.schedule.ts:30` and `external-lifecycle.schedule.ts:39` | `2026-09-05-verified-findings.json` critic gaps[1] |
| `ops/backup.sh` resolves `TAJWAL_OBJECT_ROOT` against the repo root while the API resolves it against its own cwd — a dev/staging restore drill silently skips attachments | DX | unconfirmed-since-5-Sep | critic gaps[4] |
| `docs/ops/threat-model.md` carries two stale "not mitigated" rows (login controller now exists; session-secret floor now enforced) while TLS-plain-HTTP, RPO≤15min, no WAF/managed secrets and DD-2's residency question remain genuinely open and untracked | DX | unconfirmed-since-5-Sep | critic gaps[3] |
| CI never exercises the FILO Python verification half (`it.skipIf(!HAS_VENV)`, no venv step in `gate.yml`) | D4/DX | unconfirmed-since-5-Sep | critic gaps[8] |

### 2.4 High-severity findings from the verified-findings ledger (24 of 216)

Counts across the whole 5-Sep ledger: **216 findings** — by verdict `confirmed` 108, `corrected` 63, `verifier-omission` 44, `refuted` 1; by severity `medium` 65, `info` 64, `low` 63, `high` 24; by lens R1 (PRD alignment) 41, R2 (phase-3 state) 45, R3 (verification traceability) 37, R4 (test/gate evidence) 45, R5 (decisions/open-items) 48. The medium/low/info findings are already folded into the tables above and in §3/§4/§6/§7; the 24 high-severity rows are listed here for completeness (all dated 5 Sep, tree `4f7e0df`):

| Id | Domain | One-line | Verdict |
|---|---|---|---|
| R1-01 | DX | `docs/PRD.md` never modified since the initial commit — every PD-driven divergence is stale in the PRD text | confirmed |
| R1-02 | D0/D1 | A-11's clone button posts to a route no controller serves; the app spec stubs and asserts it, so the suite is green over a dead path | corrected |
| R1-03 | D0 | The stand-in for phase-0 `gate.md` §3 item 6 (a manual walk item) is a stub, not a real exercise — the same class of defect as R1-02 | confirmed |
| R2-04 | DX | `STATUS.md` was (at the time) four commits stale; phases-table row 3 named a superseded commit | corrected |
| R2-07 | D4 | T03a's `tasks.md` edit was purely additive — three re-assignments the governing text claims happened never landed as row edits | confirmed |
| R2-21 | DX | A tracked verification-unit evidence file was modified in the working tree mid-audit and not recorded — later attributed to the audit's own re-run, not a lane | corrected |
| R2-32 | D4 | The `times_unknown`/site-flag question, presented as "the one genuinely open design decision," is actually closed on the ledger by PD-126 — the open half is only *where the site-level flag lives*, and PD-126 says nowhere | corrected |
| R2-OM-01 | D4 | PD-126 and `STATUS.md`'s resume section contradict each other on the totals-only flag, written in the *same commit* | verifier-omission |
| R3-05 | D4 | `spec.md` §2.6's pairing pseudocode does not reproduce the numbers the phase-3 specs assert it does | corrected |
| R3-06 | D4 | The above is load-bearing: a real spec (`c3-midnight-month-crossing.spec.ts`) asserts against the mismatched number | corrected |
| R4-05 | DX | `STATUS.md` stale by three landed commits; its resume section text pre-dated wave 1–3 | confirmed |
| R4-24 | DX | The "one vitest at a time" rule was violated again, cross-session, during the very audit that documents the rule | confirmed |
| R4-25 | DX | Suite non-determinism (CF-45) is real, recorded, and unresolved | confirmed |
| R5-01 | DX | `docs/PRD.md`/`docs/requirements.md` never edited since the initial import | confirmed |
| R5-02 | DX | The PRD's own §12.4 change log confirms the freeze from the inside (stops at v1.1) | corrected |
| R5-05 | D7 | PD-18 reverses PRD §5.6's serial approval-chain diagram to make the client station a parallel gate | corrected |
| R5-06 | D4 | PD-146 rules twenty review-queue kinds; four different counts (17/20/17/16) were live in the tree simultaneously | confirmed |
| R5-07 | D4/D8 | PD-146 also supersedes a `مثبت` (confirmed) client answer of «ستة عشر» | corrected |
| R5-08 | D8 | A second confirmed client answer («81 شاشة») is superseded by PD-15's 84 and was on no register | corrected |
| R5-11 | D4/D9 | `STATUS.md`'s Open-blockers section still lists Q-P3-1 as unanswered although PD-142 closed it — **still true today**, see §7 row 1 | confirmed |
| R5-12 | D4 | `STATUS.md` contradicts `DECISIONS.md` inside one commit (`50a8d52`) on the totals-only flag's home | confirmed |
| R5-15 | D1/D9/D11 | Two of six PRD §11.3 customer deliverables changed state (the logistics meeting was delivered) with no document reflecting it | confirmed |
| R5-16 | D1/D9 | The fourth meeting's multi-company/separate-databases decision is recorded nowhere in the plan documents | corrected |
| R5-OM-02 | D1 | س31 (companies) — the third-meeting open question — was answered by the fourth meeting and the answer is recorded nowhere under `docs/phases/` | verifier-omission |

---

## 3. Verification traceability as the reports see it

`2026-09-05-verification-traceability.md` (lens R3) is the authoritative source for this section; it predates phase 4/5 but its traceability structure (which unit feeds which phase, and by what mechanism) has not been superseded by anything else in this lane's sources.

**Machine-readable, code-asserted fixtures exist for only 4 of the 13 verification-scripts units** (drawn from 4 of ~14 customer files): `07/transaction-fingerprint` → `transaction-july.json`; `07/phosphate` → `phosphate-july-cells.json` + `p2/phosphate-roster-2026.json`; `07/tadamon` → `tadamon-site-vs-salary.json`; `08-filo` → `filo-aug.json`. The other **9 units reach the tree only as hand-typed literals** inside phase-1/2 case specs (all six May payroll workbooks, `07/cementra`, `07/jpmc-shadeeh`, `07/amco-housekeeping`) — this is precisely the gap the phase-5 corpus harness (§4) now closes for money, via a *different* extraction path (`tools/corpus/units/`, not `verification-scripts/`).

**Untraced set per domain, as of 5 Sep 2026 (traceability table (b)):**

| Domain | Untraced/partially-traced units | What's missing |
|---|---|---|
| D4 (attendance) | `07/tadamon`'s Tadamon-vs-BioTime cross-check (58/93 = 62.4%) | unconsumed; `c8` unwritten as of 5 Sep (now landed structurally per phase-3, but the cross-unit money comparison is phase 5's) |
| D4/D9 | `07/amco-housekeeping` | **zero numbers in the tree** as of 5 Sep; its CSV-validator half went to P3-T05 (landed), its check-out-clock half deferred to phase 7 (PD-142) |
| D6 (payroll) | All six May workbooks + `07/cementra` + `07/jpmc-shadeeh` (money only; pattern facts are traced) | money deferred to phase 5 in every case; phase 5's own corpus harness (§4) is the mechanism that now closes this, unit by unit, and is mid-burn-down |
| D3/D6 | GAS1/GAS2 and Golden S1/S2 patterns (156/144 h, 256/240 h) | asserted in tests from in-file fixtures, but **not seeded** for want of two shift types (same gap as carried-forward 18) |

**INV-1…22 coverage (test-and-gate-evidence.md table (b), 5 Sep):** 11 of 22 invariants had a named spec file, all 11 correctly in their assigned phase, 0 unrecorded gaps for phases 0–3. The 11 still owed at that time: INV-1 (phase 4), INV-4/6/12/13/14/16/17/20 (phase 5), INV-19 (phase 7). INV-11 is deliberately file-less in phase 0 (exercised via `completeness-gap-and-ambiguity.spec.ts`) and is *owed as a file* by phase 5 (`phase-5-payroll/gate.md:18` names `inv-11.spec.ts`) — this lane's read of `phase-5-payroll/tasks.md` confirms `P5-T10`'s brief includes `inv-20.spec.ts` and `P5-T11` includes `inv-17.spec.ts`; INV-11 itself is not named in any phase-5 task row I read, which is a residual traceability gap worth flagging to whoever owns phase-5's gate close-out.

**Case-bank coverage (5 Sep):** A 10/10, B 9/9, C 5/10 (c1/c2/c3/c4/c9; c5/c6 → wave 4, c7/c8 → wave 5, c10 split per PD-142) — phase-3 tasks.md confirms waves 4–8 all subsequently landed (`P3-T07`/`T08` cells list `c5-24h-loops`, `c6-same-state-same-outcome`, `c7-rounding-is-a-choice` among their green targets), so **case group C is now materially further along than the 5-Sep snapshot**, though this lane's sources don't carry a fresh C-group scorecard to confirm 10/10. Group L (data-quality import validators) had **no directory at all** as of 5 Sep; `phase-3-attendance/tasks.md`'s P3-T05 row (landed) lists `l1, l2, l5, l9` among its green targets, so at least four of phase 3's five L cases are now covered — `l8` rides the same BioTime row per the task table. D/E/F/G/H/I/J/K (phase 5's own case groups) are explicitly owed by phase 5's `P5-T03` task (`api/test/cases/{e,f,g,h,i,j}/*.spec.ts`, golden numbers "never from the implementation") — this lane's sources don't show a completion scorecard for these either; the corpus harness (§4) is the *money* side of the same work.

---

## 4. Corpus gate state

### 4.1 What the harness computes, and what bucket (d) means

`api/test/corpus/harness.ts`'s header (lines 39–62) states the pipeline is spec §6.2's **load → seed → configure → overrides → run → diff → bucket → report**, re-implementing `tools/corpus/fixture_contract.py`'s contract in TypeScript "so a fixture that passes Python and fails TypeScript is impossible." Three invariants stated in the same header: **the JSON is the input, the workbook never is** (CI has no `openpyxl`); **money is never a JS number** (diffs compare `Dec`/NUMERIC(40,20) values with tolerance `abs(a−b) ≤ 1e-9 × max(1,|a|,|b|)`, computed on Decimals — INV-5); **never join on a name at run time** (a fixture row's `person_key` is resolved through `profile.person_map` exactly once — INV-8).

Every difference between the corpus file's value and the system's computed value lands in **exactly one bucket** (`harness.ts:1432-1465`, spec §6.4):

| Bucket | Meaning |
|---|---|
| **(a)** | an exception the system reproduced as a **flagged override** (the corpus's own hand-adjustments, matched by person+column) |
| **(b)** | one of the ten rows in `expected-deltas.json` (or a formula-amount advance cell, PD-408 ruling 6) — a difference the team has already investigated and can explain |
| **(c)** | a documented **accepted difference** named in the unit's own `profile.json` |
| **(d)** | **everything else — an unexplained defect.** This is the number the phase-5 exit gate needs at **zero** on all 12 units (`phase-5-payroll/gate.md` per `P5-T27`'s row: "bucket (d) = 0") |

### 4.2 The ten expected-deltas (`api/test/corpus/expected-deltas.json`, bucket (b)'s source of truth)

| Row | Unit | What it explains | Kind | Note |
|---|---|---|---|---|
| 1 | 07/jpmc-shadeeh | 7 monthly rows whose OT link was deleted (+385.5 h overtime) | `asserted` | JOD = Σ hours × salary ÷ 248 × 1.25 per row |
| 2 | 05/golden | 8 people paid Friday-29 inside Eid twice (rest/holiday lines) | `computed_from_fixture` (`deriveRow2Golden`) | −64 h / −142.74 JOD; population = rows carrying the 48 h lump; a daily-wage row is INV-4's territory, not BR-6a |
| 3 | 05/cementra-main | `ss_employee` for 13 deleted-row people the statute covers | `asserted` | pot × 7.5%/14.25%; assertion is per line per person |
| 4 | 05/gas | `ss_employee` (2 below-threshold rows) / `advance_repayment` (4 vouchered rows) | `asserted` | −43.50 JOD SS; +200 JOD deduction |
| 5 | 07/tadamon | omitted annual-leave pay, per affected row | `computed_from_fixture` (`deriveRow5Tadamon`) | annual leave computed then dropped from gross |
| 6 | 07/phosphate | `leave_pay`, 31-day month | `computed_from_fixture` (`deriveRow6Phosphate`) | monthly system pays 3.23% less (÷248 vs ÷240); population-dependent |
| 7 | 05/shutdown | `ss_employee`, the free-date cycle's April/May halves | `computed_from_fixture` (`deriveRow7Coverage`) | **"no figure was ever computed; bucket (c) until the owner confirms, then (b)"** — this row is itself an open item |
| 8 | five units (maint/tadamon/golden/cementra-main/cementra-other) | warnings raised with reasons, no money moves | `asserted_as_warnings` | Hussam 600/1,000; عمر السكري 300/1,280; معتز 1,000/900; Golden = full salary; Cementra = 290 |
| 9 | 05/shutdown | r418 نورالدين's `basic` (daily rate) | `asserted` | reproduced as a flagged override (hand rate 20 vs 40); "bucket (a), not a fact" |
| 10 | 05/gas | OT/PH/rest-day lines, every shifts row | `computed_from_fixture` (`deriveRow10Gas`) | GAS1 156 h / GAS2 144 h; INV-16 forbids the file's own denominator inversion, so this differs **by design** |

### 4.3 Per-unit bucket counts — the freshest committed report per unit

Twelve units in `api/test/corpus/units/`: **ten carry a payslip** (payroll units) and **two are hours-only / classification-only and run no payslip** (`07/amco-housekeeping`, `07/transaction-fingerprint` — `profiles.ts:43-44`), so their cohorts are deliberately empty and a clean (0/0/0/0) result proves nothing was reconciled, not that the unit is solved.

| Unit | Latest run (ULID) | Report rows | Input-truth label | (a) overrides | (b) expected | (c) accepted | **(d) defects** | Payroll-bearing? |
|---|---|---:|---|---:|---:|---:|---:|---|
| 05/cementra-main | `01M2R5N7X17HG1VJPMHJEWX673` | 173 | no source evidence — computation only | 1 | 13 | 0 | **159** | yes |
| 05/cementra-other | `01M2R5PNYHBY9EC9AKWFEH5NZV` | 10 | no source evidence — computation only | 1 | 1 | 0 | **8** | yes |
| 05/gas | `01M2R5NXR2M7A8VVNR1PV980NS` | 74 | internal secondary sources | 0 | 48 | 0 | **26** | yes |
| 05/golden | `01M2R5TYMWRMTFZ3Z30600YDTG` | 73 | internal secondary sources | 10 | 13 | 0 | **50** | yes |
| 05/maint | `01M2R5NMR053Q5X640HQ9R0V84` | 178 | internal secondary sources | 81 | 22 | 0 | **75** | yes |
| 05/shutdown | `01M2R4PA5MMBMKETFRETBS99MB` | 363 | internal secondary sources | 0 | 361 | 0 | **2** | yes |
| 07/amco-housekeeping | `hours-07-amco-housekeeping` | 0 | signed paper | 0 | 0 | 0 | **0** | **no — hours only** |
| 07/cementra | `01M2R5PYDFXG3YEDMD4DV71KTV` | 12 | no source evidence — computation only | 0 | 0 | 0 | **12** | yes |
| 07/jpmc-shadeeh | `01M2R5TCH5GSR2QX9XB2B24NDF` | 49 | no source evidence — computation only | 2 | 3 | 0 | **44** | yes |
| 07/phosphate | `01M2R5SZVSHJN2J7JHZKD6NT5C` | 173 | machine-backed 99.6% | 1 | 41 | 0 | **131** | yes |
| 07/tadamon | `01M2R5TNCA6GGZ8JJH0GZYMQ3A` | 10 | template-generated grid — computation only | 0 | 5 | 0 | **5** | yes |
| 07/transaction-fingerprint | `classification-07-transaction-fingerprint` | 0 | machine-backed 99.6% | 0 | 0 | 0 | **0** | **no — classification only** |
| **Total** | | **1,115** | | **96** | **507** | **0** | **512** | |

All twelve files are under `api/test/corpus/out/`. These are the **newest file per unit by filesystem mtime** as of this lane's read (mtimes clustered within a single ~3-minute run for the ten payroll units, roughly consistent with a single orchestrator burn-down pass); the two hours-only units' files carry no ULID timestamp (fixed filenames `hours-…`/`classification-…`) so their freshness relative to the payroll run is not independently dateable from the filename alone.

**Reconciling against the commit trail.** Recent commit messages (visible in this session's git status) record the burn-down's progress in aggregate: `16e8157` "P5-T27-B1: the burn-down's second harness pass … Σ(d) 1418 → 576" and `06d7c8c` "P5-FIX-07: an override on a non-hour line applies its value as money; a daily-wage leave day prices the model's own hour (PD-411, PD-393)" land **after** the 576 checkpoint and **before** `085011b` (the current HEAD at the time of this pass). The 512 total measured directly from the freshest `out/` files above is lower than the 576 checkpoint, consistent with FIX-07 closing roughly 64 more defects since that commit — but this lane cannot independently confirm the two counts were taken with identical methodology, so treat 512 as this pass's direct measurement and 1418→576 as the documented trend, not as reconciled to the digit.

**Reading the table.** `05/shutdown` is nearly clean (2 of 363 rows unexplained) because almost the whole file (361 rows) is captured by expected-delta row 7 — which is *itself* flagged "no figure was ever computed… bucket (c) until the owner confirms" — so shutdown's apparent near-greenness rests on an unconfirmed placeholder, not a verified reconciliation. `05/cementra-main` (159) and `07/phosphate` (131) carry the heaviest unexplained load; `07/phosphate`'s defects are dominated by systematic `basic`/`AN` (overtime hours) mismatches on individually-named people (e.g. حذيفة عمر عبدالله الزغول: file 204 h/system 216 h basic, file 92 h/system 80 h overtime) that read like a shared boundary-condition or rate-source defect rather than 131 independent bugs, but this lane's sources do not include the engine code needed to say which.

---

## 5. Test-infrastructure facts QA must know

| Fact | Detail | Pointer |
|---|---|---|
| **One vitest at a time against `tajwal_test`, across LANES and across SESSIONS** | `api/test/setup.ts` truncates ~60 business tables in a `beforeEach`, per TEST. Two concurrent runners produce `deadlock detected`, `role_permission_role_id_fkey` inside `seedUser`, "rule set … does not exist," and fixture errors that move between runs and look like real defects. Confirmed twice independently: once inside the 4 Sep session (two lanes), once inside the 5-Sep audit itself (the audit's own gate run collided with a second Claude Code session's wave-3 verification). Lane databases `tajwal_test_l1…l8` exist for exactly this. | `STATUS.md` "One test database, one vitest at a time"; `2026-09-04-session-handoff.md` §2.2; `2026-09-05-verified-findings.json` R4-24 |
| **Never run `pnpm db:reset` while any vitest is alive** | `reset.cli.ts` reads both `TEST_DATABASE_URL` and `DATABASE_URL` and drops **both** databases `WITH (FORCE)`, terminating every open connection | `STATUS.md` same section |
| **A SIGKILLed run poisons the next one** | Its backends can hold locks; the next run's `TRUNCATE` deadlocks against them. Check `SELECT count(*) FROM pg_stat_activity WHERE datname='tajwal_test'` before believing a red run | `STATUS.md` same section |
| **The a09 ECONNRESET baseline** | `a09-hand-rate-override.spec.ts` ("has no route that edits a contract rate in place") fails with `read ECONNRESET` on a concurrent PUT/PATCH check, in **every** full-suite run this lane's sources record, from the 5 Sep audit through the 17 Sep phase-4 close-out. It reproduces in isolation (harness-level, phase-1 scope), is the **sole recorded root-`pnpm gate` failure** at every gate checkpoint since (P3-T22, P4-T14 ×3, phase-5 wave 0), and is treated as an accepted, permanent baseline rather than a blocker — but it is still the reason `pnpm gate` itself never reports fully green. | `STATUS.md` P3-T22 section; all three P4-T14 handoffs; `phase-5-payroll` wave-0 section |
| **Suite non-determinism, unexplained** | `b4-personal-patterns.spec.ts` stalls ~30 s roughly 1 run in 2–3 (not a phase-3 regression: 0 modified files under `api/src` when first seen); a **separate** run returned a 401 whose JSON envelope (`{"type":"error","error":{"type":"authentication_error","message":"Invalid authentication"}}`) matches a local Ollama endpoint's shape and appears **nowhere** in this app's source. The mechanism was never established. Standing rule: **a red on a phase-0/1/2 file is a re-run candidate before it is a regression.** | `STATUS.md` carried-forward 45; `2026-09-04-session-handoff.md` §2.2 |
| **Lane DB clones by TEMPLATE** | Phase 5 wave 0 used "one DB clone per lane from `tajwal_test_fix17`/`fix15`" via the `opencode-delegate` relay, `nohup`'d and disowned, with `--session` for incremental deltas | `STATUS.md` "Phase 5 wave 0" section |
| **Perf harness traps** | `pnpm perf` swallows its own numbers — use `--config vitest.perf.config.ts --reporter=verbose`; perf files are excluded from `pnpm test` **twice** (`exclude` and the `*.spec.ts` include glob) and run by **neither** CI (`gate.yml`) **nor** `gate:phase <n>` (which runs only `test/gates/p<n>`); a perf file whose measured call 404s passes in single-digit ms forever — assert the response before timing it | `AGENT-BRIEFING.md` §3; `2026-09-05-test-and-gate-evidence.md` omissions |
| **Perf baselines and re-baselining** | Phase 2's 673/59/21 ms baseline was measured on a seed where 6 of 8 sites had NO roster (later fixed by P3-FIX-02) and was **never re-measured** (carried-forward 44, still open). Phase 3's own perf work (P3-T20) landed a real 456×31 dataset with all budgets passing (root upload 168.5 s/80,601 punches, grid 54/237 ms, cell 30.6/16.8 ms, paste 258 ms). Phase 4's department-month budget was **85% round-trip time**, not compute — a set-oriented rewrite (P4-FIX-15) took it from 32.5 s (RED vs a 20 s budget, on one machine) to 4.5 s; the lesson recorded explicitly: **"measure the shape (statement count), not the clock."** Phase 5's own perf budgets (`P5-T28`) are not yet landed. | `STATUS.md` carried-forward 44; `phase-3-attendance/tasks.md` P3-T20 row; `2026-09-16-p4-close-out.md` §2 |
| **The tablet-enrollment / offline-sync blocker** | As of the last full phase-3 gate (`P3-T22`, 13 Sep), item 11 of the manual walk is **RED and called "the gate's decisive red"**: no `sync_device_client` enrollment route exists; `GET /api/sync/reference-data` writes `issued_to = NULL` while replay requires `issued_to = deviceId`; a cold offline start lands on the login screen because `AuthBoundary`'s `GET /auth/me` cannot confirm offline. Test fixtures set `issued_to` explicitly, which is why the specs are green **over a dead production path**. Nothing in phase 4 or phase-5-wave-0 material revisits this. | `STATUS.md` "P3-T22 gate run" |
| **Path traps that exit 0 and mean nothing** | `pnpm -C api test -- <path>` runs the **whole** suite while printing a header naming one file; `pnpm -C api exec vitest run api/test/…` matches **nothing** and exits 0 (vitest's root is `api/`) | `AGENT-BRIEFING.md` §3 |
| **A control that is present, green and dead — the house failure mode, hit ≥10 times** | Named explicitly as the project's recurring failure class: a permission guard called by nothing; a completeness check wired to a fixture; a screen posting to a route no controller serves; a job module nothing schedules. The T03a handoff pre-empted a **repeat** of exactly this on the 13 new attendance permission codes (135→148, 130 new matrix rows) precisely because ten of twelve phase-2 screens were once gated on a permission that existed nowhere, found independently by six spec authors none of whom could fix it from a test file. | `AGENT-BRIEFING.md` §1; `2026-09-04-p3-t03a-shared-surface.md` §B.5 |
| **CI never runs the FILO Python verification half** | `filo-verification-unit.spec.ts` guards its Python half with `it.skipIf(!HAS_VENV)`; `.github/workflows/gate.yml` creates no venv. The unit's exit-0/deep-equals assertion against the raw `.xls` is therefore **only ever made on a developer machine** | `AGENT-BRIEFING.md` §3; verified-findings.json critic gaps[8] |
| **Verification units rewrite their own committed report** | Every `verification-scripts/*` unit echoes its invocation argv into the report header; running with a relative path silently dirties a tracked file. Run with the **committed header's path form** (absolute for `05/gas` and `08-filo`, relative for `07/phosphate`) or `TAJWAL_NO_REPORT=1 --json <tmp>` (08-filo only), and always `git status --porcelain verification-scripts` afterward. This bit the 5-Sep audit itself. | `AGENT-BRIEFING.md` §3; `analysis/README.md` |

---

## 6. Ruling ledger that changed expected behaviour

Every PD/Q id these sources cite as changing a business rule or a gate's own expectation (not the ~126 purely plan-internal PDs this lane's sources describe only in aggregate). Domain and pointer are to *this lane's sources*, not to `DECISIONS.md` itself (out of scope for this lane).

| Id | One-line effect | Domain | Pointer |
|---|---|---|---|
| PD-1…PD-3 | Node 24 (not 22)/NestJS 11/Drizzle-free/PostgreSQL 16; no Redis, no MinIO; Postgres-backed sessions | D0/DX | `AGENT-BRIEFING.md` §1; `decisions-and-open-items.md` R5-03 |
| PD-9 | `special_month_adjustment` → `special_period_adjustment`, a dated window (not a bare month) | D1/D3 | `prd-alignment.md` drift-ledger row 20 |
| PD-14 | `INV-17` moved from phase 1 to phase 5 (reverses the PRD's own P1 delivery-gate row) | D0/D6 | `decisions-and-open-items.md` R5-04 |
| PD-15 | Three new screens (T-14, B-7, RP-5) — catalogue 81 → 84 | D4/D9/D8 | ditto R5-08 |
| PD-18 | Client-approval station made **parallel**, not a serial holding station (reverses the PRD's own diagram) | D7 | ditto R5-05 |
| PD-21 | Opening-balance reconciliation tolerance set to **zero** | D11 | `decisions-and-open-items.md` table (c) |
| PD-32 | A site profile's rules carry `$PROFILE` as `site not_in ['$PROFILE']`, found by TOKEN, not `eq` | D0/D1 | `STATUS.md` carried-forward 7 |
| PD-36 | Ten roles, not eight (`internal_auditor`, `data_entry`) | D0 | `prd-alignment.md` drift-ledger row 17 |
| PD-90 | `PUT /assignments` on a segment's own start refuses `409 AssignmentOverlap` (Q-P2-1's shipped default) | D3 | `STATUS.md` §Open blockers |
| PD-99 | `boundarySplit()` now derived from the two window-edge halves, not collapsed | D3 | `prd-alignment.md` drift-ledger row 23 |
| PD-102 | Reads refresh before they select; the seed can mark the whole queue consumed and compute nothing | D3 | `STATUS.md` handoff (phase 2→3) |
| PD-105/PD-131 | Corpus corrections: 48 duplicates (not 49), 148 unpaired (not 172), 263/265 midnight crossings (not 260); 37 BioTime employees (not 36) — but PD-105's own citation of "the PRD and the analysis both say 36" is itself wrong (neither does) | D4 | `verification-traceability.md` §Findings R3; `decisions-and-open-items.md` R5-18 |
| PD-117/PD-118 | Refresh queue gains a consumer dimension; a day-grain roster read (`rostering_day()`) is exported — the two seams phase 3 needed from phase 2 | D3/D4 | `phase-3-attendance/tasks.md` P3-T00a/b |
| PD-120 | `negative_rest_gap` seeds `blocks_close = true`; the payroll-close gate goes from 9 reasons to 2 | D6 | `prd-alignment.md` drift-ledger row (P3-T04 note) |
| PD-121 | `first_day_back_allowance_reason_code` → a boolean `_enabled` flag on `grace_policy` | D4 | `2026-09-04-p3-t03a-shared-surface.md` R-... (ruling table) |
| PD-124 | Six of eight sites' patterns extended to a full calendar year (not a January-only monthly slice) — closes carried-forward 40 | D3/D4 | `STATUS.md` carried-forward 40 |
| PD-126 | **No totals-only SITE mode.** `times_unknown` is a property of the RECORD; a numeric block cell on a no-record day writes a `times_unknown` record, never fabricated in/out times | D4 | `STATUS.md` carried-forward 31/32; `phase-3-attendance/tasks.md` §P3-T03a |
| PD-130 | `physical_rows` added to `ImportBatchRow`/`CleaningSummary` (distinct from `row_count`, which stays the parsed-punch identity) | D4 | `phase-3-attendance/tasks.md` P3-T05 row |
| PD-134 | Cleaning's silent-drop branch for pending check-ins ruled deleted — but per the 5-Sep replay, the **rewritten** pseudocode still drops 63 in-window check-ins with no queue item, contradicting this PD's own claim | D4 | `state-of-the-build.md` §4.4; `2026-09-05-p3-t03a-shared-surface.md` R-8 |
| PD-135 | `manual_pair` (not `manual`) is the pairing-method value for a human-repaired pair | D4 | `phase-3-attendance/tasks.md` §P3-T03a table row 8 |
| PD-140 | `manualEntrySchema` gains a totals `{seconds}` path, gated on the record's own `times_unknown` | D4 | `2026-09-04-p3-t03a-shared-surface.md` R-18 |
| PD-142 | `c10` **SPLIT**: CSV-validator half → P3-T05 (landed), check-out-clock half → phase 7; `6.3` decodes as the duration 6:30, not the time 15:30 | D4/D9 | `phase-3-attendance/tasks.md` §P3-T03a table; `decisions-and-open-items.md` R5-11 |
| PD-144 | `t14.spec.tsx` struck from P3-T03, re-assigned to P3-T17 (there was no `T14RosterVsActual.tsx` to import) | D4 | `phase-3-attendance/tasks.md` §P3-T03a |
| PD-146 | **Twenty** review-queue kinds (not seventeen); supersedes a `مثبت` client answer of «ستة عشر» | D4/D8 | `decisions-and-open-items.md` R5-06/R5-07 |
| PD-149 | Every perf header must record which tree its numbers came from | D3/DX | `STATUS.md` carried-forward 44 |
| PD-150 | `drainAttendanceOutOfRoster` — the out-of-roster refresh consumer — owned by P3-T11/T24d, not a rostering-side hook | D3/D4 | `phase-3-attendance/tasks.md` P3-T24d row |
| PD-154 | `awaiting_credentials` suppresses `silent`, closing the double-alert half of carried-forward 37/42 (the `client_device`-never-polls half stands) | D4 | `STATUS.md` carried-forward 37/42 |
| PD-155 | Escalation job excludes `deferred`; a deferral does not move `due_at` — closes half of carried-forward 34 | D4 | `STATUS.md` carried-forward 34 |
| PD-162/PD-163 | Verification units need a `.venv`; phase 3 keeps `api/test/cases/l/` and must **not** reuse `requirements.md`'s Group-L examples (claimed by phase 8 too) | D4/D10/DX | `AGENT-BRIEFING.md` §3; `test-and-gate-evidence.md` table (c) |
| PD-164 | Corrects the msw/OpenAPI wording trap in phase-3 `gate.md` §2 (msw and Playwright are dependencies of nothing in the repo) | D4/DX | `test-and-gate-evidence.md` omissions |
| PD-179 | Falsifying specs are the orchestrator's step, never a lane's, for any newly-discovered unowned route | DX | `phase-3-attendance/tasks.md` P3-T26/T27/T28/T30/T31 rows (repeated) |
| PD-243/PD-311/PD-312/PD-313 | T-13/T-14 comparison rules: nullable `job_no` on both row types; a 4 h strict-`>` mismatch band; the detector is a separate task from the pure reads; declared hours apportioned evenly over a department's contracts | D4 | `phase-3-attendance/tasks.md` P3-T30 row |
| PD-337 | Roster-mismatch detection raises beyond-band contract-months through `raiseQueueItems`, with exact six-key evidence and rerun idempotency | D3/D4 | `phase-3-attendance/tasks.md` P3-T33 row |
| PD-346 | An explicit JSON `null` is FILLED when the schema admits null and defaults to null; the مقطوع completeness warning is phase-5's cross-kind assertion, not phase 4's | D5/D6 | `2026-09-16-p4-t14-gate-rerun.md`; `STATUS.md:11` |
| PD-347/PD-348 | Append-only supersession for the person-day classification layer and the midnight-split decision | D5 | `STATUS.md:11` (Phase 4→5 handoff) |
| PD-349 | The reverse midnight/PH crossing orientation (entry day IS the PH) has no bucket-order ambiguity — classified by physical local-midnight segments against the entry PH day's carried roster hours. **The one PD in this lane's sources actually propagated into `docs/PRD.md`/`docs/requirements.md`** (`5271569`, 14 Sep) | D5 | `git show 5271569`; `STATUS.md:11` |
| PD-350 | The overtime pool is per contract-month | D5 | `STATUS.md:11` |
| PD-351 | **The window is the law of dates**: a superseded system rule set still governs its own closed `[effective_from, effective_to)`; `activate()` closes the predecessor's window; every as-of resolver reads both `active` and `superseded` | D5/D6 | `STATUS.md:11`; `2026-09-16-p4-close-out.md` §1 |
| PD-352 | T-4's per-contract buckets are filled server-side from `day_classification` (were previously hard-coded `null`) | D5 | `2026-09-16-p4-close-out.md` §4 |
| PD-353…PD-361 | Phase-5 wave-0 rulings: gate date stays on `legal_entity`; two quantity columns; `NUMERIC(40,20)` exact values with `amount = trunc(exact_amount,4)` as a CHECK; GUC-guarded write paths with dedicated SQLSTATEs; `incomplete` status + ASCII channel codes; template evolution by version incl. `queue_sla`; `pay_model.monthly` stays v1 plus five new codes; brackets in a table | D6 | `STATUS.md` "Phase 5 wave 0" |
| PD-378 | Twelve new person-keyed payroll tables had no Mover registered — a real phase-5 finding from the gate's own fixture-smoke interference | D0/D6 | `STATUS.md` "Phase 5 wave 0" |
| PD-393/PD-401…PD-412 | The phase-5 corpus-reconciliation rulings (bucket semantics item 5's exception counting; overrides/derivations per unit; §6.5's hours-only-sheet exemption; totals-row attribution to explaining rows; formula-amount advance cells bucket as (b); a daily-wage leave day prices the model's own hour; an override on a non-hour line applies as money) | D6 | `api/test/corpus/out/*.md` (cited inline in every report); `api/test/corpus/harness.ts:343,1085,1453-1456`; git `16e8157`/`06d7c8c` |

---

## 7. Contradictions between these sources

Recorded, not resolved, per the lane's rule 4. Rows 1–3 are **current** (both sides re-read on 17 Sep 2026 or later within this pass); rows 4–6 are contradictions the 5-Sep audit itself documented and are included because nothing in this lane's later sources shows them corrected.

1. **Q-P3-1's status.** `STATUS.md`'s current §Open blockers section states Q-P3-1 ("is `c10-checkout-time-kept.spec.ts` deferred to phase 7, or does phase 3 commission a fifth corpus extraction?") in full, as an unresolved owner question, with no closure marker — the same wording it has carried since 4 Sep. `phase-3-attendance/tasks.md`'s §P3-T03a table, read in full for this report, records: *"c10-checkout-time-kept.spec.ts, check-out-clock half | P3-T03 | phase 7 … | PD-142 — no AMCO corpus fixture and no CSV parser exist"* and *"c10, CSV-validator half | P3-T03 | P3-T05 | PD-142"* — and `P3-T05` is listed as **LANDED** with `l1,l2,l5,l9` and the CSV-validator half of `c10` among its green targets. Two pointers, unresolved by this lane: `STATUS.md` §Open blockers (Q-P3-1 text) vs `phase-3-attendance/tasks.md` §P3-T03a table + P3-T05 row.

2. **Three carried-forward items whose closing task has landed, but whose STATUS.md body was never updated to say CLOSED.** Item 21 (absence-reduction re-key) is closed by `P3-T00c` (`c95695d`); item 30 (phase 3's two stated phase-2 dependencies) is closed by `P3-T00a`/`P3-T00b` (`38a6eea`/`eb9d36e`); item 33 (reference-slice producer) is closed by `P3-T26` (`1a545d9`/`8e2f242`). All three tasks are wave-0/early-wave-1 work from 4–8 Sep 2026; `STATUS.md`'s carried-forward register (read in full for this pass, current as of the same session that produced today's Phases table) still presents all three with open or half-open wording, using future-tense closing conditions ("it stops blocking anything when P3-T26 lands") for a task that has since landed. This is the same pattern the 5-Sep critic flagged for these exact three items (its contradiction #14: "Bodies of 21, 30, 33 still read open") — it has persisted through at least 13 more days and the entirety of phase 3's remaining implementation. Pointers: `STATUS.md` carried-forward 21/30/33 vs `phase-3-attendance/tasks.md` P3-T00a/P3-T00b/P3-T00c/P3-T26 rows.

3. **`STATUS.md`'s own "Where the next session resumes (phase 5 — payroll)" section is stale relative to `STATUS.md`'s own Phases table, in the same file.** The resume section (written immediately after the phase-4 close-out, before phase-5 wave 0 began) instructs the next session to "Start phase 5 from `docs/phases/phase-5-payroll/`… confirm the DD decisions phase 5 needs" as a first action. The Phases table, read in the same pass, records phase 5 as "in progress (T01–T26, T28, T29, T17b, FIX-01…07, T27-H/B1/B2 landed; T27 burn-down continuing…)" — i.e., dozens of tasks past the point the resume section describes. Pointer: `STATUS.md:12` (Phases table) vs `STATUS.md` §"Where the next session resumes (phase 5 — payroll)".

4. **[5-Sep, unconfirmed since] STATUS's resume section vs `DECISIONS.md`, written in the same commit.** `STATUS.md`'s (then-current) resume section recommended `site.records_times_from DATE` as the home for the totals-only flag; `DECISIONS.md`'s PD-126, in the exact same commit (`50a8d52`), explicitly **refuses** that shape ("no schema, no migration, no rule kind"). The 5-Sep critic resolved this in PD-126's favour under the project's own "a PD wins" rule. Not independently re-checked against the current `STATUS.md` text in this pass beyond what §2.2 records. Pointer: `2026-09-05-decisions-and-open-items.md` R5-12.

5. **[5-Sep] Two `mثبت` (confirmed) client answers superseded with no register entry at the time.** «81 شاشة» (`docs/answers/2026-08-31-screens-count.md`) vs PD-15's 84; «ستة عشر» queue kinds (`docs/answers/2026-09-01-review-queues.md`) vs PD-146's twenty — the second is at least named on carried-forward item 46 as an explicit owner decision; the first was, as of 5 Sep, on no register at all. Not re-checked against current `docs/answers/` content in this pass (out of this lane's source list). Pointer: `2026-09-05-decisions-and-open-items.md` R5-07/R5-08.

6. **[5-Sep] A phase-3 spec ruling (PD-134) claims a defect is deleted; the rewritten code still has it.** PD-134 states the cleaning pipeline's "silent-drop branch is deleted." The 5-Sep audit's own replay of `spec.md` §2.6's rewritten pseudocode against the committed corpus fixture found it **still** silently discards 63 in-window check-ins with no queue item, contradicting both PD-134's own claim and spec §2.5's "a punch is never dropped." Whether this was corrected when P3-T07 (which owns `pairing.service.ts`) was implemented is not verifiable from this lane's sources — `phase-3-attendance/tasks.md`'s P3-T07 row shows the task **landed**, but landing a task is not the same as this lane confirming the specific pseudocode/implementation gap closed. Flag for the implementation-lane's report to confirm or refute against the actual `pairing.service.ts` and `no-silent-cleaning.spec.ts`. Pointer: `2026-09-05-state-of-the-build.md` §4.4; `2026-09-05-p3-t03a-shared-surface.md` R-8; `phase-3-attendance/tasks.md` P3-T07 row.
