# رنبوك 1 — تشغيل رواتب يموت عند العقد 400 من 456

> المراجع الحاكمة: [PRD §7 — الرنبوك الأول](../../PRD.md) (السطر 2529: «هل يُستأنف؟ هل
> idempotent؟»)، [spec §2.1 — دورة حياة التشغيل](../../phases/phase-5-payroll/spec.md)
> (السطور 379–402)، [spec §2.17](../../phases/phase-5-payroll/spec.md) (السطور 594–609)،
> PD-374 · PD-376 · PD-400 في [DECISIONS.md](../../phases/DECISIONS.md)،
> و[0514 — التشغيل المجمّد غير قابل للتعديل](../../../api/db/migrations/0514_frozen_run_immutable.sql).
> هذا الدليل لمناوب الرواتب الذي بدأ تشغيلاً لقسم من 456 عقداً فتوقّف عند العقد 400:
> هل يُستأنف؟ هل يُعاد؟ ما الذي بقي دليلاً، وما الذي يجب ألّا يلمسه أحد.

> ⚠ **اقرأ هذا أولاً — «توقّف عند 400» ليست حالةً واحدة.** التشغيل في هذه المرحلة
> **متزامن داخل الطلب**: `POST /payroll/runs` يُدرج صفّ `payroll_run` بحالة `queued` ثم
> ينادي `computeRun()` نفسه الذي يناديه عامل pg-boss في الإنتاج
> ([run/service.ts:228-235](../../../api/src/money/payroll/run/service.ts)،
> [compute.ts:1026-1111](../../../api/src/money/payroll/run/compute.ts)، PD-376).
> لذلك:
> - **`halted`** = التشغيل **انتهى**، وحجب أشخاصاً لأسباب، وكل كشف وُجد محفوظ؛ الإصلاح
>   إصلاحُ السبب ثم إعادة تشغيل (صفّ جديد).
> - **`failed`** = الدالة **رمت استثناءً** فتراجعت المعاملة كلها (لا كشوف جزئية ولا تقدّم
>   محفوظ)، ثم وسمها `markRunFailed` بحالة `failed` — المتابعة من الخطوة 5.
> - **`running` عالقاً** = عملية ماتت دون استثناء؛ لا تعدّل الصفّ ولا تعِد استخدامه.

## 1. اقرأ الحالة أولاً — لا تفترض

1. افتح **P-2 «تشغيل الرواتب»** على `/payroll/run` — الشاشة سلكية: زرّ الاحتساب
   `POST /payroll/runs` بصلاحية `payroll.run.compute`، وقراءة الحالة `GET /payroll/runs/{id}`
   بصلاحية `payroll.run.read` ([payroll-run.controller.ts:50-105](../../../api/src/money/payroll/payroll-run.controller.ts)،
   [P02PayrollRun.tsx:166-199](../../../app/src/pages/payroll/P02PayrollRun.tsx)).
2. التقدّم يُقرأ **بالاستقصاء (polling)** من `GET /payroll/runs/{id}` حتى حالة نهائية
   (PD-292: لا `EventSource` في `app/src`؛ [P02PayrollRun.tsx:25-30 و430](../../../app/src/pages/payroll/P02PayrollRun.tsx)).
   الخادم مع ذلك ينشر حدث `payroll_run_progress` على `GET /api/events` لكل مستهلك آخر
   ([compute.ts:1075-1082](../../../api/src/money/payroll/run/compute.ts)،
   [sse.ts:31-45](../../../api/src/platform/sse.ts)).
3. اقرأ صفّ التشغيل من الخادم مباشرةً (DBA، قراءة فقط):

```sql
SELECT id, status, version_kind, sequence, progress_done, progress_total,
       resumed_from_run_id, rule_snapshot_id, rule_set_version,
       input_snapshot_id, frozen, started_at, finished_at, computed_at
  FROM payroll_run
 WHERE id = '<run_id>';
```

- `status ∈ {queued, running, halted, completed, failed, frozen}` —
  [0503_payroll_run.sql:39-40](../../../api/db/migrations/0503_payroll_run.sql).
- **`halted`**: `progress_done = progress_total`، وبقيت الكشوف.
- **`failed`**: `finished_at` مضبوط والحالة `failed` عبر
  [compute.ts:1114-1118](../../../api/src/money/payroll/run/compute.ts)؛ لا تعتمد على
  وجود كشوف — المعاملة تراجعت.
- **`running` عالقاً**: الحارس في [compute.ts:1052](../../../api/src/money/payroll/run/compute.ts)
  يرجع مبكراً للحالات `completed`/`halted`/`frozen` **فقط** — أي أنه **لا يحمي صفّاً
  `running`**: إعادة إرسال عامل قديم لهذا الصف تُدخِل حساباً ثانياً وتصطدم بقيد
  `payslip_run_contract_unique` ([0504:72](../../../api/db/migrations/0504_payslip.sql)).
  و`resumed_from_run_id` لا يُملأ من صفّ حالته `running`
  ([service.ts:165-168](../../../api/src/money/payroll/run/service.ts)) — المسار الآمن
  **تشغيل جديد (الخطوة 5) وترك الصفّ العالق دليلاً، بلا إعادة إرسال ولا تعديل**.

## 2. ما ستراه على P-2

- شريط تقدّم من `progress_done / progress_total` أثناء `queued`/`running`
  ([P02PayrollRun.tsx:186-189 و347-364](../../../app/src/pages/payroll/P02PayrollRun.tsx)).
- بعد الحالة النهائية: أربع بطاقات «عقود مفحوصة · كشوف محتسَبة · بنود · محجوب».
- إمّا جدول **«نتائج التشغيل — لكل موظف»** والإجماليات (الإجمالي/الاستقطاعات/الصافي)،
  وإمّا تنبيه أخضر **«لا حالات محجوبة في هذا التشغيل»**.
- وإذا حُجب أحد: بطاقة **«قائمة الحجب — لماذا لا يُحسب النظام قيمة بدلاً منها»**.
- سطر سفلي يذكّر أن التقدّم بالاستقصاء من `GET /payroll/runs/{id}` لا بـSSE.

## 3. قائمة الحجب — مَن وبأي سبب، وإلى أي طابور

1. من P-2، أو مباشرةً `GET /payroll/runs/{id}/payslips?halted=true` بصلاحية
   `payroll.run.read` ([payroll-run.controller.ts:78-86](../../../api/src/money/payroll/payroll-run.controller.ts)).
   الردّ `{rows, total_row_count, totals}` والعدّ صريح (INV-9).
2. لكل سبب حجب بطاقة وقاعدة، ورابط **«فتح العنصر»** إلى **T-7**
   `/attendance/queues?item={queue_item_id}` عندما يرسل الخادم معرّفاً، وإلا «بلا عنصر
   طابور» ([P02PayrollRun.tsx:243-272](../../../app/src/pages/payroll/P02PayrollRun.tsx)).
   - `negative_net` و`tax_brackets_empty` يُرفعان **بعنصر طابور فعلي** (معرّفه في
     `halt_reasons[].queue_item_id`).
   - `no_rule` · `ambiguous_rule` · `continuity` · `denominator_inversion` ·
     `ss_pot_missing` · `roster_exceeds_nominal` **بلا عنصر طابور**؛ `parseHalts` يحوّل
     غياب الحقل إلى `null` ([service.ts:373-409](../../../api/src/money/payroll/run/service.ts)).
     `roster_exceeds_nominal` يرفع بند طابور **مختلفاً** هو `negative_rest_gap`، وفقط إذا
     كان الفرق غير المقصوص سالباً ([compute.ts:514-526](../../../api/src/money/payroll/run/compute.ts)).
3. تحقّق على مستوى الحجب:

```sql
SELECT p.person_id, p.employment_contract_id, p.status, p.halt_reason, p.net
  FROM payslip p
 WHERE p.payroll_run_id = '<run_id>'
   AND p.status = 'halted'
 ORDER BY p.person_id;

SELECT (elem->>'person_id')      AS person_id,
       (elem->>'reason')         AS reason,
       (elem->>'queue_item_id')  AS queue_item_id
  FROM payroll_run r,
       jsonb_array_elements(r.halt_reasons) AS elem
 WHERE r.id = '<run_id>';
```

دائرة القيم: `payslip.halt_reason` في
[0504_payslip.sql:61-64](../../../api/db/migrations/0504_payslip.sql)، و`payroll_run.halt_reasons`
في [0503_payroll_run.sql:43](../../../api/db/migrations/0503_payroll_run.sql).

4. لفتح عنصر الطابور (معرفة المالك والمهلة) على **T-7**:

```sql
SELECT id, kind, subject_ref, status, blocks_close, period, department_id, site_id
  FROM review_queue_item
 WHERE id = '<queue_item_id>';
```

`blocks_close` المخزَّن **ليس** الحكم النهائي: الإقفال يحلّ القاعدة عبر `queue_sla`
([close/support.ts:154-218](../../../api/src/money/payroll/close/support.ts)،
[0302_review_queue.sql:90](../../../api/db/migrations/0302_review_queue.sql)).

## 4. ما لا يُصلَح بيدك — الحجب قرار تصميمي

النظام **لا يخترع قيمة صفرية** بدلاً من قاعدة مفقودة. الإصلاح لكل سبب:

| السبب | الإصلاح الحقيقي | الشاشة/المسار |
|---|---|---|
| `no_rule` / `ambiguous_rule` | نسخة قواعد جديدة ثم إعادة تشغيل | A-9/A-10 · رنبوك 3 |
| `tax_brackets_empty` | شرائح ضريبة فعّالة للفترة | P-8 / إدارة الشرائح |
| `ss_pot_missing` | أكمل الوعاء المسجَّل أو حدّ الأجور | E-2 / P-8 |
| `roster_exceeds_nominal` / `negative_rest_gap` | راجع الروستر أو نموذج الأجر | R-* · T-7 |
| `negative_net` | قرار موثّق (ترحيل / تحمّل صاحب العمل / إيقاف موثّق) ثم override | T-7 |
| `continuity` | أصلح رابط التصنيف المفقود | T-7 / phase 4 |
| `denominator_inversion` | صحّح معاملات القاعدة | A-10 · رنبوك 3 |

كل مسار إمّا **نسخة قواعد جديدة** أو **تجاوز مُعتمَد** — لا تعديل يدوي على الكشوف.

## 5. إعادة التشغيل — صفّ جديد يحمل `resumed_from_run_id`

1. بعد إصلاح السبب، أعد التشغيل من **P-2** بزرّ «احتساب الرواتب»: `POST /payroll/runs`
   بنفس `{accounting_period_id}` أو `{department_id, year_month}` (PD-400: أول تشغيل
   للشهر يُنشئ صفّ `accounting_period` بحالة `open`) وبنفس `version_kind`، أو بالمعرّف
   `pay_cycle_id` لدورة التواريخ الحرة. الطلب يحمل `Idempotency-Key`، وإعادة الإرسال
   **بنفس المفتاح** ترجع التشغيل القائم لا تشغيلاً ثانياً
   ([spec §2.1](../../phases/phase-5-payroll/spec.md)، CONVENTIONS §4).
2. الخدمة تُدرج **صفّ `payroll_run` جديداً**:
   - `sequence = max(sequence) + 1` للثلاثي (period/cycle, version_kind)
     ([service.ts:150-164](../../../api/src/money/payroll/run/service.ts))؛
   - `resumed_from_run_id = previous.id` **فقط** إذا كانت حالة السابق `failed` أو `halted`
     ([service.ts:165-168](../../../api/src/money/payroll/run/service.ts)). الصفّ القديم
     **يبقى دليلاً ولا يُعدَّل أبداً** (PD-374).
3. **لقطة المدخلات**: إن كان استئنافاً وكانت المدخلات الجديدة تطابق `content_hash` للقطة
   السابقة يُعاد استخدام `input_snapshot_id` نفسه؛ وإلا تُكتب لقطة جديدة، و`diff` يشرح
   السبب ([service.ts:202-225](../../../api/src/money/payroll/run/service.ts)،
   [spec §1.1 PLAN](../../phases/phase-5-payroll/spec.md)).
   > سجّل في التذكرة صراحةً: «هل تغيّرت المدخلات بين التشغيلين؟» — إن تغيّرت فالفرق بين
   > الرقمين **حدث مُبلَّغ عنه**، لا «نفس الحساب».
4. تحقّق من السلسلة واللقطة:

```sql
SELECT id, sequence, status, resumed_from_run_id, input_snapshot_id,
       progress_done, progress_total, started_at, finished_at
  FROM payroll_run
 WHERE accounting_period_id IS NOT DISTINCT FROM '<period_id>'
   AND version_kind = '<version_kind>'
 ORDER BY sequence;

SELECT id, payroll_run_id, content_hash, taken_at, storage_key, row_counts
  FROM payroll_input_snapshot
 WHERE payroll_run_id = '<new_run_id>';
```

5. **لا تبدأ نسخة `payment` قبل أن يكتمل التشغيل السابق.** بدء نسخة تجمّد التي قبلها
   ([service.ts:170-180](../../../api/src/money/payroll/run/service.ts)، §2.17).

## 6. لا تفعل هذا أبداً

- **لا `DELETE` على أي جدول.** لا حذف لصفّ فاشل ولا لكشوف جزئية ولا للقطة. منحة التطبيق
  `SELECT/INSERT/UPDATE` بلا `DELETE` ([0503:120-131](../../../api/db/migrations/0503_payroll_run.sql)، INV-10).
- **لا تعدّل صفّ `payroll_run` الفاشل** (لا `status`، ولا `halt_reasons`، ولا «تنظيف»
  كشوف). الاستئناف **صفّ جديد** ([0503:7-13](../../../api/db/migrations/0503_payroll_run.sql)، PD-374).
- **لا تكتب فوق تشغيل مجمّد (`frozen = true`).** أي `UPDATE` على `payslip_line` تحته، وأي
  تغيير على أموال/هوية `payslip` (gross, deductions, net, person_id, ... )، يُرفض بـ
  **SQLSTATE P5004** ([0514:36-51](../../../api/db/migrations/0514_frozen_run_immutable.sql)).
  `payslip.status` و`trace_id` وحدهما يتحركان بعد الإقفال.
- **لا تكتب `is_override = true` بيدك.** بوابة `tajwal.override_apply` (SQLSTATE P5001)
  لا يفتحها إلا مسار تطبيق التجاوز ([0504:183-216](../../../api/db/migrations/0504_payslip.sql)).
- **لا تكتب `settlement.net_payable` بيدك.** بوابة `tajwal.settle_write` (SQLSTATE P5002)
  وحدها `settle()` تفتحها ([0510:97-121](../../../api/db/migrations/0510_settlement_and_payment.sql))؛
  مبلغ التسوية يخرج من `POST /settlements/{id}/settle` فقط.
- **لا تلمس `payroll_input_snapshot`**: `SELECT/INSERT` فقط بلا `UPDATE`
  ([0503:124-131](../../../api/db/migrations/0503_payroll_run.sql)) — لقطة تتغيّر ليست لقطة.
- **لا تضغط «احتساب» مرتين** لعمل تشغيل موازٍ؛ `Idempotency-Key` هو ما يجعل إعادة المحاولة
  محاولةً لا طلباً جديداً.

## المرجع السريع

| الخطوة | الشاشة / المسار | الصلاحية |
|---|---|---|
| بدء تشغيل | P-2 `/payroll/run` · `POST /api/payroll/runs` | `payroll.run.compute` |
| قراءة الحالة/التقدّم | P-2 · `GET /api/payroll/runs/{id}` | `payroll.run.read` |
| قائمة الحجب | `GET /api/payroll/runs/{id}/payslips?halted=true` | `payroll.run.read` |
| قائمة التشغيلات | `GET /api/payroll/runs?period=&cycle=` | `payroll.run.read` |
| عنصر الطابور | T-7 `/attendance/queues?item=` | `attendance.queue.manage` |
| تجميد نسخة الصرف | `POST /api/payroll/runs/{id}/freeze` (payment فقط; reasoned, audited, before P-12) | `payroll.run.freeze` |
| مقارنة إصدارين | P-3 · `GET /api/payroll/runs/{a}/diff/{b}` | `payroll.run.read` |
