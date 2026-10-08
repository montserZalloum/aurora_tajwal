---
type: entity-registry
db: tajwal_fresh
updated: 2026-10-01
---

# What the learner has created in the fresh DB

One row per record the learner saved. Fill it after the learner confirms; when possible confirm with a read-only SELECT on `tajwal_fresh` and set `verified`.
`source` says whether a value is from the client files or a learner **convention** (no source value exists).

| Step | Entity | Code / name | Key values | Source vs convention | Status |
|---|---|---|---|---|---|
| J-01 | Client | PHOSPHATE / شركة مناجم الفوسفات الأردنية | status: نشط | name from SALARY!BW; code PHOSPHATE is convention (learner choice) | created |
| J-02 | Commercial contract | CNT-2026-001 | valid_from: 2026-07-01 | valid_from date is convention (no source date) | created |
| J-06 | Site | PH-001 / الفوسفات — الشيدية | client: PHOSPHATE, profile: system default | name from SALARY!AS; code PH-001 is convention (learner choice); profile decision: Q-06 | created |
| J-06 | Department | الفوسفات | site: PH-001, opened_on: 2026-07-01 | name derived from site; one department for all 40 people (Q-05); date is convention | created |
| J-07 | Shift type | DY / صباحي | window: 06:00–18:00 | derived from punches ([[COHORT]] Q-03); 12 h day crew | created |
| J-07 | Shift type | NG / مسائي | window: 18:00–06:00 (crosses midnight) | derived from punches ([[COHORT]] Q-03); 12 h night crew | created |
| J-07 | Shift type | HM / نصف صباحي | window: 06:00–12:00 | derived from punches ([[COHORT]] Q-03); 6 h handover morning | created |
| J-07 | Shift type | HP / نصف مسائي | window: 12:00–18:00 | derived from punches ([[COHORT]] Q-03); 6 h handover afternoon | created |
| J-08 | Cycles | B1, B2, B3, A1 | lengths 14/14/28/14; anchors 2026-06-28 (A1: 2026-07-05) | derived from SALARY rows 4–16, simulated against July | created |
| J-09 | Patterns | B1, B2, B3, A1 (generated from cycles) | 2026-07-01→2026-07-31, شريحة شهرية; July hours 204/204/204/168 match oracle | generated; range is convention | verified (learner) |
| J-10 | Person | 90000 / عصام احمد سليمان الطحان (R46) | probation, hire 2026-07-01, site PH-001, draft approved | name from SALARY; hire date convention; national_id empty (no source) | verified (SELECT) |
| J-10 | Person | 90001 / عبدالله ضيف الله سعد دويليب (R44) | same | same | verified (SELECT) |
| J-10 | Person | 90002 / فادي موسى محمد الشعيبات (R51) | same | same | verified (SELECT) |
| J-10 | Person | 90003 / هاني ابراهيم محمد الطراونه (R65) | same; single space typed in name (source has double) | same | verified (SELECT) |
| J-23 | Reason code | overtime_authorization / OT-01 / «عمل إضافي مطلوب من العميل» | no flags | convention (no source) | verified (SELECT) |
| J-23 | OT authorisation | عبدالله دويليب, person_period 2026-07-01→31, open ceiling, reason OT-01, document attached | status authorised | conventions (dates, reason) | verified (SELECT) |
| approval chain «اعتماد الفوسفات» | created by learner (SELECT 2026-10-03): client scope, valid_from 2025-10-04, no end; station 1 preparer = رئيس القسم, station 2 hr = الموارد البشرية, both required, single approval | convention (roles chosen by learner, Q-12) |
| advance (J-27) | فادي الشعيبات: requested 1000, issue_date 2026-07-01, first_due 2026-07, count 3, status `requested` (SELECT 2026-10-04) | issue date = convention (source gives month only) |
| contract allowance (J-27) | فادي الشعيبات: personal 50.0000, valid_from 2026-07-01, open-ended (SELECT 2026-10-04) | open end date = convention |
| tax brackets (J-28) | one bracket from 2026-01-01, lower 0, no upper, rate 0, exemption 0, confirmed=false, created via `PUT /tax-brackets` as U-152 by the agent on owner's «1» (no UI exists) | convention: no tax column in the sheet |
