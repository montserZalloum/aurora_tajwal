# Tajwal — Business Glossary

Plain-language meanings of the terms the system and the company use. Arabic first where the UI is Arabic. "Where used" names the lesson or screen. Add terms as phases progress; never remove one.

## Company and structure

| Term | Plain meaning | Where used | Related |
|---|---|---|---|
| **Client (عميل)** | An industrial company Tajwal supplies labour to (Phosphate/JPMC, Attarat, AMCO, Cementra, GAS, Golden Triangle, Tadamon …). The root every site, department, contract and invoice hangs off. Statuses: نشط active · قيد التجديد renewing · منتهٍ ended; مؤرشف archived. | Ph1 L4, A-1 | Commercial contract, Site |
| **Commercial contract (عقد تجاري)** | The dated agreement with a client fixing billing terms: validity, price list, invoice template, special-month billing face, whether the client must approve sheets, default billability, correction policy, representative re-verification interval. Never edited once started — succeeded. | Ph1 L4, A-1 | Successor contract, Price list |
| **Successor contract (إصدار جديد للعقد)** | A new version of a contract that starts the day the previous one closes, carrying only the changed terms. The only way to amend a started contract. | Ph1 L4 | Half-open range |
| **Site (موقع)** | One physical location of one client (a plant, a yard). Has a code, names, place, coordinates, timezone, optional site profile. Not dated. | Ph1 L5, A-2 | Department, Site profile |
| **Department (قسم)** | A unit inside a site with an open date and, later, a close date. Never deleted; a department that returns is a new record under the same code. Rosters, daily sheets, approval chains and cost centres attach to it. | Ph1 L5, A-2 | Outside the base contract |
| **Outside the base contract (خارج العقد الأساسي)** | Department flag: its work is billed against a work package / alternative price list instead of the client's standard contract rates. | Ph1 L5, L8 | Price-list override |
| **Price-list override (تجاوز قائمة الأسعار)** | The alternative price list referenced by an outside-base-contract department. «قائمة العقد» = no override. | Ph1 L5 | Price list |
| **Work package (حزمة عمل)** | (Created on A-3 with «حزمة عمل جديدة» since 2026-09-21 — super_admin / project_manager.) A discrete scope of billable work for a client, with the client's PO number, a validity period, an optional contract link and an optional budget ceiling. Invoices key on the package. Statuses: نشطة · معلّقة · مكتملة. | Ph1 L8, A-3 | Purchase order |
| **Purchase order / PO (أمر شراء)** | The client's own reference number for a work package. | Ph1 L8 | Work package |
| **Legal entity (كيان قانوني)** | Tajwal itself as a scope level — "everything". | Ph1 L3 | Data scope |
| **Site profile (بروفايل الموقع)** | A ready-made bundle of pay rules named after a known site pattern (الفوسفات shifts · الصيانة daily-wage · المثلث الذهبي daily-wage · الشت داون flat cycle). A new site starts from the nearest profile and adjusts. | Ph1 L1, L5, A-11 | Rule set |
| **Rule set (مجموعة قواعد)** | A versioned, dated set of pay/classification rules; activated by the Admin after a dry run and a completeness check. Senior-admin territory. | Ph1 L1, A-9 … A-12 | Site profile, Configuration completeness |

## Money and rates

| Term | Plain meaning | Where used | Related |
|---|---|---|---|
| **Price list (قائمة الأسعار)** | The rate card of one commercial contract: billing title × grade × hour class → rate, valid from a date. Statuses: مسودة draft (editable) · سارية active (frozen) · مستبدلة superseded. Changed only by copying to a new dated draft. | Ph1 L8, A-4 | Hour class, Billing gap |
| **Hour class (صنف الساعة)** | Billing category of an hour, a closed set of six: أساسي regular · إضافي overtime · إضافي على عطلة overtime on holiday · بدل راحة rest pay · عطلة غير مشتغلة unworked holiday · غير عمالة non-labour. | Ph1 L8 | Price list |
| **Billing gap** | A cell missing from the price matrix. Not a zero price — a gap the billing module will report. | Ph1 L8 | Price list |
| **Premium inversion (انعكاس العلاوة)** | A premium hour class priced below the regular rate on the same row. Flagged, not refused. | Ph1 L8 | Price list |
| **Billing title (مسمى فوتري)** | A job title the client is invoiced for; internal titles (داخلي) never appear on price lists. | Ph1 L6, L8 | Job title |
| **Default rate (سعر افتراضي)** | A dated cost/sale rate per grade that only pre-fills a new employment contract. Never what actually pays or bills. | Ph1 L6, A-5 | Pay rate |
| **Pay rate / billing rate** | On the employment contract: what Tajwal pays the worker / what the client is billed for that worker. (Phase 2.) Since 2026-09-22 the billing half is commercial (A-1 contract / A-4 price list): E-3 shows it read-only and masked by role; HR does not enter it («سعر البيع ليس من هنا»). | Ph2 | Default rate |
| **Half-open range [from, to)** | The dating convention everywhere: the start day is included, the end day is not, so two versions never share a day. | Ph1 L4, L5, L6 | Successor |
| **JOD** | Jordanian dinar; rates carry four decimals, stored exactly as typed. | all | — |
| **Special-month billing face (وجه الفوترة للأشهر الخاصة)** | How a special month (Ramadan, annual maintenance) is billed: قيمة مقطوعة عن الشهر a lump sum, or نسبة من المطلوب a ratio of required hours. A contract term. | Ph1 L4 | Special month |
| **Correction policy (سياسة التصحيح)** | How a billing error found after invoicing is fixed: إشعار دائن credit note, or تسوية في الفترة التالية next-period adjustment. | Ph1 L4 | — |
| **Billable (قابل للفوترة / فوترة افتراضية)** | Whether an hour enters the client invoice at all — separate from whether the worker is paid for it. | Ph1 L4 | — |

## People and access

| Term | Plain meaning | Where used | Related |
|---|---|---|---|
| **Realm (النطاق / المجال)** | Which door you log in through: طاقم تجوال staff (داخلي) or ممثل عميل client representative (خارجي). Separate populations. | Ph1 L2, L3 | External user |
| **Role (دور)** | A named bundle of permissions held for a dated period. Twelve exist (see Ph1 L1). | Ph1 L3, A-13 | Data scope |
| **Data scope (نطاق البيانات)** | Which rows a person may see: legal entity, client, site, department or work package, dated. Fails closed — no grant, no rows. | Ph1 L3 | Role |
| **Field visibility (ظهور الحقول)** | Per role, per sensitive field: ظاهر visible · مقنّع masked (•••) · مخفي hidden (absent). Stricter role wins. | Ph1 L3 | Role |
| **Invited (مدعو)** | Account created, invitation not accepted, cannot log in. | Ph1 L3 | Active |
| **Suspended (موقوف)** | Account blocked — for representatives, re-verification lapsed or the client's contract ended. | Ph1 L2, L3 | Re-verification |
| **Deactivated (معطّل)** | Account archived by an administrator; sessions cut; kept for history. | Ph1 L3 | — |
| **External user / client representative (ممثل العميل)** | The client's own employee who approves or rejects sheets on the client portal. Lifecycle: invited → active → re-verified every N days → suspended on silence or contract end → offboarded. | Ph1 L3, A-18 | Re-verification, Sponsor |
| **Re-verification (إعادة التحقق)** | The periodic (default 90-day) one-click confirmation that a representative still works for the client. «الصمت يُعطِّل» — silence suspends. | Ph1 L3 | External user |
| **Sponsor (الكفيل)** | The Tajwal-side person who vouches for and re-verifies a representative. | Ph1 L3 | — |
| **Offboarding (إنهاء الخدمة)** | Ending a representative's access, with a reason. | Ph1 L3 | — |
| **Delegation (تفويض)** | A dated, scoped stand-in so approval history reads «نيابةً عن» (on behalf of). Never a shared login. | Ph1 L3, later | Station |
| **Reason (سبب)** | The justification (≥ 3 characters) required on sensitive actions (department close, user deactivation, role/scope grants, contract amendment/close, merge, flip confirmation …), written to the audit trail. Archive/unarchive is the exception: A-1 asks for none, A-5/A-6 make it optional, A-8 uses the impact dialog instead (Q-40). | everywhere | Audit |
| **Locked (مقفل)** | A screen outside your permissions, or a record whose period has started / status makes it read-only. | Ph1 L2, L4, L8 | — |
| **Archive (أرشفة)** | The universal soft-delete: keeps the row, removes it from future pick-lists; the list shows it again with «إظهار المؤرشفين/المؤرشفة». Nothing is ever hard-deleted. Since 2026-09-21 clients (A-1), job titles and grades (A-5), lookup values (A-6) and holidays (A-8) have «إلغاء الأرشفة» — the row comes back with its history; a holiday's archive/unarchive is refused for months already in paid payroll. | everywhere | Close, Unarchive |
| **Close (إغلاق)** for a department | Dated equivalent of archiving: sets the close date, keeps the row, needs a reason. | Ph1 L5 | Archive |
| **Master job number (الرقم الوظيفي الموحد / Master ID)** | The one identifier of an employee across all contracts, badges and payslips. Assigned by the system when a person is approved (E-7) or committed (E-8); never typed, never edited, never reused. A draft person has none yet («بلا رقم وظيفي بعد»). | Ph2 L1, L2, E-1, E-2 | Draft person, Identifier chain |

## People: employees, contracts, badges, merge (Phase 2)

| Term | Plain meaning | Where used | Related |
|---|---|---|---|
| **Employee file (ملف الموظف)** | The person's master record: identity, hire date, social security, disbursement channel, identifiers (read-only), documents, notes. Five tabs on E-2. Every opening is written to the audit trail. | Ph2 L3, E-2 | Master job number |
| **Employee register (سجل الموظفين)** | The searchable list of persons (F3 = job-number lookup); the site, attendance type and tag columns come from the person's *live contracts*, not from the person. | Ph2 L3, E-1 | Employment contract |
| **Person status (حالة الموظف)** | مسوّدة draft (field-registered, not yet approved: no job number, no contract) · تحت التجربة probation (every newly approved/committed hire) · نشط active · موقوف suspended · مؤرشف archived. In the inspected version no screen moves a person between these states after creation; «موقوف» does not block rosters or pay. | Ph2 L1, L3 | Draft person |
| **Draft person / temporary file (سجل مسودة / الملف المؤقت)** | A person created by field onboarding and not yet approved by HR. Cannot hold a contract, a badge or receive any payment; approval is what grants the job number. | Ph2 L2, E-7 | Field onboarding |
| **Field onboarding (التسجيل الميداني)** | The tablet flow: name/hire date/site → document photos (هوية / جواز، صورة شخصية…) → OCR assist (a reading that is shown, never decided) → temporary file → «إرسال للاعتماد» → HR «اعتماد ومنح الرقم الوظيفي» or «رفض مع بيان السبب». | Ph2 L2, E-7 | Draft person |
| **Bulk mobilisation sheet (كشف المباشرات)** | One sheet per site/work package/attendance type with up to 2,000 rows (name, national ID or passport, profession, daily wage, start date, readiness, notes). Preview classifies each row (أشخاص جدد · مطابق لسجل قائم · مرشّح تكرار · غير صالح); «تثبيت الكشف» creates a person تحت التجربة *and* one contract per committable row. | Ph2 L6, E-8 | Preview fingerprint |
| **Preview fingerprint (بصمة المعاينة)** | The hash of a previewed sheet (or merge). The commit is refused if anything changed since the preview — re-preview first. | Ph2 L6, L7 | — |
| **Readiness (الجاهزية)** | Per mobilised worker: فحص طبي · تدريب سلامة · معدات. Informational in the inspected version. | Ph2 L6 | — |
| **Employment contract (عقد العمل التشغيلي)** | The dated tuple that makes a person a worker somewhere: site (+ optional department), job title, نوع الدوام, pay rate (ريت أجر الموظف) in the unit that نوع الدوام dictates, overtime eligibility, [from, to). `ساري من` is required and `ساري إلى` is optional. The client's sale rate (ريت الفوترة للعميل) sits on the same row but is NOT HR's to enter — it is owned by the commercial contract (A-1) and the price list (A-4), and shows on E-3 as a read-only cell. A person may hold several contracts at once (two sites); same site+department+title overlap is refused, wider overlaps are saved with a warning. | Ph2 L4, E-3 | Primary contract, Amendment, نوع الدوام |
| **Primary contract (العقد الأساسي)** | The one contract that carries social security, advances and end-of-service for a multi-contract person; exactly one active primary per person; set by HR only. | Ph2 L4 | Employment contract |
| **Attendance type (نوع الدوام)** | Contract field, four values, and the field that DECIDES the pay unit rather than merely describing it: شهري ⇒ per شهر · يوميات ⇒ per يوم · شفتات ⇒ per شهر (the monthly salary the shifts model prorates by المطلوب — E2E-006). Those three are enforced on the server; the roster worked (4×4, 6×1, 12×2, 7×7) changes neither the unit nor the rate. مقطوع (lump sum) is the fourth: its unit is **not yet ruled** (Q-22), so E-3 asks the operator for it, and it is **never eligible for overtime**. Distinct from the person's «معفى من البصمة» flag. | Ph2 L4, L6, E-1 | Fingerprint-exempt, Employment contract |
| **Amendment (تعديل العقد بتاريخ سريان)** | The only way to change a started contract: the old row closes the day before the effective date and a successor row starts on it — «إغلاق وخلَف، لا تحرير في مكانه». Needs a reason. | Ph2 L4 | Successor contract |
| **Contract close (إنهاء العقد بتاريخ)** | Dated ending: «تاريخ الإغلاق» is the first day *not* worked; needs a reason code; the row stays. Moving a person to another site = close + new contract. | Ph2 L4 | Half-open range |
| **Fingerprint-exempt (معفى من البصمة)** | Person-level flag for fixed-salary staff (project managers …): no overtime, no rest-day ratio; hours are documentation only. A targeting attribute for pay rules, not a status. | Ph2 L3, E-2 | Attendance type |
| **Disbursement channel (قناة الصرف المعتمدة)** | How the person is paid: حوالة بنكية · نقداً — أمين الصندوق · شركة صرافة · محفظة إلكترونية · شيك, dated from «تاريخ سريان القناة»; a change is a new dated row, never an edit. | Ph2 L3, E-2 | Successor |
| **Registered insurance wage (راتب الاشتراك المعتمد)** | The social-security wage fixed per person (one subscription however many contracts). Read-only on E-2; masked for supervisory roles. | Ph2 L3 | Primary contract |
| **Identifier chain (سلسلة المعرّفات)** | The ways a person is known to machines: الرقم الوظيفي الموحد · كود كرت العميل (client badge) · معرّف ساعة البصمة (BioTime) · مسلسل كشف خارجي · الرقم الوطني. A badge value is unique only within its scope (device or site) and validity period. | Ph2 L5, E-4 | Badge mapping |
| **Badge mapping (إسناد البطاقة)** | Tying a badge seen on a device to a person from a date («سريان من»); validity is half-open and can be ended («سريان حتى») when a card is replaced. | Ph2 L5, E-4 | Unresolved badge |
| **Unresolved badge (بطاقة غير محلولة)** | A badge that punched on a device but matched no person: map it, mark it «تعود لشركة أخرى», or dismiss it with a reason. In the inspected version this queue is not fed by imports (they go to the attendance review queues — T-7 «بطاقة مجهولة», Phase 5 lesson 03); since 2026-09-23 E-4 also searches by name (the job number stays the key). | Ph2 L5, E-4 | Review queue |
| **Resolution (حلّ الهوية)** | When a punch arrives: badge value + device (or site) scope + date → exactly one person = resolved; none = unknown; several = ambiguous. Never by name; no fallback to a wider scope. | Ph2 L5 | Identifier chain |
| **Device (جهاز بصمة / تسجيل)** | A registered fingerprint/attendance device: serial, model, site, physical position, «مصدر إسناد البطاقة», poll interval. Retired with a reason, never deleted. | Ph2 L5, A-15 | Badge mapping |
| **Duplicate candidate (مرشّح دمج)** | Two live persons sharing a national ID, passport, birth date + phone, or a badge value — never a name alone. Scored; strong pairs are «بانتظار المراجعة», weaker ones «مرشّح ضعيف». | Ph2 L7, E-5 | Merge |
| **Merge (دمج السجلات)** | Moving everything (contracts, identifiers, documents, later attendance and pay) onto the surviving record («السجل الباقي», which keeps its job number) and archiving the other; the old job number redirects. Preview → reason code + note → «تنفيذ الدمج نهائياً»; irreversible. | Ph2 L7 | Preview fingerprint |
| **Financial account (الحساب المالي للموظف)** | Advances, deposits (أمانات), leave balances and the ledger per person. Read-only; written by the payroll phase — a new hire shows zeros. | Ph2 L8, E-6 | — |
| **Onboarding review queue (بانتظار الاعتماد)** | Since 2026-09-21: HR's list of submitted E-7 drafts; a row opens «مراجعة التسجيل» where HR approves or rejects from its own session (or from the notification link). A rejected draft has no resubmit on screen (Q-52). | E-7 | Field onboarding |
| **Document title (اسم الوثيقة)** | Optional name HR gives an uploaded document on E-2, beside «نوع الوثيقة» and «تنتهي في» (since 2026-09-22). | E-2 | Employee file |
| **Derived payment coordinates** | On E-2 the bank and the exchange house are PICKED from A-6; the SWIFT code («رمز السويفت (SWIFT/BIC)») and the house name are filled by the system from that choice, never typed. | E-2, A-6 | Disbursement channel |
| **Overlap badge (عقد متداخل)** | A persistent mark on an E-3 contract row that overlaps another contract: «عقد متداخل — نفس الموقع» or «عقد متداخل — موقع آخر». | E-3 | Employment contract |
| **Sheet denomination rule** | A bulk mobilisation sheet (E-8) carries a DAILY rate, so a sheet whose «نوع الدوام» is شهري or شفتات is refused at preview and commit; يوميات and مقطوع pass. | E-8 | Attendance type |

## Reference lists

| Term | Plain meaning | Where used |
|---|---|---|
| **Job title (مسمى وظيفي)** | A profession with a fixed code. | Ph1 L6 |
| **Grade (درجة)** | A pay/skill tier inside one title; letters are not comparable across titles. | Ph1 L6 |
| **Contract type (نوع العقد)** | دائم permanent · موسمي seasonal · مؤقت temporary · تدريب training. Different from attendance type. | Ph1 L7 |
| **Attendance type** | شهري monthly · شفتات shifts · يوميات daily-wage · مقطوع lump-sum: a fixed field on the employment contract (not a lookup) that DECIDES the pay unit — شهري ⇒ شهر, يوميات ⇒ يوم, شفتات ⇒ شهر; مقطوع's unit is chosen with «وحدة الأجر» and it is never overtime-eligible. See the Phase 2 entry. |
| **Allowance/deduction kind (نوع البدل / الاستقطاع)** | What a pay line is (بدل allowance · استرداد reimbursement · مكافأة bonus · استقطاع deduction) with tax and proration flags; carries no amount. | Ph1 L7 |
| **Settlement category (فئة التسوية)** | A class of manual payroll correction with a direction (يُضاف + / يُخصم −). | Ph1 L7 |
| **Non-labour kind (نوع البند غير العمالي)** | Materials, tools, equipment, scaffolding, refractories billed independently of hours. | Ph1 L7 |
| **Reason code (رمز السبب)** | A short coded reason for adjustments, rejections, closures — its own catalogue, not part of the lookups screen. | later |
| **Holiday block (بلوك العطلة)** | A multi-day holiday stored as N day-rows sharing one block. Since 2026-09-21 a block is «غير مؤكدة» when created and becomes «مؤكدة» with «تأكيد العطلة» (block-level; a calendar with a mix is «تقويم مؤكد جزئياً»); confirmation is governance — the roster effect (work days → PH) happens on save regardless. | Ph1 L9; Ph3 L6 |
| **Impact dialog / paid-payroll lock (تنبيه أثر / مقفلة برواتب مدفوعة)** | Before confirming, unconfirming, archiving or unarchiving a holiday, A-8 previews which patterns, contracts and months it touches; when a touched month is already in paid payroll the action is refused («العطلة دخلت في رواتب مدفوعة للأشهر … — بعد الدفع المسار هو الفروقات أو إعادة فتح الفترة، لا تعديل التقويم»). | Ph1 L9 |
| **Holiday recognition (الاعتراف بالعطلة)** | Per contract: whether and how a holiday is billed (تحتسب كيوم عمل / تحتسب كعطلة / لا تفوتر). Pay effect is company-wide regardless. | Ph1 L9 |
| **PH** | A public-holiday mark on a roster day: work on it pays the holiday premium; the day leaves المطلوب. | Ph1 L9; Ph3 |

## Rosters and required hours (Phase 3)

| Term | Plain meaning | Where | Related |
|---|---|---|---|
| **Shift type (نوع الشفت)** | A daily time window (from, to), whether it crosses midnight (end before start), and an optional **handover moment**; nominal hours are derived from the window. Equal start and end (24 h) is refused. Scoped to a site or global. | R-1 | Handover, Cycle |
| **Handover moment (لحظة التسليم)** | The time inside the window at which one crew hands over to the next. Strictly inside → the boundary day splits (06:00–18:00 handed over at 12:00 = 6 + 6); on the window edge → the whole day transfers («تحويل كامل»). | R-1, R-2, R-11 | Boundary split, Transition day |
| **Cycle (دورة)** | Length in days + an **anchor date** (the phase from which the cycle is counted) + an ordered sequence of pieces (shift × N days or rest × N days) whose days add up to the length; optional **boundary day** (a weekday, requires whole-week cycles). "Alternating" (متبادلة) is simply a sequence with more than one shift, e.g. 7 D / 7 rest / 7 N / 7 rest. The screen can author only one piece (Q-28). | R-2 | Pattern, Generate |
| **Generate (توليد)** | Producing a pattern (one per crew offset) from a cycle over a date range: every day gets a kind (work / rest / public holiday) and seconds; boundary days are split by the handover. Re-running with the same inputs changes nothing («لم يتغيّر شيء — الخطة موجودة مسبقاً بهذه المعطيات»). | R-2, R-4 | Pattern, Crew offset |
| **Crew offset (إزاحة الطاقم)** | Which day of the cycle a crew starts on; crews A and B are the same cycle read at different offsets. R-2 sends offset 0 only. | R-2 | Cycle |
| **Pattern (نمط)** | The generated (or authored) calendar of days for a scope and period; identity = code + site/department + period (BR-14 — R-3 needs «الفترة» to list anything). **Yearly plan** (403-day plan), **monthly slice** (a copy of one month), **date range**. A **personal pattern** («شخصي») belongs to one person. | R-3, R-4 | Pattern day |
| **Pattern day (يوم النمط)** | One date of a pattern: day kind (work / rest / public holiday), seconds, shift, boundary role. Generated days are read-only («النمط … مولَّد من دورة ولا يمكن تعديل أيامه مباشرة»). | R-4, R-7 | PH |
| **Duplicate mark (تعليم كتكرار)** | A human note that pattern X is a cell-for-cell copy of pattern Y (same date, kind and seconds). Moves no assignment, merges nothing, cannot be undone from the screen (Q-31). | R-3 | Pattern |
| **Assignment segment (مقطع الإسناد)** | A contract placed on a pattern for a half-open period [from, to); «مفتوح» = open-ended; the segment's department must equal the contract's (empty for empty). Two segments of one contract never overlap — the system refuses («المقطع المطلوب يتعارض مع …»). | R-5 | Split, Close |
| **Split (تقسيم المقطع)** | Cutting a segment at a date: the first part ends the day before, the second (possibly another pattern) starts on that date. A split on the segment's first day is refused as an overlap. | R-5 | Segment |
| **Close (إغلاق المقطع)** | Setting a segment's exclusive end («حصري — آخر يوم مغطّى هو اليوم السابق لهذا التاريخ.»); the row stays, nothing is deleted. | R-5 | Segment |
| **Flip preview (معاينة الأثر)** | The server's simulation of a flip: cut-over moment, المطلوب and roster hours before/after, indicative pay («تقديري» or «غير محتسب»), transition days, approved days to re-open. It belongs to its maker, expires after 30 minutes, and is refused as stale («المعاينة … لم تعد تعكس حالة النظام الحالية») when anything it depends on changed. | R-6 | Flip |
| **Forward-only (للأمام فقط)** | A flip's effective date may not be earlier than today (Asia/Amman): «تاريخ التطبيق … أقدم من اليوم … — القلب يسري للأمام فقط». Assignments on R-5 are not forward-only (Q-23). | R-6 | Flip |
| **Transition day rule (قاعدة يوم الانتقال)** | What happens on the day the roster flips: «تقسيم عند لحظة التسليم» (outgoing hours before the handover + incoming after, e.g. 6 + 6), «شفت مزدوج» (both shifts' hours, e.g. 18 h — «يتجاوز 16 ساعة — تنبيه لا يمنع»), «راحة إجبارية» (0 h rest). The rule chosen on R-6 wins; the cycle's rule is only the default. Labels differ per screen (Q-33). | R-2, R-6, R-11 | Transition day |
| **Transition day (يوم الانتقال)** | The generated, read-only row a confirmed flip writes for the effective date: outgoing/incoming pattern, the two halves, total, rule. Read first by المطلوب. Corrected only by a later flip. | R-11 | Flip |
| **ساعات الروستر (roster hours)** | The same month walk as المطلوب but *including* public-holiday days. Shown beside المطلوب on R-7. | R-7 | المطلوب |
| **Face (وجه)** | «الرواتب» or «الفوترة» on R-7/R-8: which special-period arithmetic المطلوب uses. Holiday recognition does not change the face. | R-7, R-8 | Special period |
| **Special period (فترة خاصة / شهر خاص)** | A dated window (may cross months, e.g. Ramadan) for a site and optionally one pattern that scales the day's hours by a ratio (0.75 = 12 → 9) or sets explicit hours, with a payroll face and — unless overridden — a billing face that follows the client's contract. Overlapping windows for the same scope/pattern are refused; no archive on screen (Q-36). | R-8 | Face |
| **Client roster declaration (إعلان روستر العميل)** | The client's coverage commitment per commercial contract × department × month: a **declared shift code** (D / N / OFF), a **duty string** («12*2» = 12 hours × two shifts; the first number is the hours), and the **declared headcount** («عدد الموظفين المعلن» on R-9 and R-10). Entered on R-9 with «إدخال إعلان العميل» — typed or «لصق من Excel», no file upload — then «معاينة» → «تأكيد الاستيراد»; the import adds/updates codes and never deletes one. **Mapping** «يقابله النمط الداخلي» to an internal pattern is a separate step afterwards. | R-9 | Variance |
| **Roster variance (فروقات الروستر)** | Declared − on the roster, in headcount («عدد الموظفين المعلن» / «عدد الموظفين على الروستر» / «فرق عدد الموظفين»: distinct employees whose assignment covers at least one day of the month — roster coverage, not employment or payroll status) and hours, per department and month; positive = the client asked for more than the roster covers. «الأثر المسعّر» stays «—» until billing is built. Department-less segments are not counted. | R-10 | Declaration |

## Attendance capture (Phase 4)

| Term | Plain meaning | Where | Related |
|---|---|---|---|
| **Punch (بصمة)** | One read of a badge on a biometric device: badge value, device, instant, direction «دخول» / «خروج». Evidence — never edited; cleaning only marks it. | T-5, T-6 | Pair, Import batch |
| **Import batch (دفعة استيراد)** | One uploaded punch file on T-5 («تصدير BioTime», «ملف FILO (xls)», «رفع CSV»); processed at once through cleaning → identification → pairing → attribution. The same file twice is recognised («الملف مكرّر») and creates nothing. Never deleted. | T-5 | Rerun, Cleaning report |
| **Batch status (حالة الدفعة)** | «مكتملة» (processed, no warnings) · «مكتملة بتحذيرات» (some rows rejected, e.g. outside the file's declared window) · «فشلت» (e.g. an unregistered device serial — nothing processed). «مستلمة» / «قيد التحليل» / «قيد التنظيف» / «مُستبدلة» exist on screen but are practically never seen in this version. | T-5 | Q-47 |
| **Cleaning report (تقرير التنظيف)** | What the system did to a batch, in counts and three tabs: «الصفوف المحجوزة», «الصفوف المُصلحة», «التكرارات المطوية». | T-5 | Quarantine |
| **Quarantined punch (بصمة محجوزة / «محجوز»)** | A punch whose badge the system cannot tie to exactly one person on that day (unknown or ambiguous badge). It is kept, not paid, and opens a review-queue item (Phase 5). Imports do NOT feed E-4's unknown-badge list (Q-18). | T-5, T-6, T-7 | Badge resolution |
| **Rerun (إعادة تشغيل الدفعة)** | Re-processing a batch's stored punches with a mandatory reason — used after a missing badge identifier was added so quarantined punches resolve. Same batch, new run; running it again changes nothing. | T-5 | Quarantine |
| **Pair (اقتران / زوج)** | An IN punch matched to an OUT punch = one worked interval in exact seconds. Methods shown on T-6, e.g. «آلي — تسلسل الحالة», «يدوي — اقتران بصمتين». | T-6 | Unpaired punch |
| **Collapsed duplicate / noise (مطوية كتكرار / مستبعدة كضجيج)** | Cleaning marks: the same direction twice within 3 minutes (the later one is folded), or an IN/OUT pair within 5 minutes (both set aside). Nothing is deleted. | T-5, T-6 | Cleaning report |
| **Unpaired punch / orphan exit (بصمة غير مقترنة / خروج يتيم)** | An IN with no OUT (or the reverse): the day stays open and goes to the review queue; T-6 cannot close an IN without an OUT (Q-47). | T-5, T-6, T-7 | Pair |
| **Attendance record (سجل الحضور)** | One contract × one entry day of hours: from a device pair (source «آلي»), a supervisor entry («يدوي») or an accepted suggestion («مقترح»). The grid shows its PAYABLE hours. | T-1…T-4, T-9 | Source flag |
| **Source flag (المصدر)** | How a record came to exist: «آلي» device (solid underline) · «يدوي» typed by a supervisor (dashed) · «مقترح» the roster suggestion confirmed (dotted) · «مرحّل» from an earlier sheet (double — listed in the legend, nothing produces it in this version). «غير مسجل» on T-2 = no record. | T-1, T-2, T-9 | Suggested fill |
| **Blank ≠ zero (فارغ ليس صفراً)** | An empty cell means «nobody recorded anything»; «0» means «recorded as zero hours». A blank is not an absence and an existing record cannot be blanked. | T-1…T-4, T-10, T-14 | Attendance record |
| **Out-of-roster day (خارج الروستر)** | A record on a day the roster does not call a work day (violet). Its whole day pays nothing until a supervisor presses «قبول خارج الروستر»; acceptance cannot be undone. | T-1, T-2, T-4 | Suggested fill |
| **Daily sheet (كشف الدوام اليومي)** | One department × one day; this entire sheet is the approval subject. T-2 signing submits it to the dated chain that governs its department on that date and locks direct editing. «مقفل» describes that editing lock; it does not mean the approval chain is complete. The separate workflow path records the current station and final completion. | T-2, T-9, T-10, T-16 | Approval chain |
| **Signed daily sheet (الكشف اليومي الموقَّع)** | The printable A4 view of one day's sheet, with its display signature blocks. It is not the workflow approval record: a client station's portal decision is recorded in approval history, while the printed copy remains separate (Q-48). | T-9, C-1/C-2 | Daily sheet |
| **Adjustment vs manual entry (تعديل / إدخال يدوي)** | Typing hours into an EMPTY cell creates a record (capture roles incl. مشرف الموقع). Changing hours of an EXISTING record is an adjustment with «نوع التعديل» («تصحيح» / «تقدير (BR-16)» / «إصلاح»), a reason code and a note — not allowed to مشرف الموقع; taught in Phase 5 lesson 04. | T-1, T-2, T-3 | Reason code |
| **Paste from Excel (اللصق من Excel)** | Pasting a block onto T-1: a preview matched by position («مطابق» / «تغيير» / «تعارض — مقفل» / «قيمة غير صالحة») that writes nothing, then «تطبيق … خلية متغيّرة» with a reason; refused if the month changed meanwhile. | T-1 | Adjustment |
| **Reference slice (شريحة الروستر / البيانات المرجعية)** | The package of people, contracts, roster days, reason codes and leave days a tablet downloads for its site before going offline. Fresh for 7 days (warning from day 5); after that capture continues but suggestions are greyed and records are marked «يدوي». Department-less contracts are not in it. | T-10, T-11 | Outbox |
| **Outbox (الصادر)** | The tablet's queue of signed offline work waiting to be sent. Sent only when someone presses «مزامنة الآن» on T-11 (Q-44); never clear the tablet's browser data while «عمق الصادر» > 0. | T-10, T-11 | Sync conflict |
| **Sync conflict (تعارض مزامنة)** | An offline entry for a day someone already recorded centrally: nothing is overwritten ("never last-writer-wins"); both values wait on T-11 for «اعتماد المحلي» or «اعتماد الخادم». | T-11, T-7 | Outbox |
| **Device health readings (صحة الأجهزة)** | «سليم» · «تحذير» (recent pull failures) · «صامت» (silent longer than the rule, default 6 h) · «بانتظار بيانات الدخول» (no pull credentials — every device in this version) · «لم يُسحب بعد» (a device that is never pulled). | T-12 | Q-45 |
| **Travel-time matrix (مصفوفة أزمنة التنقّل)** | Minimum minutes between two sites; one value per pair (symmetric); blank = «غير مقيَّم» (not checked) ≠ 0. Feeds the «استحالة جغرافية» review item. | A-20 | Q-50 |
| **Three-way comparison (المقارنة الثلاثية)** | T-13 per contract-month: roster hours (the pattern) vs the client's declared roster vs actual payable hours. Two findings only: actual − roster and actual − declared; beyond the tolerance (default 4 h, strictly more) = «تعارض». The pattern-vs-declared gap is the margin, not an error. «لم يُصرَّح» = nothing declared (≠ 0). | T-13 | T-14, R-10 |
| **Roster vs actual (الروستر مقابل الفعلي)** | T-14: the same comparison day by day, per department or per employee, days left-to-right; a day beyond 4 h is ringed red; blank actual = no record. | T-14 | Three-way comparison |
| **Person-day alerts (تنبيهات اليوم الشخصي)** | A person's hours on one entry day across all contracts: over 16 h and over 24 h raise review items; they never block. Only «عمل إضافي غير مفوَّض» and a negative rest gap block the month close. | T-4, T-7 | Review queue |
| **Site supervisor (مشرف الموقع)** | The role that captures and signs daily sheets, inspects punches and runs the tablet — but cannot import files, change an existing record's hours, or register devices. Example: عمر الخطيب at NUR. | Phase 4 | Roles |

## Review, adjustments and overtime (Phase 5)

| Term | Plain meaning | Where used | Related |
|---|---|---|---|
| **Review item (بند مراجعة) / «إجراءات تحت التحقق»** | One finding that needs a human decision (unknown badge, unpaired punch, >16 h day, unauthorised overtime …) with a kind, severity, due time and owner. Lives on T-7 (menu «طوابير المراجعة»); not tied to a period. | Ph5 L1–L3, T-7 | Resolution, SLA |
| **Resolution (الحل)** | The decision that closes a review item — the buttons offered depend on the kind («اقتران», «استبعاد», «إقرار», «تصحيح», «ربط بطاقة», «إسناد إلى عقد», «قبول ضمن هذا الموقع», «إعادة للموقع الأصلي», «اختيار الاحتساب», «إرفاق تفويض», «قبول غير مفوَّض», «إبقاء نسخة الخادم», «تطبيق النسخة غير المتصلة»). It closes the TICKET only; the data change is made on its own screen (Q-62). Final — no reopen; the same problem found later opens a new item. | Ph5 L3, T-7 | Review item |
| **Discard (استبعاد)** | Resolution meaning "this punch is noise / not ours"; the punch stays set aside as evidence. Right for a visitor's badge (1190); wrong for a real punch that lacks its partner. | Ph5 L3 | Unknown badge |
| **Acknowledge (إقرار)** | Resolution meaning "the finding is true, seen, and needs no data change". | Ph5 L3 | Resolution |
| **Due time / overdue / escalation (الاستحقاق / متأخر / تصعيد)** | Each item gets a due time from its rule (default 48 h, then escalation to رئيس القسم); «تصعيد» can be pressed by hand; automatic escalation may not be switched on (Q-60). | Ph5 L2 | SLA |
| **Defer (تأجيل مع سبب)** | Park an item until a date with a reason code; the original due time is kept (it can still read «متأخر»); the note is not saved. | Ph5 L2 | Review item |
| **Blocks the month close (يحجب إقفال الشهر)** | An open item of a blocking kind stops the payroll period close: by default «عمل إضافي غير مفوَّض», «فجوة راحة سالبة», «صافي سالب», «شرائح الضريبة مفقودة», «الروستر يتجاوز اليوم الاسمي». Daily-sheet signing is never blocked. | Ph5 L1, T-7, P-11 | Period close |
| **Adjustment kinds (نوع التعديل)** | «تصحيح» = the record was wrong (capture error); «تقدير (BR-16)» = a human grant beyond what the device shows, always with a note, within the discretion ceiling; «إصلاح» = a pairing repair; «سماح» = automatic lateness grace, never typed. | Ph5 L4, T-1/T-2/T-8 | Discretion ceiling |
| **Discretion ceiling (سقف السماح بالتقدير)** | The most a «تقدير (BR-16)» may raise a day above its DEVICE hours — 1 hour by default; above it the save is refused. | Ph5 L4, T-8 | Adjustment kinds |
| **Adjustment trace (سجل التعديلات)** | The append-only chain of a day's changes (kind, from ← to, reason, actor, time, note). A wrong adjustment is corrected by another, never erased. T-8 shows only the last write of the session. | Ph5 L4 | Adjustment |
| **Workflow return (إرجاع الكشف)** | A reasoned rejection moves a submitted sheet exactly one step back along the path it actually took. An internal holder may edit temporarily when the sheet returns to them; this is not an arbitrary un-sign or a separate recall request. | T-2, T-16, C-1/C-2 | Approval path |
| **Hour buckets (أساسي / إض. مفوَّض / إض. غ.مفوَّض / راحة / عطلة)** | How a day's payable hours are classified centrally: on a work day basic = up to the roster hours, the rest is overtime, authorised or not; work on a rest day is «راحة», on a public holiday «عطلة» (never overtime). Basic + overtime + rest + holiday = actual. | Ph5 L5, T-1/T-4/T-9 | Continuity |
| **Overtime authorisation (تفويض عمل إضافي)** | A dated permission on A-17 covering a person-day, person-period, contract, department or work package, with an optional hour cap, a mandatory supporting document and a reason; the authoriser is the signed-in account and must differ from the requester. Creating it re-classifies at once and closes the matching «عمل إضافي غير مفوَّض» item. Statuses «نشط» / «ملغى» / «منتهٍ». | Ph5 L5, A-17 | Unauthorised overtime |
| **Unauthorised overtime (إضافي غير مفوَّض)** | Overtime with no covering authorisation under a «required» policy: shown as «إض. غ.مفوَّض» and raised as a blocking review item. «قبول غير مفوَّض» on T-7 closes the reminder but leaves the hours unauthorised. | Ph5 L5 | Overtime authorisation |
| **Cap (سقف الساعات)** | The maximum hours an authorisation covers; empty = open cap; 0 is refused («الصفر حظر وليس سقفًا»); hours beyond it stay unauthorised («تجاوز سقف التفويض»). | A-17 | Overtime authorisation |
| **Retroactive authorisation (تفويض بأثر رجعي)** | An authorisation registered after the day was worked — allowed; the T-7 overtime card links to it («منح تفويض بأثر رجعي — A-17»). | Ph5 L5 | Overtime authorisation |

## Approval routing (Phase 6)

| Term | Plain meaning | Where used | Related |
|---|---|---|---|
| **Approval subject (موضوع الاعتماد)** | One daily sheet for one department and date. Employee rows are read as part of that sheet; days are not combined into one approval subject. | Ph6 L1, T-2, T-16 | Daily sheet |
| **Approval chain / station (سلسلة الاعتماد / محطة)** | A dated, ordered route set for a client (its default), a site or a department; the most specific valid one governs each department-day. It begins with the required preparer station and ends with a required station; intermediate stations may be required or skippable. | A-14, Ph6 L1–L2 | Actual path |
| **Next destination (الوجهة التالية)** | The sender's choice among permitted forward stations. A required station cannot be skipped; only the route shown by the picker is available. | T-2, T-16, C-1/C-2 | Approval chain |
| **Actual path (المسار الفعلي)** | The stations the sheet really visited, including skips. Rejection returns to the immediately previous station on that path, not a skipped station. | T-2, T-16, C-1/C-2 | Workflow return |
| **Carry-through (تمرير الاعتماد)** | When one eligible person owns consecutive stations, one action may satisfy each consecutive station; each station decision is still recorded. | T-16, C-1/C-2 | Approval history |
| **Dual approval (اعتماد مزدوج)** | A station that needs two approvals from distinct people. | A-14, T-16 | Station |
| **Change in flight (تغيّر أثناء الاعتماد)** | A change while the sheet waits at a station leaves it at that station and shows a visible change marker. A change after completion invalidates the completed check and restarts the route at the preparer. | T-2, T-16, C-1/C-2 | Fingerprint |
| **Client portal action (إجراء ممثل العميل)** | A client representative may approve or reject at an external station and read the available sheet/history; the portal does not edit attendance data. | C-1/C-2 | Approval history |
| **Payroll approval gate (بوابة اعتماد الرواتب)** | A daily sheet without full-chain completion blocks payment-run start, freeze and close. Audit/post-audit calculations and previews remain available; settlement comes only from a frozen payment-version run. | Ph6 L6, plan §10, PD-656 | Fingerprint |
| **Billing approval gate (بوابة اعتماد الفوترة)** | Incomplete approval on billable attendance sources blocks billing lines, invoice preview and issue, with no override. | Ph6 L6, plan §11, PD-657 | Fingerprint |

## Operations (introduced in Lesson 1; taught in later phases)

| Term | Plain meaning |
|---|---|
| **المطلوب (required hours)** | The month's target hours: the segment's pattern days inside the contract's dates, transition-day overrides read first, public-holiday days excluded, special-period arithmetic applied. Derived, never typed (R-7 says «مشتق — غير مخزَّن»). See the Phase 3 section. |
| **المقترح (suggested fill)** | The roster's hours for a WORK day, pre-loaded into EMPTY cells of the daily sheet (T-2) and the offline sheet (T-10); rest days and public holidays suggest nothing; a device record always wins. Pre-loading writes nothing — the supervisor confirms (Enter / sign) and the record gets source «مقترح». Detailed in the Phase 4 section. |
| **Roster / pattern (روستر / نمط)** | A named schedule of daily hours identified by code + site/department + period (yearly plan, monthly slice or date range); «مولَّد» from a cycle or «مؤلَّف». See the Phase 3 section. |
| **Flip (قلب الروستر)** | Changing the pattern of a site / department / one contract from an effective date (forward-only): preview → confirm; closes the old segments, opens new ones, writes the transition day; re-opens approved days it touches once approval chains exist. See the Phase 3 section. |
| **Review queue (طابور المراجعة)** | An item of doubt about attendance (unpaired punch, unknown badge, >16 h day …) with an owner, a deadline and escalation. Detailed in the Phase 5 section (review item, resolution). |
| **Adjustment / override (تعديل / تجاوز)** | A reasoned, logged deviation from a computed value. Attendance adjustments: Phase 5 section (adjustment kinds, discretion ceiling); P-11's «تجاوز» of a close blocker is a payroll act and is NOT an overtime authorisation. |
| **Approval chain / station (سلسلة الاعتماد / محطة)** | The dated, ordered route a daily sheet follows: the chain of its department, else its site's, else its client's (the most specific valid one on that date). Optional intermediate stations can be skipped, required stations cannot. See the Phase 6 section. |
| **Escalation (تصعيد)** | A queue item or station past its deadline routed to a configured role. |
| **Continuity (الاستمرار)** | basic + overtime + rest-day + holiday hours = actual hours, always. |
| **Entry day (يوم الدخول)** | The calendar day (Amman) of a shift's IN punch; all hours of a midnight-crossing shift belong to it and show once, with a crescent, on that day (Phase 4 lesson 03). |
| **Paid rest allowance (بدل الراحة المدفوعة)** | The weekly-rest entitlement (legacy name: نسبة الجمعة Friday ratio). |
| **Holiday allowance (بدل العطلة)** | 8 fixed hours per public holiday for eligible monthly staff. |
| **Payslip (السلب)** | The detailed salary slip. |
| **Shutdown (الشت داون)** | Emergency mobilisation of hundreds of workers; a free-date pay cycle that may cross months. |
| **المباشرات** | The bulk mobilisation register (name, national ID, profession, daily rate, start date, readiness). |
| **The deal (الديل)** | The start-of-cycle agreement with a lump-sum worker on pattern and target. |
| **Held (موقف)** | A suspended payment; موقف للمخالصة held pending final settlement; تمت المخالصة settled. |
| **على راتبه** | Shutdown dues folded into the person's regular monthly payroll. |
| **فروقات** | Salary-difference settlement lines, positive or negative. |
| **نقل / لم ينقل** | Whether secondary-department hours were transferred into the main payroll. |
| **Exchange house (العلاونة) / wallet (محفظة)** | Payment channels beside bank and cash. Since 2026-09-22 the exchange house is a reference list (A-6 «شركات الصرافة», the seventh list) chosen on E-2 with a picker, never typed; the chosen name is copied onto the disbursement row. |
| **Registered SS wage (راتب الضمان)** | The social-security salary on record; may differ from actual pay. |
| **Period close / reopen (إقفال / إعادة فتح)** | Two-step lock of a department-month (propose → approve by a different person); reopening needs a reason. |
| **Notification centre (مركز الإشعارات)** | The only alert channel — no e-mail. |
