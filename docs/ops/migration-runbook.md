# دليل ترحيل الأرصدة الافتتاحية — E-9

> المراجع الحاكمة: [spec §1.1 و§2.5 و§2.9](../../phases/phase-8-reporting-migration/spec.md)،
> [gate §3 البند 7 و§3 البند 8](../../phases/phase-8-reporting-migration/gate.md)،
> `P8-RULINGS` R-6…R-9، R-14، A-5، A-6، A-10، A-14، W1-20/W1-33/W1-34،
> ونماذج [REC-01…REC-05](records/README.md).
> هذا الدليل لمن ينفّذ الترحيل الفعلي على الشاشة **E-9** (`/employee/opening-balances`).
> **لا توجد بيانات عميل بعد** (سياق المالك، 25 أيلول 2026): كل الدفعات والخطط تجريبية
> موسومة، ويُتدرَّب على نفس المسارات التي ستنفّذ على بيانات العميل عند وصولها.

## 0. الخريطة السريعة

| المرحلة | الشاشة | المسار | الصلاحية |
|---|---|---|---|
| فتح الدفعة | E-9 | `POST /api/opening-balances/batches` | `payroll.opening_balance.manage` |
| إدخال خطة | E-9 | `POST /api/opening-balances/batches/{id}/plans` | `payroll.opening_balance.manage` |
| لصق ومراجعة الفرق | E-9 | `POST …/paste` ثم `POST …/paste/{diffId}/apply` | `payroll.opening_balance.manage` |
| تدقيق الخطة | E-9 | `POST /api/opening-balances/plans/{id}/verify` | `payroll.opening_balance.verify` |
| تعديل/إلغاء خطة | E-9 | `PUT /api/opening-balances/plans/{id}` · `POST …/plans/{id}/void` | `payroll.opening_balance.manage` |
| تزويد إجماليات الضبط | E-9 | `PUT …/batches/{id}/control-totals` | `payroll.opening_balance.manage` |
| المطابقة | E-9 | `POST …/batches/{id}/reconcile` | `payroll.opening_balance.manage` |
| تفسير فارق | E-9 | `POST …/batches/{id}/control-totals/{key}/explain` | `payroll.opening_balance.explain` |
| الترحيل | E-9 | `POST …/batches/{id}/post` | `payroll.opening_balance.post` (أو `.internal_close`) |
| تقرير المطابقة | E-9 | `GET …/batches/{id}/reconciliation` + تصدير PDF/Excel | `payroll.opening_balance.manage` |
| القائمة النهائية للمطابقة | E-9 | الدفعة **«مقفل»** بعد الترحيل | — |
| التجاوزات المرحّلة | E-9 | `/employee/opening-balances?panel=migrated-overrides` | `audit.override.migrate` / `audit.override.approve` |
| الحساب المالي بعد الترحيل | E-6 | `/employee/financial-account` | `identity.person.read` |
| فروقات ما بعد الإقفال | P-7 | `POST /api/settlement-components` | `payroll.settlement_component.write` |

## 1. فتح الدفعة (Batch) — REC-01

1. افتح **E-9**، حدّد **«تاريخ الأساس (as-of)»**. قاعدة ثابتة: *الرصيد افتتاحي حتى تاريخ
   الأساس فقط*؛ أي خطة بعده تخصّ النظام الحيّ لا الترحيل.
2. **`POST /api/opening-balances/batches`** بجسم `{as_of_date, label_ar, control_source}`:
   - `control_source` **إلزامي بلا افتراضي** (`A-17`): `customer` (كشوف العميل) أو `internal`
     (ورقة فريق الترحيل). `customer` وحده يجعل الدفعة قابلة للإغلاق «مطابَقة».
   - دفعة `posted` قائمة للكيان → **409 `OpeningBatchPosted`** (`W1-20`): **دفعة مرحّلة واحدة
     لكل كيان**. لإجراء ترحيل لاحق يُفتح كيان/تاريخ أساس آخر، لا دفعة ثانية على نفس الكيان.
3. املأ **REC-01** ووقّعه قبل أي إدخال.

## 2. الإدخال (Entry) — الخطة لا الرقم الواحد

- **الإدخال اليدوي**: بطاقة لكل نوع على E-9 (`خطط السلف`، `المحتجز غير المسنَد`،
  `الأمانات`، `أرصدة الإجازات`، `أجر التأمين وتاريخ التعيين`، `بنود قيد الحركة`).
- **اللصق من Excel** (المسار المفضّل لـ 650 موظفاً): زر اللصق لكل بطاقة →
  `POST …/paste` يعيد **فرقاً فقط** ولا يكتب شيئاً (`paste-diff-applies-nothing`)، ثم
  `POST …/paste/{diffId}/apply` لتطبيق ما مرّ. الصفوف التي بها أخطاء تُذكر وتُتخطّى.
  - الترويسة تُطابق صراحةً (L1)؛ المفتاح هو **الرقم الوظيفي** لا الاسم (L3/`INV-8`).
  - **إجمالي الكشف يُتجاهل**: النظام يحسب إجمالياته بنفسه (L2).
  - التواريخ المعطوبة/الوحدات الغامضة/المراجع الناقصة → خطأ صف بمرجع الخلية (L6/L8/L9).
- **السلف**: الخطة على مستوى الخطة لا الرقم. الأقساط المدخلة (أو المولّدة BR-12) يجب أن
  تجمع **بالضبط** إلى المبلغ، وإلا **422 `InstallmentsDoNotSum`**. الرصيد المتبقي يستثني
  الأقساط المستقبلية غير المرحّلة (`BR-12`).
- **تعديل توزيع أقساط خطة قائمة**: افتح الخطة واختر تعديلها. ارفع مبلغ قسط مرحّل قبل تاريخ
  الأساس بمقدار `10.0000`، واخفض القسط المجدول التالي بالمقدار نفسه؛ يبقى مجموع الخطة كما
  هو. احفظ التعديل، ثم أعد تدقيق الخطة بيد ثانية إذا كانت مدقَّقة من قبل. شغّل المطابقة:
  يظهر فرق `+10.0000` في «الأقساط المرحّلة قبل القطع» وفرق `−10.0000` في «رصيد السلف
  المتبقي». فسّر كل فرق بسبب موثّق على حدة، ثم رحّل الدفعة. بعد الترحيل، تحقّق من تطابق
  القيم التي أعاد النظام احتسابها مع الأرصدة الحيّة.
- **الإجازات**: `contract_year_anchor` (مرساة السنة التعاقدية) إلزامية. نوع لا يُدرَّج
  (`carries_over = false` مثل المرضية) → **422 `OpeningLeaveDoesNotCarry`**.
- **أجر التأمين**: خطة `ss_registered_wage` بلا `ss_enrolled` مرفوضة؛ إغفال رقم/تاريخ
  اشتراك لا **يمسح** قيمة قائمة (`R-5`/W1-1).
- **قيد الحركة**: مصدر قبل تاريخ الأساس → **422 `InFlightSourceBeforeCutover`** يوجّه إلى
  **فروقات**.
- كل كتابة **مُدقَّقة** برمز سبب من نطاق `migration` (`MIG-*`)، وكل خطة تحمل `source_ref`
  غير فارغ.

## 3. التدقيق (Verify) — الأربع أعين — REC-03

- كل خطة تُدقَّق عبر `POST /api/opening-balances/plans/{id}/verify` بصلاحية
  **`payroll.opening_balance.verify`**.
- **المُدخِل لا يدقّق خطته**: المحاولة → **409 `SameActor`** (فحص في الخدمة، وقيد قاعدة
  البيانات شبكة أمان — `A-5`).
- تعديل خطة `verified` (عبر `PUT`) **يعيدها `entered` ويمسح المدقّق**؛ ثم يجب إعادة تدقيقها.
- **لا مطابقة قبل اكتمال التدقيق**: عدّاد `hire_date_verified_count` يحتسب الخطط
  `verified` فقط، فتأجيل التدقيق يجعل المطابقة تفشل بلا سبب حقيقي.
- `PUT` على خطة `posted`/`void` → **409** (`A-6`). الإلغاء عبر `POST …/plans/{id}/void`
  برمز سبب تختاره من **قائمة رموز نطاق `migration`** (منتقي الرموز على E-9).
- املأ **REC-03** ووقّعه المُدخِل والمدقّق الثاني.

## 4. تزويد إجماليات الضبط (Control totals) — REC-02

1. خذ أرقام العميل **من كشفه حرفياً**، لا من مخرجات النظام.
2. **المفاتيح الإلزامية ووحداتها من الخادم**: `GET …/batches/{id}/control-totals` يعرض
   المفاتيح التي تفرضها الخطط (`planControlKeys`)، ووحدة كل مفتاح ثابتة على الخادم
   (`unitForControlKey`): `money` للمبالغ، `days` لـ`leave_liability_days:<نوع>`،
   `count` لكل مفتاح ينتهي بـ`_count`. **لا تختر الوحدة**: وحدة مخالفة → **422**.
   المفاتيح: `advances_total`، `advances_outstanding_total`، `advances_withheld_total`،
   `withheld_unvouchered_total`، `suspense_held_total`، `ss_registered_wage_total`،
   `leave_liability_days:<نوع>`، `hire_date_verified_count`، `persons_in_batch_count`،
   `in_flight_transfer_count`، `open_review_item_count`.
3. **`PUT …/batches/{id}/control-totals`** بصلاحية `payroll.opening_balance.manage`، لكل
   مفتاح: `control_value` (نصّ عشري) + `unit` (كما عرضه الخادم) + `supplied_by` (اسم/دور
   مُدخِل الرقم، إلزامي — L10) + `source_document_key` (مرجع مستند مخزّن؛ إلزامي — لا رقم
   بلا مرجع).
4. **الترتيب ملزم**: لا مطابقة قبل أن تُدقَّق كل الخطط. عدّاد `hire_date_verified_count`
   يحتسب خطط `hire_date` بحالة `verified` فقط؛ تعديل خطة (أو تدقيقها) بعد المطابقة يعيد
   الإجماليات إلى `pending` ويطلب إعادة المطابقة.
5. **أي كتابة خطة بعد المطابقة** تُعيد كل الإجماليات إلى `pending` والدفعة إلى `entering`
   (`A-6`) — يعني: **لا تعدّل خطة بعد المطابقة ثم تتوقع نتيجة مطابقة قديمة**.

## 5. المطابقة (Reconcile) — التسامح صفر

- **`POST …/batches/{id}/reconcile`** يحسب لكل مفتاح `system_value` من الخطط، ويقارنه
  بـ`control_value`: `difference = system − control`، و`match` **حصراً** عندما `difference = 0.0000`.
  - **التسامح صفر** (`spec §8`): لا عتبة ولا هامش؛ الفرق الظاهر إما `0.0000` (`match`) أو
    فارق حقيقي يُفسَّر.
- النتائج لكل بند: `match` / `mismatch` / `explained` / `pending`.
- **قاعدة بيانات**: `hire_date_verified_count ≠ persons_in_batch_count` هي نفسها
  **`ReconciliationIncomplete`** (`spec:241`).

### مسار التفسير (Explain)

- الفارق الحقيقي المفهوم فقط يُفسَّر: `POST …/control-totals/{key}/explain` بصلاحية
  **`payroll.opening_balance.explain`**، بجسم `{reason_code_id, note}`؛ تختار الرمز
  **`MIG-CONTROL-EXPLAINED`** من **منتقي رموز نطاق `migration`** على الشاشة (لا رمز حرّاً).
- التفسير **لا يغيّر** `system_value` ولا `control_value`؛ يعلّم البند `explained` ويظهر في
  تقرير المطابقة كـ**فارق مُفسَّر** لا كتطابق.
- **لا تفسّر فارقاً لمجرد تجاوزه**: إن كان خطأ إدخال، صحّح الخطأ (الخطة أو الرقم) وأعد المطابقة.

## 6. الترحيل (Post) — معاملة واحدة، ثم قفل

شروط مسبقة (كلها إلزامية):

- كل خطة `verified` أو `void`؛
- كل بند ضبط `match` أو `explained`؛
- `control_source = customer`، أو صلاحية **`payroll.opening_balance.internal_close`** (super_admin)
  مع سبب مسجّل؛
- `hire_date_verified_count = persons_in_batch_count`.

ثم **`POST …/batches/{id}/post`** بصلاحية `payroll.opening_balance.post`:

1. ينشئ الصفوف الحيّة لكل نوع (سلفة + أقساطها، أمانات، رصيد إجازة، أجر تأمين/انخراط،
   تاريخ تعيين، نقل داخلي، بند مراجعة) **في معاملة واحدة** — فشل أي خطة يُلغي الكل.
2. يعيد حساب `system_value` من الجداول الحيّة ويخزّنها بجوار قيمة الخطط: **يجب أن تتطابقا،
   وإلا يُلغى الترحيل بالكامل**.
3. الدفعة تصبح **`posted` = «مقفل»**؛ لا تعديل بعدها.
4. تظهر أرصدة المهاجَرين على **E-6** (`/employee/financial-account`): رصيد السلفة المتبقي
   (مثلاً `666.6667` لشخص `=1000/3`)، عدد الأقساط المرحّلة/الكلية، ورصيد الأمانات.
5. صدّر **تقرير المطابقة** (PDF/Excel) واربطه بـ**REC-04**.

## 7. رفض ما بعد الإقفال (فروقات)

- خطة لشخص ينتمي إلى قسم له **فترة محاسبية `closed`** عند/بعد تاريخ الأساس → **409
  `OpeningBalanceAfterClose`** (بتفاصيل `PeriodClosed`: `period_id, year_month, status`)،
  والرسالة تسمّي المسار الصحيح.
- **المسار الصحيح**:
  1. **فروقات** عبر P-7: `POST /api/settlement-components` بصلاحية
     `payroll.settlement_component.write` وسبب مسجّل — التصحيح يجري في فترة لاحقة مفتوحة؛
  2. أو **تجاوز** (`override`) بمساره المعتمد.
- الترحيل الافتتاحي للقطعية فقط؛ ما بعد أول إقفال هو تصحيح.

## 8. التجاوزات المرحّلة (مسار مستقل — R-16/A-10)

- سجلّ التجاوزات القائمة يُرحَّل **بيدين**:
  1. **`POST /api/overrides/migrate`** بصلاحية `audit.override.migrate` (payroll_accountant)
     ورمز سبب تختاره من **منتقي رموز نطاق `migration`** (`MIG-*`) — ينشئ صفوف `override`
     بحالة `proposed` مع `source_ref`.
  2. **`POST /api/overrides/migrate/{migration_id}/approve`** بصلاحية `audit.override.approve`
     و**بفاعل ثانٍ** — من يقترح لا يعتمد (`A = B → 409 SameActor`).
- **`MIG-UNEXPLAINED`** لا يخرج من قائمة المتابعة إلا بـ**إلغاء** (`POST /api/overrides/{id}/void`)
  ثم ترحيل صف واحد بيدين بسبب حقيقي — **لا تحرير**. القائمة على **RP-3**
  (`/reports/exceptions`) ولوحة «تجاوزات مرحّلة» في E-9 (`?panel=migrated-overrides`).
- تجاوز `MIG-PERSONAL-RATE` مع `rule_kind` يُنتج **مسوّدة قاعدة بنطاق الشخص** في مجموعة
  القواعد اللاحقة (يتطلب `rules.rule_set.fork` و`rules.rule.create`).

## 9. التراجع وماذا تفعل عندما لا يتوافق بند ضبط

**القاعدة الذهبية: لا يُعدَّل شيء مرحّل، ولا يُحذف شيء أبداً (`INV-10`).**

| الحالة | التصرّف |
|---|---|
| **قبل الترحيل** — رقم ضبط خاطئ | أعد التزويد (`PUT …/control-totals`) بالأرقام الصحيحة من الكشف؛ تُعاد المطابقة. |
| **قبل الترحيل** — خطة خاطئة | `PUT …/plans/{id}` (تُعاد `entered` ويُمسح المدقّق، ثم أعد التدقيق)، أو `void` + خطة جديدة `superseded_by_plan_id`. |
| **قبل الترحيل** — بند غير قابل للتفسير | **لا تفسّره**: صحّح المصدر. التفسير للفروق المفهومة فقط. |
| **قبل الترحيل** — دفعة خاطئة كاملة | `POST …/batches/{id}/void` (قبل الترحيل فقط) ثم افتح دفعة جديدة. |
| **بعد الترحيل** — خطأ في صف حيّ | **فروقات** على P-7 بفترة مفتوحة وسبب (`settlement_component`)، أو تجاوز. **لا تلمس الدفعة المرحّلة.** |
| **بعد الترحيل** — دفعة مفتوحة ثانية | ممنوعة: `OpeningBatchPosted`. الكيان له دفعة مرحّلة واحدة. |
| **بند ضبط نظامي بلا صف ضبط** | الترحيل يفشل بـ**`ReconciliationIncomplete`** بـ`keys[]` — زوّد المفتاح الناقص من كشف العميل ثم أعد المطابقة. |
| **بند `mismatch` دائم** | إن ثبت أن رقم العميل هو الصحيح والنظام خاطئ، صحّح الخطط؛ إن كان الفرق منهجياً ومفهوماً، فسّره بسبب. لا يوجد طريق ثالث. |

**ما لا تفعله أبداً:** لا `UPDATE` على جداول حيّة بيدك؛ لا حذف صف خطة/دفعة؛ لا تفسير بلا
سبب؛ لا ترحيل بلا استيفاء الشروط؛ لا تعديل دفعة `posted`.

## 10. التحقق من الحالة (SQL)

```sql
-- الدفعة وحالتها
SELECT id, legal_entity_id, as_of_date, status, control_source, opened_by, closed_by, closed_at
  FROM opening_balance_batch WHERE id = '<batch_id>';

-- الخطط وأعيانها
SELECT kind, status, count(*) FROM opening_balance_plan
 WHERE batch_id = '<batch_id>' GROUP BY kind, status ORDER BY kind, status;

-- بنود الضبط (بعد المطابقة)
SELECT key, control_value, system_value, live_value, difference, status, explained_by,
       explanation_reason_code_id
  FROM migration_control_total WHERE batch_id = '<batch_id>' ORDER BY key;

-- الصفوف الحيّة لسلفة مهاجَرة (بعد الترحيل)
SELECT a.id, a.opening_balance_plan_id, a.status, a.approved_amount
  FROM advance a WHERE a.opening_balance_plan_id IS NOT NULL;

-- التدقيق على الدفعة
SELECT at, actor_id, action, before, after, reason_code_id
  FROM audit_event WHERE entity_type = 'opening_balance_batch' AND entity_id = '<batch_id>'
  ORDER BY at;
```

## 11. الاعتماد النهائي (Sign-off) — REC-04

- طابق تقرير النظام مع كشوف العميل بنداً بنداً.
- املأ **REC-04**: جدول المطابقة، البَصمة (`batch_id`، `control_source`، مسار تقرير
  المطابقة، `trace_id`)، وتواقيع: من رحّل، المدقّق، ومسؤول الكيان.
- **حالة الإنجاز**: الدفعة «مقفل» وكل بند `match`/`explained`، وتقرير المطابقة مخزّن.
