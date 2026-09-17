# Corpus reconciliation — 05/golden

Run: `01M2RMD3HNJZ9RE61B54V04543` · report rows: 44 (INV-9)
Input truth: internal secondary sources

## Bucket counts

- (a) documented overrides: 10
- (b) expected deltas: 13
- (c) accepted differences: 6
- (d) defects: 15

## (d) defects

- احمد يوسف (محمد رمضان)الجوارنة BO (net_payable, money): file 777, system 776.99, delta -0.01
- حسن غريب المطري BO (net_payable, money): file 274.78, system 0.00, delta -274.78
- صابرين صلاح إبراهيم السودة BO (net_payable, money): file 462.5, system 462.49, delta -0.01
- طراد ياسين موفق عبد ياسين BI (gross, money): file 843.2264516129031, system 838.3062, delta -4.9202516129031
- طراد ياسين موفق عبد ياسين BO (net_payable, money): file 809.4764516129031, system 804.55, delta -4.9264516129031
- غاصب جمعه عبد الغني العبيديين BO (net_payable, money): file 300.77, system 397.75, delta 96.98
- محمد حمد مطر السعادنة BO (net_payable, money): file 888, system 887.99, delta -0.01
- محمد رائد ناهض ياسين BI (gross, money): file 919.517116935484, system 914.3270, delta -5.190116935484
- محمد رائد ناهض ياسين BO (net_payable, money): file 883.892116935484, system 878.70, delta -5.192116935484
- محمود جاد اللة بخيت السوالقة BI (gross, money): file 514.17, system 450.0000, delta -64.17
- محمود جاد اللة بخيت السوالقة BO (net_payable, money): file 480.41999999999996, system 416.25, delta -64.16999999999996
- يوسف زعل حسين أبو نوير BE (leave_pay, hours): file 24, system 32, delta 8
- يوسف زعل حسين أبو نوير BF (leave_pay, money): file 33.87096774193549, system 45.16129032258064516128, delta 11.29032258064515516128
- يوسف زعل حسين أبو نوير BG (leave_pay, hours): file 8, system 32, delta 24
- يوسف زعل حسين أبو نوير BH (leave_pay, money): file 11.290322580645162, system 45.16129032258064516128, delta 33.87096774193548316128

## (a) overrides by class

- ابو بكر علي كمال علي AV: 32.2580645161290632258
- احمد يوسف (محمد رمضان)الجوارنة AP: -80
- احمد يوسف (محمد رمضان)الجوارنة AQ: -26.5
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
- row 2: احمد جمال احمد عبدالكريم AY → 6.03225806451612903225
- احمد جمال احمد عبدالكريم BI → 6.0321516129032 (explained by AY; residual -0.00010645161292903225)
- احمد جمال احمد عبدالكريم BO → 6.0239516129032 (explained by AY; residual -0.00830645161292903225)
- row 2: احمد حمدي عبد السند امين عبد السند AY → 6.03225806451612903225
- احمد حمدي عبد السند امين عبد السند BI → 6.0321048387096 (explained by AY; residual -0.00015322580652903225)
- احمد حمدي عبد السند امين عبد السند BO → 6.0231048387096 (explained by AY; residual -0.00915322580652903225)
- row 2: محمد إبراهيم عبداللطيف إبراهيم AY → 6.03225806451612903225
- محمد إبراهيم عبداللطيف إبراهيم BI → 6.03207392473117 (explained by AY; residual -0.00018413978495903225)
- محمد إبراهيم عبداللطيف إبراهيم BO → 6.03007392473117 (explained by AY; residual -0.00218413978495903225)
- يوسف زعل حسين أبو نوير BI → -10.75280483870975 (explained by AV; residual -0.00011666666669408602)
- يوسف زعل حسين أبو نوير BO → -10.75310483870975 (explained by AV; residual -0.00041666666669408602)

## (c) accepted differences

- ابو بكر علي كمال علي AP: -64 — SALARY!AP = Friday!AU = the six weekly Friday slots plus the manual 48 h Eid lump (ابو بكر: 16 + 48 = 64). The workbook marks no public holiday, so the engine's holiday_allowance is 0. This is the Friday-in-Eid rule of expected-delta row 2 read on the basic channel, not an engine defect (report §[9]).
- احمد يوسف (محمد رمضان)الجوارنة BI: -0.0001 (display precision — |Δ| < 0.0008, the cell's INV-6 scale)
- صابرين صلاح إبراهيم السودة BI: -0.0001 (display precision — |Δ| < 0.0006, the cell's INV-6 scale)
- محمد حمد مطر السعادنة BI: -0.0001 (display precision — |Δ| < 0.0007, the cell's INV-6 scale)
- محمود خالد محمود النعانعة BI: -0.0001725806452 (display precision — |Δ| < 0.0008, the cell's INV-6 scale)
- محمود خالد محمود النعانعة BO: -0.0040725806452 (display precision — |Δ| < 0.01, the cell's INV-6 scale)

## Exceptions (PD-401 item 5)

- applied: 3
- accepted (خاصة / declared_region): 51
- unmatched (no line introduced): 18
- errors: 0
- unmatched: AN30 غاصب جمعه عبد الغني العبيديين AN — no overtime line for غاصب جمعه عبد الغني العبيديين (hours cell) — not overridden
- unmatched: AN31 محمود جاد اللة بخيت السوالقة AN — no overtime line for محمود جاد اللة بخيت السوالقة (hours cell) — not overridden
- unmatched: AO28 احمد يوسف (محمد رمضان)الجوارنة AO — no holiday_work line for احمد يوسف (محمد رمضان)الجوارنة (hours cell) — not overridden
- unmatched: AO29 محمد حمد مطر السعادنة AO — no holiday_work line for محمد حمد مطر السعادنة (hours cell) — not overridden
- unmatched: AO30 غاصب جمعه عبد الغني العبيديين AO — no holiday_work line for غاصب جمعه عبد الغني العبيديين (hours cell) — not overridden
- unmatched: AO31 محمود جاد اللة بخيت السوالقة AO — no holiday_work line for محمود جاد اللة بخيت السوالقة (hours cell) — not overridden
- unmatched: AX28 احمد يوسف (محمد رمضان)الجوارنة AX — no holiday_work line for احمد يوسف (محمد رمضان)الجوارنة (money cell) — not overridden
- unmatched: AX29 محمد حمد مطر السعادنة AX — no holiday_work line for محمد حمد مطر السعادنة (money cell) — not overridden
- unmatched: AY29 محمد حمد مطر السعادنة AY — no rest_day_work line for محمد حمد مطر السعادنة (money cell) — not overridden
- unmatched: BJ37 احمد حمدي عبد السند امين عبد السند BJ — no ss_employee line for احمد حمدي عبد السند امين عبد السند (money cell) — not overridden
- unmatched: BJ38 احمد جمال احمد عبدالكريم BJ — no ss_employee line for احمد جمال احمد عبدالكريم (money cell) — not overridden
- unmatched: BJ39 محمد إبراهيم عبداللطيف إبراهيم BJ — no ss_employee line for محمد إبراهيم عبداللطيف إبراهيم (money cell) — not overridden
- unmatched: BJ40 حسن غريب المطري BJ — no ss_employee line for حسن غريب المطري (money cell) — not overridden
- unmatched: BM30 غاصب جمعه عبد الغني العبيديين BM — no penalty line for غاصب جمعه عبد الغني العبيديين (money cell) — not overridden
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
