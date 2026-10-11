import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/db.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Unknown-badge review refuses a non-Phosphate QA database.')
const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string }> }
const aliases = new Set(cohort.employees.map(row => row.alias))
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const raw = executePsql(config, `BEGIN READ ONLY; SELECT current_database(); SELECT COALESCE(json_agg(json_build_object('device',device_serial,'badge',raw_badge,'status',status,'count',punch_count) ORDER BY device_serial,raw_badge),'[]'::json)::text FROM unresolved_badge_sighting WHERE status='open'; ROLLBACK;`, { applicationName: 'tajwal-phosphate-t7-unknown-badge-review' }).split(/\r?\n/).filter(Boolean)
if (raw[0] !== config.expectedDb) throw new Error('Unknown-badge readback connected to the wrong database.')
const sightings = JSON.parse(raw[1] ?? '[]') as Array<{ device: string; badge: string; status: string; count: number }>
const deviceRoles = new Map<string, string>([
  [process.env.PHOS_RESTAURANT_SERIAL?.trim() ?? '', 'Restaurant'],
  [process.env.PHOS_KARAJ_SERIAL?.trim() ?? '', 'Karaj'],
])
const matches = sightings.map(item => {
  const match = /^PHO-(E\d{2})$/.exec(item.badge)
  const alias = match?.[1] && aliases.has(match[1]) ? match[1] : null
  return { ...item, alias, deviceRole: deviceRoles.get(item.device) ?? 'other' }
})
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-133', config)
  for (const item of matches) {
    if (!item.alias) {
      outcomes.push({ alias: null, deviceRole: item.deviceRole, punchCount: item.count, status: 'unmapped_badge_outside_cohort_no_identity_basis' })
      continue
    }
    const personSearchKey = nameByAlias[item.alias]
    if (!personSearchKey) throw new Error('Cohort person search mapping is missing.')
    try {
      const result = await e4.mapUnknownBadge(page, {
        deviceSerial: item.device, rawBadge: item.badge, punchCount: item.count,
        personAlias: item.alias, personSearchKey, validFrom: '2026-07-01',
      }, { config })
      outcomes.push({ alias: item.alias, deviceRole: item.deviceRole, punchCount: item.count, status: 'mapped_to_cohort_person', httpStatus: result.status, reprocessReported: result.reprocess !== null && result.reprocess !== undefined })
    } catch (error) {
      const detail = error instanceof Error ? error as Error & { status?: number; payload?: unknown } : null
      const payload = detail?.payload && typeof detail.payload === 'object' ? detail.payload as Record<string, unknown> : {}
      const fields = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
      outcomes.push({ alias: item.alias, deviceRole: item.deviceRole, punchCount: item.count, status: 'mapping_refused', httpStatus: detail?.status ?? null, code: typeof payload.code === 'string' ? payload.code : null, reason: typeof fields.reason === 'string' ? fields.reason : null })
    }
  }
  const safe = { screen: 'E-4 mapUnknownBadge UI action for cohort matches; U-133; raw badge and device identifiers kept in memory', openCount: sightings.length, outcomes }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/unknown-badge-review.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify(safe) + '\n')
} finally {
  await closeContext(context)
  await browser.close()
}
