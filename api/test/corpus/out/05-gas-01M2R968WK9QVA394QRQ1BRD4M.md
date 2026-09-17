# Corpus reconciliation — 05/gas

Run: `01M2R968WK9QVA394QRQ1BRD4M` · report rows: 38 (INV-9)
Input truth: internal secondary sources

## Bucket counts

- (a) documented overrides: 0
- (b) expected deltas: 35
- (c) accepted differences: 1
- (d) defects: 2

## (d) defects

- حمدي ثابت مخمير علي BU (net_payable, money): file 71.48, system 21.48, delta -50
- لؤي بلال محسن ابوقديري BU (net_payable, money): file 53.26, system 96.89, delta 43.63

## (a) overrides by class

none

## (b) figures derived

- row 10: ابراهيم جميل سلامه ابو قديري AX → 16.00262096774193399999
- ابراهيم جميل سلامه ابو قديري BJ → 16.00237994210094 (explained by AX; residual -0.00024102564099399999)
- ابراهيم جميل سلامه ابو قديري BU → 16 (explained by AX; residual -0.00262096774193399999)
- row 10: انس عبدالله سليم المعيش AX → 24.25736662531017292307
- انس عبدالله سليم المعيش BJ → 24.25729483043835 (explained by AX; residual -0.00007179487182292307)
- انس عبدالله سليم المعيش BU → 24.25 (explained by AX; residual -0.00736662531017292307)
- row 10: بلال خالد سوان الزواهره AX → 45.60483870967741599999
- بلال خالد سوان الزواهره BJ → 45.6045831541219 (explained by AX; residual -0.00025555555551599999)
- بلال خالد سوان الزواهره BU → 45.61 (explained by AX; residual 0.00516129032258400001)
- row 10: حمزه حسين عيد الحجايا AX → 23.39879032258064999999
- row 10: حمزه حسين عيد الحجايا AY → 15.92121588089329753846
- حمزه حسين عيد الحجايا BJ → 39.3198421009099 (explained by AX, AY; residual -0.00016410256404753845)
- حمزه حسين عيد الحجايا BU → 39.32 (explained by AX, AY; residual -0.00000620347394753845)
- row 10: شافي محمد كريم الصرايره AX → 54.32043010752687333333
- شافي محمد كريم الصرايره BJ → 54.32037455197133 (explained by AX; residual -0.00005555555554333333)
- شافي محمد كريم الصرايره BU → 54.32 (explained by AX; residual -0.00043010752687333333)
- row 10: صفوان محمود سليمان المجالي AX → 12.41315136476426553846
- صفوان محمود سليمان المجالي BJ → 12.4130488006617 (explained by AX; residual -0.00010256410256553846)
- صفوان محمود سليمان المجالي BU → 12.41 (explained by AX; residual -0.00315136476426553846)
- row 10: عبدالمجيد ماجد بركات المعيش AX → 15.72580645161290399999
- عبدالمجيد ماجد بركات المعيش BJ → 15.725706451612904 (explained by AX; residual -0.00009999999999999999)
- row 4: عبدالمجيد ماجد بركات المعيش BK → 22.5
- عبدالمجيد ماجد بركات المعيش BU → -6.78 (explained by AX, BK; residual -0.00580645161290399999)
- row 10: لؤي بلال محسن ابوقديري AY → 18.70967741935483599999
- لؤي بلال محسن ابوقديري BJ → 18.70949408602151 (explained by AY; residual -0.00018333333332599999)
- row 4: لؤي بلال محسن ابوقديري BK → 21.75
- row 10: نبيل ادغيم سودان الزواهره AX → 44.88276209677418999999
- نبيل ادغيم سودان الزواهره BJ → 44.8826482078853 (explained by AX; residual -0.00011388888888999999)
- نبيل ادغيم سودان الزواهره BU → 44.88 (explained by AX; residual -0.00276209677418999999)
- row 10: يوسف احمد محمد ذهيبات AX → 24.61941687344912538461
- يوسف احمد محمد ذهيبات BJ → 24.61924251447476 (explained by AX; residual -0.00017435897436538461)
- يوسف احمد محمد ذهيبات BU → 24.62 (explained by AX; residual 0.00058312655087461539)
- row 10: يونس صبحي سليمان العصيات AY → 92.69086021505373666666
- يونس صبحي سليمان العصيات BJ → 92.6907241039426 (explained by AY; residual -0.00013611111113666666)
- يونس صبحي سليمان العصيات BU → 92.69 (explained by AY; residual -0.00086021505373666666)

## (c) accepted differences

- صالح مرزوق صالح البزايعه BJ: -0.00014444444445 (display precision — |Δ| < 0.0006, the cell's INV-6 scale)

## Exceptions (PD-401 item 5)

- applied: 8
- accepted (خاصة / declared_region): 1
- unmatched (no line introduced): 2
- errors: 0
- unmatched: BL32 حماده محمد عيسى محمد BL — no advance_repayment line for حماده محمد عيسى محمد (money cell) — not overridden
- unmatched: BL38 عبدالمجيد ماجد بركات المعيش BL — no advance_repayment line for عبدالمجيد ماجد بركات المعيش (money cell) — not overridden

## Line collection

- lines collected: 297
- notes: none

## Input notes

- leave ledgers recorded (not seeded as requests): 1
- channels mapped to cash (name not known): بنك الإسكان للتجارة والتمويل, بنك, بنك, بنك, بنك, بنك, بنك, بنك, بنك, بنك, بنك, البنك الاسلامي الاردني, بنك
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
- seeding note: advance for null: person not seeded
