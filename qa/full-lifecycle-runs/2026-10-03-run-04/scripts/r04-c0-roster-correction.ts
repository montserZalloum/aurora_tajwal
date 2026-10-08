import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { r1, r2, r5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const baseConfig = loadConfig()
if (baseConfig.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('C0 roster correction refuses a non-R04 database.')
const authConfig = baseConfig
const evidenceConfig = { ...baseConfig, runDir }
const identityLinks = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04/e7-identity-links.json', 'utf8')) as Array<{ alias: string; jobNumber: string }>
const jobNumber = (alias: string) => { const link = identityLinks.find(row => row.alias === alias); if (!link) throw new Error('Private R04 alias map has no entry for ' + alias); return link.jobNumber }
const siteName = 'QA Phosphate R04 Site'
const departmentName = 'QA Phosphate R04 Operations'
const edgeNightCode = 'QA-R04-12NE'

const cycles = [
  {
    alias: 'QA-E01', oldPattern: 'QA-R04-A2', code: 'QA-R04-C0-A2', name: 'QA-R04-C0-A2 source phase',
    lengthDays: 14, anchorDate: '2026-01-04', firstCorrectDate: '2026-07-05', patternCode: 'QA-R04-C0-A2-2026-07',
    segments: [{ shift: edgeNightCode, days: 7 }, { shift: '', days: 7 }],
  },
  {
    alias: 'QA-E02', oldPattern: 'QA-R04-B4', code: 'QA-R04-C0-B4', name: 'QA-R04-C0-B4 source phase',
    lengthDays: 28, anchorDate: '2026-01-04', firstCorrectDate: '2026-07-05', patternCode: 'QA-R04-C0-B4-2026-07',
    segments: [{ shift: '', days: 7 }, { shift: 'QA-R04-12D', days: 7 }, { shift: '', days: 7 }, { shift: edgeNightCode, days: 7 }],
  },
  {
    alias: 'QA-E03', oldPattern: 'QA-R04-A1', code: 'QA-R04-C0-A1', name: 'QA-R04-C0-A1 source phase',
    lengthDays: 14, anchorDate: '2026-01-04', firstCorrectDate: '2026-07-06', patternCode: 'QA-R04-C0-A1-2026-07',
    segments: [{ shift: 'QA-R04-12D', days: 7 }, { shift: '', days: 7 }],
  },
] as const

function select(sql: string, name: string) {
  return readonlyQuery(sql, { name, config: evidenceConfig }).result.trim()
}
function count(sql: string, name: string) { return Number(select(sql, name)) }
function assignedPattern(alias: string, date: string, name: string) {
  return select(`SELECT rp.code FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE p.name_ar LIKE '%${alias}' AND pa.valid_from <= '${date}'::date AND (pa.valid_to IS NULL OR '${date}'::date < pa.valid_to) ORDER BY pa.valid_from DESC LIMIT 1`, name)
}
function record(value: unknown) {
  const out = value as { status?: unknown; url?: unknown }
  return { status: typeof out?.status === 'number' ? out.status : 'completed', endpoint: typeof out?.url === 'string' ? new URL(out.url).pathname : undefined }
}

const output: Record<string, unknown> = {
  database: baseConfig.expectedDb,
  period: '2026-07',
  source: 'Phosphate_Salary_7_2026.xlsx / Roster, pseudonymised 403-day extract',
  classification: 'setup/harness: earlier R-2 entries were 31-day July slices anchored 2026-07-01 instead of the source cycle phase',
  businessWrites: 'Playwright @tajwal/e2e/actions only',
  authRecovery: 'first attempt classified harness/environment: invited actor auth file was absent from private auth cache; retried through loginAs using the private invitation password file',
  shiftType: null,
  cycles: [],
  generatedPatterns: [],
  assignmentCorrections: [],
}

const browser = await launchBrowser(baseConfig)
const context = await createContext(browser, { config: authConfig, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', authConfig)
  const shiftExists = count(`SELECT count(*)::text FROM shift_type WHERE code='${edgeNightCode}' AND retired_at IS NULL`, 'c0-edge-night-precheck')
  if (!shiftExists) {
    const created = await r1.createShiftType(page, {
      code: edgeNightCode, name: 'QA-R04 12h night whole-transfer', start: '17:30', end: '05:30', handover: '17:30', site: siteName,
    }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'C0-r1-edge-night' })
    if (created.status < 200 || created.status >= 300) throw new Error(`R-1 failed to create ${edgeNightCode}`)
    output.shiftType = { action: 'r1.createShiftType', code: edgeNightCode, handover: '17:30 (edge; QA-derived to match full 12h source roster days)' }
  } else {
    const row = JSON.parse(select(`SELECT json_build_object('start',window_start::text,'end',window_end::text,'handover',handover_moment::text,'site',(SELECT code FROM site WHERE id=shift_type.site_id))::text FROM shift_type WHERE code='${edgeNightCode}' AND retired_at IS NULL`, 'c0-edge-night-readback')) as { start: string; end: string; handover: string; site: string }
    if (row.start.slice(0, 5) !== '17:30' || row.end.slice(0, 5) !== '05:30' || row.handover?.slice(0, 5) !== '17:30' || row.site !== 'QA-PHX-R04-S1') throw new Error(`${edgeNightCode} exists with unexpected setup; refusing to overwrite.`)
    output.shiftType = { action: 'existing UI setup verified read-only', code: edgeNightCode, handover: '17:30 (edge)' }
  }

  let cycleRows = await r2.listCycles(page, { config: evidenceConfig })
  for (const cycle of cycles) {
    const existing = cycleRows.find(row => row.code === cycle.code)
    if (!existing) {
      const result = await r2.createCycle(page, {
        code: cycle.code, name: cycle.name, site: siteName, department: departmentName,
        lengthDays: cycle.lengthDays, anchorDate: cycle.anchorDate, segments: [...cycle.segments],
      }, { config: evidenceConfig, evidence: 'shot', evidenceKey: `C0-r2-cycle-${cycle.alias}` })
      if (result.status < 200 || result.status >= 300) throw new Error(`R-2 failed to create ${cycle.code}`)
      cycleRows = await r2.listCycles(page, { config: evidenceConfig })
      ;(output.cycles as unknown[]).push({ alias: cycle.alias, code: cycle.code, lengthDays: cycle.lengthDays, anchorDate: cycle.anchorDate, boundaryDay: null, transitionRule: 'split_at_handover', action: 'r2.createCycle', status: result.status })
    } else {
      const row = JSON.parse(select(`SELECT json_build_object('length',cycle_length_days,'anchor',anchor_date::text,'rule',transition_day_rule,'segments',(SELECT COALESCE(json_agg(json_build_object('days',(j.value->>'days')::integer,'shift',st.code) ORDER BY j.ordinality),'[]'::json) FROM jsonb_array_elements(shift_sequence) WITH ORDINALITY j(value,ordinality) LEFT JOIN shift_type st ON st.id=j.value->>'shift_type_id'))::text FROM cycle_definition WHERE code='${cycle.code}' AND retired_at IS NULL`, `c0-existing-cycle-${cycle.alias}`)) as { length: number; anchor: string; rule: string; segments: Array<{ days: number; shift: string | null }> }
      if (row.length !== cycle.lengthDays || row.anchor !== cycle.anchorDate || row.rule !== 'split_at_handover') throw new Error(`Existing ${cycle.code} does not match the approved source cycle; refusing to reuse.`)
      ;(output.cycles as unknown[]).push({ alias: cycle.alias, code: cycle.code, lengthDays: row.length, anchorDate: row.anchor, boundaryDay: null, transitionRule: row.rule, action: 'existing R-2 cycle verified read-only' })
    }

    const patternExists = count(`SELECT count(*)::text FROM roster_pattern WHERE code='${cycle.patternCode}' AND period_start='2026-07-01' AND period_end='2026-07-31' AND retired_at IS NULL`, `c0-pattern-precheck-${cycle.alias}`)
    if (!patternExists) {
      const result = await r2.generatePatterns(page, { cycle: cycle.code, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', patternCode: cycle.patternCode }, { config: evidenceConfig, evidence: 'shot', evidenceKey: `C0-r2-pattern-${cycle.alias}` })
      if (result.status < 200 || result.status >= 300) throw new Error(`R-2 failed to generate ${cycle.patternCode}`)
      ;(output.generatedPatterns as unknown[]).push({ alias: cycle.alias, code: cycle.patternCode, action: 'r2.generatePatterns', status: result.status })
    } else {
      const correctSource = count(`SELECT count(*)::text FROM roster_pattern WHERE code='${cycle.patternCode}' AND generated_from_cycle_id=(SELECT id FROM cycle_definition WHERE code='${cycle.code}' AND retired_at IS NULL)`, `c0-pattern-cycle-${cycle.alias}`)
      if (correctSource !== 1) throw new Error(`Existing ${cycle.patternCode} has the wrong source cycle; refusing to reuse.`)
      ;(output.generatedPatterns as unknown[]).push({ alias: cycle.alias, code: cycle.patternCode, action: 'existing generated pattern verified read-only' })
    }
  }

  for (const cycle of cycles) {
    const current = assignedPattern(cycle.alias, cycle.firstCorrectDate, `c0-assignment-before-${cycle.alias}`)
    if (current === cycle.code) {
      ;(output.assignmentCorrections as unknown[]).push({ alias: cycle.alias, fromPattern: cycle.oldPattern, toPattern: cycle.code, effectiveDate: cycle.firstCorrectDate, action: 'already corrected through R-5 UI action' })
    } else {
      if (current !== cycle.oldPattern) throw new Error(`R-5 found unexpected pattern ${current || '(none)'} for ${cycle.alias} at ${cycle.firstCorrectDate}`)
      const result = await r5.splitAssignment(page, {
        person: cycle.alias,
        pattern: cycle.oldPattern,
        validFrom: '2026-07-01',
        date: cycle.firstCorrectDate,
        newPattern: cycle.patternCode,
      }, { config: evidenceConfig, evidence: 'shot', evidenceKey: `C0-r5-split-${cycle.alias}` })
      if (result.status < 200 || result.status >= 300) throw new Error(`R-5 failed to split ${cycle.alias} at ${cycle.firstCorrectDate}`)
      ;(output.assignmentCorrections as unknown[]).push({ alias: cycle.alias, fromPattern: cycle.oldPattern, toPattern: cycle.code, effectiveDate: cycle.firstCorrectDate, action: 'r5.splitAssignment', status: result.status })
    }
    if (cycle.alias === 'QA-E03') {
      const e04Current = assignedPattern('QA-E04', '2026-07-06', 'c0-assignment-before-QA-E04')
      if (e04Current === cycle.code) {
        ;(output.assignmentCorrections as unknown[]).push({ alias: 'QA-E04', fromPattern: 'QA-R04-A1', toPattern: cycle.code, effectiveDate: '2026-07-06', action: 'already corrected through R-5 UI action' })
      } else {
        if (e04Current !== 'QA-R04-A1') throw new Error(`R-5 found unexpected pattern ${e04Current || '(none)'} for QA-E04 at 2026-07-06`)
        const e04 = await r5.splitAssignment(page, {
          person: 'QA-E04', pattern: 'QA-R04-A1', validFrom: '2026-07-01', date: '2026-07-06', newPattern: cycle.patternCode,
        }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'C0-r5-split-QA-E04' })
        if (e04.status < 200 || e04.status >= 300) throw new Error('R-5 failed to split QA-E04 at 2026-07-06')
        ;(output.assignmentCorrections as unknown[]).push({ alias: 'QA-E04', fromPattern: 'QA-R04-A1', toPattern: cycle.code, effectiveDate: '2026-07-06', action: 'r5.splitAssignment', status: e04.status })
      }
    }
  }

  output.completed = true
  output.note = 'R-2 source cycles and July slices were entered through UI actions; R-5 split assignment at the first source/generated date divergence. Assignment refresh/reclassification is verified by the following guarded read-back.'
  writeFileSync(`${runDir}/data/c0-roster-correction.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} catch (error) {
  output.completed = false
  output.failure = error instanceof Error ? error.message : String(error)
  writeFileSync(`${runDir}/data/c0-roster-correction.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  throw error
} finally {
  await closeContext(context)
  await browser.close()
}
