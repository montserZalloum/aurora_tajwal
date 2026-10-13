import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { r1, r2, r5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type PersonInput = { alias: string; name_ar: string; category: string; source_row: number }
type RegisteredPerson = { alias: string; personId: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO R-1/R-2/R-5 setup requires the guarded working DB and 3560/4733 stack.')
}

const runDir = config.runDir
const people = (JSON.parse(readFileSync(path.join(runDir, 'data/people.json'), 'utf8')) as { people: PersonInput[] }).people
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const personByAlias = new Map(registered.map((person) => [person.alias, person]))
const shifts = [
  { code: 'AMCO-DAY-8', name: 'AMCO Day 8 Hours', start: '09:00', end: '17:00', pattern: 'AMCO-DAY-2026-07' },
  { code: 'AMCO-NIGHT-8', name: 'AMCO Night 8 Hours', start: '21:00', end: '05:00', pattern: 'AMCO-NIGHT-2026-07' },
] as const
const shiftCodeByAlias = JSON.parse(readFileSync(path.resolve(runDir, '../../punches/manifest.json'), 'utf8')) as {
  shift_code_by_alias: Record<string, 'day' | 'night'>
}
const cycleCodes = { day: 'AMCO-WEEK-DAY', night: 'AMCO-WEEK-NIGHT' } as const
const patternCodes = { day: shifts[0].pattern, night: shifts[1].pattern } as const
const siteCode = 'AMCO-HK-SITE'
const siteName = 'AMCO H.K. Housekeeping'

const holidayRowsRaw = readonlyQuery(`
  SELECT json_build_object(
           'calendar_count', (SELECT count(*) FROM holiday_calendar WHERE year = 2026),
           'holidays_in_july', COALESCE((
             SELECT json_agg(json_build_object(
                      'date', h.date::text,
                      'name_ar', h.name_ar,
                      'archived', h.archived_at IS NOT NULL
                    ) ORDER BY h.date)
               FROM holiday_calendar hc
               JOIN holiday h ON h.calendar_id = hc.id
              WHERE hc.year = 2026
                AND h.date >= DATE '2026-07-01' AND h.date < DATE '2026-08-01'
           ), '[]'::json)
         )
`, { name: 'amco-july-2026-holiday-calendar-readback', config }).result.trim()
const holidayRaw = JSON.parse(holidayRowsRaw) as { calendar_count: number; holidays_in_july: Array<Record<string, unknown>> }
const holidayCheck = { calendarRows2026: Number(holidayRaw.calendar_count), holidaysInJuly: holidayRaw.holidays_in_july.filter((row) => row.archived === false) }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/holiday-check-july-2026.json'), `${JSON.stringify(holidayCheck, null, 2)}\n`, { mode: 0o600 })

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const shiftResults: string[] = []
const cycleResults: string[] = []
const assignmentResults: string[] = []
try {
  const page = await loginAs(context, 'U-140', config)

  for (const shift of shifts) {
    const existingRaw = readonlyQuery(`
      SELECT json_build_object('code', st.code, 'name', st.name_ar, 'start', st.window_start::text,
        'end', st.window_end::text, 'handover', st.handover_moment::text, 'site', s.code)
        FROM shift_type st LEFT JOIN site s ON s.id = st.site_id
       WHERE st.code = '${shift.code}' AND s.code = '${siteCode}' AND st.retired_at IS NULL
       ORDER BY st.created_at DESC LIMIT 1
    `, { name: `amco-existing-shift-${shift.code}`, config }).result.trim()
    if (existingRaw) {
      const existing = JSON.parse(existingRaw) as { start: string; end: string; handover: string | null; site: string }
      if (existing.start.slice(0, 5) !== shift.start || existing.end.slice(0, 5) !== shift.end || existing.handover !== null || existing.site !== siteCode) {
        throw new Error(`Existing ${shift.code} does not match the selected AMCO shift convention.`)
      }
      continue
    }
    const result = await r1.createShiftType(page, {
      code: shift.code, name: shift.name, start: shift.start, end: shift.end, site: siteName,
    }, { config })
    if (result.status < 200 || result.status >= 300) throw new Error(`R-1 create shift returned HTTP ${result.status} for ${shift.code}.`)
    shiftResults.push(shift.code)
  }

  for (const kind of ['day', 'night'] as const) {
    const shift = shifts[kind === 'day' ? 0 : 1]
    const code = cycleCodes[kind]
    const existingRaw = readonlyQuery(`
      SELECT json_build_object('id', id, 'length', cycle_length_days, 'anchor', anchor_date::text,
        'scope_site', scope_site_id, 'sequence', shift_sequence::text)
        FROM cycle_definition
       WHERE code = '${code}' AND scope_site_id = (SELECT id FROM site WHERE code = '${siteCode}')
         AND scope_department_id IS NULL AND retired_at IS NULL
       ORDER BY created_at DESC LIMIT 1
    `, { name: `amco-existing-cycle-${code}`, config }).result.trim()
    if (!existingRaw) {
      const result = await r2.createCycle(page, {
        code,
        name: kind === 'day' ? 'AMCO Saturday to Thursday Day, Friday Rest' : 'AMCO Saturday to Thursday Night, Friday Rest',
        site: siteName,
        lengthDays: 7,
        anchorDate: '2026-06-27',
        segments: [{ shift: shift.code, days: 6 }, { shift: '', days: 1 }],
      }, { config })
      if (result.status < 200 || result.status >= 300) throw new Error(`R-2 create cycle returned HTTP ${result.status} for ${code}.`)
      cycleResults.push(code)
    } else {
      const existing = JSON.parse(existingRaw) as { length: number; anchor: string; scope_site: string }
      if (existing.length !== 7 || existing.anchor !== '2026-06-27') throw new Error(`Existing ${code} does not match the weekly AMCO convention.`)
    }

    const patternCount = Number(readonlyQuery(
      `SELECT count(*) FROM roster_pattern WHERE code='${shift.pattern}' AND period_start=DATE '2026-07-01' AND period_end=DATE '2026-07-31' AND retired_at IS NULL`,
      { name: `amco-pattern-exists-${shift.pattern}`, config },
    ).result.trim())
    if (!patternCount) {
      const result = await r2.generatePatterns(page, {
        cycle: code, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', patternCode: shift.pattern,
      }, { config })
      if (result.status < 200 || result.status >= 300) throw new Error(`R-2 pattern generation returned HTTP ${result.status} for ${shift.pattern}.`)
    }
  }

  for (const person of people) {
    const registeredPerson = personByAlias.get(person.alias)
    const sourceKind = shiftCodeByAlias.shift_code_by_alias[person.alias]
    if (!registeredPerson || !sourceKind) throw new Error(`Missing registered person or shift kind for ${person.alias}.`)
    const pattern = patternCodes[sourceKind]
    const storedCyclePattern = cycleCodes[sourceKind]
    const existing = readonlyQuery(`
      SELECT rp.code
        FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id = pa.roster_pattern_id
       WHERE pa.person_id = '${registeredPerson.personId}' AND pa.valid_from = DATE '2026-07-01'
       ORDER BY pa.created_at DESC LIMIT 1
    `, { name: `amco-assignment-exists-${person.alias}`, config }).result.trim()
    if (existing) {
      if (existing !== storedCyclePattern) throw new Error(`Existing July R-5 pattern for ${person.alias} is ${existing}, expected ${storedCyclePattern}.`)
      continue
    }
    const result = await r5.assign(page, {
      person: registeredPerson.jobNumber,
      validFrom: '2026-07-01',
      pattern,
    }, { config })
    if (result.status < 200 || result.status >= 300) throw new Error(`R-5 assign returned HTTP ${result.status} for ${person.alias}.`)
    assignmentResults.push(person.alias)
    process.stdout.write(`R-5 assigned ${person.alias} (${assignmentResults.length}/51)\n`)
  }

  await r5.readAssignments(page, { config, evidence: 'shot', evidenceKey: 'stage2-r5-roster-assignments' })
} finally {
  await closeContext(context)
  await browser.close()
}

const ids = people.map((person) => `'${personByAlias.get(person.alias)!.personId}'`).join(',')
const assignmentRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
           'person_id', pa.person_id,
           'assignment_id', pa.id,
           'contract_id', pa.employment_contract_id,
           'department_code', d.code,
           'pattern_code', rp.code,
           'valid_from', pa.valid_from::text,
           'valid_to', pa.valid_to::text
         ) ORDER BY pa.person_id), '[]'::json)
    FROM pattern_assignment pa
    JOIN roster_pattern rp ON rp.id = pa.roster_pattern_id
    JOIN department d ON d.id = pa.department_id
   WHERE pa.person_id IN (${ids})
     AND pa.valid_from = DATE '2026-07-01'
`, { name: 'amco-r5-assignment-stage2-readback', config }).result.trim()
const assignments = JSON.parse(assignmentRaw) as Array<Record<string, unknown>>
const byPerson = new Map(assignments.map((row) => [String(row.person_id), row]))
let dayCount = 0
let nightCount = 0
for (const person of people) {
  const registeredPerson = personByAlias.get(person.alias)!
  const expectedPattern = cycleCodes[shiftCodeByAlias.shift_code_by_alias[person.alias]]
  const row = byPerson.get(registeredPerson.personId)
  if (!row || row.pattern_code !== expectedPattern || row.valid_from !== '2026-07-01' || row.valid_to !== null) {
    throw new Error(`R-5 SQL read-back mismatch for ${person.alias}: ${JSON.stringify(row ?? null)}`)
  }
  if (expectedPattern === cycleCodes.day) dayCount += 1
  else nightCount += 1
  row.alias = person.alias
}
if (assignments.length !== 51 || dayCount !== 43 || nightCount !== 8) {
  throw new Error(`R-5 pattern counts differ from the selected AMCO cohort: ${dayCount} day / ${nightCount} night / ${assignments.length} total.`)
}

const patternReadbackRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
           'pattern_code', x.pattern_code,
           'cycle_code', x.cycle_code,
           'period_start', x.period_start,
           'period_end', x.period_end,
           'work_days', x.work_days,
           'rest_days', x.rest_days,
           'shift_codes', x.shift_codes
         ) ORDER BY x.pattern_code), '[]'::json)
    FROM (
      SELECT rp.code AS pattern_code, cd.code AS cycle_code,
             rp.period_start::text AS period_start, rp.period_end::text AS period_end,
             count(*) FILTER (WHERE pd.day_kind='work') AS work_days,
             count(*) FILTER (WHERE pd.day_kind='rest') AS rest_days,
             COALESCE(json_agg(DISTINCT st.code) FILTER (WHERE st.code IS NOT NULL), '[]'::json) AS shift_codes
        FROM roster_pattern rp
        JOIN cycle_definition cd ON cd.id = rp.generated_from_cycle_id
        JOIN pattern_day pd ON pd.roster_pattern_id = rp.id
        LEFT JOIN shift_type st ON st.id = pd.shift_type_id
       WHERE rp.code IN ('AMCO-DAY-2026-07','AMCO-NIGHT-2026-07')
         AND rp.period_start = DATE '2026-07-01' AND rp.period_end = DATE '2026-07-31'
       GROUP BY rp.code, cd.code, rp.period_start, rp.period_end
    ) x
`, { name: 'amco-r2-pattern-stage2-readback', config }).result.trim()
const patterns = JSON.parse(patternReadbackRaw) as Array<Record<string, unknown>>
if (patterns.length !== 2) throw new Error(`R-2 read-back returned ${patterns.length}/2 July patterns.`)
for (const pattern of patterns) {
  const expectedShift = pattern.pattern_code === shifts[0].pattern ? shifts[0].code : shifts[1].code
  if (pattern.period_start !== '2026-07-01' || pattern.period_end !== '2026-07-31'
    || Number(pattern.work_days) !== 26 || Number(pattern.rest_days) !== 5
    || !Array.isArray(pattern.shift_codes) || pattern.shift_codes.length !== 1 || pattern.shift_codes[0] !== expectedShift) {
    throw new Error(`R-2 July pattern does not match the 6-work/1-rest AMCO cycle: ${JSON.stringify(pattern)}`)
  }
}

const outPath = path.join(runDir, 'data/roster.json')
writeFileSync(outPath, `${JSON.stringify({ site: siteCode, holidayCheck, shifts: shifts.map(({ code, start, end }) => ({ code, start, end })), cycles: Object.values(cycleCodes), patterns, assignments, counts: { day: dayCount, night: nightCount, total: assignments.length }, created: { shifts: shiftResults, cycles: cycleResults, assignments: assignmentResults.length } }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS R-1/R-2/R-5 ${JSON.stringify({ shiftsCreated: shiftResults.length, cyclesCreated: cycleResults.length, assignmentsCreated: assignmentResults.length, day: dayCount, night: nightCount, holidayCheck, patterns })}\n`)
