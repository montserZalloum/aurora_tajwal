import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/auth.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t2.js'
import * as t16 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t16.js'

const config = loadConfig()
const date = '2026-07-29'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const browser = await launchBrowser(config)
const actors = ['U-133', 'U-140', 'U-112'] as const
const contexts = await Promise.all(actors.map((userId) => createContext(browser, { config, userId })))
const prepContext = await createContext(browser, { config, userId: 'U-121' })
const out: Record<string, unknown> = {
  buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
  database: config.expectedDb, date, inboxes: {},
}
try {
  const inboxes: Record<string, unknown> = {}
  for (let index = 0; index < actors.length; index += 1) {
    const userId = actors[index]!
    try {
      const page = await loginAs(contexts[index]!, userId, config)
      const inbox = await t16.readInbox(page, { from: date, to: date }, { config })
      const matching = [...inbox.pending, ...inbox.returned].filter((row) =>
        (row.department ?? '').includes(department) && (row.site ?? '').includes('الشيدية'))
      const approvalPath = userId === 'U-112' && matching.length === 1
        ? await t16.readPath(page, { date, department, site: matching[0]!.site ?? site, client: matching[0]!.client }, { config })
        : undefined
      inboxes[userId] = {
        pendingCount: inbox.pendingCount,
        returnedCount: inbox.returnedCount,
        matching: matching.map((row) => ({ date: row.date ?? '', department: row.department ?? '', site: row.site ?? '', client: row.client ?? '', station: row.station ?? '' })),
        ...(approvalPath ? {
          approvalPathStations: ['مشرف الموقع', 'رئيس القسم', 'مدير المشروع', 'الموارد البشرية', 'ممثل العميل']
            .filter((station) => approvalPath.text.includes(station)),
        } : {}),
      }
    } catch (error) {
      const page = contexts[index]!.pages()[0]
      const alert = await page?.locator('[role="alert"], [data-testid$="-error"], .text-red-700, .text-red-600').first().innerText().catch(() => '') ?? ''
      inboxes[userId] = { loginError: error instanceof Error ? error.name : 'Error', alert }
    }
  }
  const prep = await loginAs(prepContext, 'U-121', config)
  const strip = await t2.readApprovalStrip(prep, { date, site, department }, { config })
  out.inboxes = inboxes
  out.approvalStrip = strip
  mkdirSync(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${config.runDir}/data/s2-owner-inbox-before.json`, `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(out)}\n`)
} finally {
  await Promise.all([...contexts, prepContext].map((context) => closeContext(context)))
  await browser.close()
}
