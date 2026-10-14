import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a8, e2, e3, r1, r2, r5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type SourceContract = {
  contractKey: string; alias: string; salaryRow: number; employeeNumber: string; role: 'primary' | 'second'; contractStart: string
  rawJobTitle: string; jobTitle: string; attendanceType: string; patternCode: string
  payRateJodPerHour: string; payRateSource: string; allowanceGeneralJod: string | null; allowanceSource: string
}
type Mapping = { people: Array<{ alias: string; contracts: SourceContract[] }> }
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
type ContractRow = {
  id: string; jobTitle: string; payRate: string; payRateKind: string; attendanceType: string
  isPrimary: boolean; effectiveFrom: string; siteId: string; departmentId: string
}
type CycleRow = { id: string; length: number; anchor: string; sequence: Array<{ shift_type_id: string | null; days: number }> }
type SetupCycle = {
  key: 'm' | 'k'; code: string; pattern: string; shift: { id: string; name: string }; name: string
  patternId?: string; projectionPatternId?: string; cycleId?: string; dayReadback?: unknown
}

const config = loadConfig()
assertGuardedDatabase(config)
const db = 'tajwal_qa_cem05_202605'
const siteName = 'سمنترا — الراجحي'
const departmentName = 'الراجحي'
const startDate = '2026-05-01'
const endDate = '2026-05-31'
const map = JSON.parse(readFileSync(path.join(config.runDir, 'data/setup-map.json'), 'utf8')) as Mapping
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const reference = JSON.parse(readFileSync(path.resolve(config.runDir, '../../reference/employees.json'), 'utf8')) as {
  employees: Array<{ alias: string; salary_money_columns: Record<string, { value: string | null }> }>
}
const enrolledAliases = new Set(reference.employees
  .filter((person) => /^M(?:0[1-9]|[1-5][0-9]|60)$/.test(person.alias) && Number(person.salary_money_columns.BK?.value) === 21.75)
  .map((person) => person.alias))
if (config.expectedDb !== db || config.apiPort !== 3600 || config.appPort !== 4773) throw new HarnessError('CONFIGURATION', 'Cementra setup requires DB tajwal_qa_cem05_202605 and ports 3600/4773.')
if (map.people.length !== 60 || registered.length !== 60 || enrolledAliases.size === 0) {
  throw new HarnessError('CONFIGURATION', 'Cementra source map, registered people, or BK cohort differs from the 60-person May ruling.')
}
const expectedContracts = map.people.flatMap((person) => person.contracts)
if (expectedContracts.length !== 60 || expectedContracts.some((row) => row.role !== 'primary')) {
  throw new HarnessError('CONFIGURATION', 'Cementra must create exactly one primary contract per M01–M60 person.')
}
const registeredByAlias = new Map(registered.map((person) => [person.alias, person]))
const esc = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `cem05-payroll-${name}`, config }).result.trim()
const save = (file: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', file), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const siteIds = JSON.parse(query(`
  SELECT json_build_object('site',s.id,'department',d.id)::text
  FROM site s JOIN department d ON d.site_id=s.id JOIN client c ON c.id=s.client_id
  WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar='${esc(siteName)}' AND d.name_ar='${esc(departmentName)}'
`, 'site-department-ids')) as { site: string; department: string }
const readContracts = (jobNumber: string): ContractRow[] => JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',ec.id,'jobTitle',jt.name_ar,'payRate',ec.pay_rate::text,
    'payRateKind',ec.pay_rate_kind,'attendanceType',ec.attendance_type,'isPrimary',ec.is_primary,
    'effectiveFrom',ec.effective_from::text,'siteId',ec.site_id,'departmentId',ec.department_id)
    ORDER BY ec.is_primary DESC,ec.created_at),'[]'::json)::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN job_title jt ON jt.id=ec.job_title_id
  WHERE p.master_job_number='${esc(jobNumber)}' AND ec.site_id='${esc(siteIds.site)}' AND ec.department_id='${esc(siteIds.department)}'
    AND ec.effective_from BETWEEN DATE '${startDate}' AND DATE '${endDate}' AND ec.status='active'
`, `contracts-${jobNumber}`)) as ContractRow[]
const matchContract = (rows: ContractRow[], source: SourceContract): ContractRow | undefined => rows.find((row) =>
  row.jobTitle === source.jobTitle && Number(row.payRate) === Number(source.payRateJodPerHour)
  && row.attendanceType === source.attendanceType && row.effectiveFrom === source.contractStart
  && row.isPrimary === (source.role === 'primary'))
const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const contractResults: Array<Record<string, unknown>> = []
const ssResults: Array<Record<string, unknown>> = []
const rosterResults: Array<Record<string, unknown>> = []
try {
  const hrContext = await createContext(browser, { config, userId: 'U-133' })
  contexts.push(hrContext)
  const hr = await loginAs(hrContext, 'U-133', config)
  let firstContractEvidence = true
  let firstSsEvidence = true

  for (const source of expectedContracts) {
    const person = registeredByAlias.get(source.alias)
    if (!person?.jobNumber || !person.personId) throw new HarnessError('CONFIGURATION', `Missing person identity for ${source.alias}.`)
    let rows = readContracts(person.jobNumber)
    let found = matchContract(rows, source)
    if (!found) {
      const created = await e3.createContract(hr, {
        person: person.jobNumber, personId: person.personId, site: siteName, department: departmentName,
        jobTitle: source.jobTitle, attendanceType: source.attendanceType,
        payRate: source.payRateJodPerHour, effectiveFrom: source.contractStart, isPrimary: source.role === 'primary',
      }, { config, ...(firstContractEvidence ? { evidence: 'shot' as const, evidenceKey: `stage1-e3-first-${source.role}-contract` } : {}) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-3 ${source.contractKey} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
      firstContractEvidence = false
      rows = readContracts(person.jobNumber)
      found = matchContract(rows, source)
    }
    if (!found) throw new HarnessError('DATABASE_GUARD', `E-3 readback did not match ${source.contractKey}.`)
    if (found.payRateKind !== (source.attendanceType === 'يوميات' ? 'daily' : 'monthly')) throw new HarnessError('DATABASE_GUARD', 'E-3 stored the wrong pay-rate kind for ' + source.contractKey + ': ' + found.payRateKind)
    contractResults.push({
      alias: source.alias, contractKey: source.contractKey, contractId: found.id, salaryRow: source.salaryRow,
      sourceTitle: source.rawJobTitle, jobTitle: found.jobTitle, role: source.role,
      attendanceType: found.attendanceType, inputRate: source.payRateJodPerHour, payRate: found.payRate,
      e3Unit: source.attendanceType === 'شهري' ? 'monthly JOD/month' : 'daily JOD/day (8 hours)', payrollRateSource: source.payRateSource,
      effectiveFrom: found.effectiveFrom, contractStart: source.contractStart, isPrimary: found.isPrimary, workPackageId: null,
    })
    process.stdout.write(`PASS E-3 ${source.contractKey} ${contractResults.length}/${expectedContracts.length}\n`)
  }

  for (const person of registered) {
    const enrolled = enrolledAliases.has(person.alias)
    const registeredWage = enrolled ? '290' : '0'
    const beforeRaw = query(`SELECT json_build_object('enrolled',ss_enrolled,'wage',coalesce(ss_registered_wage::text,'0'),'from',ss_enrolled_from::text)::text FROM person WHERE id='${esc(person.personId)}'`, `ss-before-${person.alias}`)
    if (!beforeRaw) throw new HarnessError('DATABASE_GUARD', `E-2 person readback is missing for ${person.alias}.`)
    const before = JSON.parse(beforeRaw) as { enrolled: boolean; wage: string; from: string | null }
    if (before.enrolled !== enrolled || Number(before.wage) !== Number(registeredWage) || before.from !== startDate) {
      const result = await e2.setSsEnrolment(hr, {
        person: person.jobNumber, personId: person.personId, enrolled, enrolledFrom: startDate, registeredWage,
        reason: enrolled
          ? `CONVENTION SS-LIST-MAY: ${person.alias} is enrolled once per person at registered wage 290 JOD from 2026-05-01; the system stores this on the person and allocates via the primary contract.`
          : `CONVENTION SS-LIST-MAY: ${person.alias} is not enrolled; registered wage is zero from 2026-05-01 for an explicit person-level readback.`,
      }, { config, ...(firstSsEvidence ? { evidence: 'shot' as const, evidenceKey: 'stage1-e2-ss-enrolment-first-person' } : {}) })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `E-2 SS setup returned HTTP ${result.status} for ${person.alias}.`, { status: result.status, payload: result.json })
      firstSsEvidence = false
    }
    const afterRaw = query(`SELECT json_build_object('enrolled',ss_enrolled,'wage',coalesce(ss_registered_wage::text,'0'),'from',ss_enrolled_from::text)::text FROM person WHERE id='${esc(person.personId)}'`, `ss-after-${person.alias}`)
    const after = JSON.parse(afterRaw) as { enrolled: boolean; wage: string; from: string | null }
    if (after.enrolled !== enrolled || Number(after.wage) !== Number(registeredWage) || after.from !== startDate) throw new HarnessError('DATABASE_GUARD', `E-2 SS readback differed for ${person.alias}: ${JSON.stringify(after)}.`)
    ssResults.push({ alias: person.alias, personId: person.personId, enrolled: after.enrolled, registeredWage: after.wage, enrolledFrom: after.from, storedOn: 'person row; once per person; rule allocation=primary_contract' })
  }

  const calendarContext = await createContext(browser, { config, userId: 'U-133' })
  contexts.push(calendarContext)
  const calendarHr = await loginAs(calendarContext, 'U-133', config)
  const calendarCount = Number(query("SELECT count(*) FROM holiday_calendar WHERE year=2026", 'may-calendar-count'))
  if (calendarCount > 1) throw new HarnessError('DATABASE_GUARD', `More than one 2026 holiday calendar exists: ${calendarCount}.`)
  if (calendarCount === 0) {
    const createdCalendar = await a8.createHolidayCalendar(calendarHr, { year: 2026 }, { config, evidence: 'shot', evidenceKey: 'stage1-a8-create-2026-calendar' })
    if (createdCalendar.status < 200 || createdCalendar.status >= 300) throw new ProductError('API_NON_2XX', 'A-8 2026 holiday calendar creation returned HTTP ' + createdCalendar.status + '.', { status: createdCalendar.status })
  }
  type HolidayRow = { id: string; name: string; date: string; blockId: string | null; lengthDays: number; dayIndex: number; confirmed: boolean }
  const holidayRows = (): HolidayRow[] => JSON.parse(query(
    "SELECT coalesce(json_agg(json_build_object('id',h.id,'name',h.name_ar,'date',h.date::text,'blockId',h.block_id,'lengthDays',h.length_days,'dayIndex',h.day_index,'confirmed',h.confirmed_at IS NOT NULL) ORDER BY h.date),'[]'::json)::text FROM holiday h WHERE h.date BETWEEN DATE '2026-05-25' AND DATE '2026-05-30' AND h.archived_at IS NULL",
    'may-public-holidays',
  )) as HolidayRow[]
  let holidays = holidayRows()
  const expectedHolidayNames = new Map<string, string>([
    ['2026-05-25', 'عيد الاستقلال 2026'],
    ['2026-05-26', 'عيد الأضحى 2026'], ['2026-05-27', 'عيد الأضحى 2026'],
    ['2026-05-28', 'عيد الأضحى 2026'], ['2026-05-29', 'عيد الأضحى 2026'],
    ['2026-05-30', 'عيد الأضحى 2026'],
  ])
  if (holidays.length === 0) {
    const independence = await a8.addHoliday(calendarHr, { calendarYear: 2026, date: '2026-05-25', name: 'عيد الاستقلال 2026', days: 1 }, { config, evidence: 'shot', evidenceKey: 'stage1-a8-independence-day' })
    if (independence.status < 200 || independence.status >= 300) throw new ProductError('API_NON_2XX', 'A-8 Independence Day entry returned HTTP ' + independence.status + '.', { status: independence.status })
    const confirmedIndependence = await a8.confirmHoliday(calendarHr, { holiday: 'عيد الاستقلال 2026' }, { config })
    if (confirmedIndependence.status < 200 || confirmedIndependence.status >= 300) throw new ProductError('API_NON_2XX', 'A-8 Independence Day confirmation failed.', { status: confirmedIndependence.status })
    const eid = await a8.addHoliday(calendarHr, { calendarYear: 2026, date: '2026-05-26', name: 'عيد الأضحى 2026', days: 5 }, { config, evidence: 'shot', evidenceKey: 'stage1-a8-eid-al-adha-block' })
    if (eid.status < 200 || eid.status >= 300) throw new ProductError('API_NON_2XX', 'A-8 Eid block returned HTTP ' + eid.status + '.', { status: eid.status })
    const confirmedEid = await a8.confirmHoliday(calendarHr, { holiday: 'عيد الأضحى 2026' }, { config })
    if (confirmedEid.status < 200 || confirmedEid.status >= 300) throw new ProductError('API_NON_2XX', 'A-8 Eid block confirmation failed.', { status: confirmedEid.status })
    holidays = holidayRows()
  } else {
    if (holidays.length !== 6 || holidays.some((row) => expectedHolidayNames.get(row.date) !== row.name)) {
      throw new HarnessError('DATABASE_GUARD', 'Existing dates in 25–30 May do not match the six Cementra public holidays; no overwrite was attempted.')
    }
    for (const holidayName of [...new Set(holidays.map((row) => row.name))]) {
      if (holidays.filter((row) => row.name === holidayName).some((row) => !row.confirmed)) {
        const result = await a8.confirmHoliday(calendarHr, { holiday: holidayName }, { config })
        if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', 'A-8 confirmation failed for ' + holidayName + '.', { status: result.status })
      }
    }
    holidays = holidayRows()
  }
  const calendarList = await a8.listHolidays(calendarHr, { year: 2026, archived: 'active' }, { config })
  if (holidays.length !== 6 || holidays.some((row) => !row.confirmed || expectedHolidayNames.get(row.date) !== row.name)) {
    throw new HarnessError('DATABASE_GUARD', 'A-8 readback did not confirm Independence Day plus the five-day Eid block.')
  }

  const rosterContext = await createContext(browser, { config, userId: 'U-140' })
  contexts.push(rosterContext)
  const rosterOwner = await loginAs(rosterContext, 'U-140', config)
  const siteId = siteIds.site
  const shiftSpecs = [
    { name: 'cementra-m-day-8h', start: '08:00', end: '16:00', endDb: '16:00:00', crosses: false, key: 'm' as const },
    { name: 'cementra-k-day-8h', start: '08:00', end: '16:00', endDb: '16:00:00', crosses: false, key: 'k' as const },
  ]
  const shifts = new Map<'m' | 'k', { id: string; name: string }>()
  for (const [index, spec] of shiftSpecs.entries()) {
    const before = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'start',window_start::text,'end',window_end::text,'crosses',crosses_midnight,'seconds',nominal_seconds,'handover',handover_moment::text,'site',site_id)),'[]'::json)::text FROM shift_type WHERE name_ar='${esc(spec.name)}' AND site_id='${esc(siteId)}' AND retired_at IS NULL`, `shift-before-${spec.key}`)) as Array<{ id: string; name: string; start: string; end: string; crosses: boolean; seconds: number; handover: string | null; site: string }>
    if (before.length > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate Cementra R-1 shift ${spec.name}.`)
    if (!before.length) {
      const created = await r1.createShiftType(rosterOwner, { name: spec.name, start: spec.start, end: spec.end, handover: null, site: siteName }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-r1-cementra-m-shift' } : { evidence: 'shot' as const, evidenceKey: 'stage1-r1-cementra-k-shift' }) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-1 ${spec.name} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    }
    const after = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'start',window_start::text,'end',window_end::text,'crosses',crosses_midnight,'seconds',nominal_seconds,'handover',handover_moment::text,'site',site_id)),'[]'::json)::text FROM shift_type WHERE name_ar='${esc(spec.name)}' AND site_id='${esc(siteId)}' AND retired_at IS NULL`, `shift-after-${spec.key}`)) as Array<{ id: string; name: string; start: string; end: string; crosses: boolean; seconds: number; handover: string | null; site: string }>
    if (after.length !== 1 || after[0]!.start.slice(0, 8) !== `${spec.start}:00` || after[0]!.end.slice(0, 8) !== spec.endDb
      || after[0]!.crosses !== spec.crosses || Number(after[0]!.seconds) !== 28_800 || after[0]!.handover !== null || after[0]!.site !== siteId) {
      throw new HarnessError('DATABASE_GUARD', `R-1 ${spec.name} readback differed from the requested no-break 8h shift: ${JSON.stringify(after)}.`)
    }
    shifts.set(spec.key, { id: after[0]!.id, name: spec.name })
  }

  const cycles: SetupCycle[] = [
    { key: 'm' as const, code: 'CEM05-M-MAY2026', pattern: 'CEM05-M-MAY2026', shift: shifts.get('m')!, name: 'Cementra monthly M — May 2026' },
    { key: 'k' as const, code: 'CEM05-K-MAY2026', pattern: 'CEM05-K-MAY2026', shift: shifts.get('k')!, name: 'Cementra daily K — May 2026' },
  ]
  for (const [index, cycle] of cycles.entries()) {
    const cycleRows = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',cd.id,'length',cd.cycle_length_days,'anchor',cd.anchor_date::text,'sequence',cd.shift_sequence)
        ORDER BY cd.created_at),'[]'::json)::text
      FROM cycle_definition cd WHERE cd.code='${cycle.code}' AND cd.scope_site_id='${esc(siteId)}' AND cd.scope_department_id='${esc(siteIds.department)}' AND cd.retired_at IS NULL
    `, `cycle-before-${cycle.key}`)) as CycleRow[]
    if (cycleRows.length > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate Cementra R-2 cycle ${cycle.code}.`)
    if (!cycleRows.length) {
      const created = await r2.createCycle(rosterOwner, {
        code: cycle.code, name: cycle.name, site: siteName, department: departmentName,
        lengthDays: 7, anchorDate: startDate,
        segments: cycle.key === 'm' ? [{ shift: '', days: 1 }, { shift: cycle.shift.name, days: 6 }] : [{ shift: cycle.shift.name, days: 7 }],
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-r2-cementra-m-cycle' } : { evidence: 'shot' as const, evidenceKey: 'stage1-r2-cementra-k-cycle' }) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-2 ${cycle.code} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    }
    const cycleAfter = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',cd.id,'length',cd.cycle_length_days,'anchor',cd.anchor_date::text,'sequence',cd.shift_sequence)
        ORDER BY cd.created_at),'[]'::json)::text
      FROM cycle_definition cd WHERE cd.code='${cycle.code}' AND cd.scope_site_id='${esc(siteId)}' AND cd.scope_department_id='${esc(siteIds.department)}' AND cd.retired_at IS NULL
    `, `cycle-after-${cycle.key}`)) as CycleRow[]
    const expectedSequence = cycle.key === 'm' ? [{ shift_type_id: null, days: 1 }, { shift_type_id: cycle.shift.id, days: 6 }] : [{ shift_type_id: cycle.shift.id, days: 7 }]
    const actualSequence = cycleAfter[0]?.sequence ?? []
    if (cycleAfter.length !== 1 || Number(cycleAfter[0]!.length) !== 7 || cycleAfter[0]!.anchor !== startDate
      || actualSequence.length !== expectedSequence.length || actualSequence.some((segment, segmentIndex) =>
        segment.shift_type_id !== expectedSequence[segmentIndex]!.shift_type_id || Number(segment.days) !== expectedSequence[segmentIndex]!.days)) {
      throw new HarnessError('DATABASE_GUARD', `R-2 ${cycle.code} cycle readback differs from Sat–Thu work / Friday rest: ${JSON.stringify(cycleAfter)}.`)
    }
    const patternCount = Number(query(`SELECT count(*) FROM roster_pattern WHERE code='${cycle.pattern}' AND scope_site_id='${esc(siteId)}' AND scope_department_id='${esc(siteIds.department)}' AND period_start=DATE '${startDate}' AND period_end=DATE '${endDate}' AND retired_at IS NULL`, `pattern-before-${cycle.key}`))
    if (patternCount > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate Cementra May pattern ${cycle.pattern}.`)
    if (!patternCount) {
      const generated = await r2.generatePatterns(rosterOwner, { cycle: cycle.code, from: startDate, to: endDate, periodKind: 'monthly_slice', patternCode: cycle.pattern }, { config, evidence: 'shot', evidenceKey: `stage1-r2-${cycle.key}-pattern` })
      if (generated.status < 200 || generated.status >= 300) throw new ProductError('API_NON_2XX', `R-2 generation returned HTTP ${generated.status} for ${cycle.pattern}.`, { status: generated.status, payload: generated.json })
    }
    const dayReadback = JSON.parse(query(`
      SELECT json_build_object('patternId',rp.id,'code',rp.code,'start',rp.period_start::text,'end',rp.period_end::text,
        'cycleId',rp.generated_from_cycle_id,'days',count(pd.date),'workDays',count(*) FILTER (WHERE pd.day_kind='work'),
        'restDays',count(*) FILTER (WHERE pd.day_kind='rest'),'publicHolidayDays',count(*) FILTER (WHERE pd.day_kind='public_holiday'),'workSeconds',coalesce(sum(pd.seconds) FILTER (WHERE pd.day_kind='work'),0),'holidaySeconds',coalesce(sum(pd.seconds) FILTER (WHERE pd.day_kind='public_holiday'),0),
        'wrongShiftDays',count(*) FILTER (WHERE pd.day_kind IN ('work','public_holiday') AND pd.shift_type_id IS DISTINCT FROM '${esc(cycle.shift.id)}'),
        'fridayWorkDays',count(*) FILTER (WHERE EXTRACT(ISODOW FROM pd.date)=5 AND pd.day_kind<>'rest'),'fridayRestDays',count(*) FILTER (WHERE EXTRACT(ISODOW FROM pd.date)=5 AND pd.day_kind='rest'),
        'restWithShift',count(*) FILTER (WHERE pd.day_kind='rest' AND pd.shift_type_id IS NOT NULL))::text
      FROM roster_pattern rp LEFT JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
      WHERE rp.code='${cycle.pattern}' AND rp.scope_site_id='${esc(siteId)}' AND rp.scope_department_id='${esc(siteIds.department)}'
        AND rp.period_start=DATE '${startDate}' AND rp.period_end=DATE '${endDate}' AND rp.retired_at IS NULL
      GROUP BY rp.id
    `, `pattern-readback-${cycle.key}`)) as { patternId: string; code: string; start: string; end: string; cycleId: string; days: number; workDays: number; restDays: number; publicHolidayDays: number; workSeconds: number; holidaySeconds: number; wrongShiftDays: number; fridayWorkDays: number; fridayRestDays: number; restWithShift: number }
    const scheduledWorkDays = cycle.key === 'm' ? 26 : 31
    const observedPublicHolidayDays = Number(dayReadback.publicHolidayDays)
    const expectedPublicHolidayDays = cycle.key === 'm' ? 5 : observedPublicHolidayDays
    const expectedOrdinaryWorkDays = scheduledWorkDays - expectedPublicHolidayDays
    const expectedRestDays = cycle.key === 'm' ? 5 : 0
    if (dayReadback.code !== cycle.pattern || dayReadback.start !== startDate || dayReadback.end !== endDate || dayReadback.cycleId !== cycleAfter[0]!.id
      || Number(dayReadback.days) !== 31 || Number(dayReadback.workDays) !== expectedOrdinaryWorkDays
      || (cycle.key === 'm' && observedPublicHolidayDays !== 5)
      || (cycle.key === 'k' && ![0, 6].includes(observedPublicHolidayDays))
      || Number(dayReadback.publicHolidayDays) !== expectedPublicHolidayDays || Number(dayReadback.restDays) !== expectedRestDays
      || Number(dayReadback.workSeconds) !== expectedOrdinaryWorkDays * 28_800 || Number(dayReadback.holidaySeconds) !== expectedPublicHolidayDays * 28_800
      || Number(dayReadback.wrongShiftDays) !== 0
      || Number(dayReadback.fridayWorkDays) !== (cycle.key === 'm' ? 0 : 5)
      || Number(dayReadback.fridayRestDays) !== (cycle.key === 'm' ? 5 : 0)
      || Number(dayReadback.restWithShift) !== 0) {
      throw new HarnessError('DATABASE_GUARD', 'R-2 pattern readback differs from the M/K work cycle and confirmed May public holidays: ' + JSON.stringify(dayReadback))
    }
    cycle.projectionPatternId = dayReadback.patternId
    cycle.cycleId = cycleAfter[0]!.id
    cycle.dayReadback = dayReadback
  }
  const cycleByKey = new Map(cycles.map((cycle) => [cycle.key, cycle]))
  for (const source of expectedContracts) {
    const person = registeredByAlias.get(source.alias)!
    const contract = matchContract(readContracts(person.jobNumber), source)
    if (!contract) throw new HarnessError('DATABASE_GUARD', `Missing E-3 contract ${source.contractKey} before R-5.`)
    const cycle = cycleByKey.get(source.attendanceType === 'شهري' ? 'm' : 'k')!
    const existing = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',pa.id,'contractId',pa.employment_contract_id,'validFrom',pa.valid_from::text,
        'validTo',pa.valid_to::text,'pattern',rp.code,'patternId',rp.id,'patternKind',rp.period_kind,'patternStart',rp.period_start::text,
        'patternEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id)
        ORDER BY pa.valid_from),'[]'::json)::text
      FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE pa.employment_contract_id='${esc(contract.id)}' AND pa.valid_from=DATE '${source.contractStart}'
    `, `assignment-before-${source.contractKey}`)) as Array<{ id: string; contractId: string; validFrom: string; validTo: string | null; pattern: string; patternId: string; patternKind: string; patternStart: string; patternEnd: string; cycleId: string; siteId: string; departmentId: string }>
    if (existing.length > 1) throw new HarnessError('DATABASE_GUARD', `More than one R-5 assignment exists for ${source.contractKey}.`)
    if (!existing.length) {
      const assigned = await r5.assign(rosterOwner, { person: person.jobNumber, contract: contract.id, validFrom: source.contractStart, pattern: cycle.pattern, patternId: cycle.projectionPatternId }, { config, ...(rosterResults.length === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-r5-first-primary-contract' } : {}) })
      if (assigned.status < 200 || assigned.status >= 300) throw new ProductError('API_NON_2XX', `R-5 assignment returned HTTP ${assigned.status} for ${source.contractKey}.`, { status: assigned.status, payload: assigned.json })
    }
    const afterRaw = query(`
      SELECT json_build_object('id',pa.id,'contractId',pa.employment_contract_id,'validFrom',pa.valid_from::text,
        'validTo',pa.valid_to::text,'pattern',rp.code,'patternId',rp.id,'patternKind',rp.period_kind,'patternStart',rp.period_start::text,
        'patternEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id)::text
      FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE pa.employment_contract_id='${esc(contract.id)}' AND pa.valid_from=DATE '${source.contractStart}'
    `, `assignment-after-${source.contractKey}`)
    const after = JSON.parse(afterRaw) as { id: string; contractId: string; validFrom: string; validTo: string | null; pattern: string; patternId: string; patternKind: string; patternStart: string; patternEnd: string; cycleId: string; siteId: string; departmentId: string }
    if (after.contractId !== contract.id || after.validFrom !== source.contractStart || after.pattern !== cycle.pattern
      || after.patternKind !== 'cycle' || after.patternStart !== startDate || after.patternEnd < endDate
      || after.cycleId !== cycle.cycleId || after.siteId !== siteId || after.departmentId !== siteIds.department
      || (cycle.patternId !== undefined && after.patternId !== cycle.patternId)) {
      throw new HarnessError('DATABASE_GUARD', `R-5 readback differs for ${source.contractKey}: ${JSON.stringify({ expectedPattern: cycle, actual: after })}.`)
    }
    cycle.patternId = after.patternId
    rosterResults.push({ alias: source.alias, contractKey: source.contractKey, contractId: contract.id, role: source.role, basePattern: source.patternCode, pattern: after.pattern, shiftName: cycle.shift.name, validFrom: source.contractStart, assignmentId: after.id, validTo: after.validTo })
  }

  for (const cycle of cycles) {
    const continuousRows = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',rp.id,'code',rp.code,'kind',rp.period_kind,
        'start',rp.period_start::text,'end',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,
        'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id)
        ORDER BY rp.created_at,rp.id),'[]'::json)::text
      FROM roster_pattern rp
      WHERE rp.code='${esc(cycle.pattern)}' AND rp.scope_site_id='${esc(siteIds.site)}'
        AND rp.scope_department_id='${esc(siteIds.department)}' AND rp.period_kind='cycle'
        AND rp.period_start=DATE '${startDate}' AND rp.period_end>=DATE '${endDate}'
        AND rp.generated_from_cycle_id='${esc(cycle.cycleId)}' AND rp.retired_at IS NULL
    `, `continuous-pattern-${cycle.key}`)) as Array<{ id: string; code: string; kind: string; start: string; end: string; cycleId: string; siteId: string; departmentId: string }>
    if (continuousRows.length !== 1 || continuousRows[0]!.code !== cycle.pattern || continuousRows[0]!.kind !== 'cycle'
      || continuousRows[0]!.start !== startDate || continuousRows[0]!.end < endDate
      || continuousRows[0]!.cycleId !== cycle.cycleId || continuousRows[0]!.siteId !== siteIds.site
      || continuousRows[0]!.departmentId !== siteIds.department || continuousRows[0]!.id !== cycle.patternId) {
      throw new HarnessError('DATABASE_GUARD', `R-5 assignment did not produce one matching continuous cycle cache for ${cycle.pattern}: ${JSON.stringify(continuousRows)}.`)
    }
  }

  const ids = registered.map((person) => `'${esc(person.jobNumber)}'`).join(',')
  const readback = JSON.parse(query(`
    SELECT json_build_object('database',current_database(),
      'people',(SELECT count(*) FROM person WHERE master_job_number IN (${ids}) AND archived_at IS NULL),
      'contracts',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number IN (${ids}) AND ec.site_id='${esc(siteIds.site)}' AND ec.department_id='${esc(siteIds.department)}' AND ec.effective_from BETWEEN DATE '${startDate}' AND DATE '${endDate}' AND ec.status='active'),
      'primaryContracts',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number IN (${ids}) AND ec.site_id='${esc(siteIds.site)}' AND ec.department_id='${esc(siteIds.department)}' AND ec.effective_from BETWEEN DATE '${startDate}' AND DATE '${endDate}' AND ec.status='active' AND ec.is_primary),
      'ssEnrolled',(SELECT count(*) FROM person WHERE master_job_number IN (${ids}) AND ss_enrolled IS TRUE),
      'ssNotEnrolled',(SELECT count(*) FROM person WHERE master_job_number IN (${ids}) AND ss_enrolled IS FALSE),
      'patternAssignments',(SELECT count(*) FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN employment_contract ec ON ec.id=pa.employment_contract_id WHERE p.master_job_number IN (${ids}) AND pa.valid_from=ec.effective_from AND pa.valid_from BETWEEN DATE '${startDate}' AND DATE '${endDate}' AND ec.status='active'),
      'mayProjectionWorkDays',(SELECT count(*) FROM pattern_day pd JOIN roster_pattern rp ON rp.id=pd.roster_pattern_id
        WHERE rp.code IN ('CEM05-M-MAY2026','CEM05-K-MAY2026') AND rp.period_kind='monthly_slice'
          AND rp.period_start=DATE '${startDate}' AND rp.period_end=DATE '${endDate}' AND pd.day_kind='work'),
      'continuousPatternRows',(SELECT count(DISTINCT rp.id) FROM roster_pattern rp
        WHERE rp.code IN ('CEM05-M-MAY2026','CEM05-K-MAY2026') AND rp.period_kind='cycle'
          AND rp.period_start=DATE '${startDate}' AND rp.period_end >= DATE '${endDate}' AND rp.retired_at IS NULL))::text
  `, 'final-contract-ss-roster-counts')) as Record<string, number | string>
  const expectedPatternWorkDays = cycles.reduce((sum, cycle) => {
    const days = cycle.dayReadback as { workDays: number; publicHolidayDays: number }
    return sum + Number(days.workDays)
  }, 0)
  if (readback.database !== db || Number(readback.people) !== 60 || Number(readback.contracts) !== 60
    || Number(readback.primaryContracts) !== 60 || Number(readback.ssEnrolled) !== enrolledAliases.size
    || Number(readback.ssNotEnrolled) !== 60 - enrolledAliases.size || Number(readback.patternAssignments) !== 60
    || Number(readback.mayProjectionWorkDays) !== expectedPatternWorkDays || Number(readback.continuousPatternRows) !== 2) {
    throw new HarnessError('DATABASE_GUARD', 'Cementra contract, SS, holiday-pattern or assignment readback differs from the May rulings: ' + JSON.stringify(readback))
  }
  save('stage1-cementra-payroll-setup-readback.json', {
    database: db, actors: { contractsAndSs: 'U-133 / HR owning role', shiftsCyclesAssignments: 'U-140 / project manager roster owner' },
    sourceRows: map.people.flatMap((person) => person.contracts),
    contractStart: 'per workbook first day; nine specified mid-month dates', peopleAndContracts: readback, contractResults, ss: { convention: `CONVENTION SS-LIST-MAY: enrolled aliases ${[...enrolledAliases].sort().join(', ')}; registered wage 290 JOD, all other M aliases false/0.`, readback: ssResults },
    publicHolidays: { calendar: 'shared Jordan legal-entity calendar', independence: '2026-05-25', eid: '2026-05-26 through 2026-05-30', readback: holidays, uiList: calendarList, clientBillingRecognition: 'not set: payroll-only cohort has no commercial contract', OR09: '2026-05-01 was not added as a holiday; it is Friday/rest for M and ordinary work for K' },
    shifts: [...shifts.entries()].map(([role, shift]) => ({ role, ...shift, breaks: 'none', nominalHours: 8 })),
    cyclesAndPatterns: cycles.map((cycle) => ({ role: cycle.key, cycleCode: cycle.code, cycleId: cycle.cycleId, patternCode: cycle.pattern, assignedContinuousPatternId: cycle.patternId, mayProjectionPatternId: cycle.projectionPatternId, anchorDate: startDate, workdays: cycle.key === 'm' ? 'Saturday through Thursday' : 'Every day', restDay: cycle.key === 'm' ? 'Friday' : 'none', workHours: 8, dayReadback: cycle.dayReadback, calendarOverlayFinding: cycle.key === 'k' ? (Number((cycle.dayReadback as { publicHolidayDays: number }).publicHolidayDays) === 6 ? 'Global holiday calendar marked May 25–30 as public_holiday in this daily pattern; the cycle itself assigns an 8h shift every day. Check resolved K ph_multiplier for premium suppression.' : 'Global holiday calendar did not mark K workdays as public_holiday; cycle assigns an 8h shift every day.') : null })),
    rosterAssignments: rosterResults,
    payrollRateInterpretation: 'E-3 stores شهري at 290 JOD/month and يوميات at 9 JOD/day for 8 hours (1.125 JOD/hour), following the JPMC daily-wage unit. SALARY C=290 is not the K pay rate.',
  })
  process.stdout.write(`PASS Cementra E-3/E-2/R-1/R-2/R-5 ${JSON.stringify({ ...readback, cycles: cycles.length, enrolledAliases: enrolledAliases.size })}\n`)
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
