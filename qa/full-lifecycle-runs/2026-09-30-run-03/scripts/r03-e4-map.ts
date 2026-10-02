import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { e4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('E-4 mapping runner refuses a non-R03 database.')
const cohort = [
  { alias: 'QA-E01', punchCount: 28 },
  { alias: 'QA-E02', punchCount: 37 },
  { alias: 'QA-E03', punchCount: 40 },
  { alias: 'QA-E04', punchCount: 35 },
]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-ONBOARD-APP' })
try {
  const page = await loginAs(context, 'QA-R03-ONBOARD-APP', config)
  const mapped: Array<{ alias: string; punchCount: number; httpStatus: number; reprocess: unknown; visibleSuccess: string }> = []
  for (const employee of cohort) {
    const result = await e4.mapUnknownBadge(page, {
      deviceSerial: 'QA-PHX-R03-D1',
      punchCount: employee.punchCount,
      personAlias: employee.alias,
      validFrom: '2026-07-01',
    }, { config, evidence: 'shot', evidenceKey: `B-e4-${employee.alias}` })
    if (result.status < 200 || result.status >= 300) throw new Error(`E-4 mapping failed for ${employee.alias}`)
    mapped.push({ alias: employee.alias, punchCount: employee.punchCount, httpStatus: result.status, reprocess: result.reprocess, visibleSuccess: result.visibleSuccess })
  }
  const readbackRaw = readonlyQuery(
    `SELECT COALESCE(json_agg(json_build_object('alias',p.name_ar,'status',u.status,'punchCount',u.punch_count) ORDER BY p.name_ar),'[]'::json) FROM unresolved_badge_sighting u JOIN employment_contract ec ON ec.person_id=u.resolved_person_id AND ec.is_primary JOIN person p ON p.id=ec.person_id WHERE u.device_serial='QA-PHX-R03-D1' AND p.name_ar LIKE '%QA-E0%'`,
    { name: 'b-e4-readback', config },
  ).result.trim()
  const readback = JSON.parse(readbackRaw) as Array<{ alias: string; status: string; punchCount: number }>
  if (readback.length !== 4 || readback.some((row) => row.status !== 'mapped')) throw new Error(`E-4 read-back did not show four mapped pseudonymous badges: ${readbackRaw}`)
  const safe = { stage: 'E-4 after first import exposed unknown badge sightings', actor: 'QA-R03-ONBOARD-APP', mapped, readback }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/e4-badge-mapping.json', `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`E-4 mapped ${readback.length} pseudonymous badges; punch sightings=${readback.reduce((sum, row) => sum + row.punchCount, 0)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
