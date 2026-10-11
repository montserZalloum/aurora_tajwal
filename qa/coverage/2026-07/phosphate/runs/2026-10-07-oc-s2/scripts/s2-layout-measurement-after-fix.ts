import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/auth.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t2.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_oc_s2') throw new Error('S2 layout check requires tajwal_qa_oc_s2.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
try {
  const page = await loginAs(context, 'U-121', config)
  const readiness = await t2.readDailySheetReadiness(page, { date: '2026-07-01', site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config })
  if (readiness.blockers.length < 5 || readiness.blockers.length > 8) throw new Error('Expected 5–8 Jul 1 readiness blockers for the layout observation.')
  const rowCount = await page.getByTestId('t2-row').count()
  const masks = [
    ...await page.getByTestId('t2-readiness-blocker').locator('div.font-bold').all(),
    ...Array.from({ length: rowCount }, (_, index) => [
      page.getByTestId('t2-row').nth(index).locator('td:nth-child(2)'),
      page.getByTestId('t2-row').nth(index).locator('td:nth-child(3)'),
    ]).flat(),
  ]
  const measure = async () => page.evaluate(() => {
    const main = document.querySelector('main')
    const table = main?.querySelector('table') ?? null
    const scroller = table?.parentElement ?? null
    const readinessPanel = document.querySelector('[data-testid="t2-readiness"]')
    const mainRect = main?.getBoundingClientRect()
    const readinessRect = readinessPanel?.getBoundingClientRect()
    const scrollerRect = scroller?.getBoundingClientRect()
    const tableRect = table?.getBoundingClientRect()
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollY: window.scrollY,
      document: { clientHeight: document.documentElement.clientHeight, scrollHeight: document.documentElement.scrollHeight },
      main: main && mainRect ? { top: Math.round(mainRect.top), height: Math.round(mainRect.height), clientHeight: main.clientHeight, scrollHeight: main.scrollHeight, overflowY: getComputedStyle(main).overflowY } : null,
      readinessPanel: readinessPanel && readinessRect ? { top: Math.round(readinessRect.top), height: Math.round(readinessRect.height), bottom: Math.round(readinessRect.bottom) } : null,
      gridScroller: scroller && scrollerRect ? { top: Math.round(scrollerRect.top), height: Math.round(scrollerRect.height), clientHeight: scroller.clientHeight, scrollHeight: scroller.scrollHeight, overflowY: getComputedStyle(scroller).overflowY } : null,
      gridTable: table && tableRect ? { top: Math.round(tableRect.top), height: Math.round(tableRect.height), bottom: Math.round(tableRect.bottom) } : null,
    }
  })
  const beforeScroll = await measure()
  const topPath = path.join(config.runDir, 'screenshots/s2-readiness-1440x900-after-fix.png')
  await page.screenshot({ path: topPath, fullPage: false, mask: masks })
  await page.getByTestId('t2-row').first().scrollIntoViewIfNeeded()
  const afterScroll = await measure()
  const gridPath = path.join(config.runDir, 'screenshots/s2-readiness-grid-1440x900-after-fix.png')
  await page.screenshot({ path: gridPath, fullPage: false, mask: masks })
  mkdirSync(path.join(config.runDir, 'traces'), { recursive: true, mode: 0o700 })
  await context.tracing.stop({ path: path.join(config.runDir, 'traces/s2-readiness-layout-after-fix.zip') })
  const evidence = {
    buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
    database: config.expectedDb, actor: 'U-121/preparer', date: '2026-07-01', blockerCount: readiness.blockers.length,
    viewport: { width: 1440, height: 900 }, beforeScroll, afterGridScroll: afterScroll,
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/s2-layout-measurement-after-fix.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
