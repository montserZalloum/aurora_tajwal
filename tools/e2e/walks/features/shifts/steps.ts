import path from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { a1, a2, a3, a5, a13, e3, e4, e7, r1, r2, r3, r4, r5, r7, r9, r10 } from '@tajwal/e2e/actions'
import { ProductError } from '../../../errors.js'
import type { Walk } from '../../_presenter/run.js'
import type { Step, Stage } from '../../_presenter/types.js'
import expected from './expected.json' with { type: 'json' }

const CLIENT = expected.organisation.client.value
const SITE = expected.organisation.site.value
const DEPT = expected.organisation.department.value
const MONTH = expected.month
const FIRST = `${MONTH}-01`
const LAST = `${MONTH}-31`
const scope = { client: CLIENT, site: SITE, department: DEPT, month: MONTH }
const crews = expected.crews
const shifts = Object.fromEntries(expected.shifts.map(s => [s.key, s.name]))
const daySegments = [{ shift: shifts.entry!, days: 1 }, { shift: shifts.day!, days: 6 }, { shift: shifts.exit!, days: 1 }, { shift: '', days: 6 }]
const rotating = [...daySegments, { shift: shifts.night!, days: 7 }, { shift: '', days: 7 }]
const definitions = [
  { code: 'B1', name: 'صباحي ثابت', lengthDays: 14, anchorDate: '2026-06-28', segments: daySegments },
  { code: 'B2', name: 'مسائي ثابت', lengthDays: 14, anchorDate: '2026-06-28', segments: [{ shift: shifts.night!, days: 7 }, { shift: '', days: 7 }] },
  { code: 'B3', name: 'صباحي متقلب', lengthDays: 28, anchorDate: '2026-07-12', segments: rotating },
  { code: 'B4', name: 'مسائي متقلب', lengthDays: 28, anchorDate: '2026-07-26', segments: rotating },
]

export const STAGES: Stage[] = [
  { number: 1, title: 'نقرأ ملف العميل', goal: 'نعرف الأطقم والساعات قبل الإدخال.', roles: ['pm'] },
  { number: 2, title: 'أنواع الشفتات', goal: 'نحدد بداية الشفت ونهايته.', roles: ['pm'] },
  { number: 3, title: 'تعريفات الدورات', goal: 'نبني تسلسلاً يتكرر كل أسبوعين أو أربعة.', roles: ['pm'] },
  { number: 4, title: 'سجل الأنماط', goal: 'نرى نتيجة الدورة يوماً بيوم.', roles: ['pm'] },
  { number: 5, title: 'الخط الزمني للإسناد', goal: 'نسند جميع موظفي الأطقم الأربعة.', roles: ['pm'] },
  { number: 6, title: 'إعلان روستر العميل', goal: 'نعلن العدد ثم نقارنه بما على الروستر.', roles: ['pm', 'pay'] },
  { number: 7, title: 'أين نراجع الإعداد؟', goal: 'نربط ما أدخلناه بالشاشات التي تعرض أثره.', roles: ['pay'] },
]

function save(w: Walk, name: string, data: unknown) {
  mkdirSync(w.config.runDir, { recursive: true })
  writeFileSync(path.join(w.config.runDir, `${name}.json`), JSON.stringify(data, null, 2) + '\n')
}
function quote(value: string) { return value.replaceAll("'", "''") }
function assert(w: Walk, name: string, wanted: unknown, actual: unknown) {
  const pass = JSON.stringify(wanted) === JSON.stringify(actual)
  w.data.assertions ??= []
  w.data.assertions.push({ name, expected: wanted, actual, pass })
  save(w, 'assertions', w.data.assertions)
  if (!pass) throw new ProductError('UI_FEEDBACK_MISMATCH', `Source mismatch (${name}): expected ${JSON.stringify(wanted)}; actual ${JSON.stringify(actual)}`)
}
function step(id: string, stage: number, title: string, role: Step['role'], screen: string, why: string, doing: string[], run: Step['run']): Step {
  return { id, stage, title, role, path: screen, why, doing, result: [], run }
}
function shot(w: Walk, key: string) { return { ...w.opts, evidence: 'shot' as const, evidenceKey: key } }
function patternId(w: Walk, code: string) {
  return w.sql(`SELECT id FROM roster_pattern WHERE code='${quote(code)}' AND retired_at IS NULL`)
}
function compareDays(w: Walk, name: string, crew: typeof crews[number], days: Array<{ date: string; seconds: number; shift_type_id: string | null }>) {
  const types = JSON.parse(w.sql("SELECT json_object_agg(id,name_ar)::text FROM shift_type")) as Record<string, string>
  const actual = days.filter(d => d.date.startsWith(MONTH)).map(d => ({ date: d.date, hours: Number(d.seconds) / 3600, shift: d.shift_type_id ? types[d.shift_type_id] : null }))
  const wanted = crew.days.map(d => ({ date: d.date, hours: d.hours, shift: d.kind === 'rest' ? null : shifts[d.kind] }))
  assert(w, name, wanted, actual)
}

export const STEPS: Step[] = [
  step('0.1', 1, 'تجهيز موقع الفوسفات', 'admin', 'العملاء والمواقع', 'نجهز المكان الذي سيظهر في الشاشات.', ['اسم الموقع والقسم كما في ملف العميل.'], async w => {
    const clean = Number(w.sql('SELECT count(*) FROM shift_type')) + Number(w.sql('SELECT count(*) FROM cycle_definition'))
    if (clean) throw new Error('SETUP BLOCKED: the shifts base must contain no shift types or cycles')
    await a1.createClient(w.page, { nameAr: CLIENT }, w.opts)
    await a1.createCommercialContract(w.page, { clientName: CLIENT, validFrom: FIRST }, w.opts)
    await a2.createSite(w.page, { client: CLIENT, nameAr: SITE, profile: 'الفوسفات — شفتات' }, w.opts)
    await a2.createDepartment(w.page, { site: SITE, nameAr: DEPT, openedOn: FIRST }, w.opts)
    await a3.createWorkPackage(w.page, { clientName: CLIENT, commercialContractLabel: `${CLIENT} — من 01/07/2026`, commercialContractValidFrom: FIRST, name: CLIENT, validFrom: FIRST }, w.opts)
    await a13.grantScope(w.page, { login: 'U-140', scopeKind: 'client', scopeRef: CLIENT, validFrom: FIRST, reason: 'إعداد شفتات الفوسفات' }, w.opts)
  }),
  step('0.2', 1, 'تجهيز الموظفين وعقودهم', 'hr', 'التسجيل الميداني للموظفين', 'نجهز الهويات والعقود قبل العرض.', ['جميع موظفي الأطقم الأربعة: 14 موظفاً.'], async w => {
    w.data.people = []
    for (const job of new Set(crews.flatMap(c => c.people.map(p => p.job.value)))) await a5.createJobTitle(w.page, { nameAr: job }, w.opts)
    for (const crew of crews) for (const person of crew.people) {
      const draft = await e7.createDraft(w.page, { alias: `R${person.row}`, nameAr: person.name, site: SITE, hireDate: FIRST }, w.opts)
      await e7.submit(w.page, { draftId: draft.id, nameAr: person.name }, w.opts)
      const approved = await e7.approve(w.page, { draftId: draft.id }, w.opts)
      const identity = approved.json as { personId: string; masterJobNumber: string }
      if (!identity.personId || !identity.masterJobNumber) throw new Error('SETUP BLOCKED: onboarding identity missing')
      await e3.createContract(w.page, { person: identity.masterJobNumber, personId: identity.personId, site: SITE, department: DEPT, jobTitle: person.job.value, attendanceType: 'شفتات', payRate: person.salary.value, effectiveFrom: FIRST, workPackage: CLIENT, isPrimary: true }, w.opts)
      const contractId = w.sql(`SELECT id FROM employment_contract WHERE person_id='${quote(identity.personId)}' ORDER BY created_at DESC LIMIT 1`)
      await e4.createManualBadgeIdentifier(w.page, { personId: identity.personId, personAlias: person.name, personJobNumber: identity.masterJobNumber, rawBadge: person.badge.value, siteId: w.sql(`SELECT id FROM site WHERE name_ar='${quote(SITE)}'`), siteName: SITE, validFrom: FIRST }, w.opts)
      w.data.people.push({ ...person, crew: crew.code, ...identity, contractId })
    }
    save(w, 'setup-people', w.data.people)
  }),
  step('1.1', 1, 'ما الذي سنُدخله؟', 'pm', 'ملف العميل — ورقة Roster', 'نحوّل جدول تموز إلى أطقم واضحة.', [
    'الطاقم: مجموعة موظفين بجدول عمل واحد.',
    'صباحي ثابت: 7 أشخاص، 204س/19يوم. مسائي ثابت: 3، 204س/17يوم.',
    'المتقلبان: شخصان لكل طاقم، 204س/18يوم. سنسند الجميع: 14 موظفاً.',
  ], async w => { save(w, 'source-summary', expected); }),
  ...expected.shifts.map((shift, i) => step(`2.${i + 1}`, 2, shift.name, 'pm', 'أنواع الشفتات',
    shift.overnight ? 'نربط الليلة بتاريخ بدايتها.' : shift.hours === 6 ? 'نعرّف ساعات يوم التسليم وحدها.' : 'نعرّف نافذة الشفت قبل تكرارها.',
    shift.overnight ? ['18:00 إلى 06:00 في اليوم التالي.', 'الساعات مستنتجة من البصمات في مرجع الأطقم.'] : [`${shift.start} إلى ${shift.end}، ${shift.hours} ساعة.`, ...(i === 0 ? ['الشفت: فترة عمل ببداية ونهاية محددتين.'] : [])],
    async w => { await r1.createShiftType(w.page, { name: shift.name, start: shift.start, end: shift.end, handover: null, site: SITE }, w.opts) })),
  step('2.5', 2, 'أثر أنواع الشفتات', 'pm', 'أنواع الشفتات', 'نرى النوافذ الأربع بعد حفظها.', ['نهاري، ليلي، ونصفان للتسليم.'], async w => {
    const rows = await r1.listShiftTypes(w.page, shot(w, 'shift-types'))
    save(w, 'shift-types-visible', rows)
    const actual = JSON.parse(w.sql("SELECT json_agg(json_build_object('name',name_ar,'start',left(window_start::text,5),'end',left(window_end::text,5)) ORDER BY name_ar)::text FROM shift_type")) as Array<{ name: string; start: string; end: string }>
    for (const s of expected.shifts) assert(w, `window:${s.key}`, { name: s.name, start: s.start, end: s.end }, actual.find(a => a.name === s.name))
  }),
  step('3.1', 3, 'صباحي ثابت', 'pm', 'تعريفات الدورات', 'الدورة: تسلسل عمل وراحة يتكرر تلقائياً.', [
    '14 يوماً: نصف مسائي، 6 نهاريات، نصف صباحي، 6 راحة.',
    'بداية الدورة: تاريخ أول يوم بالتسلسل.',
    'البداية 28 حزيران؛ يتكرر الدخول 12 و26 تموز.',
  ], async w => { await r2.createCycle(w.page, { ...definitions[0]!, site: SITE, department: DEPT }, w.opts) }),
  step('3.2', 3, 'مسائي ثابت', 'pm', 'تعريفات الدورات', 'نكرر سبع ليال ثم سبعة أيام راحة.', ['14 يوماً؛ البداية 28 حزيران.', 'الليلة تنتهي صباح اليوم التالي.'], async w => {
    await r2.createCycle(w.page, { ...definitions[1]!, site: SITE, department: DEPT }, w.opts)
  }),
  step('3.3', 3, 'صباحي متقلب', 'pm', 'تعريفات الدورات', 'نكرر نهاراً ثم ليلاً داخل دورة واحدة.', ['28 يوماً: كتلة النهار ثم 6 راحة ثم 7 ليال ثم 7 راحة.', 'بداية كتلة النهار 12 تموز.'], async w => {
    await r2.createCycle(w.page, { ...definitions[2]!, site: SITE, department: DEPT }, w.opts)
  }),
  step('3.4', 3, 'مسائي متقلب', 'pm', 'تعريفات الدورات', 'إزاحة الطاقم: تأخير بداية الجدول بعدد أيام.', ['نفس التسلسل، بإزاحة 14 يوماً.', 'الواجهة لا تتيح إزاحة طاقم ثانٍ.', 'البديل: دورة مماثلة تبدأ 26 تموز.'], async w => {
    await w.quietly(() => r2.createCycle(w.page, { ...definitions[3]!, site: SITE, department: DEPT }, w.opts))
    save(w, 'crew-offset-gap', { classification: 'product', expected: 'One 28-day cycle, offsets [0,14]', actual: 'R-2 sends crew_offsets:[0] only', approximation: 'B4 repeats the B3 sequence with anchor_date 2026-07-26 rather than 2026-07-12' })
  }),
  step('3.5', 3, 'أثر الدورة في تموز', 'pm', 'تعريفات الدورات', 'نرى النهاريات ونصفي التسليم والراحة.', ['المعاينة تعرض أول 28 يوماً من تموز.', 'الدورة تتكرر قبل تاريخ البداية وبعده.'], async w => {
    const result = await r2.inspectCycleProjection(w.page, { cycle: 'B1', from: FIRST }, shot(w, 'cycle-july'))
    save(w, 'cycle-july', result)
    assert(w, 'cycle-preview-days', 28, result.projection.length)
  }),
  step('4.1', 4, 'توليد أيام تموز', 'pm', 'تعريفات الدورات', 'النمط: جدول الدورة على تواريخ محددة.', ['نختار 1 إلى 31 تموز ثم «توليد».', 'نكرر بهدوء لبقية الأطقم.'], async w => {
    for (const [i, crew] of crews.entries()) {
      const generate = () => r2.generatePatterns(w.page, { cycle: crew.code, from: FIRST, to: LAST, periodKind: 'monthly_slice', patternCode: `${crew.code}-JUL26` }, w.opts)
      if (i === 0) await generate(); else await w.quietly(generate)
    }
    await w.quietly(() => r2.generatePatterns(w.page, { cycle: 'B1', from: '2026-01-01', to: '2026-12-31', periodKind: 'yearly_plan', patternCode: 'B1-YEAR26' }, w.opts))
  }),
  step('4.2', 4, 'أثر التوليد', 'pm', 'سجل الأنماط', 'نقرأ ما أنتجته الدورة يوماً بيوم.', ['صباحي ثابت: 204 ساعات و19 يوم عمل.', 'كل صف تاريخ وشفت أو راحة.'], async w => {
    for (const [i, crew] of crews.entries()) {
      const read = () => r3.readPatternDays(w.page, { pattern: `${crew.code}-JUL26`, period: MONTH }, i === 0 ? shot(w, 'pattern-july') : w.opts)
      const result = i === 0 ? await read() : await w.quietly(read)
      save(w, `pattern-${crew.code}`, result)
      compareDays(w, `pattern-days:${crew.code}`, crew, result.days)
    }
    await w.quietly(() => r3.readPatternDays(w.page, { pattern: 'B1-JUL26', period: MONTH }, w.opts))
  }),
  step('5.1', 5, 'نضع الموظفين على الأطقم', 'pm', 'الخط الزمني للإسناد', 'الإسناد: ربط موظف بنمط من تاريخ.', ['نختار عبدالله ضيف الله سعد دويليب ثم صباحي ثابت.', 'السريان من 1 تموز، ثم حفظ.', 'نكرر بهدوء لبقية الموظفين الثلاثة عشر.'], async w => {
    for (const [i, person] of w.data.people.entries()) {
      const assign = () => r5.assign(w.page, { person: person.masterJobNumber, validFrom: FIRST, contract: person.contractId, pattern: `${person.crew}-JUL26`, patternId: patternId(w, `${person.crew}-JUL26`) }, w.opts)
      if (i === 0) await assign(); else await w.quietly(assign)
    }
  }),
  step('5.2', 5, 'أثر الإسناد', 'pm', 'الخط الزمني للإسناد', 'نرى الأشخاص ومتى بدأ جدول كل منهم.', ['على الروستر 14 موظفاً: 7، 3، 2، 2.', 'الإسناد المولَّد يتبع الدورة بصورة مستمرة.'], async w => {
    save(w, 'assignments-visible', await r5.readAssignments(w.page, shot(w, 'assignment-timeline')))
    for (const person of w.data.people) {
      const days = JSON.parse(w.sql(`SELECT json_agg(json_build_object('date',pd.date::text,'seconds',pd.seconds,'shift_type_id',pd.shift_type_id) ORDER BY pd.date)::text FROM pattern_assignment pa JOIN pattern_day pd ON pd.roster_pattern_id=pa.roster_pattern_id AND pd.date>=pa.valid_from AND (pa.valid_to IS NULL OR pd.date<pa.valid_to) WHERE pa.person_id='${quote(person.personId)}' AND pd.date BETWEEN '${FIRST}' AND '${LAST}'`))
      const crew = crews.find(c => c.code === person.crew)!
      compareDays(w, `person-days:${person.row}`, crew, days ?? [])
      assert(w, `person-hours:${person.row}`, person.required_hours.value, days.reduce((s: number, d: { seconds: number }) => s + Number(d.seconds) / 3600, 0))
      assert(w, `person-work-days:${person.row}`, person.work_days.value, days.filter((d: { seconds: number }) => Number(d.seconds) > 0).length)
      const identity = JSON.parse(w.sql(`SELECT json_build_object('name',name_ar,'badge',(SELECT value FROM person_identifier WHERE person_id=p.id AND kind='client_badge' LIMIT 1))::text FROM person p WHERE p.id='${quote(person.personId)}'`))
      assert(w, `person-identity:${person.row}`, { name: person.name, badge: person.badge.value }, identity)
    }
  }),
  step('5.3', 5, 'أثر السنة كاملة', 'pm', 'الخطة السنوية', 'نرى الأيام التي يتكرر فيها الجدول طوال السنة.', ['نختار صباحي ثابت ثم تموز من شريط السنة.', 'هذه الشاشة تعرض النمط؛ أسماء الأشخاص في الخط الزمني للإسناد.'], async w => {
    const result = await r4.readYearlyPlan(w.page, { month: MONTH, pattern: 'صباحي ثابت' }, shot(w, 'yearly-plan'))
    save(w, 'yearly-plan', result)
    compareDays(w, 'yearly-plan-july', crews[0]!, result.days)
    assert(w, 'yearly-plan-days', 365, result.days.length)
  }),
  step('5.4', 5, 'مطلوب شخص واحد في تموز', 'pay', 'عرض المطلوب', 'المطلوب: ساعات العمل الناتجة عن الإسناد.', ['عبدالله: 204 ساعات و19 يوم عمل.', 'نقرأ بقية الموظفين بهدوء للتحقق.'], async w => {
    for (const [i, person] of w.data.people.entries()) {
      const read = () => r7.readMatloub(w.page, { month: MONTH, person: person.masterJobNumber, showDays: i === 0 }, i === 0 ? shot(w, 'person-required-july') : w.opts)
      const result = i === 0 ? await read() : await w.quietly(read)
      save(w, `required-${person.row}`, result)
      assert(w, `required-screen-contracts:${person.row}`, 1, result.contracts.length)
      const number = (s: string) => Number(s.replaceAll(',', '').match(/\d+(?:\.\d+)?/)?.[0])
      assert(w, `required-screen-hours:${person.row}`, person.required_hours.value, number(result.contracts[0]!.requiredHours))
      assert(w, `roster-screen-hours:${person.row}`, person.required_hours.value, number(result.contracts[0]!.rosterHours))
    }
    await w.quietly(() => r7.readMatloub(w.page, { month: MONTH, person: w.data.people[0].masterJobNumber, showDays: true }, w.opts))
  }),
  step('6.1', 6, 'ما عدد الموظفين المعلن؟', 'pm', 'إعلان روستر العميل', 'الإعلان: العدد الذي نلتزم بتغطيته للعميل.', ['الأعداد مشتقة من ملف الرواتب: 7، 3، 2، 2.', 'ليست أرقام إعلان مستقل من العميل.', 'سنعلن 14 موظفاً؛ والجميع على الروستر.'], async () => {}),
  step('6.2', 6, 'التغطية اليومية وجدول الطاقم', 'pm', 'إعلان روستر العميل', 'سلسلة الدوام: ساعات تغطية يومية يطلبها العميل.', ['الإعلان: ما يشتريه العميل من تغطية يومية.', 'الروستر: أيام عمل كل طاقم وراحته.', 'فرق الساعات متوقع؛ لا يعني نقصاً في الموظفين.'], async w => {
    save(w, 'declaration-vs-roster', { classification: 'by design (BR-24)', source: 'docs/requirements.md:334', crews: crews.map(c => ({ crew: c.code, coverageHours: c.declaration.screen_hours.value, rosterHours: c.declaration.source_calendar_hours.value })), reason: 'A daily coverage commitment and employee work/rest calendars are separate objects. Their hours difference is intentional, not a defect. The 12*1 commitment is illustrative, not supplied client data.' })
  }),
  step('6.3', 6, 'إدخال إعلان العميل', 'pm', 'إعلان روستر العميل', 'نحفظ العدد وساعات التغطية اليومية.', ['ندخل صفاً لكل طاقم بتغطية تدريبية 12 ساعة يومياً.', 'نقرأ المعاينة قبل تأكيد الاستيراد.'], async w => {
    save(w, 'declaration-import', await r9.enterDeclaration(w.page, { ...scope, rows: crews.map(c => ({ code: c.code, duty: c.declaration.duty.value, heads: c.declaration.heads.value })) }, w.opts))
  }),
  step('6.4', 6, 'نربط الإعلان بالجدول', 'pm', 'إعلان روستر العميل', 'الربط: اختيار النمط المقابل لاسم طاقم العميل.', ['نختار صباحي ثابت مقابل صفه.', 'نكرر بهدوء لبقية الأطقم.', 'الربط لا ينقل موظفاً ولا يغيّر الساعات.'], async w => {
    for (const [i, crew] of crews.entries()) {
      const map = () => r9.mapDeclaration(w.page, { ...scope, code: crew.code, pattern: `${crew.code}-JUL26`, patternId: patternId(w, `${crew.code}-JUL26`) }, w.opts)
      if (i === 0) await map(); else await w.quietly(map)
    }
    const read = await r9.readDeclarations(w.page, scope, shot(w, 'declaration-mapped'))
    save(w, 'declarations-visible', read)
    assert(w, 'declaration-count', 4, read.rows.length)
    for (const crew of crews) {
      const row = read.rows.find((r: { declared_shift_code: string }) => r.declared_shift_code === crew.code)
      assert(w, `declaration:${crew.code}`, { heads: crew.declaration.heads.value, duty: crew.declaration.duty.value, pattern: patternId(w, `${crew.code}-JUL26`) }, row ? { heads: row.declared_headcount, duty: row.duty_string, pattern: row.mapped_pattern_id } : null)
      const rostered = JSON.parse(w.sql(`SELECT json_build_object('heads',count(DISTINCT pa.person_id),'hours',sum(pd.seconds)/3600)::text FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id JOIN pattern_day pd ON pd.roster_pattern_id=rp.id AND pd.date>=pa.valid_from AND (pa.valid_to IS NULL OR pd.date<pa.valid_to) WHERE rp.generated_from_cycle_id=(SELECT id FROM cycle_definition WHERE code='${crew.code}') AND pd.date BETWEEN '${FIRST}' AND '${LAST}'`))
      assert(w, `crew-rostered:${crew.code}`, { heads: crew.declaration.rostered_heads.value, hours: crew.declaration.rostered_hours.value }, rostered)
      assert(w, `crew-head-gap:${crew.code}`, crew.declaration.head_gap.value, row.declared_headcount - rostered.heads)
    }
  }),
  step('6.5', 6, 'أثر الإعلان مقابل الإسناد', 'pay', 'فروقات الروستر', 'نقارن عدد الموظفين المعلن بما على الروستر.', ['المعلن 14 موظفاً، على الروستر 14؛ فرق العدد صفر.', 'التغطية اليومية 372 ساعة للفرد؛ روستر الطاقم 204 ساعات.', 'فرق الساعات متوقع لاختلاف التغطية عن جدول العمل.'], async w => {
    const result = await r10.readVariance(w.page, scope, shot(w, 'roster-variance'))
    save(w, 'variance-visible', result)
    assert(w, 'variance-departments', 1, result.rows.length)
    for (const key of ['declared_heads', 'employed_heads', 'head_gap', 'declared_seconds', 'roster_seconds', 'seconds_gap'] as const) {
      assert(w, `variance:${key}`, expected.variance[key], result.rows[0]?.[key])
      assert(w, `variance-total:${key}`, expected.variance[key], result.totals?.[key])
    }
    assert(w, 'variance-unmapped', [], result.rows[0]?.unmapped_codes)
    save(w, 'check-summary', { status: 'PASS with documented crew-offset UI limitation', assertions: w.data.assertions.length, shiftWindows: 4, cycles: 4, patternDays: 124, personDays: w.data.people.length * 31, people: w.data.people.length, requiredReadScreens: w.data.people.length, declarationRows: 4, varianceMeasures: 6, productGaps: ['UI crew offset unavailable'], byDesign: ['BR-24 daily coverage commitment is separate from employee work/rest calendars'], declaredHeads: expected.variance.declared_heads, rosteredHeads: expected.variance.employed_heads, headGap: expected.variance.head_gap })
    return { facts: [['عدد الموظفين المعلن', String(expected.variance.declared_heads)], ['على الروستر', String(expected.variance.employed_heads)], ['فرق العدد', String(expected.variance.head_gap)]] }
  }),
  step('7.1', 7, 'ما الذي صار جاهزاً؟', 'pay', 'أنواع الشفتات، سجل الأنماط، عرض المطلوب', 'أصبح إعداد الشفتات قابلاً للمراجعة.', ['أدخلنا النوافذ والدورات وربطنا الموظفين وأعلنا العدد.', 'نراجع الأيام في سجل الأنماط، والساعات في عرض المطلوب، والعدد في فروقات الروستر.', 'نقل موظف لطاقم آخر يبدأ بإسناد مؤرّخ جديد؛ النقل والتبديل خارج هذا العرض.'], async () => {}),
]
