# Person-day overlap — final implementation

**Status:** PD-661 owner ruling (1 Oct 2026) implemented on branch `issues/person-day-overlap`.

## Behaviour before PD-661 (phase-1 reproduction, base ac9d7b9e)

These figures come from the phase-1 characterisation spec, which the orchestrator re-ran independently. The fixture's pay rate gives 1.0000 per worked hour, and its billing rate is 2.5000 per hour.

| Scenario | Person-day total | Payroll Basic Due | Billing | Queue |
|---|---|---|---|---|
| Partial A 08–16, B 12–20 (12 h real) | 16 h summed (8 h statutory OT) | 8 + 8 = 16.0000 | 16 h = 40.0000 | one `attribution_ambiguous`, `blocks_close=false` |
| Full A = B 08–16 (8 h real) | 16 h summed (8 h statutory OT) | 16.0000 | 40.0000 | same |
| Adjacent A 08–12, B 12–16 | 8 h | 8.0000 | 20.0000 | none |

- **Resolution did not repair anything.** `assigned_contract` closed the item, and attendance, classifications, payslips, billing lines, invoice, settlement and profitability were byte-identical before and after.
- **Nothing was blocked.** Payroll, billing, invoice issue and close all proceeded with the item open.
- **No threshold alerts in these cases.** Both overlap cases landed at exactly 16 h, so the strict `>16h` check never fired. Longer overlapping shifts would have raised false `>16h`/`>24h` alerts from the summed total.

## Final behaviour

Contract attendance and money remain separate per contract. For fully timed person-days, compliance uses `max(max single-contract payable seconds, max(0, summed_contract_seconds - overlap_seconds))`; interval union is informational. This preserves single-contract and non-overlapping day totals, including rounding, adjustments, grace and out-of-roster withholding. If any contributor has unknown times, the documented day-sum fallback applies, while overlap among known timed contributors still blocks money. Positive overlap is measured at whole-second precision; touching endpoints and sub-second fragments are ignored.

| Scenario | Raw/payable seconds by contract | Buckets by contract | PDC sum / actual / interval union / overlap | Signals and blocker |
|---|---|---|---|---|
| Partial A 08–16, B 12–20 | A 28,800/28,800; B 28,800/28,800 | each: Basic 28,800; OT/rest/holiday 0 | 57,600 / 43,200 / 43,200 / 14,400 | no >16h or >24h; one unresolved item; money gates refuse |
| Full A and B 08–16 | each 28,800/28,800 | each: Basic 28,800; OT/rest/holiday 0 | 57,600 / 28,800 / 28,800 / 28,800 | no threshold signal; one unresolved item; gates refuse |
| Adjacent A 08–12, B 12–16 | each 14,400/14,400 | each: Basic 14,400; other buckets 0 | 28,800 / 28,800 / 28,800 / 0 | no item; gates succeed |
| Separate shifts A 08–12, B 16–20 | each 14,400/14,400 | each: Basic 14,400; other buckets 0 | 28,800 / 28,800 / 28,800 / 0 | no item; gates succeed |
| Threshold control: both 08–21 | each 46,800/46,800 | each: Basic 28,800 + unauthorised OT 18,000 | 93,600 / 46,800 / 46,800 / 46,800 | actual is 13h, so no >16h/>24h; one item blocks money |
| Cross-midnight A D 22–D+1 06, B D+1 05–13 | each date's record remains 28,800/28,800 | each: Basic 28,800 | 28,800 / 28,800 / 28,800 / 0 on each entry-date PDC; 3,600 cross-date overlap | one blocker on each participating entry date; both date scopes refuse |

The table values, contract buckets, boundary behavior, PDC fields and queue outcomes are asserted in `api/test/gates/p4/person-day-overlap.spec.ts:215-377,451-543`. Mixed timed/unknown days keep `day_sum_only` and the summed compliance total, but known timed contributors' positive overlap still opens the blocker (`:663-716`). Exact payroll and billing values after repair are also asserted (`:1019-1152`): repairing A to 08–12 and keeping B 12–20 produces Basic Due 4.0000 + 8.0000 = **12.0000**, billing quantities 14,400 s / 10.0000 and 28,800 s / 20.0000, invoice 30.0000, settlement 12.0000, and profitability revenue/cost/margin 30.0000 / 12.0000 / 18.0000.

## Root cause

The source path is device `punch_event` → `punch_pair` intervals → per-contract `attendance_record` → payable seconds → per-record `day_classification` → `person_day_classification` → T-4 person-month → payroll/billing → invoice → settlement/profitability. Device import and pairing are in `api/src/operations/attendance/ingestion/import.service.ts:449-464` and `api/src/operations/attendance/pairing.service.ts:234-251`; attendance attribution and payable writes are in `api/src/operations/attendance/records/record-upsert.ts:67-102` and `payable.service.ts:314-362`. Payroll and billing continue consuming contract rows (`api/src/money/payroll/run/inputs.ts:868-905`; `api/src/money/billing/classification/writer.ts:143-162`, `billing-face.ts:29-69`). Invoice issue, settlement and profitability use those outputs (`api/src/money/billing/invoices/service.ts`; `api/src/money/disbursement/settlement.service.ts:130-148`; `api/src/money/billing/profitability/service.ts:1004-1030,1324-1351`).

Before repair, `api/src/operations/classification/person-day.ts:519-528` summed each contract's `actual_seconds`; `:583-588` reduced each contract/day's pairs to `MIN(in_at)`/`MAX(out_at)`, losing pair identity and gaps. `api/src/operations/attendance/cross-contract-overlap-live.ts:82-181` is now the single live interval source used by resolve, classification, evidence refresh and gates; it reads current attendance plus completed punch pairs or manual from-to values, independent of `day_classification`, over the anchor interval window and adjacent dates. Pair union/overlap arithmetic is in `api/src/operations/attendance/cross-contract-overlap.ts:66-120,131-211`. `computeGroup` preserves clean payable totals with the contract-sum minus physical-overlap formula and per-contract floor, uses day-sum fallback for unknown times, stores union as informational, and keeps the 0401 statutory Basic+OT identity (`person-day.ts:760-821`). The runner input hash includes each current pair interval (`api/src/operations/classification/input-hash.ts:39,101-104`), so interval-only repairs reclassify.

## Existing product semantics

Before PD-661 the handling was undefined in money paths, although FR-EMP-2 and validation rule 2 say same-person simultaneous attendance across contracts is rejected (`docs/requirements.md:108,357-359`). FR-EMP-16 and PRD §5.4.4 retain per-contract pay/billing; PRD §5.4.5 specifies the unknown-time day-sum fallback (`docs/requirements.md:111`; `docs/PRD.md:1591-1610`). T-4 shows contract rows grouped by person (`docs/screens.md:103`) without defining overlap disposition.

**Adopted choice: C — block until repaired.** Money stays per contract after repair; neither compliance-only de-duplication (A) nor system-selected contract deductions (B) is adopted. PD-661 is binding in `docs/phases/DECISIONS.md`.

## Review-queue behaviour

The classifier writes one idempotent `cross_contract_overlap` item per person-day, with live contribution/contract/record IDs, intervals, sum, overlap, and union evidence (`person-day.ts:1150-1249`). The separate kind avoids phase-3 `attribution_ambiguous` items. Reclassification upserts changed live evidence and audits it (`person-day.ts:1190-1249`); gates join the subject directly to live attendance/contracts instead of classification rows or stale evidence IDs (`api/src/money/cross-contract-overlap-gate.ts:37-67`).

`resolve` rereads live pair/manual intervals without requiring a `day_classification` row: a remaining overlap returns 409; after a repair, `corrected` records the live no-overlap result in audit (`api/src/operations/attendance/queues/queue.service.ts:260-365`). Open-month reclassification refreshes evidence or auto-resolves only after that same live check. Neither path changes punches, assigns hours, or chooses a contract. Migration 1140 converts unresolved legacy person-day `attribution_ambiguous` items without phase-3 candidate evidence only when their contributing department-months are open/reopened; it audits in place, skips duplicate dedicated items, and leaves proposed/closed and resolved history untouched (`api/db/migrations/1140_person_day_overlap.sql:72-136`).

Payroll start gates matching live contracts/dates (`api/src/money/payroll/run/service.ts:656-671`); billing and invoice issue gate matching live source records (`api/src/money/billing/run/service.ts:2079-2090`; `api/src/money/billing/invoices/service.ts:1946-1958`); propose-close/close gate every participating department (`api/src/money/payroll/close/periods.service.ts:80-96,134-137,202-205`). These gates only consider person-days in open/reopened periods; a frozen proposed/closed history item does not block billing or invoice forever (`api/src/money/cross-contract-overlap-gate.ts:15-38`). P-1 batches department-month lookup and skips frozen months (`api/src/money/payroll/close/matrix.query.ts:203-219`). Close support resolves a real `payroll_accountant` role and Arabic label (`api/src/money/payroll/close/support.ts:357-375`). An open-period item is repair-only, blocks close and has no override (`periods.service.ts:528-570`). Phase-3 candidate attribution in both `candidate_contract_ids` and seeded `candidate_contracts` shapes remains assigned-contract resolvable and does not block money (`api/test/gates/p3/queue-repair-facts.spec.ts:375-455`; `app/test/pages/t07.spec.tsx:941-986`).

## Downstream (money) risk

Without the blocker, duplicate per-contract payable/classification rows can increase Basic Due, authorised or unauthorised OT, rest/holiday amounts when present in contract buckets, and billing quantities. The overlap spec proves the duplicate paths are blocked and verifies the exact repaired Basic Due and billing values above. It also verifies the downstream repaired invoice, settlement, and profitability totals. Settlement and profitability have no separate new gate; they consume payroll and invoice snapshots. Clean adjacent and separate-shift controls preserve their prior per-contract amounts. Closed historical snapshots remain untouched.

## Recommended fix

Implemented: dedicated queue kind; one live overlap check; open-period subject-based gates for payroll, billing, invoice issue and close; exact pair/manual interval retention; stored contract sum/union/overlap values; audited live resolve and reclassification; merge reclassification through the standard classifier/queue writer; P-1/T-4/T-7/P-02/B-01 updates. Migration 1140 adds PDC columns, backfills the prior sum, bumps classifier version to 2, and converts eligible mutable legacy queue items (`api/db/migrations/1140_person_day_overlap.sql`). The unshipped 1141 was removed; 1140 has not shipped outside this branch, and the lane DB was freshly cloned after the fold. No per-contract pricing formula changed.

PD-631 freeze behavior is unchanged. Proposed months remain frozen until withdrawn; closed months receive no retroactive blocker or reclassification. Billing and invoice gates ignore an overlap item whose subject is frozen, while payroll/classification keep the proposed/closed snapshot unchanged. Cross-midnight classification blocks each mutable participating date but does not mutate a proposed/closed neighbor (`person-day.ts:181-240,709-749`; overlap spec `:674-748`). The pre-bump closed-month test verifies the PDC and historical queue row remain byte-identical after the classifier freshness sweep and attempted reclassification (`person-day-overlap.spec.ts:1649-1716`). The classifier freeze set is person-day-wide: if any contract contributing to that person's date belongs to a proposed/closed department-month, the combined PDC is frozen because it is a single shared row for those contracts (`person-day.ts:709-734`).

On a mixed-department date, the live overlap check still runs despite that shared PDC freeze. It opens or refreshes the item only when an overlapping contributor on that entry date belongs to an open/reopened period; the old PDC row remains byte-identical. The other department's proposed/closed contract stays excluded from its gates (`person-day-overlap.spec.ts`, test “opens a blocker for the mutable department…”).

## Owner decision required?

**No.** Owner ruling “Block until repaired” is recorded as PD-661.

## Files changed

- Migration: `api/db/migrations/1140_person_day_overlap.sql` (storage, classifier freshness bump, and mutable legacy conversion in one unshipped migration; no 1141).
- Classifier and queue: `api/src/operations/attendance/cross-contract-overlap.ts`, `api/src/operations/classification/person-day.ts`, `api/src/operations/classification/day.query.ts`, `api/src/operations/classification/runner.ts`, `api/src/operations/classification/input-hash.ts`, `api/src/operations/attendance/queues/queue.service.ts`, `api/src/operations/attendance/queues/queue-support.ts`, `api/src/operations/attendance/cleaning/review-queue-writer.ts`.
- Merge, money gates and close matrix: `api/src/kernel/identity/merge/movers.ts`; `api/src/money/cross-contract-overlap-gate.ts`; payroll, billing, invoice and close services under `api/src/money/`.
- Contracts and fixtures: `packages/contracts/src/attendance/`, `packages/contracts/src/classification/`, `packages/contracts/src/errors.ts`, queue seed/rule files, and API P3/P4 fixtures/specs.
- UI: T-4/T-7/P-02/B-01 components, `app/src/api/queues.ts`, `app/src/testids.ts`, and their touched app specs.
- Documentation: `docs/phases/DECISIONS.md`, `docs/requirements.md`, `docs/PRD.md`, this audit.

## Tests

Regression coverage and red proof against the reviewed pre-fix behavior:

- **H1/H2** — `person-day-overlap.spec.ts:607-748,1030-1156`. The D+2 edge case and A/B→C replacement now go through real payroll, billing and close gates before replacement classification. The old classified-row/window reader saw only A, auto-resolved the subject or used B's frozen evidence; those assertions would fail with no 409 or missing C in live details. The B→C case also asserts A's three gates and C billing/close before its record is classified.
- **H3/M6** — `classification-movers.spec.ts:374-603`. The same-day merge starts with no overlap queue item and asserts the classifier-created row has SLA, due date, close blocking and a create audit. The old direct insert path would leave the SLA/audit fields empty. The cross-midnight merge asserts both dates, overlap evidence and reconciled >16h alerts; the old mover did not reclassify the neighbor date.
- **H4** — `person-day-overlap.spec.ts:1157-1366`. Three contracts across two departments assert both close refusals and both P-1 rows. The old matrix trusted missing SLA `by_kind` entries and did not project the unconditional gate.
- **H5/L8** — `person-day-overlap.spec.ts:749-840`; `queue-repair-facts.spec.ts:369-455`; `t07.spec.tsx:941-986`. The legacy shape without candidates is refused, 1140 converts only mutable legacy rows, and the real seeded `candidate_contracts` phase-3 shape remains assignable and has human labels in T-7. The prior 1140 had no in-place converter; the previous guard also treated seeded candidates as legacy.
- **M1/M7** — `person-day-overlap.spec.ts:408-470`. Single-contract rounding/withholding stays the classified amount; when one of two 18 h overlapping contracts is withheld to zero, the old union-only total became zero and suppressed the >16 h signal, while the new assertion requires the 18 h single-contract floor.
- **M2/M3** — `person-day-overlap.spec.ts:470-670`. Date-local detection missed the cross-midnight pair and the D+2 window edge; assertions require both participating dates to block real payroll/billing/close. The injected persistence failure would have escaped the old payroll catch instead of preserving the 409.
- **M4** — `person-day-overlap.spec.ts:841-895` asserts that overlap between known timed contributors still blocks when another contributor forces `day_sum_only`. This policy was already honored by the reviewed implementation, so it has no honest red-before-fix run; the owner ruling confirms the existing detector behavior is correct.
- **M5** — `b01.spec.tsx:327-370`, `p02-classification-refusal.spec.tsx:159-198`, `t04-split.spec.tsx:375-414`, and `t07.spec.tsx:911-984` assert named contract/person/date details without IDs, T-4 overlap-only HH:MM values and blocker copy, and the T-7 repair/recheck path. The old renderers exposed IDs or lacked the overlap summary.
- **L3** — `person-day-overlap.spec.ts:383-406` proves detection does not open an item when whole-second stored overlap is zero.
- **Round 3 HIGH 1** — `person-day-overlap.spec.ts:896-1029`, test “opens a blocker for the mutable department while leaving a mixed-department frozen person-day byte-identical.” The red run reached the new assertion with **0 items instead of 1**. The reviewed pre-fix path filtered the frozen person-day out before calling the live checker; it also superseded the frozen PDC during reclassification.
- **Round 3 test gaps 2–3** — the B→C replacement test now exercises A payroll/billing/close after replacement and C billing/close before R_C classification. The successful phase-3 attribution test now uses the seed's `candidate_contracts` evidence shape; both passed with the round-2 backend.
- **Round 3 HIGH 4** — `t04-split.spec.tsx:406-415` combines 4:00 same-date and 1:00 cross-date overlap. Its red run showed **1:00** where the new total assertion expected **5:00**; the old renderer displayed only the cross-date portion.

Commands and outcomes:

- Focused API: `pnpm -C api exec vitest run test/gates/p4/person-day-overlap.spec.ts test/gates/p4/classification-movers.spec.ts test/gates/p3/queue-repair-facts.spec.ts` — **3 files, 45 tests passed**.
- Broad API list `/private/tmp/claude-501/-Users-montaser-projects-corex-customers-tajwal/c000ff07-93f4-4070-8e80-f6586809ab03/scratchpad/overlap/specs.txt`, from `api/` after stripping `api/` — **170 files; 166 passed, 4 failed; 1,495 passed, 10 failed, 11 skipped, 1 todo**. All ten failures match the supplied main baseline group: mismatch/roster detector specs, M3's five-second fixture under load (**5.36 s**), and date-dependent R2-001 on 1 Oct. No overlap-related spec failed.
- App: `pnpm -C app exec vitest run` on B-01, P-02 classification refusal, T-4*, T-7* and P-1* relevant page specs — **11 files, 86 tests passed**. `pnpm -C app typecheck` passed.
- Contracts: `pnpm -C packages/contracts test` — **13 files, 322 tests passed**. Root `pnpm exec tsc -b` passed.
- API `pnpm -C api exec tsc --noEmit --pretty false` reports only the three known main-branch errors: `grid.service.ts:349` and `m6-external-reverification-lapse.spec.ts:97,107`.

Round 3 focused rerun (no 170-file suite, per request): API `person-day-overlap`, `classification-movers`, `queue-repair-facts`, and `person-day-layer` — **4 files, 55 tests passed**. App `t04-split` and `t04-coverage` — **2 files, 17 tests passed**. App typecheck and root `pnpm exec tsc -b` passed.

## Remaining limitations

- **L3, precision:** interval intersection is exact to whole seconds. Sub-second intersections are ignored consistently in both detection and `overlap_seconds`.
- **L4, open pairs:** a current pair without OUT remains `times_unknown` and is omitted from interval arithmetic; the documented day-sum fallback applies. Completed pairs on the same record can still establish a known overlap.

> Superseded by PD-673 (2 Oct 2026): an attendance segment is always complete `[in_at, out_at)`, so no open segment exists and no `times_unknown = true` is written after cut-over; the day-sum fallback survives for legacy pre-cut-over rows only.
- **L5, legal entities:** overlap between contracts in different legal entities is not detected or blocked.
- **L6, race:** money gates and queue/classification writes do not share a cross-process lock/transaction. A repair or new overlap can race with a gate read; the current caller-specific scope locks are not common to both paths.
- **L10, freeze scope:** the classifier freezes the person's shared PDC when any attendance contract contributing to that date is in a proposed/closed department-month; the row is global across those contracts, so it cannot be rewritten for only one department. Live detection still opens a blocker for mutable participating contracts without changing that PDC.
- **Downstream snapshots:** settlement and profitability consume existing payroll/invoice snapshots and have no standalone overlap gate. Closed months and already-issued historical snapshots are not retroactively altered. L1's original 16 h/8 h OT fixture is restored with a separate two-contract overlap day; L2's queue-kind availability docstring is current.
