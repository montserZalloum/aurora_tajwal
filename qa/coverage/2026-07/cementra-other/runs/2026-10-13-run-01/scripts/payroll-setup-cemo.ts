import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e2, e3, r1, r2, r5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type SourceContract = {
  contractKey: string; alias: string; salaryRow: number; employeeNumber: string; role: 'primary' | 'second'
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
  key: 'day' | 'eve'; code: string; pattern: string; shift: { id: string; name: string }; name: string
  patternId?: string; projectionPatternId?: string; cycleId?: string; dayReadback?: unknown
}

const config = loadConfig()
assertGuardedDatabase(config)
const db = 'tajwal_qa_cemo_202607'
const siteName = 'سمنترا — الأقسام الأخرى'
const departmentName = 'الراجحي-اقسام'
const startDate = '2026-07-01'
const endDate = '2026-07-31'
const enrolledAliases = new Set(['C01', 'C04', 'C06', 'C07', 'C11'])
const map = JSON.parse(readFileSync(path.join(config.runDir, 'data/cemo-setup-map.json'), 'utf8')) as Mapping
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const generalProbe = JSON.parse(readFileSync(path.join(config.runDir, 'data/two-contract-probe.json'), 'utf8')) as { database: string; allowed: boolean }
const c12Probe = JSON.parse(readFileSync(path.join(config.runDir, 'data/c12-same-post-probe.json'), 'utf8')) as { database: string; allowed: boolean; refusal?: unknown }
if (config.expectedDb !== db || config.apiPort !== 3590 || config.appPort !== 4763) throw new HarnessError('CONFIGURATION', 'CEMO E-3/R-1/R-2/R-5 setup requires DB tajwal_qa_cemo_202607 and ports 3590/4763.')
if (map.people.length !== 14 || registered.length !== 14 || generalProbe.database !== db || !generalProbe.allowed || c12Probe.database !== db || c12Probe.allowed) {
  throw new HarnessError('CONFIGURATION', 'CEMO source mapping or the two-contract probe readbacks do not match the recorded rulings.')
}
const c12Secondary = map.people.find((person) => person.alias === 'C12')?.contracts.find((row) => row.role === 'second')
if (!c12Secondary) throw new HarnessError('CONFIGURATION', 'C12 second source row is missing.')
const expectedContracts = map.people.flatMap((person) => person.contracts).filter((row) => row.contractKey !== c12Secondary.contractKey)
if (expectedContracts.length !== 19) throw new HarnessError('CONFIGURATION', `Expected 19 contracts after the documented C12 one-primary fallback, got ${expectedContracts.length}.`)
const registeredByAlias = new Map(registered.map((person) => [person.alias, person]))
const esc = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `cemo-payroll-${name}`, config }).result.trim()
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
    AND ec.effective_from=DATE '${startDate}' AND ec.status='active'
`, `contracts-${jobNumber}`)) as ContractRow[]
const matchContract = (rows: ContractRow[], source: SourceContract): ContractRow | undefined => rows.find((row) =>
  row.jobTitle === source.jobTitle && Number(row.payRate) === Number(source.payRateJodPerHour)
  && row.attendanceType === source.attendanceType && row.effectiveFrom === startDate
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
        payRate: source.payRateJodPerHour, effectiveFrom: startDate, isPrimary: source.role === 'primary',
      }, { config, ...(firstContractEvidence ? { evidence: 'shot' as const, evidenceKey: `stage1-e3-first-${source.role}-contract` } : {}) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-3 ${source.contractKey} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
      firstContractEvidence = false
      rows = readContracts(person.jobNumber)
      found = matchContract(rows, source)
    }
    if (!found) throw new HarnessError('DATABASE_GUARD', `E-3 readback did not match ${source.contractKey}.`)
    if (found.payRateKind !== 'daily') throw new HarnessError('DATABASE_GUARD', `E-3 stored ${source.contractKey} as ${found.payRateKind}; the ruled يوميات type requires daily in the UI.`)
    contractResults.push({
      alias: source.alias, contractKey: source.contractKey, contractId: found.id, salaryRow: source.salaryRow,
      sourceTitle: source.rawJobTitle, jobTitle: found.jobTitle, role: source.role,
      attendanceType: found.attendanceType, inputRate: source.payRateJodPerHour, payRate: found.payRate,
      e3Unit: 'daily (locked by attendance type يوميات)', payrollRateSource: 'A-10 daily_wage rate_source=personal_hourly; raw SALARY C is interpreted as JOD/hour',
      effectiveFrom: found.effectiveFrom, isPrimary: found.isPrimary, workPackageId: null,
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
          ? `CONVENTION SS-LIST: ${person.alias} is enrolled once per person at registered wage 290 JOD from 2026-07-01; the system stores this on the person and allocates via the primary contract.`
          : `CONVENTION SS-LIST: ${person.alias} is not enrolled; registered wage is zero from 2026-07-01 for an explicit person-level readback.`,
      }, { config, ...(firstSsEvidence ? { evidence: 'shot' as const, evidenceKey: 'stage1-e2-ss-enrolment-first-person' } : {}) })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `E-2 SS setup returned HTTP ${result.status} for ${person.alias}.`, { status: result.status, payload: result.json })
      firstSsEvidence = false
    }
    const afterRaw = query(`SELECT json_build_object('enrolled',ss_enrolled,'wage',coalesce(ss_registered_wage::text,'0'),'from',ss_enrolled_from::text)::text FROM person WHERE id='${esc(person.personId)}'`, `ss-after-${person.alias}`)
    const after = JSON.parse(afterRaw) as { enrolled: boolean; wage: string; from: string | null }
    if (after.enrolled !== enrolled || Number(after.wage) !== Number(registeredWage) || after.from !== startDate) throw new HarnessError('DATABASE_GUARD', `E-2 SS readback differed for ${person.alias}: ${JSON.stringify(after)}.`)
    ssResults.push({ alias: person.alias, personId: person.personId, enrolled: after.enrolled, registeredWage: after.wage, enrolledFrom: after.from, storedOn: 'person row; once per person; rule allocation=primary_contract' })
  }

  const rosterContext = await createContext(browser, { config, userId: 'U-140' })
  contexts.push(rosterContext)
  const rosterOwner = await loginAs(rosterContext, 'U-140', config)
  const siteId = siteIds.site
  const shiftSpecs = [
    { name: 'kk-day-8h', start: '08:00', end: '16:00', endDb: '16:00:00', crosses: false, key: 'day' as const },
    { name: 'kk-eve-8h', start: '16:00', end: '00:00', endDb: '00:00:00', crosses: true, key: 'eve' as const },
  ]
  const shifts = new Map<'day' | 'eve', { id: string; name: string }>()
  for (const [index, spec] of shiftSpecs.entries()) {
    const before = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'start',window_start::text,'end',window_end::text,'crosses',crosses_midnight,'seconds',nominal_seconds,'handover',handover_moment::text,'site',site_id)),'[]'::json)::text FROM shift_type WHERE name_ar='${esc(spec.name)}' AND site_id='${esc(siteId)}' AND retired_at IS NULL`, `shift-before-${spec.key}`)) as Array<{ id: string; name: string; start: string; end: string; crosses: boolean; seconds: number; handover: string | null; site: string }>
    if (before.length > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate CEMO R-1 shift ${spec.name}.`)
    if (!before.length) {
      const created = await r1.createShiftType(rosterOwner, { name: spec.name, start: spec.start, end: spec.end, handover: null, site: siteName }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-r1-kk-day-shift' } : { evidence: 'shot' as const, evidenceKey: 'stage1-r1-kk-evening-shift' }) })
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
    { key: 'day' as const, code: 'CEMO-KK-DAY-2026-07', pattern: 'CEMO-KK-DAY-2026-07', shift: shifts.get('day')!, name: 'KK day 8h — Cementra July 2026' },
    { key: 'eve' as const, code: 'CEMO-KK-EVE-2026-07', pattern: 'CEMO-KK-EVE-2026-07', shift: shifts.get('eve')!, name: 'KK evening 8h — Cementra July 2026' },
  ]
  for (const [index, cycle] of cycles.entries()) {
    const cycleRows = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',cd.id,'length',cd.cycle_length_days,'anchor',cd.anchor_date::text,'sequence',cd.shift_sequence)
        ORDER BY cd.created_at),'[]'::json)::text
      FROM cycle_definition cd WHERE cd.code='${cycle.code}' AND cd.scope_site_id='${esc(siteId)}' AND cd.scope_department_id='${esc(siteIds.department)}' AND cd.retired_at IS NULL
    `, `cycle-before-${cycle.key}`)) as CycleRow[]
    if (cycleRows.length > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate CEMO R-2 cycle ${cycle.code}.`)
    if (!cycleRows.length) {
      const created = await r2.createCycle(rosterOwner, {
        code: cycle.code, name: cycle.name, site: siteName, department: departmentName,
        lengthDays: 7, anchorDate: startDate,
        segments: [{ shift: cycle.shift.name, days: 2 }, { shift: '', days: 1 }, { shift: cycle.shift.name, days: 4 }],
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-r2-kk-day-cycle' } : { evidence: 'shot' as const, evidenceKey: 'stage1-r2-kk-eve-cycle' }) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-2 ${cycle.code} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    }
    const cycleAfter = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',cd.id,'length',cd.cycle_length_days,'anchor',cd.anchor_date::text,'sequence',cd.shift_sequence)
        ORDER BY cd.created_at),'[]'::json)::text
      FROM cycle_definition cd WHERE cd.code='${cycle.code}' AND cd.scope_site_id='${esc(siteId)}' AND cd.scope_department_id='${esc(siteIds.department)}' AND cd.retired_at IS NULL
    `, `cycle-after-${cycle.key}`)) as CycleRow[]
    const expectedSequence = [{ shift_type_id: cycle.shift.id, days: 2 }, { shift_type_id: null, days: 1 }, { shift_type_id: cycle.shift.id, days: 4 }]
    const actualSequence = cycleAfter[0]?.sequence ?? []
    if (cycleAfter.length !== 1 || Number(cycleAfter[0]!.length) !== 7 || cycleAfter[0]!.anchor !== startDate
      || actualSequence.length !== expectedSequence.length || actualSequence.some((segment, segmentIndex) =>
        segment.shift_type_id !== expectedSequence[segmentIndex]!.shift_type_id || Number(segment.days) !== expectedSequence[segmentIndex]!.days)) {
      throw new HarnessError('DATABASE_GUARD', `R-2 ${cycle.code} cycle readback differs from Sat–Thu work / Friday rest: ${JSON.stringify(cycleAfter)}.`)
    }
    const patternCount = Number(query(`SELECT count(*) FROM roster_pattern WHERE code='${cycle.pattern}' AND scope_site_id='${esc(siteId)}' AND scope_department_id='${esc(siteIds.department)}' AND period_start=DATE '${startDate}' AND period_end=DATE '${endDate}' AND retired_at IS NULL`, `pattern-before-${cycle.key}`))
    if (patternCount > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate CEMO July pattern ${cycle.pattern}.`)
    if (!patternCount) {
      const generated = await r2.generatePatterns(rosterOwner, { cycle: cycle.code, from: startDate, to: endDate, periodKind: 'monthly_slice', patternCode: cycle.pattern }, { config, evidence: 'shot', evidenceKey: `stage1-r2-${cycle.key}-pattern` })
      if (generated.status < 200 || generated.status >= 300) throw new ProductError('API_NON_2XX', `R-2 generation returned HTTP ${generated.status} for ${cycle.pattern}.`, { status: generated.status, payload: generated.json })
    }
    const dayReadback = JSON.parse(query(`
      SELECT json_build_object('patternId',rp.id,'code',rp.code,'start',rp.period_start::text,'end',rp.period_end::text,
        'cycleId',rp.generated_from_cycle_id,'days',count(pd.date),'workDays',count(*) FILTER (WHERE pd.day_kind='work'),
        'restDays',count(*) FILTER (WHERE pd.day_kind='rest'),'workSeconds',coalesce(sum(pd.seconds) FILTER (WHERE pd.day_kind='work'),0),
        'wrongShiftDays',count(*) FILTER (WHERE pd.day_kind='work' AND pd.shift_type_id IS DISTINCT FROM '${esc(cycle.shift.id)}'),
        'fridayWorkDays',count(*) FILTER (WHERE EXTRACT(ISODOW FROM pd.date)=5 AND pd.day_kind<>'rest'),
        'restWithShift',count(*) FILTER (WHERE pd.day_kind='rest' AND pd.shift_type_id IS NOT NULL))::text
      FROM roster_pattern rp LEFT JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
      WHERE rp.code='${cycle.pattern}' AND rp.scope_site_id='${esc(siteId)}' AND rp.scope_department_id='${esc(siteIds.department)}'
        AND rp.period_start=DATE '${startDate}' AND rp.period_end=DATE '${endDate}' AND rp.retired_at IS NULL
      GROUP BY rp.id
    `, `pattern-readback-${cycle.key}`)) as { patternId: string; code: string; start: string; end: string; cycleId: string; days: number; workDays: number; restDays: number; workSeconds: number; wrongShiftDays: number; fridayWorkDays: number; restWithShift: number }
    if (dayReadback.code !== cycle.pattern || dayReadback.start !== startDate || dayReadback.end !== endDate || dayReadback.cycleId !== cycleAfter[0]!.id
      || Number(dayReadback.days) !== 31 || Number(dayReadback.workDays) !== 26 || Number(dayReadback.restDays) !== 5
      || Number(dayReadback.workSeconds) !== 26 * 28_800 || Number(dayReadback.wrongShiftDays) !== 0
      || Number(dayReadback.fridayWorkDays) !== 0 || Number(dayReadback.restWithShift) !== 0) {
      throw new HarnessError('DATABASE_GUARD', `R-2 generated ${cycle.pattern} does not match six 8-hour workdays and Friday rest: ${JSON.stringify(dayReadback)}.`)
    }
    cycle.projectionPatternId = dayReadback.patternId
    cycle.cycleId = cycleAfter[0]!.id
    cycle.dayReadback = dayReadback
    const continuousRows = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',rp.id,'code',rp.code,'kind',rp.period_kind,
        'start',rp.period_start::text,'end',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,
        'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id)
        ORDER BY rp.created_at,rp.id),'[]'::json)::text
      FROM roster_pattern rp
      WHERE rp.code='${esc(cycle.pattern)}' AND rp.scope_site_id='${esc(siteId)}'
        AND rp.scope_department_id='${esc(siteIds.department)}' AND rp.period_kind='cycle'
        AND rp.period_start=DATE '${startDate}' AND rp.period_end >= DATE '${endDate}'
        AND rp.generated_from_cycle_id='${esc(cycle.cycleId)}' AND rp.retired_at IS NULL
    `, `continuous-pattern-${cycle.key}`)) as Array<{ id: string; code: string; kind: string; start: string; end: string; cycleId: string; siteId: string; departmentId: string }>
    if (continuousRows.length !== 1 || continuousRows[0]!.code !== cycle.pattern || continuousRows[0]!.kind !== 'cycle'
      || continuousRows[0]!.start !== startDate || continuousRows[0]!.end < endDate
      || continuousRows[0]!.cycleId !== cycle.cycleId || continuousRows[0]!.siteId !== siteId
      || continuousRows[0]!.departmentId !== siteIds.department) {
      throw new HarnessError('DATABASE_GUARD', `R-2 continuous ${cycle.pattern} option is not unique or does not match its scope: ${JSON.stringify(continuousRows)}.`)
    }
    cycle.patternId = continuousRows[0]!.id
  }
  const cycleByKey = new Map(cycles.map((cycle) => [cycle.key, cycle]))
  for (const source of expectedContracts) {
    const person = registeredByAlias.get(source.alias)!
    const contract = matchContract(readContracts(person.jobNumber), source)
    if (!contract) throw new HarnessError('DATABASE_GUARD', `Missing E-3 contract ${source.contractKey} before R-5.`)
    const cycle = cycleByKey.get(source.role === 'primary' ? 'day' : 'eve')!
    const existing = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',pa.id,'contractId',pa.employment_contract_id,'validFrom',pa.valid_from::text,
        'validTo',pa.valid_to::text,'pattern',rp.code,'patternId',rp.id,'patternKind',rp.period_kind,'patternStart',rp.period_start::text,
        'patternEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id)
        ORDER BY pa.valid_from),'[]'::json)::text
      FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE pa.employment_contract_id='${esc(contract.id)}' AND pa.valid_from=DATE '${startDate}'
    `, `assignment-before-${source.contractKey}`)) as Array<{ id: string; contractId: string; validFrom: string; validTo: string | null; pattern: string; patternId: string; patternKind: string; patternStart: string; patternEnd: string; cycleId: string; siteId: string; departmentId: string }>
    if (existing.length > 1) throw new HarnessError('DATABASE_GUARD', `More than one R-5 assignment exists for ${source.contractKey}.`)
    if (!existing.length) {
      const assigned = await r5.assign(rosterOwner, { person: person.jobNumber, contract: contract.id, validFrom: startDate, pattern: cycle.pattern, patternId: cycle.patternId }, { config, ...(rosterResults.length === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-r5-first-primary-contract' } : {}) })
      if (assigned.status < 200 || assigned.status >= 300) throw new ProductError('API_NON_2XX', `R-5 assignment returned HTTP ${assigned.status} for ${source.contractKey}.`, { status: assigned.status, payload: assigned.json })
    }
    const afterRaw = query(`
      SELECT json_build_object('id',pa.id,'contractId',pa.employment_contract_id,'validFrom',pa.valid_from::text,
        'validTo',pa.valid_to::text,'pattern',rp.code,'patternId',rp.id,'patternKind',rp.period_kind,'patternStart',rp.period_start::text,
        'patternEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id)::text
      FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE pa.employment_contract_id='${esc(contract.id)}' AND pa.valid_from=DATE '${startDate}'
    `, `assignment-after-${source.contractKey}`)
    const after = JSON.parse(afterRaw) as { id: string; contractId: string; validFrom: string; validTo: string | null; pattern: string; patternId: string; patternKind: string; patternStart: string; patternEnd: string; cycleId: string; siteId: string; departmentId: string }
    if (after.contractId !== contract.id || after.validFrom !== startDate || after.pattern !== cycle.pattern
      || after.patternKind !== 'cycle' || after.patternStart !== startDate || after.patternEnd < endDate
      || after.cycleId !== cycle.cycleId || after.siteId !== siteId || after.departmentId !== siteIds.department
      || (cycle.patternId !== undefined && after.patternId !== cycle.patternId)) {
      throw new HarnessError('DATABASE_GUARD', `R-5 readback differs for ${source.contractKey}: ${JSON.stringify({ expectedPattern: cycle, actual: after })}.`)
    }
    cycle.patternId = after.patternId
    rosterResults.push({ alias: source.alias, contractKey: source.contractKey, contractId: contract.id, role: source.role, basePattern: 'KK', pattern: after.pattern, shiftName: source.role === 'primary' ? 'kk-day-8h' : 'kk-eve-8h', validFrom: startDate, assignmentId: after.id, validTo: after.validTo })
  }

  const ids = registered.map((person) => `'${esc(person.jobNumber)}'`).join(',')
  const readback = JSON.parse(query(`
    SELECT json_build_object('database',current_database(),
      'people',(SELECT count(*) FROM person WHERE master_job_number IN (${ids}) AND archived_at IS NULL),
      'contracts',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number IN (${ids}) AND ec.site_id='${esc(siteIds.site)}' AND ec.department_id='${esc(siteIds.department)}' AND ec.effective_from=DATE '${startDate}' AND ec.status='active'),
      'primaryContracts',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number IN (${ids}) AND ec.site_id='${esc(siteIds.site)}' AND ec.department_id='${esc(siteIds.department)}' AND ec.effective_from=DATE '${startDate}' AND ec.status='active' AND ec.is_primary),
      'ssEnrolled',(SELECT count(*) FROM person WHERE master_job_number IN (${ids}) AND ss_enrolled IS TRUE),
      'ssNotEnrolled',(SELECT count(*) FROM person WHERE master_job_number IN (${ids}) AND ss_enrolled IS FALSE),
      'patternAssignments',(SELECT count(*) FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN employment_contract ec ON ec.id=pa.employment_contract_id WHERE p.master_job_number IN (${ids}) AND pa.valid_from=DATE '${startDate}' AND ec.status='active'),
      'julyProjectionWorkDays',(SELECT count(*) FROM pattern_day pd JOIN roster_pattern rp ON rp.id=pd.roster_pattern_id
        WHERE rp.code IN ('CEMO-KK-DAY-2026-07','CEMO-KK-EVE-2026-07') AND rp.period_kind='monthly_slice'
          AND rp.period_start=DATE '${startDate}' AND rp.period_end=DATE '${endDate}' AND pd.day_kind='work'),
      'continuousPatternRows',(SELECT count(DISTINCT rp.id) FROM roster_pattern rp
        WHERE rp.code IN ('CEMO-KK-DAY-2026-07','CEMO-KK-EVE-2026-07') AND rp.period_kind='cycle'
          AND rp.period_start=DATE '${startDate}' AND rp.period_end >= DATE '${endDate}' AND rp.retired_at IS NULL))::text
  `, 'final-contract-ss-roster-counts')) as Record<string, number | string>
  if (readback.database !== db || Number(readback.people) !== 14 || Number(readback.contracts) !== 19 || Number(readback.primaryContracts) !== 14
    || Number(readback.ssEnrolled) !== 5 || Number(readback.ssNotEnrolled) !== 9 || Number(readback.patternAssignments) !== 19
    || Number(readback.julyProjectionWorkDays) !== 52 || Number(readback.continuousPatternRows) !== 2) throw new HarnessError('DATABASE_GUARD', `CEMO contract, SS or pattern count readback differs: ${JSON.stringify(readback)}.`)
  save('stage1-payroll-setup-readback.json', {
    database: db, actors: { contractsAndSs: 'U-133 / HR owning role', shiftsCyclesAssignments: 'U-140 / project manager roster owner' },
    sourceRows: map.people.flatMap((person) => person.contracts),
    twoContractProbe: JSON.parse(readFileSync(path.join(config.runDir, 'data/two-contract-probe.json'), 'utf8')),
    samePostC12Probe: c12Probe,
    fallback: { alias: 'C12', omittedContractKey: c12Secondary.contractKey, reason: 'E-3 same-post 409; no compliant alternate date, department, or title is available under the user rulings; retained only primary at the primary SALARY C rate.' },
    contractStart: startDate, peopleAndContracts: readback, contractResults, ss: { convention: 'CONVENTION SS-LIST: person-level enrolment, registered wage 290 JOD for C01/C04/C06/C07/C11; all other nine persons false/0.', readback: ssResults },
    shifts: [...shifts.entries()].map(([role, shift]) => ({ role, ...shift, breaks: 'none', nominalHours: 8 })),
    cyclesAndPatterns: cycles.map((cycle) => ({ role: cycle.key, cycleCode: cycle.code, cycleId: cycle.cycleId, patternCode: cycle.pattern, assignedContinuousPatternId: cycle.patternId, julyProjectionPatternId: cycle.projectionPatternId, anchorDate: startDate, workdays: 'Saturday through Thursday', restDay: 'Friday', workHours: 8, dayReadback: cycle.dayReadback })),
    rosterAssignments: rosterResults,
    payrollRateInterpretation: 'The E-3 screen locks the stored pay_rate_kind to daily for يوميات. A-10 will resolve this raw SALARY C amount with daily_wage.rate_source=personal_hourly as JOD/hour.',
  })
  process.stdout.write(`PASS CEMO E-3/E-2/R-1/R-2/R-5 ${JSON.stringify({ ...readback, cycles: cycles.length, omitted: c12Secondary.contractKey })}\n`)
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
