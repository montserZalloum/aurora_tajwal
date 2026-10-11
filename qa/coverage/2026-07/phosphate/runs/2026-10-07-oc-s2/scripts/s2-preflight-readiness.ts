import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/auth.js'
import { normalizeT2WorkerText } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t1.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t2.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_oc_s2') throw new Error('S2 preflight requires tajwal_qa_oc_s2.')
const run01 = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohort = `${run01}/calc/ui-cohort.json`
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]} .to_h)"
const names = JSON.parse(execFileSync('ruby', ['-e', ruby, cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const safeAlias = (displayName: string) => Object.entries(names).find(([, name]) =>
  normalizeT2WorkerText(displayName).includes(normalizeT2WorkerText(name)))?.[0] ?? 'unmapped'
const route = (href?: string) => {
  if (!href) return null
  const pathname = new URL(href, 'http://localhost').pathname
  return pathname.replace(/[0-9A-HJKMNP-TV-Z]{26}/g, ':key').replace(/\b\d{6,}\b/g, ':key')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
try {
  const page = await loginAs(context, 'U-121', config)
  const scope = { site: 'الفوسفات — الشيدية', department: 'الفوسفات' }
  const days: Array<{ date: string; ready: boolean; blockerCount: number; blockers: Array<{ alias: string; kind: string; day: string; resolverPresent: boolean; resolverRoute: string | null }> }> = []
  for (let day = 1; day <= 31; day += 1) {
    const date = `2026-07-${String(day).padStart(2, '0')}`
    if (date === '2026-07-02') continue
    const result = await t2.readDailySheetReadiness(page, { ...scope, date }, { config })
    days.push({
      date, ready: result.ready, blockerCount: result.blockers.length,
      blockers: result.blockers.map((blocker) => ({
        alias: safeAlias(blocker.employee.display_name), kind: blocker.kind, day: blocker.day,
        resolverPresent: Boolean(blocker.resolution), resolverRoute: route(blocker.resolution?.href),
      })),
    })
  }
  const scenarioDay = days.find((day) => day.date === '2026-07-29' && day.blockers.length > 0)
    ?? days.find((day) => day.blockers.some((blocker) => blocker.alias === 'E12' && blocker.kind === 'out_of_roster_not_accepted'))
    ?? days.find((day) => day.blockers.length > 0)
  if (!scenarioDay) throw new Error('No July day other than Jul 2 has readiness blockers for the live S2 setup.')
  const screenshotDay = days.find((day) => day.blockerCount >= 5 && day.blockerCount <= 8)
    ?? [...days].sort((left, right) => right.blockerCount - left.blockerCount)[0]!
  await t2.readDailySheetReadiness(page, { ...scope, date: screenshotDay.date }, { config })
  const blockerMasks = await page.getByTestId('t2-readiness-blocker').locator('div.font-bold').all()
  const rowCount = await page.getByTestId('t2-row').count()
  const tableMasks = Array.from({ length: rowCount }, (_, index) => [
    page.getByTestId('t2-row').nth(index).locator('td:nth-child(2)'),
    page.getByTestId('t2-row').nth(index).locator('td:nth-child(3)'),
  ]).flat()
  const screenshotPath = path.join(config.runDir, 'screenshots/s2-readiness-1440x900.png')
  await page.screenshot({ path: screenshotPath, fullPage: false, mask: [...blockerMasks, ...tableMasks] })
  const measureLayout = () => page.evaluate(`() => {
    const box = (element) => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return {
        top: Math.round(rect.top), height: Math.round(rect.height), bottom: Math.round(rect.bottom),
        clientHeight: element.clientHeight, scrollHeight: element.scrollHeight,
        overflowY: style.overflowY,
      }
    }
    const main = document.querySelector('main')
    const table = main?.querySelector('table') ?? null
    return {
      viewport: { width: innerWidth, height: innerHeight }, scrollY,
      document: { clientHeight: document.documentElement.clientHeight, scrollHeight: document.documentElement.scrollHeight },
      main: box(main), readinessPanel: box(document.querySelector('[data-testid="t2-readiness"]')),
      gridScroller: box(table?.parentElement ?? null), gridTable: box(table),
    }
  }`)
  const layoutBeforeGridScroll = await measureLayout()
  await page.getByTestId('t2-row').first().scrollIntoViewIfNeeded()
  const gridScreenshotPath = path.join(config.runDir, 'screenshots/s2-readiness-grid-1440x900.png')
  await page.screenshot({ path: gridScreenshotPath, fullPage: false, mask: [...blockerMasks, ...tableMasks] })
  const layoutAtGrid = await measureLayout()
  const evidence = {
    buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
    database: config.expectedDb, actor: 'U-121/preparer', viewport: { width: 1440, height: 900 },
    scenarioDate: scenarioDay.date, screenshotDate: screenshotDay.date, screenshotBlockerCount: screenshotDay.blockerCount,
    layoutBeforeGridScroll, layoutAtGrid,
    days,
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/s2-preflight-readiness.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ scenarioDate: evidence.scenarioDate, screenshotDate: evidence.screenshotDate, screenshotBlockerCount: evidence.screenshotBlockerCount, layoutBeforeGridScroll, layoutAtGrid })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
