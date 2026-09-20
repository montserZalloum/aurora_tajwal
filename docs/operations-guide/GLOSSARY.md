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
| **Work package (حزمة عمل)** | A discrete scope of billable work for a client, with the client's PO number, a validity period, an optional contract link and an optional budget ceiling. Invoices key on the package. Statuses: نشطة · معلّقة · مكتملة. | Ph1 L8, A-3 | Purchase order |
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
| **Pay rate / billing rate** | On the employment contract: what Tajwal pays the worker / what the client is billed for that worker. (Phase 2.) | Ph2 | Default rate |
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
| **Reason (سبب)** | The mandatory justification (≥ 3 characters) on every sensitive action, written to the audit trail. | everywhere | Audit |
| **Locked (مقفل)** | A screen outside your permissions, or a record whose period has started / status makes it read-only. | Ph1 L2, L4, L8 | — |
| **Archive (أرشفة)** | The universal soft-delete: keeps the row, removes it from future pick-lists. Nothing is ever hard-deleted. | everywhere | Close |
| **Close (إغلاق)** for a department | Dated equivalent of archiving: sets the close date, keeps the row, needs a reason. | Ph1 L5 | Archive |
| **Job number (الرقم الوظيفي)** | The one master identifier of an employee across all contracts and badges. (Phase 2.) | Ph2 | — |

## Reference lists

| Term | Plain meaning | Where used |
|---|---|---|
| **Job title (مسمى وظيفي)** | A profession with a fixed code. | Ph1 L6 |
| **Grade (درجة)** | A pay/skill tier inside one title; letters are not comparable across titles. | Ph1 L6 |
| **Contract type (نوع العقد)** | دائم permanent · موسمي seasonal · مؤقت temporary · تدريب training. Different from attendance type. | Ph1 L7 |
| **Attendance type** | شهري monthly · شفتات shifts · يوميات daily-wage · مقطوع lump-sum: the four pay formulas, a fixed field on the employment contract, not a lookup. | Ph1 L1, L7; Ph2 |
| **Allowance/deduction kind (نوع البدل / الاستقطاع)** | What a pay line is (بدل allowance · استرداد reimbursement · مكافأة bonus · استقطاع deduction) with tax and proration flags; carries no amount. | Ph1 L7 |
| **Settlement category (فئة التسوية)** | A class of manual payroll correction with a direction (يُضاف + / يُخصم −). | Ph1 L7 |
| **Non-labour kind (نوع البند غير العمالي)** | Materials, tools, equipment, scaffolding, refractories billed independently of hours. | Ph1 L7 |
| **Reason code (رمز السبب)** | A short coded reason for adjustments, rejections, closures — its own catalogue, not part of the lookups screen. | later |
| **Holiday block (بلوك العطلة)** | A multi-day holiday stored as N day-rows sharing one block. | Ph1 L9 |
| **Holiday recognition (الاعتراف بالعطلة)** | Per contract: whether and how a holiday is billed (تحتسب كيوم عمل / تحتسب كعطلة / لا تفوتر). Pay effect is company-wide regardless. | Ph1 L9 |
| **PH** | A public-holiday mark on a roster day: work on it pays the holiday premium; the day leaves المطلوب. | Ph1 L9; Ph3 |

## Operations (introduced in Lesson 1; taught in later phases)

| Term | Plain meaning |
|---|---|
| **المطلوب (required hours)** | The month's target hours = sum of the roster pattern's days, PH days excluded. Derived, never typed. |
| **المقترح (suggested fill)** | Auto-filled attendance from the roster (a 12-hour-shift worker gets 12); the supervisor edits exceptions only. |
| **Roster / pattern (روستر / نمط)** | A named schedule of daily hours scoped to a site/department and month. |
| **Flip (قلب الروستر)** | Changing a pattern from a date; re-opens approved days it touches. |
| **Review queue (طابور المراجعة)** | An item of doubt about attendance (unpaired punch, unknown badge, >16 h day …) with an owner, a deadline and escalation. |
| **Adjustment / override (تعديل / تجاوز)** | A reasoned, logged deviation from a computed value. |
| **Approval chain / station (سلسلة الاعتماد / محطة)** | The ordered stops a record passes (supervisor → HR → payroll intake, optionally a client station). |
| **Escalation (تصعيد)** | A queue item or station past its deadline routed to a configured role. |
| **Continuity (الاستمرار)** | basic + overtime + rest-day + holiday hours = actual hours, always. |
| **Entry day (يوم الدخول)** | The date all hours of a midnight-crossing shift belong to. |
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
| **Exchange house (العلاونة) / wallet (محفظة)** | Payment channels beside bank and cash. |
| **Registered SS wage (راتب الضمان)** | The social-security salary on record; may differ from actual pay. |
| **Period close / reopen (إقفال / إعادة فتح)** | Two-step lock of a department-month (propose → approve by a different person); reopening needs a reason. |
| **Notification centre (مركز الإشعارات)** | The only alert channel — no e-mail. |
