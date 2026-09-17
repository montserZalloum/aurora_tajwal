# Corpus reconciliation — 07/tadamon

Run: `01M2RC41AE7MBQKHTSGHM57Y3S` · report rows: 13 (INV-9)
Input truth: template-generated grid — computation only

## Bucket counts

- (a) documented overrides: 0
- (b) expected deltas: 5
- (c) accepted differences: 7
- (d) defects: 1

## (d) defects

- عودة يوسف الذنيبات AV (basic, money): file 550, system 458.33333333333333333333, delta -91.66666666666666666667

## (a) overrides by class

none

## (b) figures derived

- row 5: اسعد معمر شوقي صالح BI → -25
- row 5: عودة يوسف الذنيبات BI → -91.6667
- row 5: قاسم صالح العر BI → -25
- row 5: محمد على حسن على BI → -87
- row 5: منصور يحيى صالح العبدي BI → -25

## (c) accepted differences

- اسعد معمر شوقي صالح AW: -25 — SALARY!AW = AN (a flat hand-entered premium, `AW28 = =AN28` etc.); the engine's overtime comes from `الدوام`'s Over_1/Over_2 columns, which are 0 on these rows. File rule, not an engine defect (verification-scripts/07/tadamon §2: «لا صلة بين الإضافي المحسوب والإضافي المدفوع»).
- قاسم صالح العر AW: -25 — SALARY!AW = AN (a flat hand-entered premium, `AW28 = =AN28` etc.); the engine's overtime comes from `الدوام`'s Over_1/Over_2 columns, which are 0 on these rows. File rule, not an engine defect (verification-scripts/07/tadamon §2: «لا صلة بين الإضافي المحسوب والإضافي المدفوع»).
- محمد على حسن على AW: -87 — SALARY!AW = AN (a flat hand-entered premium, `AW28 = =AN28` etc.); the engine's overtime comes from `الدوام`'s Over_1/Over_2 columns, which are 0 on these rows. File rule, not an engine defect (verification-scripts/07/tadamon §2: «لا صلة بين الإضافي المحسوب والإضافي المدفوع»).
- منصور يحيى صالح العبدي AW: -25 — SALARY!AW = AN (a flat hand-entered premium, `AW28 = =AN28` etc.); the engine's overtime comes from `الدوام`'s Over_1/Over_2 columns, which are 0 on these rows. File rule, not an engine defect (verification-scripts/07/tadamon §2: «لا صلة بين الإضافي المحسوب والإضافي المدفوع»).
- محمد توفيق سالم السويطي INCOME_TAX: 34.16666666666666666666 — the engine's statutory income-tax line (DD-5); the workbook carries no income-tax column — an engine deduction the file lacks (ruling 3). The net attributes through it
- معتز محمد حسين الكوز INCOME_TAX: 7.5 — the engine's statutory income-tax line (DD-5); the workbook carries no income-tax column — an engine deduction the file lacks (ruling 3). The net attributes through it
- عبد الكريم سلامة مرعي الشلوح INCOME_TAX: 12.5 — the engine's statutory income-tax line (DD-5); the workbook carries no income-tax column — an engine deduction the file lacks (ruling 3). The net attributes through it

## Exceptions (PD-401 item 5)

- applied: 0
- accepted (خاصة / declared_region): 13
- unmatched (no line introduced): 0
- errors: 0

## Line collection

- lines collected: 435
- notes: none

## Input notes

- leave ledgers recorded (not seeded as requests): 72
- channels mapped to cash (name not known): ARAB BANK PLC,  Jordan Ahli Bank PLC, Jordan Islamic Bank, ARAB BANK PLC, Jordan Islamic Bank,  Jordan Kuwait Bank, AL RAJHI BANK, Bank al Etihad, Housing Bank for Trade & Finance,  Bank al Etihad
- seeding note: advance for احمد ناصر عمار على: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for اسعد معمر شوقي صالح: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for جابر عبد الحفيظ عبد القادر: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for جبران ناجي حسين الديفاني: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for جمعه عبدالحميد حسن سالم: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for رجب عبد الحميد سليمان: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for سعد حمد جريذي العمامره: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for سعد يحيى محمد علي: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for عبدالرحمن فايز الطراونة: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for عزمي نزلاوي: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for علي راجح محسن: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for رمضان محمد الكردي: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for عماد رياض يحيى: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for عمار محمد حميد: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for عودة يوسف الذنيبات: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for فايز سلامة على الملطعه: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for قاسم صالح العر: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for قصي محمد عبد الله علي: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for كريم عبد الكريم أبو عرار: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for مبروك علي الفقيه: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for محمد توفيق سالم السويطي: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for محمد سالم خليل جودالحق: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for محمد على حسن على: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for محمد محمود احمد الشلبي: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for منصور يحيى صالح العبدي: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for معتز محمد حسين الكوز: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for نصير حسين هادي: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for أسامة عبدالله القيسي: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for حسام جمال هاشم سليمان: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for احمد حسن حسن خليفه: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for محمد مقبل امين: amount is a formula in the source — not seeded (spec §6.3 rule 1)
- seeding note: advance for صفوان معمر شوقي: amount is a formula in the source — not seeded (spec §6.3 rule 1)
