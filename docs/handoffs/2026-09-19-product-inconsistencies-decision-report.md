# Decision report — three product-level inconsistencies (19 Sep 2026)

Scope: the three items the AI-readability refactor surfaced and deliberately did not touch. **No code was changed for this report.** Exploration by Codex `gpt-5.6-luna` (max effort, read-only sandbox, 0 files touched); every claim below that carries a verdict was re-checked against source by the orchestrator (Claude). The full exploration with per-flow tables, migrations and contract line numbers is the appendix: `2026-09-19-product-inconsistencies-audit-appendix.md`. Line numbers refer to `main` at `b4968fa`.

---

## Topic 1 — Status vocabulary

### Current behaviour (verified)

| Contract type (source) | Pages with their own map | Same state, different label | Same state, different tone |
|---|---|---|---|
| `UserStatus` (`packages/contracts/src/users.ts:80`) | A13Users `STATUS_LABEL/TONE`; A18ExternalUsers `REP_STATUS_*` | `deactivated`: «معطّل» (A13) vs «أُنهي» (A18) | `suspended`: amber (A13) vs red (A18) |
| `AdvanceStatus` (`payroll/enums.ts:167`) | `api/identity.ts` `ADVANCE_STATUS_AR` (E06); P06Advances; S01EmployeePortal | `requested`: «مطلوبة» / «طلب» / **«قيد المراجعة»**; `under_review`: «قيد المراجعة» / «قيد المراجعة» / «قيد الدراسة» | P06 vs S01 differ on 3 of 7 (`requested`, `disbursed`, `completed`) |
| `LeaveRequestStatus` (`payroll/enums.ts:149`) | P05Leave; S01 | `requested`: «بانتظار الموافقة» vs «قيد المراجعة» | none |
| `PayslipStatus` (`payroll/enums.ts:67`) | P02PayrollRun; `payroll/P04/vocab.ts` `PAYSLIP_STATUS_AR` | `computed` «محتسَبة»/«محسوبة»; `settled` «مُسدَّدة»/«مُسوّاة»; `held` «موقفة»/«موقوفة للصرف» | P02: emerald except halted red / held amber; P04: slate except halted red |
| `AttendanceType` (`common.ts:112`) | T01, T04 vs E01, E03 (tone only) | — | «شفتات» emerald vs purple; «مقطوع» purple vs emerald — **swapped between modules** |
| `TransitionDayRule` (`rostering/cycle.ts:29`) | R02Cycles; R06Flip; R11TransitionDays | `split_at_handover`: «تقسيم عند التسليم» / «تقسيم عند لحظة التسليم» / «تقسيم 6/6 على حد الدورة»; `double_shift`: «شفت مزدوج» ×2 / «وردية مضاعفة» | R11 has per-key tones; others don't |
| `AccountingPeriodStatus` (`payroll/enums.ts:125`) | P01CycleDashboard; P11Close | none | `closed`: emerald vs slate |

### Inconsistencies, classified

- **Genuine ambiguity (fix regardless of wording policy):** S01 labels `requested` with the word the operator screens use for `under_review` («قيد المراجعة»). Two backend states read as one process to the employee.
- **Accidental (same audience, same domain):** attendance-type tones swapped between attendance and employee modules; PayslipStatus wording and tone model differ between two payroll screens (P02 vs P04); `split_at_handover` phrased three ways in one module; R11's «6/6» encodes one cycle configuration as the rule.
- **Plausibly intentional (audience/lifecycle copy), but undocumented:** A18 «أُنهي» for an offboarded external rep (spec `phase-1-org-identity-access/spec.md:283-285` distinguishes reverification-suspension from offboarding-deactivation; contracts have separate `deactivateUserSchema` / `offboardUserSchema`); S01's employee-facing leave wording.
- **Undocumented presentation choice:** `closed` emerald ("done") vs slate ("locked"); `suspended` amber vs red.

No calculation or authorisation branch reads these labels — the risk is interpretation, support/training language and screenshots that disagree.

**Risk: medium.**

### Recommended rule

One label map and one tone map per contract type, living beside the type (the house pattern the refactor established: `*_AR` in `app/src/api/<module>.ts`, tones in a feature-local file), with **explicit audience aliases only where the business meaning differs** — and each alias recorded as a product decision (PD-…). Concretely:

- `AdvanceStatus`: `requested` = «مطلوبة», `under_review` = «قيد المراجعة» everywhere; S01 may soften wording but must keep the two states distinguishable.
- `PayslipStatus`: adopt P04's descriptive set («محسوبة / محجوبة / معتمدة / مُسوّاة / موقوفة للصرف») and one tone model.
- `AttendanceType` tones: one palette (T01's is the older/wider-used one).
- `TransitionDayRule`: R02's general phrasing; drop R11's «6/6».
- `UserStatus.deactivated`: «معطّل» canonical; A18 keeps «أُنهي» only if the owner confirms it as an offboarding alias.
- `closed` tone: pick emerald (completed) or slate (locked) and write the meaning down.

Alternatives: (1) keep per-audience wording but with a shared alias table and one shared tone map; (2) if "offboarded" is truly a distinct state, split the contract enum rather than alias it (touches contracts, workflows, DB checks, filters).

### Files affected if normalised

`packages/contracts/src/{users.ts, payroll/enums.ts, common.ts, rostering/cycle.ts}` (only if enums change); `app/src/api/identity.ts`; pages `admin/A13Users.tsx`, `admin/A18ExternalUsers.tsx`, `employee/{E01EmployeeList,E03ContractLinking,E06FinancialAccount}.tsx`, `payroll/{P01CycleDashboard,P02PayrollRun,P04Payslip,P04/vocab.ts,P05Leave,P06Advances,P11Close}.tsx`, `portal/S01EmployeePortal.tsx`, `attendance/{T01MonthlyGrid,T04EmployeeMonth}.tsx`, `roster/{R02Cycles,R06Flip,R11TransitionDays}.tsx`; specs that assert on the Arabic (a13, a18, p02, p04, p05, p06, s01, e01, e03, r02, r06, r11); `docs/phases/DECISIONS.md`.

### Owner questions

1. Is «أُنهي» an alias for `deactivated` on external reps, or a separately reportable "offboarded" state?
2. Must employees see "submitted" and "under review" as different advance states?
3. Which payslip wording is canonical — P02's or P04's?
4. Does `closed` mean "completed" (emerald) or "locked" (slate)?
5. Is R11's «6/6» a universal rule or one cycle's configuration?

---

## Topic 2 — Reject / reason-code requiredness

### Current behaviour (verified on the flows below; the appendix covers 20 more)

| Flow | UI gate | Contract (Zod) | Server | Persisted / audited |
|---|---|---|---|---|
| C01/C02 station reject | code required (button disabled), note optional | `workflow/action.ts`: `reason_code_id` id; `note` nullable ≤1000 | `approval.service.ts:120-165`: code must exist in caller's entity, not retired; **enforces `requires_note`** (422 «يلزم بيان مع هذا السبب») | `approval_action` row with code + note; migration 0601 requires a code on reject |
| P11 reopen period | code required; select has **no empty option** (first row shown, state empty until touched) | `payroll/periods.ts`: code id; `note` nullable | `periods.service.ts:224-285`: 422 without code | `reopen_reason_code_id` only — **`input.note` is never read; `writePeriodAudit()` has no note parameter** (`close/support.ts:283-290`). The note the UI and contract accept is lost. |
| P11 close-blocker override | select offers «— بلا سبب —»; **submit gated only on `isPending`** (`P11Close.tsx:291-300`) | controller schema requires code OR note | service: 422 «سبب تجاوز البند الحاجب للإقفال مطلوب…»; note-only → reserved `RC-P07` | override + ledger |
| P10 hold | code required (disabled until chosen) | `payroll/payments.ts`: strict `{reason_code_id}` | creates suspense, sets held code | instruction row keeps the code; **audit written with `reasonCodeId: null`** (`instruction.service.ts:163,385`) |
| P10 recall | **button gated only on `isPending`; `reasonId()` falls back to the first catalogue code** (`P10Disbursement.tsx:134,547-548`) | same strict schema | DB requires a recall code | file row keeps the code; audit `reasonCodeId: null` (`file.service.ts:161,314`) |
| P04 propose / void override | code required; note optional; propose uses `useReasonCodes()` **unscoped** (any domain) | `payroll/overrides.ts` | generic override service | override row |
| P04 approve override | no modal; body `{}` | reason optional | `overrides/service.ts:702` **fills «اعتماد تجاوز الرواتب»** when absent | audit carries the canned reason |
| E05 merge | code + note + acknowledge checkbox all required | `identity.ts:521-533`: `note` **nullable** | sensitive audit writer refuses a blank note («السبب مطلوب لإجراء حساس: person.merge») | `person_merge` row; checkbox UI-only |
| T07 defer | date + code (first code preselected); note field shown but **not sent** | `attendance/queue.ts:544-564`: no note field | queue.service deliberately does not check `requires_note` (comment at :217) | `defer_reason_code_id`; no note column (migration 0302) |
| T08 adjustment | code required; note required for `discretion` **or when the chosen code has `requires_note`** | `attendance/record.ts`: note required for discretion | DB CHECK (0301:195-197) requires note for discretion; **server never reads `requires_note`** — a direct caller bypasses the catalogue rule | `attendance_adjustment` + audit |
| P13 transfer void | modal says required; **no local gate** (`P13Transfers.tsx:147,426`) | `reasonText` = `.min(3)` | 422 on short text | transfer row + audit |

`requires_note` is read server-side only in `approval.service.ts` (workflow reject), `periods.service.ts` (close path) and the reason-code controller — nowhere in attendance, disbursement, overrides, merge or advances.

### Inconsistencies

Policy families actually in use: code-only (P10, T07, Midnight, P06 write-off) · code + optional note (C01/C02, A17, P04 void, P08, E03 close) · free text ≥3 chars (batch actions, R06, A13, A18, E07, P13) · code OR note (P11 override) · code + note + acknowledge (E05) · code + conditional note (T08, T01 paste) · system-generated (P04 approve).

**Accidental — UI and server disagree (fix as bugs, independent of the policy decision):**
1. C01/C02 let the note stay empty when the chosen code has `requires_note` → server 422 after the click.
2. P11 override: UI submits with neither code nor note → server 422.
3. P10 recall: no gate; first code submitted silently (or `''` if the catalogue is empty).
4. T08: `requires_note` is a UI-only rule.
5. E05: contract says note nullable; UI and audit writer require it.
6. **P11 reopen note is accepted and discarded** (audit trail loses the operator's explanation).
7. P13 void: UI lets a 1-char reason through to a 422.
8. Disbursement audits carry `reason_code_id: null` while the business row holds the code.
9. P04 propose offers reason codes from every domain.

**Intentional (supported by schema/storage):** code-only defer/recall/Midnight (no note column); E05's checkbox as a human confirmation; P06 write-off's second approver; P04 approve's canned reason (if the owner accepts system text in audit).

**Risk: high** — auditability (6, 8), user trust (1, 2, 7 produce post-click 422s), integrity of "first code silently chosen" records (3).

### Recommended rule

Decide per action, and make the **server the authority** with the UI mirroring it:
- `reason_code_required: yes | no`
- `note_policy: never | optional | when_code_requires_note | always`
- `persist_note: yes | no` (never accept a note the row cannot keep)
- `audit_carries_code: yes` (always, when a code exists)

Defaults that fit the current schemas: station reject = code + `when_code_requires_note`; reopen = code, and either persist the note or remove the field; blocker override = code OR note (documented reserved code); hold/recall/defer/Midnight = code, **no silent first-code default**; T08/paste = code + note for discretion, and decide whether `requires_note` becomes a server rule everywhere (recommended: yes — one enforcement in a shared resolver, the way `approval.service.ts` already does it); merge = code + note (+ UI acknowledge), contract tightened to match; free-text actions = `reasonText` (≥3) on both sides.

Alternatives: universal catalogue policy (every sensitive action needs a live code, note iff `requires_note`) — consistent but changes code-only domains; free-text-only — simpler UI, weaker reporting.

### Files affected if normalised

Front-end: `portal/{C01ClientDaily,C02ClientMonthly}.tsx`, `admin/A17OtAuthorisations.tsx`, `payroll/{P11Close,P10Disbursement,P13Transfers,P08SocialSecurity,P06Advances,P04/Overrides.tsx}`, `employee/{E05DuplicateMerge,E03ContractLinking,E07FieldOnboarding,E10EndOfService}.tsx`, `attendance/{T07ReviewQueues,T08Adjustments,T03WeeklySheet,T06PunchInspector,T01/PasteConfirmModal.tsx,queue-payloads/MidnightPhChoice.tsx}`, `roster/R06Flip.tsx`, `lib/reason-text.ts`, and the matching `app/src/api/*.ts` hooks. Contracts: `common.ts` (`reasonText`), `workflow/{action,batch}.ts`, `attendance/{authorisation,queue,record,grid,punch}.ts`, `payroll/{periods,overrides,payments,ss,advance,transfer,eos}.ts`, `identity.ts`, `classification/api.ts`, `onboarding.ts`, `users.ts`, `rostering/flip.ts`. Back-end: `kernel/audit/index.ts` (+ a shared reason-code resolver), `surfaces/workflow/{approval,batch}.service.ts`, `money/payroll/close/{periods.service,support}.ts`, `money/payroll/payroll-period.controller.ts`, `money/payroll/overrides/service.ts`, `money/disbursement/{instruction,file}.service.ts`, `operations/attendance/queues/queue.service.ts`, `operations/classification/midnight-decision.service.ts`, `operations/attendance/grid/{manual-entry,paste}.service.ts`, `kernel/identity/merge/merge.service.ts`, `money/payroll/transfers/service.ts`. Migrations only if a note column is added (0502 accounting_period, 0302 review_queue). Full list with line numbers in the appendix.

### Owner questions

1. Is `reason_code.requires_note` a universal server rule or a UI hint?
2. Reopen: keep the note (then persist it) or drop the field?
3. Is a silently preselected first reason code ever acceptable?
4. Should E05's acknowledgement be server-enforced?
5. Is a canned approval reason acceptable in the audit trail?

---

## Topic 3 — "Current month" semantics

### Current behaviour (verified)

| Family | Pages | Computation | Effective timezone |
|---|---|---|---|
| Browser-local | R10Variance `currentPeriod()` (:52), P07Settlements (:40), P08SocialSecurity (:40); shared `todayIso()` (`lib/iso-date.ts`) | `getFullYear()/getMonth()+1` | whatever the browser is set to |
| UTC | S01EmployeePortal `currentMonth()` (:51) + `shiftMonth`, C02ClientMonthly (:54) + `addMonth`, P01CycleDashboard (:52), P12SettlementAssembly `toISOString().slice(0,7)` (:34); P02/P11's three-month picker window; A18 delegation "today" (`toISOString().slice(0,10)`) | `getUTC*` / ISO string | UTC |
| Frozen seed | `packages/seed-data/src/core.ts:226` `CURRENT_PERIOD = { year: 2026, month: 8 }` | constant | none — August 2026 forever; defaults T01, T04, T13, T14, A17, B03 (plus fixed dates in P04, T02, T03, T06, T08, T09, R11) |
| **Server (authority)** | `api/src/platform/time.ts:18-38` `today()` = `Intl.DateTimeFormat(…, { timeZone: 'Asia/Amman' })`; `close/support.ts:308` `monthRange()` defaults to `today().slice(0,7)`; devices/metrics/grid bounds likewise | instant → Amman business date → date-only month arithmetic | **Asia/Amman**, then date-only |

Boundaries on the server are consistent: instant windows are `[Amman month start, next month start)`; date-only month filters are inclusive first/last day; contract validity is half-open `[from, to)`. The front-end sends either a `yyyy-MM` label (server expands it), an inclusive `date_from/date_to` (C02), or nothing. Month steppers (S01, C02, P01) normalise to day 1 — no day-31 skip.

### Concrete disagreements

Asia/Amman is UTC+3, so the two families disagree for three hours after every month boundary:

| Instant | Local family (R10/P07/P08) | UTC family (S01/C02/P01/P12) | Server `today()` |
|---|---|---|---|
| **2026-09-01 01:30 Amman** = 2026-08-31T22:30Z, browser in Amman | `2026-09` | `2026-08` | `2026-09-01` → `2026-09` |
| 2026-08-31 20:30 New York = 2026-09-01T00:30Z, browser abroad | `2026-08` | `2026-09` | `2026-09` |

Same operator, same minute: payroll settlements and SS assessment open September; the client's monthly approval sheet, the employee portal, the cycle dashboard and settlement assembly open August. A18's delegation status (UTC) vs `todayIso()` (local) disagree the same way, so a delegation can read *upcoming* on one screen and *active* on another for up to three hours. Neither family equals the server's business date for a browser outside Jordan.

**Risk: high at month boundaries** (wrong default period on financial screens; a settlement assembly started for the previous month), **medium** for the frozen-August screens (they look live but never move).

### Recommended rule

**The Asia/Amman business month is the only "current month".** Two ways to get it in the browser:
1. *(recommended)* the server exposes `business_today` / `current_period` on an existing bootstrap response (`GET /auth/me` or a tiny read-only context endpoint) — one authority, no browser timezone in the loop;
2. compute it client-side with `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman' })`, mirroring `api/src/platform/time.ts` — no API change, but the rule lives twice.

Either way: one `lib/business-date.ts` (`businessToday()`, `currentPeriod()`, `shiftPeriod(yyyyMM, n)` by integer arithmetic) replaces the seven local definitions; `todayIso()` is either retired or renamed to say it is the *operator's* local day and used only where that is the intent; `CURRENT_PERIOD` is renamed `SEED_PERIOD` so nothing reads it as "now"; A18 uses the business date; C02 documents that its `date_to` is inclusive. Rejected: "UTC everywhere" (simple, but wrong for three hours a month by the project's own convention `docs/phases/CONVENTIONS.md:72-75`); "browser-local everywhere" (right only inside Jordan).

### Files affected if normalised

`app/src/lib/iso-date.ts` (+ new business-date helper); `roster/R10Variance.tsx`; `payroll/{P07Settlements,P08SocialSecurity,P01CycleDashboard,P02PayrollRun,P11Close,P12SettlementAssembly}.tsx`; `app/src/api/payroll.ts` (`payrollMonthsBack`); `portal/{S01EmployeePortal,C02ClientMonthly,C01ClientDaily}.tsx`; `admin/A18/Delegations.tsx`; `attendance/T07/logic.ts` (defer default); the seed-defaulted screens `attendance/{T01,T04,T13,T14}`, `admin/A17`, `billing/B03` and `packages/seed-data/src/core.ts` (rename); if option 1: `packages/contracts/src/auth.ts` + `api/src/kernel/iam/auth.controller.ts` (or a new context endpoint). Specs that pin dates: t01-t04-month-picker, t13, t14, s01, c02, p01, p07, p08, p12, a18-delegations.

### Owner questions

1. Server-provided business date, or client-side Amman conversion?
2. Are T01/T04/T13/T14/A17/B03 meant to be frozen demo screens or live ones?
3. Any feature where the operator's *local* day is genuinely the right default?

---

## Executive summary

- **Status vocabulary — medium.** One real ambiguity (S01 advances collapse `requested` into `under_review`'s word); the rest is duplicate operator wording/colours that a per-type registry with documented audience aliases resolves. Needs five owner answers.
- **Reason requiredness — high.** Seven policy families exist; the harm is not the variety but nine places where UI and server disagree: post-click 422s (C01/C02, P11 override, P13), a silently chosen first reason code (P10 recall), a discarded reopen note, `requires_note` enforced only in the UI (T08), and audits without the code the row holds (disbursement). Fix those as bugs; then set an explicit per-action policy with the server as authority.
- **Current month — high at boundaries.** Three browser definitions (local, UTC, frozen August) against one server authority (Asia/Amman). For three hours after every month boundary, financial screens on the same desk open different months. Adopt the business month via the server (or Intl in the browser), one helper, rename the seed constant.
