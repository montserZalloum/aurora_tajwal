import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { e4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04d') throw new Error('R04 E-4 mapper refuses a non-R04b database.')
const deviceSerial = 'QA-PHX-R04-D1'
const cohort = [
  { alias: 'QA-E01', punchCount: 28 },
  { alias: 'QA-E02', punchCount: 37 },
  { alias: 'QA-E03', punchCount: 40 },
  { alias: 'QA-E04', punchCount: 35 },
]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const mapped = []
  for (const employee of cohort) {
    const existingState = readonlyQuery(
      `SELECT COALESCE(json_agg(json_build_object('status',u.status,'punchCount',u.punch_count)),'[]'::json)
       FROM unresolved_badge_sighting u JOIN person p ON p.id=u.resolved_person_id
       WHERE u.device_serial='${deviceSerial}' AND substring(p.name_ar from '(QA-E0[1-4])')='${employee.alias}'`,
      { name: `r04-e4-state-${employee.alias}`, config },
    ).result.trim()
    const states = JSON.parse(existingState) as Array<{ status: string; punchCount: number }>
    if (states.some((row) => row.status === 'mapped')) {
      mapped.push({ alias: employee.alias, punchCount: states.find((row) => row.status === 'mapped')!.punchCount, httpStatus: 'already-mapped', reprocess: 'previous UI action completed' })
      continue
    }
    const result = await e4.mapUnknownBadge(page, {
      deviceSerial,
      punchCount: employee.punchCount,
      personAlias: employee.alias,
      validFrom: '2026-07-01',
    }, { config, evidence: 'shot', evidenceKey: `R04-e4-${employee.alias}` })
    if (result.status < 200 || result.status >= 300) throw new Error(`R04 E-4 mapping failed for ${employee.alias}.`)
    mapped.push({ alias: employee.alias, punchCount: employee.punchCount, httpStatus: result.status, reprocess: result.reprocess })
  }
  const readbackRaw = readonlyQuery(
    `SELECT COALESCE(json_agg(json_build_object('alias',substring(p.name_ar from '(QA-E0[1-4])'),'status',u.status,'punchCount',u.punch_count) ORDER BY p.name_ar),'[]'::json)
     FROM unresolved_badge_sighting u
     JOIN person p ON p.id=u.resolved_person_id
     WHERE u.device_serial='${deviceSerial}' AND p.name_ar LIKE '%QA-E0%'`,
    { name: 'r04-e4-badge-readback', config },
  ).result.trim()
  const readback = JSON.parse(readbackRaw) as Array<{ alias: string; status: string; punchCount: number }>
  if (readback.length !== 4 || readback.some((row) => row.status !== 'mapped')) {
    throw new Error(`R04 E-4 readback did not show four mapped pseudonymous badges: ${readbackRaw}`)
  }
  const safe = { stage: 'E-4 mapped R04 pseudonymous badges and reprocessed held import rows', actor: 'U-133', deviceSerial, mapped, readback }
  await writeFile(path.join(config.runDir, 'data/r04d-e4-badge-mapping.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`R04 E-4 mapped ${readback.length} badges; attributed punch sightings=${readback.reduce((sum, row) => sum + row.punchCount, 0)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
