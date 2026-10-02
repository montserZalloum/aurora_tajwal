# QP1-092 — T-6 offers no way to manually pair an overnight IN with its next-day OUT, and no way to unpair an automatic pair

**Severity:** P2 (a genuinely broken overnight shift could not be repaired in T-6) · **Status:** Open — needs a targeted repro · **Class:** uncertain (UI limitation observed; no real broken-overnight case in the data to prove the pay impact)
**Found:** QP-1 Lane B QB51/QB62 (29 Sep, build `e4e84ab0`), DB `tajwal_qa_att_r01`, actor U-140.

## Observed
- T-6 shows punches for one person and one date. An overnight IN (17 Jul 17:40) and its OUT (18 Jul 06:36) are never offered together, so `repairPair` has no selectable pair across the date boundary.
- An automatic pair (e.g. E04 22 Jul roster-window pair) has no unpair control, so an operator cannot re-pair a wrongly automatic pairing.

## Orchestrator note on the example used
The lane's candidate (E06 rows 378/376) is the second half of a double-punch (two INs and two OUTs 4 minutes apart); the spec correctly pairs one and flags the extras, and pairing the extras would pay the same shift twice. So this is NOT an underpayment in the data — the finding is the UI limitation for overnight repairs in general.

## Expected
Phase-3 spec §§2.5–2.6 / FR-ATT-14 describe manual pairing of unmatched punches; night shifts cross midnight on every day for several cohorts (E01 has 14 overnight pairs). T-6 should let an authorised operator pair an unmatched IN with a real OUT on the following date (and undo an automatic pair with a reason).

## Next step
Reproduce with a real orphan overnight pair (e.g. from another Transaction export or a DERIVED case that removes one automatic pairing) before fixing.

## Resolution — QP-1 fix programme, 30 Sep 2026

**RESOLVED (PD-622).** Investigation (`tajwal-qa-work/lanes-qp1fix/f092/INVESTIGATION.md`): (A) overnight cross-date pairing is a genuine T-6 gap — spec §2.5/§2.6 (repair = manual pair with a reason; entry day = the IN's date; pairs span midnight) — the API already accepted it, T-6 loaded one date. Fixed `da41c4ee`: T-6 offers the next date's unpaired OUTs within 20 h. (B) undoing an automatic pair has a supported path, not a missing control: T-1's from-to correction inserts a manual replacement and supersedes the pair (PD-256, 0930), punches preserved — no document requires a stand-alone unpair. The retest found that path blocked for overnight pairs (QP1-094, fixed) and a candidate leak (QP1-093, fixed). UI retests: R2 B1 cross-date repair PASS (46,680 s, entry = IN date, both T-7 items resolved, each punch in one pair); R3-094 undo PASS. Current-main observation R1 confirmed the gap before the fix.
