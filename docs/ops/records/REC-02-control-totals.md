# REC-02 — نموذج إجماليات ضبط العميل

> المراجع الحاكمة: [spec §1.1 و§2.5](../../phases/phase-8-reporting-migration/spec.md)
> (التسامح صفر)، [gate §3 البند 7](../../phases/phase-8-reporting-migration/gate.md)،
> `P8-RULINGS` R-9/A-15/L10، والشاشة **E-9** (`/employee/opening-balances`).
> يُملأ من كشف العميل **حرفياً**؛ لا يُنسخ من مخرجات النظام. كل رقم يحمل مرجع مستنده.

> **الوحدة من الخادم**: وحدة كل مفتاح ثابتة (`unitForControlKey`): `money` للمبالغ،
> `days` لبنود الإجازات، `count` للعدّادات؛ ووحدة مخالفة تُرفض بـ**422**. المفاتيح
> الإلزامية يشتقّها الخادم من الخطط المدخلة (`planControlKeys`) ويعرضها
> `GET /api/opening-balances/batches/{id}/control-totals`.

## المفاتيح الإلزامية

| المفتاح | الوحدة | قيمة ضبط العميل | مُدخِل الرقم | مرجع المستند (ورقة/خلية/رقم مذكرة) |
|---|---|---|---|---|
| `advances_total` | د.أ | | | |
| `advances_outstanding_total` | د.أ | | | |
| `advances_withheld_total` | د.أ | | | |
| `withheld_unvouchered_total` | د.أ | | | |
| `suspense_held_total` | د.أ | | | |
| `ss_registered_wage_total` | د.أ | | | |
| `leave_liability_days:<نوع الإجازة>` | يوم | | | |
| `hire_date_verified_count` | عدد | | | |
| `persons_in_batch_count` | عدد | | | |
| `in_flight_transfer_count` | عدد | | | |
| `open_review_item_count` | عدد | | | |
| مفاتيح أخرى (تُذكر) | | | | |

## الإدخال في النظام

`PUT /api/opening-balances/batches/{id}/control-totals` بصلاحية
`payroll.opening_balance.manage`، بجسم:

```
[{ key, control_value, unit, supplied_by, source_document_key }, …]
```

- `supplied_by`: اسم/دور من أدخل الرقم (مطلوب لكل مفتاح — L10).
- `source_document_key`: مرجع مستند مخزّن يثبت مصدر الرقم (مطلوب — لا رقم بلا مرجع).
- `unit`: يجب أن يطابق وحدة الخادم لهذا المفتاح، وإلا **422**.
- **إعادة الإدخال** بعد أي تعديل خطة تُعيد كل الإجماليات إلى `pending` والدفعة إلى `entering` (`A-6`).
- مفتاح لا يستطيع النظام حسابه → **422** عند التزويد؛ مفتاح نظامي بلا صف ضبط → **`ReconciliationIncomplete`** عند الترحيل.

## التوقيع

| الدور | الاسم | الرقم الوظيفي | التاريخ والوقت (عمّان) | التوقيع |
|---|---|---|---|---|
| مُدخِل إجماليات الضبط | | | | |
| مراجع مستقل (اختياري) | | | | |
