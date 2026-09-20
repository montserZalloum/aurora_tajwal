# Remaining issues — index

Single index of unresolved work as of 2026-09-20 (evening). Sources: the AI-readability refactor
hand-off (`2026-09-19-ai-readability-refactor.md`) and the product-inconsistencies decision
report (`2026-09-19-product-inconsistencies-decision-report.md`, appendix
`2026-09-19-product-inconsistencies-audit-appendix.md`). Details, owner questions and
file/line references live in those documents — this file only tracks *that* something is
open, its priority, and its kind.

Kinds: **bug** · **product decision** · **technical debt** · **documentation drift**.

Resolved on 2026-09-20 and removed from this index (see `git log 1405883..main`): the A-1
«إنشاء عقد» WIP (`507ce88`); reason-code bugs 1–5 and 7–9 (`c58e54d`); the browser's
business clock — Topic 3 implemented with `app/src/lib/business-date.ts`, boundary specs
under three host timezones, `SEED_PERIOD` rename, `fmtDate`/`fmtDateTime` in Asia/Amman
(`08e2b69`); operations-guide lesson 04 re-walked (`6870dcf`); refactor candidates C11
(`b0f9985`), C10b (`6d17871`), C12 + the CONVENTIONS §6 and stale-comment drift (`3c6caac`),
C10a `useFlash()` (`474f276`).

---

## High

- **P11 reopen note is accepted and discarded — Topic 2 item 6** — *bug, blocked on a product decision*.
  `POST …/reopen` (`periods.service.ts`, `close/support.ts` `writePeriodAudit()`) accepts
  `note` and never reads it; the operator's explanation is lost from the audit trail. The fix
  direction is owner question 2 of Topic 2 — **persist the note (a column on
  `accounting_period` or the audit row) or remove the field from the UI and contract** — and
  was deliberately not guessed. Everything else Topic 2 listed as a bug is fixed.

## Medium

- **Reason/reason-code policy — Topic 2 of the decision report** — *product decision*.
  The nine UI/server disagreements are closed (eight fixed, one above). What remains is the
  explicit per-action policy (`reason_code_required` / `note_policy` / `persist_note`) with
  the server as authority: owner questions 1 (is `requires_note` a universal server rule —
  enforced today in workflow reject, period close and T08 only), 3 (T07 defer still
  preselects the first code), 4 (E05's acknowledgement is UI-only), 5 (P04 approve's canned
  reason in the audit). Risk now medium — no post-click 422s, no silent code, audits carry
  the code.

- **Frozen-August screens — the one open question left from Topic 3** — *product decision*.
  T01, T04, T13, T14, A17, B03 default to `SEED_PERIOD` (August 2026, renamed from
  `CURRENT_PERIOD` so nothing reads it as "now"), and P04, T02, T03, T06, T08, T09, R11 carry
  fixed dates. Are they intentionally frozen demo defaults or should they open on
  `currentPeriod()` like the financial screens now do? Rename done; defaults untouched until
  the owner answers.

- **Status vocabulary — Topic 1 of the decision report** — *bug + product decision*.
  One genuine ambiguity (S01 collapses `requested` into `under_review`'s wording); the rest
  is duplicate/divergent operator wording and tones across pages for the same contract type
  (`UserStatus`, `AdvanceStatus`, `PayslipStatus`, `AttendanceType` tones, `TransitionDayRule`,
  `AccountingPeriodStatus`). Risk: medium — no calculation/authorisation reads these labels.
  5 owner questions; even the S01 fix needs owner question 2 answered (which word).

- **`EnvelopeFooter` (P02/P03) duplicates `DataTable`'s footer with different wording** — *bug*.
  "الإجمالي عن" vs. `RowCount`'s "محسوب عن" for the same concept. Not covered by the decision
  report — a small fix once someone picks the canonical wording (a wording decision, so not
  guessed).

- **Human document numbers for name-less entities — left open by the human-names programme** —
  *product decision*. Since 2026-09-20 (`issues/names`, inventory
  `2026-09-20-human-names-inventory.md`, projected fields `…-human-names-api-fields.md`) no
  screen shows a raw id or enum code as its primary text: names are projected server-side for
  person/user references, catalogue ids resolve in the browser (`app/src/api/name-resolvers.ts`,
  `<Name>`), every enum has an exhaustive `*_LABEL_AR` map in contracts, and notifications
  snapshot names. What remains is the owner's call: invoices, credit notes, settlements,
  payslips, transfers, flip events and import batches have NO business number, so they render as
  a «person · period» / «scope · pattern · date» summary with the opaque id as a trailing hint
  where the summary is not unique. Decide whether these get a dedicated human document number
  (a new column + sequence each), and whether A16 tag memberships of contracts/records need a
  subject projection (`#35`). Also open: month names (`MONTHS_AR`) instead of `2026-04` inside
  those summaries (`#87`, `#91`) — a consistency choice, not a defect.

## Low

- **`api/src` (NestJS) not yet passed over for AI-readability** — *technical debt*. Candidates
  noted, not sized: `classification/runner.ts` (2,236 lines), `ingestion/import.service.ts`
  (2,202), `sync.service.ts` (1,736). Explicitly deferred to a later pass by the readability
  hand-off; needs its own discovery + sizing before any lane touches the engine.

---

## Execution rule

Work from **High → Medium → Low**. For each issue, inspect the referenced decision/hand-off
document before changing code. Do not guess unresolved product questions. Implement only
issues whose policy is already decided (a "bug" whose fix direction is itself an owner
question stays open), run the relevant typecheck/tests/lint after each logical change, and
update `REMAINING_ISSUES.md` as items are resolved — remove finished issues, keep the open
questions they leave behind.
