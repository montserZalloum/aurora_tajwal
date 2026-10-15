import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { r5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Segment = { start: string; end: string }
type StagePerson = { alias: string; contractStart: string; segments: Segment[] }
type Registered = { alias: string; personId: string; jobNumber: string; contractId: string }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const patternCode = 'SHUT-12D'
const patternId = '01M4ZQ2N1SW4BK93BS8ZVQR3MC'
const storedPatternCode = 'SHUT-12D-CYCLE'
const supervisorLogin = 'QA-SHUT0405-PM'
const input = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1b-inputs.json'), 'utf8')) as { checks: { rosterSegments: number }; people: StagePerson[] }
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1b-registered-people-contracts.json'), 'utf8')) as { database: string; peopleAndBaseContracts: Registered[] }
const org = JSON.parse(readFileSync(path.join(config.runDir, 'system/org.json'), 'utf8')) as { database: string; roster: { cycle: { id: string; code: string }; pattern: { id: string; code: string } } }
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823
  || input.people.length !== 41 || input.checks.rosterSegments !== 52
  || registered.database !== database || registered.peopleAndBaseContracts.length !== 41
  || org.database !== database || org.roster.pattern.id !== patternId || org.roster.pattern.code !== patternCode
  || org.roster.cycle.code !== storedPatternCode) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 R-5 requires the guarded stack, all 41 contracts and the exact SHUT-12D pattern.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `shut0405-roster-${key}`, config }).result.trim()
const save = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const addDay = (date: string) => {
  const value = new Date(`${date}T00:00:00.000Z`)
  value.setUTCDate(value.getUTCDate() + 1)
  return value.toISOString().slice(0, 10)
}
const personByAlias = new Map(registered.peopleAndBaseContracts.map((person) => [person.alias, person]))
const registeredIds = registered.peopleAndBaseContracts.map((person) => quote(person.personId)).join(',')
const scopeRaw = query(`SELECT json_build_object('siteId',s.id,'departmentId',d.id)::text FROM site s JOIN department d ON d.site_id=s.id
  WHERE s.name_ar='العطارات — شت داون 2026' AND d.name_ar='Shutdown' AND d.closed_on IS NULL`, 'scope')
if (!scopeRaw) throw new HarnessError('DATABASE', 'R-5 site/department scope is missing.')
const scope = JSON.parse(scopeRaw) as { siteId: string; departmentId: string }
const cyclePatternRows = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'code',code) ORDER BY created_at),'[]'::json)::text
  FROM roster_pattern WHERE generated_from_cycle_id=${quote(org.roster.cycle.id)} AND period_kind='cycle'
    AND code=${quote(storedPatternCode)} AND scope_site_id=${quote(scope.siteId)} AND scope_department_id=${quote(scope.departmentId)}
    AND retired_at IS NULL`, 'continuous-pattern')) as Array<{ id: string; code: string }>
if (cyclePatternRows.length > 1 || cyclePatternRows.some((row) => row.code !== storedPatternCode)) {
  throw new HarnessError('DATABASE', `R-5 continuous cycle pattern is not unique/correct: ${JSON.stringify(cyclePatternRows)}.`)
}
let storedPatternId: string | null = cyclePatternRows[0]?.id ?? null
const beforeCount = Number(query(`SELECT count(*) FROM pattern_assignment pa WHERE pa.person_id IN (${registeredIds})`, 'before-count'))
if (beforeCount > 52) throw new HarnessError('DATABASE', `R-5 found ${beforeCount} SHUT0405 assignments before creating the expected 52 source segments.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: supervisorLogin })
const assignments: Array<Record<string, unknown>> = []
try {
  const supervisor = await loginAs(context, supervisorLogin, config)
  for (const [index, source] of input.people.entries()) {
    const person = personByAlias.get(source.alias)
    if (!person?.personId || !person.jobNumber || !person.contractId) throw new HarnessError('CONFIGURATION', `R-5 identity/contract mapping is missing for ${source.alias}.`)
    for (const [segmentIndex, segment] of source.segments.entries()) {
      const validToExclusive = addDay(segment.end)
      const beforeRaw = query(`SELECT coalesce(json_agg(json_build_object('id',pa.id,'personId',pa.person_id,'contractId',pa.employment_contract_id,
        'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,'patternId',pa.roster_pattern_id,'patternCode',rp.code)
        ORDER BY pa.created_at),'[]'::json)::text FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
        WHERE pa.person_id=${quote(person.personId)} AND pa.employment_contract_id=${quote(person.contractId)} AND pa.valid_from=DATE '${segment.start}'`,
      `${source.alias}-${segmentIndex}-before`)
      let rows = JSON.parse(beforeRaw) as Array<{ id: string; personId: string; contractId: string; validFrom: string; validTo: string | null; patternId: string; patternCode: string }>
      if (rows.length > 1) throw new HarnessError('DATABASE', `R-5 has duplicate assignments at ${source.alias}/${segment.start}: ${JSON.stringify(rows)}.`)
      if (!rows.length) {
        const created = await r5.assign(supervisor, {
          person: person.jobNumber, contract: person.contractId, validFrom: segment.start, pattern: patternCode, patternId,
        }, { config, ...(assignments.length === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-assignment-r5' } : {}) })
        if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-5 assign failed for ${source.alias} ${segment.start}: HTTP ${created.status}.`, { status: created.status, payload: created.json })
        const savedRaw = query(`SELECT coalesce(json_agg(json_build_object('id',pa.id,'personId',pa.person_id,'contractId',pa.employment_contract_id,
          'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,'patternId',pa.roster_pattern_id,'patternCode',rp.code)
          ORDER BY pa.created_at),'[]'::json)::text FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
          WHERE pa.person_id=${quote(person.personId)} AND pa.employment_contract_id=${quote(person.contractId)} AND pa.valid_from=DATE '${segment.start}'`,
        `${source.alias}-${segmentIndex}-created`)
        rows = JSON.parse(savedRaw) as typeof rows
        if (rows.length !== 1) throw new HarnessError('DATABASE', `R-5 create readback did not return one segment for ${source.alias}/${segment.start}.`)
      }
      const row = rows[0]!
      if (row.personId !== person.personId || row.contractId !== person.contractId || row.validFrom !== segment.start
        || row.patternCode !== storedPatternCode || (storedPatternId !== null && row.patternId !== storedPatternId)) {
        throw new HarnessError('DATABASE', `R-5 assignment identity/pattern differs for ${source.alias}/${segment.start}: ${JSON.stringify(row)}.`)
      }
      storedPatternId ??= row.patternId
      if (row.patternId !== storedPatternId) throw new HarnessError('DATABASE', `R-5 assignment for ${source.alias}/${segment.start} did not resolve to the shared continuous cycle pattern.`)
      if (row.validTo === null) {
        const closed = await r5.closeAssignment(supervisor, {
          person: person.jobNumber, contractId: person.contractId, pattern: storedPatternCode, validFrom: segment.start, date: validToExclusive,
        }, { config, ...(assignments.length === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-assignment-r5-closed' } : {}) })
        if (closed.status < 200 || closed.status >= 300) throw new ProductError('API_NON_2XX', `R-5 close failed for ${source.alias}/${segment.start}: HTTP ${closed.status}.`, { status: closed.status, payload: closed.json })
      } else if (row.validTo !== validToExclusive) {
        throw new HarnessError('DATABASE', `R-5 existing assignment end differs from source segment for ${source.alias}/${segment.start}: expected ${validToExclusive}, got ${row.validTo}.`)
      }
      const afterRaw = query(`SELECT json_build_object('id',pa.id,'personId',pa.person_id,'contractId',pa.employment_contract_id,
        'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,'patternId',pa.roster_pattern_id,'patternCode',rp.code)::text
        FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
        WHERE pa.person_id=${quote(person.personId)} AND pa.employment_contract_id=${quote(person.contractId)} AND pa.valid_from=DATE '${segment.start}'`,
      `${source.alias}-${segmentIndex}-after`)
      const after = JSON.parse(afterRaw) as { id: string; personId: string; contractId: string; validFrom: string; validTo: string | null; patternId: string; patternCode: string }
      if (after.validTo !== validToExclusive) throw new HarnessError('DATABASE', `R-5 final boundary differs for ${source.alias}/${segment.start}: ${JSON.stringify(after)}.`)
      assignments.push({ alias: source.alias, contractId: person.contractId, assignmentId: after.id, patternCode, patternId, start: segment.start, endInclusive: segment.end, validToExclusive })
      process.stdout.write(`PASS SHUT0405 R-5 ${source.alias} segment ${assignments.length}/52\n`)
    }
  }
  const rows = await r5.readAssignments(supervisor, { config, evidence: 'shot', evidenceKey: 'stage1b-roster-ui-readback' })
  save('stage1b-r5-ui-readback.json', { database, actor: `${supervisorLogin} / site supervisor scoped to Shutdown`, visibleRows: rows.length, assignments: rows })
} finally {
  await closeContext(context)
  await browser.close()
}

if (assignments.length !== 52) throw new HarnessError('DATABASE', `R-5 created/read ${assignments.length} source segments, expected 52.`)
const assignmentReadback = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',pa.id,'personId',pa.person_id,'contractId',pa.employment_contract_id,
  'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,'patternId',pa.roster_pattern_id,'patternCode',rp.code)
  ORDER BY p.master_job_number,pa.valid_from,pa.id),'[]'::json)::text FROM pattern_assignment pa
  JOIN person p ON p.id=pa.person_id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
  WHERE pa.person_id IN (${registeredIds}) AND pa.roster_pattern_id=${quote(storedPatternId ?? '')}`, 'final-assignments')) as Array<Record<string, unknown>>
if (!storedPatternId || assignmentReadback.length !== 52 || assignmentReadback.some((row) => row.patternCode !== storedPatternCode || row.patternId !== storedPatternId)) {
  throw new HarnessError('DATABASE', `R-5 source segment readback differs: expected 52 SHUT-12D assignments; got ${assignmentReadback.length}.`)
}

const sampleAliases = ['S001', 'S014', 'S237']
const dailyRows: Record<string, Array<Record<string, unknown>>> = {}
for (const alias of sampleAliases) {
  const person = personByAlias.get(alias)
  if (!person) throw new HarnessError('CONFIGURATION', `R-5 sample alias ${alias} is not registered.`)
  const result = query(`SELECT coalesce(json_agg(json_build_object('date',d::date::text,
      'dayClass',CASE WHEN a.id IS NULL THEN 'unassigned' ELSE pd.day_kind END,
      'requiredHours',CASE WHEN a.id IS NULL THEN 0 ELSE coalesce(pd.seconds,0)::numeric/3600 END,
      'assignmentId',a.id,'assignmentValidFrom',a.valid_from::text,'assignmentValidToExclusive',a.valid_to::text)
      ORDER BY d),'[]'::json)::text
    FROM generate_series(DATE '2026-04-13',DATE '2026-05-17',INTERVAL '1 day') d
    LEFT JOIN pattern_assignment a ON a.person_id=${quote(person.personId)} AND a.valid_from<=d::date AND (a.valid_to IS NULL OR d::date<a.valid_to)
    LEFT JOIN pattern_day pd ON pd.roster_pattern_id=a.roster_pattern_id AND pd.date=d::date`, `sample-${alias}`)
  dailyRows[alias] = JSON.parse(result) as Array<Record<string, unknown>>
  if (dailyRows[alias]!.length !== 35 || dailyRows[alias]!.some((row) => row.dayClass === 'work' && Number(row.requiredHours) !== 12)) {
    throw new HarnessError('DATABASE', `R-5 day-class/hour projection is incomplete for ${alias}.`)
  }
}
save('stage1b-roster-readback.json', {
  database, actor: `${supervisorLogin} / entity-scoped project manager (R-5 write owner)`, scope,
  pattern: { selectedCode: patternCode, selectedId: patternId, persistedCycleCode: storedPatternCode, persistedCycleId: storedPatternId },
  sourceSegmentCount: assignments.length, assignments: assignmentReadback, sampleDailyClassAndHours: dailyRows,
  boundaryConvention: 'The input segments end on the listed inclusive date; R-5 valid_to stores the first date not assigned, one day later.',
})
process.stdout.write(`PASS SHUT0405 R-5 ${JSON.stringify({ sourceSegments: assignments.length, uiVisibleRows: 'see data/stage1b-r5-ui-readback.json', samples: sampleAliases })}\n`)
