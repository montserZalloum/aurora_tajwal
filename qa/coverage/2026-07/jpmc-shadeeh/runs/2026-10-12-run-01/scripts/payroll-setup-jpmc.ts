import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e2, e3, r1, r2, r5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_jpmc_202607' || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC & Shadeeh payroll setup requires the guarded 3580/4753 stack.')
}
const startDate = '2026-07-01'
const departmentName = 'Belt JPMC'
const shiftName = 'Day 8h — JPMC/Shadeeh'
const sites = ['الأبيض', 'الشيدية'] as const
const map = JSON.parse(readFileSync(path.join(config.runDir, 'data/jpmc-setup-map.json'), 'utf8')) as {
  records: Array<{
    alias: string; site: typeof sites[number]; jobTitle: string; attendanceType: 'شهري' | 'يوميات'; patternCode: string
    monthlySalaryJod: string; ssDeductionBK: string | null; registeredWageJod: string | null
  }>
}
const people = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
if (map.records.length !== 27 || people.length !== 27) throw new HarnessError('CONFIGURATION', 'Expected 27 sanitized JPMC aliases and system job numbers.')
const personNumber = new Map(people.map((person) => [person.alias, person.jobNumber]))
const exact = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `jpmc-payroll-${name}`, config }).result.trim()
const save = (file: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', file), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const workDays: Record<string, number[]> = {
  K: Array.from({ length: 31 }, (_, index) => index + 1),
  M: [1, 2, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29, 30],
  M1: [1, 2, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 26, 27, 28, 29, 30],
  M2: [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24, 25, 26, 28, 29, 30, 31],
  M3: [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 26, 27, 28, 29, 30, 31],
  M4: [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 22, 23, 24, 25, 26, 27, 29, 30, 31],
  M5: [1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23, 24, 25, 27, 28, 29, 30, 31],
}
function cycleSegments(pattern: string): Array<{ shift: string; days: number }> {
  const days = new Set(workDays[pattern])
  if (!days.size) throw new HarnessError('CONFIGURATION', `Unknown JPMC roster pattern ${pattern}.`)
  const result: Array<{ shift: string; days: number }> = []
  let current = days.has(1) ? shiftName : ''
  let length = 1
  for (let date = 2; date <= 31; date++) {
    const next = days.has(date) ? shiftName : ''
    if (next === current) length += 1
    else { result.push({ shift: current, days: length }); current = next; length = 1 }
  }
  result.push({ shift: current, days: length })
  return result
}

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const contractResults: Array<Record<string, unknown>> = []
const rosterResults: Array<Record<string, unknown>> = []
try {
  const seedPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
  process.env.SEED_DEFAULT_PASSWORD = `${seedPassword}-TADAMON`
  const hrContext = await createContext(browser, { config, userId: 'qa-jpmc-contract-hr' })
  contexts.push(hrContext)
  const hr = await loginAs(hrContext, 'qa-jpmc-contract-hr', config)
  const monthlyCount = map.records.filter((person) => person.attendanceType === 'شهري').length
  const dailyCount = map.records.filter((person) => person.attendanceType === 'يوميات').length
  if (monthlyCount !== 9 || dailyCount !== 18) throw new HarnessError('CONFIGURATION', `Expected monthly/daily counts 9/18, got ${monthlyCount}/${dailyCount}.`)
  const contractTypesWithEvidence = new Set<string>()
  for (const [index, employee] of map.records.entries()) {
    const number = personNumber.get(employee.alias)
    if (!number) throw new HarnessError('CONFIGURATION', `Missing system job number for ${employee.alias}.`)
    const filter = `p.master_job_number='${exact(number)}'`
    const expectedRate = employee.attendanceType === 'شهري' ? employee.monthlySalaryJod : '14'
    const before = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',ec.id,'site',s.name_ar,'department',d.name_ar,'jobTitle',jt.name_ar,
        'attendanceType',ec.attendance_type,'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,
        'effectiveFrom',ec.effective_from::text,'isPrimary',ec.is_primary) ORDER BY ec.created_at),'[]'::json)::text
      FROM employment_contract ec JOIN person p ON p.id=ec.person_id LEFT JOIN site s ON s.id=ec.site_id
      LEFT JOIN department d ON d.id=ec.department_id LEFT JOIN job_title jt ON jt.id=ec.job_title_id
      WHERE ${filter} AND ec.effective_from='${startDate}'::date AND ec.status='active'
    `, `contract-before-${employee.alias}`)) as Array<Record<string, unknown>>
    let contract = before[0]
    if (!contract) {
      const options = !contractTypesWithEvidence.has(employee.attendanceType)
        ? { config, evidence: 'shot' as const, evidenceKey: `stage1-e3-contract-${employee.attendanceType === 'شهري' ? 'monthly' : 'daily'}` }
        : { config }
      const created = await e3.createContract(hr, {
        person: number, site: employee.site, department: departmentName, jobTitle: employee.jobTitle,
        attendanceType: employee.attendanceType, payRate: expectedRate, effectiveFrom: startDate, isPrimary: true,
      }, options)
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-3 contract create returned HTTP ${created.status} for ${employee.alias}.`, { status: created.status })
      contractTypesWithEvidence.add(employee.attendanceType)
      const after = JSON.parse(query(`
        SELECT coalesce(json_agg(json_build_object('id',ec.id,'site',s.name_ar,'department',d.name_ar,'jobTitle',jt.name_ar,
          'attendanceType',ec.attendance_type,'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,
          'effectiveFrom',ec.effective_from::text,'isPrimary',ec.is_primary) ORDER BY ec.created_at),'[]'::json)::text
        FROM employment_contract ec JOIN person p ON p.id=ec.person_id LEFT JOIN site s ON s.id=ec.site_id
        LEFT JOIN department d ON d.id=ec.department_id LEFT JOIN job_title jt ON jt.id=ec.job_title_id
        WHERE ${filter} AND ec.effective_from='${startDate}'::date AND ec.status='active'
      `, `contract-after-${employee.alias}`)) as Array<Record<string, unknown>>
      if (after.length !== 1) throw new HarnessError('DATABASE_GUARD', `E-3 contract readback count for ${employee.alias} is ${after.length}.`)
      contract = after[0]
    }
    if (contract.site !== employee.site || contract.department !== departmentName || contract.jobTitle !== employee.jobTitle
      || contract.attendanceType !== employee.attendanceType || Number(contract.payRate) !== Number(expectedRate)
      || contract.effectiveFrom !== startDate || contract.isPrimary !== true) {
      throw new HarnessError('DATABASE_GUARD', `E-3 contract readback differs from reviewed inputs for ${employee.alias}.`)
    }

    const registeredWage = employee.registeredWageJod ?? '0'
    const enrolled = employee.registeredWageJod !== null
    const priorSs = JSON.parse(query(`
      SELECT coalesce(json_build_object('enrolled',ss_enrolled,'wage',coalesce(ss_registered_wage::text,'0'),'from',ss_enrolled_from::text),'{}'::json)::text
      FROM person WHERE master_job_number='${exact(number)}'
    `, `ss-before-${employee.alias}`)) as { enrolled?: boolean; wage?: string; from?: string | null }
    if (priorSs.enrolled !== enrolled || Number(priorSs.wage ?? '0') !== Number(registeredWage) || priorSs.from !== startDate) {
      const ss = await e2.setSsEnrolment(hr, {
        person: number, enrolled, enrolledFrom: startDate, registeredWage,
        reason: enrolled
          ? `CONVENTION SS: JPMC July 2026 workbook BK > 0; registered wage = BK ÷ 0.075 = ${registeredWage} JOD.`
          : 'CONVENTION SS: JPMC July 2026 workbook BK is blank/0; do not enroll and set registered wage to 0.',
      }, index === 0 ? { config, evidence: 'shot', evidenceKey: 'stage1-e2-ss-first-daily' } : employee.alias === 'J02' ? { config, evidence: 'shot', evidenceKey: 'stage1-e2-ss-first-monthly' } : { config })
      if (ss.status < 200 || ss.status >= 300) throw new ProductError('API_NON_2XX', `E-2 SS setup returned HTTP ${ss.status} for ${employee.alias}.`, { status: ss.status })
    }

    contractResults.push({
      alias: employee.alias, contractId: contract.id, site: employee.site, department: departmentName,
      jobTitle: employee.jobTitle, attendanceType: employee.attendanceType, e3Rate: expectedRate,
      e3RateUnit: employee.attendanceType === 'شهري' ? 'JOD/month' : 'JOD/day', payRateKind: contract.payRateKind,
      ssEnrolled: enrolled, ssDeductionBK: employee.ssDeductionBK ?? '0', registeredWageJod: registeredWage,
    })
    process.stdout.write(`PASS E-3 / E-2 ${employee.alias} ${index + 1}/27\n`)
  }

  process.env.SEED_DEFAULT_PASSWORD = seedPassword
  const rosterContext = await createContext(browser, { config, userId: 'U-140' })
  contexts.push(rosterContext)
  const roster = await loginAs(rosterContext, 'U-140', config)
  const shiftBefore = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'start',window_start::text,'end',window_end::text,
      'handover',handover_moment::text,'nominalSeconds',nominal_seconds,'siteId',site_id)),'[]'::json)::text
    FROM shift_type WHERE name_ar='${exact(shiftName)}' AND retired_at IS NULL
  `, 'shift-before')) as Array<{ id: string; name: string; start: string; end: string; handover: string | null; nominalSeconds: number; siteId: string | null }>
  if (shiftBefore.length > 1) throw new HarnessError('DATABASE_GUARD', 'More than one live day-8h shift exists.')
  if (!shiftBefore.length) {
    const created = await r1.createShiftType(roster, { name: shiftName, start: '06:00', end: '14:00', handover: null }, { config, evidence: 'shot', evidenceKey: 'stage1-r1-day-8h-shift' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-1 shift create returned HTTP ${created.status}.`, { status: created.status })
  }
  const shift = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'start',window_start::text,'end',window_end::text,
      'handover',handover_moment::text,'nominalSeconds',nominal_seconds,'siteId',site_id)),'[]'::json)::text
    FROM shift_type WHERE name_ar='${exact(shiftName)}' AND retired_at IS NULL
  `, 'shift-after')) as Array<{ id: string; name: string; start: string; end: string; handover: string | null; nominalSeconds: number; siteId: string | null }>
  if (shift.length !== 1 || shift[0]!.name !== shiftName || shift[0]!.start !== '06:00:00' || shift[0]!.end !== '14:00:00' || shift[0]!.handover !== null || Number(shift[0]!.nominalSeconds) !== 28800 || shift[0]!.siteId !== null) {
    throw new HarnessError('DATABASE_GUARD', `R-1 shift readback differs from day-8h convention: ${JSON.stringify(shift)}`)
  }

  const usedPatterns = [...new Set(map.records.map((employee) => employee.patternCode))].sort()
  const sitesByPattern = new Map<string, Set<string>>()
  for (const employee of map.records) {
    if (!workDays[employee.patternCode]) throw new HarnessError('CONFIGURATION', `Unknown pattern ${employee.patternCode}.`)
    const sitesForPattern = sitesByPattern.get(employee.patternCode) ?? new Set<string>()
    sitesForPattern.add(employee.site)
    sitesByPattern.set(employee.patternCode, sitesForPattern)
  }
  const cycleMap = new Map<string, { cycle: string; pattern: string; site: string }>()
  for (const pattern of usedPatterns) {
    for (const site of sitesByPattern.get(pattern) ?? []) {
      const sitePrefix = site === 'الأبيض' ? 'JPMC' : 'SHADEEH'
      const cycleCode = `${sitePrefix}-2026-07-${pattern}`
      const patternCode = `${sitePrefix}-${pattern}-2026-07`
      const cycleState = JSON.parse(query(`
        SELECT coalesce(json_agg(json_build_object('id',cd.id,'length',cd.cycle_length_days,'anchor',cd.anchor_date::text,'sequence',cd.shift_sequence)
          ORDER BY cd.created_at),'[]'::json)::text FROM cycle_definition cd JOIN site s ON s.id=cd.scope_site_id
        WHERE cd.code='${cycleCode}' AND s.name_ar='${exact(site)}' AND cd.retired_at IS NULL
      `, `cycle-before-${cycleCode}`)) as Array<{ id: string; length: number; anchor: string; sequence: Array<{ shift_type_id: string | null; days: number }> }>
      if (cycleState.length > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate live cycle ${cycleCode}.`)
      if (!cycleState.length) {
        const created = await r2.createCycle(roster, {
          code: cycleCode, name: `JPMC & Shadeeh ${pattern} July 2026 — ${site}`,
          site, department: departmentName, lengthDays: 31, anchorDate: startDate, segments: cycleSegments(pattern),
        }, { config, ...(rosterResults.length === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-r2-first-cycle-pattern' } : {}) })
        if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-2 cycle create returned HTTP ${created.status} for ${cycleCode}.`, { status: created.status })
      } else if (cycleState[0]!.length !== 31 || cycleState[0]!.anchor !== startDate) {
        throw new HarnessError('DATABASE_GUARD', `Existing cycle ${cycleCode} has a different July 2026 window.`)
      }
      const patternBefore = Number(query(`SELECT count(*) FROM roster_pattern rp JOIN site s ON s.id=rp.scope_site_id WHERE rp.code='${patternCode}' AND s.name_ar='${exact(site)}' AND rp.period_start='${startDate}'::date AND rp.period_end='2026-07-31'::date AND rp.retired_at IS NULL`, `pattern-before-${patternCode}`))
      if (patternBefore > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate July roster pattern ${patternCode}.`)
      if (!patternBefore) {
        const generated = await r2.generatePatterns(roster, { cycle: cycleCode, from: startDate, to: '2026-07-31', periodKind: 'monthly_slice', patternCode }, { config, evidence: 'shot', evidenceKey: `stage1-r2-pattern-${sitePrefix}-${pattern}` })
        if (generated.status < 200 || generated.status >= 300) throw new ProductError('API_NON_2XX', `R-2 pattern generation returned HTTP ${generated.status} for ${patternCode}.`, { status: generated.status })
      }
      cycleMap.set(`${site}|${pattern}`, { cycle: cycleCode, pattern: patternCode, site })
    }
  }

  for (const employee of map.records) {
    const number = personNumber.get(employee.alias)!
    const expectedPattern = cycleMap.get(`${employee.site}|${employee.patternCode}`)?.pattern
    if (!expectedPattern) throw new HarnessError('CONFIGURATION', `No ${employee.patternCode} cycle for site ${employee.site}.`)
    const prior = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('pattern',rp.code,'validFrom',pa.valid_from::text) ORDER BY pa.valid_from),'[]'::json)::text
      FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE p.master_job_number='${exact(number)}' AND pa.valid_from='${startDate}'::date
    `, `assignment-before-${employee.alias}`)) as Array<{ pattern: string; validFrom: string }>
    if (!prior.length) {
      const assigned = await r5.assign(roster, { person: number, validFrom: startDate, pattern: expectedPattern }, { config })
      if (assigned.status < 200 || assigned.status >= 300) throw new ProductError('API_NON_2XX', `R-5 assignment returned HTTP ${assigned.status} for ${employee.alias}.`, { status: assigned.status })
    } else if (prior.length !== 1 || prior[0]!.pattern !== expectedPattern) {
      throw new HarnessError('DATABASE_GUARD', `Existing R-5 assignment differs for ${employee.alias}; refusing to replace it.`)
    }
    rosterResults.push({ alias: employee.alias, pattern: expectedPattern, basePattern: employee.patternCode, site: employee.site, validFrom: startDate })
  }

  const finalReadback = JSON.parse(query(`
    SELECT json_build_object(
      'database',current_database(),
      'people',(SELECT count(*) FROM person p WHERE p.master_job_number IN (${people.map((person) => `'${exact(person.jobNumber)}'`).join(',')})),
      'contracts',(SELECT count(*) FROM employment_contract ec WHERE ec.person_id IN (SELECT id FROM person WHERE master_job_number IN (${people.map((person) => `'${exact(person.jobNumber)}'`).join(',')})) AND ec.effective_from='${startDate}'::date AND ec.status='active'),
      'ssEnrolled',(SELECT count(*) FROM person WHERE master_job_number IN (${people.map((person) => `'${exact(person.jobNumber)}'`).join(',')}) AND ss_enrolled IS TRUE),
      'ssNotEnrolled',(SELECT count(*) FROM person WHERE master_job_number IN (${people.map((person) => `'${exact(person.jobNumber)}'`).join(',')}) AND ss_enrolled IS FALSE),
      'patterns',(SELECT count(*) FROM roster_pattern rp WHERE rp.code IN (${[...cycleMap.values()].map((record) => `'${record.pattern}'`).join(',')}) AND rp.period_start='${startDate}'::date AND rp.period_end='2026-07-31'::date AND rp.retired_at IS NULL),
      'assignments',(SELECT count(*) FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id WHERE p.master_job_number IN (${people.map((person) => `'${exact(person.jobNumber)}'`).join(',')}) AND pa.valid_from='${startDate}'::date)
    )::text
  `, 'final-world-readback')) as Record<string, unknown>
  if (finalReadback.database !== config.expectedDb || Number(finalReadback.people) !== 27 || Number(finalReadback.contracts) !== 27 || Number(finalReadback.patterns) !== cycleMap.size || Number(finalReadback.assignments) !== 27) {
    throw new HarnessError('DATABASE_GUARD', `JPMC contracts/pattern readback differs from the 27-person cohort: ${JSON.stringify(finalReadback)}`)
  }
  const personReadback = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('alias',alias_map.alias,'site',s.name_ar,'attendanceType',ec.attendance_type,
      'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,'hireDate',p.hire_date::text,'ssEnrolled',p.ss_enrolled,
      'registeredWage',coalesce(p.ss_registered_wage::text,'0'),'pattern',rp.code,'patternStart',pa.valid_from::text)
      ORDER BY alias_map.alias),'[]'::json)::text
    FROM (VALUES ${map.records.map((employee) => `('${employee.alias}','${exact(personNumber.get(employee.alias)!)}')`).join(',')}) AS alias_map(alias,job_number)
    JOIN person p ON p.master_job_number=alias_map.job_number
    JOIN employment_contract ec ON ec.person_id=p.id AND ec.effective_from='${startDate}'::date AND ec.status='active'
    JOIN site s ON s.id=ec.site_id
    LEFT JOIN pattern_assignment pa ON pa.person_id=p.id AND pa.valid_from='${startDate}'::date
    LEFT JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
  `, 'final-person-contract-ss-pattern-readback')) as Array<Record<string, unknown>>
  for (const row of personReadback) delete row.job_number
  const ssCounts = { enrolled: contractResults.filter((row) => row.ssEnrolled === true).length, notEnrolled: contractResults.filter((row) => row.ssEnrolled === false).length }
  save('stage1-payroll-setup-readback.json', {
    database: config.expectedDb, contractActor: 'qa-jpmc-contract-hr / الموارد البشرية', rosterActor: 'U-140 / project manager',
    conventions: {
      contractStart: startDate, monthlyRate: 'SALARY C in JOD/month', dailyRate: 'E-3 JOD/day = 14; C=290 is not the daily rate',
      ssEnrollment: 'CONVENTION: enroll only BK > 0; registered wage = BK ÷ 0.075; blank/0 means unenrolled',
      shift: { code: 'day-8h', uiName: shift[0]!.name, start: '06:00', end: '14:00', handover: null, break: 'none' },
      cyclesAndPatterns: [...cycleMap.entries()].map(([key, value]) => ({ key, ...value, workdays: workDays[key.split('|')[1]!] })),
      leave: 'LEAVE-J05 owner ruling: 72 annual-leave hours were not entered.',
    },
    finalReadback, ssCounts, contractResults, allPersonReadback: personReadback, rosterAssignments: rosterResults,
  })
  process.stdout.write(`PASS JPMC E-3/E-2/R-1/R-2/R-5 setup ${JSON.stringify({ ...finalReadback, ssCounts, cycles: cycleMap.size })}\n`)
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
