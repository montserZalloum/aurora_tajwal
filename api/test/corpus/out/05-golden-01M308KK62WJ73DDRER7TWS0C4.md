# Corpus reconciliation — 05/golden

Run: `01M308KK62WJ73DDRER7TWS0C4` · report rows: 40 (INV-9)
Input truth: internal secondary sources

## Bucket counts

- (a) documented overrides: 9
- (b) expected deltas: 14
- (b) verified against 0 derived figures
- (c) accepted differences: 17
- (d) defects: 0

## (d) defects

none — bucket (d) is empty

## (a) overrides by class

- ابو بكر علي كمال علي AV: 32.2580645161290632258
- احمد يوسف (محمد رمضان)الجوارنة AP: -80
- صابرين صلاح إبراهيم السودة AP: -80
- طراد ياسين موفق عبد ياسين AP: -80
- محمد حمد مطر السعادنة AP: -80
- محمد رائد ناهض ياسين AP: -80
- محمود خالد محمود النعانعة AP: -80
- يوسف زعل حسين أبو نوير AP: -80
- يوسف زعل حسين أبو نوير AV: -10.75268817204305591398

## (b) figures derived

- ابو بكر علي كمال علي BI → 32.2579387096774 (explained by AV; residual -0.0001258064516632258)
- ابو بكر علي كمال علي BO → 32.2573387096774 (explained by AV; residual -0.0007258064516632258)
- احمد جمال احمد عبدالكريم BI → 6.0321516129032 (explained by AY; residual -0.00010645161292903225)
- احمد جمال احمد عبدالكريم BO → 6.0239516129032 (explained by AY; residual -0.00830645161292903225)
- احمد حمدي عبد السند امين عبد السند BI → 6.0321048387096 (explained by AY; residual -0.00015322580652903225)
- احمد حمدي عبد السند امين عبد السند BO → 6.0231048387096 (explained by AY; residual -0.00915322580652903225)
- احمد يوسف (محمد رمضان)الجوارنة BI → 411.9554 (explained by AW, AY; residual -0.00024516129032258063)
- احمد يوسف (محمد رمضان)الجوارنة BO → 411.95 (explained by AW, AY; residual -0.00564516129032258063)
- محمد إبراهيم عبداللطيف إبراهيم BI → 6.03207392473117 (explained by AY; residual -0.00018413978495903225)
- محمد إبراهيم عبداللطيف إبراهيم BO → 6.03007392473117 (explained by AY; residual -0.00218413978495903225)
- محمد حمد مطر السعادنة BI → 374.9998 (explained by AW; residual -0.00019999999999999999)
- محمد حمد مطر السعادنة BO → 374.99 (explained by AW; residual -0.00999999999999999999)
- يوسف زعل حسين أبو نوير BI → -10.75280483870975 (explained by AV; residual -0.00011666666669408602)
- يوسف زعل حسين أبو نوير BO → -10.75310483870975 (explained by AV; residual -0.00041666666669408602)

## (c) accepted differences

- ابو بكر علي كمال علي AP: -64 — SALARY!AP = Friday!AU = the six weekly Friday slots plus the manual 48 h Eid lump (ابو بكر: 16 + 48 = 64). The workbook marks no public holiday, so the engine's holiday_allowance is 0. This is the Friday-in-Eid rule of expected-delta row 2 read on the basic channel, not an engine defect (report §[9]).
- احمد جمال احمد عبدالكريم AY: 6.03225806451612903225 — SALARY!AY = AQ for a يوميات row: rest-day work paid ONE dinar per hour regardless of the rate (تحقق برمجي §7-ب asks whether this is a contract or a dropped column). requirements.md:180 prices a daily-wage rest hour at the plain personal rate and no template has a flat rest variant; the engine posts rest hours × (salary ÷ 27 ÷ 12). File rule, not an engine defect.
- احمد حمدي عبد السند امين عبد السند AY: 6.03225806451612903225 — SALARY!AY = AQ for a يوميات row: rest-day work paid ONE dinar per hour regardless of the rate (تحقق برمجي §7-ب asks whether this is a contract or a dropped column). requirements.md:180 prices a daily-wage rest hour at the plain personal rate and no template has a flat rest variant; the engine posts rest hours × (salary ÷ 27 ÷ 12). File rule, not an engine defect.
- احمد يوسف (محمد رمضان)الجوارنة AN: 65.5 — deleted formula: SALARY!AN28 reads 0, the ledger's rule value is 65.5 (report §…)
- احمد يوسف (محمد رمضان)الجوارنة AW: 277.31854838709677419354 — deleted formula: SALARY!AW28 reads 0, the ledger's rule value is 277.32 (report §…)
- احمد يوسف (محمد رمضان)الجوارنة AY: 134.63709677419354838709 — deleted formula: SALARY!AY28 reads 0, the ledger's rule value is 134.64 (report §…)
- صابرين صلاح إبراهيم السودة BI: -0.0001 (display precision — |Δ| < 0.0006, the cell's INV-6 scale)
- صابرين صلاح إبراهيم السودة BO: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- طراد ياسين موفق عبد ياسين BI: -0.0002516129031 (display precision — |Δ| < 0.0009, the cell's INV-6 scale)
- طراد ياسين موفق عبد ياسين BO: -0.0064516129031 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد إبراهيم عبداللطيف إبراهيم AY: 6.03225806451612903225 — SALARY!AY = AQ for a يوميات row: rest-day work paid ONE dinar per hour regardless of the rate (تحقق برمجي §7-ب asks whether this is a contract or a dropped column). requirements.md:180 prices a daily-wage rest hour at the plain personal rate and no template has a flat rest variant; the engine posts rest hours × (salary ÷ 27 ÷ 12). File rule, not an engine defect.
- محمد حمد مطر السعادنة AN: 77.5 — deleted formula: SALARY!AN29 reads 0, the ledger's rule value is 77.5 (report §…)
- محمد حمد مطر السعادنة AW: 374.99999999999999999999 — deleted formula: SALARY!AW29 reads 0, the ledger's rule value is 375.00 (report §…)
- محمد رائد ناهض ياسين BI: -0.000116935484 (display precision — |Δ| < 0.0008, the cell's INV-6 scale)
- محمد رائد ناهض ياسين BO: -0.002116935484 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمود خالد محمود النعانعة BI: -0.0001725806452 (display precision — |Δ| < 0.0008, the cell's INV-6 scale)
- محمود خالد محمود النعانعة BO: -0.0040725806452 (display precision — |Δ| < 0.01, the cell's INV-6 scale)

## Exceptions (PD-401 item 5)

- applied: 5
- accepted (خاصة / declared_region): 63
- unmatched (no line introduced): 4
- errors: 0
- unmatched: BJ29 محمد حمد مطر السعادنة BJ — no file value to apply
- unmatched: BJ30 غاصب جمعه عبد الغني العبيديين BJ — no file value to apply
- unmatched: BJ31 محمود جاد اللة بخيت السوالقة BJ — no file value to apply
- unmatched: BJ36 يوسف زعل حسين أبو نوير BJ — no file value to apply

## Line collection

- lines collected: 246
- notes: none

## Input notes

- leave ledgers recorded (not seeded as requests): 28
- channels mapped to cash (name not known): بنك, بنك, بنك, بنك, بنك, بنك, بنك, بنك, بنك, بنك, بنك
