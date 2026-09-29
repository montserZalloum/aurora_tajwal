# سجلّات ونماذج المرحلة 8 — الأرصدة الافتتاحية والتقارير

> المراجع الحاكمة: [PRD §5.9](../../PRD.md) (السطر 2036: «deliverables documentation as numbered
> records / instructions / forms» وفق نظام الجودة شبه ISO-9001)،
> [spec §7](../../phases/phase-8-reporting-migration/spec.md) (السطر 331: «numbered forms
> and instructions»)، [gate §3 البند 9](../../phases/phase-8-reporting-migration/gate.md)،
> و[دليل الترحيل](../migration-runbook.md).
> هذا الفهرس يُدرج النماذج والسجلّات المرقّمة التي تنتجها المرحلة 8. كل نموذج يحمل رقمه
> الثابت (REC-nn) ويُملأ ويُوقّع، ويُحفظ ضمن ملف الترحيل.

كل السطور أدناه **تركيبية حتى الآن**: لا توجد بيانات عميل حقيقية (سياق المالك، 25 أيلول
2026). النماذج جاهزة للاستخدام عند وصول كشوف العميل؛ ما يملؤه فريق الترحيل مأخوذ من ملفات
العميل (كشوف الأرصدة، ضبط الإجماليات) لا من النظام.

| الرقم | النموذج / السجل | الغرض | الشاشة · المسار | الصلاحية |
|---|---|---|---|---|
| [REC-01](REC-01-opening-balance-batch.md) | نموذج دفعة الأرصدة الافتتاحية | فتح دفعة بتاريخ أساس وتسميتها وتحديد مصدر الضبط | E-9 · `/employee/opening-balances` | `payroll.opening_balance.manage` |
| [REC-02](REC-02-control-totals.md) | نموذج إجماليات ضبط العميل | إدخال أرقام العميل المرجعية بمرجع مستند لكل رقم | E-9 · `/employee/opening-balances` | `payroll.opening_balance.manage` |
| [REC-03](REC-03-migration-signoff.md) | محضر اعتماد الترحيل | توقيع مدخل البيانات والمدقّق الثاني قبل الترحيل | E-9 · `/employee/opening-balances` | `payroll.opening_balance.verify` |
| [REC-04](REC-04-reconciliation-signoff.md) | محضر اعتماد المطابقة | إثبات أن كل بند مطابق أو مُفسَّر (تسامح صفر) | E-9 · `/employee/opening-balances` | `payroll.opening_balance.post` |
| [REC-05](REC-05-report-template-request.md) | نموذج طلب قالب تقرير | طلب قالب كشف/تقرير من العميل ومتابعة حالته | RP-1 · `/reports/designer` | `reporting.report_definition.manage` |
| — | [دليل الترحيل](../migration-runbook.md) | تعليمات فتح الدفعة وإدخالها وتدقيقها ومطابقتها وترحيلها، مع مسار تعديل أقساط السلف | E-9 · `/employee/opening-balances` | `payroll.opening_balance.manage` |

## ملاحظات عامة

- **الأربع أعين** (`A-5`): لا يعتمد أحد ما أدخله بنفسه — المدقّق الثاني يوقّع في REC-03،
  وخدمة `verify` ترفض ذات الفاعل بـ`SameActor`.
- **التسامح صفر** (`spec §8`): لا عتبة ولا هامش؛ الفرق إمّا `0.0000` (`match`) أو
  `explained` بسبب مسجّل، ولا يوجد خيار ثالث.
- **الرمز المرقّم**: رقم النموذج (REC-nn) لا يتغيّر؛ التعديل يصدر نموذجاً جديداً ولا يُكتب
  فوق القديم (نفس مبدأ `INV-10`: لا حذف ولا تعديل بعد الاعتماد).
- كل توقيع يحمل: الاسم، الرقم الوظيفي، الدور، التاريخ والوقت (بتوقيت عمّان)، ورقم مسار
  التدقيق (`trace_id`) المقابل في النظام.
