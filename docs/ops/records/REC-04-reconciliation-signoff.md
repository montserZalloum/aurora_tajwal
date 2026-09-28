# REC-04 — محضر اعتماد المطابقة والترحيل

> المراجع الحاكمة: [spec §2.5 و§8 (التسامح صفر)](../../phases/phase-8-reporting-migration/spec.md)،
> [gate §3 البند 7 و§3 البند 8](../../phases/phase-8-reporting-migration/gate.md)،
> `P8-RULINGS` R-8/R-9/R-14/A-15، والشاشة **E-9** (`/employee/opening-balances`).
> يُطبع مع **تقرير مطابقة الأرصدة الافتتاحية** (PDF/Excel من النظام) ويُوقّع قبل/بعد الترحيل.

## جدول المطابقة (من النظام — يُنسخ حرفياً من بنود `control_totals` في `GET …/reconciliation`، أو من تقرير المطابقة المصدَّر)

| المفتاح | إجمالي النظام | إجمالي ضبط العميل | الفرق | الحالة |
|---|---|---|---|---|
| `advances_total` | | | | |
| `advances_outstanding_total` | | | | |
| `advances_withheld_total` | | | | |
| `withheld_unvouchered_total` | | | | |
| `suspense_held_total` | | | | |
| `ss_registered_wage_total` | | | | |
| `leave_liability_days:…` | | | | |
| `hire_date_verified_count` | | | | |
| `persons_in_batch_count` | | | | |
| `in_flight_transfer_count` | | | | |
| `open_review_item_count` | | | | |

- **تسامح صفر**: `difference = 0.0000` → `match`. لا عتبة ولا هامش (`spec §8`).
- **`explained`** لا يساوي `match`: هو فارق مقبول بسبب مسجّل، يظهر في التقرير كفارق مُفسَّر.
- كل توقيع مطابقة يحمل سبباً وملاحظة (`explain` → `POST …/control-totals/{key}/explain`،
  صلاحية `payroll.opening_balance.explain`؛ رمز السبب `MIG-CONTROL-EXPLAINED`).
- أي مفتاح نظامي بلا صف ضبط → **`ReconciliationIncomplete`** بـ`keys[]` عند الترحيل.

## شروط الترحيل (`post`)

- [ ] كل بند `match` أو `explained` (لا `pending` ولا `mismatch`).
- [ ] كل خطة `verified` أو `void`.
- [ ] مصدر الضبط `customer`، أو صلاحية `payroll.opening_balance.internal_close` مع سبب مسجّل.
- [ ] بعد الترحيل: إعادة حساب القيم من الجداول الحيّة = القيم المبنية على الخطط (`live_value = system_value`).
- [ ] الدفعة أصبحت **«مقفل» (`posted`)** ولا تُعدّل.

## البَصمة والمراجع

| البند | القيمة |
|---|---|
| `batch_id` | |
| `control_source` | |
| مسار تقرير المطابقة المخزّن (PDF/Excel) | |
| `trace_id` للترحيل | |
| عدد الخطط المرحّلة / لكل نوع | |

## التوقيع

| الدور | الاسم | الرقم الوظيفي | التاريخ والوقت (عمّان) | التوقيع |
|---|---|---|---|---|
| من رحّل الدفعة (`post`) | | | | |
| المدقّق (اعتماد المطابقة) | | | | |
| مسؤول الكيان (اعتماد نهائي) | | | | |

> إقرار: كل بند إمّا مطابق تماماً (`0.0000`) وإمّا مفسَّر بسبب مسجّل ومرفق، ولا يوجد بند
> `pending`/`mismatch` معلّق. هذا المحضر هو السجل المعتمد للترحيل، وأي تصحيح لاحق يمرّ عبر
> **فروقات** أو تجاوز، لا عبر تعديل الدفعة.
