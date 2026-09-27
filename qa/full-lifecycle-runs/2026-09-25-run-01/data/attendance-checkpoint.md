# Attendance checkpoint AC-1 — 2026-07

Run stopped here. No P-2 screen, payroll run, close proposal, or close approval was opened.

## Evidence and method

- Expected attendance is the unchanged baseline ledger in [`expected-values.md`](expected-values.md); values follow BR-1 / BR-4 / BR-5 / BR-5a and M4/M5 rules. The seed calendar contains no July 2026 holiday; the customer's authoritative calendar remains unconfirmed.
- Observed values come from the reloaded T-1 monthly grid and T-4 employee-month screens, plus the guarded read-only SELECT report in [`B11-readonly-verification.json`](B11-readonly-verification.json). T4 displays one decimal place; exact hours below are the DB's integer seconds divided by 3,600. UI screenshots are cited per alias.
- The month-summary match/mismatch counts below cover ten rows: rostered days, roster hours, المطلوب, worked days, actual hours, basic, OT, rest-day, holiday and absences. Discrepant daily buckets are listed separately and are not included in those counts. Lateness remains UNVERIFIED because the clock windows are QA-derived assumptions.
- The QA DB recorded `legal_entity.ot_authorization_gate_from = 2026-01-01`; `ot_authorization.mode=required`. No source authorization was entered. The app's July classification completed for 67 records with zero halted and opened 45 items.
- T1's classification-coverage callout did not render after reload. T1 still showed the QA-PHX July grid; T4 rendered the classification summaries. The DB request/run state is `complete`, with 67 coverage rows.
- All 45 T7 items were still open: 23 `midnight_ph_choice` (`blocks_close=false`) and 22 `unauthorised_overtime` (`blocks_close=true`). No OT authorization, OT disposition, or midnight choice was submitted. E03's four out-of-roster days were separately accepted through T-2 with source support.

## QA-E01

Evidence: [T1 after reload](../screenshots/B11-T1-AC1-after-reload.png), [T4 after reload](../screenshots/B11-T4-QA-E01-after-reload.png), [T6 crossing detail](../screenshots/B09-T6-QA-E01.png), [T7 queue actions](../screenshots/B09-T7-unauthorised-OT-actions.png), [guarded SELECT](B11-readonly-verification.json).

| Measure | Expected | Observed (UI; exact SELECT) | Verdict |
|---|---:|---:|---|
| Rostered days / roster hours | 14 / 168.0000 h | 14 / 168.0000 h | MATCH |
| المطلوب | 168.0000 h | 168.0000 h | MATCH |
| Worked days | 14 | 14; T4 shows 14 present, 0 absent | MATCH |
| Actual hours | 179.2500 h | 179.2 h; 179.2500 h | MATCH |
| Basic hours | 168.0000 h | 89.8 h; 89.8167 h | MISMATCH — classification |
| OT hours (unauthorized) | 11.2500 h | 0 h; 0.0000 h | MISMATCH — classification |
| Rest-day hours | 0.0000 h | 0 h; 0.0000 h | MATCH |
| Holiday hours | 0.0000 h | 89.4 h; 89.4333 h | MISMATCH — classification |
| Absence days | 0 | 0 | MATCH |
| Month-summary count | 7 MATCH / 3 MISMATCH | Basic, OT and holiday differ | — |
| Lateness | UNVERIFIED | T4 shows 0 days / 0 minutes | UNVERIFIED — scheduled clock start is assumed |
| Midnight entry-day attribution | 14 crossings retained on their entry dates under BR-5 | 14 crossings; `entry_date` remains the IN date; split marked `overtime_first` | MATCH for date attribution; MISMATCH for BR-5a eligibility |
| Open T7 items | Leave unsupported decisions open | 14 midnight-choice open; 0 unauthorized-OT open | Midnight-choice items are a mismatch to the no-July-PH rule; absence of OT items follows the same bucket error |
| Duplicate QA-E01 row | Only the approved alternative should receive attendance | Original rank 1: 0 contracts / badges / attendance; alternative rank 2: 14 attendance records | MATCH; no attendance on the original |

### Daily classification differences

Each line is `actual / basic / OT / rest / holiday` in decimal hours. All 14 actual totals match the oracle; only the buckets differ. DB codes are `roster_day_kind=work`, `midnight_split_applied=true`, `midnight_split_source=overtime_first`, although neither the entry nor next date is a recognized July public holiday in the QA calendar.

| Date | Expected | Observed | Verdict / suspected layer |
|---|---|---|---|
| 2026-07-05 | 12.7500 / 12.0000 / 0.7500 / 0 / 0 | 12.7500 / 6.2500 / 0 / 0 / 6.5000 | MISMATCH — classification |
| 2026-07-06 | 12.7500 / 12.0000 / 0.7500 / 0 / 0 | 12.7500 / 6.4167 / 0 / 0 / 6.3333 | MISMATCH — classification |
| 2026-07-07 | 13.2500 / 12.0000 / 1.2500 / 0 / 0 | 13.2500 / 6.7333 / 0 / 0 / 6.5167 | MISMATCH — classification |
| 2026-07-08 | 12.5000 / 12.0000 / 0.5000 / 0 / 0 | 12.5000 / 5.9833 / 0 / 0 / 6.5167 | MISMATCH — classification |
| 2026-07-09 | 13.0000 / 12.0000 / 1.0000 / 0 / 0 | 13.0000 / 6.5000 / 0 / 0 / 6.5000 | MISMATCH — classification |
| 2026-07-10 | 13.0000 / 12.0000 / 1.0000 / 0 / 0 | 13.0000 / 6.4833 / 0 / 0 / 6.5167 | MISMATCH — classification |
| 2026-07-11 | 12.5000 / 12.0000 / 0.5000 / 0 / 0 | 12.5000 / 6.5500 / 0 / 0 / 5.9500 | MISMATCH — classification |
| 2026-07-19 | 12.2500 / 12.0000 / 0.2500 / 0 / 0 | 12.2500 / 5.8833 / 0 / 0 / 6.3667 | MISMATCH — classification |
| 2026-07-20 | 12.7500 / 12.0000 / 0.7500 / 0 / 0 | 12.7500 / 6.3000 / 0 / 0 / 6.4500 | MISMATCH — classification |
| 2026-07-21 | 13.2500 / 12.0000 / 1.2500 / 0 / 0 | 13.2500 / 6.6667 / 0 / 0 / 6.5833 | MISMATCH — classification |
| 2026-07-22 | 12.7500 / 12.0000 / 0.7500 / 0 / 0 | 12.7500 / 6.2667 / 0 / 0 / 6.4833 | MISMATCH — classification |
| 2026-07-23 | 13.2500 / 12.0000 / 1.2500 / 0 / 0 | 13.2500 / 6.7833 / 0 / 0 / 6.4667 | MISMATCH — classification |
| 2026-07-24 | 12.5000 / 12.0000 / 0.5000 / 0 / 0 | 12.5000 / 6.2167 / 0 / 0 / 6.2833 | MISMATCH — classification |
| 2026-07-25 | 12.7500 / 12.0000 / 0.7500 / 0 / 0 | 12.7500 / 6.7833 / 0 / 0 / 5.9667 | MISMATCH — classification |

## QA-E02

Evidence: [T1 after reload](../screenshots/B11-T1-AC1-after-reload.png), [T4 after reload](../screenshots/B11-T4-QA-E02-after-reload.png), [T6 July 15 punch detail](../screenshots/B09-T6-QA-E02.png), [guarded SELECT](B11-readonly-verification.json).

| Measure | Expected | Observed (UI; exact SELECT) | Verdict |
|---|---:|---:|---|
| Rostered days / roster hours | 18 / 204.0000 h | 18 / 204.0000 h | MATCH |
| المطلوب | 204.0000 h | 204.0000 h | MATCH |
| Worked days | 17 | 17; T4 shows 17 present, 1 absent | MATCH |
| Actual hours | 204.2500 h | 204.2 h; 204.2500 h | MATCH |
| Basic hours | 191.2500 h | 152.9 h; 152.9667 h | MISMATCH — classification |
| OT hours (unauthorized) | 13.0000 h | 6.2 h; 6.2500 h | MISMATCH — classification |
| Rest-day hours | 0.0000 h | 0 h; 0.0000 h | MATCH |
| Holiday hours | 0.0000 h | 45 h; 45.0333 h | MISMATCH — classification |
| Absence | 1 day, 2026-07-29 | 1 day, 2026-07-29; T4 labels it غياب and DB has a work roster day with no attendance record | MATCH |
| Month-summary count | 7 MATCH / 3 MISMATCH | Basic, OT and holiday differ | — |
| Lateness | UNVERIFIED | T4 shows 1 day / 41 minutes | UNVERIFIED — scheduled clock start is assumed |
| Midnight entry-day attribution | 7 night crossings remain on entry dates under BR-5 | 7 crossings retained on IN dates; all 7 split as `overtime_first` | MATCH for date attribution; MISMATCH for BR-5a eligibility |
| Punch anomaly | Source row 1024 is an orphan OUT; the 17:21 IN pairs with 06:24 OUT on the next morning, attributed to July 15 | T6 shows one unmatched OUT and pair `2026-07-15 17:21` → `2026-07-16 06:24`; no repair action | MATCH; orphan remains preserved |
| Open T7 items | Unauthorized OT remains undecided; no authorization evidence | 7 midnight-choice and 9 unauthorized-OT items open | Open items preserved |

### Daily classification differences

All seven dates are `roster_day_kind=work`, with actual hours matching. The next date is not a recognized July public holiday in the QA calendar, but the product applies a midnight split and opens a choice item.

| Date | Expected | Observed | Verdict / suspected layer |
|---|---|---|---|
| 2026-07-12 | 12.7500 / 12.0000 / 0.7500 / 0 / 0 | 12.7500 / 6.2333 / 0 / 0 / 6.5167 | MISMATCH — classification |
| 2026-07-13 | 12.7500 / 12.0000 / 0.7500 / 0 / 0 | 12.7500 / 6.4167 / 0 / 0 / 6.3333 | MISMATCH — classification |
| 2026-07-14 | 13.2500 / 12.0000 / 1.2500 / 0 / 0 | 13.2500 / 6.6667 / 0 / 0 / 6.5833 | MISMATCH — classification |
| 2026-07-15 | 13.0000 / 12.0000 / 1.0000 / 0 / 0 | 13.0000 / 6.6000 / 0 / 0 / 6.4000 | MISMATCH — classification |
| 2026-07-16 | 13.0000 / 12.0000 / 1.0000 / 0 / 0 | 13.0000 / 6.6167 / 0 / 0 / 6.3833 | MISMATCH — classification |
| 2026-07-17 | 12.7500 / 12.0000 / 0.7500 / 0 / 0 | 12.7500 / 6.3667 / 0 / 0 / 6.3833 | MISMATCH — classification |
| 2026-07-18 | 13.2500 / 12.0000 / 1.2500 / 0 / 0 | 13.2500 / 6.8167 / 0 / 0 / 6.4333 | MISMATCH — classification |

## QA-E03

Evidence: [T1 after reload](../screenshots/B11-T1-AC1-after-reload.png), [T4 after reload](../screenshots/B11-T4-QA-E03-after-reload.png), [T6 July 25 pair](../screenshots/B09-T6-QA-E03.png), [T2 accepted out-of-roster days](../screenshots/B09-T2-E03-out-of-roster-after-reload.png), [guarded SELECT](B11-readonly-verification.json).

| Measure | Expected | Observed (UI; exact SELECT) | Verdict |
|---|---:|---:|---|
| Rostered days / roster hours | 16 / 168.0000 h | 16 / 168.0000 h | MATCH |
| المطلوب | 168.0000 h | 168.0000 h | MATCH |
| Worked days | 20 including 4 accepted out-of-roster dates | 20 total; T4 shows 16 rostered present plus the 4 accepted out-of-roster dates | MATCH |
| Actual hours | 235.5000 h | 235.5 h; 235.5000 h | MATCH |
| Basic hours | 167.2500 h | 167.2 h; 167.2500 h | MATCH |
| OT hours (unauthorized) | 19.7500 h | 19.4 h; 19.4167 h | MISMATCH — classification |
| Rest-day hours | 48.5000 h | 48.5 h; 48.5000 h | MATCH |
| Holiday hours | 0.0000 h | 0.3 h; 0.3333 h | MISMATCH — classification |
| Absence days | 0 | 0 | MATCH |
| Month-summary count | 8 MATCH / 2 MISMATCH | OT and holiday differ | — |
| Lateness | UNVERIFIED | T4 shows 2 days / 1 h 15 min | UNVERIFIED — scheduled clock start is assumed |
| Out-of-roster acceptance | Accept July 13, 14, 27, 28 only with supervisor acceptance; source sheet supports 48 rest h | T-2 accepted the dates from `Transaction_July_2026.xlsx`, sheet `20260804`, source row pairs 1067–1068, 1065–1066, 1047–1048 and 1045–1046; `الدوام` row 16 supports 48.0000 h. UI/DB show 12.2500, 12.2500, 12.2500 and 11.7500 rest h (48.5000 total) | MATCH; customer-sheet 48.0000 h differs by the disclosed daily rounding |
| Midnight entry-day attribution | July 25 interval stays on July 25 under BR-5 | 06:10 July 25 → 00:20 July 26 remains entered July 25; split source `overtime_first` | MATCH for date attribution; MISMATCH for BR-5a eligibility |
| Open T7 items | Leave unsupported OT/midnight decisions open | 1 midnight-choice and 7 unauthorized-OT items open | Open items preserved |
| QA-E03 duplicate isolation | Earliest-created rank 1 is canonical; later records receive no attendance | Rank 1 has 20 attendance records; ranks 2 and 3 each have 0 contracts, badges and attendance | MATCH; two extras are harness-caused pollution |

### Daily classification difference

| Date | Expected | Observed | Verdict / suspected layer |
|---|---|---|---|
| 2026-07-25 | 18.2500 / 12.0000 / 6.2500 / 0 / 0 | 18.2500 / 12.0000 / 5.9167 / 0 / 0.3333 | MISMATCH — classification; the 00:20 next-day tail was treated as holiday although no July holiday is recognized |

## QA-E04

Evidence: [T1 after reload](../screenshots/B11-T1-AC1-after-reload.png), [T4 after reload](../screenshots/B11-T4-QA-E04-after-reload.png), [T6 July 22 roster-assisted pair](../screenshots/B09-T6-QA-E04.png), [guarded SELECT](B11-readonly-verification.json).

| Measure | Expected | Observed (UI; exact SELECT) | Verdict |
|---|---:|---:|---|
| Rostered days / roster hours | 16 / 168.0000 h | 16 / 168.0000 h | MATCH |
| المطلوب | 168.0000 h | 168.0000 h | MATCH |
| Worked days | Kept-only 15; roster-assisted variant 16 | 16; T4 shows 16 present | MATCH to roster-assisted variant; differs from kept-only baseline |
| Actual hours | Kept-only 170.0000 h; roster-assisted variant 182.0000 h | 182 h; 182.0000 h | MATCH to roster-assisted variant; differs from kept-only baseline |
| Basic hours | Kept-only 155.2500 h; roster-assisted variant 167.2500 h | 167.2 h; 167.2500 h | MATCH to roster-assisted variant; differs from kept-only baseline |
| OT hours (unauthorized) | 14.7500 h under either attendance reading | 14.4 h; 14.4333 h | MISMATCH — classification |
| Rest-day hours | 0.0000 h | 0 h; 0.0000 h | MATCH |
| Holiday hours | 0.0000 h | 0.3 h; 0.3167 h | MISMATCH — classification |
| Absence days | 0 | 0 | MATCH |
| Month-summary count | 8 MATCH / 2 MISMATCH using roster-assisted attendance | OT and holiday differ | — |
| Lateness | UNVERIFIED | T4 shows 2 days / 1 h 21 min | UNVERIFIED — scheduled clock start is assumed |
| July 22, kept-only baseline | Noise-pair cleaning leaves the 06:10 IN unmatched; 0 payable hours for that date | 12.0000 h classified basic | MISMATCH vs baseline; suspected layer: QA-derived roster-window assumption |
| July 22, roster-assisted variant | If 06:00–18:00 QA-derived window is accepted, pair 06:10 IN + 18:07 OUT = 43,020 seconds, rounded to 12.00 h | T6 says `roster_window` / `roster_assisted`; DB has 12.0000 h on entry date | MATCH to M4-R-D6 / PD-342 variant; this is what the product did |
| July 25 midnight attribution | 18.2500 h remains on July 25 under BR-5 | 06:06 July 25 → 00:19 July 26 remains entered July 25; split source `overtime_first` | MATCH for date attribution; MISMATCH for BR-5a eligibility |
| Open T7 items | Leave unsupported OT/midnight decisions open | 1 midnight-choice and 6 unauthorized-OT items open | Open items preserved |

### Daily classification difference

| Date | Expected | Observed | Verdict / suspected layer |
|---|---|---|---|
| 2026-07-25 | 18.2500 / 12.0000 / 6.2500 / 0 / 0 | 18.2500 / 12.0000 / 5.9333 / 0 / 0.3167 | MISMATCH — classification; the 00:19 next-day tail was treated as holiday although no July holiday is recognized |

## Cross-alias exceptions and checkpoint verdict

- The 23 open midnight-choice items are exactly E01 July 5–11 and 19–25; E02 July 12–18; E03 July 25; and E04 July 25. No July public holiday is present in the QA seed. Their `midnight_split_applied=true` / `overtime_first` DB values are inconsistent with BR-5a's recognized-public-holiday condition (requirements §4.4 BR-5a; PRD §5.4.3; M5-R-C2/C3). This is reproduced in [`E2E-004.md`](../issues/E2E-004.md).
- The 22 unauthorized-OT items remain open and block close under the observed seed rule (`blocks_close=true`). No T-7 action was taken. The 23 midnight-choice items report `blocks_close=false` in this QA seed, although their bucket error affects payroll inputs.
- Classification coverage is complete; this is separate from the incorrect second-pass bucket assignments. The missing T1 callout did not mean the request stalled.
- The system preserved BR-5 entry-date attribution for every crossing observed. The source rows themselves were not repaired. E02 July 15 keeps the orphan OUT unpaired while the later 06:24 OUT closes the July 15 entry-date pair. E04 July 22 is the observed roster-assisted M4-R-D6 reading, not the kept-only baseline.
- [`observed-attendance.json`](observed-attendance.json) now has the flat alias-to-hours shape consumed by `oracle.py`; `per_day` and classified `per_month` are present for each alias. The corpus-venv second pass completed for all aliases; see [`observed-attendance-priced.json`](observed-attendance-priced.json).
