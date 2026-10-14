import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a8, e2, r1, r2, r5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type InputPerson = { alias: string; attendanceType: string; patternCode: 'M' | 'S1' | 'S2' | 'K'; payRate: string; hireDate: string; ss: { enrolled: boolean; registeredWage: string | null; thresholdDays: number | null } }
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
type CreatedContract = { id: string; alias: string; contractKey: string; payRate: string; payRateKind: string; isPrimary: boolean; effectiveFrom: string; workPackageId: string | null }
type Shift = { id: string; name: string; start: string; end: string; crosses: boolean; seconds: number; handover: string | null; site: string }
type CycleRow = { id: string; length: number; anchor: string; sequence: Array<{ shift_type_id: string | null; days: number }> }
type PatternDay = { date: string; dayKind: string; seconds: number; shiftId: string | null; shiftName: string | null }
type RosterPlan = {
  key: 'M' | 'S1' | 'S2' | 'K'
  shift: Shift
  code: string
  pattern: string
  name: string
  anchor: string
  length: number
  segments: Array<{ shift: string; days: number }>
  expectedScheduleDates: string[]
  expectedPublicHolidayDates: string[]
  rosterHoursBeforeHolidayOverlay: number
  expectedRequiredHours: number
  cycleId?: string
  projectionId?: string
  assignablePatternId?: string
  patternDays?: PatternDay[]
  holidayDayClasses?: Array<{ date: string; dayKind: string; seconds: number }>
}
type HolidayRow = { id: string; name: string; date: string; blockId: string | null; lengthDays: number; dayIndex: number; confirmed: boolean }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gold05_202605'
const clientName = 'شركة المثلث الذهبي'
const siteName = 'موقع المثلث الذهبي — غير مسمى'
const departmentName = 'عام'
const startDate = '2026-05-01'
const endDate = '2026-05-31'
const hrLogin = 'QA-GOLD05-HR'
const rosterAdminLogin = 'U-140'
const supervisorLogin = 'QA-GOLD05-SUPERVISOR'
const enrolledAliases = new Set(['D01', 'D02', 'D03', 'D04', 'D05', 'D06', 'D07', 'D08', 'D09', 'D10'])
if (config.expectedDb !== database || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 A-8/E-2/R-1/R-2/R-5 setup requires the guarded 3630/4803 stack.')
}
const input = JSON.parse(readFileSync(path.join(config.runDir, 'data/gold05-setup-map.json'), 'utf8')) as { database: string; people: InputPerson[] }
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const contractReadback = JSON.parse(readFileSync(path.join(config.runDir, 'data/gold05-contract-create-readback.json'), 'utf8')) as { database: string; contracts: CreatedContract[] }
const hireReadback = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1-e2-hire-dates.json'), 'utf8')) as { database: string; hire_date: string; reason: string; succeeded: string[] }
if (input.database !== database || input.people.length !== 14 || registered.length !== 14 || contractReadback.database !== database
  || contractReadback.contracts.length !== 14 || hireReadback.database !== database || hireReadback.hire_date !== '2026-01-01'
  || enrolledAliases.size !== 10 || [...enrolledAliases].some((alias) => !hireReadback.succeeded.includes(alias))) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 roster and SS setup needs 14 people/contracts and the exact ten saved E-2 hire placeholders.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `gold05-payroll-${key}`, config }).result.trim()
const save = (file: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', file)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const registeredByAlias = new Map(registered.map((person) => [person.alias, person]))
const contractByAlias = new Map(contractReadback.contracts.map((contract) => [contract.alias, contract]))
const siteIds = JSON.parse(query(`
  SELECT json_build_object('legalEntity',s.legal_entity_id,'site',s.id,'department',d.id)::text
    FROM client c JOIN site s ON s.client_id=c.id JOIN department d ON d.site_id=s.id
   WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL
`, 'site-department-entity-ids')) as { legalEntity: string; site: string; department: string }
if (!siteIds.legalEntity || !siteIds.site || !siteIds.department) throw new HarnessError('DATABASE', 'GOLD05 persisted organization scope is incomplete.')
for (const person of input.people) {
  const registeredPerson = registeredByAlias.get(person.alias)
  const contract = contractByAlias.get(person.alias)
  if (!registeredPerson || !contract || contract.contractKey !== `${person.alias}-P` || !contract.isPrimary
    || contract.effectiveFrom !== startDate || contract.payRateKind !== (person.patternCode === 'K' ? 'daily' : 'monthly')
    || contract.workPackageId !== null) {
    throw new HarnessError('DATABASE', `GOLD05 person/contract mapping differs for ${person.alias}.`)
  }
}

const plans: RosterPlan[] = [
  {
    key: 'M', shift: { id: '', name: 'gold05-monthly-8h', start: '08:00', end: '16:00', crosses: false, seconds: 28_800, handover: null, site: siteIds.site },
    code: 'GOLD05-M-6ON1OFF-MAY2026', pattern: 'GOLD05-M-6ON1OFF-MAY2026', name: 'M 6 on / Friday rest — May 2026',
    anchor: '2026-05-02', length: 7, segments: [{ shift: 'gold05-monthly-8h', days: 6 }, { shift: '', days: 1 }], rosterHoursBeforeHolidayOverlay: 208, expectedRequiredHours: 168,
    expectedScheduleDates: ['2026-05-02','2026-05-03','2026-05-04','2026-05-05','2026-05-06','2026-05-07','2026-05-09','2026-05-10','2026-05-11','2026-05-12','2026-05-13','2026-05-14','2026-05-16','2026-05-17','2026-05-18','2026-05-19','2026-05-20','2026-05-21','2026-05-23','2026-05-24','2026-05-25','2026-05-26','2026-05-27','2026-05-28','2026-05-30','2026-05-31'],
    expectedPublicHolidayDates: ['2026-05-25','2026-05-26','2026-05-27','2026-05-28','2026-05-30'],
  },
  {
    key: 'S1', shift: { id: '', name: 'gold05-shift-s1-16h', start: '06:00', end: '22:00', crosses: false, seconds: 57_600, handover: null, site: siteIds.site },
    code: 'GOLD05-S1-7ON7OFF-MAY2026', pattern: 'GOLD05-S1-7ON7OFF-MAY2026', name: 'S1 7 on / 7 off — May 2026',
    anchor: '2026-04-26', length: 14, segments: [{ shift: 'gold05-shift-s1-16h', days: 7 }, { shift: '', days: 7 }], rosterHoursBeforeHolidayOverlay: 256, expectedRequiredHours: 160,
    expectedScheduleDates: ['2026-05-01','2026-05-02','2026-05-10','2026-05-11','2026-05-12','2026-05-13','2026-05-14','2026-05-15','2026-05-16','2026-05-24','2026-05-25','2026-05-26','2026-05-27','2026-05-28','2026-05-29','2026-05-30'],
    expectedPublicHolidayDates: ['2026-05-25','2026-05-26','2026-05-27','2026-05-28','2026-05-29','2026-05-30'],
  },
  {
    key: 'S2', shift: { id: '', name: 'gold05-shift-s2-16h', start: '14:00', end: '06:00', crosses: true, seconds: 57_600, handover: null, site: siteIds.site },
    code: 'GOLD05-S2-7ON7OFF-MAY2026', pattern: 'GOLD05-S2-7ON7OFF-MAY2026', name: 'S2 7 on / 7 off — May 2026',
    anchor: '2026-05-03', length: 14, segments: [{ shift: 'gold05-shift-s2-16h', days: 7 }, { shift: '', days: 7 }], rosterHoursBeforeHolidayOverlay: 240, expectedRequiredHours: 240,
    expectedScheduleDates: ['2026-05-03','2026-05-04','2026-05-05','2026-05-06','2026-05-07','2026-05-08','2026-05-09','2026-05-17','2026-05-18','2026-05-19','2026-05-20','2026-05-21','2026-05-22','2026-05-23','2026-05-31'],
    expectedPublicHolidayDates: [],
  },
  {
    key: 'K', shift: { id: '', name: 'gold05-daily-k-12h', start: '08:00', end: '20:00', crosses: false, seconds: 43_200, handover: null, site: siteIds.site },
    code: 'GOLD05-K-STATIC31-MAY2026', pattern: 'GOLD05-K-STATIC31-MAY2026', name: 'K static 31-day slice — May 2026',
    anchor: startDate, length: 31, segments: [{ shift: '', days: 1 }, { shift: 'gold05-daily-k-12h', days: 6 }, { shift: '', days: 1 }, { shift: 'gold05-daily-k-12h', days: 18 }, { shift: '', days: 1 }, { shift: 'gold05-daily-k-12h', days: 1 }, { shift: '', days: 1 }, { shift: 'gold05-daily-k-12h', days: 2 }], rosterHoursBeforeHolidayOverlay: 324, expectedRequiredHours: 276,
    expectedScheduleDates: Array.from({ length: 31 }, (_, index) => index + 1).filter((day) => ![1,8,27,29].includes(day)).map((day) => `2026-05-${String(day).padStart(2, '0')}`),
    expectedPublicHolidayDates: ['2026-05-25','2026-05-26','2026-05-28','2026-05-30'],
  },
]

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: hrLogin })
const rosterAdminContext = await createContext(browser, { config, userId: rosterAdminLogin })
const supervisorContext = await createContext(browser, { config, userId: supervisorLogin })
const contexts = [hrContext, rosterAdminContext, supervisorContext]
const ssReadbacks: Array<Record<string, unknown>> = []
const shiftReadbacks: Shift[] = []
const rosterAssignments: Array<Record<string, unknown>> = []
let holidayReadback: HolidayRow[] = []
let calendarReadback: Record<string, unknown> | null = null
let holidayRepair: Record<string, unknown> | null = null
try {
  const hr = await loginAs(hrContext, hrLogin, config)
  const rosterAdmin = await loginAs(rosterAdminContext, rosterAdminLogin, config)
  const supervisor = await loginAs(supervisorContext, supervisorLogin, config)

  // Hire placeholders have already been saved through E-2; SS is now entered once per eligible person.
  let firstSsEvidence = true
  for (const person of input.people) {
    const identity = registeredByAlias.get(person.alias)!
    const enrolled = enrolledAliases.has(person.alias)
    if (enrolled !== person.ss.enrolled || (enrolled && Number(person.ss.registeredWage) !== Number(person.payRate))) {
      throw new HarnessError('CONFIGURATION', `SS-BK setup-map wage or enrolment differs for ${person.alias}.`)
    }
    const beforeRaw = query(`SELECT json_build_object('hireDate',hire_date::text,'enrolled',ss_enrolled,
      'registeredWage',coalesce(ss_registered_wage::text,'0'),'enrolledFrom',ss_enrolled_from::text)::text FROM person WHERE id=${quote(identity.personId)}`, `ss-before-${person.alias}`)
    const before = JSON.parse(beforeRaw) as { hireDate: string; enrolled: boolean; registeredWage: string; enrolledFrom: string | null }
    const wantedHireDate = person.hireDate
    if (before.hireDate !== wantedHireDate) throw new HarnessError('DATABASE', `Hire date ordering/readback differs before SS for ${person.alias}: ${JSON.stringify(before)}.`)
    if (enrolled) {
      if (!before.enrolled || Number(before.registeredWage) !== Number(person.payRate) || before.enrolledFrom !== startDate) {
        const result = await e2.setSsEnrolment(hr, {
          person: identity.jobNumber, personId: identity.personId, enrolled: true, enrolledFrom: startDate, registeredWage: person.payRate,
          reason: `CONVENTION SS-BK: ${person.alias} is in the exact ten-person enrolled cohort at registered wage C=${person.payRate} JOD from 2026-05-01; entered once per person.`,
        }, { config, ...(firstSsEvidence ? { evidence: 'shot' as const, evidenceKey: 'stage1-gold05-e2-ss-first-enrolment' } : {}) })
        if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `E-2 SS enrolment returned HTTP ${result.status} for ${person.alias}.`, { status: result.status, payload: result.json })
        firstSsEvidence = false
      }
    }
    const afterRaw = query(`SELECT json_build_object('hireDate',hire_date::text,'enrolled',ss_enrolled,
      'registeredWage',coalesce(ss_registered_wage::text,'0'),'enrolledFrom',ss_enrolled_from::text)::text FROM person WHERE id=${quote(identity.personId)}`, `ss-after-${person.alias}`)
    const after = JSON.parse(afterRaw) as typeof before
    if (after.enrolled !== enrolled || Number(after.registeredWage) !== (enrolled ? Number(person.payRate) : 0)
      || after.enrolledFrom !== (enrolled ? startDate : null)) {
      throw new HarnessError('DATABASE', `E-2 SS readback differs for ${person.alias}; only the ten ruled people may be enrolled: ${JSON.stringify(after)}.`)
    }
    ssReadbacks.push({ alias: person.alias, personId: identity.personId, hireDate: after.hireDate, enrolled: after.enrolled,
      registeredWage: after.registeredWage, enrolledFrom: after.enrolledFrom, enteredOncePerPerson: enrolled,
      sourceThresholdDays: person.ss.thresholdDays, personLevelThresholdFieldOffered: false })
  }

  // A-8 exposes a legal-entity annual calendar; Golden uses p0's default TAJWAL employing entity.
  let calendars = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'legalEntityId',legal_entity_id,'year',year)
    ORDER BY created_at),'[]'::json)::text FROM holiday_calendar WHERE legal_entity_id=${quote(siteIds.legalEntity)} AND year=2026`, 'calendar-before')) as Array<{ id: string; legalEntityId: string; year: number }>
  if (calendars.length > 1) throw new HarnessError('DATABASE', `More than one 2026 A-8 calendar exists for p0's default TAJWAL entity: ${JSON.stringify(calendars)}.`)
  if (!calendars.length) {
    const created = await a8.createHolidayCalendar(hr, { year: 2026 }, { config, evidence: 'shot', evidenceKey: 'stage1-gold05-a8-calendar-2026' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-8 calendar create returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    calendars = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'legalEntityId',legal_entity_id,'year',year)
      ORDER BY created_at),'[]'::json)::text FROM holiday_calendar WHERE legal_entity_id=${quote(siteIds.legalEntity)} AND year=2026`, 'calendar-after-create')) as typeof calendars
  }
  if (calendars.length !== 1 || calendars[0]!.legalEntityId !== siteIds.legalEntity || Number(calendars[0]!.year) !== 2026) {
    throw new HarnessError('DATABASE', `A-8 annual calendar does not resolve to p0's default TAJWAL entity: ${JSON.stringify(calendars)}.`)
  }
  const holidayRows = () => JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',h.id,'name',h.name_ar,'date',h.date::text,
    'blockId',h.block_id,'lengthDays',h.length_days,'dayIndex',h.day_index,'confirmed',h.confirmed_at IS NOT NULL) ORDER BY h.date),'[]'::json)::text
    FROM holiday h WHERE h.calendar_id=${quote(calendars[0]!.id)} AND h.date BETWEEN DATE '2026-05-25' AND DATE '2026-05-30' AND h.archived_at IS NULL`, 'holiday-may-25-30')) as HolidayRow[]
  const expectedHolidayNames = new Map<string, string>([
    ['2026-05-25', 'عيد الاستقلال 2026'], ['2026-05-26', 'عيد الأضحى 2026'], ['2026-05-27', 'عيد الأضحى 2026'],
    ['2026-05-28', 'عيد الأضحى 2026'], ['2026-05-29', 'عيد الأضحى 2026'], ['2026-05-30', 'عيد الأضحى 2026'],
  ])
  holidayReadback = holidayRows()
  if (!holidayReadback.length) {
    const independence = await a8.addHoliday(hr, { calendarYear: 2026, date: '2026-05-25', name: 'عيد الاستقلال 2026', days: 1 }, { config, evidence: 'shot', evidenceKey: 'stage1-gold05-a8-independence' })
    if (independence.status < 200 || independence.status >= 300) throw new ProductError('API_NON_2XX', `A-8 Independence Day create returned HTTP ${independence.status}.`, { status: independence.status })
    const independenceConfirm = await a8.confirmHoliday(hr, { holiday: 'عيد الاستقلال 2026' }, { config })
    if (independenceConfirm.status < 200 || independenceConfirm.status >= 300) throw new ProductError('API_NON_2XX', `A-8 Independence Day confirmation returned HTTP ${independenceConfirm.status}.`, { status: independenceConfirm.status })
    const eid = await a8.addHoliday(hr, { calendarYear: 2026, date: '2026-05-26', name: 'عيد الأضحى 2026', days: 5 }, { config, evidence: 'shot', evidenceKey: 'stage1-gold05-a8-eid-al-adha' })
    if (eid.status < 200 || eid.status >= 300) throw new ProductError('API_NON_2XX', `A-8 Eid block create returned HTTP ${eid.status}.`, { status: eid.status })
    const eidConfirm = await a8.confirmHoliday(hr, { holiday: 'عيد الأضحى 2026' }, { config })
    if (eidConfirm.status < 200 || eidConfirm.status >= 300) throw new ProductError('API_NON_2XX', `A-8 Eid block confirmation returned HTTP ${eidConfirm.status}.`, { status: eidConfirm.status })
    holidayReadback = holidayRows()
  } else if (holidayReadback.length === 6 && holidayReadback.every((row) => expectedHolidayNames.get(row.date) === row.name)) {
    for (const name of [...new Set(holidayReadback.map((row) => row.name))]) {
      if (holidayReadback.some((row) => row.name === name && !row.confirmed)) {
        const result = await a8.confirmHoliday(hr, { holiday: name }, { config })
        if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-8 confirmation returned HTTP ${result.status} for ${name}.`, { status: result.status })
      }
    }
    holidayReadback = holidayRows()
  } else if (holidayReadback.length === 5
    && holidayReadback[0]?.date === '2026-05-25' && holidayReadback[0]?.name === 'عيد الاستقلال 2026'
    && holidayReadback.slice(1).every((row, index) => row.name === 'عيد الأضحى 2026' && row.date === `2026-05-${String(index + 26).padStart(2, '0')}`
      && row.lengthDays === 5 && row.dayIndex === index + 1 && row.confirmed)) {
    // The prior A-8 action returned on its first POST, leaving the confirmed first four
    // rows of an Eid block. A-8 has a unique active row per date, so preserve those
    // rows and add the missing last date as a standalone holiday instead of replacing
    // dates that cannot be recreated after archive.
    const partialBlockId = holidayReadback[1]!.blockId
    if (!partialBlockId || holidayReadback.slice(1).some((row) => row.blockId !== partialBlockId)) {
      throw new HarnessError('DATABASE', `A-8 partial block does not have one exact Eid block id: ${JSON.stringify(holidayReadback)}.`)
    }
    const missingDate = '2026-05-30'
    const missing = await a8.addHoliday(hr, { calendarYear: 2026, date: missingDate, name: 'عيد الأضحى 2026', days: 1 },
      { config, evidence: 'shot', evidenceKey: 'stage1-gold05-a8-eid-final-date-repair' })
    if (missing.status < 200 || missing.status >= 300) throw new ProductError('API_NON_2XX', `A-8 final Eid date create returned HTTP ${missing.status}.`, { status: missing.status })
    const missingRows = JSON.parse(query(`SELECT json_build_object('id',id,'name',name_ar,'date',date::text,'confirmed',confirmed_at IS NOT NULL)::text
      FROM holiday WHERE calendar_id=${quote(calendars[0]!.id)} AND date=DATE '${missingDate}' AND archived_at IS NULL`, 'eid-final-date-id')) as HolidayRow
    if (!missingRows?.id || missingRows.name !== 'عيد الأضحى 2026' || missingRows.date !== missingDate) {
      throw new HarnessError('DATABASE', `A-8 did not persist the exact standalone final Eid date: ${JSON.stringify(missingRows)}.`)
    }
    const eidConfirm = await a8.confirmHoliday(hr, { holidayId: missingRows.id }, { config })
    if (eidConfirm.status < 200 || eidConfirm.status >= 300) throw new ProductError('API_NON_2XX', `A-8 final Eid date confirmation returned HTTP ${eidConfirm.status}.`, { status: eidConfirm.status })
    holidayReadback = holidayRows()
    holidayRepair = { actor: hrLogin, action: 'A-8 add and exact-id confirm standalone 2026-05-30 row; retained the active 2026-05-26…29 rows',
      retainedPartialBlockId: partialBlockId, retainedRows: 4, addedDate: missingDate, addedHolidayId: missingRows.id,
      reason: 'prior addHoliday action returned after first POST; active date uniqueness prevents archive-and-recreate, so the missing date was added without altering existing dates' }
  } else {
    throw new HarnessError('DATABASE', `A-8 has a partial or conflicting holiday block on May 25–30; refusing to overwrite: ${JSON.stringify(holidayReadback)}.`)
  }
  const mayFirstHoliday = Number(query(`SELECT count(*) FROM holiday h WHERE h.calendar_id=${quote(calendars[0]!.id)}
    AND h.date=DATE '2026-05-01' AND h.confirmed_at IS NOT NULL AND h.archived_at IS NULL`, 'may-first-holiday'))
  const holidayList = await a8.listHolidays(hr, { year: 2026, archived: 'active' }, { config })
  if (holidayReadback.length !== 6 || holidayReadback.some((row) => !row.confirmed || expectedHolidayNames.get(row.date) !== row.name)
    || mayFirstHoliday !== 0) {
    throw new HarnessError('DATABASE', `A-8 readback did not confirm the requested dates and keep May 1 ordinary: ${JSON.stringify(holidayReadback)}.`)
  }
  calendarReadback = { scope: 'legal_entity', legalEntityId: siteIds.legalEntity, calendarId: calendars[0]!.id, year: 2026,
    dates: holidayReadback, listActionReadback: holidayList, may1Ordinary: mayFirstHoliday === 0,
    limitation: 'A-8 offers an annual legal-entity calendar; it does not expose a pattern/attendance-type/department selector.',
    repair: holidayRepair }

  // Site-specific R-1 shifts; all four no-break windows match the Golden May ruling.
  for (const plan of plans) {
    const readShift = () => JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'start',window_start::text,
      'end',window_end::text,'crosses',crosses_midnight,'seconds',nominal_seconds,'handover',handover_moment::text,'site',site_id)
      ORDER BY created_at),'[]'::json)::text FROM shift_type WHERE name_ar=${quote(plan.shift.name)}
      AND site_id=${quote(siteIds.site)} AND retired_at IS NULL`, `shift-${plan.key}`)) as Shift[]
    const before = readShift()
    if (before.length > 1) throw new HarnessError('DATABASE', `Duplicate GOLD05 R-1 shift ${plan.shift.name}.`)
    if (!before.length) {
      const result = await r1.createShiftType(rosterAdmin, { name: plan.shift.name, start: plan.shift.start, end: plan.shift.end, handover: null, site: siteName },
        { config, evidence: 'shot', evidenceKey: `stage1-gold05-r1-${plan.key.toLowerCase()}-shift` })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `R-1 ${plan.shift.name} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    }
    const saved = readShift()
    if (saved.length !== 1 || saved[0]!.start.slice(0, 8) !== `${plan.shift.start}:00` || saved[0]!.end.slice(0, 8) !== `${plan.shift.end}:00`
      || saved[0]!.crosses !== plan.shift.crosses || Number(saved[0]!.seconds) !== plan.shift.seconds
      || saved[0]!.handover !== null || saved[0]!.site !== siteIds.site) {
      throw new HarnessError('DATABASE', `R-1 shift readback differs from the requested no-break window: ${JSON.stringify(saved)}.`)
    }
    plan.shift = saved[0]!
    shiftReadbacks.push(saved[0]!)
  }

  for (const plan of plans) {
    const readCycles = () => JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',cd.id,'length',cd.cycle_length_days,
      'anchor',cd.anchor_date::text,'sequence',cd.shift_sequence) ORDER BY cd.created_at),'[]'::json)::text
      FROM cycle_definition cd WHERE cd.code=${quote(plan.code)} AND cd.scope_site_id=${quote(siteIds.site)}
        AND cd.scope_department_id=${quote(siteIds.department)} AND cd.retired_at IS NULL`, `cycle-${plan.key}`)) as CycleRow[]
    let cycles = readCycles()
    if (cycles.length > 1) throw new HarnessError('DATABASE', `Duplicate GOLD05 R-2 cycle ${plan.code}.`)
    if (!cycles.length) {
      const result = await r2.createCycle(rosterAdmin, { code: plan.code, name: plan.name, site: siteName, department: departmentName,
        lengthDays: plan.length, anchorDate: plan.anchor, segments: plan.segments },
      { config, evidence: 'shot', evidenceKey: `stage1-gold05-r2-${plan.key.toLowerCase()}-cycle` })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `R-2 create cycle ${plan.code} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
      cycles = readCycles()
    }
    const expectedSequence = plan.segments.map((segment) => ({
      shift_type_id: segment.shift ? plan.shift.id : null, days: segment.days,
    }))
    if (cycles.length !== 1 || Number(cycles[0]!.length) !== plan.length || cycles[0]!.anchor !== plan.anchor
      || cycles[0]!.sequence.length !== expectedSequence.length || cycles[0]!.sequence.some((segment, segmentIndex) =>
        segment.shift_type_id !== expectedSequence[segmentIndex]!.shift_type_id || Number(segment.days) !== expectedSequence[segmentIndex]!.days)) {
      throw new HarnessError('DATABASE', `R-2 cycle differs from the anchored GOLD05 pattern: ${JSON.stringify(cycles)}.`)
    }
    plan.cycleId = cycles[0]!.id
    const patternCount = Number(query(`SELECT count(*) FROM roster_pattern WHERE code=${quote(plan.pattern)}
      AND scope_site_id=${quote(siteIds.site)} AND scope_department_id=${quote(siteIds.department)}
      AND period_kind='monthly_slice' AND period_start=DATE '${startDate}' AND period_end=DATE '${endDate}' AND retired_at IS NULL`, `pattern-count-${plan.key}`))
    if (patternCount > 1) throw new HarnessError('DATABASE', `Duplicate GOLD05 R-2 May projection ${plan.pattern}.`)
    if (!patternCount) {
      const result = await r2.generatePatterns(rosterAdmin, { cycle: plan.code, from: startDate, to: endDate, periodKind: 'monthly_slice', patternCode: plan.pattern },
        { config, evidence: 'shot', evidenceKey: `stage1-gold05-r2-${plan.key.toLowerCase()}-may-projection` })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `R-2 generate ${plan.pattern} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    }
    const patternRaw = query(`SELECT json_build_object('id',rp.id,'code',rp.code,'start',rp.period_start::text,'end',rp.period_end::text,
      'cycleId',rp.generated_from_cycle_id,'days',count(pd.date),'workDays',count(*) FILTER (WHERE pd.day_kind='work'),
      'restDays',count(*) FILTER (WHERE pd.day_kind='rest'),'publicHolidayDays',count(*) FILTER (WHERE pd.day_kind='public_holiday'),
      'scheduledSeconds',coalesce(sum(pd.seconds) FILTER (WHERE pd.seconds>0),0),
      'workSecondsExcludingPublicHolidays',coalesce(sum(pd.seconds) FILTER (WHERE pd.day_kind='work'),0),
      'wrongShiftDays',count(*) FILTER (WHERE pd.seconds>0 AND pd.shift_type_id IS DISTINCT FROM ${quote(plan.shift.id)}))::text
      FROM roster_pattern rp LEFT JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
      WHERE rp.code=${quote(plan.pattern)} AND rp.scope_site_id=${quote(siteIds.site)} AND rp.scope_department_id=${quote(siteIds.department)}
        AND rp.period_kind='monthly_slice' AND rp.period_start=DATE '${startDate}' AND rp.period_end=DATE '${endDate}' AND rp.retired_at IS NULL
      GROUP BY rp.id`, `pattern-summary-${plan.key}`)
    const summary = JSON.parse(patternRaw) as { id: string; code: string; start: string; end: string; cycleId: string; days: number; workDays: number; restDays: number; publicHolidayDays: number; scheduledSeconds: number; workSecondsExcludingPublicHolidays: number; wrongShiftDays: number }
    const patternDays = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('date',pd.date::text,'dayKind',pd.day_kind,
      'seconds',pd.seconds,'shiftId',pd.shift_type_id,'shiftName',st.name_ar) ORDER BY pd.date),'[]'::json)::text
      FROM roster_pattern rp JOIN pattern_day pd ON pd.roster_pattern_id=rp.id LEFT JOIN shift_type st ON st.id=pd.shift_type_id
      WHERE rp.id=${quote(summary.id)}`, `pattern-days-${plan.key}`)) as PatternDay[]
    const actualScheduled = patternDays.filter((day) => day.seconds > 0 && day.shiftId === plan.shift.id).map((day) => day.date)
    const actualRestDates = patternDays.filter((day) => day.dayKind === 'rest').map((day) => day.date)
    const expectedRestDates = Array.from({ length: 31 }, (_, index) => `2026-05-${String(index + 1).padStart(2, '0')}`)
      .filter((date) => !plan.expectedScheduleDates.includes(date))
    const actualHolidayDates = patternDays.filter((day) => day.dayKind === 'public_holiday' && day.seconds > 0).map((day) => day.date)
    const scheduledHours = Number(summary.scheduledSeconds) / 3600
    const actualRequiredHours = Number(summary.workSecondsExcludingPublicHolidays) / 3600
    const expectedHolidayHours = plan.expectedPublicHolidayDates.length * plan.shift.seconds / 3600
    if (summary.code !== plan.pattern || summary.start !== startDate || summary.end !== endDate || summary.cycleId !== plan.cycleId
      || Number(summary.days) !== 31 || actualScheduled.join(',') !== plan.expectedScheduleDates.join(',')
      || actualRestDates.join(',') !== expectedRestDates.join(',')
      || actualHolidayDates.join(',') !== plan.expectedPublicHolidayDates.join(',')
      || Number(summary.publicHolidayDays) !== plan.expectedPublicHolidayDates.length
      || Number(summary.wrongShiftDays) !== 0 || scheduledHours !== plan.rosterHoursBeforeHolidayOverlay
      || actualRequiredHours !== plan.expectedRequiredHours
      || scheduledHours - actualRequiredHours !== expectedHolidayHours) {
      throw new HarnessError('DATABASE', `R-2 ${plan.key} May pattern differs from the GOLD05 ruling: ${JSON.stringify({ summary, scheduledHours, actualRequiredHours, actualScheduled, actualRestDates, actualHolidayDates, expectedHolidayHours })}.`)
    }
    plan.projectionId = summary.id
    plan.patternDays = patternDays
    plan.holidayDayClasses = patternDays.filter((day) => day.date >= '2026-05-25' && day.date <= '2026-05-30')
      .map((day) => ({ date: day.date, dayKind: day.dayKind, seconds: day.seconds }))

    // R-5 binds this cycle-backed May projection to each P contract from 1 May.
    plan.assignablePatternId = summary.id
    const aliases = input.people.filter((person) => person.patternCode === plan.key)
    for (const [assignmentIndex, sourcePerson] of aliases.entries()) {
      const identity = registeredByAlias.get(sourcePerson.alias)!
      const contract = contractByAlias.get(sourcePerson.alias)!
      const before = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',pa.id,'pattern',rp.code,
        'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text) ORDER BY pa.valid_from),'[]'::json)::text
        FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
        WHERE pa.employment_contract_id=${quote(contract.id)} AND pa.valid_from=DATE '${startDate}'`, `assignment-before-${sourcePerson.alias}`)) as Array<{ id: string; pattern: string; validFrom: string; validTo: string | null }>
      if (before.length > 1) throw new HarnessError('DATABASE', `Duplicate R-5 pattern assignment for ${sourcePerson.alias}.`)
      if (!before.length) {
        const result = await r5.assign(supervisor, { person: identity.jobNumber, contract: contract.id, validFrom: startDate,
          pattern: plan.pattern, patternId: plan.assignablePatternId }, { config,
          ...(assignmentIndex === 0 ? { evidence: 'shot' as const, evidenceKey: `stage1-gold05-r5-${plan.key.toLowerCase()}-first-assignment` } : {}) })
        if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `R-5 ${sourcePerson.alias} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
      }
      const afterRaw = query(`SELECT json_build_object('id',pa.id,'contractId',pa.employment_contract_id,'pattern',rp.code,
        'patternId',rp.id,'patternKind',rp.period_kind,'patternStart',rp.period_start::text,'patternEnd',rp.period_end::text,
        'cycleId',rp.generated_from_cycle_id,'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,
        'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id)::text
        FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
        WHERE pa.employment_contract_id=${quote(contract.id)} AND pa.valid_from=DATE '${startDate}'`, `assignment-after-${sourcePerson.alias}`)
      const after = JSON.parse(afterRaw) as Record<string, string | null>
      if (after.contractId !== contract.id || after.pattern !== plan.pattern || after.validFrom !== startDate || after.validTo !== null
        || after.patternKind !== 'cycle' || after.cycleId !== plan.cycleId || after.siteId !== siteIds.site || after.departmentId !== siteIds.department
        || !after.patternEnd || after.patternEnd < endDate || !after.patternId) {
        throw new HarnessError('DATABASE', `R-5 assignment readback differs for ${sourcePerson.alias}: ${JSON.stringify(after)}.`)
      }
      plan.assignablePatternId = after.patternId
      rosterAssignments.push({ alias: sourcePerson.alias, personId: identity.personId, jobNumber: identity.jobNumber, contractId: contract.id,
        attendanceType: sourcePerson.attendanceType, patternCode: plan.pattern, cycleId: plan.cycleId, validFrom: startDate, validTo: after.validTo,
        patternAssignmentId: after.id, assignedPatternId: after.patternId })
    }
  }
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const allJobs = registered.map((person) => quote(person.jobNumber)).join(',')
const assignmentCount = Number(query(`SELECT count(*) FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id
  WHERE p.master_job_number IN (${allJobs}) AND pa.valid_from=DATE '${startDate}'`, 'assignment-count-final'))
const ssCounts = JSON.parse(query(`SELECT json_build_object('enrolled',count(*) FILTER (WHERE ss_enrolled IS TRUE),
  'notEnrolled',count(*) FILTER (WHERE ss_enrolled IS FALSE),'enrolledAliases',coalesce(json_agg(master_job_number ORDER BY master_job_number) FILTER (WHERE ss_enrolled IS TRUE),'[]'::json))::text
  FROM person WHERE master_job_number IN (${allJobs}) AND archived_at IS NULL`, 'ss-counts-final')) as { enrolled: number; notEnrolled: number; enrolledAliases: string[] }
if (assignmentCount !== 14 || rosterAssignments.length !== 14 || ssCounts.enrolled !== 10 || ssCounts.notEnrolled !== 4
  || ssReadbacks.length !== 14 || shiftReadbacks.length !== 4 || holidayReadback.length !== 6 || !calendarReadback) {
  throw new HarnessError('DATABASE', `GOLD05 final pattern/SS/holiday counts differ: ${JSON.stringify({ assignmentCount, ssCounts, shifts: shiftReadbacks.length, holidays: holidayReadback.length })}.`)
}
const representativeAliases = { M: 'D01', S1: 'D05', S2: 'D04', K: 'D11' } as const
const patternSummaries = plans.map((plan) => {
  const days = plan.patternDays ?? []
  const publicHolidayDays = days.filter((day) => day.dayKind === 'public_holiday').length
  const scheduledHours = days.reduce((sum, day) => sum + (day.seconds > 0 ? day.seconds / 3600 : 0), 0)
  const requiredHours = days.reduce((sum, day) => sum + (day.dayKind === 'work' ? day.seconds / 3600 : 0), 0)
  return {
    pattern: plan.key, representativeAlias: representativeAliases[plan.key], shift: plan.shift.name, anchor: plan.anchor,
    cycleLengthDays: plan.length, workRestSegments: plan.segments, cycleId: plan.cycleId, monthlyProjectionId: plan.projectionId,
    expectedRulingScheduleWorkDates: plan.expectedScheduleDates,
    actualScheduleWorkDates: days.filter((day) => day.seconds > 0 && day.shiftId === plan.shift.id).map((day) => day.date),
    expectedRulingPublicHolidayDates: plan.expectedPublicHolidayDates,
    actualPublicHolidayWorkDates: days.filter((day) => day.dayKind === 'public_holiday' && day.seconds > 0).map((day) => day.date),
    actualRestDates: days.filter((day) => day.dayKind === 'rest').map((day) => day.date),
    dayClassCounts: {
      work: days.filter((day) => day.dayKind === 'work').length,
      rest: days.filter((day) => day.dayKind === 'rest').length,
      publicHoliday: publicHolidayDays,
    },
    rosterHoursBeforeHolidayOverlay: plan.rosterHoursBeforeHolidayOverlay,
    scheduledHoursIncludingPublicHolidayCovers: scheduledHours,
    expectedEffectiveRequiredHoursAfterHolidayOverlay: plan.expectedRequiredHours,
    effectiveWorkDayHoursExcludingPublicHolidayClass: requiredHours,
    may25To30DayClasses: plan.holidayDayClasses,
    assignmentCount: rosterAssignments.filter((assignment) => assignment.patternCode === plan.pattern).length,
    KPublicHolidayScopeImpact: plan.key === 'K' && publicHolidayDays === 4
      ? 'G-64 expected: legal-entity A-8 overlays K work dates 25, 26, 28 and 30; the cycle retains 324 roster hours and 276 ordinary work-class hours.'
      : plan.key === 'K' && publicHolidayDays !== 4 ? 'G-64 mismatch: check the actual legal-entity calendar overlay.' : null,
  }
})
const output = {
  database,
  actors: {
    holidayCalendar: `${hrLogin} / scoped HR via A-8; holiday calendar scope follows the legal entity.`,
    shiftsAndCyclePatterns: `${rosterAdminLogin} / project manager via R-1/R-2 with exact legal-entity, site and department scope from A-13.`,
    ssEnrolment: `${hrLogin} / scoped HR via E-2 after all ten E-2 hire placeholders.`,
    contractPatternAssignments: `${supervisorLogin} / scoped site supervisor via R-5.`,
    projectManager: { login: 'U-140', role: 'project_manager', scopes: ['legal_entity', 'site', 'department'], reservedFor: 'client approval chain and next-stage A-17 OT authorization (G-75)' },
  },
  publicHolidays: calendarReadback,
  shifts: shiftReadbacks.map((shift) => ({ ...shift, break: 'none' })),
  patterns: patternSummaries,
  ss: {
    convention: 'CONVENTION SS-BK: exactly D01–D10; registered wage is each person’s C once from 2026-05-01. D11–D14 are not enrolled.',
    counts: ssCounts,
    people: ssReadbacks,
    personLevelThresholds: Object.fromEntries(input.people.filter((person) => person.ss.enrolled).map((person) => [person.alias, person.ss.thresholdDays])),
    thresholdScreenReadback: { screen: 'E-2', perPersonDayThresholdFieldOffered: false, fields: ['SS enrolled', 'registered wage', 'enrolled from'] },
  },
  assignments: rosterAssignments,
  requiredHours: {
    M: 168,
    S1: 160,
    S2: 240,
    KBeforeG64Overlay: 324,
    KEffectiveWorkClassHoursAfterLegalEntityHolidayOverlay: patternSummaries.find((row) => row.pattern === 'K')?.effectiveWorkDayHoursExcludingPublicHolidayClass ?? null,
  },
}
save('stage1-gold05-payroll-setup-readback.json', output)
process.stdout.write(`PASS GOLD05 A-8/E-2/R-1/R-2/R-5 ${JSON.stringify({ database, patterns: patternSummaries.map((row) => ({ key: row.pattern, days: row.dayClassCounts, rosterHours: row.rosterHoursBeforeHolidayOverlay, scheduledHours: row.scheduledHoursIncludingPublicHolidayCovers, requiredHours: row.effectiveWorkDayHoursExcludingPublicHolidayClass })), ss: ssCounts, assignments: assignmentCount })}\n`)
