# رنبوك 2 — جهاز يصمت خمسة أيام عبر حدّ الشهر

> المراجع الحاكمة: [PRD §9 — الرنبوك الثاني](../../PRD.md) (السطور 2514–2520)،
> [spec §2.2](../../phases/phase-3-attendance/spec.md) (نافذة السحب وواجهة `PunchSource`)،
> و[عقد الأجهزة](../../../packages/contracts/src/attendance/device.ts) (السحب والصحة والتنبيهات).
> هذا الدليل لمناوب العمليات الذي يواجه جهاز بصمة توقّف عن تغذية النظام خمسة أيام
> تعبر نهاية شهر وبداية الذي يليه — وهذا أخطر توقيت، لأن إقفال الشهر قد يمرّ على
> أيام الصمت وكأنها غياب.

> ⚠ **حدّ المرحلة الحالية — اقرأ هذا أولاً قبل أي شيء آخر.**
> زرّ «سحب الآن» على شاشة T-12 (`POST /api/devices/{id}/pull`) **يسجّل محاولة سحب حقيقية
> ويشتقّ النافذة الصحيحة، لكنه لا يسترجع بصمةً واحدة في هذه المرحلة**: محوّل BioTime API
> ما زال كتلة مؤقتة (stub) — بلا بيانات اعتماد يرجع `skipped_no_credentials` ويرفع تنبيه
> `no_credentials`، ومع بيانات اعتماد مُعلَنة يفشل بصوت عالٍ (`failed`) لأن التكامل الحقيقي
> لم يُبنَ بعد ([punch-source.ts:44-59](../../../api/src/operations/attendance/ingestion/punch-source.ts) —
> «never a fake success»، و[pull.ts:191-239](../../../api/src/operations/attendance/devices/pull.ts)).
> **مسار الاسترجاع الفعلي اليوم هو: الحصول على ملف التصدير المطبق من الجهاز واستيراده عبر
> `POST /api/imports` أو وحدة الاستيراد T-5** — لا يجوز أن يُقال إن السحب اليدوي أعاد البصمات.

## 1. الكشف — كيف تعرف أن جهازاً صمت؟

**لا يوجد مؤقّت (scheduler) في هذه المرحلة**: مهمة التنبيه `reconcileDeviceSilence` موجودة
كدالة بلا مجدول وبلا مسار HTTP ([silence.job.ts:7-10](../../../api/src/operations/attendance/devices/silence.job.ts))،
فالكشف مسؤولية المناوب عبر الشاشة، لا عبر إشعار آلي.

1. افتح **T-12 «صحة الأجهزة»** على المسار `/attendance/device-health` (صلاحية
   `attendance.device_health.read`) — الشاشة سلكية على `GET /api/devices/health`
   ([T12DeviceHealth.tsx:17](../../../app/src/pages/attendance/T12DeviceHealth.tsx)).
2. لكل جهاز اقرأ سطر الصحة ([`DeviceHealthRow`, device.ts:334-387](../../../packages/contracts/src/attendance/device.ts)):
   - `silence.state`: `succeeded` (مع `last_success_at` و`silent_for`) · `never_succeeded`
     · `awaiting_credentials` (بلا بيانات اعتماد — **حالة كل جهاز مزروع في هذه المرحلة**،
     راجع [gate.md §3a بند 10](../../phases/phase-3-attendance/gate.md)) · `not_polled`
     (جهاز تصدير/عميل لا يُسحب أصلاً — مثل قارئ FILO عند عطارات، `client_device`).
   - `breaches_silent_hours`: تجاوز مدة الصمت سقف القاعدة المطبقة (`applied_rule`).
   - `consecutive_failures` و`skipped_pulls_since_success` — عدّان منفصلان عمداً.
   - `punches_last_24h`: يُحسب بوقت البصمة `punched_at` لا بوقت الاستيراد، فاستيراد
     تراكمي صباحي لا يجعل الجهاز يبدو سليماً (device.ts:354-359).
   - `open_alerts`: تنبيهات غير مُصفّاة (`cleared_at IS NULL`).
3. سقف الصمت يُضبط من محرّر قواعد التنبيه على **T-12 نفسها** (محرّر القواعد جزء من شاشة
   صحة الأجهزة — [T12DeviceHealth.tsx:82](../../../app/src/pages/attendance/T12DeviceHealth.tsx)؛
   أما A-15 فسجلّ الأجهزة وإدارتها لا قواعدها). القاعدة `silent_hours` افتراضها 6 ساعات
   وسقفها 168 ساعة — سقف الأسبوع موجود **لأن قاعدة تنتظر أطول من خمسة أيام لا ترفع
   تنبيهاً قبل أن يُقفل الشهر الذي خرّبه الصمت** (device.ts:416-421). تذكّر: في البيانات
   المزروعة كل الأجهزة المسحوبة بلا اعتماد، فتظهر `awaiting_credentials` ولا يرتفع تنبيه
   `silent` إطلاقاً — «بانتظار الاعتماد» و«الجهاز مظلم فعلاً» حقيقتان مختلفتان لا تُدمجان.

**سؤال الفرز الأول**: هل الصمت صمتُ جهازٍ أم صمتُ موقعٍ بلا دوام؟ جهاز توقف عن التغذية
في اليوم الثالث يُنتج شهراً يقرأ كأنه 28 يوم غياب، وأول من ينتبه هو الموظف المدفوع له
(device.ts:29-36). إن كان الجهاز `not_polled` فليس هذا الرنبوك — ذلك الجهاز لا يُسحب
بتصميمه وصمته ليس حادثة.

## 2. حفظ الأدلة قبل أي إصلاح

- **لا تُصفِّ أي تنبيه قبل قراءة `detail`** — بطاقة التنبيه تحمل ما رأته (السقف ومدة
  الصمت وآخر نجاح)، وتنبيه لا يقول ما رأى يُصفَّى دون أن يُقرأ (device.ts:481-495).
- سجّل في تذكرة الحادثة: معرّف الجهاز وتسلسله (`serial`)، قيمة `silence` الحالية،
  أرقام `device_pull` الأخيرة وحالاتها، وأول يوم وآخر يوم من أيام الصمت الخمسة.
- سجّل **الفترتين المتأثرتين بالاسم** (`period` بصيغة `yyyy-MM`): صمت من 29 تموز إلى
  2 آب مثلاً يلمس فترة `2026-07` وفترة `2026-08`. هذا يقود الخطوتين 3 و4.
- لا تحذف شيئاً ولا تعدّل سجلات دوام موجودة بيدك — السجلات الموجودة لا تُكتَب فوقها
  أبداً (§5 أدناه)، وأي ملف تصدير تحصل عليه يُحفظ في مخزن الكائنات كدليل بجانب دفعته
  (spec §2.2: «the file is stored under `imports/<batch>/<original name>`»، AD-3).

## 3. إعادة السحب المتداخلة — المسار المسجَّل (يسجّل ولا يسترجع في هذه المرحلة)

نفّذ هذه الخطوة **حتى وأنت تعرف أنها لن تعيد بصمات اليوم**، لأن سجل المحاولة والنافذة
هو أول سؤال يُسأل عند فقدان ليلة («what did we ask for» — device.ts:243-244):

1. على T-12 افتح بطاقة الجهاز واضغط **«سحب الآن»**، أو نادِ `POST /api/devices/{id}/pull`
   (صلاحية `attendance.device.manage`،
   [devices.controller.ts:77-78](../../../api/src/operations/attendance/devices/devices.controller.ts)).
   الجسم `{ "period": "2026-07" }` — و`period: null` تعني الفترة الجارية بتوقيت
   Asia/Amman (device.ts:246-249).
2. **كرّر الطلب لكل فترة متأثرة** — مرة لـ`2026-07` ومرة لـ`2026-08` في مثال الحدّ
   الشهري. لا يوجد مفتاح عدم تكرار على هذا المسار: كل `POST` صفّ `device_pull` جديد
   مستقل، وهذا مقصود — ضغطتان محاولتان موثّقتان بأمانة (PD-255/PD-157،
   device.ts:233-236).
3. كل استدعاء يجيب `201` بصف `device_pull` الحقيقي، وفيه:
   - `window_start` / `window_end`: النافذة التي اشتقّها الخادم — **`[أول الشهر − يوم،
     أول الشهر التالي + يومان]`، وحدّاها ضمنيّان (inclusive)** ([pull.ts:87-97](../../../api/src/operations/attendance/devices/pull.ts)؛
     التعليل في [`PunchSourceWindow`, punch.ts:336-347](../../../packages/contracts/src/attendance/punch.ts):
     النافذة تتداخل عمداً حتى لا تضيع مناوبة ليلية تعبر نهاية الشهر — المتصل يسمّي
     فترةً والخادم يشتقّ النافذة ويسجّلها حتى عند التخطي).
   - `status`: توقّع **`skipped_no_credentials`** إن كان الجهاز بلا اعتماد (ويرتفع
     تنبيه `no_credentials` عند أول تخطٍّ، pull.ts:221-224)، أو **`failed`** برسالة
     تسمّي الفجوة إن كانت الاعتمادات مُعلَنة — فالمحوّل الحقيقي غير موجود بعد
     (pull.ts:205-219). `punch_count` يبقى 0 في الحالتين.
   - `error`: نصّ السبب — انسخه إلى تذكرة الحادثة حرفياً.

**قف وصعّد** إن رأيت `failed` بسبب غير رسالة الاعتماد المعروفة: ذلك خارج نطاق هذا
الرنبوك.

## 4. الاسترجاع الفعلي — استيراد ملف التصدير

1. اطلب من مشرف الموقع **ملف التصدير المطبق** من الجهاز نفسه يغطي أيام الصمت مع هامشها:
   تصدير BioTime (صيغة `Transaction` المعروفة، نافذته المُعلنة في الصف 2)، أو ورقة FILO
   لأجهزة عطارات. اطلب نافذة تغطي `[أول يوم صمت − يوم، آخر يوم صمت + يومان]` على الأقل،
   لنفس سبب تداخل نافذة السحب: ليلة 31 الشهر تُغلَق صباح الأول من الشهر التالي، وعند
   حدّ الشهر قد تحتاج **ملفين أو نافذة تمتد عبر الحدّ**.
2. استورد عبر وحدة **T-5 «وحدة استيراد البصمة»** (`/attendance/import`) أو مباشرة عبر
   `POST /api/imports` (multipart: `file` + `source_kind` + `device_id`؛ صلاحية
   `attendance.import.run` —
   [imports.controller.ts:73-91](../../../api/src/operations/attendance/ingestion/imports.controller.ts)):
   - `source_kind` ∈ `biotime_export` | `filo_xls` | `csv_upload`
     ([`UPLOADABLE_SOURCE_KINDS`, punch.ts:65-69](../../../packages/contracts/src/attendance/punch.ts)).
   - **`device_id` إلزامي للصيغتين الجهازيتين**: تصدير BioTime لا يحمل هوية موقع إلا
     التسلسل، وورقة FILO لا تحمل حتى تسلسل الجهاز؛ والموقع يأتي من `device.site_id`
     ولا يُقبل من الطلب — تسلسل مجهول **يُفشل الدفعة كلها** (punch.ts:84-136، FR-ATT-1).
   - رفع الملف نفسه مرتين آمن ومقصود: البصمة `checksum = sha256(file)` فريدة، فيعود
     `200` مع `result: 'duplicate'` حاملاً الدفعة القائمة — لا دفعة ثانية (punch.ts:294-308).
3. التداخل مع ما وصل سابقاً آمن بالتصميم: المفتاح الطبيعي للبصمة
   `(device_serial, raw_badge, punched_at, punch_state)` يجعل كل صفّ موجوداً سلفاً
   عمليةً خالية الأثر — في تقرير التنظيف يظهر ذلك كعدّاد
   **`punch_events_already_present`** مقابل `punch_events_inserted`، وفي إعادة سحب/استيراد
   متداخلة يكون المُدرَج أدنى بكثير من `row_count` (punch.ts:715-718 و249-253).
4. إن احتجت إعادة تشغيل المعالجة على الدفعة نفسها (بعد إصلاح محلّل مثلاً): لا ترفع
   الملف ثانيةً — استخدم `POST /api/imports/{id}/rerun` مع **`reason` إلزامي** و`reparse`
   عند الحاجة لإعادة قراءة الملف المحفوظ (punch.ts:168-191).

## 5. التحقق والمطابقة

1. على T-5 افتح **تقرير التنظيف** للدفعة (`GET /api/imports/{id}/cleaning-report`):
   - طابِق `window_start`/`window_end` **المُعلنَين في الملف** مع الأيام التي طلبتها —
     صفّ خارج النافذة المعلنة مرفوض كخطأ تحقق L5، والمقارنة بامتداد الصفوف بدل المُعلَن
     غشّ (punch.ts:220-228).
   - اقرأ الهويتين، بدقة مصدرهما (punch.ts:665-679):
     **الهوية الأولى — على مستوى البصمة، تصح دائماً**:
     `punch_events_inserted = kept + duplicates_collapsed + noise_punches_discarded`.
     **الهوية الثانية — `parsed_rows = punch_events_inserted + punch_events_already_present
     + rows_rejected` — تصح فقط حيث الصف الواحد بصمة واحدة** (`biotime_export`،
     `biotime_pull`، `csv_upload`). **في `filo_xls` لا تصح ولا تُختبر عليها**: صفّ FILO
     الواحد يحمل «أول دخول» و«آخر خروج» معاً، فيُولّد الصف المقبول **حتى بصمتين** (في
     corpus آب: 213 صفاً أنتجت 214 بصمة)، وما يصح عبر كل المصادر هو الحدّ الأدنى
     `punch_events_inserted + punch_events_already_present ≥ parsed_rows − rows_rejected`.
     تقرير لا يُغلق حسابياً حيث يجب أن يُغلق هو تقرير يُخفي بصمة.
   - `unpaired_punches_queued` و`orphan_outs_queued`: أطراف المناوبات المقطوعة عند حافتي
     نافذة الصمت ستقع هنا — **هذه بنود طابور مراجعة، لا غياب ولا يوم عمل مُثبت**.
2. اعمل طابور البصمات غير المحسومة: `GET /api/punches/unresolved?device=&period=` —
   لكل فترة متأثرة (punch.ts:532-565).
3. تحقق فرديّاً من عيّنات: `GET /api/punches?person=&date=` (التاريخ **يوم القيد** —
     مناوبة 31 تموز الليلية تُجاب على يوم 31 تموز ولو أُغلقت 1 آب، BR-5، punch.ts:475-485).
4. على مستوى الصحة العامة: `GET /api/metrics/attendance?period=` (صلاحية
   `attendance.metrics.read`) — راقب `pairing.paired_rate` مقابل الهدف `0.9900` وعدّادات
   `device_pulls`، مع ملاحظة أن عدّادات الاستيراد والسحب نافذتها 24 ساعة متدحرجة لا
   الفترة كلها (device.ts:843-933).

## 6. التراجع اليدوي — عندما لا يصل ملف الجهاز

إن تعذّر الحصول على أي تصدير، يُدخل المشرف الأيام الناقصة يدوياً عبر
`POST /api/attendance/manual` (صلاحية `attendance.attendance_record.manage`؛ من T-1
أو من التقاط التابلت الذي يعيد إرسال الحمولة نفسها عند المزامنة —
[manual-entry.controller.ts:52-59](../../../api/src/operations/attendance/grid/manual-entry.controller.ts)):

- **الإدخال من-إلى (from-to) مثل BioTime، لا إجمالي ساعات** — من يكتب «11.5» فقط يكون قد
  اتخذ قرار التقريب في رأسه خارج السجل (record.ts:215-217). بديل `seconds` موجود للسجلّات
  عديمة التوقيت فقط (`times_unknown`).
- **`source_flag` المخزَّن، بدقة** ([enums.ts:150](../../../packages/contracts/src/attendance/enums.ts)):
  - إدخال يدوي عادي لترميم انقطاع: **`يدوي`**.
  - قبول اقتراح الخادم الطازج دون تغيير: **`مقترح`** — والخادم نفسه هو من يقرر الطزاجة:
    اقتراح قديم أو ملتقط دون اتصال يُخزَّن **`يدوي`** مهما قالت الشاشة، لأن العميل لا
    يشهد على طزاجة نفسه (record.ts:306-311 و
    [offline-capture.ts:318](../../../api/src/operations/attendance/offline/offline-capture.ts):
    `!staleReference && accepted_suggestion ? 'مقترح' : 'يدوي'`).
  - **لا توسم أي إدخال يدوي `آلي` أبداً** — `آلي` يكتبه مسار الإسناد الآلي من البصمات
    وحدها ([record-upsert.ts:73](../../../api/src/operations/attendance/records/record-upsert.ts))،
    ووسم يدك باسم الآلة هو بالضبط لبس C6 الذي بُنيت هذه المرحلة ضده.
- **السجل الموجود لا يُكتَب فوقه**: إن كان للثنائية (عقد، يوم) سجل قائم أجاب
  `POST /attendance/manual` بـ`409` حاملاً `AttendanceRecordExistsDetails`، والمسار
  الوحيد هو **التعديل**: `PUT /api/attendance/{id}` بصلاحية `attendance.adjustment.create`
  ورمز سبب إلزامي — يُنشأ صفّ `attendance_adjustment` وتُعاد حساب الطبقة القابلة للدفع
  (record.ts:381-399 وmanual-entry.controller.ts:61-69).
- بعد دخول يدوي لأيام صمت جهاز، توقّع أن تبقى أطراف المناوبات الليلية المقطوعة في
  الطابور حتى تُقرن يدوياً (`POST /api/punches/pair` برمز سبب، بصلاحية
  `attendance.punch.manage` — [punches.controller.ts:52-53](../../../api/src/operations/attendance/ingestion/punches.controller.ts)؛
  العقد في punch.ts:876-896).

## 7. قف وصعّد — شروط الإيقاف

- **فشلت الدفعة بسبب تسلسل مجهول؟** قف — لا ترفع الملف على جهاز آخر «مؤقتاً»: 1,560
  بصمة في موقع خطأ أسوأ من رفع فاشل (punch.ts:99-107). صعّد لتصحيح سجل الأجهزة على A-15.
- **`status: 'failed'` على دفعة الاستيراد؟** اقرأ `error` قبل أي إعادة؛ إعادة رفع الملف
  نفسه تعيد `duplicate` لا إصلاحاً.
- **خلاف على سجل موجود** (موظف يقول دوّنتُ والسجل يقول غير ذلك): لا حذف ولا كتابة فوق —
  مسار التعديل/المراجعة وحده، والقرار يُدقَّق.
- **الشهر اقترب من الإقفال والبصمات لم تصل**: صعّد فوراً إلى الدور المسمّى في
  `escalates_to_role_id` لقاعدة الجهاز (device.ts:412-424) — لا تترك أيام الصمت تدخل
  الإقفال كغياب صامت.

## 8. قائمة إغلاق الحادثة — ما يجب أن يبقى في التذكرة

- [ ] معرّف الجهاز و`serial`، ومدى أيام الصمت، وقيمة `silence` عند الكشف.
- [ ] صفّا/صفوف `device_pull` المسجَّلة **لكلتا الفترتين**: أرقامها، `status`،
      `window_start`/`window_end` الاشتقاقية، ونص `error` حرفياً.
- [ ] رقم كل دفعة استيراد (`import_batch.id`)، و`checksum`، والنافذة المُعلنة في الملف،
      واسم الملف الأصلي المحفوظ في مخزن الكائنات.
- [ ] أرقام تقرير التنظيف بأسماء حقول `CleaningSummary` نفسها: `parsed_rows` ·
      `punch_events_inserted` · `punch_events_already_present` · `rows_rejected` ·
      الطوابير المرفوعة — وإغلاق الهويتين الحسابيتين (§5؛ الثانية على مصادرها فقط).
      على مستوى الدفعة، `import_batch.inserted_count` هو عدد المفاتيح الطبيعية الجديدة
      فعلاً — يقابل `punch_events_inserted` ولا يُخلط بـ`row_count`.
- [ ] كل بنود الطابور الناتجة (`unpaired_punch` / `orphan_out` / `foreign_candidate`)
      محسومة بقرار بشري موثّق، لا مؤجَّلة بلا مالك.
- [ ] تدقيق عيّنة من `source_flag` على الأيام المرمَّمة: لا `آلي` على إدخال يد، ولا
      `مقترح` على اقتراح قديم.
- [ ] حالة التنبيه النهائية: `no_credentials` يبقى مفتوحاً ما دامت الاعتماد غائبة —
      وهذا صحيح ومقصود (PRD §11.3: اعتمادات BioTime تسليمٌ معلّق على العميل)؛ لا
      تُصفِّه إلا بقرار موثّق يقول من تسلّم الاعتماد ومتى.
- [ ] جملة القيد الصريحة في التقرير: **«الاسترجاع تمّ عبر استيراد ملف التصدير، لا عبر
      السحب المباشر — محوّل BioTime API غير مبني في هذه المرحلة»**.

## المرجع السريع

| الخطوة | الشاشة / المسار | الصلاحية |
|---|---|---|
| كشف الصمت وفرزه | T-12 · `GET /api/devices/health` | `attendance.device_health.read` |
| تسجيل إعادة السحب (لكل فترة) | زر «سحب الآن» · `POST /api/devices/{id}/pull` | `attendance.device.manage` |
| استيراد ملف التصدير | T-5 `/attendance/import` · `POST /api/imports` | `attendance.import.run` |
| تقرير التنظيف | T-5 · `GET /api/imports/{id}/cleaning-report` | `attendance.import.run` |
| إعادة تشغيل الدفعة | `POST /api/imports/{id}/rerun` (`reason` إلزامي) | `attendance.import.run` |
| البصمات غير المحسومة | `GET /api/punches/unresolved?device=&period=` | `attendance.punch.manage` |
| يوم موظف بعينه | `GET /api/punches?person=&date=` | `attendance.punch.manage` |
| قرن بصمتين يدوياً | `POST /api/punches/pair` (برمز سبب) | `attendance.punch.manage` |
| مقاييس الحضور | `GET /api/metrics/attendance?period=` | `attendance.metrics.read` |
| إدخال يدوي | T-1 · `POST /api/attendance/manual` | `attendance.attendance_record.manage` |
| تعديل سجل موجود | `PUT /api/attendance/{id}` (409 → هذا المسار) | `attendance.adjustment.create` |
| سجل الأجهزة وإدارته | A-15 `/admin/devices` | `attendance.device.manage` |
| قواعد تنبيه الصمت | محرّر القواعد على T-12 · `GET/PUT /api/devices/alert-rules` | القراءة: `attendance.device.manage` **أو** `attendance.device_health.read` · التعديل: `attendance.device.manage` |
