---
type: cohort
id: phosphate-2026-07
client: شركة مناجم الفوسفات الأردنية
month: 2026-07
employees_in_source: 40
cases: "[[CASES]]"
inventory: "[[inventory-summary]]"
batches: ["[[BATCH-1]]"]
updated: 2026-10-01
---

# Cohort: Phosphate, July 2026

Real names, exactly as the files write them (fresh DB, no anonymisation). IBAN/SWIFT are deliberately not stored.

## Sources (authority)

| File | Role | Verified by |
|---|---|---|
| `docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx` | client payroll: hours, pay, leave, advances (sheets SALARY, الدوام, Annual, Sick, السلف, نقدي, بنك, Roster) | `verification-scripts/07/phosphate/` — 15,485 cells, exit 0 |
| `docs/files-sent-from-them/Transaction_July_2026.xlsx` | BioTime punch export 2026-07-01 → 08-01, 37 people, 1,560 punches | `verification-scripts/07/transaction-fingerprint/` — 34 Phosphate rows matched, 99.6 % presence agreement |

Regenerate the inventory: `python docs/self-learning/tools/build_phosphate_inventory.py` (needs a venv with openpyxl + pyyaml). It fails unless all 40 rows reproduce the verified report.

## Facts from the source (use verbatim)

| Item | Value | Where |
|---|---|---|
| Company | شركة مناجم الفوسفات الأردنية | SALARY!BW27:BW66 (same in all rows) |
| Department column | الفوسفات- الشيدية | SALARY!AS27:AS66 (same in all rows) |
| Pay systems | شفتات 32 · يوميات 7 · شهري 1 | SALARY!AU |
| Devices | `BRMC225360022` = Restaurant · `BRMC220860113` = Karaj | Transaction export, column «Serial Number» / «Device Name» |
| Device-side departments | قسم الحداين[2], قسم الميكانيك[1], قسم السواقين[4], … | Transaction export employee headers |
| Month calendar | 31 days; monthly divisor 248; leave divisor 240 | verified report header |

**Not in any source:** client code, English client name, hire dates / contract start dates, shift clock times, national IDs. Anything entered for these is a learner convention and is recorded as such in [[ENTITIES]].

## Patterns (July hours per day, from SALARY rows 4–16)

| Code | Name in sheet | July required | Shape (derived from the July row + punches) |
|---|---|---:|---|
| B1 | صباحي ثابت | 204 h / 19 days | 14-day day-crew cycle: `6(12–18) · 12×6 · 6(06–12) · rest×6`; block starts 12 Jul and 26 Jul (and 28 Jun) |
| B2 | مسائي ثابت | 204 h / 17 days | 14-day night-crew cycle: `12×7 nights (18–06) · rest×7`; blocks start 28 Jun, 12 Jul, 26 Jul |
| B3 | صباحي متقلب | 204 h / 18 days | 28-day rotation: day block `6 · 12×6 · 6` (12–19 Jul) · rest×6 · night block `12×7` (26 Jul → 1 Aug; also 28 Jun → 4 Jul) · rest×7 |
| B4 | مسائي متقلب | 204 h / 18 days | same as B3, shifted by 14 days |
| A1 | صباحي ثابت (A) | 168 h / 16 days | like B1, block starts 5 Jul and 19 Jul |
| A2 | مسائي ثابت (A) | 168 h / 14 days | like B2, nights 5–11 and 19–25 Jul |
| A3 / A4 | مسائي/صباحي متقلب (A) | 168 h / 15 days | A-crew rotations |
| M | شهري | 208 h / 26 days | 8 h, Fridays off |
| T | مقطوع | 324 h / 27 days | 12 h daily 1–27 Jul |
| MM | مقطوع 2 | 248 h / 31 days | 8 h every day |
| KK | ناجح | 264 h / 22 days | 12 h blocks of 7 / 9 / 6 days |
| F | طاعي | 228 h / 20 days | 6 + 12 h blocks |

**Shift windows** come from punches, not from the sheet: day crews arrive 05:20–06:15 and leave 17:50–18:50; night crews arrive 17:05–18:10 and leave 06:00–06:45. On a 6-hour handover day the first day of a block is worked 12:00–18:00 and the last day 06:00–12:00 (e.g. R28 5 Jul 05:21–12:52, 12 Jul 09:31–18:36; R64 12 Jul 05:30–12:00). Treat these windows as **derived** (Q-03).

## Fresh-DB facts (read-only SELECT on `tajwal_fresh`, 2026-10-01)

- Empty: clients, sites, departments, job titles, grades, shift types, cycles, patterns, devices, people, leave types, holidays, income-tax brackets.
- Seeded: legal entity `TAJWAL`; 4 draft site profiles including **PHOSPHATE «الفوسفات — شفتات»**; system rule set v1 (active); 14 reason codes.
- The PHOSPHATE profile sets rest-day ×1.25, OT ×1.25 with **OT authorisation required**, SS 7.5 % of full salary at ≥ 8 days, quarter-hour rounding per day. The system default (rule set v1) uses rest-day ×1.5 and SS on the registered wage at ≥ 16 days. Which profile the site uses therefore changes pay.
- `income_tax` applies with an empty bracket table → the payroll outcome is unknown until the run (Q-04).
- Accounts: U-152 مدير النظام (super_admin), U-140 مدير المشروع, U-133 الموارد البشرية, U-121 مشرف الموقع, U-112 رئيس القسم, U-104 محاسب رواتب, U-171 ممثل العميل (external); **U-160 مدير الموقع is suspended**.
- Stack: API :3200 / app :5273 (`.data/fresh.sh start|stop|status`). Never reseed or reset this DB.
