import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('A-17 scope probe refuses a non-R04e database.')
const result: Array<Record<string, unknown>> = []
for (const actor of ['U-112', 'U-140'] as const) {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    const response = await page.evaluate(async () => {
      const res = await fetch('/api/persons?page=1&limit=500', { method: 'GET', credentials: 'include' })
      const body = await res.json() as { rows?: Array<Record<string, unknown>>; total_row_count?: number; total?: number; truncated?: boolean }
      const aliases = new Map([['88161', 'QA-E01'], ['88162', 'QA-E02'], ['88163', 'QA-E03'], ['88164', 'QA-E04']])
      const rows = Array.isArray(body.rows) ? body.rows : []
      const cohortRows = rows.flatMap((row) => {
        const alias = aliases.get(String(row.master_job_number ?? ''))
        if (!alias) return []
        const sites = Array.isArray(row.sites) ? row.sites as Array<Record<string, unknown>> : []
        return [{ alias, personId: row.id ?? null, siteIds: sites.map((site) => site.id).filter(Boolean) }]
      })
      return {
        status: res.status,
        method: 'GET',
        url: '/api/persons?page=1&limit=500',
        pageRowCount: rows.length,
        totalRowCount: body.total_row_count ?? body.total ?? null,
        truncated: body.truncated ?? null,
        cohortRows,
      }
    })
    result.push({ actor, ...response })
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
const safe = { database: config.expectedDb, readsPerRole: 1, targetSiteId: '01M41FVHEA60H1WKWB174C2E6Z', roles: result }
await writeFile(`${config.runDir}/data/r04e-a17-person-scope-probe.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(safe)}\n`)
