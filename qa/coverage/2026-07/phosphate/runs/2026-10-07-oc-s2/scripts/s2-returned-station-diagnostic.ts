import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/nav.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/auth.js'
import * as t16 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t16.js'
import * as c1 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/c1.js'

const config = loadConfig()
const date = '2026-07-29'
const department = 'الفوسفات'
const browser = await launchBrowser(config)
const actorIds = ['U-112', 'U-133'] as const
const contexts = await Promise.all(actorIds.map((userId) => createContext(browser, { config, userId })))
const clientContext = await createContext(browser, { config, userId: 'U-171b' })
const out: Record<string, unknown> = {
  buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
  database: config.expectedDb, date, actors: {},
}
try {
  const actorResults: Record<string, unknown> = {}
  for (let index = 0; index < actorIds.length; index += 1) {
    const userId = actorIds[index]!
    const page = await loginAs(contexts[index]!, userId, config)
    const inbox = await t16.readInbox(page, { from: date, to: date }, { config })
    const rows = [...inbox.returned, ...inbox.pending].filter((row) =>
      (row.department ?? '').includes(department) && (row.site ?? '').includes('الشيدية'))
    const navigation = await gotoScreen(page, 'T-2', {}, { config })
    const datePickerCount = await page.getByTestId('t2-date').count()
    const mainText = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
    actorResults[userId] = {
      returnedCount: inbox.returnedCount, pendingCount: inbox.pendingCount,
      matchingRows: rows.map((row) => ({ department: row.department ?? '', site: row.site ?? '', station: row.station ?? '', returned: inbox.returned.some((item) => item === row) })),
      t2UrlReached: new URL(navigation.url).pathname === '/attendance/daily-sheet',
      t2DatePickerCount: datePickerCount,
      accessDeniedText: /غير مصرح|خارج صلاحياتك|خارج صلاحية|لا تملك صلاحية|not authorized|forbidden/i.test(mainText),
      mainTextLength: mainText.length,
    }
    const rowCount = await page.getByTestId('t2-row').count()
    const masks = Array.from({ length: rowCount }, (_, rowIndex) => [
      page.getByTestId('t2-row').nth(rowIndex).locator('td:nth-child(2)'),
      page.getByTestId('t2-row').nth(rowIndex).locator('td:nth-child(3)'),
    ]).flat()
    await page.screenshot({ path: path.join(config.runDir, `screenshots/s2-returned-station-t2-${userId}.png`), fullPage: false, mask: masks })
  }
  const staffPassword = process.env.SEED_DEFAULT_PASSWORD
  const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD
  if (!staffPassword || !invitedPassword) throw new Error('Both actor password sources must be loaded.')
  process.env.SEED_DEFAULT_PASSWORD = invitedPassword
  let external: Awaited<ReturnType<typeof loginAs>>
  try { external = await loginAs(clientContext, 'U-171b', config, 'external') }
  finally { process.env.SEED_DEFAULT_PASSWORD = staffPassword }
  const sheets = await c1.readClientSheets(external, { date, department }, { config })
  out.actors = actorResults
  out.clientSheet = { count: sheets.count, hasJul29: sheets.rows.some((row) => row.text.includes('29/07/2026')) }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/s2-returned-station-diagnostic.json'), `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(out)}\n`)
} finally {
  await Promise.all([...contexts, clientContext].map((context) => closeContext(context)))
  await browser.close()
}
