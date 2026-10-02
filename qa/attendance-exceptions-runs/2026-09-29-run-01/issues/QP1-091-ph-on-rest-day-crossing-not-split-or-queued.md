# QP1-091 — a night shift that starts on a recognised holiday falling on a roster rest day is not split at midnight and raises no midnight/PH choice

**Severity:** P2 (latent pricing error; no money difference under the current configuration) · **Status:** Open — needs an owner/spec ruling · **Class:** uncertain (spec gap with a product consequence)
**Found:** QP-1 Lane B, orchestrator review (29 Sep, build `e4e84ab0`), DB `tajwal_qa_att_r01`, case QP1-D-MIDNIGHT-PH-REST (DERIVED: real E01 rows 799/798, dates only shifted to 17→18 Jun 2026).

## Observed
E01's roster day 17 Jun is a rest day (A2 pattern); 17 Jun is a confirmed, CL-02-recognised public holiday (roster kind stays `rest`, the PH-on-OFF behaviour). The shift 17 Jun 17:21 → 18 Jun 06:31 (payable 47,700 s) is classified entirely as `rest_day_seconds = 47700`, `holiday_seconds = 0`, `midnight_split_applied = false`; no `midnight_ph_choice` item is opened (`data/QB31-PH-phantom-scan.json`).

## Why it matters
- PRD §5.4.3: «The system detects each crossing touching a holiday, queues it (`midnight_ph_choice`) … the case is still surfaced for confirmation even when the default applies.» This crossing touches a recognised PH and was not surfaced.
- Phase-4 spec §2.3 applies the second pass when «one side of local midnight is a recognised PH for this contract», but defines only the `roster_kind = public_holiday` (crossing out) and work-day-crossing-in branches; a rest-cover entry day that is itself the PH is unspecified (PD-349 covers PH converted from a WORK day only).
- Pay is correct today only because `rest_day_multiplier` = `ph_multiplier` = 1.50 in this configuration. Wherever they differ (Run 01 observed a rest ×1.25 baseline for shifts), the 6.65 h physically inside the holiday would be priced at the rest rate, and no one is asked.

## Expected (pending ruling)
Either (a) the in-PH segment of a rest-day crossing is holiday work (physical-segment rule, as PD-349 does for the crossing-out case) and the item is queued, or (b) an explicit ruling that rest-day status wins over a recognised PH for worked hours, recorded as a PD and reflected in the PRD wording. No change should be made before the ruling.

## Evidence
`data/QB31-PH-phantom-scan.json` (row QP1-E01 2026-06-17), `coverage-inputs.md` row QP1-D-MIDNIGHT-PH-REST, scenario-matrix.md.

## Resolution — QP-1 fix programme, 30 Sep 2026

**FIXED (PD-621, owner ruling 30 Sep) — verified through the UI.** Root cause: the midnight second pass returned early for a `rest` entry cover, and a PH on a rest day keeps its rest cover, so nothing split or queued. Fix `1a41d658`: the runner reads the confirmed, client-recognised holiday on rest sides; in-PH seconds move rest → holiday (no stacking), the other segment keeps its classification, `midnight_ph_choice` opens in both orientations; holiday confirm/archive/(un)recognition reclassify the holiday date and the preceding entry date. Specs `api/test/gates/p4/ph-rest-midnight.spec.ts` (rest ×1.25 ≠ PH ×2.00) and `ph-rest-holiday-triggers.spec.ts` (6 red before, green after). UI retest R2 A1/A2 on `aca13d96`: E01 17→18 Jun rest 23,760 + PH 23,940, split, one choice decided in T-7; the into-PH orientation rest 21,540 + PH 23,460; no phantom PH hours. P-4 total 90.2655 vs 90.2656 = two INV-6 line truncations (QP1-095 withdrawn).
