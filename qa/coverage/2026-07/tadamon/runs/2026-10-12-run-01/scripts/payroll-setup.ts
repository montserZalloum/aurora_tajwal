import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a13, e2, e3, r1, r2, r5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_tadamon_202607' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon payroll setup requires the guarded working database and dedicated stack ports.')
}
const startDate = '2026-07-01'
const siteName = 'تضامن'
const departmentName = 'تضامن'
const actorLogin = 'qa-tadamon-contract-hr'
const map = JSON.parse(readFileSync(path.join(config.runDir, 'data/tadamon-input-map.json'), 'utf8')) as {
  records: Array<{ alias: string; sourceEmployeeNumber: string; jobTitle: string; patternCode: 'T' | 'TT' | 'BB'; monthlySalaryJod: string; registeredWageJod: string | null; paymentChannel: 'cash' | 'bank' }>
}
const people = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
if (map.records.length !== 36 || people.length !== 36) throw new HarnessError('CONFIGURATION', 'Expected 36 sanitized Tadamon person mappings.')
const jobNumber = new Map(people.map(person => [person.alias, person.jobNumber]))
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `tadamon-payroll-setup-${name}`, config }).result.trim()
const exact = (value: string) => value.replaceAll("'", "''")
const browser = await launchBrowser(config)
const context = await createContext(browser, { config })
const contexts = [context]
const setupResults: Array<Record<string, unknown>> = []
const rosterResults: Array<Record<string, unknown>> = []
try {
  const seedPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
  process.env.SEED_DEFAULT_PASSWORD = `${seedPassword}-TADAMON`
  const page = await loginAs(context, actorLogin, config)
  const resumeFrom = process.env.TAD_START_ALIAS ?? 'T01'
  const resumeIndex = resumeFrom === 'ROSTER_ONLY' ? map.records.length : map.records.findIndex(employee => employee.alias === resumeFrom)
  if (resumeIndex < 0) throw new HarnessError('CONFIGURATION', `Unknown TAD_START_ALIAS ${resumeFrom}.`)
  for (const [index, employee] of map.records.entries()) {
    if (index < resumeIndex) continue
    const personNumber = jobNumber.get(employee.alias)
    if (!personNumber) throw new HarnessError('CONFIGURATION', `No registered master number for ${employee.alias}.`)
    const personFilter = `p.master_job_number='${exact(personNumber)}'`
    const prior = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',ec.id,'site',s.name_ar,'department',d.name_ar,
        'jobTitle',jt.name_ar,'attendanceType',ec.attendance_type,'payRate',ec.pay_rate::text,
        'payRateKind',ec.pay_rate_kind,'effectiveFrom',ec.effective_from::text,'isPrimary',ec.is_primary)), '[]'::json)::text
      FROM employment_contract ec JOIN person p ON p.id=ec.person_id
      LEFT JOIN site s ON s.id=ec.site_id LEFT JOIN department d ON d.id=ec.department_id
      LEFT JOIN job_title jt ON jt.id=ec.job_title_id WHERE ${personFilter}
        AND ec.effective_from='${startDate}'::date AND ec.status='active'
    `, `contract-before-${employee.alias}`)) as Array<Record<string, unknown>>
    let contract = prior[0]
    if (!contract) {
      const created = await e3.createContract(page, {
        person: personNumber,
        site: siteName,
        department: departmentName,
        jobTitle: employee.jobTitle,
        attendanceType: 'شهري',
        payRate: employee.monthlySalaryJod,
        effectiveFrom: startDate,
        isPrimary: true,
      }, index === 0 ? { config, evidence: 'shot', evidenceKey: 'tadamon-first-contract-e3' } : { config })
      if (created.status < 200 || created.status >= 300) throw new HarnessError('API_NON_2XX', `E-3 did not create the Tadamon contract for ${employee.alias}.`)
      const after = JSON.parse(query(`
        SELECT coalesce(json_agg(json_build_object('id',ec.id,'site',s.name_ar,'department',d.name_ar,
          'jobTitle',jt.name_ar,'attendanceType',ec.attendance_type,'payRate',ec.pay_rate::text,
          'payRateKind',ec.pay_rate_kind,'effectiveFrom',ec.effective_from::text,'isPrimary',ec.is_primary)), '[]'::json)::text
        FROM employment_contract ec JOIN person p ON p.id=ec.person_id
        LEFT JOIN site s ON s.id=ec.site_id LEFT JOIN department d ON d.id=ec.department_id
        LEFT JOIN job_title jt ON jt.id=ec.job_title_id WHERE ${personFilter}
          AND ec.effective_from='${startDate}'::date AND ec.status='active'
      `, `contract-after-${employee.alias}`)) as Array<Record<string, unknown>>
      if (after.length !== 1) throw new HarnessError('DATABASE_GUARD', `E-3 contract readback count for ${employee.alias} is ${after.length}.`)
      contract = after[0]
    }
    if (contract.site !== siteName || contract.department !== departmentName || contract.jobTitle !== employee.jobTitle
      || contract.attendanceType !== 'شهري' || Number(contract.payRate) !== Number(employee.monthlySalaryJod)
      || contract.effectiveFrom !== startDate || contract.isPrimary !== true) {
      throw new HarnessError('DATABASE_GUARD', `E-3 contract readback does not match the reviewed input for ${employee.alias}.`)
    }

    const ss = await e2.setSsEnrolment(page, {
      person: personNumber,
      enrolled: employee.registeredWageJod !== null,
      enrolledFrom: startDate,
      registeredWage: employee.registeredWageJod ?? '0',
      reason: employee.registeredWageJod !== null
        ? 'Tadamon July 2026 CONVENTION: use the workbook BJ registered wage; July start is a placeholder pending client confirmation.'
        : 'Tadamon July 2026 CONVENTION K-039: BJ is blank, so do not enroll and set registered wage to zero; July date is a placeholder.',
    }, index === 0 ? { config, evidence: 'shot', evidenceKey: 'tadamon-first-ss-e2' } : { config })
    if (ss.status < 200 || ss.status >= 300) throw new HarnessError('API_NON_2XX', `E-2 SS setup did not save for ${employee.alias}.`)

    let disbursementState: string
    if (employee.paymentChannel === 'bank') {
      disbursementState = 'not configured: client bank lookup and IBAN are missing; E-2 requires both'
    } else {
      const priorProfile = JSON.parse(query(`
        SELECT coalesce(json_agg(json_build_object('channel',dp.channel,'validFrom',dp.valid_from::text)), '[]'::json)::text
        FROM person_disbursement_profile dp JOIN person p ON p.id=dp.person_id
        WHERE p.master_job_number='${exact(personNumber)}' AND dp.valid_from='${startDate}'::date AND dp.valid_to IS NULL
      `, `disbursement-before-${employee.alias}`)) as Array<{ channel: string; validFrom: string }>
      if (priorProfile.length) {
        if (priorProfile.length !== 1 || priorProfile[0]?.channel !== 'cash') throw new HarnessError('DATABASE_GUARD', `E-2 disbursement profile differs for ${employee.alias}.`)
        disbursementState = 'cash (existing readback)'
      } else {
        const disbursement = await e2.setDisbursement(page, { person: personNumber, channel: 'cash', validFrom: startDate }, { config })
        if (disbursement.status < 200 || disbursement.status >= 300) throw new HarnessError('API_NON_2XX', `E-2 disbursement setup did not save for ${employee.alias}.`)
        disbursementState = 'cash'
      }
    }

    setupResults.push({ alias: employee.alias, contractId: contract.id, sourceEmployeeNumber: employee.alias === 'T27' ? '9 (duplicate source; labelled QA number)' : employee.sourceEmployeeNumber, attendanceType: 'شهري (closest E-3 option; pay rule is set separately)', monthlySalaryJod: employee.monthlySalaryJod, ssEnrolled: employee.registeredWageJod !== null, registeredWageJod: employee.registeredWageJod ?? '0', sourceChannel: employee.paymentChannel, disbursementState })
    process.stdout.write(`PASS contract and E-2 inputs ${employee.alias} ${index + 1}/36\n`)
  }

  process.env.SEED_DEFAULT_PASSWORD = seedPassword
  const adminContext = await createContext(browser, { config, userId: 'U-152' })
  contexts.push(adminContext)
  const adminPage = await loginAs(adminContext, 'U-152', config)
  const scopeSpecs = [
    { scopeKind: 'legal_entity' as const },
    { scopeKind: 'site' as const, scopeRef: siteName },
    { scopeKind: 'department' as const, scopeRef: departmentName },
  ]
  for (const scope of scopeSpecs) {
    let whereScope = `ds.scope_kind='${scope.scopeKind}' AND ds.withdrawn_at IS NULL`
    if (scope.scopeKind === 'site') whereScope += ` AND ds.scope_ref=(SELECT id FROM site WHERE name_ar='${exact(siteName)}')`
    if (scope.scopeKind === 'department') whereScope += ` AND ds.scope_ref=(SELECT id FROM department WHERE name_ar='${exact(departmentName)}')`
    const scopeCount = Number(query(`SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='U-140' AND ${whereScope}`, `pm-scope-before-${scope.scopeKind}`))
    if (!scopeCount) {
      const grant = await a13.grantScope(adminPage, {
        login: 'U-140', scopeKind: scope.scopeKind, ...(scope.scopeRef ? { scopeRef: scope.scopeRef } : {}), validFrom: startDate,
        reason: `Tadamon July 2026 roster administration by the project manager role.`,
      }, { config })
      if (grant.status < 200 || grant.status >= 300) throw new HarnessError('API_NON_2XX', `A-13 did not grant ${scope.scopeKind} scope to the roster project manager.`)
    }
  }
  const rosterContext = await createContext(browser, { config, userId: 'U-140' })
  contexts.push(rosterContext)
  const rosterPage = await loginAs(rosterContext, 'U-140', config)

  const priorShift = Number(query(`SELECT count(*) FROM shift_type sh JOIN site s ON s.id=sh.site_id WHERE sh.name_ar='TAD-10H' AND s.name_ar='${exact(siteName)}' AND sh.retired_at IS NULL`, 'shift-before'))
  let shiftCreated = false
  if (!priorShift) {
    const created = await r1.createShiftType(rosterPage, { name: 'TAD-10H', start: '06:00', end: '16:00', handover: null, site: siteName }, { config, evidence: 'shot', evidenceKey: 'tadamon-shift-type-r1' })
    if (created.status < 200 || created.status >= 300) throw new HarnessError('API_NON_2XX', 'R-1 did not create the Tadamon 10-hour shift.')
    shiftCreated = true
  }

  const cycleSpecs = [
    { code: 'TAD-T-CYCLE', name: 'Tadamon T cycle — Sat to Thu', anchorDate: '2026-06-27', segments: [{ shift: 'TAD-10H', days: 6 }, { shift: '', days: 1 }] },
    { code: 'TAD-TT-CYCLE', name: 'Tadamon TT cycle — every day', anchorDate: startDate, segments: [{ shift: 'TAD-10H', days: 7 }] },
    { code: 'TAD-BB-CYCLE', name: 'Tadamon BB cycle — five on, two off', anchorDate: '2026-07-03', segments: [{ shift: 'TAD-10H', days: 5 }, { shift: '', days: 2 }] },
  ] as const
  for (const spec of cycleSpecs) {
    const cycleBefore = Number(query(`SELECT count(*) FROM cycle_definition WHERE code='${spec.code}' AND retired_at IS NULL`, `cycle-before-${spec.code}`))
    if (!cycleBefore) {
      const created = await r2.createCycle(rosterPage, { ...spec, site: siteName, department: departmentName, lengthDays: 7 }, { config, evidence: 'shot', evidenceKey: `tadamon-cycle-${spec.code}` })
      if (created.status < 200 || created.status >= 300) throw new HarnessError('API_NON_2XX', `R-2 did not create cycle ${spec.code}.`)
    }
    const patternCode = `${spec.code}-2026-07`
    const patternBefore = Number(query(`SELECT count(*) FROM roster_pattern WHERE code='${patternCode}' AND period_start='2026-07-01' AND period_end='2026-07-31' AND retired_at IS NULL`, `pattern-before-${spec.code}`))
    if (!patternBefore) {
      const generated = await r2.generatePatterns(rosterPage, { cycle: spec.code, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', patternCode }, { config, evidence: 'shot', evidenceKey: `tadamon-pattern-${spec.code}` })
      if (generated.status < 200 || generated.status >= 300) throw new HarnessError('API_NON_2XX', `R-2 did not generate July pattern ${patternCode}.`)
    }
  }

  const patternByCode: Record<'T' | 'TT' | 'BB', string> = {
    T: 'TAD-T-CYCLE-2026-07',
    TT: 'TAD-TT-CYCLE-2026-07',
    BB: 'TAD-BB-CYCLE-2026-07',
  }
  for (const employee of map.records) {
    const pattern = patternByCode[employee.patternCode]
    const priorAssignment = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('pattern',rp.code,'validFrom',pa.valid_from::text)), '[]'::json)::text
      FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE p.master_job_number='${exact(jobNumber.get(employee.alias)!)}' AND pa.valid_from='${startDate}'::date
    `, `assignment-before-${employee.alias}`)) as Array<{ pattern: string; validFrom: string }>
    if (!priorAssignment.length) {
      const assigned = await r5.assign(rosterPage, { person: jobNumber.get(employee.alias)!, validFrom: startDate, pattern }, { config })
      if (assigned.status < 200 || assigned.status >= 300) throw new HarnessError('API_NON_2XX', `R-5 did not assign the July pattern for ${employee.alias}.`)
    } else if (priorAssignment.length !== 1 || priorAssignment[0]?.pattern !== pattern) {
      throw new HarnessError('DATABASE_GUARD', `R-5 July assignment already differs for ${employee.alias}; refusing to replace it.`)
    }
    rosterResults.push({ alias: employee.alias, pattern, validFrom: startDate })
  }

  const finalCounts = JSON.parse(query(`
    SELECT json_build_object(
      'database',current_database(),
      'people',(SELECT count(*) FROM person p JOIN onboarding_draft od ON od.person_id=p.id JOIN site s ON s.id=od.site_id WHERE s.name_ar='${exact(siteName)}' AND od.status='approved'),
      'contracts',(SELECT count(*) FROM employment_contract ec JOIN site s ON s.id=ec.site_id WHERE s.name_ar='${exact(siteName)}' AND ec.effective_from='${startDate}'::date AND ec.status='active'),
      'assignments',(SELECT count(*) FROM pattern_assignment pa JOIN employment_contract ec ON ec.id=pa.employment_contract_id JOIN site s ON s.id=ec.site_id WHERE s.name_ar='${exact(siteName)}' AND pa.valid_from='${startDate}'::date),
      'patterns',(SELECT count(*) FROM roster_pattern WHERE code IN ('TAD-T-CYCLE-2026-07','TAD-TT-CYCLE-2026-07','TAD-BB-CYCLE-2026-07') AND retired_at IS NULL),
      'shiftTypes',(SELECT count(*) FROM shift_type sh JOIN site s ON s.id=sh.site_id WHERE sh.name_ar='TAD-10H' AND s.name_ar='${exact(siteName)}' AND sh.retired_at IS NULL)
    )::text
  `, 'final-world-counts')) as Record<string, unknown>
  const personReadback = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('alias',m.alias,'jobNumber',m.job_number,'contractCount',m.contract_count,
      'attendanceType',m.attendance_type,'payRate',m.pay_rate,'ssEnrolled',p.ss_enrolled,
      'registeredWage',coalesce(p.ss_registered_wage::text,'0'),'disbursementChannel',dp.channel)
      ORDER BY m.alias),'[]'::json)::text
    FROM (
      SELECT p.id,p.master_job_number AS job_number,
        row_number() OVER (ORDER BY p.master_job_number) AS seq,
        ec.status,ec.attendance_type,ec.pay_rate::text AS pay_rate,
        (SELECT count(*) FROM employment_contract x WHERE x.person_id=p.id AND x.effective_from='${startDate}'::date AND x.status='active') AS contract_count,
        NULL::text AS alias
      FROM person p LEFT JOIN employment_contract ec ON ec.person_id=p.id AND ec.effective_from='${startDate}'::date AND ec.status='active'
      WHERE p.master_job_number IN (${people.map(p => `'${exact(p.jobNumber)}'`).join(',')})
    ) m
    JOIN person p ON p.id=m.id
    LEFT JOIN person_disbursement_profile dp ON dp.person_id=p.id AND dp.valid_from='${startDate}'::date AND dp.valid_to IS NULL
  `, 'final-person-e2-readback')) as Array<Record<string, unknown>>
  const aliasByJob = new Map(people.map(person => [person.jobNumber, person.alias]))
  for (const row of personReadback) row.alias = aliasByJob.get(String(row.jobNumber)) ?? 'UNKNOWN'
  if (Number(finalCounts.people) !== 36 || Number(finalCounts.contracts) !== 36 || Number(finalCounts.assignments) !== 36
    || Number(finalCounts.patterns) !== 3 || Number(finalCounts.shiftTypes) !== 1) {
    throw new HarnessError('DATABASE_GUARD', `World setup readback counts failed: ${JSON.stringify(finalCounts)}`)
  }
  const output = { actor: actorLogin, role: 'الموارد البشرية', scope: 'legal_entity only for initial contracts; site/department HR grants remain available to owning user U-133', conventions: { contractStart: startDate, hireDate: 'client input; left unset', e3AttendanceType: 'شهري (closest E-3 option; actual all_or_prorate rule configured separately)', break: '00:00 implicit in shift span', bankDisbursement: 'not configured pending client bank and IBAN' }, finalCounts, contractsAndE2: setupResults, allPersonReadback: personReadback, shiftCreated, rosterAssignments: rosterResults }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/world-setup-readback.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS Tadamon payroll world ${JSON.stringify(finalCounts)}\n`)
} finally {
  for (const item of contexts.reverse()) await closeContext(item)
  await browser.close()
}
