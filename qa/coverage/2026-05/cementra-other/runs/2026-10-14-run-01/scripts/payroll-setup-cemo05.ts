import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e2, r1, r2, r5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type SourceContract = {
  contractKey: string; alias: string; salaryRow: number; role: 'primary' | 'second'
  jobTitle: string; rawJobTitle: string; attendanceType: string; payRateJodPerHour: string; deviceWorkCode: 'CEMO-P' | 'CEMO-S'
}
type Mapping = { database: string; people: Array<{ alias: string; contracts: SourceContract[] }> }
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
type CreatedContract = { id: string; alias: string; contractKey: string; contractRole: 'primary' | 'second'; deviceWorkCode: string; payRate: string }
type Shift = { id: string; name: string; start: string; end: string; crosses: boolean; seconds: number; handover: string | null; site: string }
type Cycle = { id: string; length: number; anchor: string; sequence: Array<{ shift_type_id: string | null; days: number }> }
type Pattern = { id: string; code: string; kind: string; start: string; end: string; cycleId: string; siteId: string; departmentId: string }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_cemo05_202605'
const siteName = 'سمنترا — الأقسام الأخرى'
const departmentName = 'الراجحي-اقسام'
const startDate = '2026-05-01'
const endDate = '2026-05-31'
const hrLogin = 'QA-CEMO05-HR'
// R-1 shift types and R-2 cycles/patterns are project_manager configuration
// actions. G-29 has no scoped project-manager seed persona, so use U-140 after
// world setup grants the exact legal-entity/site/department scope via A-13.
const rosterAdminLogin = 'U-140'
// R-5 contract assignments belong to the scoped site-supervisor role from G-29.
const assignmentLogin = 'QA-CEMO05-SUPERVISOR'
const enrolledAliases = new Set(['O02', 'O04', 'O06'])
if (config.expectedDb !== database || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 E-2/R-1/R-2/R-5 setup requires the guarded 3610/4783 stack.')
}
const map = JSON.parse(readFileSync(path.join(config.runDir, 'data/cemo05-setup-map.json'), 'utf8')) as Mapping
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const created = JSON.parse(readFileSync(path.join(config.runDir, 'data/cemo05-contract-create-readback.json'), 'utf8')) as { database: string; contractReadback: CreatedContract[] }
if (map.database !== database || map.people.length !== 10 || registered.length !== 10
  || created.database !== database || created.contractReadback.length !== 12) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 payroll setup requires the ten people and twelve create-time-coded contracts.')
}
const sources = map.people.flatMap((person) => person.contracts)
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `cemo05-payroll-${key}`, config }).result.trim()
const save = (file: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', file)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const siteIds = JSON.parse(query(`
  SELECT json_build_object('site',s.id,'department',d.id)::text
  FROM site s JOIN department d ON d.site_id=s.id JOIN client c ON c.id=s.client_id
  WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)}
`, 'site-department-ids')) as { site: string; department: string }
const registeredByAlias = new Map(registered.map((person) => [person.alias, person]))
const createdByKey = new Map(created.contractReadback.map((row) => [row.contractKey, row]))
const contractIds = new Map<string, CreatedContract>()
for (const source of sources) {
  const contract = createdByKey.get(source.contractKey)
  if (!contract || contract.deviceWorkCode !== source.deviceWorkCode || contract.alias !== source.alias || contract.contractRole !== source.role) {
    throw new HarnessError('DATABASE', `Create-time contract map differs for ${source.contractKey}.`)
  }
  contractIds.set(source.contractKey, contract)
}

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: hrLogin })
const rosterAdminContext = await createContext(browser, { config, userId: rosterAdminLogin })
const assignmentContext = await createContext(browser, { config, userId: assignmentLogin })
const contexts = [hrContext, rosterAdminContext, assignmentContext]
const ssResults: Array<Record<string, unknown>> = []
const rosterResults: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(hrContext, hrLogin, config)
  let firstSsEvidence = true
  for (const person of registered) {
    const enrolled = enrolledAliases.has(person.alias)
    const registeredWage = enrolled ? '290' : '0'
    const beforeRaw = query(`
      SELECT json_build_object('enrolled',ss_enrolled,'wage',coalesce(ss_registered_wage::text,'0'),
        'from',ss_enrolled_from::text,'hireDate',hire_date::text)::text FROM person WHERE id=${quote(person.personId)}
    `, `ss-before-${person.alias}`)
    if (!beforeRaw) throw new HarnessError('DATABASE', `E-2 person readback is missing for ${person.alias}.`)
    const before = JSON.parse(beforeRaw) as { enrolled: boolean; wage: string; from: string | null; hireDate: string }
    if (before.enrolled !== enrolled || Number(before.wage) !== Number(registeredWage) || before.from !== startDate) {
      const result = await e2.setSsEnrolment(hr, {
        person: person.jobNumber,
        personId: person.personId,
        enrolled,
        enrolledFrom: startDate,
        registeredWage,
        reason: enrolled
          ? `CONVENTION SS-LIST: enroll ${person.alias} once per person at registered wage 290 JOD from 2026-05-01.`
          : `CONVENTION SS-LIST: ${person.alias} is not enrolled for the May 2026 Cementra Other cohort; registered wage is 0.`,
      }, { config, ...(firstSsEvidence ? { evidence: 'shot' as const, evidenceKey: 'stage1-cemo05-e2-ss-enrolment' } : {}) })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `E-2 SS setup returned HTTP ${result.status} for ${person.alias}.`, { status: result.status, payload: result.json })
      firstSsEvidence = false
    }
    const afterRaw = query(`
      SELECT json_build_object('enrolled',ss_enrolled,'wage',coalesce(ss_registered_wage::text,'0'),
        'from',ss_enrolled_from::text,'hireDate',hire_date::text)::text FROM person WHERE id=${quote(person.personId)}
    `, `ss-after-${person.alias}`)
    const after = JSON.parse(afterRaw) as typeof before
    if (after.enrolled !== enrolled || Number(after.wage) !== Number(registeredWage) || after.from !== startDate) {
      throw new HarnessError('DATABASE', `E-2 SS readback differs for ${person.alias}: ${JSON.stringify(after)}.`)
    }
    ssResults.push({ alias: person.alias, personId: person.personId, enrolled: after.enrolled,
      registeredWage: after.wage, enrolledFrom: after.from, storedOnceOnPerson: true, hireDateBeforeAdvanceUpdate: after.hireDate })
  }

  const rosterAdmin = await loginAs(rosterAdminContext, rosterAdminLogin, config)
  const assignmentOwner = await loginAs(assignmentContext, assignmentLogin, config)
  const shiftSpecs = [
    { key: 'day' as const, name: 'kk-day-8h', start: '08:00', end: '16:00', endDb: '16:00:00', crosses: false },
    { key: 'eve' as const, name: 'kk-eve-8h', start: '16:00', end: '00:00', endDb: '00:00:00', crosses: true },
  ]
  const shifts = new Map<'day' | 'eve', Shift>()
  for (const [index, spec] of shiftSpecs.entries()) {
    const readShift = () => JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'start',window_start::text,'end',window_end::text,
        'crosses',crosses_midnight,'seconds',nominal_seconds,'handover',handover_moment::text,'site',site_id)
        ORDER BY created_at),'[]'::json)::text
      FROM shift_type WHERE name_ar=${quote(spec.name)} AND site_id=${quote(siteIds.site)} AND retired_at IS NULL
    `, `shift-${spec.key}`)) as Shift[]
    const existing = readShift()
    if (existing.length > 1) throw new HarnessError('DATABASE', `Duplicate CEMO05 R-1 shift ${spec.name}.`)
    if (!existing.length) {
      const result = await r1.createShiftType(rosterAdmin, { name: spec.name, start: spec.start, end: spec.end, handover: null, site: siteName }, {
        config,
        evidence: 'shot',
        evidenceKey: `stage1-cemo05-r1-${spec.key}-shift`,
      })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `R-1 ${spec.name} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    }
    const saved = readShift()
    if (saved.length !== 1 || saved[0]!.start.slice(0, 8) !== `${spec.start}:00` || saved[0]!.end.slice(0, 8) !== spec.endDb
      || saved[0]!.crosses !== spec.crosses || Number(saved[0]!.seconds) !== 28_800 || saved[0]!.handover !== null || saved[0]!.site !== siteIds.site) {
      throw new HarnessError('DATABASE', `R-1 readback differs for ${spec.name}: ${JSON.stringify(saved)}.`)
    }
    shifts.set(spec.key, saved[0]!)
  }

  type CycleSetup = { key: 'day' | 'eve'; shift: Shift; code: string; pattern: string; name: string; patternId: string | null; cycleId: string | null; projection: unknown }
  const cycles: CycleSetup[] = [
    { key: 'day', shift: shifts.get('day')!, code: 'CEMO05-KK-DAY-2026-05', pattern: 'CEMO05-KK-DAY-2026-05', name: 'KK day 8h — Cementra Other May 2026', patternId: null, cycleId: null, projection: null },
    { key: 'eve', shift: shifts.get('eve')!, code: 'CEMO05-KK-EVE-2026-05', pattern: 'CEMO05-KK-EVE-2026-05', name: 'KK evening 8h — Cementra Other May 2026', patternId: null, cycleId: null, projection: null },
  ]
  for (const [index, cycle] of cycles.entries()) {
    const readCycle = () => JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',cd.id,'length',cd.cycle_length_days,'anchor',cd.anchor_date::text,'sequence',cd.shift_sequence)
        ORDER BY cd.created_at),'[]'::json)::text
      FROM cycle_definition cd WHERE cd.code=${quote(cycle.code)} AND cd.scope_site_id=${quote(siteIds.site)}
        AND cd.scope_department_id=${quote(siteIds.department)} AND cd.retired_at IS NULL
    `, `cycle-${cycle.key}`)) as Cycle[]
    let rows = readCycle()
    if (rows.length > 1) throw new HarnessError('DATABASE', `Duplicate CEMO05 R-2 cycle ${cycle.code}.`)
    if (!rows.length) {
      const result = await r2.createCycle(rosterAdmin, {
        code: cycle.code,
        name: cycle.name,
        site: siteName,
        department: departmentName,
        lengthDays: 7,
        anchorDate: startDate,
        segments: [{ shift: cycle.shift.name, days: 7 }],
      }, { config, evidence: 'shot', evidenceKey: `stage1-cemo05-r2-${cycle.key}-all-days-cycle` })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `R-2 ${cycle.code} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
      rows = readCycle()
    }
    const sequence = rows[0]?.sequence ?? []
    if (rows.length !== 1 || Number(rows[0]!.length) !== 7 || rows[0]!.anchor !== startDate
      || sequence.length !== 1 || sequence[0]!.shift_type_id !== cycle.shift.id || Number(sequence[0]!.days) !== 7) {
      throw new HarnessError('DATABASE', `R-2 cycle does not cover all 7 days with ${cycle.shift.name}: ${JSON.stringify(rows)}.`)
    }
    const patternCount = Number(query(`
      SELECT count(*) FROM roster_pattern WHERE code=${quote(cycle.pattern)} AND scope_site_id=${quote(siteIds.site)}
        AND scope_department_id=${quote(siteIds.department)} AND period_start=DATE '${startDate}' AND period_end=DATE '${endDate}' AND retired_at IS NULL
    `, `projection-pattern-before-${cycle.key}`))
    if (patternCount > 1) throw new HarnessError('DATABASE', `Duplicate CEMO05 projection ${cycle.pattern}.`)
    if (patternCount === 0) {
      const generated = await r2.generatePatterns(rosterAdmin, {
        cycle: cycle.code, from: startDate, to: endDate, periodKind: 'monthly_slice', patternCode: cycle.pattern,
      }, { config, evidence: 'shot', evidenceKey: `stage1-cemo05-r2-${cycle.key}-may-pattern` })
      if (generated.status < 200 || generated.status >= 300) throw new ProductError('API_NON_2XX', `R-2 generation returned HTTP ${generated.status}.`, { status: generated.status, payload: generated.json })
    }
    const projection = JSON.parse(query(`
      SELECT json_build_object('id',rp.id,'code',rp.code,'start',rp.period_start::text,'end',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,
        'days',count(pd.date),'workDays',count(*) FILTER (WHERE pd.day_kind='work'),'restDays',count(*) FILTER (WHERE pd.day_kind='rest'),
        'workSeconds',coalesce(sum(pd.seconds) FILTER (WHERE pd.day_kind='work'),0),
        'wrongShiftDays',count(*) FILTER (WHERE pd.day_kind='work' AND pd.shift_type_id IS DISTINCT FROM ${quote(cycle.shift.id)}),
        'fridayWorkDays',count(*) FILTER (WHERE EXTRACT(ISODOW FROM pd.date)=5 AND pd.day_kind='work'),
        'nonWorkKinds',count(*) FILTER (WHERE pd.day_kind<>'work'))::text
      FROM roster_pattern rp LEFT JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
      WHERE rp.code=${quote(cycle.pattern)} AND rp.scope_site_id=${quote(siteIds.site)} AND rp.scope_department_id=${quote(siteIds.department)}
        AND rp.period_start=DATE '${startDate}' AND rp.period_end=DATE '${endDate}' AND rp.retired_at IS NULL
      GROUP BY rp.id
    `, `projection-pattern-readback-${cycle.key}`)) as { id: string; code: string; start: string; end: string; cycleId: string; days: number; workDays: number; restDays: number; workSeconds: number; wrongShiftDays: number; fridayWorkDays: number; nonWorkKinds: number }
    if (projection.code !== cycle.pattern || projection.start !== startDate || projection.end !== endDate || projection.cycleId !== rows[0]!.id
      || Number(projection.days) !== 31 || Number(projection.workDays) !== 31 || Number(projection.restDays) !== 0
      || Number(projection.workSeconds) !== 31 * 28_800 || Number(projection.wrongShiftDays) !== 0
      || Number(projection.fridayWorkDays) !== 5 || Number(projection.nonWorkKinds) !== 0) {
      throw new HarnessError('DATABASE', `R-2 May KK pattern is not 31 all-day work entries: ${JSON.stringify(projection)}.`)
    }
    // R-2 creates the dated monthly projection. R-5 converts this cycle-linked
    // projection into an assignable continuous cycle cache when the first contract
    // assignment is written; this revision extends that cache beyond the May slice.
    cycle.patternId = projection.id
    cycle.cycleId = rows[0]!.id
    cycle.projection = projection
  }

  for (const source of sources) {
    const person = registeredByAlias.get(source.alias)
    const contract = createdByKey.get(source.contractKey)
    if (!person || !contract) throw new HarnessError('CONFIGURATION', `R-5 inputs are incomplete for ${source.contractKey}.`)
    const cycle = cycles.find((row) => row.key === (source.role === 'primary' ? 'day' : 'eve'))!
    const before = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',pa.id,'contractId',pa.employment_contract_id,'validFrom',pa.valid_from::text,
        'validTo',pa.valid_to::text,'pattern',rp.code,'patternId',rp.id,'patternKind',rp.period_kind,'patternStart',rp.period_start::text,
        'patternEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id)
        ORDER BY pa.valid_from),'[]'::json)::text
      FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE pa.employment_contract_id=${quote(contract.id)} AND pa.valid_from=DATE '${startDate}'
    `, `assignment-before-${source.contractKey}`)) as Array<Record<string, string | null>>
    if (before.length > 1) throw new HarnessError('DATABASE', `Duplicate R-5 assignment for ${source.contractKey}.`)
    if (!before.length) {
      const result = await r5.assign(assignmentOwner, {
        person: person.jobNumber, contract: contract.id, validFrom: startDate, pattern: cycle.pattern, patternId: cycle.patternId!,
      }, { config, ...(rosterResults.length === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-cemo05-r5-first-contract-pattern' } : {}) })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `R-5 assignment returned HTTP ${result.status} for ${source.contractKey}.`, { status: result.status, payload: result.json })
    }
    const afterRaw = query(`
      SELECT json_build_object('id',pa.id,'contractId',pa.employment_contract_id,'validFrom',pa.valid_from::text,
        'validTo',pa.valid_to::text,'pattern',rp.code,'patternId',rp.id,'patternKind',rp.period_kind,'patternStart',rp.period_start::text,
        'patternEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id)::text
      FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE pa.employment_contract_id=${quote(contract.id)} AND pa.valid_from=DATE '${startDate}'
    `, `assignment-after-${source.contractKey}`)
    if (!afterRaw) throw new HarnessError('DATABASE', `R-5 assignment missing for ${source.contractKey}.`)
    const after = JSON.parse(afterRaw) as Record<string, string | null>
    if (after.contractId !== contract.id || after.validFrom !== startDate || after.validTo !== null || after.pattern !== cycle.pattern
      || after.patternKind !== 'cycle' || after.patternStart !== startDate || !after.patternEnd || after.patternEnd < endDate
      || after.cycleId !== cycle.cycleId || after.siteId !== siteIds.site || after.departmentId !== siteIds.department
      || !after.patternId) {
      throw new HarnessError('DATABASE', `R-5 assignment readback differs for ${source.contractKey}: ${JSON.stringify(after)}.`)
    }
    cycle.patternId = after.patternId
    rosterResults.push({ alias: source.alias, contractKey: source.contractKey, contractId: contract.id, role: source.role,
      workCode: source.deviceWorkCode, pattern: after.pattern, shiftName: source.role === 'primary' ? 'kk-day-8h' : 'kk-eve-8h',
      validFrom: startDate, validTo: after.validTo, assignmentId: after.id })
  }

  const jobs = registered.map((person) => quote(person.jobNumber)).join(',')
  const counts = JSON.parse(query(`
    SELECT json_build_object('database',current_database(),
      'people',(SELECT count(*) FROM person WHERE master_job_number IN (${jobs}) AND archived_at IS NULL),
      'contracts',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number IN (${jobs})
        AND ec.site_id=${quote(siteIds.site)} AND ec.department_id=${quote(siteIds.department)} AND ec.effective_from=DATE '${startDate}' AND ec.status='active'),
      'primaryContracts',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number IN (${jobs})
        AND ec.site_id=${quote(siteIds.site)} AND ec.department_id=${quote(siteIds.department)} AND ec.effective_from=DATE '${startDate}' AND ec.status='active' AND ec.is_primary),
      'ssEnrolled',(SELECT count(*) FROM person WHERE master_job_number IN (${jobs}) AND ss_enrolled IS TRUE),
      'ssNotEnrolled',(SELECT count(*) FROM person WHERE master_job_number IN (${jobs}) AND ss_enrolled IS FALSE),
      'patternAssignments',(SELECT count(*) FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN employment_contract ec ON ec.id=pa.employment_contract_id
        WHERE p.master_job_number IN (${jobs}) AND pa.valid_from=DATE '${startDate}' AND ec.status='active'),
      'mayProjectionWorkDays',(SELECT count(*) FROM pattern_day pd JOIN roster_pattern rp ON rp.id=pd.roster_pattern_id
        WHERE rp.code IN ('CEMO05-KK-DAY-2026-05','CEMO05-KK-EVE-2026-05') AND rp.period_kind='monthly_slice'
          AND rp.period_start=DATE '${startDate}' AND rp.period_end=DATE '${endDate}' AND pd.day_kind='work'),
      'mayProjectionRestDays',(SELECT count(*) FROM pattern_day pd JOIN roster_pattern rp ON rp.id=pd.roster_pattern_id
        WHERE rp.code IN ('CEMO05-KK-DAY-2026-05','CEMO05-KK-EVE-2026-05') AND rp.period_kind='monthly_slice'
          AND rp.period_start=DATE '${startDate}' AND rp.period_end=DATE '${endDate}' AND pd.day_kind='rest'),
      'continuousPatternRows',(SELECT count(DISTINCT rp.id) FROM roster_pattern rp
        WHERE rp.code IN ('CEMO05-KK-DAY-2026-05','CEMO05-KK-EVE-2026-05') AND rp.period_kind='cycle'
          AND rp.period_start=DATE '${startDate}' AND rp.period_end>=DATE '${endDate}' AND rp.retired_at IS NULL))::text
  `, 'final-count-readback')) as Record<string, number | string>
  if (counts.database !== database || Number(counts.people) !== 10 || Number(counts.contracts) !== 12
    || Number(counts.primaryContracts) !== 10 || Number(counts.ssEnrolled) !== 3 || Number(counts.ssNotEnrolled) !== 7
    || Number(counts.patternAssignments) !== 12 || Number(counts.mayProjectionWorkDays) !== 62
    || Number(counts.mayProjectionRestDays) !== 0 || Number(counts.continuousPatternRows) !== 2) {
    throw new HarnessError('DATABASE', `CEMO05 contract, SS or pattern count readback differs: ${JSON.stringify(counts)}.`)
  }
  save('stage1-cemo05-payroll-setup-readback.json', {
    database,
    actors: {
      contractsAndSs: 'QA-CEMO05-HR / scoped HR via E-2 and E-3',
      shiftsAndCyclePatterns: 'U-140 / project_manager via R-1/R-2; scoped to the CEMO05 legal entity, site and department through A-13 because G-29 has no project-manager persona',
      contractPatternAssignments: 'QA-CEMO05-SUPERVISOR / scoped site supervisor via R-5',
    },
    sourceRows: sources,
    contractReadback: created.contractReadback,
    counts,
    ss: { convention: 'CONVENTION SS-LIST: O02/O04/O06 enrolled once per person at 290 JOD; all other seven people explicitly not enrolled.', readback: ssResults },
    shifts: [...shifts.entries()].map(([role, shift]) => ({ role, ...shift, breaks: 'none', nominalHours: 8 })),
      cyclesAndPatterns: cycles.map((cycle) => ({ role: cycle.key, cycleCode: cycle.code, cycleId: cycle.cycleId,
        patternCode: cycle.pattern, assignedContinuousPatternId: cycle.patternId,
        monthlyProjectionPatternId: (cycle.projection as { id?: string } | null)?.id, projectedPattern: cycle.projection,
      anchorDate: startDate, workDays: 31, restDays: 0, dailyHours: 8 })),
    rosterAssignments: rosterResults,
    payrollRateInterpretation: 'E-3 stores pay_rate_kind=daily for يوميات. The site A-10 daily_wage rule resolves the contract personal hourly rate and prices rate × worked hours.',
  })
  process.stdout.write(`PASS CEMO05 E-2/R-1/R-2/R-5 ${JSON.stringify(counts)}\n`)
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
