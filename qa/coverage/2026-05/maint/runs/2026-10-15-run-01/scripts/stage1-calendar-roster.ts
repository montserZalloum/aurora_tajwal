import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a8, r1, r2, r3, r5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type PatternInput = {
  code: string; sourcePatterns: string[]; aliases: string[]; cycleDays: number; anchorDate: string; workDays: number[]; restDays: number[]
  holidayWorkDays: number[]; requiredHours: number; cycleSegments: Array<{ shift: string; days: number }>
}
type PersonInput = { alias: string; patternCode: string }
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
type ContractInput = { id: string; alias: string; effectiveFrom: string; effectiveTo: string | null }
type DbPattern = { id: string; code: string; periodStart: string; periodEnd: string; periodKind: string; cycleId: string | null }
type PatternDay = { date: string; dayKind: string; seconds: number; shiftId: string | null; shiftName: string | null }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const startDate = '2026-05-01'
const endDate = '2026-05-31'
const siteName = 'MHD صيانة — العطارات'
const departmentName = 'Maintenance'
const shiftName = 'maint-day-8h'
const hrLogin = 'QA-MAINT05-HR'
const rosterAdminLogin = 'U-140'
const assignmentLogin = 'QA-MAINT05-SUPERVISOR'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) throw new HarnessError('CONFIGURATION', 'MAINT05 A-8/R-1/R-2/R-3/R-5 requires the guarded 3640/4813 stack.')
const runDir = config.runDir
const input = JSON.parse(readFileSync(path.join(runDir, 'data/maint05-setup-map.json'), 'utf8')) as { database: string; patterns: PatternInput[]; people: PersonInput[] }
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const contractsReadback = JSON.parse(readFileSync(path.join(runDir, 'data/maint05-contract-create-readback.json'), 'utf8')) as { database: string; contracts: ContractInput[] }
if (input.database !== database || input.patterns.length !== 18 || input.people.length !== 42 || registered.length !== 42 || contractsReadback.database !== database || contractsReadback.contracts.length !== 42) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 R-1/R-2/R-3/R-5 requires 42 contracts/people and all 18 roster patterns.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `maint05-roster-${key}`, config }).result.trim()
const save = (file: string, value: unknown) => {
  const target = path.join(runDir, 'data', file)
  mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const idsRaw = query(`SELECT json_build_object('legalEntity',s.legal_entity_id,'site',s.id,'department',d.id)::text
  FROM site s JOIN client c ON c.id=s.client_id JOIN department d ON d.site_id=s.id
  WHERE c.name_ar='شركة العطارات للتشغيل والصيانة (OMCO)' AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL`, 'scope-ids')
if (!idsRaw) throw new HarnessError('DATABASE', 'MAINT05 client/site/department scope is missing before roster setup.')
const scope = JSON.parse(idsRaw) as { legalEntity: string; site: string; department: string }
const registeredByAlias = new Map(registered.map((person) => [person.alias, person]))
const contractByAlias = new Map(contractsReadback.contracts.map((contract) => [contract.alias, contract]))

const browser = await launchBrowser(config)
const contexts = [
  await createContext(browser, { config, userId: hrLogin }),
  await createContext(browser, { config, userId: rosterAdminLogin }),
  await createContext(browser, { config, userId: assignmentLogin }),
]
const [hrContext, rosterContext, supervisorContext] = contexts
const setupResults: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(hrContext!, hrLogin, config)
  const rosterAdmin = await loginAs(rosterContext!, rosterAdminLogin, config)
  const supervisor = await loginAs(supervisorContext!, assignmentLogin, config)

  // One site-scoped no-break day shift shared by all 42 monthly patterns.
  const shiftRaw = query(`SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'start',window_start::text,'end',window_end::text,
    'crosses',crosses_midnight,'seconds',nominal_seconds,'handover',handover_moment::text,'site',site_id) ORDER BY created_at),'[]'::json)::text
    FROM shift_type WHERE name_ar=${quote(shiftName)} AND site_id=${quote(scope.site)} AND retired_at IS NULL`, 'shift-before')
  let shifts = JSON.parse(shiftRaw) as Array<{ id: string; name: string; start: string; end: string; crosses: boolean; seconds: number; handover: string | null; site: string }>
  if (shifts.length > 1) throw new HarnessError('DATABASE', `Duplicate site shift type ${shiftName}.`)
  if (!shifts.length) {
    const created = await r1.createShiftType(rosterAdmin, { name: shiftName, start: '08:00', end: '16:00', handover: null, site: siteName },
      { config, evidence: 'shot', evidenceKey: 'stage1-r1-maint05-day-shift' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-1 ${shiftName} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    shifts = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'start',window_start::text,'end',window_end::text,
      'crosses',crosses_midnight,'seconds',nominal_seconds,'handover',handover_moment::text,'site',site_id) ORDER BY created_at),'[]'::json)::text
      FROM shift_type WHERE name_ar=${quote(shiftName)} AND site_id=${quote(scope.site)} AND retired_at IS NULL`, 'shift-after')) as typeof shifts
  }
  const shift = shifts[0]
  if (!shift || shift.start.slice(0, 5) !== '08:00' || shift.end.slice(0, 5) !== '16:00' || shift.crosses || Number(shift.seconds) !== 28800 || shift.handover !== null || shift.site !== scope.site) {
    throw new HarnessError('DATABASE', `R-1 Maint shift differs from CLOCKS-DAY: ${JSON.stringify(shifts)}.`)
  }
  setupResults.push({ action: 'R-1', actor: `${rosterAdminLogin} / entity-scoped project manager`, shift })

  // Create one anchored source cycle per named pattern. R-17's May 25/27 exceptions are
  // retained as an authored monthly projection because generated snapshots cannot be edited.
  const patterns = new Map<string, DbPattern>()
  const r17 = input.patterns.find((pattern) => pattern.code === 'R-17')!
  for (const pattern of input.patterns) {
    const cycleCode = `MNT05-CYCLE-${pattern.code}`
    const cycleRead = () => JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'length',cycle_length_days,'anchor',anchor_date::text,'sequence',shift_sequence)
      ORDER BY created_at),'[]'::json)::text FROM cycle_definition WHERE code=${quote(cycleCode)} AND scope_site_id=${quote(scope.site)}
        AND scope_department_id=${quote(scope.department)} AND retired_at IS NULL`, `cycle-${pattern.code}`)) as Array<{ id: string; length: number; anchor: string; sequence: Array<{ shift_type_id: string | null; days: number }> }>
    let cycles = cycleRead()
    if (cycles.length > 1) throw new HarnessError('DATABASE', `Duplicate R-2 source cycle ${cycleCode}.`)
    if (!cycles.length) {
      const created = await r2.createCycle(rosterAdmin, { code: cycleCode, name: `Maint May ${pattern.code}`, site: siteName, department: departmentName,
        lengthDays: pattern.cycleDays, anchorDate: startDate, segments: pattern.cycleSegments },
      { config, ...(pattern.code === 'R-1' ? { evidence: 'shot' as const, evidenceKey: 'stage1-r2-maint05-first-cycle' } : {}) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-2 cycle ${cycleCode} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
      cycles = cycleRead()
    }
    const expectedSequence = pattern.cycleSegments.map((segment) => ({ shift_type_id: segment.shift ? shift.id : null, days: segment.days }))
    if (cycles.length !== 1 || Number(cycles[0]!.length) !== pattern.cycleDays || cycles[0]!.anchor !== startDate
      || cycles[0]!.sequence.length !== expectedSequence.length || cycles[0]!.sequence.some((segment, i) => segment.shift_type_id !== expectedSequence[i]!.shift_type_id || Number(segment.days) !== expectedSequence[i]!.days)) {
      throw new HarnessError('DATABASE', `R-2 cycle ${pattern.code} differs from the README anchored cycle: ${JSON.stringify(cycles)}.`)
    }
    if (pattern.code === 'R-17') continue
    let rows = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'code',code,'periodStart',period_start::text,'periodEnd',period_end::text,'periodKind',period_kind,'cycleId',generated_from_cycle_id)
      ORDER BY created_at),'[]'::json)::text FROM roster_pattern WHERE code=${quote(pattern.code)} AND scope_site_id=${quote(scope.site)} AND scope_department_id=${quote(scope.department)}
        AND period_kind='monthly_slice' AND period_start=DATE '${startDate}' AND period_end=DATE '${endDate}' AND retired_at IS NULL`, `pattern-before-${pattern.code}`)) as DbPattern[]
    if (rows.length > 1) throw new HarnessError('DATABASE', `Duplicate monthly R-2 projection ${pattern.code}.`)
    if (!rows.length) {
      const generated = await r2.generatePatterns(rosterAdmin, { cycle: cycleCode, from: startDate, to: endDate, periodKind: 'monthly_slice', patternCode: pattern.code },
        { config, ...(pattern.code === 'R-1' ? { evidence: 'shot' as const, evidenceKey: 'stage1-r2-maint05-first-pattern' } : {}) })
      if (generated.status < 200 || generated.status >= 300) throw new ProductError('API_NON_2XX', `R-2 generate ${pattern.code} returned HTTP ${generated.status}.`, { status: generated.status, payload: generated.json })
      rows = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'code',code,'periodStart',period_start::text,'periodEnd',period_end::text,'periodKind',period_kind,'cycleId',generated_from_cycle_id)
        ORDER BY created_at),'[]'::json)::text FROM roster_pattern WHERE code=${quote(pattern.code)} AND scope_site_id=${quote(scope.site)} AND scope_department_id=${quote(scope.department)}
          AND period_kind='monthly_slice' AND period_start=DATE '${startDate}' AND period_end=DATE '${endDate}' AND retired_at IS NULL`, `pattern-after-${pattern.code}`)) as DbPattern[]
    }
    if (rows.length !== 1 || rows[0]!.cycleId !== cycles[0]!.id) throw new HarnessError('DATABASE', `R-2 projection ${pattern.code} is not backed by its anchored cycle: ${JSON.stringify(rows)}.`)
    patterns.set(pattern.code, rows[0]!)
  }

  // R-17 includes the explicit May 25 work / May 27 rest exceptions from README.
  const r17Before = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'code',code,'periodStart',period_start::text,'periodEnd',period_end::text,'periodKind',period_kind,'cycleId',generated_from_cycle_id)
    ORDER BY created_at),'[]'::json)::text FROM roster_pattern WHERE code='R-17' AND scope_site_id=${quote(scope.site)} AND scope_department_id=${quote(scope.department)}
      AND period_kind='monthly_slice' AND period_start=DATE '${startDate}' AND period_end=DATE '${endDate}' AND retired_at IS NULL`, 'r17-authored-before')) as DbPattern[]
  if (r17Before.length > 1) throw new HarnessError('DATABASE', `R-17 authored projection is not unique: ${JSON.stringify(r17Before)}.`)
  let r17Pattern = r17Before[0]
  if (!r17Pattern) {
    const created = await r3.createPattern(rosterAdmin, { period: '2026-05', site: siteName, department: departmentName, code: 'R-17',
      name: 'Maint May R-17', periodKind: 'monthly_slice', from: startDate, to: endDate },
    { config, evidence: 'shot', evidenceKey: 'stage1-r3-maint05-r17-authored-pattern' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-3 R-17 authored pattern returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    r17Pattern = JSON.parse(query(`SELECT json_build_object('id',id,'code',code,'periodStart',period_start::text,'periodEnd',period_end::text,'periodKind',period_kind,'cycleId',generated_from_cycle_id)::text
      FROM roster_pattern WHERE code='R-17' AND scope_site_id=${quote(scope.site)} AND scope_department_id=${quote(scope.department)} AND period_kind='monthly_slice'
        AND period_start=DATE '${startDate}' AND period_end=DATE '${endDate}' AND retired_at IS NULL`, 'r17-authored-after')) as DbPattern
    const workSet = new Set(r17.workDays)
    for (let day = 1; day <= 31; day++) {
      const result = await r3.editPatternDay(rosterAdmin, { period: '2026-05', site: siteName, pattern: 'R-17', date: `2026-05-${String(day).padStart(2, '0')}`,
        ...(workSet.has(day) ? { shift: shiftName } : {}) }, { config })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `R-3 R-17 day ${day} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    }
  }
  if (!r17Pattern || r17Pattern.cycleId !== null) throw new HarnessError('DATABASE', `R-17 expected an authored monthly slice with no generated cycle id: ${JSON.stringify(r17Pattern)}.`)
  patterns.set('R-17', r17Pattern)

  // A-8 is legal-entity scoped in the existing screen. Add exactly 25–30 after the patterns
  // exist so calendar conversion marks scheduled PH work without changing roster hours.
  let calendars = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'year',year,'legalEntityId',legal_entity_id)
    ORDER BY created_at),'[]'::json)::text FROM holiday_calendar WHERE legal_entity_id=${quote(scope.legalEntity)} AND year=2026`, 'calendar-before')) as Array<{ id: string; year: number; legalEntityId: string }>
  if (calendars.length > 1) throw new HarnessError('DATABASE', `More than one A-8 calendar exists for the default entity: ${JSON.stringify(calendars)}.`)
  if (!calendars.length) {
    const created = await a8.createHolidayCalendar(hr, { year: 2026 }, { config, evidence: 'shot', evidenceKey: 'stage1-a8-maint05-calendar-2026' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-8 2026 calendar returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    calendars = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'year',year,'legalEntityId',legal_entity_id)
      ORDER BY created_at),'[]'::json)::text FROM holiday_calendar WHERE legal_entity_id=${quote(scope.legalEntity)} AND year=2026`, 'calendar-after-create')) as typeof calendars
  }
  if (calendars.length !== 1 || calendars[0]!.legalEntityId !== scope.legalEntity) throw new HarnessError('DATABASE', `A-8 calendar scope differs from the p0 default entity: ${JSON.stringify(calendars)}.`)
  const calendar = calendars[0]!
  const holidayNames = new Map<string, string>([['2026-05-25', 'عيد الاستقلال 2026'], ...Array.from({ length: 5 }, (_, i) => [`2026-05-${String(i + 26).padStart(2, '0')}`, 'عيد الأضحى 2026'] as [string, string])])
  const readHolidays = () => JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',h.id,'date',h.date::text,'name',h.name_ar,'confirmed',h.confirmed_at IS NOT NULL,'blockId',h.block_id)
    ORDER BY h.date),'[]'::json)::text FROM holiday h WHERE h.calendar_id=${quote(calendar.id)} AND h.date BETWEEN DATE '2026-05-25' AND DATE '2026-05-30' AND h.archived_at IS NULL`, 'may-holidays')) as Array<{ id: string; date: string; name: string; confirmed: boolean; blockId: string | null }>
  let holidayRows = readHolidays()
  for (const [date, name] of holidayNames) {
    const existing = holidayRows.filter((row) => row.date === date)
    if (existing.length > 1) throw new HarnessError('DATABASE', `Duplicate Maint May A-8 row on ${date}: ${JSON.stringify(existing)}.`)
    if (existing.length && existing[0]!.name !== name) throw new HarnessError('DATABASE', `Conflicting Maint May A-8 row on ${date}: ${JSON.stringify(existing[0])}.`)
  }
  if (holidayRows.length === 0) {
    const independence = await a8.addHoliday(hr, { calendarYear: 2026, date: '2026-05-25', name: 'عيد الاستقلال 2026', days: 1 },
      { config, evidence: 'shot', evidenceKey: 'stage1-a8-maint05-independence' })
    if (independence.status < 200 || independence.status >= 300) throw new ProductError('API_NON_2XX', `A-8 independence returned HTTP ${independence.status}.`, { status: independence.status, payload: independence.json })
    const eid = await a8.addHoliday(hr, { calendarYear: 2026, date: '2026-05-26', name: 'عيد الأضحى 2026', days: 5 },
      { config, evidence: 'shot', evidenceKey: 'stage1-a8-maint05-eid-al-adha' })
    if (eid.status < 200 || eid.status >= 300) throw new ProductError('API_NON_2XX', `A-8 Eid block returned HTTP ${eid.status}.`, { status: eid.status, payload: eid.json })
    holidayRows = readHolidays()
  }
  // If the A-8 block UI returns before the fifth POST has landed, use exact-date reads and
  // add only missing rows. It never archives or overwrites an existing input.
  for (const [date, name] of holidayNames) {
    holidayRows = readHolidays()
    if (!holidayRows.some((row) => row.date === date)) {
      const added = await a8.addHoliday(hr, { calendarYear: 2026, date, name, days: 1 }, { config })
      if (added.status < 200 || added.status >= 300) throw new ProductError('API_NON_2XX', `A-8 exact-date repair ${date} returned HTTP ${added.status}.`, { status: added.status, payload: added.json })
    }
  }
  holidayRows = readHolidays()
  if (holidayRows.length !== 6 || holidayRows.some((row) => holidayNames.get(row.date) !== row.name)) throw new HarnessError('DATABASE', `A-8 calendar must contain exactly six specified Maint May holidays: ${JSON.stringify(holidayRows)}.`)
  for (const [index, row] of holidayRows.entries()) {
    if (!row.confirmed) {
      const confirmed = await a8.confirmHoliday(hr, { holidayId: row.id }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-a8-maint05-confirm-holidays' } : {}) })
      if (confirmed.status < 200 || confirmed.status >= 300) throw new ProductError('API_NON_2XX', `A-8 confirmation for ${row.date} returned HTTP ${confirmed.status}.`, { status: confirmed.status, payload: confirmed.json })
    }
  }
  holidayRows = readHolidays()
  const may1 = Number(query(`SELECT count(*) FROM holiday WHERE calendar_id=${quote(calendar.id)} AND date=DATE '2026-05-01' AND confirmed_at IS NOT NULL AND archived_at IS NULL`, 'may1-holiday'))
  if (holidayRows.length !== 6 || holidayRows.some((row) => !row.confirmed) || may1 !== 0) throw new HarnessError('DATABASE', `A-8 final rows or May 1 handling differ: ${JSON.stringify({ holidayRows, may1 })}.`)
  const holidayList = await a8.listHolidays(hr, { year: 2026, archived: 'active' }, { config })

  // Assign the 18 patterns by exact id to each primary E-3 contract from 1 May.
  // R-5 stores a generated monthly slice against its continuous cycle cache (0735);
  // authored R-17 has no generated_from_cycle_id and remains assigned to its May slice.
  const assignments: Array<Record<string, unknown>> = []
  for (const pattern of input.patterns) {
    const dbPattern = patterns.get(pattern.code)!
    const byPattern = input.people.filter((person) => person.patternCode === pattern.code)
    for (const [index, person] of byPattern.entries()) {
      const registeredPerson = registeredByAlias.get(person.alias)!
      const contract = contractByAlias.get(person.alias)!
      const before = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',pa.id,'pattern',rp.code,'patternId',rp.id,'periodKind',rp.period_kind,
          'generatedFromCycleId',rp.generated_from_cycle_id,'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text)
        ORDER BY pa.valid_from),'[]'::json)::text FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
        WHERE pa.employment_contract_id=${quote(contract.id)} AND pa.valid_from=DATE '${startDate}'`, `assignment-before-${person.alias}`)) as Array<{
          id: string; pattern: string; patternId: string; periodKind: string; generatedFromCycleId: string | null; validFrom: string; validTo: string | null
        }>
      if (before.length > 1) throw new HarnessError('DATABASE', `More than one Maint R-5 assignment exists for ${person.alias}.`)
      if (!before.length) {
        const assigned = await r5.assign(supervisor, { person: registeredPerson.jobNumber, contract: contract.id, validFrom: startDate,
          pattern: pattern.code, patternId: dbPattern.id }, { config, ...(pattern.code === 'R-1' && index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-r5-maint05-first-assignment' } : {}) })
        if (assigned.status < 200 || assigned.status >= 300) throw new ProductError('API_NON_2XX', `R-5 assignment ${person.alias}/${pattern.code} returned HTTP ${assigned.status}.`, { status: assigned.status, payload: assigned.json })
      }
      const after = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',pa.id,'pattern',rp.code,'patternId',rp.id,'periodKind',rp.period_kind,
          'generatedFromCycleId',rp.generated_from_cycle_id,'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text)
        ORDER BY pa.valid_from),'[]'::json)::text FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
        WHERE pa.employment_contract_id=${quote(contract.id)} AND pa.valid_from=DATE '${startDate}'`, `assignment-after-${person.alias}`)) as typeof before
      const expectedStoredCode = dbPattern.cycleId ? `MNT05-CYCLE-${pattern.code}` : pattern.code
      const expectedStoredKind = dbPattern.cycleId ? 'cycle' : 'monthly_slice'
      if (after.length !== 1 || after[0]!.pattern !== expectedStoredCode || after[0]!.periodKind !== expectedStoredKind
        || (after[0]!.generatedFromCycleId ?? null) !== dbPattern.cycleId || after[0]!.validFrom !== startDate || after[0]!.validTo !== null) {
        throw new HarnessError('DATABASE', `R-5 assignment readback differs for ${person.alias}; expected R-5 stored form ${expectedStoredCode}/${expectedStoredKind} from source ${pattern.code}/${dbPattern.id}: ${JSON.stringify(after)}.`)
      }
      assignments.push({ alias: person.alias, jobNumber: registeredPerson.jobNumber, contractId: contract.id,
        sourcePatternCode: pattern.code, sourcePatternId: dbPattern.id, assignedPatternCode: after[0]!.pattern,
        assignedPatternId: after[0]!.patternId, assignedPatternKind: after[0]!.periodKind,
        generatedFromCycleId: after[0]!.generatedFromCycleId ?? null, validFrom: startDate, validTo: null,
        actor: `${assignmentLogin} / scoped site supervisor` })
    }
  }

  const patternReadbacks: Array<Record<string, unknown>> = []
  for (const pattern of input.patterns) {
    const dbPattern = patterns.get(pattern.code)!
    const days = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('date',pd.date::text,'dayKind',pd.day_kind,'seconds',pd.seconds,'shiftId',pd.shift_type_id,'shiftName',st.name_ar)
      ORDER BY pd.date),'[]'::json)::text FROM roster_pattern rp JOIN pattern_day pd ON pd.roster_pattern_id=rp.id LEFT JOIN shift_type st ON st.id=pd.shift_type_id WHERE rp.id=${quote(dbPattern.id)}`, `days-${pattern.code}`)) as PatternDay[]
    const scheduledDates = days.filter((day) => Number(day.seconds) === 28800 && day.shiftId === shift.id).map((day) => Number(day.date.slice(-2)))
    const actualRestDates = days.filter((day) => day.dayKind === 'rest').map((day) => Number(day.date.slice(-2)))
    const expectedHolidayDates = pattern.holidayWorkDays.map((day) => `2026-05-${String(day).padStart(2, '0')}`)
    const actualHolidayDates = days.filter((day) => day.dayKind === 'public_holiday' && Number(day.seconds) === 28800).map((day) => day.date)
    const expectedRestDates = pattern.restDays
    const requiredHours = days.filter((day) => day.dayKind === 'work').reduce((sum, day) => sum + Number(day.seconds), 0) / 3600
    const may25To30 = days.filter((day) => day.date >= '2026-05-25' && day.date <= '2026-05-30').map((day) => ({ date: day.date, dayKind: day.dayKind, seconds: Number(day.seconds), shiftName: day.shiftName }))
    const expectedMayClass = Array.from({ length: 6 }, (_, offset) => {
      const date = `2026-05-${String(25 + offset).padStart(2, '0')}`
      const isWork = pattern.holidayWorkDays.includes(25 + offset)
      return { date, dayKind: isWork ? 'public_holiday' : 'rest', seconds: isWork ? 28800 : 0 }
    })
    const actualMayClass = may25To30.map(({ date, dayKind, seconds }) => ({ date, dayKind, seconds }))
    if (days.length !== 31 || scheduledDates.join(',') !== pattern.workDays.join(',') || actualRestDates.join(',') !== expectedRestDates.join(',')
      || actualHolidayDates.join(',') !== expectedHolidayDates.join(',') || requiredHours !== pattern.requiredHours
      || JSON.stringify(actualMayClass) !== JSON.stringify(expectedMayClass)
      || days.some((day) => Number(day.seconds) > 0 && (day.shiftId !== shift.id || day.shiftName !== shiftName))) {
      throw new HarnessError('DATABASE', `Maint R-3 ${pattern.code} readback differs from the README/day-class ruling: ${JSON.stringify({ scheduledDates, actualRestDates, actualHolidayDates, requiredHours, may25To30 })}.`)
    }
    const sampleAlias = input.people.find((person) => person.patternCode === pattern.code)?.alias
    if (!sampleAlias) throw new HarnessError('CONFIGURATION', `No sample alias is mapped to ${pattern.code}.`)
    const sampleContract = contractByAlias.get(sampleAlias)!
    const assignedPatternDays = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('patternId',rp.id,'patternCode',rp.code,'periodKind',rp.period_kind,
        'generatedFromCycleId',rp.generated_from_cycle_id,'date',pd.date::text,'dayKind',pd.day_kind,'seconds',pd.seconds,'shiftId',pd.shift_type_id,'shiftName',st.name_ar)
      ORDER BY pd.date),'[]'::json)::text FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      JOIN pattern_day pd ON pd.roster_pattern_id=rp.id LEFT JOIN shift_type st ON st.id=pd.shift_type_id
      WHERE pa.employment_contract_id=${quote(sampleContract.id)} AND pa.valid_from<=DATE '${endDate}' AND (pa.valid_to IS NULL OR pa.valid_to>DATE '${startDate}')
        AND pd.date BETWEEN DATE '${startDate}' AND DATE '${endDate}'`, `assigned-days-${pattern.code}`)) as Array<PatternDay & { patternId: string; patternCode: string; periodKind: string; generatedFromCycleId: string | null }>
    const assignedMayClass = assignedPatternDays.filter((day) => day.date >= '2026-05-25' && day.date <= '2026-05-30')
      .map(({ date, dayKind, seconds }) => ({ date, dayKind, seconds: Number(seconds) }))
    if (assignedPatternDays.length !== 31 || JSON.stringify(assignedMayClass) !== JSON.stringify(expectedMayClass)
      || assignedPatternDays.some((day) => Number(day.seconds) > 0 && (day.shiftId !== shift.id || day.shiftName !== shiftName))) {
      throw new HarnessError('DATABASE', `R-5 assigned May cache for ${sampleAlias}/${pattern.code} differs from its R-3 projection: ${JSON.stringify({ assignedPatternDays: assignedPatternDays.map(({ date, dayKind, seconds }) => ({ date, dayKind, seconds: Number(seconds) })), expectedMayClass })}.`)
    }
    patternReadbacks.push({ code: pattern.code, patternId: dbPattern.id, generatedFromCycleId: dbPattern.cycleId,
      sourcePatternCodes: pattern.sourcePatterns, aliases: pattern.aliases, cycleDays: pattern.cycleDays, anchorDate: startDate,
      scheduledWorkDays: scheduledDates, restDays: actualRestDates, MayRequiredHours: requiredHours,
      expectedRequiredHours: pattern.requiredHours, may25To30DayClasses: may25To30,
      sampleAssignment: { alias: sampleAlias, patternId: assignedPatternDays[0]?.patternId, patternCode: assignedPatternDays[0]?.patternCode,
        periodKind: assignedPatternDays[0]?.periodKind, generatedFromCycleId: assignedPatternDays[0]?.generatedFromCycleId,
        May25To30DayClasses: assignedMayClass }, exact: true })
  }
  const sumAssignments = Number(query(`SELECT count(*) FROM pattern_assignment pa JOIN employment_contract ec ON ec.id=pa.employment_contract_id
    JOIN site s ON s.id=ec.site_id WHERE s.id=${quote(scope.site)} AND pa.valid_from=DATE '${startDate}'`, 'assignment-total'))
  if (sumAssignments !== 42) throw new HarnessError('DATABASE', `Maint R-5 assignment count is ${sumAssignments}, expected 42.`)
  const output = {
    database, actorByAction: { shiftAndCycles: `${rosterAdminLogin} / entity-scoped project manager`, holidays: `${hrLogin} / scoped HR`, assignments: `${assignmentLogin} / scoped site supervisor` },
    scope: { legalEntityId: scope.legalEntity, siteId: scope.site, siteName, departmentId: scope.department, departmentName, holidayCalendarScope: 'legal_entity' },
    shift: { ...shift, hours: 8, breakMinutes: 0, convention: 'CONVENTION CLOCKS-DAY; MP D/N roster not modelled.' },
    cyclesCreated: input.patterns.map((pattern) => ({ code: pattern.code, cycleCode: `MNT05-CYCLE-${pattern.code}`, cycleDays: pattern.cycleDays, anchorDate: startDate })),
    patterns: patternReadbacks,
    assignments,
    holidayCalendar: { year: 2026, scope: 'legal_entity', dates: holidayRows, May1Ordinary: may1 === 0, listActionReadback: holidayList,
      note: 'A-8 exposes an annual legal-entity calendar, not a site/department selector; calendars in p0 had no May 2026 entries.' },
    r17Convention: { label: 'CONVENTION R-17-PH-OVERRIDE', cycle: '13-day, anchor 2026-05-01; R-2 cycle kept as source record.',
      pattern: 'Authored R-3 monthly projection retains the two table exceptions: May 25 work (public holiday) and May 27 rest; generated R-2 snapshots refuse edits.',
      exceptions: r17.holidayOverrides },
    totals: { patterns: patternReadbacks.length, assignments: assignments.length, holidayDates: holidayRows.length, May1Entered: false },
  }
  save('stage1-calendar-roster-readback.json', output)
  process.stdout.write(`PASS MAINT05 A-8/R-1/R-2/R-3/R-5 ${JSON.stringify({ patterns: patternReadbacks.length, assignments: assignments.length, holidayDates: holidayRows.length, requiredHours: Object.fromEntries(patternReadbacks.map((row) => [row.code, row.MayRequiredHours])) })}\n`)
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
