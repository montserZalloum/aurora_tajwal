# Cementra Other — synthetic punches, May 2026

Source: `docs/files-sent-from-them/Cementra Other Salary_5_2026.xlsx`, SALARY rows 28:39 and their `F:AJ` grids. The workbook contains hours, not clock times. All times and badges below are synthetic conventions in Asia/Amman; there is no client device export.

## Shift types the UI lane must create

| Shift code | IN | OUT for nominal 8 h | Break | Contract role | Work Code |
|---|---:|---:|---:|---|---|
| `kk-day-8h` | 08:00 | 16:00 | none / 00:00 | P, single or earlier contract | `CEMO-P` |
| `kk-eve-8h` | 16:00 | 00:00 next date | none / 00:00 | S, concurrent second contract | `CEMO-S` |

These windows are conventions because no start/end/break times exist in the workbook. For every positive contract-day, generate one pair: P starts at 08:00; S starts at 16:00; OUT = IN + that row's hours. Zero-hour cells produce no punches and remain workbook shortfall evidence. Do not invent attendance or clock noise.

## Pattern assignments

| Workbook pattern | Contracts | Work / rest days | Nominal hours | PH handling |
|---|---|---|---:|---|
| `KK` | All 12 P/S contracts for O01–O10 | Every calendar date, including Friday; no weekly rest day | 8 h/day × 31 = 248 h/contract | No PH-marked day; May official holidays remain ordinary pattern days. |

The shift windows split concurrent O02/O04 contracts without overlap. O02 and O04 need contract `device_work_code` values at contract creation: `CEMO-P` on P and `CEMO-S` on S (G-62; the screen does not expose this field). The generator includes the corresponding Work Code in every row; single-contract aliases need no contract-specific device code for disambiguation. Each person uses one badge across contracts, e.g. `CEMO-OTHER-O02` for both O02 rows.

Jordan's May holidays are May 1, May 25 and May 26–30. The KK pattern carries no PH classification or special multiplier under requirements §4.4 and the hand-reviewed corpus. G-64 records a site-calendar overlay issue on daily-wage patterns; keep the overlay off for KK in this oracle so PH classes do not replace ordinary day classes or change the 31-day allowance denominator.

## Extended spans and overtime dates

There are no positive off-pattern work dates: KK schedules every date. All days listed below exceed its nominal 8 h window; preserve the source hours and treat the excess as rostered OT at the same rate ×1.0. These are the only clock spans expected to extend outside the selected 8 h shift window.

| Person / contract / SALARY row | Overtime dates (actual row hours; excess over 8 h) |
|---|---|
| O01 P / 28 | May 4, 13, 31: 16 h each (+8 h) |
| O02 S / 30 | May 23: 10 h (+2 h); May 30: 16 h (+8 h) |
| O05 P / 34 | May 31: 16 h (+8 h) |
| O06 P / 35 | May 1–31: 16 h each (+8 h/day) |
| O10 P / 39 | May 3, 9–12, 16–21, 23–24, 30: 16 h each (+8 h) |

The long O02 S shift on May 30 ends May 31 at 08:00, exactly when its P shift starts; O02's contract segments do not overlap. O04 P ends at 16:00 and S starts at 16:00 every date. The generator checks every interval for overlap and every contract/person day for a span above 24 h.

Positive Friday work is ordinary KK attendance: O03 P May 15 (8 h); both O04 contracts May 1, 8, 15, 22 and 29 (8 h/contract); O06 P on those five dates (16 h each); O08 P May 1 (8 h). There is no Friday multiplier or rest-day pay line.

## Generated files and self-test

- [`CEMENTRA-OTHER-2026-05-SYNTHETIC.xlsx`](CEMENTRA-OTHER-2026-05-SYNTHETIC.xlsx): 10 people, 12 contracts, 478 events / 239 pairs.
- [`CEMENTRA-OTHER-2026-05-SYNTHETIC-2p.xlsx`](CEMENTRA-OTHER-2026-05-SYNTHETIC-2p.xlsx): O02 and O04, 2 people / 4 contracts, 208 events / 104 pairs.
- [`manifest.json`](manifest.json): source, shift windows, alias badges, contract shifts/Work Codes and self-test counts.
- Full self-test: 372 contract-days / 310 person-days; 239 positive contract-days with pairs and 133 zero days without punches; 0 span mismatches, 0 same-person interval overlaps, 0 contract/person days above 24 h.
- Two-person self-test: 124 contract-days / 62 person-days; 104 positive contract-days with pairs and 20 zero days without punches; the same checks pass.

K-101–K-106 remain N-E: these clean synthetic files do not contain missing/reversed pairs, unknown badges, duplicate-device reads, spans over 20 h, or non-quarter-hour times. A clock-dependent difference is `uncertain (synthetic times)`, never a product finding.
