# مراجعة العميل — الفوترة، المرحلة 7

هذه ورقة مراجعة لصاحب العمل. القيم أدناه مقروءة من قاعدة `tajwal_test_w3t17` بعد `seedAll()`، مع موضع كل قيمة في قاعدة البيانات أو قاعدة القرار. أي قيمة موسومة «غير مؤكدة» تحتاج اعتماداً من الجهة المالكة.

## قائمة بوابة الخروج: القيم المسلّمة

| # | البند | القيمة المقروءة من قاعدة البذور | موضعها |
|---|---|---|---|
| 1 | رقم الفاتورة والضريبة والعملة ودقة المبلغ (DD-10) | الرقم `INV-YYYY-NNNN` ويُخصص عند الإصدار؛ الضريبة `16%`، العملة `JOD`، وإجمالي المستند بثلاث منازل عشرية. علامة شروط الفوترة غير المؤكدة مفعّلة على العقود السبعة. لا توجد أرقام تسلسل أو فواتير صادرة في قاعدة البذور بعد. | `invoice` و`document_number_sequence`؛ `invoice_template.layout.number_format = '#,##0.000'`؛ `commercial_contract.tax_rate`, `currency`, `billing_terms_unconfirmed`؛ PD-502 |
| 2 | سياسة تصحيح الفاتورة (DD-18) | الافتراضي `next_period_adjustment`. عمود العقد `correction_policy` فارغ في العقود السبعة، لذلك يرث الافتراضي العام؛ السياسة موسومة غير مؤكدة. | مجموعة النظام النشطة v1؛ قاعدة `correction_policy` على قالب v2؛ `commercial_contract.correction_policy` |
| 3 | الاعتراف بالعطلات عند غياب قرار للعقد، ثم لكل عطلة | الافتراضي العام `public_holiday = recognised` للعطلات الموجودة في التقويم، مع `bill_unworked = false`؛ غير مؤكد (DD-8). توجد 83 قاعدة عقد/عطلة: 75 معترفاً بها كعطلة، و8 في العقد `CNT-2026-033` تعامل كعمل عادي (`as_worked`). | `rule` / `billing_recognition` قالب v2؛ `client_holiday_recognition` |
| 4 | دفع استحقاق الراحة والعطلة غير العاملة | `bills_rest_pay = true` للعقدين `CNT-2025-188` و`CNT-2026-011` اللذين لديهما عاملون شهريون؛ وبقية العقود الخمسة `false`، ومنها العقود ذات اليوميات فقط. | `commercial_contract.bills_rest_pay`; `billing_recognition` |
| 5 | ساعات الفترات الخاصة وإشارة فرقها | `special_month_billing_face = ratio` للعقدين `CNT-2025-188` و`CNT-2025-204`، و`value` للعقود الخمسة الأخرى. قيمة الفترة الخاصة `special_period_billing_face = accept_adjustment` على العقود السبعة. فرق الساعات الموقّع موجب إذا فوترنا ساعات أكثر من المستحقة للموظف، وسالب إذا فوترنا أقل. | `commercial_contract.special_month_billing_face`, `special_period_billing_face`; spec §2.9 |
| 6 | تعريف انحراف الروستر والتغطية وسعر الفجوة | التغطية = ساعات العمل المسلّمة ÷ الساعات المعلنة؛ الفجوة = المعلن − المسلّم؛ قيمة الفجوة = ساعاتها × سعر الساعة الأساسي. ساعات العمل المسلّمة هي مجموع `actual_seconds` للتصنيفات الحية؛ الساعات المعلنة من عدد المواقع × ساعات الوردية × الأيام؛ وعدد المواقع يجمع `declared_headcount` ويظل `NULL` إذا لم يوجد ربط. انحراف الروستر هو هامش ساعات الإضافي المغطية للمواقع المعلنة: (سعر بيع الإضافي − كلفته) × ساعات التغطية. | PD-496; spec §2.9–§2.10; `billing_classification`, `client_roster_declaration` |
| 7 | إعداد العرض وقبوله والدليل والسعر الخاص بشخص | المسودة بلا رقم صالحة `2026-08-01`–`2026-08-31`؛ المرسل `QUO-2026-9901` صالح `2026-09-01`–`2027-02-28`؛ المقبول `QUO-2026-9902` صالح `2026-06-01`–`2028-04-30` وفيه سطر واحد لشخص بعينه. القبول يتطلب دليل العرض الموقّع. | `quotation`, `quotation_line`; R-24 / PD-499 |
| 8 | أساس فاتورة العينة الفندقية وسعر عامل الخدمة | الأساس المسلّم `computed`. سعر `JT-SV`، الدرجة `D`، للصنف الأساسي هو `3.0000 JOD/ساعة` وعليه علامة `unconfirmed`. فرق العينة الورقية 12,484.9 ساعة والمحسوبة 12,485.5 ساعة ما زال سؤالاً مفتوحاً أدناه. | `commercial_contract.billing_invoice_basis`; `price_list_item.unconfirmed`; R-26 / PD-501 |
| 9 | عائلات الكشوف الثلاثة ومعنى المطابقة | قاعدة المرحلة 7 لا تستورد ملفات كشوف K1–K3. أدلة القبول تقرأ K1 ككشف سعر بيع، وK2 كإعادة احتساب أجر قديم، وK3 كأسعار أقسام؛ تبقى مطابقة معنى هذه الأوراق مع تصنيف العميل قرار مراجعة. | fixtures واختبارات K1–K3 في `api/test/cases/k/`; spec §2.13 |
| 10 | أنواع المواد والخدمات غير العمالية وتكلفتها | الأنواع الخمسة: مواد، عدد وأدوات، آليات، سقالات، حراريات. يوجد 10 أصناف: 2 آليات، 3 مواد، 2 حراريات، 2 سقالات، 1 عدد وأدوات. تكلفة الوحدة فارغة في الأصناف العشرة. | `non_labor_kind`, `non_labor_item.cost_rate`; seed-data `NON_LABOR` |
| 11 | أساس التكلفة للربحية | `gross_plus_employer_ss` على العقود السبعة. | `commercial_contract.cost_basis` |
| 12 | العمل الإضافي غير المصرّح به | الافتراضي `ot_authorization.mode = required` والحد `0.0000` ساعة؛ الإضافي غير المصرح به يبقى معلّقاً حتى تسويته. هذا الاختيار نفسه غير محسوم مع صاحب العمل. | `rule` / `ot_authorization`; `billing_line.hold_reason`; PD-484 |
| 13 | موافقة العميل قبل الإصدار ومن يستطيع تجاوزها | موافقة العميل مفعّلة على 5 من 7 عقود (`CNT-2025-188`, `CNT-2025-204`, `CNT-2026-011`, `CNT-2026-021`, `CNT-2026-045`) ومطفأة على عقدين (`CNT-2026-007`, `CNT-2026-033`). التجاوز للمسؤول التجاري أو المدير العام فقط. | `commercial_contract.client_approval_enabled`; مصفوفة الصلاحيات؛ PD-497 |
| 14 | قبول شكل كشف الفوترة والعروض | توجد 7 قوالب فواتير، وكلها تجمع بحسب المسمى × صنف الساعات، باللغة العربية، مع عرض ثلاث منازل عشرية. ملف التصنيف الخاص اسمه `CHECKOUT` بلا اسم عميل، ويحتوي نطاقات خروج وليل. عينة B-7 فيها العروض الثلاثة المذكورة أعلاه. | `invoice_template.layout`; `site_profile` `CHECKOUT`; قواعد `classification_source` و`billing_ot`; spec §6 |

تنبيه: `special_month_billing_face` يخزن نمط تعديل السعر (`value` أو `ratio`)؛ اختيار وجه فوترة الفترة الخاصة موجود في `special_period_billing_face` (`accept_adjustment` في العقود المزروعة). هذا التمييز يتبع PD-491.

## Found while building phase 7

يرجى الإجابة أو تأكيد كل بند على حدة. العمود الأخير يربط السؤال بالقرار الفني أو دليل التحقق.

| # | سؤال لصاحب العمل | Technical note |
|---|---|---|
| 1 | إذا استخدمنا وقت الانصراف أو التقويم لتصنيف اليوم، هل تقبلون أن يظهر أثر التصنيف نفسه في حساب الراتب والفاتورة معاً؟ | PD-483: one persisted classification output feeds both payroll and billing. |
| 2 | في عقد العينة الفندقية، هل نعتمد أن الإضافي يبدأ بعد 8 ساعات، وتكون نطاقات وقت الخروج والليل للمراجعة فقط؟ | R-18 / PD-487: checked over 1,265 worked rows; Regular 8,655.5 h, OT 2,071 h, OT-Holiday 1,759 h; bands are cross-checks. |
| 3 | هل تُحسب ساعات يوم الراحة ضمن صنف «إضافي عطلة»؟ | PD-485: rest-day hours map to `overtime_holiday`. |
| 4 | هل تعريف التغطية مناسب: ساعات العمل الفعلية مقارنة بالساعات المعلنة، والفجوة بسعر الساعة الأساسي؟ | PD-496: live `billing_classification.actual_seconds`; NULL `declared_posts` when unmapped; spec §2.10. |
| 5 | هل توافقون أن تعديل الشروط التجارية يتم من شاشة العقد التجاري A-1، وليس من شاشة الموارد البشرية؟ | PD-492: A-1 owns commercial terms. |
| 6 | في كشف K1، هل نعرض أسعار العاملين الملصقة باعتبارها ناتج قسمة مستنتجاً من الأجر والساعات، لا سعراً محفوظاً مستقلاً؟ | K1 fixture: pasted worker rates are implied quotients. |
| 7 | في كشف K2، هل هذه الأرقام 248 و260 و280 افتراضات للحساب فقط، مع أنها غير محفوظة كرواتب في قاعدة البيانات؟ | K2 fixture: salary inputs 248/260/280 are not stored. |
| 8 | في كشف K3، هل نتعامل مع قيم AG وAH الملصقة كثوابت في الورقة، لا كساعات محسوبة من النظام؟ | K3 fixture: AG/AH are pasted constants. |
| 9 | هل نعتمد تقريب مدة الورقة الموقّعة بالحذف إلى عُشر الساعة؛ مثلاً 6:57 تصبح 6.9 ساعة؟ | Signed-sheet parser truncates to `partial_hour_unit = 0.1`. |
| 10 | إذا أُدخل استخدام مادة متأخراً، هل نقيمه بسعر النسخة السارية في تاريخ الاستخدام؟ | Dated non-labor pricing: effective-dated version selected by usage date. |
| 11 | عند قبول عرض سعر، هل نغلق نسخة قائمة الأسعار عند تاريخ السريان وننشئ النسخة الجديدة مع الاحتفاظ بتاريخ الانتهاء الأصلي؟ | R-24 / PD-499: accepted quotation supersedes its source from `valid_from`, preserving the source end date on the new version; the seeded accepted version is `2026-06-01` to `2028-04-30`. |
| 12 | هل توافقون أن سنة رقم الفاتورة تتبع سنة إصدارها، حتى لو كانت فترة العمل في سنة أخرى؟ | PD-502: `INV-YYYY-NNNN` uses the issue instant's year in Asia/Amman. |
| 13 | هل نعتمد أن طلب استبدال فاتورة يحتاج موافقة شخص ثانٍ غير من أعد الطلب؟ | R-23 / PD-498: second-person approval is required. |
| 14 | عند اختيار قبول تعديل ساعات الفترة الخاصة، هل تُفوتر الساعة التي تتجاوز الروستر المخفّض كإضافي؟ | R-28: under `accept_adjustment`, hours beyond the reduced roster bill as overtime. |
| 15 | هل نعتمد الحذف عند نصف السنت تماماً، حتى يكون الناتج أقل بسنت واحد من التقريب المعتاد؟ | R-6: truncation; K1 rows 5, 8, 16, 18, 26 show the one-cent difference. |
| 16 | هل يجوز أن يحتوي إشعار دائن تصحيحي على سطر موجب عندما يكون التصحيح زيادة مستحقة؟ | Correction credit notes may carry positive lines. |
| 17 | للعقد ذي السعر الشهري المقطوع، هل نختار السعر الساري في أول يوم من فترة الفاتورة؟ | R-30: monthly lump-sum price resolves on the period's first day. |
| 18 | هل نعتمد أن مسودة الفاتورة البديلة الناتجة عن الاستبدال لا يمكن إلغاؤها؟ | Supersede replacement draft is not cancellable. |
| 19 | في مثال العينة، أي مجموع ساعات نعتمده للفوترة: الرقم الموقّع 12,484.9 أم المحسوب 12,485.5؟ وإذا اعتمدنا الورقي، كيف تُدخلون الإجمالي «كما وُقّع»؟ إلى أن تجيبوا، الأساس `signed_sheet` يرفض المعاينة والإصدار. | R-26 / PD-501: no signed-total source exists; `signed_sheet` returns 409 and never falls back to computed. |

## القيم الموسومة غير مؤكدة في قاعدة البذور

هذه قائمة ما قرأته من `notes` في مجموعة النظام النشطة v1، مع العلامات المخزنة على العقود وقائمة الأسعار:

- `qualifying_day`: `any_basic_hours` (DD-3).
- `ot_rule`: لا تدخل البدلات في أساس الإضافي (`ot_base_includes_allowances = false`) (DD-4).
- `income_tax`: مصدر الشرائح جدول؛ مصفوفة الشرائح داخل القاعدة فارغة، واعتماد المحاسب مطلوب (DD-5).
- `eos`: `wage_base = last_basic_wage`, `months_per_year = 1`, `enrolled_service_share = 0.0000`, ولا استحقاق عن مدة ما بعد التسجيل (`accrue_after_ssc_enrolment = false`) (DD-6).
- `billing_recognition`: العطلة العامة المعترف بها عند غياب قرار للعقد؛ `bill_unworked = false` (DD-8).
- `allowance_proration`: البسط أيام العمل والمقام أيام النمط (DD-14).
- `leave_policy`: نافذة الاستحقاق سنة العقد (`per_contract_year`) (DD-15).
- `rounding`: لا تقريب افتراضيًا؛ تُستخدم ثواني البصمات الدقيقة، وأي تقريب يحتاج إعدادًا صريحًا للموقع أو الملف (OD-6 / PD-697).
- `midnight_ph`: مصدر تقسيم ساعات منتصف الليل هو الإضافي أولاً (`overtime_first`) (DD-17).
- `ot_authorization`: المطلوب تصريح، والحد `0.0000`؛ الاختيار بين التصريح العام والتصريح بعد حد معيّن لم يُحسم.
- `correction_policy`: `next_period_adjustment` كافتراضي عام؛ عمود العقد فارغ ويورثه (DD-18).
- شروط الفوترة على العقود السبعة: الضريبة `0.1600`، العملة `JOD`، والأساس `computed`؛ `billing_terms_unconfirmed = true` يعلّم هذه القيم للمراجعة (DD-10).
- سعر عامل الخدمة `JT-SV`، الدرجة `D`، `regular = 3.0000 JOD/ساعة`، مع `price_list_item.unconfirmed = true`.

## Found by the gate walk (24 Sep 2026)

| # | Item | What the system does now | Question for the owner |
|---|---|---|---|
| W1 | Who may edit the billing classification rules (A-10) | only payroll/HR hold `rules.rule.update`; a project manager sees the B-5 card but not the editor | should the commercial side edit bands/thresholds? |
| W2 | The checkout-time profile | seeded as a draft; applying it on A-11 takes effect from the apply date | which sites use it, and from which date? |
| W3 | A quotation's person-specific rate | shown in the acceptance preview; never as a pending change on an HR screen | confirm that is where it should be reviewed |
| W4 | An internal-auditor login in the demo data | none seeded (U-152 is labelled auditor but is a super admin) | add one for the review sessions? |
