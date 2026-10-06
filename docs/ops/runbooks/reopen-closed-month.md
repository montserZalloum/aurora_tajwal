# رنبوك 5 — إعادة فتح شهر مُقفل

> المراجع الحاكمة: [PRD §7 — الرنبوك الخامس](../../PRD.md) (السطر 2533: «مَن يجوز له؟ ما
> الذي يُعاد اعتماده؟ ما الذي يُعاد به الفوترة؟ ماذا يقول التدقيق بعدها؟»)،
> [spec §2.17 — الإصدارات والفرق والإقفال وإعادة الفتح](../../phases/phase-5-payroll/spec.md)
> (السطور 594–609)، PD-374 · PD-399 · PD-400 في [DECISIONS.md](../../phases/DECISIONS.md)،
> و[0502 — الفترة المحاسبية](../../../api/db/migrations/0502_accounting_period.sql).
> هذا الدليل لمن يجب أن يعيد فتح شهر **أُقفل**: من يجوز له، ماذا تُعالجه إعادة الفتح، ماذا
> تتركه، وماذا يجب أن يبقى في سجل التدقيق بعدها.

> ⚠ **إعادة الفتح لا تفتح التشغيل المجمّد.** الشهر يعود إلى حالة `reopened` على صفّه نفسه؛
> إعادة الفتح تُعلّم **كل تسويات الشهر `superseded`** وتبدأ **تسلسل تشغيل جديداً**، لكن
> نسخة الصرف المجمّدة (`frozen`) تبقى كما هي، وكشوفها غير قابلة للتعديل (SQLSTATE P5004،
> [0514:36-51](../../../api/db/migrations/0514_frozen_run_immutable.sql)). المال المصروف
> فعلاً لا يُسترد بإعادة الفتح؛ تصحيحه **فروقات** في فترة لاحقة.

## 1. الإقفال كان خطوتين — وإعادة الفتح خطوة ثالثة برمز سبب

1. **الاقتراح**: `POST /api/payroll/periods/{periodId}/propose-close` بصلاحية
   `payroll.period.propose_close`، بجسم `{reason_code_id?, note?}`
   ([payroll-period.controller.ts:64-75](../../../api/src/money/payroll/payroll-period.controller.ts)).
   يُقبل فقط وفترة حالتها `open` أو `reopened`؛ يحصر البنود الحاجبة ويُرفض بها
   **409 `BlockingItems`** قائمةً بالنوع والمالك (A-19)
   ([periods.service.ts:50-86](../../../api/src/money/payroll/close/periods.service.ts)،
   [close/support.ts:154-218](../../../api/src/money/payroll/close/support.ts)).
2. **الاعتماد**: بعد تجميد النسخة النهائية في P-2، تسوية القسائم في P-12 وتجهيز ملفات P-10،
   يوافق فاعل **مختلف** عن المقترح (وإلا **409 `SameActor`**). يعيد P-11 التحقق من الجاهزية،
   ثم يضبط `status = 'closed'`, `approved_by`, `approved_at`, `closed_at`, `snapshot_run_id`
   إلى النسخة المجمّدة نفسها؛ لا يجمّد النسخة عند الإقفال
   ([periods.service.ts](../../../api/src/money/payroll/close/periods.service.ts)).
3. **إعادة الفتح**: `POST /api/payroll/periods/{periodId}/reopen` بصلاحية
   `payroll.period.reopen` (أعلى صلاحية) بجسم `{reason_code_id, note?}` — رمز السبب
   **إلزامي** (`reopenPeriodSchema` يرفض غيابه 422؛ والخدمة تعيد التحقق defensively)
   ([periods.service.ts:146-171](../../../api/src/money/payroll/close/periods.service.ts)،
   [periods.ts:66-71](../../../packages/contracts/src/payroll/periods.ts)).
   تُقبل إعادة الفتح على فترة حالتها `closed` فقط.

## 2. ماذا تفعل إعادة الفتح بالضبط — في معاملة واحدة

1. على صفّ `accounting_period` نفسه:
   `status = 'reopened'`, `reopened_by`, `reopened_at`, `reopen_reason_code_id`,
   و**`reopened_count = reopened_count + 1`**
   ([periods.service.ts:172-178](../../../api/src/money/payroll/close/periods.service.ts)،
   [0502:33-46](../../../api/db/migrations/0502_accounting_period.sql)).
   الشهر يبقى صفّاً واحداً لكل (قسم، شهر) — `accounting_period_department_month UNIQUE`
   ([0502:55-56](../../../api/db/migrations/0502_accounting_period.sql)).
2. **كل تسويات الشهر** (`period_ref = year_month`) تتحول إلى `status = 'superseded'`
   ([periods.service.ts:183-189](../../../api/src/money/payroll/close/periods.service.ts)).
   لا حذف؛ حالة فقط (INV-10).
3. **حدث تصحيح معلَّق لمرحلة الفوترة (phase 7)**: يكتب التدقيق
   `phase_7_correction_event = {kind: 'accounting_period_reopen', year_month, department_id}`
   في حقل `after` — إعادة الفتح تقول إن تصحيحاً **مستحق** ولا تكتبه بنفسها (INV-19)
   ([periods.service.ts:190-207](../../../api/src/money/payroll/close/periods.service.ts)).
4. **التدقيق**: حدث `audit_event` بـ`entity_type = 'accounting_period'`, `entity_id`,
   `action = 'update'`, و`reason_code_id` المطلوب، مع `before: {status: 'closed'}` و
   `after` أعلاه ([periods.service.ts:190-207](../../../api/src/money/payroll/close/periods.service.ts)).
   هذا ما تعرضه **خط الزمن** على P-11 عبر `GET /api/audit?entity_type=accounting_period&entity_id=`
   ([P11Close.tsx:83-95](../../../app/src/pages/payroll/P11Close.tsx)،
   [audit.controller.ts:14-21](../../../api/src/kernel/audit/audit.controller.ts)).
5. **تسلسل تشغيل جديد**: لا تُنشئه إعادة الفتح؛ يبدأ عند أول `POST /api/payroll/runs` على
   الفترة لأن حالتها `reopened` مقبولة عند البدء
   ([service.ts:85-91](../../../api/src/money/payroll/run/service.ts))، و`sequence` يصير
   `max + 1` ([service.ts:150-164](../../../api/src/money/payroll/run/service.ts)).

## 3. ما تتركه إعادة الفتح — وما لا تلمسه

- **نسخة الصرف المجمّدة تبقى مجمّدة ومربوطة**: `accounting_period.snapshot_run_id` يبقى
  يشير إليها، و`payroll_run.frozen = true`, `status = 'frozen'`. لا يوجد مسار لفكّ التجميد.
- **كشوف وبَنود النسخة المجمّدة غير قابلة للتعديل**: أي `UPDATE` على `payslip_line` تحتها،
  وأي تغيير على أموال/هوية `payslip`، يُرفض **P5004**. `payslip.status` و`trace_id` وحدهما
  يتحركان (الصرف بعد الإقفال) ([0514:36-51](../../../api/db/migrations/0514_frozen_run_immutable.sql)).
- **تعليمات الدفع وملفات الدفع لا تلمسها إعادة الفتح**: جداول مستقلة
  ([0510](../../../api/db/migrations/0510_settlement_and_payment.sql))؛ المال المصروف فعلاً
  يبقى مصروفاً، وتصحيحه **فروقات** (بند `settlement_component` على P-7) أو استدعاء ملف
  لم يُصرف بعد (رنبوك 4).

تحقّق من الحالة الكاملة:

```sql
SELECT id, department_id, year_month, status, proposed_by, approved_by,
       proposed_at, approved_at, closed_at,
       reopened_by, reopened_at, reopen_reason_code_id, reopened_count,
       snapshot_run_id
  FROM accounting_period
 WHERE id = '<period_id>';

SELECT id, person_id, period_ref, status, net, net_payable,
       superseded_by_settlement_id
  FROM settlement
 WHERE period_ref = '<year_month>'
 ORDER BY person_id;

SELECT id, version_kind, sequence, status, frozen, resumed_from_run_id,
       rule_snapshot_id, rule_set_version, input_snapshot_id, finished_at
  FROM payroll_run
 WHERE accounting_period_id IS NOT DISTINCT FROM '<period_id>'
 ORDER BY sequence;

SELECT at, actor_id, actor_role, action, before, after, reason_code_id
  FROM audit_event
 WHERE entity_type = 'accounting_period' AND entity_id = '<period_id>'
 ORDER BY at;
```

## 4. إعادة الإقفال بعد إعادة الفتح — من جديد، بفاعلين مختلفين

بعد إعادة الفتح، الفترة `reopened` وتُقبل عند البدء. المسار لإقفالها ثانيةً هو نفسه
من البداية: **اقتراح** بفاعل، ثم **اعتماد** بفاعل آخر. لا «إعادة تفعيل» ولا استرجاع
للإقفال السابق.

> ⚠ **ثغرة معروفة — إعادة تجميع تسوية بعد إعادة الفتح تتصادم مع قيد الفرادة.**
> إعادة الفتح تُبقي صفّ التسوية `superseded` بنفس المفتاح
> `(pay_cycle_id, person_id, period_ref)` ([periods.service.ts:183-189](../../../api/src/money/payroll/close/periods.service.ts)).
> ومسار التجميع يعيد الإدراج لشخص/فترة جديدين فقط بمفتاح مختلف، لأنه إذا وجد صفاً
> **غير** `superseded` أعاده، وإلا **أدرج صفاً جديداً بالمفتاح نفسه**
> ([settlement.service.ts:109-140](../../../api/src/money/disbursement/settlement.service.ts)).
> والقيد `settlement_cycle_person_period UNIQUE NULLS NOT DISTINCT` لم يُخفَّض
> ([0510:66-69](../../../api/db/migrations/0510_settlement_and_payment.sql))، وعمود
> `superseded_by_settlement_id` **لا يُكتب في أي مسار** (يُقرأ فقط في
> [disbursement/support.ts:114](../../../api/src/money/disbursement/support.ts)). عملياً:
> **إعادة تجميع تسوية الشهر نفسه لشخص نفسه ستفشل بخطأ فرادة (23505)** — لا تعتمد على
> الجملة في تعليق الخدمة ([periods.service.ts:179-182](../../../api/src/money/payroll/close/periods.service.ts))
> قبل أن تُراجع مع فريق التطوير. الفروقات على P-7 تبقى المسار الآمن للتصحيح بعد الإقفال.

## 5. ما ستراه، وما لا تفعله

**ما ستراه:** على **P-11** `/payroll/close` (صلاحية `payroll.period.read`) الصفّ يعود
«معاد فتحه»، وعدّاد الإعادة يزيد، وخط الزمن يُظهر حدث إعادة الفتح برمزه السبب
([P11Close.tsx:44-60 و89-95](../../../app/src/pages/payroll/P11Close.tsx)). تسويات الشهر
تظهر `superseded`. تشغيل جديد يبدأ بتسلسل أعلى، ونسخة الصرف القديمة تبقى «مجمَّدة».

**لا تفعل هذا أبداً:**

- **لا تفكّ التجميد بيدك** (`UPDATE payroll_run SET frozen = false`): العقد
  `payroll_run_frozen_is_status` يربط `frozen` بحالة `frozen`
  ([0503:68-70](../../../api/db/migrations/0503_payroll_run.sql))، ثم يرفض زناد P5004 أي
  تعديل لاحق على الكشوف — والأسوأ أنك تكون قد أفسدت الدليل.
- **لا تحذف تسوية ولا كشفاً ولا وصفّ فترة** (`DELETE` محرَّم؛ INV-10). إعادة الفتح تُعلِّم
  `superseded` ولا تحذف.
- **لا تكتب `settlement.status` بيدك** لتُعيد تسوية للخدمة؛ المسار إعادة تجميع شرعية — لكن
  راجع الثغرة في §4 أولاً.
- **لا تكتب `settlement.net_payable`** (بوابة `tajwal.settle_write`، P5002) ولا تُعدّل بنداً
  على تشغيل مجمّد (P5004) ([0510:97-121](../../../api/db/migrations/0510_settlement_and_payment.sql)،
  [0514:36-51](../../../api/db/migrations/0514_frozen_run_immutable.sql)).
- **لا تعِد فتح شهر بلا رمز سبب**: الرمز إلزامي في المخطّط والخدمة معاً، والحدث بلا سبب
  «قرار بلا صاحب».
- **لا تعتبر إعادة الفتح تصحيحاً محاسبياً بحد ذاتها**: هي تعلن أن التصحيح **مستحق**
  (`phase_7_correction_event`) ولا تكتب بنداً. التصحيح الفعلي إمّا فروقات على P-7 وإمّا
  تشغيل جديد + تسوية، حسب ما تقرّره.

## المرجع السريع

| الخطوة | الشاشة / المسار | الصلاحية |
|---|---|---|
| قراءة مصفوفة الفترات | P-1 · `GET /api/payroll/periods?site=&from=&to=` | `payroll.period.read` |
| اقتراح الإقفال | P-11 · `POST /api/payroll/periods/{id}/propose-close` | `payroll.period.propose_close` |
| اعتماد الإقفال | P-11 · `POST /api/payroll/periods/{id}/approve-close` | `payroll.period.approve_close` |
| إعادة الفتح | P-11 · `POST /api/payroll/periods/{id}/reopen` (`{reason_code_id, note?}`) | `payroll.period.reopen` |
| خط الزمن/التدقيق | P-11 · `GET /api/audit?entity_type=accounting_period&entity_id=` | `audit.audit_event.read` |
| تشغيل جديد | P-2 · `POST /api/payroll/runs` | `payroll.run.compute` |
| فروقات | P-7 · `POST /api/settlement-components` | `payroll.settlement_component.write` |
