# QP1-093 — T-6 offers an already-paired OUT on its calendar date

**Severity:** P2 · **Class:** product · **Status:** Open · **Build:** `aca13d96` · **Actor:** U-140 · **Case:** B1 guard (DERIVED)

## Expected and observed

After T-6 repaired QP1-E01's 20 Jun 17:32 → 21 Jun 06:30 pair, both punches had exactly one effective pair. The 21 Jun OUT should no longer appear in the manual-pair candidate dropdown. It did appear and could be selected in the UI when the operator viewed 21 Jun. The same paired punches were absent from the 20 Jun dropdown. The business action refused a second submission before the API call; this test therefore establishes a candidate-list defect, not a duplicate pair or a backend-guard failure.

## Repro and impact

1. Import the two separate DERIVED files in the B1 ledger, then use T-6 to join them with reason RC-13.
2. Open T-6 for QP1-E01 on 21 Jun, choose manual pair, and inspect the OUT dropdown.
3. The already-paired 06:30 OUT is selectable, inviting a repair attempt that should be impossible.

This creates a misleading operator path after a legitimate cross-date repair. No double payment was observed: SQL counted each event in exactly one effective pair.

## Evidence

- `../fix-retest-2/data/B1-guard.json` — same-day versus following-day candidate result.
- `../fix-retest-2/screenshots/b1-t6-following-day-offers-defect-after.png` — selected paired OUT.
- `../fix-retest-2/traces/b1-t6-following-day-offers-defect.zip` — UI repro.
- `../fix-retest-2/data/B1-complete.json` and `../fix-retest-2/sql/1790749622770-rt2-b1-after-repair.txt` — pair and event-use read-back.

## Resolution — QP-1 fix programme, 30 Sep 2026

**FIXED — verified through the UI.** Root cause: T-6's claimed-punch set came from the viewed date's pairs only, so an OUT claimed by the previous entry date's pair looked free (also true for every automatic overnight pair). Fix `409d96a0`: `GET /punches` marks `paired` when any pair claims the row (any entry date, superseded included — 0300's unique indexes span both); T-6 and `t6` actions use it. Specs `punch-day-reads.spec.ts`, `t06.spec.tsx`. Retest R3-093 on `409d96a0`: the repaired 21 Jun OUT, an automatic 5→6 Jul OUT and E04's superseded punches are not offered; an unpaired control is.
