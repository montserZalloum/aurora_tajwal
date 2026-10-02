# QP1-094 — T-1 from-to correction rejects its own automatic overnight pair

**Severity:** P2 · **Class:** product · **Status:** Open · **Build:** `aca13d96` · **Actor:** U-140 · **Case:** B2 (real automatic pair)

## Expected and observed

QP1-E04's automatic 25→26 Jul pair is 06:06→00:19, 65,580 device seconds. T-1 accepted entry of a reasoned from-to correction to 06:30→00:30 next day (64,800 seconds), but its PUT returned HTTP 409 `AttendanceOverlap`: “the entered interval overlaps another contract record for this person.” The visible editor displayed the corresponding overlap refusal. No manual replacement or supersession was made. The device pair and both punches remain intact, and T-1/T-4/P-4 still show the original day and pay. July P-2 audit rerun was halted by 15 seeded blockers; it did not change this outcome.

## Likely cause and impact

The overlap query in `api/src/operations/attendance/grid/manual-write-rules.ts` excludes the automatic punch pair only if `writing.punch_pair_id = pp.id` (lines 239–246). The tested attendance record has `punch_pair_id = NULL`; the read-back found this on all 82 cohort automatic records. Thus the original pair appears to overlap its own correction. This is an inference from the SQL and code; the API refusal and unchanged rows are observed facts.

The supported PD-256/migration-0930 replacement path is blocked for this automatic overnight pair. An operator cannot correct a wrong automatic pair using T-1, leaving payable and classification unchanged.

## Evidence

- `../fix-retest-2/data/B2-progress.json` — independent expected interval, before slip, 409 code.
- `../fix-retest-2/data/B2-refusal-readback.json` and `../fix-retest-2/sql/1790750537930-rt2-b2-refusal.txt` — original effective pair, null link, punches, and unchanged classification.
- `../fix-retest-2/screenshots/b2-t1-overnight-correction-after.png` and `../fix-retest-2/traces/b2-t1-overnight-correction.zip` — clean UI repro.
- `../fix-retest-2/screenshots/B2-T6-after-refusal.png`, `../fix-retest-2/screenshots/B2-T4-after-refusal.png`, `../fix-retest-2/screenshots/b2-p4-after-refusal.png` — downstream read-back.

## Resolution — QP-1 fix programme, 30 Sep 2026

**FIXED — verified through the UI.** Root cause: `manual-write-rules.ts` excluded the day's own pair only via `attendance_record.punch_pair_id`, which automatic records leave NULL → 409 against itself. Fix `409d96a0`: the overlap check ignores exactly the pairs the correction supersedes (person + contract + entry date); other days/contracts/records still overlap. Spec `manual-write-rules.spec.ts` (3 red before). Retest R3-094 on `409d96a0` (U-140): E04 25→26 Jul corrected to 06:30→00:30 — manual 64,800 s pair, device pair superseded, punches kept, 43,200 basic + 21,600 OT, July P-4 OT −900 s only.
