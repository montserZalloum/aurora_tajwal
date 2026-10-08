---
type: corrections
updated: 2026-10-01
---

# Mistakes and corrections

Learner mistakes in the UI and agent mistakes in guidance, newest first. Each line: date · step · what happened · the correction · whether data had to be fixed.

## Agent-side (setup, 2026-10-01)

- Helper lanes misreported the fresh DB (claimed 7 seeded clients and seeded leave types) — both are 0 in `tajwal_fresh`. Rule: check fresh-DB facts with a read-only SELECT, never from seed files.
- Helper lanes misread the SALARY columns (deductions read as allowances, required hours 0). The inventory is now built only by `tools/build_phosphate_inventory.py`, which fails unless every row matches the verified report.
- A batch table had shift-start counts typed by hand that were wrong. Rule: copy counts from `oracle.yaml`, never retype them.
- J-08 cycle segments and anchors were wrong for all four cycles (B3 split its night block into DY 4 + NG 3; A1 used the wrong anchor). Re-derived from `SALARY` rows 4–16 and simulated against every July day: all four now match. Rule: verify any cycle definition by simulating it against the source row before giving the step.
- J-18: I told the learner to pick Restaurant as the source device. T-5's «BioTime export» template stamped that serial on every punch: `punch_event.device_serial` is `BRMC225360022` for all 1,557 rows, while `device_name` keeps Karaj (153) / Restaurant (1,404). Classification: uncertain (product behaviour vs. wrong input choice). Effect: Karaj punches are attributed to the Restaurant device; the file has 156 Karaj rows, 153 stored (3 unaccounted for; not yet investigated).
- J-20 (environment): `tajwal_fresh` was one migration behind the code (`1112_classification_run_failure_record` not applied; the API log showed `column "classification_request_id" does not exist`). The July/August classification requests created by the J-18 import stayed `running` with no run. Applied 1112 with `db:migrate` against `tajwal_fresh` only (additive: 2 columns, an index, 2 checks, a function; no data touched). Classification: environment, not product. The requests are recovered by the stale-running sweep after 30 minutes (started 11:40 UTC → ~12:10 UTC).

- 2026-10-04 (agent): told the learner to tick «ينتهي في اليوم التالي» for the 27 Jul night shift in T-6. Wrong — 06:00 after 17:48 already means next day (flag only for equal clocks). Fixed in JOURNEY J-28 outcome 3.
- 2026-10-04 (agent): said the system pays overtime ×1.5 (Q-06). Wrong for overtime: it is ×1.25 (162.2352 = 28 h × 4.63529 × 1.25); only rest-day work is ×1.5. Both use ÷204 (sheet: ÷248).
