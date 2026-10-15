# Shutdown synthetic punches — 13 April–17 May 2026

Generated for 41 aliases with CLOCKS-DAY. Source durations are synthetic; there is no client device export.

| Shift | Start | End | Break | Nominal | Definition crosses midnight? |
|---|---:|---:|---:|---:|---|
| SHUT-12D | 07:00 | 19:00 | 00:00 | 12 h | No; a punch OUT crosses midnight when its source duration exceeds 17 h. |

Each positive source person-day has one synthetic IN/OUT pair, IN 07:00 on the source date. The shift is a no-break 12 h work pattern; exact OUT is IN plus source hours.

## Roster approach

الدوام is a dead mirror with no reusable roster. FR-ATT-6 holds un-rostered attendance; BR-20 needs the 12 h declared day for classification. Assign SHUT-12D for each positive-work run (52 segments). When a zero-day gap falls between positive runs inside a person's first/last work window, include it in the preceding segment. This schedules 15 zero-hour dates as 12 h shortfalls; there is no reason or leave evidence, so each is in the expected shortfall queue. Dates outside spans remain unscheduled. No rest day is assigned.

The 31 >12 h person-dates are authorized by CONVENTION OT-AUTH. flat_cycle pays every hour at plain rate; OT remains classified. BR-5 entry date is the source date because IN is at 07:00. S237's 24 h day is an over-16 alert but not an over-24 hold. S325's 29.5 h day ends next date at 12:30 and is held by FR-ATT-9 (>24 h); K-105 is N-E synthetic.

No rest-day or PH acceptance and no leave date is inferred. The project applies no PH: 1 May Labour Day is rejected by PD-136 for this daily-wage payroll; 25 May Independence Day and the Prime-Ministry-declared Eid Al-Adha break, 26–30 May, are after the cycle (Jordan PM circular, 2026-04-27).

ADV-AR inputs and P-7 AS entries are itemized in ot-and-acceptances.json. Voucher and aggregate values remain evidence; G-49 was fixed by PD-735/742, so verify one recovery on the latest cycle computation.

Generator self-tests passed: 41 aliases, 1,280 synthetic events; 1,435 full-window person-days and 70 days for S027 (April-only) + S002 (boundary-spanning).
