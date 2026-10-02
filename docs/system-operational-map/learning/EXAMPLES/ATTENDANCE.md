# July attendance examples

The raw punch timestamps are preserved from the single July source dataset after replacing identity, badge and device fields. Planned hours come from `TRAIN-ROSTER-B1-2026-07`. Daily classifications below are training-rule expectations, not a recorded QA result for this employee. Review import order and odd pairs before accepting calculated hours.

| Date | Planned → punches/evidence | Attendance evidence | Classification / note |
|---|---|---|---|
| 2026-07-01 | 12 h → 06:10 IN, 18:10 OUT | 12.00 h paired | Roster day; basic up to 12 h. |
| 2026-07-02 | 12 h → 06:57 IN, 18:40 OUT | 11.00 h in customer daily extract | Roster day; below plan. No late flag is asserted because a source-specific threshold is not established. |
| 2026-07-06 | Rest → 06:09 IN, 18:55 OUT | 11.00 h in customer daily extract | Worked rest day; payable rest hours stay zero until accepted outside roster. |
| 2026-07-08 | Rest → 06:08 IN, 15:03 OUT | 9.00 h in customer daily extract | Worked rest day; same acceptance rule. |
| 2026-07-12 | 6 h → 14:34 IN, 18:46 IN, 18:47 OUT | 4.50 h in customer daily extract; pairing is uncertain | Roster day with an unusual double-IN sequence. Review raw events; do not silently choose a pair. |
| 2026-07-15 | 12 h → 07:02 IN, 18:47 OUT | 16.00 h in customer daily extract | Roster day; 12 h basic plus excess time subject to OT authorization. |
| 2026-07-20 | Rest → 06:14 IN, 18:25 OUT | 12.00 h in customer daily extract | Worked rest day; payable rest hours stay zero until accepted outside roster. |

July's source days include no public holiday. There is therefore no supported public-holiday attendance example in this case. A later lesson on holiday classification must use a verified special case or, as a last resort, a clearly hypothetical scenario. “Late” or “early” is also not asserted from raw clock differences alone: a source-specific threshold and pairing decision are needed.

See [[T-5 - Attendance import]], [[T-6 - Punch inspector]], [[T-1 - Monthly attendance grid]], [[T-7 - Review queue]], [[A-17 - Overtime authorisations]], [[A-8 - Public-holiday calendar]], [[Attendance Pairing]], [[Attendance Record]], and [[Classification]].

Arabic UI route: **الدوام والحضور ← البصمة والتنظيف ← وحدة استيراد البصمة / فاحص البصمات**; review daily classification in **الدوام والحضور ← الكشوف ← شبكة الدوام الشهرية (موظف × يوم)** and disposition in **إجراءات تحت التحقق**. OT authorization is under **الإدارة والإعدادات ← الأجهزة والدوام ← تفويضات العمل الإضافي**.
