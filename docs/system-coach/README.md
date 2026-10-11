# مساحة مدرّب تجوال المستقل

للحالات العملية المجهّلة التي يعيد المدرّب استخدامها خلال الرحلة، ابدأ من [الحالة الذهبية](../system-operational-map/learning/EXAMPLES/GOLDEN-CASE.md) وملاحظاتها المرتبطة.

هذه الذاكرة تخص تدريب المالك مع `tajwal-coach` وحده. لا ترث تقدّم `docs/operations-guide/learning/`. يبدأ الاستدعاء من [STATE.yaml](STATE.yaml)، ثم الفهرس والدرس المشار إليهما فقط.

## مواضع الملكية

| الموضع | ما يحفظه |
|---|---|
| `STATE.yaml` | مؤشر الاستئناف والسياق الحالي فقط |
| [journeys](journeys/2026-09-25-run-01/INDEX.md) | تقييم الدليل، ترتيب الأعمال، وتكييفها لبيئة التطوير |
| `journeys/<run>/phases/<phase>/INDEX.md` | الهدف، المتطلبات، المصادر، والدروس المخططة |
| `lessons/<id>.md` | مقدمة المهمة، وحدات التعلّم ونقاط فهمها، ثم معرّفات الخطوات وأدلتها في قسم داخلي |
| [coverage](coverage/INDEX.md) | الحالة المرجعية لكل قدرة؛ الفهارس تلخّص فقط |
| `knowledge/<domain>/<topic>.md` | شرح محقّق قابل لإعادة الاستعمال، مستقل عن تعلّم المالك |
| [issues](issues/INDEX.md) | التناقضات والعوائق المفتوحة |
| [sessions](sessions/2026-09/2026-09-26-initialization.md) | قرارات وتغييرات مؤرخة، وليست نص المحادثة |

## مخطط `STATE.yaml`

- `schema_version`: رقم بنية الملف.
- `updated_at`, `evidence_revision`: وقت آخر حفظ ومراجعة الكود، ولا يعنيان تحديث حالة قاعدة البيانات.
- `active`: معرّفات الرحلة والمرحلة والدرس والخطوة، وكل `*_file` مسار من جذر المستودع.
- `pending`: `kind` (`action`/`confirmation`/`question`/`blocked`/`none`)، نص قصير، والخطوة المرتبطة. يبقى الفعل منتظراً حتى يؤكده المالك.
- `next_action`: وحدة التعلّم التالية ونقطة النقاش المقصودة؛ لا يعني أنها نُفّذت.
- `environment`: حقائق غير سرية ومرجع سياق التطوير؛ `last_observed_at` لا يثبت أن البيانات بقيت كما هي.
- `context`: رموز السجلات والفترة والمرشحات والدور المنتظر؛ تُحدّث بعد التحقق.
- `blockers`, `pointers`: معرفات وروابط موجزة، بلا تاريخ متراكم أو جدول تغطية.

الحالات التعليمية في ملفات التغطية: الفهم `unconfirmed`/`partial`/`confirmed`، والممارسة `not_attempted`/`guided`/`independent`. تحفظ ملفات الدروس أدلة التأكيد (`self_reported` أو `observed`) ولا يرتقي أي مستوى بسبب نجاح اختبار تاريخي. يُحفظ التفصيل أولاً، ثم يُراجع وجود المسارات، ثم يُحدّث `STATE.yaml` أخيراً. إعادة التهيئة لا تمحو تقدماً سابقاً.

## أسلوب الدرس وأسماء السجلات

ابدأ بغرض العمل وسبب أهميته ومكانه في المسار، ثم قدّم وحدة صغيرة تجمع التنقل البسيط وتنتهي بملاحظة ذات معنى أو قرار. اشرح معنى النتيجة قبل الإجراء التالي. لا تجعل خطوات E2E أو معرّفات التتبع نصاً تقرؤه للمالك. السؤال عن النظام يُجاب عنه مع إبقاء موضع التدريب؛ والعودة لا تعيد ما أكده المالك. يحتفظ الدرس داخلياً بمعرّفات `S` وحالاتها وأدلتها.

اسم الشاشة وقسم القائمة يُؤخذان من `app/src/nav/screens.ts` (`titleAr` و`group`). أسماء الشركات والمواقع والأقسام والعقود التجارية تُحفظ مع رموزها ومعرّفاتها في ملفات المعرفة بعد تحقق حديث. أسماء الموظفين والمستخدمين الشخصية لا تُحفظ هنا؛ احتفظ برقم الموظف أو المعرّف فقط، واستخرج اسم العرض وقت الحديث بقراءة فقط بعد فحص أعمدة الجدول المناسب. لا تطبع سلسلة الاتصال أو بيانات شخصية زائدة.

وصفة إعادة التحقق من أسماء الأعمال في قاعدة التطوير (كل الأوامر `SELECT` فقط):

```sh
set -a; . ./.env; set +a
PGOPTIONS='-c default_transaction_read_only=on' psql "$DATABASE_URL" -X -A -c "SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('client','commercial_contract','site','department') ORDER BY table_name,ordinal_position;"
PGOPTIONS='-c default_transaction_read_only=on' psql "$DATABASE_URL" -X -A -c "SELECT c.id,c.name_ar,c.name_en,c.status,s.id AS site_id,s.name_ar AS site_name,d.id AS department_id,d.name_ar AS department_name FROM client c LEFT JOIN site s ON s.client_id=c.id AND s.name_ar='الفوسفات — الشيدية' LEFT JOIN department d ON d.site_id=s.id AND d.name_ar='التعدين — شفت A' WHERE c.name_ar='شركة مناجم الفوسفات الأردنية';"
PGOPTIONS='-c default_transaction_read_only=on' psql "$DATABASE_URL" -X -A -c "SELECT cc.id,cc.client_id,cc.contract_number,cc.status,cc.valid_from,cc.valid_to,cc.supersedes_commercial_contract_id FROM commercial_contract cc JOIN client c ON c.id=cc.client_id WHERE c.name_ar='شركة مناجم الفوسفات الأردنية' ORDER BY cc.valid_from,cc.id;"
```

بدّل شروط البحث للسجل المعني بعد فحص المخطط. للأشخاص استعلم عن رقم الموظف والاسم من `person` أو حساب المستخدم من `user_account` في جلسة القراءة فقط، واستخدم الاسم في الرد دون نسخه إلى هذا المسار. انظر [معرفة العميل](knowledge/D1/client-navigation.md) للقيم التي تحققت في 2026-09-26؛ يعاد فحصها قبل إرشاد يعتمد على سجل قد يتغير.

قاعدة البيانات اليومية `tajwal_dev` على `localhost:5433`، `NODE_ENV=development`، منطقة العمل `Asia/Amman`. منفذ API هو `3000`، ومنفذ تطبيق Vite الافتراضي `5173`. هذه قيم إعداد وليست إثباتاً بأن الخادمين يعملان. فحص البيانات كان باستعلامات `SELECT` في معاملة قراءة فقط يوم 2026-09-26؛ لا تُحفظ أسرار أو سلسلة الاتصال.
