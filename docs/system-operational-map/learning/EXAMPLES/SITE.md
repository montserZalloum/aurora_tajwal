# Site, department, and roster setup

- Site: Training Operations Site (`TRAIN-SITE-001`), under `TRAIN-CLIENT-001`.
- Department: «قسم العمليات التدريبية» (`TRAIN-DEPT-001`).
- Job: «حداد», grade «أساسي» (`TRAIN-G1`). Both the job and grade label follow the source training case; the grade code is anonymized.
- Shift types: `TRAIN-SHIFT-12` = 06:00–18:00 (12 hours); `TRAIN-SHIFT-6` = 06:00–12:00 (6 hours). The 12-hour window and the six-hour duration are copied from the training case. The six-hour clock window is a documented teaching assumption.
- Cycle: `TRAIN-CYCLE-B1`, 14 days: 6-hour day, six 12-hour days, 6-hour day, six rest days.
- Pattern: `TRAIN-ROSTER-B1-2026-07`, generated for 2026-07-01 to 2026-07-31 using cycle anchor 2026-06-28. It contains 19 rostered workdays and 204 required hours.
- Punch-source devices: `TRAIN-DEV-001` and `TRAIN-DEV-002`, preserving the two-device shape of the source while replacing both serials.
- Operational context: one department and one primary assignment are used for the lesson. Public-holiday calendar applicability is not evidenced for the July source period; do not introduce holiday hours into this case.

The cycle and monthly pattern are related but distinct: a cycle gives the repeating sequence; the dated pattern projects it onto July. See [[R-1 - Shift types]], [[R-2 - Cycle definitions]], [[R-3 - Pattern register]], [[R-7 - Required hours]], [[Shift]], [[Cycle]], and [[Work Pattern]].

Arabic UI route: **الروستر والمطلوب ← تعريف الروستر**; use **أنواع الشفتات**, **تعريفات الدورات**, **سجل الأنماط**, and **عرض المطلوب** for the listed setup and check.
