# Corpus reconciliation — 07/jpmc-shadeeh

Run: `01M2RC3KXCB0JA8N2TTPN9ZZRJ` · report rows: 51 (INV-9)
Input truth: no source evidence — computation only

## Bucket counts

- (a) documented overrides: 10
- (b) expected deltas: 24
- (c) accepted differences: 17
- (d) defects: 0

## (d) defects

none — bucket (d) is empty

## (a) overrides by class

- احمد حسن موسى العلي BL: -50
- احمد سالم عوض القطاونه BL: -50
- احمد غنيمه السيد احمد AV: -0.0027272727273
- اكرم خليل الطوره BI: 97
- اكرم خليل الطوره BL: -175
- بشار ياسر ابراهيم الجيزاوي BL: -100
- خميس ممدوح عبدالسميع عبدالعزيز BM: -200
- عبدالله حمد سالم المراعيه BL: -70
- علاء جاد الرب محمد عبدالرزاق BM: -200
- مهند احمد محمد الوحواح BL: -50

## (b) figures derived

- احمد حسن موسى العلي BU → 30.73 (explained by BL, INCOME_TAX; residual 0.004185)
- احمد سالم عوض القطاونه BU → 50 (explained by BL; residual 0)
- row 1: احمد غنيمه السيد احمد AN → -97
- احمد غنيمه السيد احمد BJ → -0.0027272727273 (explained by AV; residual 0)
- اكرم خليل الطوره BJ → 97 (explained by BI; residual 0)
- اكرم خليل الطوره BU → 272 (explained by BI, BL; residual 0)
- بشار ياسر ابراهيم الجيزاوي BU → 100 (explained by BL; residual 0)
- خالد ابراهيم مصطفى الداوديه BJ → 22.5821356033453 (explained by AV; residual -0.00012246117082451612)
- خالد ابراهيم مصطفى الداوديه BU → 16.1 (explained by AV, INCOME_TAX; residual 0.00369693548387548388)
- خالد عبدالعزيز الجنيدي BU → -51.45 (explained by INCOME_TAX; residual -0.00128333333333333334)
- خميس ممدوح عبدالسميع عبدالعزيز BU → 158.62 (explained by BM, INCOME_TAX; residual -0.00568333333333333334)
- رأفت خليل موسى الطراونه BJ → 9.678201911589 (explained by AV; residual -0.00018518518522258064)
- رأفت خليل موسى الطراونه BU → 9.68 (explained by AV; residual 0.00161290322577741936)
- طايل عواد سالم الدليمان الهقيش BJ → 55.91434164222873 (explained by AV; residual -0.00017448680355387096)
- طايل عواد سالم الدليمان الهقيش BU → 25.92 (explained by AV, BK; residual 0.00548387096771612904)
- عبدالله حمد سالم المراعيه BU → 70 (explained by BL; residual 0)
- علاء جاد الرب محمد عبدالرزاق BU → 200 (explained by BM; residual 0)
- عمر محمد كمال المدادحة BJ → 12.90315806451616 (explained by AV; residual -0.00006774193548387096)
- عمر محمد كمال المدادحة BU → 12.91 (explained by AV; residual 0.00677419354835612904)
- قصي جمال محمد الشوامره BJ → -6.4515818181817 (explained by AV; residual -0.00013020527846129032)
- قصي جمال محمد الشوامره BU → -11.92 (explained by AV, INCOME_TAX; residual -0.00668338709676129032)
- مهند احمد محمد الوحواح BU → 50 (explained by BL; residual 0)
- نديم نسيم جريان العبادي BJ → 45.1612223416965 (explained by AV; residual -0.00014862604541838709)
- نديم نسيم جريان العبادي BU → 45.16 (explained by AV; residual -0.00137096774191838709)

## (c) accepted differences

- احمد حسن موسى العلي BJ: -0.0000741935484 (display precision — |Δ| < 0.0009, the cell's INV-6 scale)
- احمد سالم عوض القطاونه BJ: -0.0000806451613 (display precision — |Δ| < 0.0006, the cell's INV-6 scale)
- احمد غنيمه السيد احمد AM: 110.44 — SALARY!AV31 = =(20/11)*AK31 with AK31 = SUM(F31:AJ31) = 345, a hand-written personal agreement of 20 JOD per 11-hour day (627.2727 JOD); the spec daily rule is (AM/8) × 14 = 248/8 × 14 = 434.00, so the applied override converts money→hours at 14/8 and the basic line reads 358.44 h against the file's 248. File rule, not an engine defect (report §[5]).
- خالد ابراهيم مصطفى الداوديه AV: 22.58225806451612451612 — SALARY!AV = (C ÷ 248) × (AM + AP), where AP = Friday!AU is the hand weekly Friday ratio; spec §2.5 prices the rest entitlement with the weighted gap model Σworked ÷ Σavailable, so the monthly basic differs on the rows whose hand Friday sheet departs from the pattern. File rule, not an engine defect (report §[5]).
- خالد عبدالعزيز الجنيدي BJ: -0.0000129032259 (display precision — |Δ| < 0.0009, the cell's INV-6 scale)
- خميس ممدوح عبدالسميع عبدالعزيز BJ: -0.0000225806451 (display precision — |Δ| < 0.0009, the cell's INV-6 scale)
- رأفت خليل موسى الطراونه AV: 9.67838709677422258064 — SALARY!AV = (C ÷ 248) × (AM + AP), where AP = Friday!AU is the hand weekly Friday ratio; spec §2.5 prices the rest entitlement with the weighted gap model Σworked ÷ Σavailable, so the monthly basic differs on the rows whose hand Friday sheet departs from the pattern. File rule, not an engine defect (report §[5]).
- طايل عواد سالم الدليمان الهقيش AV: 55.91451612903228387096 — SALARY!AV = (C ÷ 248) × (AM + AP), where AP = Friday!AU is the hand weekly Friday ratio; spec §2.5 prices the rest entitlement with the weighted gap model Σworked ÷ Σavailable, so the monthly basic differs on the rows whose hand Friday sheet departs from the pattern. File rule, not an engine defect (report §[5]).
- طايل عواد سالم الدليمان الهقيش BK: 30 — SALARY!BK's SS formula =(IF(COUNT(F:AJ)>16, C×7.5%, 0)) was deleted by hand on this row (report §[3] «محذوفة»): the file deducts no SS. The engine prices full salary × 7.5 %; the difference is the deleted-row rule, not an engine defect.
- عمر محمد كمال المدادحة AV: 12.90322580645164387096 — SALARY!AV = (C ÷ 248) × (AM + AP), where AP = Friday!AU is the hand weekly Friday ratio; spec §2.5 prices the rest entitlement with the weighted gap model Σworked ÷ Σavailable, so the monthly basic differs on the rows whose hand Friday sheet departs from the pattern. File rule, not an engine defect (report §[5]).
- قصي جمال محمد الشوامره AV: -6.45145161290323870968 — SALARY!AV = (C ÷ 248) × (AM + AP), where AP = Friday!AU is the hand weekly Friday ratio; spec §2.5 prices the rest entitlement with the weighted gap model Σworked ÷ Σavailable, so the monthly basic differs on the rows whose hand Friday sheet departs from the pattern. File rule, not an engine defect (report §[5]).
- نديم نسيم جريان العبادي AV: 45.16137096774191838709 — SALARY!AV = (C ÷ 248) × (AM + AP), where AP = Friday!AU is the hand weekly Friday ratio; spec §2.5 prices the rest entitlement with the weighted gap model Σworked ÷ Σavailable, so the monthly basic differs on the rows whose hand Friday sheet departs from the pattern. File rule, not an engine defect (report §[5]).
- احمد حسن موسى العلي INCOME_TAX: 19.274185 — the engine's statutory income-tax line (DD-5); the workbook carries no income-tax column — an engine deduction the file lacks (ruling 3). The net attributes through it
- خالد ابراهيم مصطفى الداوديه INCOME_TAX: 6.485955 — the engine's statutory income-tax line (DD-5); the workbook carries no income-tax column — an engine deduction the file lacks (ruling 3). The net attributes through it
- خالد عبدالعزيز الجنيدي INCOME_TAX: 51.44871666666666666666 — the engine's statutory income-tax line (DD-5); the workbook carries no income-tax column — an engine deduction the file lacks (ruling 3). The net attributes through it
- خميس ممدوح عبدالسميع عبدالعزيز INCOME_TAX: 41.37431666666666666666 — the engine's statutory income-tax line (DD-5); the workbook carries no income-tax column — an engine deduction the file lacks (ruling 3). The net attributes through it
- قصي جمال محمد الشوامره INCOME_TAX: 5.461865 — the engine's statutory income-tax line (DD-5); the workbook carries no income-tax column — an engine deduction the file lacks (ruling 3). The net attributes through it

## Exceptions (PD-401 item 5)

- applied: 24
- accepted (خاصة / declared_region): 44
- unmatched (no line introduced): 6
- errors: 1
- unmatched: BL29 احمد حسن موسى العلي BL — no advance_repayment line for احمد حسن موسى العلي (money cell) — not overridden
- unmatched: BL30 احمد سالم عوض القطاونه BL — no advance_repayment line for احمد سالم عوض القطاونه (money cell) — not overridden
- unmatched: BL32 اكرم خليل الطوره BL — no advance_repayment line for اكرم خليل الطوره (money cell) — not overridden
- unmatched: BL33 بشار ياسر ابراهيم الجيزاوي BL — no advance_repayment line for بشار ياسر ابراهيم الجيزاوي (money cell) — not overridden
- unmatched: BL42 عبدالله حمد سالم المراعيه BL — no advance_repayment line for عبدالله حمد سالم المراعيه (money cell) — not overridden
- unmatched: BL53 مهند احمد محمد الوحواح BL — no advance_repayment line for مهند احمد محمد الوحواح (money cell) — not overridden
- error: BI32 اكرم خليل الطوره BI — RangeError: Hours.fromDecimalHours: "16.57142857142857142857142857142857142858" is not a whole number of seconds

## Line collection

- lines collected: 464
- notes: none

## Input notes

- leave ledgers recorded (not seeded as requests): 1
- channels mapped to cash (name not known): البنك الإسلامي الاردني, بنك, محفظة, بنك, بنك, بنك, محفظة, محفظة, بنك, محفظة, محفظة, محفظة, بنك, بنك, محفظة, بنك, محفظة, بنك, بنك, محفظة, محفظة, محفظة, محفظة, بنك, محفظة
