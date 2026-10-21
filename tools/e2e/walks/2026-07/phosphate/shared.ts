import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { a1, a2, a3, a5, a6, a7, a11, a13, a14, a15, a18, c1, e2, e3, e4, e7, e9, p2, p4, p5, p6, p7, r1, r2, r5, t2, t4, t5, t6, t7, t16 } from '../../../actions/index.js';
import { ROLES, REP_PASSWORD } from '../../_presenter/roles.js';
import type { Walk } from '../../_presenter/run.js';
import type { Step, Stage, WalkDefinition } from '../../_presenter/types.js';
const CLIENT = 'شركة مناجم الفوسفات الأردنية';
const SITE = 'الفوسفات — الشيدية';
const DEPT = 'الفوسفات';
const PACKAGE = 'شركة مناجم الفوسفات الأردنية';
const MONTH = '2026-07';
const FIRST = '2026-07-01';
const LAST = '2026-07-31';
const roles = { ...ROLES, rep: { ...ROLES.rep, login: 'qa-phos-client-rep' } };
export interface CaseInput {
    folder: string;
    alias: string;
    salaryRow: number;
    name: string;
    badge: string;
    sourceEmployeeId: string;
    salarySequence: number;
    situation: string;
    salary: string;
    pattern: string;
    jobTitle: string;
    days: number[];
    allowance: string;
    advance: {
        amount: string;
        count: number;
    } | null;
    otherDeduction: string;
    leaves: Array<{
        type: string;
        from: string;
        to: string;
    }>;
    repairs: Array<{
        kind: 'replace' | 'complete-in' | 'complete-out';
        date: string;
        inTime?: string;
        outTime?: string;
        existingTime?: string;
        missingTime?: string;
        source: string;
    }>;
    discards: Array<{
        date: string;
        time: string;
        kind: string;
    }>;
    boundaryOrphan?: {
        date: string;
        time: string;
        reason: string;
    };
    imports: Array<{
        serial: string;
        file: string;
        rows: number;
    }>;
    expected: Record<string, string> & {
        required_hours: string;
        basic_hours: string;
        basic_pay: string;
        social_security: string;
        personal_allowance: string;
        advance_recovery: string;
        net: string;
    };
}
async function setupLeaveInputs(w: Walk, input: CaseInput, includeRequests = true): Promise<void> {
    await w.switchTo('pay', { gives: 'الموقع والعقد جاهزان.', needs: 'تطبيق ملف إعدادات الفوسفات.' });
    ok(await a11.applyProfileToSite(w.page, { profile: 'الفوسفات — شفتات', site: SITE, siteId: w.sql(`SELECT id FROM site WHERE name_ar='${SITE}' LIMIT 1`), reason: 'إعداد الفوسفات من ملف التغطية؛ مع افتراض شرائح الضريبة الأردنية لعام 2026 للتدريب؛ القيم بانتظار تأكيد العميل.' }, w.opts), 'ملف الموقع');
    await w.switchTo('hr', { gives: 'إعدادات الموقع جاهزة.', needs: 'جداول الإجازات وأرصدة البداية.' });
    for (const [kind, name, accrualRule, tiers] of [
        ['annual', 'إجازة سنوية', 'annual_grant', [{ fromDay: 1, toDay: null, percentage: '100.00', conditionKind: 'none', evidenceRequired: false }]],
        ['sick', 'إجازة مرضية', 'monthly_pro_rata', [
                { fromDay: 1, toDay: 14, percentage: '100.00', conditionKind: 'none', evidenceRequired: false },
                { fromDay: 15, toDay: 28, percentage: '100.00', conditionKind: 'hospitalised', evidenceRequired: true },
                { fromDay: 15, toDay: 28, percentage: '50.00', conditionKind: 'medical_committee', evidenceRequired: true },
            ]],
    ] as const)
        ok(await a7.createType(w.page, { kind, name, annualEntitlement: '14', accrualRule, windowKind: 'per_contract_year', carriesOver: true, expiresWithContractYear: false, requiresDocument: kind === 'sick', tiers: tiers.map(tier => ({ ...tier })) }, w.opts), 'نوع الإجازة');
    const balances = input.alias === 'E20' ? ['2.75', '7.42'] : input.alias === 'E25' ? ['2.00', '8.17'] : ['12.87', '8.17'];
    const batch = `PHOS-JUL26-${input.alias}-OPENING`;
    ok(await e9.openBatch(w.page, { asOf: FIRST, label: batch, source: 'customer' }, w.opts), 'دفعة البداية');
    const refs = [];
    for (const [index, type] of ['إجازة سنوية', 'إجازة مرضية'].entries()) {
        const ref = `${input.alias}-${index === 0 ? 'ANNUAL' : 'SICK'}`;
        refs.push(ref);
        ok(await e9.createPlan(w.page, { batch, kind: 'leave_balance', person: w.data.jobNumber, sourceRef: ref, days: balances[index]!, leaveType: type, contractYearAnchor: '2026-01-01', note: 'رصيد أيام افتتاحي من إعداد تشغيل التغطية، مع الاحتفاظ بمرجع صف المصدر.' }, w.opts), 'خطة الرصيد');
    }
    const hireRef = `${input.alias}-HIREDATE`;
    refs.push(hireRef);
    ok(await e9.createPlan(w.page, { batch, kind: 'hire_date', person: w.data.jobNumber, sourceRef: hireRef, hireDate: '2026-06-30', note: 'مرآة لافتراض التغطية: تاريخ التعيين الحقيقي غير متوفر؛ 30 حزيران إجراء إعداد موثّق وليس تأكيداً من العميل.' }, w.opts), 'مرجع تاريخ التعيين');
    await w.switchTo('pay', { gives: 'خطط أرصدة الموظف.', needs: 'مراجعتها ومطابقتها وترحيلها.' });
    for (const ref of refs)
        ok(await e9.verifyPlan(w.page, { batch, sourceRef: ref, note: 'مراجعة رصيد البداية مقابل إعداد تشغيل التغطية.' }, w.opts), 'مراجعة الرصيد');
    const controls = [
        { key: 'advances_total', value: '0.0000' }, { key: 'advances_outstanding_total', value: '0.0000' }, { key: 'advances_withheld_total', value: '0.0000' },
        { key: 'withheld_unvouchered_total', value: '0.0000' }, { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
        { key: 'hire_date_verified_count', value: '1.0000' }, { key: 'persons_in_batch_count', value: '1.0000' }, { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
        { key: `leave_liability_days:${w.sql("SELECT id FROM leave_type WHERE name_ar='إجازة سنوية' AND archived_at IS NULL LIMIT 1")}`, value: balances[0]! }, { key: `leave_liability_days:${w.sql("SELECT id FROM leave_type WHERE name_ar='إجازة مرضية' AND archived_at IS NULL LIMIT 1")}`, value: balances[1]! },
    ];
    ok(await e9.supplyControlTotals(w.page, { batch, controls, suppliedBy: 'مرجع إعداد التغطية', sourceDocumentKey: `PHOS-${input.alias}-OPENING` }, w.opts), 'أرقام الضبط');
    ok(await e9.reconcileBatch(w.page, { batch }, w.opts), 'المطابقة');
    ok(await e9.postBatch(w.page, { batch, reason: 'أرصدة البداية مطابقة لمرجع الإعداد.' }, w.opts), 'ترحيل الرصيد');
    if (includeRequests) await approveSourceLeaves(w, input);
    if (Number(input.otherDeduction)) {
        await w.switchTo('admin', { gives: 'الموظف جاهز.', needs: 'فئة الخصم الأخرى المسجلة في إعداد التغطية.' });
        ok(await a6.createLookup(w.page, { domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة', nameAr: 'استقطاع آخر', sign: -1 }, w.opts), 'فئة الخصم');
    }
}

async function approveSourceLeaves(w: Walk, input: CaseInput): Promise<void> {
    const balances = input.alias === 'E20' ? ['2.75','7.42'] : input.alias === 'E25' ? ['2.00','8.17'] : ['12.87','8.17'];
    const leaves = [];
    for (const leave of input.leaves) {
        await w.switchTo('head', { gives: 'رصيد الإجازة جاهز.', needs: 'طلب الإجازة المثبت في ملف تموز.' });
        const requested = await p5.createRequest(w.page, { person: w.data.jobNumber, leaveType: leave.type, from: leave.from, to: leave.to }, w.opts);
        await w.switchTo('hr', { gives: 'طلب الإجازة من رئيس القسم.', needs: 'اعتماده وفق الرصيد والجدول المصحّح.' });
        const approved = await p5.approveRequest(w.page, { person: w.data.jobNumber, requestId: requested.requestId, asOf: LAST, note: input.alias === 'E39' ? 'نكرر طلبات تشغيل التغطية المعتمدة؛ تعارض النوعين في 13 تموز ما زال ملاحظة مصدر ولا يمثل حسم العميل.' : 'طلب تموز من مرجع التغطية؛ الدفع في حدود الرصيد.' }, w.opts);
        ok(approved, 'اعتماد الإجازة');
        leaves.push({ leave, requested, approved });
    }
    record(w, 'source-leaves', { balances, contractYearAnchor: '2026-01-01', leaves });
}
const stages: Stage[] = [
    { number: 1, title: 'تجهيز الموقع والموظف', goal: 'إعداد مشترك للحالات الأربع، يُنفّذ قبل بدء العرض.', roles: ['admin', 'hr', 'pm'] },
    { number: 2, title: 'الحالة التي نتابعها', goal: 'نقرأ ما يميّز هذا الموظف في تموز، وندخل مستنداته الخاصة.', roles: ['pm', 'hr', 'pay'] },
    { number: 3, title: 'البصمة والكشوف', goal: 'نستورد حركات الجهاز الحقيقية ونراجع كل يوم قبل إرساله.', roles: ['pm', 'sup'] },
    { number: 4, title: 'الاعتمادات', goal: 'يوقّع رئيس القسم والموارد البشرية ثم ممثل العميل.', roles: ['head', 'hr', 'rep'] },
    { number: 5, title: 'الراتب والقسيمة', goal: 'نقارن القسيمة بالمرجع ونوقف العرض عند أي اختلاف.', roles: ['pay'] },
];
function ok(result: {
    status?: number;
}, what: string): void {
    if (result.status !== undefined && (result.status < 200 || result.status >= 300))
        throw new Error(`${what}: HTTP ${result.status}`);
}
function record(w: Walk, name: string, value: unknown): void {
    mkdirSync(w.config.runDir, { recursive: true });
    writeFileSync(path.join(w.config.runDir, `${name}.json`), JSON.stringify(value, null, 2) + '\n');
}
function step(id: string, stage: number, title: string, role: Step['role'], why: string, doing: string[], run: Step['run'], extra: Partial<Step> = {}): Step {
    return { id, stage, title, role, path: title, why, doing, result: ['نراجع النتيجة الظاهرة قبل الانتقال.'], run, ...extra };
}
async function roster(w: Walk, input: CaseInput): Promise<void> {
    const cycle = input.pattern;
    // Windows follow the source crew orientation. This July slice retains every source
    // required day; the source pattern code is recorded in the case README.
    const windows = input.days.map((hours, index) => {
        if (!hours)
            return '';
        const night = input.pattern === 'B2' || (input.pattern === 'B3' && (index < 4 || index >= 25));
        return night ? 'مسائي 12 ساعة' : hours === 6 ? (index > 0 && input.days[index - 1] ? 'نصف صباحي' : 'نصف مسائي') : 'صباحي 12 ساعة';
    });
    const segments: Array<{
        shift: string;
        days: number;
    }> = [];
    for (const shift of windows) {
        const last = segments.at(-1);
        if (last?.shift === shift)
            last.days++;
        else
            segments.push({ shift, days: 1 });
    }
    ok(await r2.createCycle(w.page, { code: cycle, name: input.pattern, site: SITE, department: DEPT, lengthDays: 31, anchorDate: FIRST, segments }, w.opts), 'حفظ الدورة');
    ok(await r2.generatePatterns(w.page, { cycle, from: FIRST, to: LAST, periodKind: 'monthly_slice', patternCode: `${cycle}-2026-07` }, w.opts), 'توليد النمط');
    const patternId = w.sql(`SELECT id FROM roster_pattern WHERE code='${cycle}-2026-07' AND retired_at IS NULL LIMIT 1`);
    ok(await r5.assign(w.page, { person: w.data.jobNumber, validFrom: FIRST, contract: w.data.contractId, pattern: `${cycle}-2026-07`, patternId }, w.opts), 'إسناد الروستر');
}
export function buildSteps(input: CaseInput, directory: string): Step[] {
    const dates = input.days.flatMap((hours, index) => hours ? [`${MONTH}-${String(index + 1).padStart(2, '0')}`] : []);
    const steps: Step[] = [
        step('1.1', 1, 'العميل والموقع وحزمة العمل', 'admin', 'نجهّز مكان العمل قبل متابعة حالة الموظف.', ['شركة مناجم الفوسفات الأردنية، موقع الفوسفات — الشيدية، وقسم الفوسفات.'], async (w) => {
            if (w.sql("SELECT count(*) FROM income_tax_bracket WHERE source LIKE 'G-28 / TAX-JO2026%' AND confirmed IS FALSE AND valid_from='2026-01-01' AND valid_to IS NULL") !== '6')
                throw new Error('SETUP BLOCKED: Phosphate requires six labelled G-28 / TAX-JO2026 brackets; rebuild its case base.');
            ok(await a1.createClient(w.page, { nameAr: CLIENT }, w.opts), 'العميل');
            ok(await a1.createCommercialContract(w.page, { clientName: CLIENT, validFrom: FIRST }, w.opts), 'العقد التجاري');
            ok(await a2.createSite(w.page, { client: CLIENT, nameAr: SITE, profile: 'الفوسفات — شفتات' }, w.opts), 'الموقع');
            ok(await a2.createDepartment(w.page, { site: SITE, nameAr: DEPT, openedOn: FIRST }, w.opts), 'القسم');
            ok(await a3.createWorkPackage(w.page, { clientName: CLIENT, commercialContractLabel: `${CLIENT} — من 01/07/2026`, commercialContractValidFrom: FIRST, name: PACKAGE, validFrom: FIRST }, w.opts), 'الحزمة');
        }),
        step('1.2', 1, 'الصلاحيات ومسار الاعتماد', 'admin', 'كل محطة ترى موقعها وتتسلّم الكشوف من المحطة السابقة.', ['المشرف، رئيس القسم، الموارد البشرية، ممثل العميل.'], async (w) => {
            for (const [login, scopeKind, scopeRef] of [['U-121', 'site', SITE], ['U-112', 'site', SITE], ['U-140', 'client', CLIENT]] as const)
                ok(await a13.grantScope(w.page, { login, scopeKind, scopeRef, validFrom: FIRST, reason: 'تشغيل الفوسفات — الشيدية' }, w.opts), 'النطاق');
            ok(await a14.createChainVersion(w.page, { client: CLIENT, valid_from: FIRST, stations: [{ role: 'مشرف الموقع', kind: 'preparer', required: true, mode: 'single', sla: null }, { role: 'رئيس القسم', kind: 'supervisor', required: true, mode: 'single', sla: 24 }, { role: 'الموارد البشرية', kind: 'hr', required: true, mode: 'single', sla: 24 }, { role: 'ممثل العميل', kind: 'client_rep', required: true, mode: 'single', sla: 24 }] }, w.opts), 'السلسلة');
            const invite = await a18.inviteClientRepresentative(w.page, { client: CLIENT, displayName: CLIENT, email: 'qa-phos-client-rep@qa.example', includeInvitationToken: true }, w.opts);
            if (!invite.invitationToken)
                throw new Error('Invitation token is missing');
            ok(await a13.acceptInvitation(w.page, { userId: invite.userId, token: invite.invitationToken, password: REP_PASSWORD }, w.opts), 'تفعيل الممثل');
            w.loggedOut();
        }),
        step('1.3', 1, 'تعريف الموظف وعقده', 'hr', 'نُدخل هوية الموظف وأجره ونوع دوامه من مرجع تموز.', [`${input.name}، شفتات، راتب شهري ${input.salary}.`], async (w) => {
            ok(await a5.createJobTitle(w.page, { nameAr: input.jobTitle }, w.opts), 'المسمى');
            const draft = await e7.createDraft(w.page, { alias: input.folder, nameAr: input.name, site: SITE, hireDate: FIRST }, w.opts);
            ok(await e7.submit(w.page, { draftId: draft.id, alias: input.folder, nameAr: input.name }, w.opts), 'إرسال الموظف');
            const approved = await e7.approve(w.page, { draftId: draft.id }, w.opts);
            ok(approved, 'اعتماد الموظف');
            const body = approved.json as {
                personId: string;
                masterJobNumber: string;
            };
            w.data.personId = body.personId;
            w.data.jobNumber = body.masterJobNumber;
            if (!body.personId || !body.masterJobNumber)
                throw new Error('Onboarding did not return an employee identity');
            await e2.setHireDate(w.page, { person: w.data.jobNumber, hireDate: '2026-06-30', reason: 'ملف تموز لا يتضمن تاريخ التعيين؛ نطبق افتراض الموظف القائم قبل الشهر كما في إعادة التحقق من ملف التغطية، ويُستبدل بتاريخ موثق قبل الإنتاج.' }, w.opts);
            ok(await e2.setSsEnrolment(w.page, { person: w.data.jobNumber, personId: w.data.personId, enrolled: true, enrolledFrom: FIRST, registeredWage: input.salary, reason: 'اشتراك الموظف' }, w.opts), 'الضمان');
            ok(await e3.createContract(w.page, { person: w.data.jobNumber, personId: w.data.personId, site: SITE, department: DEPT, jobTitle: input.jobTitle, attendanceType: 'شفتات', payRate: input.salary, effectiveFrom: FIRST, workPackage: PACKAGE, isPrimary: true }, w.opts), 'العقد');
            w.data.contractId = w.sql(`SELECT id FROM employment_contract WHERE person_id='${w.data.personId}' ORDER BY created_at DESC LIMIT 1`);
            record(w, 'setup', { name: input.name, sourceEmployeeId: input.sourceEmployeeId, salarySequence: input.salarySequence, jobNumber: w.data.jobNumber, salary: input.salary, expected: input.expected });
            return { facts: [['الموظف', input.name], ['رقمه في ملف الجهاز', input.sourceEmployeeId], ['رقمه في تجوال', w.data.jobNumber]] };
        }),
        step('1.4', 1, 'أنواع الشفتات وأجهزة البصمة', 'pm', 'نبني تعريفات الموقع المشتركة قبل الحالة.', ['نهاري وليلي كاملان، ونصف صباحي ونصف مسائي.'], async (w) => {
            for (const shift of [{ name: 'صباحي 12 ساعة', start: '06:00', end: '18:00' }, { name: 'مسائي 12 ساعة', start: '18:00', end: '06:00' }, { name: 'نصف صباحي', start: '06:00', end: '12:00' }, { name: 'نصف مسائي', start: '12:00', end: '18:00' }])
                ok(await r1.createShiftType(w.page, { ...shift, handover: null, site: SITE }, w.opts), 'الشفت');
            for (const file of input.imports)
                ok(await a15.createDevice(w.page, { serial: file.serial, name: file.serial === 'BRMC220860113' ? 'Karaj' : 'Restaurant', model: 'BioTime', site: SITE, location: file.serial === 'BRMC220860113' ? 'Karaj' : 'Restaurant' }, w.opts), 'الجهاز');
            if (!input.folder.startsWith('c02'))
                await roster(w, input);
            await w.switchTo('hr', { gives: 'أجهزة الموقع جاهزة.', needs: 'ربط بطاقة الموظف بها.' });
            const siteId = w.sql(`SELECT id FROM site WHERE name_ar='${SITE}' LIMIT 1`);
            await e4.createManualBadgeIdentifier(w.page, { personId: w.data.personId, personAlias: input.name, personJobNumber: w.data.jobNumber, rawBadge: input.badge, siteId, siteName: SITE, validFrom: FIRST }, w.opts);
        }),
    ];
    if (input.folder.startsWith('c02'))
        steps.push(step('2.1', 2, 'نمط الشفت الليلي عبر منتصف الليل', 'pm', 'تبدأ الوردية مساءً وتنتهي صباح اليوم التالي؛ ننسبها إلى يوم بدايتها.', ['ليلي 18:00–06:00، سبعة أيام عمل وسبعة راحة.', `المطلوب في تموز ${input.expected.required_hours} ساعة؛ نولّد النمط ونسنده إلى ${input.name}.`], async (w) => { await roster(w, input); return { facts: [['المطلوب', input.expected.required_hours], ['نافذة الشفت', '18:00–06:00 اليوم التالي']] }; }));
    else if (Number(input.allowance))
        steps.push(step('2.1', 2, 'إدخال البدل الشخصي', 'hr', 'هذا مبلغ شخصي ثابت، لا نقسمه على أيام حضور الموظف.', [`نفتح بدلات عقد ${input.name}.`, `بدل شخصي ${input.allowance} دينار من 01/07/2026.`], async (w) => { ok(await e3.addAllowance(w.page, { person: w.data.jobNumber, personId: w.data.personId, contract: w.data.contractId, scope: 'personal', amount: input.allowance, validFrom: FIRST, validTo: '2026-08-01', reason: 'البدل الشخصي لشهر تموز' }, w.opts), 'البدل'); return { facts: [['البدل الشخصي', input.allowance]] }; }));
    else if (!input.advance)
        steps.push(step('2.1', 2, 'نقص الساعات بلا إجازة تغطّيه', 'pm', 'الروستر يحدّد المطلوب، والحضور يثبت ما عُمل فعلاً. النقص غير المغطّى لا يصير ساعات مدفوعة.', [`المطلوب ${input.expected.required_hours} ساعة، والمرجع يحمل ${input.expected.basic_hours} ساعة أساسية.`, `نراجع شهر ${input.name} ثم نثبت حركات الجهاز كما وردت.`, 'الإجازة المعتمدة تغطي 18 ساعة؛ يبقى نقص غير مغطّى قدره 8 ساعات و35 دقيقة.'], async (w) => { record(w, 'reference', input.expected); return { facts: [['المطلوب', input.expected.required_hours], ['الأساسي في المرجع', input.expected.basic_hours], ['الإجازات', 'لا توجد إجازة تغطي النقص']] }; }));
    if (input.advance) {
        steps.push(step('2.1', 2, 'طلب سلفة تموز', 'hr', 'نُدخل سلفة هذا الشهر وجدول أقساطها، قبل مراجعتها واعتمادها وصرفها.', [`سلفة ${input.advance.amount} دينار بتاريخ 01/07/2026.`, `${input.advance.count} أقساط من تموز: ${input.expected.advance_recovery} دينار للقسط.`], async (w) => {
            const today = new Date(), tomorrow = new Date(today.getTime() + 86400000);
            const local = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
            ok(await p6.openRequestWindow(w.page, { scope: 'all', opensAt: `${local(today)}T00:00`, closesAt: `${local(tomorrow)}T23:59` }, w.opts), 'نافذة السلف');
            const requested = await p6.requestAdvance(w.page, { person: w.data.jobNumber, amount: input.advance!.amount, issueDate: FIRST, firstDuePeriod: MONTH, instalmentCount: input.advance!.count }, w.opts);
            ok(requested, 'طلب السلفة');
            record(w, 'advance-request', requested);
            const response = requested.json as {
                id?: string;
                advance?: {
                    id: string;
                };
            };
            w.data.advanceId = response.advance?.id ?? response.id;
            if (!w.data.advanceId)
                throw new Error('Advance request returned no id');
        }));
        steps.push(step('2.2', 2, 'مراجعة السلفة واعتمادها وصرفها', 'pay', 'لا يبدأ الاسترداد من طلب لم يُصرف. يتسلّم كل صاحب دور محطته.', ['محاسب الرواتب يراجع المبلغ، ومدير المشروع يعتمد.', 'نسجل سند الصرف ثم نصرف السلفة ونقرأ الأقساط.'], async (w) => {
            ok(await p6.reviewAdvance(w.page, { id: w.data.advanceId, approvedAmount: input.advance!.amount }, w.opts), 'المراجعة');
            await w.switchTo('pm', { gives: 'سلفة راجعها المحاسب.', needs: 'اعتماد صرف السلفة.' });
            ok(await p6.approveAdvance(w.page, { id: w.data.advanceId }, w.opts), 'الاعتماد');
            await w.switchTo('pay', { gives: 'سلفة معتمدة.', needs: 'سند الصرف وصرف السلفة.' });
            ok(await p6.voucherAdvance(w.page, { id: w.data.advanceId, voucherNo: 'PHOS-JUL26-C14-ADV-E25' }, w.opts), 'السند');
            ok(await p6.disburseAdvance(w.page, { id: w.data.advanceId }, w.opts), 'الصرف');
            record(w, 'advance', await p6.readInstallments(w.page, { id: w.data.advanceId }, w.opts));
            return { facts: [['السلفة', input.advance!.amount], ['قسط تموز', input.expected.advance_recovery]] };
        }));
    }
    steps.push(step('3.1', 3, 'استيراد بصمات الموظف الحقيقية', 'pm', 'نحتفظ بكل تاريخ ووقت وحالة دخول أو خروج من الملف المصدر، بما فيها التكرارات والبصمات الناقصة.', ['نرفع ملف تموز ونراجع المعاينة ثم نؤكد الاستيراد.', 'الملف يخص موظفاً واحداً فقط، بهويته الأصلية.'], async (w) => {
        const results = [];
        for (const file of input.imports) {
            const preview = await t5.uploadPreview(w.page, { filePath: path.join(directory, 'files', file.file), deviceSerial: file.serial, templateName: 'BioTime export' }, w.opts);
            if (preview.summary.valid !== file.rows || preview.summary.invalid !== 0)
                throw new Error(`Import preview mismatch ${JSON.stringify(preview.summary)}`);
            const confirmed = await t5.confirmImport(w.page, w.opts);
            results.push({ file: file.file, preview, confirmed });
        }
        record(w, 'import', results);
    }), step('3.2', 3, 'مراجعة البصمة والإجراءات المعلّقة', 'pm', 'لا نخفي بصمة ناقصة ولا نخترع لها ساعة خروج. الإقرار بنقص الساعات لا يحوّله إلى أجر.', ['نراجع الإجراءات المفتوحة للموظف ونُقرّ الزيادة غير المفوّضة كما في المرجع؛ لا تصبح أجراً إضافياً.', 'إذا احتاجت بصمة إلى دليل غير موجود، تتوقف الحالة ويُسجّل السبب.'], async (w) => {
        const overview = await t7.readQueueOverview(w.page, { siteName: SITE }, w.opts);
        record(w, 'queue', overview);
        // Only acknowledge the monthly roster comparison. Device repair, overtime and
        // orphan decisions need source evidence and must never be blanket-discarded.
        const counts = overview.kinds as Array<{
            kind?: string;
            count?: number;
            open_count?: number;
        }>;
        if (counts.some(x => x.kind === 'roster_mismatch')) {
            const list = await t7.listQueueByKind(w.page, { kind: 'roster_mismatch', siteName: SITE }, w.opts);
            for (const item of list.rows.filter(x => x.status === 'open' && x.person_name_ar === input.name && JSON.stringify(x).includes(MONTH))) {
                await t7.openItem(w.page, { id: item.id }, w.opts);
                ok(await t7.resolveItem(w.page, { resolution: 'acknowledged' }, w.opts), 'إقرار مقارنة الساعات');
            }
        }
        if (input.boundaryOrphan && counts.some(x => x.kind === 'orphan_out' && Number(x.open_count) > 0)) {
            const boundary = input.boundaryOrphan;
            const list = await t7.listQueueByKind(w.page, { kind: 'orphan_out', siteName: SITE }, w.opts);
            const eligible = list.rows.filter(x => x.status === 'open' && x.person_name_ar === input.name && JSON.stringify(x).includes(boundary.date));
            if (eligible.length !== 1)
                throw new Error(`SETUP BLOCKED: expected one source boundary orphan, found ${eligible.length}`);
            const detail = await t7.openItem(w.page, { id: eligible[0]!.id }, w.opts);
            record(w, 'boundary-orphan-review', { boundary, detail });
            if (!(detail.admissible_resolutions as string[]).includes('discarded'))
                throw new Error('SETUP BLOCKED: source boundary orphan cannot be excluded through the UI');
            ok(await t7.resolveItem(w.page, { resolution: 'discarded', reason: boundary.reason }, w.opts), 'استبعاد بصمة الوردية السابقة للشهر');
        }
        // Same reviewed decision as run-01 phos-t7-resolve-cohort.ts: the source
        // has zero paid OT; acknowledge recorded excess without granting paid OT.
        if (counts.some(x => x.kind === 'unauthorised_overtime' && Number(x.open_count) > 0)) {
            const list = await t7.listQueueByKind(w.page, { kind: 'unauthorised_overtime', siteName: SITE }, w.opts);
            const eligible = list.rows.filter(x => x.status === 'open' && x.person_name_ar === input.name && JSON.stringify(x.subject_ref).includes(MONTH));
            for (const [index, item] of eligible.entries()) {
                const review = async () => {
                    const detail = await t7.openItem(w.page, { id: item.id }, w.opts);
                    const evidence = detail.evidence as Record<string, unknown>;
                    if (evidence.policy !== 'required' || evidence.policy_note !== 'no_authorisation' || !(detail.admissible_resolutions as string[]).includes('accepted_unauthorised'))
                        throw new Error('SETUP BLOCKED: overtime evidence differs from the run-01 decision rule');
                    ok(await t7.resolveItem(w.page, { resolution: 'accepted_unauthorised' }, w.opts), 'إقرار الإضافي غير المفوض');
                };
                if (index === 0)
                    await review();
                else
                    await w.quietly(review);
            }
            record(w, 'overtime-reviewed', { items: eligible.length, decision: 'accepted_unauthorised', paidOvertime: 0, source: 'run-01/scripts/phos-t7-resolve-cohort.ts' });
        }
        const month = await t4.readEmployeeMonth(w.page, { alias: input.name, month: MONTH }, w.opts);
        record(w, 'employee-month', month);
        w.data.monthTotals = month.totals;
        return { facts: [['ساعات المرجع الأساسية', input.expected.basic_hours], ['المطلوب', input.expected.required_hours]] };
    }), step('3.3', 3, 'مراجعة الكشوف وإرسالها', 'sup', 'الكشف شهادة المشرف على اليوم؛ لا يمر إلى الاعتماد إذا بقي مانع.', ['نراجع أول يوم ثم نرسل كشفه.', `نكرر الإجراء لبقية أيام الروستر (${dates.length} يوماً).`], async (w) => {
        for (const [i, date] of dates.entries()) {
            await w.say(`كشف ${date} (${i + 1}/${dates.length})`);
            const ready = await t2.readDailySheetReadiness(w.page, { date, site: SITE, department: DEPT }, w.opts);
            if (!ready.ready) {
                record(w, `blocked-sheet-${date}`, ready);
                throw new Error(`SETUP BLOCKED: daily sheet ${date}: ${JSON.stringify(ready.blockers)}`);
            }
            ;
            const send = () => t2.signAndSend(w.page, { date, site: SITE, department: DEPT, route: 'final' }, w.opts);
            const result = i === 0 ? await send() : await w.quietly(send);
            ok(result, `الكشف ${date}`);
        }
        return { facts: [['الكشوف المرسلة', String(dates.length)]] };
    }), step('4.1', 4, 'اعتماد رئيس القسم والموارد البشرية', 'head', 'الكشوف المؤشّرة باستثناء تُراجع منفردة؛ الاعتماد الجماعي يتركها للمراجعة.', ['نفتح أول كشف ونقرأ استثناءه ثم نعتمده.', 'يتكرر الإجراء لكل يوم، ثم تتسلّم الموارد البشرية المحطة نفسها.'], async (w) => {
        const sheets = dates.map(date => ({ date, department: DEPT, client: CLIENT, site: SITE }));
        for (const role of ['head', 'hr'] as const) {
            if (role === 'hr')
                await w.switchTo('hr', { gives: 'كشوف راجعها رئيس القسم.', needs: 'مراجعة الاستثناءات واعتماد كل كشف.' });
            const results = [];
            for (const [index, sheet] of sheets.entries()) {
                const approve = () => t16.approve(w.page, { ...sheet, route: 'final' }, w.opts);
                const result = index === 0 ? await approve() : await w.quietly(approve);
                ok(result, `اعتماد ${sheet.date}`);
                results.push({ date: sheet.date, result });
            }
            record(w, `approvals-${role}`, results);
        }
    }), step('4.2', 4, 'اعتماد ممثل العميل', 'rep', 'يراجع ممثل العميل كل كشف مؤشّر، ثم يوقّع آخر محطة.', ['من بوابة العميل نفتح كشف اليوم ونراجع بياناته ثم نعتمد.', 'نكرر المراجعة لكل أيام تموز المرسلة.'], async (w) => {
        w.data.departmentId = w.sql(`SELECT id FROM department WHERE name_ar='${DEPT}' LIMIT 1`);
        const results = [];
        for (const [index, date] of dates.entries()) {
            const approve = () => c1.approveSheet(w.page, { date, month: MONTH, reuseOpenMonth: index > 0, department: DEPT, departmentId: w.data.departmentId, route: 'final' }, w.opts);
            const result = index === 0 ? await approve() : await w.quietly(approve);
            ok(result, `اعتماد العميل ${date}`);
            results.push({ date, result });
        }
        record(w, 'approvals-client', results);
    }), step('5.1', 5, 'احتساب رواتب تموز', 'pay', 'نحتسب نسخة الصرف من الشهر المعتمد، بعقد الموظف وساعاته وبدلاته وأقساطه.', ['الشهر تموز 2026 ونوع الإصدار الصرف، ثم احتساب الرواتب.'], async (w) => { const result = await p2.runPayroll(w.page, { month: MONTH, scope: w.data.departmentId, stage: 'payment' }, w.opts); record(w, 'payroll', result); assertComputedRun(w, result); }), step('5.2', 5, 'قراءة القسيمة ومقارنتها بالمرجع', 'pay', 'نقرأ البنود والصافي، ونُظهر أي فرق عن المرجع بوضوح قبل تقديم الحالة كتدريب موثّق.', [`الأساسي المرجعي ${input.expected.basic_pay}، الضمان ${input.expected.social_security}.`, `البدل ${input.expected.personal_allowance}، قسط السلفة ${input.expected.advance_recovery}، الصافي المرجعي ${input.expected.net}.`, `ضريبة الدخل المرجعية ${input.expected.income_tax}؛ افتراض تدريبي بالشرائح الأردنية لعام 2026، بانتظار تأكيد العميل.`], async (w) => {
        const slip = await p4.readPayslip(w.page, { person: w.data.jobNumber, month: MONTH }, { ...w.opts, evidence: 'shot', evidenceKey: 'payslip-final' });
        const number = (value: string) => Number(value.replaceAll(',', '').match(/-?\d+(?:\.\d+)?/)?.[0] ?? NaN);
        const amount = (pattern: RegExp) => slip.lines.filter(x => pattern.test(x.type)).reduce((sum, x) => sum + number(x.amount), 0);
        const seconds = Number(w.data.monthTotals?.basic?.seconds);
        const actual = { required_hours: Number(w.data.monthTotals?.required?.seconds) / 3600, basic_hours: Math.trunc(seconds / 3600 * 10000) / 10000, basic_seconds: seconds,
            basic_pay: amount(/basic|أساسي|أساسية/i), annual_leave_pay: amount(/إجازة.*سنوية|سنوية/i), sick_leave_pay: amount(/إجازة.*مرضية|مرضية/i),
            personal_allowance: amount(/personal|شخصي/i), social_security: amount(/ss_employee|social_security_employee|الضمان الاجتماعي — حصة العامل/i),
            income_tax: amount(/income_tax|ضريبة الدخل/i), other_deduction: -slip.lines.filter(line => /بند تسوية|settlement_component/.test(line.type) && number(line.amount) < 0).reduce((sum, line) => sum + number(line.amount), 0), advance_recovery: amount(/advance|سلف/i), net: number(slip.net) };
        const mismatch = Object.entries(actual).filter(([key, value]) => Math.abs(value - Number(input.expected[key])) > 0.00005 || !Number.isFinite(value) || !Number.isFinite(Number(input.expected[key])));
        const status = JSON.parse(w.sql(`SELECT json_build_object('run',r.status,'slip',s.status)::text FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id WHERE s.person_id='${w.data.personId}' AND r.id='${w.data.payrollRunId}'`));
        record(w, 'payslip-comparison', { expected: input.expected, actual, mismatch, status, slip });
        if (status.run !== 'completed' || status.slip !== 'computed' || /محجوب|halted/i.test(slip.status))
            throw new Error(`Payroll status mismatch: expected completed/computed; actual ${JSON.stringify({status,visible:slip.status})}`);
        if (mismatch.length)
            throw new Error(`Oracle mismatch: ${JSON.stringify({ expected: input.expected, actual, mismatch })}`);
        return { facts: [['الصافي المتوقع', input.expected.net], ['الصافي الفعلي', String(actual.net)], ['ضريبة الدخل المتوقعة / الفعلية', `${input.expected.income_tax} / ${actual.income_tax}`], ['الحالة', 'الاحتساب مكتمل والقسيمة محتسبة']] };
    }));
    const advanceSteps = steps.filter(value => value.title === 'طلب سلفة تموز' || value.title === 'مراجعة السلفة واعتمادها وصرفها');
    const allowanceStep = steps.find(value => value.title === 'إدخال البدل الشخصي');
    const monthly = step('1.5', 1, 'إجازات تموز وأرصدة البداية', 'hr', 'نستخدم طلبات الإجازة التي اعتمدها تشغيل التغطية، مع أرصدة البداية وجدول الدفع المصحّح؛ لا نعيد خلل النسب الصفرية.', input.leaves.map(leave => `${leave.type}: ${leave.from} إلى ${leave.to}.`), async (w) => {
        await setupLeaveInputs(w, input, input.alias !== 'E39');
        if (input.folder.startsWith('c13'))
            for (const value of advanceSteps) {
                await w.switchTo(value.role, { gives: 'مدخلات الموظف الأخرى من ملف تموز.', needs: value.title });
                await value.run(w);
            }
        if (input.folder.startsWith('c14') && allowanceStep) {
            await w.switchTo('hr', { gives: 'العقد جاهز.', needs: 'البدل الشخصي الوارد في الملف.' });
            await allowanceStep.run(w);
        }
    });
    const filtered = steps.filter(value => !(input.folder.startsWith('c13') && advanceSteps.includes(value)) && !(input.folder.startsWith('c14') && value === allowanceStep));
    filtered.splice(filtered.findIndex(value => value.id === '2.1'), 0, monthly);
    if (input.alias === 'E39') filtered.splice(filtered.findIndex(value => value.id === '2.1') + 1, 0, step('2.15', 2, 'إجازات الشهر وتعارض المصدر', 'head', 'نكرر طلبَي التغطية المعتمدين ونُبقي تعارض النوعين في 13 تموز ظاهراً؛ لا نقرر سياسة العميل.', ['مرضية 12–13 تموز، وسنوية 13 تموز حسب طلبات التشغيل الأصلي.'], w => approveSourceLeaves(w, input)));
    const repairs = input.repairs.map((repair, index) => step(`3.1${index + 1}`, 3, repair.kind === 'replace' ? 'تصحيح اقتران معكوس مع حفظ الأصل' : 'إكمال بصمة ناقصة من المراجعة الموثقة', 'pm', repair.kind === 'replace' ? 'ترتيب الحالات في الجهاز أنشأ امتداداً غير صحيح. نحفظ البصمات الأصلية ونصحّح الاقتران بالسبب الموثّق.' : 'وقت الإكمال وارد في مراجعة تشغيل التغطية؛ نقرأه مع البصمة الموجودة قبل الحفظ.', [repair.kind === 'replace' ? `${repair.date}: ${repair.inTime} إلى ${repair.outTime} في اليوم التالي؛ 12 ساعة.` : `${repair.date}: البصمة ${repair.existingTime}، والإكمال الموثّق ${repair.missingTime}.`], async (w) => {
        const before = await t6.readPunchesForPersonDay(w.page, { alias: input.name, date: repair.date }, w.opts);
        if (repair.kind === 'replace') {
            const pairs = before.pairs as Array<{
                id: string;
                entry_date: string;
                pairing_method: string;
                superseded_by_pair_id: string | null;
            }>;
            const active = pairs.filter(pair => pair.entry_date === repair.date && pair.pairing_method === 'state_machine' && !pair.superseded_by_pair_id);
            if (active.length !== 1)
                throw new Error(`SETUP BLOCKED: documented reversed span needs one active automatic pair; found ${active.length}`);
            ok(await t6.replaceExistingPair(w.page, { alias: input.name, date: repair.date, pairId: active[0]!.id, inClock: repair.inTime!, outClock: repair.outTime!, endsNextDay: false, reasonName: 'خطأ إدخال', note: 'تصحيح ترتيب الحالات المعكوسة وفق ساعات يوم تموز الموثقة: 12 ساعة؛ تبقى الحركات الأصلية محفوظة.' }, w.opts), 'استبدال الاقتران');
        }
        else
            ok(await t6.completeMissingPunch(w.page, { alias: input.name, date: repair.date, side: repair.kind, existingPunchTime: repair.existingTime!, missingTime: repair.missingTime!, reasonName: 'نسيان البصمة', note: `إكمال موثق في مراجعة ملف تموز: البصمة الموجودة ${repair.existingTime} والوقت الموثق للإكمال ${repair.missingTime}.` }, w.opts), 'إكمال البصمة');
        const after = await t6.readPunchesForPersonDay(w.page, { alias: input.name, date: repair.date }, w.opts);
        record(w, `repair-${repair.date}`, { source: repair.source, before, after });
        if (repair.kind === 'replace') {
            const corrected = (after.pairs as Array<{entry_date:string;duration_seconds:number|string}>).filter(pair=>pair.entry_date===repair.date&&Number(pair.duration_seconds)===43200);
            if (corrected.length!==1) throw new Error(`Correction readback mismatch: expected one documented 12-hour pair on ${repair.date}; found ${corrected.length}.`);
            return {facts:[['اليوم',repair.date],['ساعات الاقتران المصحح',String(Number(corrected[0]!.duration_seconds)/3600)],['البصمات الأصلية','محفوظة في سجل المراجعة']]};
        }
        return {facts:[['اليوم',repair.date],['البصمة الموجودة',repair.existingTime!],['الوقت الموثق للإكمال',repair.missingTime!]]};
    }));
    if (input.discards.length)
        repairs.push(step('3.19', 3, 'حسم الحركات الزائدة التي راجعها تشغيل التغطية', 'pm', 'هذه قرارات المراجعة المسجلة في التشغيل الأصلي، وليست استبعاداً جماعياً للحركات الناقصة.', input.discards.map(value => `${value.date} ${value.time}: ${value.kind === 'orphan_out' ? 'خروج الوردية السابقة للشهر' : 'دخول زائد بعد وجود دخول صالح'}.`), async (w) => {
            const results = [];
            for (const decision of input.discards) {
                const list = await t7.listQueueByKind(w.page, { kind: decision.kind, siteName: SITE }, w.opts);
                const matches = list.rows.filter(row => row.status === 'open' && row.person_name_ar === input.name && JSON.stringify(row).includes(decision.date));
                if (matches.length !== 1)
                    throw new Error(`SETUP BLOCKED: documented ${decision.kind} ${decision.date} matched ${matches.length} items`);
                const detail = await t7.openItem(w.page, { id: matches[0]!.id }, w.opts);
                results.push({ decision, detail, result: await t7.resolveItem(w.page, { resolution: 'discarded', reason: 'قرار مراجعة تشغيل التغطية الأصلي؛ نحفظ الحدث في سجل المراجعة ولا ننشئ وقتاً بديلاً.' }, w.opts) });
            }
            record(w, 'documented-dispositions', results);
        }));
    filtered.splice(filtered.findIndex(value => value.id === '3.2'), 0, ...repairs);
    if (Number(input.otherDeduction))
        filtered.splice(filtered.findIndex(value => value.id === '5.2'), 0, step('5.11', 5, 'الخصم الآخر الوارد في تموز', 'pay', 'نثبت مبلغ الخصم الآخر بمراجعة مستقلة؛ ليس نقص الساعات نفسه.', [`خصم آخر ${input.otherDeduction} دينار كما في الملف.`], async (w) => {
            const adjustment = await p7.addComponent(w.page, { personSearch: w.data.jobNumber, categoryLabel: 'استقطاع آخر', sign: -1, amount: input.otherDeduction, targetPeriod: MONTH, reason: 'الخصم الآخر في ملف راتب تموز، مستقل عن نقص الساعات.' }, w.opts);
            await w.switchTo('hr', { gives: 'خصم مقترح من محاسب الرواتب.', needs: 'مراجعة مستقلة واعتماد الخصم.' });
            ok(await p7.approveAdjustment(w.page, { id: adjustment.id, reason: 'مراجعة الخصم الآخر مقابل ملف تموز.' }, w.opts), 'اعتماد الخصم');
            record(w, 'other-deduction', adjustment);
        }), step('5.12', 5, 'إعادة الاحتساب بعد الخصم المعتمد', 'pay', 'النسخة الأولى تسبق التسوية؛ نقرأ أثر الخصم بعد مراجعته المستقلة في النسخة التالية.', ['نعيد احتساب تموز ثم نفتح أحدث قسيمة.'], async(w)=>{
            const recomputed = await p2.runPayroll(w.page,{month:MONTH,scope:w.data.departmentId,stage:'payment'},w.opts);
            record(w,'payroll-after-other-deduction',recomputed);
            assertComputedRun(w,recomputed);
        }));
    return filtered;
}
export function defineWalk(input: CaseInput, steps: Step[]): WalkDefinition {
    return { slug: `2026_07_phosphate_${input.folder.replaceAll('-', '_')}`, roles, repPassword: REP_PASSWORD, stages, steps, defaultFrom: '2.1',
        cover: { kind: 'cover', title: input.situation, subtitle: 'شهر تموز 2026 — حالة من واقع ملف راتب', lines: [`نتابع ${input.name} في موقع الفوسفات — الشيدية.`, 'الهوية والأوقات والساعات والمبالغ من مرجع الحالة.', '→ التالي · ← السابق · P تلقائي · H إخفاء البطاقة'] },
        end: { kind: 'end', title: 'اكتملت مراجعة الحالة', lines: [`راجعنا حالة ${input.name} حتى قسيمة تموز.`, `الصافي المرجعي: ${input.expected.net} دينار.`] } };
}

function assertComputedRun(w: Walk, result: { id: string; status: string; halts: unknown[] }): void {
    w.data.payrollRunId = result.id;
    const rawStatus = w.sql(`SELECT status FROM payroll_run WHERE id='${result.id}'`);
    record(w, 'payroll-computed-status', {id: result.id, rawStatus, visibleStatus: result.status, halts: result.halts});
    if (rawStatus !== 'completed' || result.status.trim() !== 'مكتمل' || result.halts.length)
        throw new Error(`Payroll run must be completed, never halted: ${JSON.stringify({rawStatus,result})}`);
}
