# رنبوك 3 — معامل قاعدة خاطئ اكتُشف بعد 300 كشف

> المراجع الحاكمة: [PRD §7 — الرنبوك الثالث](../../PRD.md) (السطر 2531)،
> [spec §2.17 — الإصدارات والفرق والإقفال وإعادة الفتح](../../phases/phase-5-payroll/spec.md)
> (السطور 594–609، والنصّ الصريح: «fork the rule set → dry run → activate → new run → diff
> → فروقات for anything already disbursed»)، [spec §2.1](../../phases/phase-5-payroll/spec.md)
> (السطور 379–402)، PD-374 · PD-388 · PD-397 في [DECISIONS.md](../../phases/DECISIONS.md)،
> و[0006 — محرّك القواعد وضمانة عدم التعديل](../../../api/db/migrations/0006_rules.sql).
> هذا الدليل لمن اكتشف أن مجموعة قواعد **مُفعَّلة** أنتجت رقماً خاطئاً على كشوف كثيرة:
> مجموعة القواعد المفعَّلة **لا تُعدَّل** (Guardrail 2)، فالطريق نسخة خلفٌ جديدة ثم تشغيل
> جديد ثم **فروقات** لما صُرف فعلاً. تسلسل يُكتب قبل أن يرتجله أحد الساعة 11 ليلاً.

> ⚠ **الحُكم الأول: هل صُرف المبلغ فعلاً؟** إن لم يكن قد صُرف (لا ملف دفع مُرسَل، لا شهر
> مُقفل) فالإصلاح **نسخة قواعد جديدة + تشغيل جديد**، والتشغيل القديم يبقى دليلاً. وإن كان قد
> صُرف فالتصحيح **بند فروقات في فترة لاحقة**، لأن تشغيل الصرف المجمّد غير قابل للتعديل
> (SQLSTATE P5004، [0514:36-51](../../../api/db/migrations/0514_frozen_run_immutable.sql)).
> لا يوجد «تعديل على التشغيل» في أي من الحالتين.

## 1. حصْر الأثر — ما هو المعامل الخاطئ ومَن لمسه؟

1. على **P-3 «مقارنة الإصدارات»** `/payroll/version-diff` (صلاحية `payroll.run.read`)
   قارن النسختين: `GET /api/payroll/runs/{runA}/diff/{runB}` يعيد لكل شخص/بند
   `{before, after, delta, reason, reason_ref}` ([payroll-run.controller.ts:88-96](../../../api/src/money/payroll/payroll-run.controller.ts)،
   [diff.ts:123-218](../../../api/src/money/payroll/run/diff.ts)). رشّح على
   `reason = rule_set_change` — أي تغيّر `rule_snapshot_id` أو `rule_set_version` بين
   التشغيلين ([diff.ts:133-134 و168-172](../../../api/src/money/payroll/run/diff.ts))،
   و`reason_ref.rule_ids` يسمّي القواعد المعنية.
2. ثبّت المعامل والقاعدة المصدر من الصفّ نفسه:

```sql
SELECT id, version_kind, sequence, status, rule_snapshot_id, rule_set_version, frozen
  FROM payroll_run
 WHERE accounting_period_id IS NOT DISTINCT FROM '<period_id>'
 ORDER BY version_kind, sequence;

SELECT r.id, r.kind, r.template_id, r.priority, r.parameters
  FROM rule r
 WHERE r.rule_set_id = '<rule_snapshot_id>' AND r.archived_at IS NULL
 ORDER BY r.sort_order, r.id;
```

3. حدّد ما صُرف فعلاً قبل أن تختار المسار:

```sql
SELECT pi.id, pi.person_id, pi.status, pi.amount, pf.id AS file_id,
       pf.status AS file_status, pf.transmitted_at
  FROM payment_instruction pi
  LEFT JOIN payment_file pf ON pf.id = pi.payment_file_id
 WHERE pi.settlement_id IN (
   SELECT s.id FROM settlement s
    WHERE s.period_ref = '<year_month>'
 );
```

## 2. انسخ مجموعة القواعد (fork) — لا تعدّل المفعَّلة

1. على **A-9 «إصدارات مجموعات القواعد»** `/admin/rule-sets`، أو مباشرةً
   `POST /api/rule-sets/{id}/fork` بصلاحية `rules.rule_set.fork`
   ([rule-set.controller.ts:108-118](../../../api/src/kernel/rules/rule-set.controller.ts)).
2. الـ`fork` ينشئ **مجموعة جديدة بحالة `draft` و`version + 1`** و`forked_from_id` يشير إلى
   الأصل، وينسخ كل قاعدة إلى **معرّف جديد** (نسخة قواعد لها معرّفاتها؛ النسختان تفترقان من
   لحظة النسخ) ([rule-set.service.ts:206-264](../../../api/src/kernel/rules/rule-set.service.ts)).
   لا يلمس القواعد ولا يحذف شيئاً.
3. سبب وجود النسخ بدل التعديل هو **Guardrail 2**: مجموعة مُفعَّلة غير قابلة للتعديل بحكم
   الزناد `rule_set_freeze`/`rule_freeze` ([0006:126-165](../../../api/db/migrations/0006_rules.sql)).
   أي محاولة تعديل مباشر تفشل؛ النسخ هو المسار الوحيد.

تحقّق:

```sql
SELECT id, name, kind, status, version, forked_from_id, version_hash, effective_from
  FROM rule_set
 WHERE id = '<new_set_id>';
```

## 3. صحّح المعامل على المسودة

1. على **A-10 «محرّر القواعد»** `/admin/rule-editor` (صلاحية `rules.rule.update`) عدّل
   القاعدة المعنية، أو `POST /api/rule-sets/{id}/rules` بصلاحية `rules.rule.create`
   ([rule-set.controller.ts:147-166](../../../api/src/kernel/rules/rule-set.controller.ts)).
   القالب مقصور (enumerated): لا صيغة حرّة.
2. **كل تعديل يحرّك `version_hash` المخزَّن** للمجموعة في نفس المعاملة
   ([rule-set.service.ts:447-458](../../../api/src/kernel/rules/rule-set.service.ts)).
   هذا مقصود: تقرير تشغيل جافٍ سابق يصف قواعد لم تعد موجودة، فلا يجوز الاعتماد عليه.

## 4. اكتمال — ثم تشغيل جاف — ثم فعّل

الترتيب إلزامي؛ الاعتماد يقرأ التقارير المربوطة بالـ`version_hash` **الحالي**:

1. **تقرير الاكتمال** من **A-12 «اكتمال الإعدادات»** `/admin/completeness` أو
   `POST /api/rule-sets/{id}/completeness-check` بصلاحية `rules.completeness_check.run`
   ([rule-set.controller.ts:132-145](../../../api/src/kernel/rules/rule-set.controller.ts)).
   يلزم تقرير **بصفر أخطاء** مربوط بالـhash الحالي، وكل تحذيراتها مُقرّة.
2. **التشغيل الجاف** على **A-9** أو `POST /api/rule-sets/{id}/dry-run` بصلاحية
   `rules.dry_run.run` بجسم `{period}` ([rule-set.controller.ts:179-196](../../../api/src/kernel/rules/rule-set.controller.ts)).
   يلزم تقرير `status = 'complete'` مربوط بالـhash الحالي.
3. **التفعيل**: `POST /api/rule-sets/{id}/activate` بصلاحية `rules.rule_set.activate`
   بجسم `{reason}` ([rule-set.controller.ts:168-177](../../../api/src/kernel/rules/rule-set.controller.ts)).
   الشروط التي يفرضها [activation.service.ts:86-192](../../../api/src/kernel/rules/dry-run/activation.service.ts):
   `DryRunRequired` (تقرير جاف مكتمل للـhash) · `CompletenessErrors` (تقرير صفر أخطاء) ·
   `WarningsUnacknowledged` · ثم **فصل المهام**: المؤلف لا يفعّل مجموعته إن وُجد حساب
   موظف ثانٍ (`AuthorActivatorSame`). التفعيل يجعل السابق `superseded` ويقفل نافذته عند
   `effective_from` الجديدة، ثم تُصبح المسودة `active` من تاريخ اليوم — في معاملة واحدة
   ([activation.service.ts:196-224](../../../api/src/kernel/rules/dry-run/activation.service.ts)).
4. **تحقّق من الانتقال**:

```sql
SELECT id, status, version, forked_from_id, dry_run_report_id,
       completeness_report_id, created_by, activated_by, effective_from, effective_to,
       superseded_by
  FROM rule_set
 WHERE id IN ('<old_set_id>', '<new_set_id>');

SELECT id, rule_set_id, version_hash, status, row_count
  FROM dry_run_report
 WHERE rule_set_id = '<new_set_id>'
 ORDER BY ran_at DESC LIMIT 1;

SELECT id, rule_set_id, version_hash, error_count, warning_count
  FROM completeness_report
 WHERE rule_set_id = '<new_set_id>'
 ORDER BY ran_at DESC LIMIT 1;
```

الجدولان في [0006:246-288](../../../api/db/migrations/0006_rules.sql).

## 5. فرّق مجموعتَي القواعد قبل أن تفعّل

`GET /api/rule-sets/{a}/diff/{b}` بصلاحية `rules.rule_set.read`
([rule-set.controller.ts:120-125](../../../api/src/kernel/rules/rule-set.controller.ts))
يعيد `{added, removed, changed}` — لكل قاعدة تغيّرت: الهدف، الأولوية، نسخة القالب، وكل
معامل بـ`before/after` ([rule-set.service.ts:273-359](../../../api/src/kernel/rules/rule-set.service.ts)).
اقرأ الـ`changed` وثبّت في التذكرة أن المعامل المقصود هو الوحيد الذي تغيّر — قاعدة
«توسّعت» لتشمل فئة جديدة تُقرأ كإضافة + حذف، لا كتغيير.

## 6. شغّل نسخة جديدة وقارن

1. أعد التشغيل من **P-2** `POST /api/payroll/runs` بنفس الفترة وبـ`version_kind` المناسب.
   لاحظ أن `rule_snapshot_id` يُحسب من **تاريخ قرار الفترة** (آخر يوم في شهرها) عند البدء
   ([service.ts:39-42 و116-136](../../../api/src/money/payroll/run/service.ts)).
2. على **P-3** قارن التشغيلين: `GET /api/payroll/runs/{old}/diff/{new}`. توقّع أن
   `reason = rule_set_change` وأن `reason_ref.rule_ids` يسمّي قاعدتك
   ([diff.ts:168-172](../../../api/src/money/payroll/run/diff.ts)).
3. كل فرق آخر (override · settlement_component · transfer · reopened_day · input_change)
   له سببه المُعلن — لا تصفّ الفرق الكلي بجملة «تغيّرت القاعدة» إن كانت الأسباب مختلطة.

```sql
SELECT id, version_kind, sequence, status, rule_snapshot_id, rule_set_version,
       resumed_from_run_id, input_snapshot_id, frozen
  FROM payroll_run
 WHERE accounting_period_id IS NOT DISTINCT FROM '<period_id>'
 ORDER BY sequence;
```

## 7. فروقات لما صُرف فعلاً — بند بشري على P-7

1. على **P-7 «التسويات والفروقات»** `/payroll/settlements`، أو
   `POST /api/settlement-components` بصلاحية `payroll.settlement_component.write`
   ([payroll-component.controller.ts:48-55](../../../api/src/money/payroll/payroll-component.controller.ts)).
   الجسم: `{payslip_id, settlement_category_id, amount, target_period, reason}`.
2. الفئة **من قائمة A-6** (`settlement_category`) لا نصّ حرّ؛ فئة بلا صفّ تُرفض 422،
   وإشارة المبلغ يجب أن توافق `sign` الفئة ([components.service.ts:308-332](../../../api/src/money/payroll/allowances/components.service.ts)،
   [0102:73-85](../../../api/db/migrations/0102_lookups_and_price_lists.sql)).
   البند يُكتب `line_type = 'settlement_component'` مع `settlement_category_id`
   (قيد `payslip_line_settlement_needs_category`، [0504:143-146](../../../api/db/migrations/0504_payslip.sql)).
3. الفترة المستهدفة والسبب ليس لهما عمود: يُسجَّلان في تتبّع البند
   ([components.service.ts:150-204](../../../api/src/money/payroll/allowances/components.service.ts)).
   اكتب السبب بحيث يقول **أي تشغيل** وأي قاعدة أنتجت الرقم الخاطئ.
4. إن كانت الفترة **مقفلة** فالكتابة على كشوفها ممنوعة (`409 PeriodClosed`)؛
   [components.service.ts:132-142](../../../api/src/money/payroll/allowances/components.service.ts).
   الفروقات تذهب إلى فترة **مفتوحة لاحقة**.

```sql
SELECT pl.id, p.person_id, p.period_ref, pl.line_type, pl.amount,
       pl.settlement_category_id, pl.trace_id
  FROM payslip_line pl
  JOIN payslip p ON p.id = pl.payslip_id
 WHERE pl.line_type = 'settlement_component'
   AND p.period_ref = '<target_period>'
 ORDER BY pl.id DESC;
```

## 8. ما ستراه، وما لا تفعله

**ما ستراه:** مجموعة مسودة جديدة في A-9 بـ`version + 1`، وتقرير اكتمال وتقرير تشغيل جافٍ
مربوطان بـ`version_hash` واحد، ومجموعة قديمة `superseded` بـ`effective_to` مضبوط، وتشغيل
جديد بـ`rule_snapshot_id` جديد، ودلتا على P-3 مصنّفة `rule_set_change`، وبند
`settlement_component` على P-7 بمبلغ مُوقَّع وفئة من A-6.

**لا تفعل هذا أبداً:**

- **لا تعدّل مجموعة مُفعَّلة** (`UPDATE rule` / `UPDATE rule_set` على غير المسودة): الزناد
  `rule_set_freeze`/`rule_freeze` يرفضه ([0006:126-165](../../../api/db/migrations/0006_rules.sql)).
  الطريق دائمًا `fork`.
- **لا تفعّل على تقرير قديم**: التفعيل يطالب بتقرير جافٍ **وتقرير اكتمال** بالـ`version_hash`
  الحالي؛ [activation.service.ts:108-159](../../../api/src/kernel/rules/dry-run/activation.service.ts).
- **لا تعدّل كشوف تشغيل سابق**، ولا تحذف صفوفه. الصفّ القديم دليل (PD-374)، والتشغيل
  المجمّد غير قابل للتعديل (SQLSTATE P5004،
  [0514:36-51](../../../api/db/migrations/0514_frozen_run_immutable.sql)).
- **لا تكتب بند فروقات بلا فئة A-6 ولا بمبلغ يخالف إشارة فئتها**
  ([components.service.ts:313-332](../../../api/src/money/payroll/allowances/components.service.ts)).
- **لا تكتب `is_override` بيدك** ولا تعدّل بندًا مباشرةً: بوابة `tajwal.override_apply`
  (P5001) للتجاوز المُعتمَد وحده ([0504:183-216](../../../api/db/migrations/0504_payslip.sql)).
- **لا تُفعّل نسخة قواعد وتظنّ أن تشغيل شهرٍ **سابقٍ مكتمل** سيرى الرقم الجديد.** تاريخ
  القرار للفترة هو آخر يوم في شهرها؛ مجموعة `effective_from = اليوم` لا تحكم شهراً انتهى
  قبل اليوم ([service.ts:116-136](../../../api/src/money/payroll/run/service.ts)). لذلك
  الشهر المُقفل تصحيحه **فروقات**، لا إعادة تشغيل.

## المرجع السريع

| الخطوة | الشاشة / المسار | الصلاحية |
|---|---|---|
| حصْر الأثر | P-3 · `GET /api/payroll/runs/{a}/diff/{b}` | `payroll.run.read` |
| نسخ مجموعة القواعد | A-9 · `POST /api/rule-sets/{id}/fork` | `rules.rule_set.fork` |
| فرق المجموعتين | A-9 · `GET /api/rule-sets/{a}/diff/{b}` | `rules.rule_set.read` |
| تعديل القاعدة | A-10 · `POST /api/rule-sets/{id}/rules` | `rules.rule.create` |
| تقرير الاكتمال | A-12 · `POST /api/rule-sets/{id}/completeness-check` | `rules.completeness_check.run` |
| التشغيل الجاف | A-9 · `POST /api/rule-sets/{id}/dry-run` | `rules.dry_run.run` |
| التفعيل | A-9 · `POST /api/rule-sets/{id}/activate` (`reason`) | `rules.rule_set.activate` |
| تشغيل جديد | P-2 · `POST /api/payroll/runs` | `payroll.run.compute` |
| فروقات | P-7 · `POST /api/settlement-components` | `payroll.settlement_component.write` |
