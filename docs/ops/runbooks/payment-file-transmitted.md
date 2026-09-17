# رنبوك 4 — ملف دفع أُرسل إلى البنك

> المراجع الحاكمة: [PRD §7 — الرنبوك الرابع](../../PRD.md) (السطر 2532: «ما الذي يُستدعى؟ ما
> الذي يصير رصيد أمانات؟ ما الذي يصير فروقات الشهر القادم؟»)،
> [spec §2.16 — الصرف](../../phases/phase-5-payroll/spec.md) (السطور 587–592)،
> [spec §1.7 — التسويات والدفع والأمانات](../../phases/phase-5-payroll/spec.md) (السطور 280–351)،
> **PD-379** في [DECISIONS.md](../../phases/DECISIONS.md)،
> و[0510 — التسوية والتعليمة والملف والأمانات](../../../api/db/migrations/0510_settlement_and_payment.sql).
> هذا الدليل لمن أرسل ملف دفع إلى البنك ثم اكتشف خطأً: ما الذي **يُستدعى فعلاً**، وما الذي
> يصير **رصيد أمانات مرئي**، وما الذي يصير **فروقات يكتبها إنسان**.

> ⚠ **الاستدعاء لا يكتب فروقات.** [PD-379](../../phases/DECISIONS.md): الاستدعاء (recall)
> يعلّم الملف `recalled`، ويحوّل التعليمات المتأثرة إلى **«موقف»** مع صفّ
> `suspense_balance` (`source = 'recall'`)، ويُبقي صفّ الملف **دليلاً على ما أُرسل**. أما
> بند الفروقات فهو **فعل بشري على P-7**، لا سطر يكتبه الاستدعاء — «لأن بند التسوية
> التلقائي قرار مالٍ لم يتخذه أحد» ([file.service.ts:44-49](../../../api/src/money/disbursement/file.service.ts)).

## 1. ما الذي أُرسل بالضبط — الدليل أولاً

1. على **P-10 «الصرف وتعليمات الدفع»** `/payroll/disbursement` (صلاحية العرض
   `disbursement.instruction.read`) انظر تعليمات القناة والملف.
2. اقرأ الملف من الخادم: `GET /api/payments/files/{id}/export` بصلاحية
   `disbursement.file.generate` يعيد `{storageKey, sha256}`
   ([disbursement.controller.ts:94-101](../../../api/src/money/disbursement/disbursement.controller.ts)).
   الـ`sha256` هو بصمة البايتات التي خرجت، ويُسجَّل عند التوليد ولا يُعاد توليد الملف في
   مكانه ([0510:228-245](../../../api/db/migrations/0510_settlement_and_payment.sql)).
3. تحقّق من الملف وتعليماته:

```sql
SELECT id, channel, scope_ref, status, instruction_count, total, sha256,
       generated_at, generated_by, transmitted_at,
       recalled_at, recalled_by, recall_reason_code_id
  FROM payment_file
 WHERE id = '<file_id>';

SELECT id, person_id, settlement_id, status, amount, channel,
       payment_file_id, suspense_balance_id,
       held_by, held_at, held_reason_code_id, released_by, released_at
  FROM payment_instruction
 WHERE payment_file_id = '<file_id>'
 ORDER BY id;
```

`payment_file.status ∈ {generated, transmitted, recalled}`، وقيد «استُدعي ⇒ له وقت وفاعل
ورمز سبب» هو `payment_file_recalled_is_complete`
([0510:222-234](../../../api/db/migrations/0510_settlement_and_payment.sql)).

## 2. ما الذي يُستدعى — نطاق الاستدعاء ملفٌ كامل

1. `POST /api/payments/files/{id}/recall` بصلاحية `disbursement.file.recall` بجسم
   `{reason_code_id}` ([disbursement.controller.ts:112-120](../../../api/src/money/disbursement/disbursement.controller.ts)).
2. **`recall` لا يعمل إلا على ملف حالته `transmitted`**؛ ملف `generated` أو `recalled`
   يعيد **409** ([file.service.ts:203-213](../../../api/src/money/disbursement/file.service.ts)).
   ملف واحد = استدعاء واحد؛ لا استدعاء لتعليمة بعينها.
3. ماذا يفعل الاستدعاء، بالترتيب، في معاملة واحدة
   ([file.service.ts:200-248](../../../api/src/money/disbursement/file.service.ts)):
   - يعلّم الملف: `status = 'recalled'`, `recalled_at = now()`, `recalled_by`, `recall_reason_code_id`.
     **يبقى `instruction_count` و`total` كما هما** — دليل على ما أُرسل.
   - لكل تعليمة في الملف: يُدرج صفّ `suspense_balance`
     (`source = 'recall'`, `source_ref = <file_id>`, `reason = 'recall'`,
     `amount = instruction.amount`)، ثم **بالتزامن** يحوّل التعليمة إلى `موقف` مع
     `held_by = <recaller>`, `held_at`, `held_reason_code_id = reason_code_id`,
     `suspense_balance_id = <الجديد>`, و`payment_file_id = NULL`.
     السبب في جمع الخطوتين: قيد `payment_instruction_filed_is_normal` يمنع تعليمة «موقف»
     داخل ملف ([0510:156-158](../../../api/db/migrations/0510_settlement_and_payment.sql))،
     فتُفرَّغ في نفس الـ`UPDATE`.
4. **تعليمة واحدة قبل الإرسال** (ملف لم يُرسل بعد) لا تُستدعى: `POST /api/payments/{id}/hold`
   بصلاحية `disbursement.instruction.hold` بجسم `{reason_code_id}`
   ([disbursement.controller.ts:122-132](../../../api/src/money/disbursement/disbursement.controller.ts)،
   [instruction.service.ts:211-255](../../../api/src/money/disbursement/instruction.service.ts)).
   أما تعليمة **داخل ملف مُرسَل** فالإيقاف عليها يُرفض 409، والمسار الاستدعاء لا الإيقاف
   ([instruction.service.ts:215-224](../../../api/src/money/disbursement/instruction.service.ts)).

**ما ستراه فوراً:** حالة الملف تصير «مستدعى»، وكل تعليماته تظهر «موقف» على P-10، ورصيد
أمانات لكل تعليمة بالمبلغ نفسه. لا شيء حُذف، ولا شيء عُدّل في مكانه.

## 3. قائمة «موقف» — المال يبقى مرئياً لا مبتلعاً

1. على **P-10** قائمة «موقف» مع أرصدة الأمانات، أو مباشرةً
   `GET /api/payments/held?scope=&channel=` بصلاحية `disbursement.instruction.read`
   ([disbursement.controller.ts:171-178](../../../api/src/money/disbursement/disbursement.controller.ts)،
   [suspense.service.ts:19-69](../../../api/src/money/disbursement/suspense.service.ts)).
   كل صفّ = تعليمة + رصيد الأمانات الذي يحجز مالها.
   ملاحظة: `scope` مُرشّح سطحي في هذا الـendpoint بلا عمود تعليمة يقابلها؛ النطاق الفعلي
   هو المحدّد القانوني (legal entity) في `scoped()`
   ([suspense.service.ts:28-30](../../../api/src/money/disbursement/suspense.service.ts)).
2. قائمة التعليمات كلها: `GET /api/payments?scope=&channel=&status=` (نفس الصلاحية).
3. رصيد الأمانات لكل ملف:

```sql
SELECT id, person_id, amount, source, source_ref, reason,
       opened_at, cleared_at, cleared_by, cleared_to_ref
  FROM suspense_balance
 WHERE source = 'recall' AND source_ref = '<file_id>'
 ORDER BY opened_at;

SELECT pi.id, pi.person_id, pi.status, pi.amount, pi.channel,
       sb.id AS suspense_id, sb.amount AS suspense_amount,
       sb.source, sb.cleared_at
  FROM payment_instruction pi
  LEFT JOIN suspense_balance sb ON sb.id = pi.suspense_balance_id
 WHERE pi.status = 'موقف'
 ORDER BY pi.id;
```

## 4. ثم: يعيد الدفع أم يصير فروقات؟ قرار بشري موثّق

المال الآن **موقوف ومرئي**، لكنه لم يُقرَّر بعد. خياران فقط، وكلاهما يحتاج فاعلاً مخالفاً:

1. **إعادة الدفع في هذه الدورة**: أفصح التعليمة عبر
   `POST /api/payments/{id}/release` بصلاحية `disbursement.instruction.release`.
   - **المُحرِّر لا يكون هو من أمسك** (`held_by ≠ released_by`)؛ وإلا **409 `SameActor`**
     ([instruction.service.ts:270-274](../../../api/src/money/disbursement/instruction.service.ts)،
     والقيد `payment_instruction_hold_release_segregated` في
     [0510:149-151](../../../api/db/migrations/0510_settlement_and_payment.sql)).
   - الإفراج يعيد الحالة `normal` ويمسح الرصيد
     (`cleared_at/cleared_by/cleared_to_ref`) ([instruction.service.ts:282-296](../../../api/src/money/disbursement/instruction.service.ts)).
   - ثم **ملف جديد**: `POST /api/payments/files` بصلاحية `disbursement.file.generate` بجسم
     `{scope, channel}` ([file.service.ts:99-169](../../../api/src/money/disbursement/file.service.ts)).
     استعلام الملف يقرأ `status = 'normal'` و`payment_file_id IS NULL` فقط — التعليمة
     «موقف» **لا تدخل ملفاً بحكم الاستعلام نفسه** (INV-13)، والقيد
     `payment_instruction_filed_is_normal` هو الحزام الثاني. صدّر الملف، ثم **أرسل**:
     `POST /api/payments/files/{id}/transmit` (صلاحية `disbursement.file.transmit`؛
     ملف غير `generated` يُرفض 409) ([file.service.ts:176-198](../../../api/src/money/disbursement/file.service.ts)).
2. **عدم الدفع، وتسجيل الفرق**: يكتب إنسان **بند فروقات** على **P-7**
   `/payroll/settlements` بـ`POST /api/settlement-components` بصلاحية
   `payroll.settlement_component.write`، بفئة من A-6 ومبلغ مُوقَّع وفترة مستهدفة وسبب
   ([payroll-component.controller.ts:48-55](../../../api/src/money/payroll/payroll-component.controller.ts)،
   [components.service.ts:308-397](../../../api/src/money/payroll/allowances/components.service.ts)).
   الفترة المستهدفة عادةً **الشهر القادم**؛ فترة مقفلة تُرفض 409.

> ⚠ **ثغرة معروفة — رصيد الأمانات لا يُقفَل ببند الفروقات.** مسار `release` وحده هو من
> يضبط `suspense_balance.cleared_*` ([instruction.service.ts:289-296](../../../api/src/money/disbursement/instruction.service.ts)).
> أما `POST /settlement-components` فيكتب بند `settlement_component` ويعيد اشتقاق totals
> الكشف فقط، ولا يلمس `suspense_balance` ([components.service.ts:308-492](../../../api/src/money/payroll/allowances/components.service.ts)).
> فإذا اخترت مسار الفروقات (بلا إفراج) يبقى الرصيد **مفتوحاً ومرئياً** على P-10 بلا
> `cleared_at`. أفصح عن ذلك في التذكرة، ولا تُغلق الرصيد بتعديل يدوي على الجدول.

## 5. لا تفعل هذا أبداً

- **لا تعدّل ملفاً مُرسلاً ولا تعليمةً داخله في مكانه.** الملف المجمّد/المُرسل دليل: تُعلَّم
  حالته وتُحوَّل تعليماته، ولا تُكتب بايتات ولا مبالغ
  ([file.service.ts:28-50](../../../api/src/money/disbursement/file.service.ts)،
  [0510:237-245](../../../api/db/migrations/0510_settlement_and_payment.sql)).
- **لا تحذف ملفاً ولا تعليمة ولا رصيد أمانات** (`DELETE` محرَّم؛ INV-10).
- **لا تمسح `payment_file_id` بيدك** لتُخرج تعليمة من ملف؛ المسار `recall`/`hold` وحده.
- **لا تكتب `payment_instruction.amount`**؛ القيمة هي `settlement.net_payable`، وكتابة
  مخالفة تُرفض بزناد **P5003** ([0510:179-208](../../../api/db/migrations/0510_settlement_and_payment.sql)).
- **لا تكتب `settlement.net_payable`**؛ بوابة `tajwal.settle_write` (P5002) وحدها
  `settle()` تفتحها ([0510:97-121](../../../api/db/migrations/0510_settlement_and_payment.sql)).
- **لا تُفرج عن إيقافك بنفسك** (INV-14، 409 `SameActor`) ولا تستخدم حساباً آخر للالتفاف على
  الفصل — الفصل مقصود.
- **لا تُرسل ملفاً `generated` مرتين** بلا مراجعة: الإرسال يغيّر الحالة إلى `transmitted`،
  والإرسال الثاني يُرفض 409 لا يُكرّر.

## المرجع السريع

| الخطوة | الشاشة / المسار | الصلاحية |
|---|---|---|
| توليد ملف | P-10 · `POST /api/payments/files` (`{scope, channel}`) | `disbursement.file.generate` |
| تصدير الملف (بصمة) | `GET /api/payments/files/{id}/export` | `disbursement.file.generate` |
| إرسال الملف | P-10 · `POST /api/payments/files/{id}/transmit` | `disbursement.file.transmit` |
| استدعاء الملف | P-10 · `POST /api/payments/files/{id}/recall` (`{reason_code_id}`) | `disbursement.file.recall` |
| قائمة «موقف» والأمانات | P-10 · `GET /api/payments/held?scope=&channel=` | `disbursement.instruction.read` |
| قائمة التعليمات | P-10 · `GET /api/payments?scope=&channel=&status=` | `disbursement.instruction.read` |
| إيقاف/إفراج تعليمة | P-10 · `POST /api/payments/{id}/hold` · `…/release` | `disbursement.instruction.hold` · `.release` |
| تصحيح حقول القناة | P-10 · `PUT /api/payments/{id}/channel-data` | `disbursement.channel_data.write` |
| كتابة فروقات | P-7 · `POST /api/settlement-components` | `payroll.settlement_component.write` |
