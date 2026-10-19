# Tajwal — UX architecture redesign

**Status:** design report — nothing in the product was changed. **Date:** 9 Oct 2026. **Code baseline:** `main` at `5faacc3e` (87 registered screens).
**Method:** a five-round adversarial debate between Claude (Opus 5.5, orchestrator) and Codex (`gpt-6.1-sol`, reasoning effort `high`, one continuous Codex thread `01a11ff1-ff98-7993-b2cd-503cce27e968`, read-only sandbox). Both agents investigated the repository independently before Round 1. Two read-only research lanes (Claude Sonnet) produced the per-screen composition inventory and the journey evidence pack used by Claude.
**Evidence labels:** **OBS** = observed in code, decisions, training or QA at the cited path · **ASM** = assumption needing user research · **REC** = recommendation. URLs in §5–§7 are proposed, not implemented.

---

## 1. Executive summary

**The problem is not the sidebar.** Tajwal's UI is a flat catalogue of 87 peer screens generated one route per registry row (`app/src/App.tsx:10-19`). It has no notion of *which subject the user is working on* and no notion of *what comes next and who owns it*. The server already knows both: gates, blockers, approval stations and `fix_link`s. The UI exposes that knowledge inconsistently. The result:
- Users re-pick the same client, person and month on screen after screen.
- Money writes fall back silently to the first row.
- By a heuristic link census that excludes global navigation, about 52 of 87 screens have no in-app link into them.
- The golden-path month needs 27 screens, 7 accounts and about 13 account switches, and it still leaves out settlement, payment files and billing.

**The recommended architecture** has seven layers:

1. **One stable staff IA with eight areas plus a Settings utility.** The areas are عملي، العملاء والمواقع، الموظفون، التخطيط، الدوام، الرواتب والمدفوعات، الفوترة، and التقارير والرقابة. Areas are organised by kind of work, not by database module.
2. **Canonical, addressable subjects.** Each subject has one URL and one editor: client, commercial contract, site, dated department, person, employment contract, department-day sheet, import batch, payroll run, payslip, person settlement, payment file, invoice, and others. Contextual pages show projections and links, never competing editors.
3. **A shared work-month page** (`/work-months/:department/:month`). It coordinates the department-month lock unit and shows attendance readiness, approval progress, exceptions, financial readiness and the close checklist as **parallel states**, not a single progress bar. It lives outside Payroll's permission boundary so site managers and department heads can see it.
4. **Typed work queues behind عملي.** Sheet approvals, financial approvals, exceptions, identity work and requests each keep their own semantics (PD-659). Notifications are kept separate from tasks.
5. **Population operations, each with its own contract.** Financial batches (payroll for many departments, person settlements) run as durable server jobs: select → validate → preview the exact subjects and sources → execute → per-subject receipts → revalidated retry. Approval batches keep PD-671's common-route rules. Guided range preparation is navigation over the existing per-day sign command.
6. **A shared readiness component, a three-state action rule and URL-carried context.** Actions are shown, disabled with a reason, or hidden. Context travels in the URL. Field mode is a presentation of the same identity and outbox. The client and employee portals are separate shells.
7. **Selectable working views.** Each role gets a 3–4-area primary navigation. Working views change presentation only, never authority.

**No business capability is retired.** All 87 screens are mapped in §6: 19 keep their responsibility in a new home, 39 are redesigned, 8 become sections or actions of another destination, and 21 are split. Old routes become aliases.

**Four things must exist before the UI can deliver.** The redesign depends on server work, not only screens:
- **Readiness read models** with month attribution. Review-queue and approval-statistics endpoints have no month parameter today.
- **Durable batch jobs.**
- **A settlement completeness model** that detects a person's unfrozen second department. This is the largest correctness risk.
- **A supported way to price a client's first commercial contract.** The G-01 dependency cycle cannot be fixed by UI alone.

Six owner rulings are listed in §11.

**Roadmap (§9):** nine increments (I0–I8), starting with low-risk truth fixes (fake chrome, dead links, first-row fallbacks) and canonical URLs with aliases. Then the work-month page and typed queues, then records, then population operations. Navigation consolidation comes last, after the journeys work.

---

## 2. Current UX diagnosis

All findings re-checked at `5faacc3e` unless marked. The September operational map (`docs/system-operational-map/`, written at `cc909cb0` with 85 screens) is now partly stale. R-12 and T-16 were added to the registry after it. E-9 and RP-1…3 were already registered but became implemented capabilities later. PD-656/657 full-chain gating, PD-673 segments and the PD-689…691 freeze order also came after it (Codex R1, corrected in R5).

### 2.1 Structure

| # | Finding | Evidence |
|---|---|---|
| D1 | **Flat routing, no subject URLs.** One `<Route>` per registry row inside a single shell route; no entity-ID route patterns and no subject-level nested destinations. Detail screens are list screens that read a query parameter, and those parameter names are inconsistent (`?id`, `?person`, `?period`, `?month`, `?department_id`, …). E-2's `useParams().id` branch can never fire. | OBS `App.tsx:10-19`; `E02EmployeeFile.tsx:104-106`; composition census §4 |
| D2 | **Navigation mirrors modules.** The sidebar tree is module → group → screen, in declaration order (`screens.ts:180`, `Sidebar.tsx:53`). T-7, which gates close, sits under «البصمة والتنظيف». A-8, which gates payroll, and A-21, the editor for overtime reasons, sit under «المرجعيات». B-4 sits under «التحليل». | OBS; NG-10/19/37 |
| D3 | **Home is a screen directory with fake numbers.** «دليل شاشات النظام» shows "81 screens, demo data, no database" and hard-coded KPIs, and it is not filtered by permission. Sidebar counters, TopBar «650»/«+456», the bell «7», and the StatusBar «بيانات تجريبية»/«إصدار 7» are all hard-coded. F2, F3, Ctrl+K and Ctrl+S are shown in the shell with no shell-level handlers (F3 works only inside E-1, `E01EmployeeList.tsx:147`). TopBar search matches screen titles only. | OBS `Home.tsx:36`; `Sidebar.tsx:10-19`; `TopBar.tsx:36-38,93-103`; `StatusBar.tsx:69-71` |
| D4 | **Relationships are prose.** About 52 of 87 screens have no in-app inbound link. This is a heuristic count: string-literal route links in `app/src`, excluding the sidebar, Home and TopBar, so it may be off by a few. These include the daily workhorses T-2, T-16, P-1, P-3 and P-12 (heuristic grep, ± a few). A-1, A-2, A-4 and A-11 point at each other only in text. | OBS journeys §A census; NG-01/02/04/05 |
| D5 | **Permission promises are inconsistent.** Some read screens are gated on write codes (T-1/T-2/T-3/T-10 `.manage`, P-2 `payroll.run.compute`). Write controls show for read-only users and then 403 (A-3, A-4, A-11, A-16, A-18, E-3, E-4, E-7). Home and TopBar ignore permissions. | OBS NG-09/25/34; G-05; `E07FieldOnboarding.tsx:948-972` |

### 2.2 Composition

| # | Finding | Evidence |
|---|---|---|
| D6 | **Crowded composite screens.** A-1 puts client, commercial-contract versions, holiday recognition, billing face and billing parameters on one 1,111-line surface with 6 modals. 13 page files exceed 1,000 lines. T-1 (2,679 lines with its local children), T-2 (2,636) and E-9 (2,612 across 10 files with 10 modals) are the biggest families. | OBS `A01Clients.tsx:617-1104`; composition census §5 |
| D7 | **Modal-first mutation.** 70 page files use `Modal` and 11 use `Tabs`. Tab state is usually local, so a tab cannot be linked (NG-12). `ScreenHelp` is used on one screen (R-8). | OBS composition census §2 |
| D8 | **One fact, two editors, or one problem, three surfaces.** Holiday recognition is edited on A-1 and A-8. Site-profile apply is on A-2 and A-11. Unknown badges are handled on A-15 and E-4. Seven screens edit attendance (T-1/2/3/6/8/10/16). R-10, T-13 and T-14 are *different* comparisons with no links between them. | OBS per-screen inventory; Codex R2 (R-10 ≠ T-13 ≠ T-14) |
| D9 | **Spec traceability leaks into user UI.** 70 `RefTag` and 312 `refId=` usages show PD/FR/§ references on cards. Screen codes appear in user-facing text («من شاشة E-4»). | OBS grep `app/src/pages`; NG-06; owner rule: training uses screen names |
| D10 | **Fake or dead controls.** T-12 «حفظ القواعد» persists nothing. P-13's period select has one option. P-9 download is permanently disabled. T-1 «تصدير» is a toast. Two links are dead: `T05ImportConsole.tsx:454` points to `/attendance/review-queues`, and `T01MonthlyGrid.tsx:1359` uses `href="#/t6"`. | OBS composition census; NG-24/27/30/42 |

### 2.3 Context and flow

| # | Finding | Evidence |
|---|---|---|
| D11 | **Context is re-entered across hops.** Coverage is inconsistent, not absent. Good: E-1 → E-2 → E-3 carries the person, T-5 → E-4 carries `returnTo`, R-2 → R-3 carries site/period/cycle. Bad: in one payroll pass the **month** is picked 4 times (P-2, P-8, P-4 with the person, P-11). P-11's repair links go to a bare P-2/P-10/P-12. T-16's six filters are re-entered by each approving role. B-2 ↔ B-6 drop the invoice. E-3 → R-5 re-searches the person. | OBS GP-15, GP-19…21; `P11Close.tsx:447,876,939-945`; CW-04/05/06 |
| D12 | **Silent first-row targets for writes.** P-2 uses `cells[0]`, P-11 `periods[0]`, T-2 `sheets.rows[0]`, B-1/B-2 `contracts[0]`. E-8 uses the first site with department null, and the S-1 leave form defaults to the first contract. Training compensates with "choose even if pre-selected". | OBS `P02PayrollRun.tsx:319`; `P11Close.tsx:281`; `S01EmployeePortal.tsx:235`; WCP §2.7 |
| D13 | **The lifecycle is invisible, and it is not linear.** Attendance, decisions and approval run **per department-day**. Readiness is rechecked at every advance, and a sheet is immutable after the client's final approval (PD-650, PD-681…683). Payment runs need full-chain completion (PD-656). Payroll then runs freeze → settlement → payment files → close (PD-689…691). Billing has its own gate (PD-657). Only text callouts state this order. P-1 shows payroll blockers and approval statistics, but no day-level state. | OBS `docs/phases/DECISIONS.md:926-960`; `P01CycleDashboard.tsx:30-82`; F-07 |
| D14 | **Multi-actor work with no visible handoffs.** The golden path needs 7 accounts and about 13 switches, and no role finishes it. Nothing shows "waiting on the department head since…". | OBS GP-03…21; G-05 |
| D15 | **Hidden setup preconditions surface late.** A new site stays invisible until per-user scope grants. A missing client chain refuses signing (PD-651). Contracts without a package give zero billing lines (R04-E-001, fixed by PD-675). Missing SS wage halted every payslip (E2E-007, since fixed — the redesign must support the remediation path). | OBS RES §4/§7; R04-E-001; E2E-007 |
| D16 | **Atomic operations where the business works in batches.** Sheets are sent one day at a time; the course fixture needed 16 separate sends for one department-month (G-16; `golden-path-wadi-nour/_notes/resolutions.md:37`). Settlement is per person (`tools/e2e/actions/p12.ts:31-52` enumerates people through E-1). Payroll runs one department-month cell per command. | OBS |

### 2.4 Strengths to keep

- A-12 completeness rows carry server-built `fix_link`s.
- P-1 blockers link to T-7.
- T-5 → E-4 → T-5 uses `returnTo`.
- E-1 → E-2 → E-3 carries the person.
- P-4 line traces explain each line.
- E-2 tag membership reuses `TagMembershipModal`.
- The UI kit (Page, DataTable, Drawer, MonthPicker, PersonPicker) and Arabic numeric treatment are solid.
- `tools/e2e/nav.ts` already supports parameterised routes, so nested URLs do not break the harness.

**Root cause (REC):** the product lacks a **subject model** (what am I working on) and a **progress model** (what is ready, what is blocked, who acts next). Both exist on the server, and the UI uses them only in a few places.

---

## 3. Five-round debate record

**Provenance (author-provided, not UX evidence):** `gpt-6.1-sol` had been refused on this account on 30 Sep (HTTP 400). A probe on 9 Oct 2026 09:14 UTC returned `READY`, so the requested model was used. The user's explicit request for it overrides the standing "no sol models" rule, which applies to QA lanes. Codex Round 1 ran 09:15–09:29 UTC.

| Round | Claude | Codex (`gpt-6.1-sol` / high) | Outcome |
|---|---|---|---|
| **1 — independent proposals** | **Work-mode IA:** a top-level unified Inbox; a top-level **Period workspace** (department × month) with a linear stage rail (attendance → review → approvals → payroll → settlement → close); records for client/site/person/invoice; a Finance "registers" area; a separate Field shell; A-17 on Site, A-14 on Client. | **Domain work areas + canonical records:** My work; Clients & service; Workforce; Operations (planning + attendance + devices); Payroll & payments; Billing; Reports & control; Settings. The period is a financial subject inside Payroll; there is no universal month progress. Also corrected the stale September map (R-12, T-16, E-9, RP live; PD-656/657; PD-673). | Two different organising bets. Both mapped all 87 screens. Neither retired a capability. |
| **2 — adversarial critique** | Against Codex: "Operations" is the old module with a new label (~30 screens for SS). Month state is split across 3 areas, and SM cannot open most of Payroll. No global entity search. Batch work unspecified. Department record over-nests. The contract directory has no evidenced task. Leave and advance are split by backend. No approval-progress view for non-approvers. Role filtering barely reduces navigation. Device config crowds daily work. Self-critique: PD-659 rules out a merged inbox; PD-650/682 break a linear rail; PD-650 puts range approval out of scope. | Against Claude: the department-month container misdescribes **person-level settlement** (`settlement.service.ts:68,335,373`). The rail implies one stage and one owner while days interleave. Period-scoped review needs a new read model (no month filter, `queues.ts:93`). The unified inbox conflates states (PD-659). "Range send" mixes four batch semantics. Wrong merges: A-3 is client-owned; R-10/T-13/T-14 differ; P-13 is a payslip transfer; departments are dated instances. A-17 on Site is too narrow. The Field shell forks the capability model. Finance registers are a new miscellaneous module. Record sections can become mini-menus. Underdesigned journeys: E-9, import loop, changed sheet, two-department settlement, free-date cycle, offline recovery, report jobs. E-6 returns an empty ledger. | **Claude conceded:** settlement ownership, R-10/T-13/T-14, A-3, P-13, departments, Finance registers, Inbox → typed queues, Field shell → mode, P-1 already shows approval statistics. **Codex conceded:** a coordination surface is needed, matrix batch entry, a defined field layout, client-context chain editing, a shared readiness presentation, a no-first-row rule, and E-6's limits. |
| **3 — alternatives** | For each of D1–D9: compared alternatives and recommended split Planning/Attendance, a neutral work-month page, person-only contracts plus saved views, leave/advance intake by actor, federated search, approval progress in Attendance, devices split between Attendance (health) and Settings (configuration), light working views, and guided range review with range-sign as an owner ruling. | Same comparisons with permission evidence. Recommended split Planning/Attendance (B), a neutral `/work-months` gated on `payroll.period.read` (SS deliberately denied), **a contract worklist as a secondary view (B)**, request intake → typed decisions → domain execution (C), federated search with a masked-ID policy, a Decisions/Progress split, devices split (C), working views with 3–4 primary areas, and D9-A now / D9-B ruled. Proposed the merged IA. | **Converged** on 8 of 9 decisions. Claude accepted the contract worklist (Codex's D3-B). Open: E-9 placement. |
| **4 — stress test** | 12 scenarios (S1–S12) against the merged IA, with today's evidenced paths. Forced changes: server readiness models, typed financial queue, population operations, durable in-flight records, permission-aware next actions, owner rulings. | The same 12 scenarios, with canonical URLs and acceptance criteria. Corrections: **DH cannot approve payslip-line overrides** (PM/HR/SA; `matrix.ts:1995`); **PD-681 forbids ordinary attendance writes after client-final approval**; during the chain a meaningful change stays at the current station with a diff; PD-658's older completed-instance restart wording must be reconciled with PD-681, not relabelled; **a browser loop is not an adequate 30-cell operation** — a durable batch job is needed; **settlement completeness** is the largest correctness risk; G-01 is a dependency cycle (`A01Clients.tsx:163`, `commercial-contract.service.ts:339`); client-admin rep management needs a narrow read model. | Claude accepted all four corrections. Batch timing stayed contested; see UD-2. |
| **5 — synthesis review** | Wrote the draft synthesis. | Endorsed the direction but not the unchanged draft. Found factual errors (R-3 authored patterns, A-11 apply works, D1/D3/D11/D16 wording), a misstated batch consensus, mapping gaps (A-12, R-3, R-11, T-13, P-2, P-11 reopen, P-12, A-18/S-1), deliverable gaps, and 10 unsafe roadmap assumptions. | Accepted and rejected points are listed in §3.1. Codex's dissent is recorded verbatim. |

### 3.1 Round 5 review notes

| Codex R5 point | Disposition |
|---|---|
| Factual corrections: E-9/RP wording, D1 nested-shell wording, D3 shell handlers, D11 month-only, D16 fixture-specific, A-11 apply works, R-3 authored patterns (PD-619), onboarding has approve/reject + resubmit (no "return" state), E-9 frequency unsupported | **Accepted**; applied in §2, §6, §7 |
| "Throws away" → "exposes inconsistently"; 52/87 labelled heuristic | **Accepted** |
| Round 4 approval wording; batch timing not consensus; UD-1 provisional; UD-3 is a security decision; probe = provenance | **Accepted**; §3, §4.2 rewritten |
| Mapping: A-11, A-12, R-3, R-11, T-13, P-2, P-11 reopen, P-12, A-18/S-1 read contracts; current-route column | **Accepted**; §6 updated |
| Spec gaps (E-9, EOS, coverage exceptions, free-date cycles, financial decisions, correction cases, report jobs, offline recovery) | **Accepted**; §7.12 added |
| S1–S12 actors, exception branches and acceptance criteria to be self-contained | **Accepted**; §8.4 added |
| Roadmap dependency I2 → I3; I0 not zero-risk; separate bulk semantics; retry revalidation; financial count authorisation; write-scope verification; payment-file population; alias rules; harness limits; keep 403/409 recovery; adapt (not freeze) keyboard code, no global Esc | **Accepted**; §4.1 AD-6/AD-7, §5.1, §9 updated |
| Validation coverage (import recovery, scope/search, invoice correction, self-service, client admin); metric on discoverability | **Accepted**; §10, §11.3 updated |
| Canonical mutation contract with multiple entry points instead of "one exclusive location" (dissent 4) | **Accepted** as AD-5's meaning; no remaining disagreement |
| Live-pilot client loops (dissent 1) | **Accepted.** Claude withdraws the pilot-loop position. Prototypes may simulate outcomes without writing; any live financial population operation needs durable orchestration (AD-6). UD-2 is closed in Codex's favour and kept in §4.2 for the record. |

**Codex dissent, verbatim (Round 5):**

> I do not endorse client-side loops for live payroll or settlement population operations, including an internal pilot. Non-writing prototypes may simulate outcomes; user-relied-on financial batches require durable orchestration with explicit subjects, safe retries, authorisation and audit receipts.
>
> I retain Reports & assurance as my provisional home for the opening-balance migration/reconciliation workbench, linked from Workforce and Payroll. Workforce remains a legitimate alternative; its placement was not agreed.
>
> I support attendance-only coordination information for supervisors through authorised surfaces. I do not endorse silently widening payroll.period.read or treating attendance permission as an alternative grant to the work-month page.
>
> I endorse a canonical mutation contract and reusable editor for each fact, with multiple contextual entry points. I do not endorse requiring users to visit one exclusive record location before they can perform every authorised change.

---

## 4. Architectural decisions and unresolved disagreements

### 4.1 Decisions

| # | Decision | Alternatives rejected | Why | Evidence |
|---|---|---|---|---|
| AD-1 | **Canonical subject URLs** (`/people/:id/...`, `/work-months/:dept/:month`, `/payroll/runs/:id`, …). Old routes become aliases that translate their query parameters. | Keep flat routes with query parameters; a global sticky context store | Reload, back, deep links and handoffs need identity. A sticky global store chose wrong write targets. | D1, D11, D12; `tools/e2e/nav.ts` supports parameterised routes |
| AD-2 | **Eight staff areas plus a Settings utility.** The areas are عملي · العملاء والمواقع · الموظفون · التخطيط · الدوام · الرواتب والمدفوعات · الفوترة · التقارير والرقابة. | 7 database modules (today); one "Operations" area (Codex R1); a work-mode IA with Periods and Finance registers (Claude R1) | Planning (forward-looking, weekly) and Attendance (daily, backward-looking) are different rhythms. Payroll and Billing have different subjects and gates. | PERSONAS §2.3/2.4; Round 3 D1 |
| AD-3 | **Work-month = shared coordination subject**, not an execution container and not a top-level area. Reached from عملي, Site, Attendance and Payroll. Gated on `payroll.period.read`. Shows parallel states. | Inside Payroll (hides it from SM/DH); a top-level Periods area with a linear stage rail (Claude R1) | Department × month is the lock unit, but sheets are per day, settlement is per person and billing is per contract/package. | PD-650, PD-689…691; `settlement.service.ts:373`; `matrix.ts:1941` |
| AD-4 | **Typed queues behind عملي:** sheet approvals · financial approvals (override, close, credit note, advance) · exceptions · identity (badges, duplicates, onboarding) · requests. Notifications are separate. | One mixed inbox (Claude R1) | Different states and actions. PD-659 keeps approvals separate from T-7 and P-11. | PD-659; `T16ApprovalInbox.tsx:140`; `N01Notifications.tsx:92` |
| AD-5 | **One canonical mutation contract and reusable editor per fact,** opened from several contexts with the subject prefilled. Other contexts show projections and links. Users are never forced to one exclusive record location to make an authorised change. | Separate, divergent editors wherever a fact is shown | Today A-1 and A-8 both edit holiday recognition, and A-2 and A-11 both apply profiles. | D8 |
| AD-6 | **Population work is three distinct contracts, not one.** (a) **Financial population jobs** (multi-cell runs, settlement batches): explicit selection snapshot → validate → preview of subjects, sources and exclusions → durable server job with job identity, initiating and effective actor (incl. delegation), reason, idempotency keys and source fingerprints → per-subject receipts → retry of the failed subset with **renewed validation and execution-time authorisation** (a saved preview never authorises). (b) **Approval batches** keep PD-671 semantics: common route, server refusal, no batch reject. (c) **Guided range preparation** is navigation over existing per-day commands. | One generic bulk contract; client-side loops for live financial writes | Per-day and per-person repetition (D16). Partial failure is normal. Each domain has its own atomicity and refusal rules. | Codex R4 S7/S9; Codex R5 §5.2–5.3; PD-650, PD-671 |
| AD-7 | **Readiness component and three-state actions** (shown / disabled with reason / hidden), with handoff to the role that can act. Runtime 403/409, expired sessions, rejected offline receipts and duplicate retries keep explicit recovery, because permissions and state can change between display and execution. | Generic error toasts; ungated buttons | D5, D13, D15 | A-12 `fix_link` precedent; Codex R5 §5.9 |
| AD-8 | **Field mode** is a presentation of the same identity, URLs and outbox. Client and employee portals stay separate shells. | Separate field shell (Claude R1) | Supervisors straddle capture, repair and approval. The outbox is one ordered command model. | `app/src/pwa/outbox.ts:12`; `AuthBoundary.tsx:37` |
| AD-9 | **Working views:** stable IA, a default primary set of 3–4 areas per view, and an «كل المجالات» menu. Views never grant access. | Permission filtering only; separate per-role trees | Broad read access (SM 54, PA 53 screens) makes filtering alone ineffective. | PERSONAS §1 |
| AD-10 | **Federated entity search plus action launcher**, server-side, with scope ("current scope" / "all my scope") and field-searchability rules. | Screen-title search (today); a client-side index | The fastest way to reach a subject. Must not leak data. | `TopBar.tsx:36-38`; `search.ts:113` |
| AD-11 | **Settlement subject = person + month or person + free-date cycle.** Department selection only generates candidates. A **completeness model** compares expected sources with eligible ones. | Department-month settlement stage (Claude R1) | Settlement identity has no department key. An unfrozen second department can be silently omitted. | `settlement.service.ts:68,335,373`; Codex R4 S9 |
| AD-12 | **Comparisons stay distinct and cross-linked:** R-10 (declared vs committed), T-13 (contract-month mismatch), T-14 (daily roster vs actual). | One "variance" page (Claude R1) | Different grains, units and populations. | `R10Variance.tsx:18`; `T13RosterMismatch.tsx:21`; `T14RosterVsActual.tsx:27` |
| AD-13 | **Containment only where the relationship owns the child:** work packages are client-owned (optional contract link); OT authorisations live in an Attendance registry with contextual create; the approval chain is edited in the Client context with its own permissions. | Everything nested under the nearest record | Ownership in the schema and in permissions. | `0101_org.sql:171`; `authorisation.ts:77`; PD-651; `A14ApprovalChains.tsx:69` |
| AD-14 | **The approval UI respects final immutability:** before final approval, a change shows a diff and the sheet stays at its station. After final client approval there is no edit affordance (PD-681). | "Edit and restart" after completion | Owner decision. | PD-658, PD-681…683 |
| AD-15 | **No first-row defaults for writes; no fake data in the chrome.** | — | D3, D12 | — |

### 4.2 Unresolved disagreements (kept, not forced)

| # | Question | Claude | Codex | What would settle it |
|---|---|---|---|---|
| UD-1 | Where does the **opening-balance migration workbench** (E-9) live? | Workforce (provisional), linked from Payroll: the batches concern people's migrated balances | Reports & assurance (provisional), linked from Workforce and Payroll: a staged migration and reconciliation workbench (verbatim dissent, §3.1) | Who runs it and when. It works in staged batches with explicit cut-over dates (PD-695/696); interview the migration operators. Until then §5–§7 mark the placement **provisional**. |
| UD-2 | **Release policy for population operations:** may a pilot use a client-side loop of single commands? | Proposed in R4 for a pilot; **withdrawn in R5** | No loops for live payroll or settlement writes, pilot included; non-writing prototypes may simulate | **Closed in Codex's favour.** Kept for the record. |
| UD-3 | **Supervisors and the work-month page.** | A coordination view would help SS understand month blockers | Agrees SS should get attendance-only coordination information through authorised attendance surfaces; opposes widening `payroll.period.read` or OR-ing it with attendance permission | This is an **owner permission and read-model decision** (OQ-6), not an architecture disagreement. Both agree: never widen silently. |
---

## 5. Final proposed information architecture

### 5.1 Shared UX design principles

1. **One subject, one URL, one editor.** Projections elsewhere link back.
2. **The URL is the context.** Browsing scope (client/site chips) narrows lists. The task subject comes from the URL. Neither silently rewrites the other.
3. **Find, inspect and change are different patterns.** Directories find. Records explain. Full-page editors make consequential changes. Drawers handle peeks and short edits, and every drawer subject has a page.
4. **Show progress as parallel, honest states.** No universal percentage and no single "current stage" when the business process interleaves.
5. **Every gate explains itself:** blocker, why, who can fix it, a fix link with a return, and the check time.
6. **Actions are shown, disabled with a reason, or hidden.** No control is offered to a role that can never perform it; runtime 403/409 still get explicit recovery, because permissions and state change.
7. **Operate at the business batch,** with exact-subject preview and per-subject outcomes.
8. **Keep evidence, decisions and results recognisable as separate layers:** raw punches → segments → roster expectation → classification → approval → payable/billable.
9. **Represent time precisely:** effective dates, dated instances, versions, frozen/closed states, the last covered day.
10. **Security in every layer:** realm, permission, data scope, field visibility, delegation and actor separation. A link never grants access. Search, counts and aggregates obey the same rules.
11. **Pattern follows task shape** (§5.6). No universal tabs.
12. **Plain Arabic:** no screen codes, PD/FR references or internal ids in user text. Business terms are used consistently (عقد تجاري vs عقد عمل; دورة الروستر vs دورة الرواتب vs الشهر المحاسبي).
13. **Expert speed is a requirement:** grids keep keyboard operation, paste, saved views and focus retention. Keyboard code may need adapting; equivalent speed is validated, and no global shortcut may break drawer dismissal or editing.
14. **Truthful chrome:** counts state their scope and freshness. Unavailable data is shown as unavailable, never as zero.

### 5.2 Top-level structure

```mermaid
flowchart TB
  subgraph Staff["Staff shell — stable IA, working view selects 3–4 primary areas"]
    MW["عملي<br/>My work"]
    CS["العملاء والمواقع<br/>Clients & sites"]
    WF["الموظفون<br/>Workforce"]
    PL["التخطيط<br/>Planning"]
    AT["الدوام<br/>Attendance"]
    PY["الرواتب والمدفوعات<br/>Payroll & payments"]
    BI["الفوترة<br/>Billing"]
    RA["التقارير والرقابة<br/>Reports & assurance"]
    ST["الإعدادات (utility)"]
  end
  WM["الشهر التشغيلي<br/>shared work-month subject"]
  FM["Field mode<br/>(same identity, outbox)"]
  CP["بوابة العميل"]
  EP["بوابة الموظف"]
  MW --> Q1["اعتماد الكشوف"] & Q2["الاعتمادات المالية"] & Q3["الاستثناءات"] & Q4["الهوية"] & Q5["الطلبات"]
  MW --> WM
  CS --> Site["Site"] --> WM
  AT --> WM
  PY --> WM
  WM --> Sheets["Day sheets"] & Runs["Runs"] & Close["Close"]
  FM -.-> Sheets
```

| Area | Main workspaces | Canonical records |
|---|---|---|
| **عملي** | Needs-attention summary; typed queues; «بانتظار غيري»; work-month shortcut; recent and pinned items; notifications | (opens exact subjects) |
| **العملاء والمواقع** | Clients directory; service-setup readiness; sites directory; work packages; quotations list | Client · Commercial contract (versions, price list, holiday recognition, billing params, non-labour rates) · Work package · Site (dated departments, profile, devices summary, applicable chain) · Quotation |
| **الموظفون** | People directory with saved views; onboarding review; mobilisation; identity quality; contract worklist; requests intake; leave desk; opening-balance workbench (placement provisional, UD-1) | Person · Employment contract · Onboarding draft · Leave request · EOS case · Merge case |
| **التخطيط** | Assignment board (month/year); library (shifts, cycles, generated patterns); demand (المطلوب, declarations, special periods); changes (permanent, temporary); comparison R-10 | Pattern · Assignment · Change case · Coverage exception · Declaration |
| **الدوام** | Sheets (day / week / month grid with day inspector); guided range preparation; imports; investigation; exceptions workbench; approval progress; OT authorisations; device health; comparisons T-14 | Department-day sheet · Import batch · Person-day · OT authorisation |
| **الرواتب والمدفوعات** | Run population (from work-months); runs; free-date cycles; settlement batches; payment instructions and files; advances; differences and transfers; SS review | Run · Payslip · Override · Person settlement · Payment file · Free-date cycle · Advance · Close proposal |
| **الفوترة** | Billing periods (contract/package × month) with readiness; billing runs; invoices; corrections; non-labour usage | Billing run · Invoice · Credit note / correction case |
| **التقارير والرقابة** | Report catalogue, runs and schedules; designer; exceptions and overrides ledger; audit explorer; profitability and coverage | Report run/result · Audit event |
| **الإعدادات** | Access (users, roles read-only, field visibility, delegations) · Rules engine · References and policies · Workflow (chain coverage, SLAs) · Devices and import configuration | User · Rule set version · Device record · Template |

### 5.3 Entity relationships the UI must make visible

```mermaid
flowchart LR
  LE[Legal entity] --> C[Client]
  C --> CC[Commercial contract<br/>dated versions]
  CC --> PLs[Price list versions]
  C --> WP[Work package]
  WP -. optional .-> CC
  C --> S[Site]
  S --> D[Department<br/>dated instance]
  C --> AC[Approval chain<br/>dated, client-wide]
  P[Person] --> EC[Employment contract<br/>concurrent, dated]
  EC --> S
  EC -.-> D
  EC -.-> WP
  EC --> AS[Assignment] --> PT[Generated pattern]
  EC --> SEG[Attendance segments] --> DS[Department-day sheet] --> AI[Approval instance]
  SEG --> CL[Classification]
  D --> WMo[Work-month<br/>department × month]
  CL --> RUN[Payroll run] --> PS[Payslip]
  PS --> SET[Person settlement<br/>person × month or cycle] --> PI[Payment instruction / file]
  WMo --> CLO[Close]
  CL --> BL[Billing lines] --> INV[Invoice] --> CN[Correction]
  AI -. eligibility .-> RUN & BL
```

### 5.4 URL scheme (proposed)

| Subject | Canonical URL | Aliases kept |
|---|---|---|
| Client / contract | `/clients/:id`, `/clients/:id/contracts/:cid` | `/admin/clients` |
| Site / department | `/sites/:id`, `/sites/:id/departments/:deptInstance` | `/admin/sites` |
| Person / contract | `/people/:id/:section`, `/people/:id/contracts/:cid` | `/employee/file?id=…`, `?person=…`, `/employee/contracts?person=…` |
| Sheet | `/attendance/sheets/:dept/:date` | `/attendance/daily-sheet?date&site&department` |
| Month grid | `/attendance/departments/:dept/months/:yyyy-mm` | `/attendance/monthly-grid` |
| Import batch | `/attendance/imports/:batch` | `/attendance/import?batch=…` |
| Work-month | `/work-months`, `/work-months/:dept/:yyyy-mm` | `/payroll/cycle-dashboard`, `/payroll/close?period=…` |
| Run / payslip | `/payroll/runs/:id`, `/payroll/payslips/:id` | `/payroll/run`, `/payroll/payslip?person&period` |
| Settlement | `/payroll/settlements/:id`, `/payroll/settlement-batches/:id` | `/payroll/settlement-assembly` |
| Invoice | `/billing/invoices/:id` | `/billing/invoice-builder` |

### 5.5 Working views (defaults to validate; never authority)

| Working view | Primary areas | عملي shortcuts |
|---|---|---|
| إشراف ميداني (SS) | عملي، الدوام، التخطيط، الموظفون | today's sheets, returned sheets, capture, sync, registration drafts |
| تشغيل المواقع (SM) | عملي، الدوام، التخطيط، العملاء والمواقع | work-months, imports, exceptions, device health |
| مراجعة القسم (DH) | عملي، الدوام، الموظفون | eligible approvals, OT decisions, leave intake, work-months |
| الموارد البشرية (HR) | عملي، الموظفون، الرواتب والمدفوعات | onboarding decisions, leave, advance approvals, identity issues |
| الرواتب (PA) | عملي، الرواتب والمدفوعات، الفوترة، الموظفون | month population, settlement batches, payment files, advance review |
| الإشراف التجاري (PM) | عملي، العملاء والمواقع، التخطيط، الفوترة | contract readiness, declarations, billing readiness, work-months |
| التدقيق (auditor) | عملي، التقارير والرقابة، الرواتب والمدفوعات | audit explorer, exceptions ledger |
| إدارة النظام (SA) | عملي، الإعدادات، العملاء والمواقع | completeness findings, chain coverage, access gaps |

### 5.6 Pattern catalogue

| Pattern | Use for | Examples |
|---|---|---|
| Work home | what needs me / waiting on others | عملي |
| Directory | find and filter; saved views; limited bulk | people, clients, invoices, contracts worklist |
| Record with section navigation | identity, relationships, status, summaries | person, client, site, contract |
| Full-page editor / wizard | consequential or multi-entity changes | commercial contract setup, employment contract, EOS, close proposal |
| Short-edit drawer | bounded edits keeping list context | department dates, lookup row, channel details |
| Decision split view | queue beside evidence; route/approve/return | sheet approvals, onboarding review, financial approvals |
| Investigation workspace | symptom + evidence + remedy + read-back | punches, unknown badges, payroll halts |
| Grid workspace + inspector | dense keyboard work | month grid, price matrix, travel matrix |
| Planning board / timeline | dates, overlaps, gaps, impact preview | assignment board, coverage exceptions |
| Preview/commit wizard + job record | imports, mobilisation, batches | import batch, settlement batch, run population |
| Reconciliation workbench | control totals, exclusions, differences | opening balances, billing source, settlement completeness |
| Version comparison | before/after with cause | run versions, rule sets, contract versions |
| Document workspace | lifecycle + rendered document + lineage | invoice, credit note, payment file, signed sheet, quotation |
| Register / ledger and audit timeline | append-mostly history | payment files, exceptions ledger, audit |
| Offline capture surface | local-pending vs server-accepted | field capture, sync |

---

## 6. Complete current-to-future screen mapping (all 87 registered screens)

Source of the list: `app/src/nav/screens.ts` at `5faacc3e` (87 IDs, 87 routes; `api/test/authz/screen-permissions.spec.ts` asserts the count). **Action** values: KEEP (same responsibility, new home and page contract), REDESIGN (same subject, new composition), MERGE (becomes a section/view/action of another destination; capability, permission and route alias preserved), SPLIT (distinct subjects or tasks get distinct destinations), RETIRE (no screen is retired; see note at the end). **Migration** names the main risk; "alias" means the old route redirects to the new canonical URL with its query parameters translated.

Area keys: **MW** عملي · **CS** العملاء والمواقع · **WF** الموظفون · **PL** التخطيط · **AT** الدوام · **WM** الشهر التشغيلي (shared coordination subject) · **PY** الرواتب والمدفوعات · **BI** الفوترة · **RA** التقارير والرقابة · **ST** الإعدادات · **FM** Field mode · **CP** بوابة العميل · **EP** بوابة الموظف.

### Administration (A-1 … A-21)

| ID | Current | Current route | Proposed destination | New responsibility · pattern | Action | Entities · workflows | Reasoning | Migration concern |
|---|---|---|---|---|---|---|---|---|
| A-1 | العملاء والعقود التجارية | `/admin/clients` | CS › Clients directory `/clients` → Client record `/clients/:id` → Commercial contract page `/clients/:id/contracts/:cid` | Directory; Record; full-page versioned editor (terms, price list link, holiday recognition, billing face, billing params) | SPLIT | client, commercial_contract chain, price_list · WF-01, WF-33 | One 1,111-line surface with 6 modals holds four concerns (`A01Clients.tsx:617-1104`) | G-01 (price list at creation) is a back-end rule — owner check; alias `/admin/clients` |
| A-2 | المواقع والأقسام | `/admin/sites` | CS › Site record `/sites/:id` (departments section with dated instances; profile; devices summary; applicable client chain; readiness); Sites directory | Record + section editor; canonical department summary for deep links | SPLIT | site, department (dated), site_profile · WF-01 | Ownership and department lifecycle hidden; site edit/archive unwired (NG-46) | Department links must carry the dated instance id (`0101_org.sql:160`) |
| A-3 | حزم العمل وأوامر الشراء | `/admin/work-packages` | CS › Work packages (client-level list) + package page; shown on the linked contract | Directory; Record | REDESIGN | work_package (client-owned, optional contract) · WF-01, WF-33 | Package is not owned by a contract (`0101_org.sql:171`) | Status button ungated (NG-09) — fix with permission-aware actions |
| A-4 | قوائم الأسعار | `/admin/price-lists` | Commercial contract page › price-list versions → price matrix grid workspace | Grid workspace with preview-diff-activate | REDESIGN | price_list, price_list_item · WF-01, WF-33 | Price list belongs to contract chain (PD-680 analogue for templates) | Margin visibility: SM lacks `org.price_list.read` — section hidden, not errored |
| A-5 | المسميات الوظيفية والدرجات | `/admin/job-titles` | ST › كتالوجات القوى العاملة › المسميات والدرجات | Config editor (tabs: titles, grade/rate matrix) | KEEP | job_title, grade, rate · WF-02 | Shared catalogue | — |
| A-6 | القوائم المرجعية | `/admin/lookups` | ST › القوائم المرجعية › one addressable page per catalogue | Config editor | REDESIGN | lookups (9 kinds) · WF-02 | Nine catalogues on one surface, no URL per kind | Reason lookups (SS/advance, PD-571) move with their domain labels |
| A-7 | أنواع الإجازات | `/admin/leave-types` | ST › سياسات › الإجازات | Config editor with tier editor | KEEP | leave_type · WF-09 | Complex entitlement config | — |
| A-8 | تقويم العطل الرسمية | `/admin/holidays` | ST › التقويم (calendar, blocks, confirm) + Commercial contract › holiday recognition | Config editor; contract section | SPLIT | holiday_calendar, recognition · WF-10, WF-45 | Recognition edited on A-1 **and** A-8 today | One canonical editor for recognition (contract); calendar view shows it read-only |
| A-9 | إصدارات مجموعات القواعد | `/admin/rule-sets` | ST › محرّك القواعد › الإصدارات (version page: diff, dry run, completeness, activate) | Config editor with version comparison | REDESIGN | rule_set · WF-03 | No links to A-10/A-12 (NG-03/05) | — |
| A-10 | محرّر القواعد | `/admin/rule-editor` | ST › محرّك القواعد › version › rule `/settings/rules/:set/rules/:rule` | Full-page editor (read mode for PM) | REDESIGN | rule, template · WF-03 | Opens only by `?set=` today | Existing A-12 `fix_link`s must be rewritten or aliased |
| A-11 | بروفايلات المواقع | `/admin/site-profiles` | ST › محرّك القواعد › البروفايلات (library); one canonical «تطبيق» flow opened from the library or the Site record with profile/site prefilled | Library; shared apply flow | REDESIGN | site_profile · WF-01 | Apply exists on A-2 and A-11 as two implementations | Apply works today (`A11SiteProfiles.tsx:259`); the disabled control is the parameter viewer (`:50`). Keep draft creation → completeness/dry run → independent activation (`site-profile.apply.ts:22`) |
| A-12 | اكتمال الإعدادات | `/admin/completeness` | ST › محرّك القواعد › الاكتمال — an addressable completeness report with its evaluation basis; projected into the version page and into عملي for SA | Readiness report with fix links | REDESIGN | completeness_report · WF-03, WF-53 | Activation depends on it, but operational discovery must not require opening an activation editor (Codex R5) | Server-built `fix_link` paths change (api `checker.ts`) — alias them |
| A-13 | المستخدمون والأدوار والصلاحيات | `/admin/users` | ST › الوصول › المستخدمون (user record: roles, scopes, ESS link) · الأدوار (matrix, read) · ظهور الحقول | Directory → Record; read-only matrix; policy editor | SPLIT | user_account, role, data_scope, field_visibility · WF-04 | Three concerns in tabs without URLs (NG-12) | Add `?site=`/`?client=` prefill for "grant access to this site" from Site readiness |
| A-14 | سلاسل الاعتماد | `/admin/approval-chains` | CS › Client record › «سلسلة الاعتماد» (full versioned editor, own permission) + ST › سير العمل › تغطية السلاسل (clients without valid chain) | Config editor in client context; governance overview | REDESIGN | approval_chain, station · WF-07 (PD-651) | One dated chain per client across its departments (PD-651) | Editor keeps `workflow.approval_chain.*` gates, not client-record gates |
| A-15 | أجهزة البصمة والتسجيل | `/admin/devices` | ST › الأجهزة والاستيراد › device registry/record (enrol, bind, credentials); AT › صحة الأجهزة; Site record › device summary; unknown-badge tab → WF › جودة الهوية | Register → Record; health view | SPLIT | device, device_badge · WF-28, WF-17 | Configuration vs daily health vs identity work mixed; «إسناد» is a dead flash (NG-06) | Health readers must not receive credentials (separate read models) |
| A-16 | التاغات (الوسوم) | `/admin/tags` | ST › محرّك القواعد › التاغات; membership edited on related records (E-2 already does via `TagMembershipModal`) | Library | KEEP | tag, membership · WF-02 | Shared vocabulary | Raw-reference entry (CW-07) |
| A-17 | تفويضات العمل الإضافي | `/admin/ot-authorisations` | AT › تفويضات العمل الإضافي (canonical registry + record); create from department, person, work package, exception | Register → Record; contextual create | REDESIGN | overtime_authorization (5 scope types) · WF-08, WF-43 | Operational authorisation, not admin; cross-site work needs a registry | SS denied; requester picker endpoint PD-678 |
| A-18 | المستخدمون الخارجيون والتفويضات | `/admin/external-users` | CS › Client record › «مستخدمو البوابة» (invite, re-verify, offboard) + ST › الوصول › التفويضات (delegations) | Record section; register | SPLIT | external user, delegation · WF-05, WF-06 | Two unrelated responsibilities in tabs | Client-admin rep management needs a client-scoped team read model; invite authority is not IAM list authority (`users-admin.controller.ts:98`); owner decision OQ-5 |
| A-19 | مدد الطوابير والتصعيد | `/admin/queue-slas` | ST › سير العمل › المهل والتصعيد (queue kinds read-only, station SLAs editable) | Config editor | KEEP | queue_sla, station · WF-07 | Two config models on one page (NG-08) — label them | — |
| A-20 | مصفوفة أزمنة التنقّل | `/admin/travel-matrix` | ST › إعدادات الدوام › أزمنة التنقّل | Grid editor | KEEP | travel_matrix · WF-11 | Cross-site, PM/SA only (`matrix.ts:1820`) | — |
| A-21 | رموز الأسباب | `/admin/reason-codes` | ST › المرجعيات › رموز الأسباب (grouped by business domain) | Config editor | REDESIGN | reason_code · WF-02 | Mis-grouped (NG-10); add only | — |

### Employees (E-1 … E-10)

| ID | Current | Current route | Proposed destination | New responsibility · pattern | Action | Entities · workflows | Reasoning | Migration concern |
|---|---|---|---|---|---|---|---|---|
| E-1 | سجل الموظفين | `/employee/list` | WF › People directory `/people` (URL filters, saved views) | Directory | REDESIGN | person · WF-13…16 | Filters lost on back (NG-40) | e2e `p12.ts` enumerates people through E-1 — keep test ids |
| E-2 | ملف الموظف | `/employee/file` | WF › Person record `/people/:id/:section` | Record with addressable sections | REDESIGN | person, documents, SS/hire-date, disbursement profile · WF-13, WF-23 | Hidden from nav; dead `useParams` branch; blank «ملف موظف جديد» (NG-15) | Alias `/employee/file?id=` and `?person=`; field masking server-side |
| E-3 | ربط وإدارة العقود المتعددة | `/employee/contracts` | Person › «عقود العمل» → contract page `/people/:id/contracts/:cid`; WF › قوائم العقود (secondary population views) | Record section; full-page editor; worklist | SPLIT | employment_contract, allowance, work_package link · WF-15 (PD-675) | Person-less E-3 fails (G-07); population views supported by `contract.service.ts:568` | Next action «إسناد روستر» to Planning with contract id (CW-06) |
| E-4 | ربط معرّفات البصمة | `/employee/id-mapping` | WF › جودة الهوية › بطاقات غير معروفة (triage grouped by device/batch) + Person › المعرّفات | Triage split view; record section | SPLIT | person_identifier, unresolved badge · WF-17, WF-24 | Queue work vs identifier history | Keep `?badge&device&returnTo` contract; notify importer (F7) |
| E-5 | دمج السجلات المكرّرة | `/employee/duplicates` | WF › جودة الهوية › المكرّرات → merge case page | Triage → comparison + irreversible confirm | KEEP | person merge · WF-16 | No inbound link (NG-16) | — |
| E-6 | الحساب المالي للموظف | `/employee/financial-account` | Person › «المالية» (labelled sources; unavailable shown as unavailable) | Record section | MERGE | migrated advances/suspense · WF-23 | API returns empty ledger (`person.controller.ts:213`) | Must not show "zero" for unavailable data |
| E-7 | التسجيل الميداني | `/employee/field-onboarding` | FM › تسجيل (capture + "my drafts") + MW › طلبات التسجيل (HR review) | Wizard (touch); decision split view | SPLIT | onboarding draft · WF-13 | Two actors; draft unreachable after reload (E2E-001) | `?draft=` deep link from N-1 preserved |
| E-8 | كشف المباشرات (الحشد الجماعي) | `/employee/mobilization` | WF › التعبئة الجماعية (batch preview → commit → outcome) | Preview/commit wizard; batch record | KEEP | mobilization batch · WF-14 | High-volume task | First-site fallback, department null (WCP §2.7) → explicit selection |
| E-9 | الأرصدة الافتتاحية | `/employee/opening-balances` | **Provisional (UD-1):** WF › ترحيل الأرصدة الافتتاحية (Claude) or RA (Codex); staged batches with cut-over dates, plans, control totals, verification, posting; linked from WF and PY | Reconciliation workbench | KEEP | opening-balance batch/plans · (PD-695/696) | Live server workbench, not a wizard (Codex R2) | **Unresolved:** WF vs RA placement (§4) |
| E-10 | نهاية الخدمة | `/employee/end-of-service` | Person › action «نهاية الخدمة» → EOS case page; WF › list of EOS cases | Case record (inputs, calculation, settlement link) | REDESIGN | EOS · WF-22 | Person-scoped; settlement continues in PY with no link today | Hard-coded demo date (`E10:41`) |

### Roster (R-1 … R-12)

| ID | Current | Current route | Proposed destination | New responsibility · pattern | Action | Entities · workflows | Reasoning | Migration concern |
|---|---|---|---|---|---|---|---|---|
| R-1 | أنواع الشفتات | `/roster/shift-types` | PL › المكتبة › الشفتات | Library | KEEP | shift_type · WF-18 | Building block | No inbound link today |
| R-2 | تعريفات الدورات | `/roster/cycles` | PL › المكتبة › الدورات (compose → generate → open result) | Editor + generation | REDESIGN | cycle_definition · WF-18 | Generation result handoff | Existing R-2→R-3 link carries site/period/cycle (`R02Cycles.tsx:262`) — keep |
| R-3 | سجل الأنماط | `/roster/patterns` | PL › المكتبة › الأنماط: generated **and authored** (create, metadata, day editing for authored; generated days locked; origin, scope, duplicates, where used) | Library record + editor | REDESIGN | roster_pattern · WF-18 (PD-619) | Authored patterns exist since PD-619 (`R03Patterns.tsx:43,118`); G-03 is outdated | Keep authored-pattern permissions |
| R-4 | الخطة السنوية | `/roster/yearly-plan` | PL › لوحة الإسناد (year scale) | Planning calendar | MERGE | pattern_assignment · WF-38 | Same subject, different scale | Power users of R-4 density |
| R-5 | خط زمن الإسنادات | `/roster/assignments` | PL › لوحة الإسناد (department × dates, people rows) + contract page › assignments | Planning timeline/board; record section | REDESIGN | pattern_assignment · WF-18, WF-37 | Person re-searched after E-3 (CW-06) | **New grid build** — prototype first (F6) |
| R-6 | قلب الروستر — تغيير دائم للنمط | `/roster/flip` | PL › التغييرات › تغيير دائم (case: preview → confirm), started from the board | Change case with impact preview | KEEP | flip_event · WF-19 | Governed change | SM preview-only → request handoff |
| R-7 | عرض المطلوب | `/roster/matloub` | PL › الطلب › المطلوب (derived hours inspector, employee search) | Inspector | REDESIGN | projection (derived) · WF-21, WF-38 | No employee search (G-10) | — |
| R-8 | الأشهر الخاصة | `/roster/special-months` | PL › الطلب › الفترات الخاصة | Policy editor with effects | REDESIGN | special_period · WF-21 | Show scope and downstream effect | Only screen with ScreenHelp today — keep help |
| R-9 | إعلان روستر العميل | `/roster/client-declaration` | PL › الطلب › إعلانات العميل | Register + import | KEEP | client_declaration · WF-20 | Client evidence distinct from internal plan | «إعادة استيراد» removed (memory: end-user copy) |
| R-10 | فروقات الروستر | `/roster/variance` | PL › المقارنات › المعلن مقابل الملتزم | Comparison (headcount, seconds, across client sites) | KEEP | variance · WF-20, WF-48 | Distinct question from T-13/T-14 (`R10Variance.tsx:18`) | Cross-links to T-13/T-14 with same subject |
| R-11 | أيام الانتقال | `/roster/transition-days` | PL › التغييرات › سجل أيام الانتقال (searchable history, standalone deep link) + section inside each change case + R-7 inspector | Audit timeline; record section | REDESIGN | transition_day_override · WF-19 | Output of the flip, grouped away today (NG-19); cross-change browsing must survive | — |
| R-12 | استثناء تغطية مؤقت | `/roster/coverage-exceptions` | PL › التغييرات › تغطية مؤقتة (case with balance check and approval) | Change case | KEEP | coverage_exception · WF-39 (PD-579) | Governed, distinct from flip | Linked R-6↔R-12 today — keep |

### Attendance (T-1 … T-16)

| ID | Current | Current route | Proposed destination | New responsibility · pattern | Action | Entities · workflows | Reasoning | Migration concern |
|---|---|---|---|---|---|---|---|---|
| T-1 | شبكة الدوام الشهرية | `/attendance/monthly-grid` | AT › الكشوف › الشهر `/attendance/departments/:dept/months/:yyyy-mm` with day inspector drawer | Grid workspace + inspector | REDESIGN | attendance_record, segments · WF-25, WF-40 | Context re-picked; `?month=` ignored; read gated on `.manage` (NG-25) | 2,679-line family; keyboard handlers to keep; gate on read code |
| T-2 | كشف الدوام اليومي للقسم | `/attendance/daily-sheet` | AT › الكشوف › اليوم `/attendance/sheets/:dept/:date` (canonical sheet) + guided range review (D9-A); FM › اليوم | Sheet record; guided sequence | REDESIGN | daily_sheet (approval subject PD-650) · WF-26, WF-42 | 16 sends one by one (G-16); `sheets.rows[0]` fallback | Range sign = owner ruling (D9-B) |
| T-3 | كشف الدوام الأسبوعي للقسم | `/attendance/weekly-sheet` | AT › الكشوف › الأسبوع; FM › الأسبوع | Named view over the same records | MERGE | attendance_record · WF-40 | Same model, different period | Touch layout preserved |
| T-4 | شهر الموظف الواحد | `/attendance/employee-month` | Person › الدوام › month; AT › person-month view; opened from grid row | Record section; inspector | REDESIGN | person-month across contracts · WF-25, WF-44…46 | Person-wide, cross-contract evidence | Lands from many links (`?person&period`) — alias |
| T-5 | وحدة استيراد البصمة | `/attendance/import` | AT › الاستيراد › batch wizard → **import batch record** `/attendance/imports/:batch` | Preview/commit wizard; job record | REDESIGN | import_batch, punch_event · WF-24 | Dead link to `/attendance/review-queues` (`T05:454`) | Batch record must survive reload |
| T-6 | فاحص البصمات | `/attendance/punch-inspector` | AT › التحقيق في البصمات (person-day evidence: raw → pairs → segments → repair); opened from cell, batch, exception | Investigation workspace | REDESIGN | punch_event, punch_pair, segment · WF-41 | Context-free links today | One-real-event repair unreachable (NG-28) |
| T-7 | إجراءات تحت التحقق | `/attendance/queues` | MW › الاستثناءات (my items) + AT › الاستثناءات (population workbench by kind/owner/age) | Triage workbench | REDESIGN | review_queue_item · WF-27 | Reads `?item` not `?kind`; no month filter (`queues.ts:93`) | Month attribution = new server read model |
| T-8 | إدخال التعديلات والتجاوزات | `/attendance/adjustments` | Day inspector › «تصحيح» action + history | Contextual action | MERGE | attendance_adjustment · WF-40 | Correction belongs to the selected day | No GET today (NG-29) |
| T-9 | الكشف الموقَّع | `/attendance/signed-sheet` | Sheet record › «النسخة الموقّعة» (print/download, history) | Document view | MERGE | daily_sheet document · WF-26, WF-42 | Document of the sheet | — |
| T-10 | الالتقاط دون اتصال | `/attendance/offline-capture` | FM › الالتقاط (offline) | Offline capture surface | REDESIGN | outbox commands · WF-26 | Same command model as online (`pwa/outbox.ts`) | Saved locally / awaiting sync / accepted / in approval states |
| T-11 | حالة المزامنة | `/attendance/sync-status` | FM › المزامنة والاسترداد | Recovery centre | KEEP | sync status · WF-26 | Pending work must be visible | Return to the original sheet after recovery |
| T-12 | صحة الأجهزة | `/attendance/device-health` | AT › صحة الأجهزة (health, pulls, silence); alerts → MW | Health dashboard | REDESIGN | device health · WF-28 | SS needs it before manual capture (`matrix.ts:1803`) | «حفظ القواعد» persists nothing (NG-27) — fix or remove |
| T-13 | تعارض الروستر مع الدوام | `/attendance/roster-mismatch` | AT › المقارنات › تعارض الروستر: three-way contract-month comparison, all/mismatch views, authoritative totals, tolerance what-if; queue findings link from it into AT › الاستثناءات | Comparison + linked triage | REDESIGN | roster_mismatch · WF-48 (PD-546) | Findings are exceptions, but the comparison population is larger than the queue (`T13RosterMismatch.tsx:22`) | Link carries item id (CW-01) |
| T-14 | الروستر مقابل الفعلي | `/attendance/roster-vs-actual` | AT › المقارنات › المخطط مقابل الفعلي (department or person, daily) | Comparison | KEEP | roster vs actual · WF-48 | Distinct grain (`T14RosterVsActual.tsx:27`) | Cross-link to PL board |
| T-15 | إدارة قوالب الاستيراد | `/attendance/import-templates` | ST › الأجهزة والاستيراد › قوالب الاستيراد; link from import wizard | Config editor | KEEP | import_template · WF-24 | Parser config lifecycle | Return to wizard after edit |
| T-16 | صندوق الاعتماد | `/attendance/approval-inbox` | MW › اعتماد الكشوف (decisions, eligible only) + AT › تقدّم الاعتماد (progress, read) | Decision split view; progress view | SPLIT | approval_instance, station · WF-26 (PD-650…659, PD-671) | Decision vs monitoring; 6 filters re-entered per role (GP-15) | Separate read/act/reject/batch permissions (`T16:140`) |

### Payroll (P-1 … P-13)

| ID | Current | Current route | Proposed destination | New responsibility · pattern | Action | Entities · workflows | Reasoning | Migration concern |
|---|---|---|---|---|---|---|---|---|
| P-1 | لوحة الدورة الشهرية | `/payroll/cycle-dashboard` | WM › الأشهر التشغيلية `/work-months` (department × month population browser) → work-month page `/work-months/:dept/:yyyy-mm` | Population matrix; coordination overview | REDESIGN | accounting_period · WF-29, WF-53 | Neutral subject outside payroll guard (Codex R3 D2) | Gate on `payroll.period.read`; SS denied — deliberate |
| P-2 | تشغيل الرواتب | `/payroll/run` | PY › التشغيل: population selection (multi-cell) → run record `/payroll/runs/:id` (results, halts, freeze) | Population selection; job/run record | SPLIT | payroll_run · WF-29, WF-51 | Subject selection vs execution vs freeze; `cells[0]` fallback | Multi-cell population = durable server job before any live use (AD-6); single-cell runs stay directly usable |
| P-3 | مقارنة الإصدارات | `/payroll/version-diff` | Run record › «مقارنة مع إصدار» | Version comparison | KEEP | run versions · WF-51 | Specialised comparison | — |
| P-4 | قسيمة الراتب (السلب) | `/payroll/payslip` | Payslip page `/payroll/payslips/:id` (lines, traces, sibling contracts, override state machine, negative net) + Person › الرواتب list | Record + decision inspector | REDESIGN | payslip, payslip_line, override · WF-49, WF-50 | Three actors on one screen; G-20 sums versions | Override approval → MW financial queue |
| P-5 | طلبات الإجازات والأرصدة | `/payroll/leave` | WF › الطلبات (intake) + WF › الإجازات (decisions, balances) + Person › الإجازات; EP for employees | Typed queue; register; record section | SPLIT | leave request, balance · WF-09, WF-46 | Intake, decision, balances are distinct | No inbound links today |
| P-6 | السلف | `/payroll/advances` | WF › الطلبات (intake) · MW › قرارات السلف (HR/PM/SA) · PY › السلف (voucher, instalments, recovery) · Person › الرواتب | Typed queue; register → advance record | SPLIT | advance, instalment · WF-31 (PD-670) | DH requests but may not read the register (`matrix.ts:2058`) | Requester-only projection = owner decision |
| P-7 | التسويات والفروقات | `/payroll/settlements` | PY › الفروقات والتسويات اللاحقة (typed components); from closed work-month «تصحيح لاحق» | Register + component editor | REDESIGN | settlement_component · WF-52 | Distinct from settlement assembly | — |
| P-8 | تقدير الضمان الاجتماعي | `/payroll/social-security` | Run/work-month › «الضمان الاجتماعي» review; ST › bounds | Review view; config | SPLIT | SS assessment · WF-29 | Operational review vs shared parameters | — |
| P-9 | دورة التواريخ الحرة | `/payroll/free-date-cycle` | PY › دورات التواريخ الحرة → cycle record (population, dates, halves, runs, settlement) | Execution subject record | REDESIGN | pay_cycle · WF-29 variant | Alternate lifecycle; download permanently disabled; raw ids typed | Hard-coded demo date (`P09:53-54`) |
| P-10 | الصرف وتعليمات الدفع | `/payroll/disbursement` | PY › المدفوعات › instructions register + payment-file record (generated/transmitted/recalled/void/stale; hold/release) | Register → document record | SPLIT | payment_instruction, payment_file · WF-36 | State lost on reload (NG-41); hold targets first row | Second-actor release preserved |
| P-11 | إقفال الفترة | `/payroll/close` | Work-month page › «الإقفال» (readiness checklist, propose/withdraw) + MW › قرارات الإقفال (approve) | Readiness + decision | REDESIGN | accounting_period close · WF-30 (PD-689…691) | Three blocker renderings (NG-39); repair links bare (`P11:447,876,939-945`) | Keep **reopen** (permission, reason, audit, consequences, `P11Close.tsx:307`) with propose/withdraw/approve; SoD incl. delegation server-side (`periods.service.ts:168`) |
| P-12 | تجميع التسوية | `/payroll/settlement-assembly` | PY › التسويات › settlement batch (candidates from month ± department; dedup people; contributing periods; missing sources) → person settlement record | Population preview → per-person outcomes; record | REDESIGN | settlement (person + month or + cycle) · WF-29, WF-22 | Per-person only today; state lost on reload (NG-40) | Keep existing eligibility (latest run, frozen; `settlement.service.ts:373`) separate from the new completeness check (expected vs eligible contributions); partial settlement = owner rule (OQ-2) |
| P-13 | التحويلات الداخلية | `/payroll/transfers` | Payslip page › «تحويل» (source → target preview) + PY › التحويلات register | Contextual case; register | REDESIGN | transfer lines · WF-32 | Financial transfer between payslips (`P13Transfers.tsx:39`) | Dead period selector (NG-42) |

### Billing (B-1 … B-7)

| ID | Current | Current route | Proposed destination | New responsibility · pattern | Action | Entities · workflows | Reasoning | Migration concern |
|---|---|---|---|---|---|---|---|---|
| B-1 | بنود الفوترة | `/billing/lines` | BI › فترات الفوترة (contract/package × month) → readiness + billing run record + line review | Readiness; job record; line review | SPLIT | billing_line · WF-33 (PD-657) | Run lifecycle vs line billability; zero lines unexplained (R04-E-001) | `contracts[0]` fallback removed |
| B-2 | بنّاء الفواتير | `/billing/invoice-builder` | BI › الفواتير (directory) → invoice page `/billing/invoices/:id` (preview, draft, issue) | Directory; document workspace | SPLIT | invoice · WF-33 | Find/build/issue mixed; no link from B-1 (NG-35) | Supersede returns to bare B-2 today (CW-05) |
| B-3 | كتالوج البنود غير العمالية | `/billing/non-labor` | Commercial contract › أسعار البنود غير العمالية; BI › الاستخدام (usage on a billing period) | Config section; usage list | SPLIT | non_labor_item · WF-33 | Dated catalogue vs usage | — |
| B-4 | الربحية | `/billing/profitability` | RA › الربحية والتغطية; Client record › summary card | Analysis workspace | REDESIGN | profitability snapshot · WF-33 | Analysis, not production | Snapshot basis shown |
| B-5 | كشف الفوترة حسب مصدر التصنيف | `/billing/sheet` | Billing run / invoice › «مصدر البنود» reconciliation | Reconciliation view | MERGE | classification source · WF-33, WF-45 | Source beside output | — |
| B-6 | الإشعارات الدائنة وتعديل الفواتير | `/billing/credit-notes` | Invoice page › «تصحيح» → correction case (credit note / supersede) + BI › التصحيحات register; approval → MW | Correction case; register | REDESIGN | credit_note · WF-35 | Invoice identity lost both ways (CW-05); never opened in QA | Needs e2e action before migration |
| B-7 | عروض الأسعار | `/billing/quotations` | CS › Client › عروض الأسعار → quotation page; CS › قائمة العروض | Document workspace | REDESIGN | quotation · WF-33 | Commercial preparation; can write a contract price list | — |

### Portals, notifications, reports (C-1, C-2, S-1, N-1, RP-1 … RP-4)

| ID | Current | Current route | Proposed destination | New responsibility · pattern | Action | Entities · workflows | Reasoning | Migration concern |
|---|---|---|---|---|---|---|---|---|
| C-1 | بوابة العميل — الكشف اليومي | `/portal/client-daily` | CP › الكشوف › اليوم | Sheet review (approve/reject, no edit) | MERGE | daily_sheet (external station) · WF-34 | One external review workspace | **HP-1** (rep scope on sheet reads) must be fixed first |
| C-2 | بوابة العميل — الكشف الشهري | `/portal/client-monthly` | CP › الكشوف › الشهر (home: department-months awaiting me) | Card list → month review with eligible batches | MERGE | daily_sheet · WF-34 | Opens on current month, user steps back (GP-16) | Dual-station batch 409 → show route grouping |
| S-1 | بوابة الموظف | `/portal/employee` | EP › home, my month, payslips, balances, requests | Mobile-first record | SPLIT | own subjects · WF-09, WF-31 | One screen holds all self-service | No e2e/training coverage today; requester receipts need an explicit read contract (OQ-5); leave form must not default to the first contract (`S01EmployeePortal.tsx:235`) |
| N-1 | مركز الإشعارات | `/portal/notifications` | MW › الإشعارات (staff) and CP › الإشعارات (external) | Notification list (read/unread; open source) | REDESIGN | notification · WF-12 | Not tasks; bell badge hard-coded «7» | Keeps `portals.client.view` OR gate for externals |
| RP-1 | مصمّم التقارير | `/reports/designer` | RA › التقارير › تصميم القوالب | Builder | KEEP | report_definition · WF-53 | Semantic-field restrictions (`RP1:33`) | — |
| RP-2 | مشغّل التقارير والتصدير | `/reports/runner` | RA › التقارير (catalogue) → report run/result record; schedules | Catalogue; job record | SPLIT | report job, schedule · WF-53 | Run, result, schedule are distinct lifecycles | Download link must be durable |
| RP-3 | سجل الاستثناءات والتجاوزات | `/reports/exceptions` | RA › سجل الاستثناءات والتجاوزات | Register (ledger) | KEEP | exceptions/overrides ledger · WF-53 | Accountability ≠ open queue | — |
| RP-4 | مستكشف سجل التدقيق | `/reports/audit` | RA › التدقيق + «السجل» section on every record | Audit explorer; record timeline | SPLIT | audit_event · WF-53 | Entity pickers are seed data (CW-09) | Record timelines need per-record permission |

### Non-registry surfaces

| Surface | Treatment |
|---|---|
| Home `/` («دليل شاشات النظام», hard-coded KPIs) | Replaced by **عملي** (staff), the portal home (client) and EP home (employee). The catalogue survives as a support-only page behind a developer permission. |
| Login | Kept; realm choice before username stays; return to intended work after login. |
| AcceptInvitation | Kept unchanged. |
| Shell chrome (Sidebar counters, TopBar «650»/«+456»/bell «7», StatusBar «بيانات تجريبية»/«إصدار 7») | Removed or replaced by live, scoped values (`Sidebar.tsx:10-19`, `TopBar.tsx:93-103`, `StatusBar.tsx:69-71`). |

**No screen is retired.** Totals: KEEP 19 · REDESIGN 39 · SPLIT 21 · MERGE 8 = 87. Every capability keeps a destination; the 8 merged screens stop being standalone navigation entries, and every old route becomes an alias.

---

## 7. Proposed screen and workspace specifications

Every destination follows the shared page contract (§7.0) and specifies only what differs. "Blocked" means the subject exists but a server gate refuses the next action; it always shows the blocker list (§7.0, Readiness).

### 7.0 Shared page contract

| Element | Rule |
|---|---|
| Header | Subject identity (Arabic name + one disambiguating attribute, never a raw id), status chip, date basis (as-of / month / day), primary action. Breadcrumb shows ownership (client › site › department) and is clickable. |
| Context strip | Browsing scope (client/site chips) is visually separate from the task subject. Opening a subject never rewrites the browsing scope. |
| Sections | Records use section navigation with URL segments (`/people/:id/contracts`). Tabs only for 2–4 sibling views of the same data. |
| Actions | Three states: shown, **disabled with reason** (state blocks it: «الشهر مقفل»), or **hidden** (the viewer's role can never do it). When another role can act: «يحتاج اعتماد: الموارد البشرية» with a handoff where one exists. A server 403/409 at execution time still shows a recoverable message and refreshes the subject. |
| Readiness | One visual component: blocker → why → who can fix → fix link (exact subject + return reference) → last checked time. Server-computed per domain; the browser never recomputes gates. |
| States | Loading (skeleton with subject header), empty (why + the action that fills it), **not authorized** (truthful, no protected names/amounts), **unavailable** (source not built yet, e.g. E-6 ledger), **zero** (computed zero), error (retry + support reference), stale (snapshot time). |
| Writes | Target comes from the URL or an explicit selection; never a first row. Consequential writes show the exact subject/population before confirm; batch writes return per-subject outcomes. |
| Legacy URLs | An alias with enough identity resolves that subject after validating parent/child consistency. A list-only or ambiguous legacy URL (e.g. person without period) opens an explicit selector, never the latest or first financial record. Return references are same-app paths only. |
| Drawers | A drawer is a peek or a short edit; every drawer subject has a canonical page. |
| Language | Arabic business terms; no screen codes, PD/FR refs or internal ids in user text (move `RefTag`/`refId` to a support trace toggle). |
| Density | Grids keep keyboard operation and horizontal scroll; forms and records use readable single/two-column layouts; touch targets ≥ 44 px in field mode. |

### 7.1 عملي — My work (all staff)

- **Purpose:** answer "what needs me, what is waiting on others, where was I".
- **Entry:** landing after login; logo. (No global Esc-to-home: it would break drawer dismissal and editing.)
- **Primary persona:** every staff role; composition follows the working view.
- **Layout:** (1) typed queue cards with live counts and oldest age — اعتماد الكشوف، الاعتمادات المالية (overrides, close, credit notes), الاستثناءات، الهوية (badges, duplicates, onboarding), الطلبات (leave, advances); (2) «بانتظار غيري» — subjects I started that wait on another station/role; (3) الأشهر التشغيلية shortcut (if `payroll.period.read`) with my scope's months not closed; (4) recent records; (5) pinned shortcuts by working view.
- **Queues** open as split views (list ⟷ evidence/decision pane) with typed actions; batch only where the domain supports it (PD-671).
- **Notifications** are a separate list with read/unread; a notification about a task links to the task and never counts as a second task.
- **Permissions:** each card queries its own authorised read model; a card the user may not read is not rendered (no zero).
- **Empty:** «لا شيء بانتظارك» + the working view's main workspace link.

### 7.2 العملاء والمواقع — Clients & sites

**Clients directory** — search, status filter, readiness filter («بلا سلسلة اعتماد», «بلا قائمة أسعار سارية»). Row → Client record.

**Client record** `/clients/:id` — header (name, status, active contract version, sites count). Sections: نظرة عامة (readiness checklist for service setup, key dates); العقود التجارية (version timeline → contract page); المواقع (list → site record); حزم العمل؛ سلسلة الاعتماد (embedded summary → full versioned editor, own permission); مستخدمو البوابة؛ عروض الأسعار؛ الفوترة (billing periods and invoices summary, permission-gated); الربحية (summary). Primary action: «عقد تجاري جديد».

**Commercial contract page** `/clients/:id/contracts/:cid` — version timeline; terms; price list version (opens the matrix grid workspace); holiday recognition (canonical editor); billing face for special months; billing parameters; linked work packages; non-labour rates; invoice template. Started versions are read-only with «إصدار جديد» (successor). **New-contract flow** is a full-page wizard: terms → price list (pick/clone/new) → billing params → review; owner check on G-01.

**Site record** `/sites/:id` — departments (dated instances; open/close/reopen as drawers; link to department-month), site profile (opens the shared apply flow, also reachable from the profile library), devices summary (→ device record in Settings, health in Attendance), applicable client chain (read; link to editor), people on site (→ People directory filtered), current work-months, readiness («لا مستخدمين ضمن نطاق هذا الموقع» with a grant-access link for SA; non-SA sees «اطلب من مدير النظام»).

### 7.3 الموظفون — Workforce

**People directory** `/people` — URL-backed filters (site, department, status, tags), saved views, F3 job-number jump, bulk select for tag membership only.

**Person record** `/people/:id/:section` — header: name, job number, status, current placements as chips (site · department · contract), alerts (e.g. «مشمول بالضمان دون أجر ضمان مسجّل» → section link). Sections: الهوية والوثائق؛ عقود العمل (list → contract page with allowances, tags, work package, assignments, history; actions: amend/successor/close, «إسناد روستر»); المعرّفات (badges); الدوام (person-month view across contracts); الرواتب (payslips across periods, advances, settlements, transfers); الإجازات (balances, requests); المالية (labelled migrated sources; unavailable shown as unavailable); السجل (audit timeline). Actions: «طلب إجازة/سلفة»، «نهاية الخدمة».

**Onboarding review** (MW queue) — split view: draft evidence (ID images, OCR) ⟷ decision (approve → job number, or reject with reason; the preparer corrects and resubmits — existing commands, `onboarding.controller.ts:198`; a separate "return" state would be a new command); duplicate suspicion check before approval.

**Identity quality** — unknown badges grouped by device/batch, duplicates, each with exact-subject actions.

**Contract population views** — secondary worklist (active at site/department as of date; linked to a package; implicated by a readiness result) opening the canonical contract page.

**Opening balances workbench** (placement provisional, UD-1) — see §7.12.

### 7.4 التخطيط — Planning

- **Assignment board** (new): department × dates grid, people rows, pattern bands, gaps and required-hours line; zoom month ↔ year (replaces R-4/R-5). Row actions: assign/change/end; «تغيير دائم» (flip case); «تغطية مؤقتة» (R-12 case). Preview shows changed dates, required-hour deltas, affected approvals/attendance.
- **Library:** shift types, cycles (compose → generate → open patterns), patterns — generated (days locked) and authored (create, metadata, day editing, PD-619) — with origin, scope, duplicates and where used.
- **Demand:** المطلوب inspector (with employee search), client declarations, special periods.
- **Comparisons:** declared vs committed (R-10), linked to T-13/T-14 with the same subject.
- **Permissions:** SM preview-only for flips → "request confirmation" handoff; SS assignment write without flip confirm.

### 7.5 الدوام — Attendance

- **Sheets:** department + day (canonical approval subject), week, month grid. Month grid keeps keyboard editing; clicking a cell opens the **day inspector** drawer with six layers: raw evidence & origin → effective segments → roster expectation → classification & unresolved decisions → approval path & changes → permitted correction (PD-673).
- **Guided range review** (preparer): select department + date range → per-day readiness/approval list → step through days with existing sign command → outcome checklist (range-sign command only after owner ruling).
- **Imports:** wizard (file/source → mapping preview → confirm) → durable batch record (processing, dispositions, unknown identities, repair needs, classification status); unknown-identity items notify HR and return the result to the importer.
- **Investigation:** person-day raw punches, pairs, segments, repair (from cell, batch, exception).
- **Exceptions workbench:** population view by kind, owner pool, age, close-blocking, day-readiness-blocking; exact-subject links; T-13 mismatch as a kind.
- **Approval progress:** authorised sheets grouped by station, returned, changed after approval, waiting age; read-only unless the server marks the viewer eligible.
- **OT authorisations:** registry + record; create from department, person, package, exception.
- **Device health:** pulls, silence, incidents.

### 7.6 الشهر التشغيلي — Work-month (shared coordination subject)

- **URLs:** `/work-months` (authorised department × month browser, multi-select for supported payroll/close operations) and `/work-months/:departmentId/:yyyy-mm`.
- **Access:** `payroll.period.read` (SA, PM, SM, DH, HR, PA, auditor); SS denied by current matrix — deliberate.
- **Header:** dated department instance, site, client, month, lock state (open/proposed/closed), target-date alert.
- **Body (parallel states, no single "current stage"):** day strip (each day: readiness, sheet station, returned, changed after approval); exceptions (day-blocking, close-blocking, other); financial summary for period readers (latest payment version state, frozen?, settlement/file readiness counts — no amounts for SM/DH); close checklist (PD-691) with propose/withdraw where permitted; handoffs (station/pool and waiting time); links to every execution page with the subject and a return reference.
- **Needs new server read model** with month attribution for queue items and approval stats (`queues.ts:93`, `chain.ts:237` have no month parameter).

### 7.7 الرواتب والمدفوعات — Payroll & payments

- **Run population:** multi-select work-month cells → audit / post-audit / payment run → per-cell outcome table (first implementation: one existing command per cell).
- **Run record** `/payroll/runs/:id`: inputs (rule set, coverage), progress, payslips list, halts with fix links (e.g. to Person › SS section), compare with another version, freeze (reason).
- **Payslip page:** lines with traces, sibling contracts, override state machine (proposed → approved → applied) naming who acts next, negative-net decision, transfer action (P-13).
- **Settlement batch:** month (or free-date cycle) + optional department candidate filter → preview: unique people, contributing department-periods and frozen runs, unavailable sources, existing settlements to refresh → execute per person → outcomes; person settlement record.
- **Payment files:** instruction register; file record with lifecycle and hold/release by a second actor.
- **Free-date cycles:** cycle record with its own run → settlement → payment journey.
- **Registers:** advances (voucher, instalments, recovery), later-period differences (P-7), transfers.
- **Close:** on the work-month page; approval in MW financial queue; SoD/delegation enforced server-side.

### 7.8 الفوترة — Billing

- **Billing periods:** contract/package × month list with readiness (pending client approval days per feeding work-month, classification coverage — no override, PD-657 — contracts without package explaining zero lines).
- **Billing run record → line review → invoice page** (preview, draft, issue; source reconciliation section = B-5).
- **Corrections:** from invoice page («تصحيح» → credit note or supersede case) with the invoice id preserved both ways; approvals in MW financial queue; register of corrections.

### 7.9 التقارير والرقابة — Reports & assurance

Report catalogue → run/result records → schedules; designer; exceptions & overrides ledger; audit explorer; profitability & coverage analysis. Every record page also shows its own audit timeline.

### 7.10 الإعدادات — Settings

Groups: الوصول (users, roles matrix read-only, field visibility, delegations) · محرّك القواعد (versions, rules, profiles, tags, completeness) · المرجعيات والسياسات (titles/grades, lookups, reason codes, leave types, holiday calendar, SS bounds) · سير العمل (chain coverage overview, SLAs) · الأجهزة والاستيراد (device registry/credentials, import templates, travel matrix). Settings is a utility in the top bar, not a primary area for operational roles.

### 7.11 Field mode, client portal, employee portal

- **Field mode:** switchable presentation (same identity, URLs, outbox) with Today, Week, Capture, Sync, Registration (with "my drafts"). States: saved locally · awaiting sync · accepted by server · in approval. Returned sheets appear in Today.
- **Client portal:** home = department-months awaiting my station → month review (eligible batches grouped by route) → day view; approve/reject with reason; no edit; notifications; client-admin user management only if the owner rules it in.
- **Employee portal:** my month, payslips, balances, requests (leave, advance) with status; own subjects only.

### 7.12 Further destination specifications

| Destination | Purpose · persona | Entry points | Layout · list/detail | Primary / secondary actions | Domain states (beyond §7.0) | Permission & scope |
|---|---|---|---|---|---|---|
| **Opening-balance migration workbench** (E-9; UD-1) | Stage, verify, reconcile and post migrated balances, advances, suspense, in-flight transfers and open review items · migration operator (HR/PA) | WF and PY links; client onboarding readiness | Batch list → batch page: cut-over date, plans, control totals, stored diffs, migrated overrides | Verify, reconcile, post (atomic, idempotent, PD-696) / export diff | Unverified, differences, posted, failed-retryable | Split migration capabilities (`matrix.ts:2638`) |
| **End-of-service case** (E-10) | Compute and record EOS for one person · HR | Person › «نهاية الخدمة»; WF case list | Case page: inputs, calculation trace, approvals, settlement link | Calculate, submit / print | Draft, calculated, settled (link to PY settlement) | HR; amounts masked by field visibility |
| **Temporary coverage case** (R-12) | Redistribute roster hours over a bounded window with compensatory rest · SS requests, PM approves | Planning board row action; R-6 cross-link | Before/after calendar, hour-balance check, stale-baseline warning | Request, approve (different actor) / withdraw | Stale baseline, unbalanced, approved, expired (returns to cycle) | Self-approval refused (`matrix.ts:1582`) |
| **Free-date cycle** (P-9) | Pay a population on non-calendar dates · PA | PY › دورات التواريخ الحرة; work-package context | Cycle page: population, dates, halves, work packages, window breaches; runs → settlement → files | Create, run, freeze, settle / compare | Window breach, halted, frozen | PA/SA; no raw ids typed |
| **Financial decisions queue** (override, close, credit note, advance) | Approve or reject governed financial proposals · PM, HR, SA (not DH for payslip-line overrides, `matrix.ts:1995`) | عملي › الاعتمادات المالية; notifications | Split view: proposal basis (immutable), source version, proposer, reason ⟷ decision | Approve / reject with reason | Stale basis (source changed), self-proposed (hidden with reason) | SoD by effective identity incl. delegation (`periods.service.ts:168`) |
| **Invoice correction case** (B-6) | Credit note or supersede for an issued invoice · PA prepares, PM/SA approve | Invoice page «تصحيح»; corrections register | Case page: original invoice (lineage), lines chosen, policy choice, preview | Prepare, submit / cancel; approve in financial queue | Changed basis, preparer = approver refused | Billing permissions; invoice id preserved both ways |
| **Report job and result** (RP-2) | Run, schedule and download reports · auditor, PA, SA | RA catalogue; schedules list | Catalogue → run page (parameters, status) → result record with durable download | Run, schedule / cancel, re-run | Queued, running, failed, expired download | Semantic-field restrictions (`RP1ReportDesigner.tsx:33`) |
| **Offline sync and recovery** (T-11) | Recover pending or rejected field work · SS | Field mode › المزامنة; banner when pending | List of outbox commands: saved locally · awaiting sync · accepted · rejected (with receipt and blockers) | Retry, open original sheet / discard local | Rejected receipt (`DailySheetNotReady` blockers, PD-683), identity expired | Cold-offline identity limits (`AuthBoundary.tsx:37`) |
| **Client team** (client portal; OQ-5) | Client admin manages own representatives | Portal › الفريق | Rep list → rep record | Invite, re-verify, offboard | Pending invitation, expired | Client-scoped read model; never staff IAM |

---

## 8. Workflow and persona impact

### 8.1 How users move between stages without memorising screens

1. **Start from work, not from a menu.** عملي lists the typed queues and the work-months in my scope. Each item opens its exact subject.
2. **Follow the subject.** A record or work-month page shows its upstream and downstream relations as links, so moving from a person to their contract, assignment, attendance month, payslip and settlement never requires searching.
3. **Gates explain the next move.** A blocked action shows the readiness list. Each blocker names the role or station that can act and offers a fix link with a return reference. When the fix belongs to another actor, the system creates or shows the handoff instead of a dead end.
4. **Return to where you were.** Fix links carry the origin. The origin refreshes on return and keeps its filters, focus and selection.
5. **Batch where the business batches.** Population operations start from a list or matrix selection and end in an outcome table.

### 8.2 Scenario impact (today vs proposed)

Today's counts are only those evidenced in training, e2e actions or QA. Proposed paths are design intent; they are validated in §10.

| # | Scenario | Today (evidence) | Proposed path | Expected gain | Conditions / risks |
|---|---|---|---|---|---|
| S1 | Client + commercial contract + price list + package | A-1 → A-2/A-3; price list in A-4; client re-picked on A-2, A-3, A-13, A-14, A-18 (5×, GP-01…05). G-01 cycle: the first contract cannot pick a price list (`A01Clients.tsx:163`; `commercial-contract.service.ts:339`). | `/clients/new` → client setup checklist → contract page → price matrix → package (optional contract) | No client re-picks. Readiness shows what is missing. | **Needs a back-end initial-bundle command or an explicit incomplete state** (OQ-1). Otherwise the flow stays broken. |
| S2 | Site, dated departments, profile, scope, chain | A-2 → A-11 → A-13 (3 grants, 3 users) → A-14; no default chain; the new site is invisible until grants (RES §4/§7) | Site page with separate readiness results for organisation, rules, access and workflow; grant-access handoff for SA; chain shown from the client | Missing grants and chain are visible at creation, not at the first failure | Reopened departments need date-qualified labels everywhere. |
| S3 | Onboarding → contract → assignment | E-7 (SS) → switch → HR → E-1 → E-2 → E-3; R-5 re-searches the person (GP-09…11, CW-06) | Field registration → عملي › التسجيل (HR) → person → contract → "assign roster" handoff to Planning with the contract id | Removes the R-5 identity restart. Drafts survive reload. | Idempotent submit, including offline. |
| S4 | Shift → cycle → pattern → assignment; flip; temporary cover | R-1 → R-2 → R-3 → R-5; only R-2 ↔ R-3 linked | Library → assignment board with named actions (assign, permanent change, temporary cover) and impact preview | One planning workspace; distinct consequences visible | **The board is a new build.** It must match R-5's density or experts slow down. |
| S5 | Import → unknown badge → mapping → repair | T-5 (PM) → E-4 (HR) → T-5; the T-5 → T-7 link is dead; device re-entered 3× | Import batch record → identity case to HR → mapping reprocesses covered punches (PD-688) → importer's batch record updates → person-day inspector | Durable batch; actor handoff; no dead link | HR gets a narrow case receipt, never import authority. |
| S6 | 16 day sheets, DH, HR, client, return, change | 16 single sends; DH and HR each set 6 filters; SS → DH → HR → client = 3 transitions (GP-14…16) | Guided range preparation (per-day sign); typed approval queue already targeted to the approver; route groups shown before batch; client portal month home | Removes 12 filter selections. Account handoffs stay (they are segregation of duties). | Range-sign command = owner ruling (OQ-3). Post-final edits are refused (PD-681). |
| S7 | Payroll for 30 departments with blockers | P-2 sets month + cell + version on every run (`tools/e2e/actions/p2.ts:27`); month re-picked on P-8, P-4, P-11 (GP-19…21) | `/work-months` multi-select → run batch job → per-cell outcomes; approval and classification blockers separated, with links; missing-wage fix on Person with return | One selection for the whole population; blockers explained per cell | **Durable batch job** (AD-6). The classification override stays PM/SA. |
| S8 | Override, negative net, freeze, close | P-4 propose/approve/apply each re-enter person and month (`p4.ts:77`); the proposer sees an enabled approve that 403s (WF-30) | Payslip page with an override state machine; approval in the financial queue (PM/HR/SA, **not DH**); freeze on the run; close on the work-month | No re-lookup; SoD visible before clicking | Distinct labels for approved, applied, frozen and closed. |
| S9 | Two-department person settlement; files; hold | P-12 per person; the e2e action enumerates people via E-1 (`p12.ts:31-52`); state lost on reload | Settlement batch: candidates → unique people → contributing periods and frozen runs → missing sources → per-person execution → payment file record with second-actor release | Population settlement without omissions | **Server completeness model** (AD-11); partial-settlement rule (OQ-2). |
| S10 | Billing + credit note | B-1 → B-2 not linked; B-2 ↔ B-6 drop the invoice (CW-05); B-6 never opened in QA | Billing period readiness (pending client approval days, missing packages explaining zero) → run → invoice page → correction case keeping the invoice id | Explained zero outcomes; preserved lineage | B-6 needs an e2e action before migration. |
| S11 | PM with 3 clients, SM with 2 sites, auditor, search | No global context; four fallback styles; screen-title search only | Browsing-scope chips; federated search ("current" / "all my scope"); subject URLs | Fast, safe entry | Masked national-ID lookup = owner security ruling (OQ-4). HP-1 must land first. |
| S12 | Employee leave/advance; client admin manages reps | S-1 → P-5/P-6 (no inbound links); client-admin rep management has no UI | Employee portal requests with explicit contract choice → typed decisions → recovery visible on the payslip; client team section in the portal | Requests reach deciders; reps self-managed | Requester-only receipts and the client-team read model need owner decisions (OQ-5). |

### 8.3 Persona impact

| Persona | Today's openable screens | Primary areas after | Biggest change |
|---|---|---|---|
| مشرف الموقع (SS) | 40 | عملي، الدوام، التخطيط، الموظفون | Today/Week/Capture in field mode; returned sheets arrive in عملي; guided range preparation |
| مدير الموقع (SM) | 54 | عملي، الدوام، التخطيط، العملاء والمواقع | Work-month page shows why the month is blocked without opening payroll |
| رئيس القسم (DH) | 42 | عملي، الدوام، الموظفون | Approval queue pre-targeted; no filter re-entry |
| الموارد البشرية (HR) | 49 | عملي، الموظفون، الرواتب والمدفوعات | Person record as the hub; identity work as cases |
| محاسب الرواتب (PA) | 53 | عملي، الرواتب والمدفوعات، الفوترة، الموظفون | Population runs and settlements; one selection |
| مدير المشروع (PM) | 73 | عملي، العملاء والمواقع، التخطيط، الفوترة | Client setup readiness; billing readiness |
| مدقق داخلي | 58 | عملي، التقارير والرقابة، الرواتب | Read-only records with audit timelines |
| مدير النظام (SA) | 77 | عملي، الإعدادات، العملاء والمواقع | Completeness and access gaps as work items |
| مدخل بيانات | 12 | عملي، الموظفون | Unchanged scope; clearer forms |
| ممثل العميل / مدير حسابات العميل | 3 / 3 | Client portal | Month home; route-grouped batches; team section (if ruled) |
| الخدمة الذاتية | 2 | Employee portal | Request status; explicit contract choice |

Screen counts are from `PERSONAS.md` (85-screen basis, 28 Sep).

### 8.4 Scenario actors, exception branches and acceptance criteria

Accounts are the evidenced training accounts (SA U-152, HR U-133, PM U-140, SS U-121, DH U-112, PA U-104, client rep `gp.rep`). SM-A, AUD-A, ESS-P and CLIENT-ADMIN-A are proposed test fixtures. Handoffs between actors stay; the redesign removes re-searching, not segregation of duties.

| # | Actors | Key exception branch | Acceptance criteria (functional and permission) |
|---|---|---|---|
| S1 | SA | Client-owned package without a contract is valid but ineligible for employment linkage (PD-675) | First-contract setup links contract and price list without fabricated dates or accidental successors; failure leaves an explicit resumable state; an unlinked package saves but cannot enter an ineligible employment contract |
| S2 | SA, HR (profile), SA (grants, chain) | Department reopened → new dated instance; missing chain refuses signing (PD-651) | Close/reopen keeps historical department ids; PM/DH/SS cannot see the scope before grants and can after; profile apply produces a draft, not an activation |
| S3 | SS → HR → PM | Suspected duplicate opens a comparison, no second approved person | Repeated or offline submission creates no duplicate person or job number; only HR approval commits identity; PM opens assignment with the exact contract, no person re-selection |
| S4 | SA/PM; SS requests cover, PM approves | Conflicting assignment or self-approval blocks confirm | Preview mutates nothing; permanent and temporary changes have distinct outcomes; temporary cover keeps its hour redistribution and returns to the cycle |
| S5 | PM imports, HR maps, PM repairs | Foreign/ambiguous badge stays quarantined (PD-685) | Mapping reprocesses exactly its covered quarantined punches (PD-688); HR cannot run imports; retries do not duplicate punches; active vs superseded pairs and local times are unambiguous; importer returns to the original batch |
| S6 | SS → DH → HR → client rep | Incompatible-route batch refused; returned sheet follows the actual path; post-final writes refused (PD-681) | The fixture has exactly its required day subjects (excluding empty dates); every advance rechecks readiness; an incompatible batch causes no unintended approval; active-chain changes show a diff |
| S7 | PA; PM/SA (classification override); HR (wage fix) | Approval incompleteness and classification gap reported separately | A 30-cell selection yields one receipt per selected cell and none outside; PA cannot waive classification; missing-wage fix returns to the right person and run; a retry never uses an obsolete basis unnoticed |
| S8 | PA proposes/applies; PM/HR/SA approve; PA proposes close, HR approves | DH and PA refused as payslip-line approvers; negative net needs an explicit disposition | Apply keeps the approved basis; freeze locks the run while the month stays open; close refuses incomplete prerequisites and self-approval, including via delegation |
| S9 | PA; second actor releases holds | Person in two departments, one unfrozen | The person appears once; the unfrozen contribution is visible and (under the recommended rule) blocks full-month settlement; latest-run changes invalidate stale eligibility; a holder cannot release their own hold; files exclude ineligible instructions |
| S10 | PA prepares, PM issues, PM/SA approve corrections | Pending full-chain approval blocks lines, preview and issue (PD-657) | PA's issue is refused; corrections keep original invoice identity and lineage; the preparer cannot approve their own credit note; a changed billing basis is detected before issue |
| S11 | PM (3 clients), SM-A (2 sites), AUD-A | Task opened outside the browsing scope keeps its subject with a visible note | Out-of-scope records, suggestions, counts and placements never leak; masked fields follow server policy; national-ID search matches the owner ruling (OQ-4); the auditor performs no writes |
| S12 | ESS-P; HR and approvers; CLIENT-ADMIN-A | Multi-contract employee must choose the contract explicitly | Requests limited to the linked person; requesters see safe receipts; halted/successor runs recover instalments without double consumption (PD-670); client admins manage only their own client's reps |

---

## 9. Migration strategy and roadmap

### 9.1 Strategy

- **Strangler, not big bang.** New canonical destinations ship next to the old screens. Old routes become aliases that translate their query parameters, so notification links, A-12 `fix_link`s and P-1 → T-7 links keep working. The registry stays the source of route identity. `ScreenDef` gains `canonicalPath` and `aliases` while existing IDs keep their test roots.
- **Business logic does not move.** The UI changes composition and navigation. Every write keeps its existing endpoint, permission code, reason requirement and audit event. New server work is limited to read models (readiness, month attribution, completeness, search, client team, requester receipts) and orchestration (batch jobs). Any new command (initial contract bundle, range sign) needs an owner ruling first.
- **Security stays server-side.** Each section of a composite page calls its own authorised read model, and unauthorised sections are not queried. Search and counts apply data scope and field visibility on the server. HP-1 (client-rep sheet reads ignore `data_scope`) is fixed before any portal redesign.
- **E2E stays green while surfaces move.** `@tajwal/e2e/actions` are the regression boundary. Each increment ports the affected actions and adds the missing ones (B-6, S-1, client-admin). `tools/e2e/nav.ts` substitutes path parameters, but `gotoScreen` still resolves one registry path per screen ID and expects its screen root (`nav.ts:41,73`). Split and merged screens therefore need action-level destination handling and new root contracts. Test IDs on moved controls are preserved or re-mapped in `testids.ts`.
- **Verify write scope before widening entry points.** The contextual study flags assignment and tag write-scope verification (`contextual-workflows-ux-study.md:187`). New contextual entry points must not assume a scoped picker proves an arbitrary-id write is safe.
- **Aliases never guess a financial subject** (§7.0 Legacy URLs).
- **Training moves with each increment.** Lessons are rewritten against verified builds, using screen names, not codes.
- **Advanced users keep their speed.** The T-1/T-2 keyboard behaviour, F3 job-number jump, paste and dense grids carry over; the code may need adapting, so equivalent speed, focus, scrolling and escape behaviour are validated.

### 9.2 Roadmap

```mermaid
flowchart LR
  I0[I0 Truth fixes] --> I1[I1 Subject URLs + aliases + context carry]
  I1 --> I2[I2 Shell: عملي + working views + search]
  I3[I3 Readiness and handoff read models] --> I2
  I3 --> I4[I4 Work-month page + typed queues]
  I1 --> I5[I5 Records: person, client, site, contract]
  I4 --> I6[I6 Population operations: batch jobs, settlement completeness]
  I5 --> I7[I7 Planning board + attendance workspaces]
  I6 --> I8[I8 Navigation consolidation + retire old entries]
  I7 --> I8
```

| Inc. | Scope | Depends on | Main risks | Acceptance criteria (measurable) |
|---|---|---|---|---|
| **I0 Truth fixes** | Remove hard-coded counters/KPIs/«بيانات تجريبية»; permission-filter Home/TopBar; fix the 2 dead links; gate read screens on read codes **only where a real server read contract exists** (verify before changing `.manage` menu gates); hide or disable-with-reason the ungated write buttons (NG-09); remove first-row write fallbacks (D12) | — | Low–medium: access, forms and trained journeys change | 0 hard-coded counts in the shell (grep test); 0 links to unregistered paths (registry test); every write control on the NG-09 list gated by permission (spec test); P-2/P-11/T-2/B-1/B-2/E-8/S-1 refuse to act without an explicit target |
| **I1 Subject URLs + context carry** | Nested canonical routes for person, client, site, sheet, month grid, import batch, run, payslip, settlement, invoice, work-month; alias redirects; URL-backed filters/tabs; return references (CW §3) | I0 | Breaking deep links | Every old route + query in a link census resolves to the same subject (redirect test); reload/back restore filters and tab on E-1, E-2, T-7, P-10, P-12; existing e2e suite green |
| **I2 Shell** | عملي home (live typed-queue counts, «بانتظار غيري», recent items); working views; federated entity search (server); action launcher; Settings as a utility | I1; I3 (live counts and handoffs); search endpoint | Data leakage via search | Search returns only in-scope subjects and never masked values (authz spec per realm/role); Home shows no screen catalogue to non-support users |
| **I3 Readiness and handoff read models** | Server: month attribution for queue items and approval stats; work-month readiness; billing-period readiness; site/client setup readiness; handoff owner/pool; **explicit authorisation of what SM/DH may learn from financial projections** (counts, states, fix links) without underlying financial reads | — | Wrong attribution of identity items; leaking financial state | Counts equal the sum of underlying authorised records (reconciliation spec); "not authorised / unavailable / zero" distinguished in the response |
| **I4 Work-month + typed queues** | `/work-months` browser and page; queues for sheet approvals (T-16 decisions + progress), financial approvals, exceptions, identity, requests; notifications separated | I1, I3 | SM/DH seeing money | SM/DH responses contain no amounts (authz spec); approver opens their queue already targeted (0 filter selections); GP-14…16 journey re-run with 0 re-picks |
| **I5 Records** | Person (sections), client, commercial contract, site (dated departments), work package; one canonical editor per fact (holiday recognition, profile apply); contract worklist | I1 | Records becoming mini-menus | Each fact has one editor (inventory test); GP-01…05 and GP-09…11 re-run without re-picking client or person |
| **I6 Population operations** | Durable financial jobs (runs for many cells, settlement batches) with job identity, actor/delegation, reason, idempotency keys, source fingerprints, execution-time authorisation and audit receipts; settlement completeness; route-grouped approval batches (PD-671 unchanged); guided range preparation; payment-file membership validated against current generation rules (`file.service.ts:438`), not inferred from settlement candidates | I3, I4; owner rulings OQ-2/OQ-3 | Partial failure, stale sources, revoked permissions | Per-subject receipts for every selected subject and none outside the selection; retry runs only the failed subset; a person in 2 departments with 1 unfrozen is flagged (fixture spec) |
| **I7 Planning + attendance workspaces** | Assignment board; library; change cases; day inspector with evidence layers; import batch record; investigation; device health; field mode | I1, I5 | Expert slowdown | Expert median active time on matched tasks not above baseline (§10); keyboard-only completion of grid tasks |
| **I8 Consolidation** | New sidebar = 8 areas + utility; old registry entries removed from navigation (aliases stay); training and operations guide rewritten | I2–I7 | Habit disruption | Every one of the 87 screen IDs resolves (alias test); 53 workflows traced through new destinations (doc check); training lessons re-verified |

---

## 10. Prototype and validation plan

### 10.1 What to prototype first (clickable, real Arabic data from the Phosphate July 2026 cohort and the Wadi Nour September course)

| # | Prototype | Why first | Journeys |
|---|---|---|---|
| P1 | **Work-month page + عملي** for SM, DH, PA | The central coordination bet; highest uncertainty about parallel states | S6, S7, S8 |
| P2 | **Typed approval queue + guided range preparation** (SS, DH, HR) | Highest-frequency friction (16 sends, 12 filter selections) | S6 |
| P3 | **Person record** with contracts, attendance month, pay, identity | Most-used record; tests the mini-menu risk | S3, S7 remediation |
| P4 | **Client setup → contract → price list** | Tests the G-01 resolution and record composition | S1, S2 |
| P5 | **Settlement batch preview** with completeness | Largest correctness risk | S9 |
| P6 | **Assignment board** | Largest new build; expert density | S4 |

### 10.2 Validation

- **Participants:** 5 inexperienced and 3 expert users per persona group (SS, DH/HR approvers, PA, PM/SM). Experts include the owner and current QA operators.
- **Baseline first:** measure today's UI on matched fixtures. Record selections, screen transitions, recoveries, active time and errors. No baseline click counts exist yet; this report invents none.
- **Method:** moderated task-based sessions on prototypes (P1–P6), think-aloud, then an unmoderated repeat one week later to test retention.
- **Targets (proposed, Codex R4):** ≥ 4 of 5 inexperienced participants complete each journey with no critical operational error and no navigation hint after the intro; expert median active time not above baseline; keyboard-only completion of grid and queue tasks; **zero** wrong-subject, wrong-route or wrong-version actions; each acceptance criterion in §8.4 demonstrated on fixtures.
- **Comprehension checks:** after P1, can an SM say *why* the month cannot close and *who* acts next? After P5, can a PA say which department's run is missing for a person?
- **Beyond moderated prototypes:** import recovery (S5), scope and search (S11), invoice correction (S10), employee self-service and client-admin (S12) get permission/API specs and scripted journey validation on fixtures, even before they get prototypes.
- **Arabic/RTL checks:** time intervals, numbers and grid chronology in RTL; timezone-correct local times (QA finding `qa/phosphate-coverage-runs/2026-10-07-oc-s2/REPORT.md`).

---

## 11. Risks, open questions and success metrics

### 11.1 Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| A redesign that only redistributes current forms onto prettier pages | Medium | High | Increments are accepted on journey criteria, not on screens shipped (§9) |
| Readiness counts that look complete but are not (month attribution, partial scope) | Medium | High | Server read models with reconciliation specs; explicit unavailable / not authorised / zero |
| Settlement batch hides an omitted department | Medium | **Critical (money)** | AD-11 completeness model before any batch UI ships |
| Composite pages leak data across permissions | Low–Medium | High | Per-section read models; authz specs per role/realm |
| Expert users slowed by new workspaces | Medium | Medium | Keep grids and keyboard handling; expert time target |
| Migration breaks e2e evidence and training | Medium | Medium | Aliases, action-library porting, lessons rewritten per increment |
| Scope creep into business-rule changes | Medium | High | New commands only through owner rulings (§11.2) |

### 11.2 Open questions for the owner

| # | Question | Raised by |
|---|---|---|
| OQ-1 | **First commercial contract pricing (G-01):** add a supported "contract + price list" initial-bundle command, or accept an explicit incomplete future-effective setup state? | Codex R4 S1 |
| OQ-2 | **Settlement with an unfrozen contributing department:** block full-month settlement until all of the person's periods are frozen (recommended), or allow an explicitly partial settlement? | Codex R4 S9; Claude F12 |
| OQ-3 | **Range signing of daily sheets:** permit a multi-day sign command (which capability, atomic or per-day, offline excluded?), or keep per-day signing with guided navigation? PD-650 currently says out of scope. | Round 3 D9 |
| OQ-4 | **Search by masked national ID:** allowed as an explicit lookup for some roles, or not searchable when masked? | Codex R3 D5 |
| OQ-5 | **Client admin team management** in the portal (narrow read model), and **requester-only receipts** for advances (DH/SM request but cannot read the register)? | Codex R4 S12 |
| OQ-6 | **Work-month for site supervisors:** grant an attendance-only projection (new permission) or keep SS out? | UD-3 |

The PD-658/PD-681 wording also needs a specification note: "restart after completion" no longer applies once client-final approval makes the sheet immutable.

### 11.3 Success metrics

| Metric | Baseline source | Target |
|---|---|---|
| Context re-selections per golden-path month | GP lessons (P-2/P-8/P-4/P-11 month picks; T-16 six filters per approver; S1 client re-picks) | 0 re-picks of a subject already in the URL |
| Destinations reachable only through the sidebar | Heuristic census: ~52/87 | Every operational destination reachable through an authorised workspace, search or contextual entry; configuration tools through Settings and search |
| Writes executed on an implicit first-row target | 7 known sites (D12) | 0 |
| Hard-coded chrome values | Sidebar/TopBar/StatusBar/Home | 0 |
| Wrong-subject or wrong-version actions in validation sessions | — | 0 |
| Inexperienced completion without navigation help | — (measure baseline) | ≥ 80 % |
| Expert median active time | measured baseline | ≤ baseline |
| Support/training questions of the "where is screen X" kind | training gap register G-* | downward trend after I8 |
