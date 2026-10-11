import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E-4 runner refuses a non-Phosphate QA database.')
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const sourcePath = '/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/Transaction_July_2026.xlsx'
const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0]))
employees=YAML.load_file(ARGV[1])['employees']
puts JSON.generate(cohort['employees'].map do |c|
  source=employees.find { |x| x['row']==c['salary_row'] || x['dowam_sheet_row']==c['salary_row'] }
  raise 'missing employee source row' unless source
  { alias:c['alias'], person_search_key:source['name'], transaction_rows:c['july_transaction_rows'] }
end)`
type CohortEmployee = { alias: string; person_search_key: string; transaction_rows: number[] }
const cohort = JSON.parse(await readFile(cohortPath, 'utf8')) as { employees: Array<{ alias: string; salary_row: number; july_transaction_rows: number[] }> }
const employees = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as CohortEmployee[]
const byAlias = new Map(employees.map((employee) => [employee.alias, employee]))
const require = (await import('node:module')).createRequire('/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/api/package.json')
const XLSX = require('xlsx') as typeof import('xlsx')
const workbook = XLSX.readFile(sourcePath, { cellDates: false })
const grid = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[workbook.SheetNames[0]], { header: 1, raw: false, defval: '', blankrows: true })
const deviceSerials = {
  Restaurant: process.env.PHOS_RESTAURANT_SERIAL?.trim() ?? '',
  Karaj: process.env.PHOS_KARAJ_SERIAL?.trim() ?? '',
}
if (!deviceSerials.Restaurant || !deviceSerials.Karaj) throw new Error('Pass the two device serials in the local process environment.')
const onlyAlias = process.env.PHOS_E4_ONLY_ALIAS?.trim()
const sourceGroups = new Map<'Restaurant' | 'Karaj', Map<string, number>>([
  ['Restaurant', new Map()], ['Karaj', new Map()],
])
for (const employee of cohort.employees) {
  for (const rowNumber of employee.july_transaction_rows) {
    const row = grid[rowNumber - 1] ?? []
    const role = (Object.entries(deviceSerials).find(([, serial]) => serial === String(row[7]))?.[0]) as 'Restaurant' | 'Karaj' | undefined
    if (!role) throw new Error(`Source device validation failed for ${employee.alias}.`)
    sourceGroups.get(role)!.set(employee.alias, (sourceGroups.get(role)!.get(employee.alias) ?? 0) + 1)
  }
}
const badgeKeys = [...new Set([...sourceGroups.values()].flatMap((groups) => [...groups.keys()]))]
const stateSql = `
  SELECT COALESCE(json_agg(json_build_object(
    'alias', regexp_replace(raw_badge, '^PHO-', ''),
    'deviceRole', CASE device_serial WHEN '${deviceSerials.Restaurant}' THEN 'Restaurant' WHEN '${deviceSerials.Karaj}' THEN 'Karaj' END,
    'status', status,
    'punchCount', punch_count
  ) ORDER BY raw_badge, device_serial), '[]'::json)
  FROM unresolved_badge_sighting
  WHERE raw_badge IN (${badgeKeys.map((alias) => `'PHO-${alias}'`).join(',')})
    AND device_serial IN ('${deviceSerials.Restaurant}', '${deviceSerials.Karaj}')
`
type BadgeState = { alias: string; deviceRole: 'Restaurant' | 'Karaj'; status: string; punchCount: number }
const badgeStates = JSON.parse(readonlyQuery(stateSql, { name: 'phos-e4-state', config }).result) as BadgeState[]

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const mappings: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-133', config)
  for (const role of ['Restaurant', 'Karaj'] as const) {
    for (const [alias, punchCount] of [...sourceGroups.get(role)!.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (onlyAlias && alias !== onlyAlias) continue
      const employee = byAlias.get(alias)
      if (!employee) throw new Error(`Source search key missing for ${alias}.`)
      const existing = badgeStates.find((item) => item.alias === alias && item.deviceRole === role)
      if (!existing) throw new Error(`E-4 readback has no sighting for ${alias} on ${role}.`)
      if (existing.status === 'mapped') {
        mappings.push({ alias, deviceRole: role, sourcePunchRows: punchCount, sightingPunchRows: existing.punchCount, status: 'already-mapped' })
        process.stdout.write(`E4 ${alias} ${role} already-mapped ${existing.punchCount}\n`)
        continue
      }
      if (existing.status !== 'open') throw new Error(`E-4 sighting for ${alias} on ${role} is not open.`)
      let result: Awaited<ReturnType<typeof e4.mapUnknownBadge>>
      try {
        result = await e4.mapUnknownBadge(page, {
          deviceSerial: deviceSerials[role], punchCount: existing.punchCount, rawBadge: `PHO-${alias}`, personAlias: alias,
          personSearchKey: employee.person_search_key, validFrom: '2026-07-01',
        }, { config })
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        const details = error && typeof error === 'object' ? error as { status?: unknown; kind?: unknown; payload?: unknown } : {}
        const status = typeof details.status === 'number' ? details.status : undefined
        const category = message.includes('target sighting is absent') ? 'open-sighting-not-in-list'
          : message.includes('person search returned no candidates') ? 'person-search-empty'
            : message.includes('unambiguous candidate') ? 'person-search-ambiguous'
              : message.includes('waiting for response') ? 'person-search-response-timeout'
                : message.includes('waiting for locator') ? 'candidate-render-timeout'
                  : status ? `${String(details.kind ?? 'api-error')}-http-${status}`
                    : error instanceof Error ? error.name : 'unknown-error'
        if (status) {
          const payload = details.payload && typeof details.payload === 'object' ? details.payload as Record<string, unknown> : {}
          const payloadDetails = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
          let screenshot = false
          if (status === 409) {
            const title = page.getByText('رفض الخادم الإسناد', { exact: true }).last()
            if (await title.isVisible().catch(() => false)) {
              try {
                await title.locator('xpath=../..').screenshot({
                  path: path.join(runDir, `screenshots/phos-e4-refusal-${alias}-${role}.png`),
                  animations: 'disabled',
                })
                screenshot = true
              } catch { /* The safe text-only record below still preserves the refusal if the toast was replaced. */ }
            }
          }
          mappings.push({
            alias, deviceRole: role, sourcePunchRows: punchCount, sightingPunchRows: existing.punchCount,
            status: 'refused', httpStatus: status, errorKind: String(details.kind ?? 'api-error'),
            code: typeof payload.code === 'string' ? payload.code : null,
            conflictReason: typeof payloadDetails.reason === 'string' ? payloadDetails.reason : null,
            classification: status === 409 ? 'product' : 'uncertain', screenshot,
          })
          process.stdout.write(`E4 ${alias} ${role} refused HTTP${status} ${String(payload.code ?? 'unknown')}\n`)
          if (status === 409) continue
        }
        throw new Error(`E-4 action failed for ${alias} on ${role} (${category}); the underlying identity string was withheld.`)
      }
      if (result.status < 200 || result.status >= 300) throw new Error(`E-4 did not map ${alias} on ${role}.`)
      mappings.push({
        alias, deviceRole: role, sourcePunchRows: punchCount, sightingPunchRows: result.sightingPunchCount,
        status: 'mapped', httpStatus: result.status, reprocessReported: result.reprocess !== null && result.reprocess !== undefined,
      })
      process.stdout.write(`E4 ${alias} ${role} ${result.sightingPunchCount} ${result.status}\n`)
    }
  }
  await mkdir(`${runDir}/data`, { recursive: true })
  const outputName = onlyAlias ? `badge-mapping-capture-${onlyAlias}.json` : 'badge-mappings.json'
  await writeFile(path.join(runDir, 'data', outputName), `${JSON.stringify({ mappings }, null, 2)}\n`, { mode: 0o600 })
} finally {
  await closeContext(context)
  await browser.close()
}
