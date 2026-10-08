import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { r1, r2, r5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
const runDir = process.env.TAJWAL_E2E_RUN_DIR
if (config.expectedDb !== 'tajwal_qa_e2e_r04b' || !runDir?.endsWith('2026-10-03-run-04')) throw new Error('Roster setup refuses a non-R04b environment.')
const evidenceConfig = { ...config, runDir }
const site = 'QA Phosphate R04 Site'
const department = 'QA Phosphate R04 Operations'
const patterns = {
  A1: [
    { shift: '', days: 4 }, { shift: 'QA-R04-06E', days: 1 }, { shift: 'QA-R04-12D', days: 6 }, { shift: 'QA-R04-06D', days: 1 },
    { shift: '', days: 6 }, { shift: 'QA-R04-06E', days: 1 }, { shift: 'QA-R04-12D', days: 6 }, { shift: 'QA-R04-06D', days: 1 }, { shift: '', days: 5 },
  ],
  A2: [{ shift: '', days: 4 }, { shift: 'QA-R04-12N', days: 7 }, { shift: '', days: 7 }, { shift: 'QA-R04-12N', days: 7 }, { shift: '', days: 6 }],
  B4: [
    { shift: 'QA-R04-12D', days: 4 }, { shift: 'QA-R04-06D', days: 1 }, { shift: '', days: 6 }, { shift: 'QA-R04-12N', days: 7 },
    { shift: '', days: 7 }, { shift: 'QA-R04-06E', days: 1 }, { shift: 'QA-R04-12D', days: 5 },
  ],
}
const shifts = [
  { code: 'QA-R04-12D', name: 'QA-R04-12D', start: '06:00', end: '18:00', handover: '12:00' },
  { code: 'QA-R04-12N', name: 'QA-R04-12N', start: '17:30', end: '05:30', handover: '23:30' },
  { code: 'QA-R04-06D', name: 'QA-R04-06D', start: '06:00', end: '12:00', handover: null },
  { code: 'QA-R04-06E', name: 'QA-R04-06E', start: '12:00', end: '18:00', handover: null },
]
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config: evidenceConfig }).result.trim()
const count = (sql: string, name: string) => Number(query(sql, name))
const identityLinks = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04/e7-identity-links.json', 'utf8')) as Array<{ alias: string; jobNumber: string }>
const jobNumber = (alias: string) => {
  const link = identityLinks.find(row => row.alias === alias)
  if (!link) throw new Error('Private R04 alias map has no entry for ' + alias)
  return link.jobNumber
}
const currentPattern = (alias: string) => query(
  "SELECT rp.code FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE p.master_job_number='" + jobNumber(alias) + "' AND pa.valid_from='2026-07-01' ORDER BY pa.valid_from DESC LIMIT 1",
  'r04-base-assignment-' + alias,
)
const status = (value: unknown) => Number((value as { status?: number } | null)?.status ?? 200)
const out: Record<string, unknown> = { database: config.expectedDb, actor: 'U-140/project_manager', month: '2026-07', actions: [], assignments: [] }
const browser = await launchBrowser(config)
const owner = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(owner, 'U-140', config)
  const actionLog = out.actions as unknown[]
  for (const shift of shifts) {
    const prior = query(
      "SELECT json_build_object('start',window_start::text,'end',window_end::text,'handover',handover_moment::text,'site',(SELECT code FROM site WHERE id=shift_type.site_id)) FROM shift_type WHERE code='" + shift.code + "' AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1",
      'r04-base-shift-' + shift.code,
    )
    if (prior) {
      const saved = JSON.parse(prior) as { start: string; end: string; handover: string | null; site: string | null }
      if (saved.start.slice(0, 5) !== shift.start || saved.end.slice(0, 5) !== shift.end || (saved.handover?.slice(0, 5) ?? null) !== shift.handover || saved.site !== 'QA-PHX-R04-S1') {
        throw new Error('Existing shift differs from R04 setup: ' + shift.code)
      }
      actionLog.push({ action: 'r1.existingVerified', code: shift.code })
    } else {
      const result = await r1.createShiftType(page, { ...shift, site }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-r1-' + shift.code })
      if (status(result) < 200 || status(result) >= 300) throw new Error('R-1 create failed: ' + shift.code)
      actionLog.push({ action: 'r1.createShiftType', code: shift.code, status: status(result) })
    }
  }
  let cycles = await r2.listCycles(page, { config: evidenceConfig })
  for (const key of ['A1', 'A2', 'B4'] as const) {
    const code = 'QA-R04-' + key
    if (!cycles.some(row => row.code === code)) {
      const result = await r2.createCycle(page, { code, name: code + ' July source window', site, department, lengthDays: 31, anchorDate: '2026-07-01', segments: patterns[key] }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-r2-' + key })
      if (status(result) < 200 || status(result) >= 300) throw new Error('R-2 create failed: ' + code)
      actionLog.push({ action: 'r2.createCycle', code, status: status(result) })
      cycles = await r2.listCycles(page, { config: evidenceConfig })
    }
    const patternCode = code + '-2026-07'
    if (!count("SELECT count(*)::text FROM roster_pattern WHERE code='" + patternCode + "' AND period_start='2026-07-01' AND period_end='2026-07-31' AND retired_at IS NULL", 'r04-month-pattern-' + key)) {
      const result = await r2.generatePatterns(page, { cycle: code, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', patternCode }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-r2-pattern-' + key })
      if (status(result) < 200 || status(result) >= 300) throw new Error('R-2 pattern generation failed: ' + patternCode)
      actionLog.push({ action: 'r2.generatePatterns', code: patternCode, status: status(result) })
    }
    const aliases = key === 'A1' ? ['QA-E03', 'QA-E04'] : key === 'A2' ? ['QA-E01'] : ['QA-E02']
    for (const alias of aliases) {
      const prior = currentPattern(alias)
      if (!prior) {
        const result = await r5.assign(page, { person: jobNumber(alias), validFrom: '2026-07-01', pattern: patternCode }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-r5-' + alias })
        if (status(result) < 200 || status(result) >= 300) throw new Error('R-5 assignment failed: ' + alias)
      } else if (prior !== code && prior !== patternCode) throw new Error('Unexpected assigned roster for ' + alias + ': ' + prior)
      ;(out.assignments as unknown[]).push({ alias, initialPattern: prior || patternCode, action: prior ? 'verified' : 'r5.assign' })
    }
  }
  const outputPath = path.join(runDir, 'data', 'roster-base-setup.json')
  writeFileSync(outputPath, JSON.stringify({ ...out, completed: true }, null, 2) + '\n', { mode: 0o600 })
  process.stdout.write('R-1/R-2/R-5 base roster PASS ' + JSON.stringify(out.assignments) + '\n')
} catch (error) {
  const outputPath = path.join(runDir, 'data', 'roster-base-setup.json')
  writeFileSync(outputPath, JSON.stringify({ ...out, completed: false, failure: error instanceof Error ? error.message : String(error) }, null, 2) + '\n', { mode: 0o600 })
  throw error
} finally { await closeContext(owner); await browser.close() }
