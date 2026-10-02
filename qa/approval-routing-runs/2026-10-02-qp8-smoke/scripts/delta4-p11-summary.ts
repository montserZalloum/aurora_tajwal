import path from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/index.ts'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/actions/index.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke'
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s'
const TARGET_DATE = '2026-08-03'
const TARGET_DEPARTMENT = 'قسم QP8 C2 بلا سلسلة'
const GUIDANCE = 'على مسؤول سلاسل الاعتماد إعداد المسار قبل اعتماد الكشف أو بدء الرواتب.'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: path.join(WORKTREE, '.e2e-artifacts') }

function ensure(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

async function withActor<T>(login: 'U-104' | 'U-140', fn: (page: Awaited<ReturnType<typeof loginAs>>) => Promise<T>): Promise<T> {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config: authConfig, userId: login })
  try {
    const page = await loginAs(context, login, authConfig, 'staff')
    await page.setViewportSize({ width: 1440, height: 900 })
    return await fn(page)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

async function testActor(login: 'U-104' | 'U-140') {
  return withActor(login, async (page) => {
    const readiness = await p11.readReadiness(page, { month: '2026-08', scope: TARGET_DEPARTMENT }, { config })
    const summary = page.getByTestId('p11-no-chain-summary')
    await summary.waitFor({ state: 'visible' })
    const summaryText = (await summary.innerText()).replace(/\s+/g, ' ').trim()
    const summaryBox = await summary.boundingBox()
    const noChainLink = await summary.getByRole('link', { name: 'إعداد سلسلة الاعتماد' }).isVisible().catch(() => false)
    const main = page.locator('main')
    const viewportState = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
    const mainScrollTop = await main.evaluate((element) => element.scrollTop)
    ensure(viewportState.width === 1440 && viewportState.height === 900, `Wrong viewport: ${JSON.stringify(viewportState)}.`)
    ensure(mainScrollTop === 0, `The P-11 viewport started scrolled to ${mainScrollTop}px.`)
    ensure(Boolean(readiness.noChainSummaryText) && readiness.noChainSummaryText === summaryText,
      `p11.readReadiness summary differed from visible summary: ${JSON.stringify({ returned: readiness.noChainSummaryText, visible: summaryText })}.`)
    for (const expected of ['1 يوم', 'عميل QP8 C2 بلا سلسلة', 'قسم QP8 C2 بلا سلسلة', '03/08/2026', GUIDANCE]) {
      ensure(summaryText.includes(expected), `Summary omitted ${expected}: ${summaryText}.`)
    }
    ensure(noChainLink === (login === 'U-140'), `A-14 link visibility for ${login} was ${noChainLink}.`)
    const summaryViewport = {
      width: viewportState.width,
      height: viewportState.height,
      mainScrollTop,
      summaryTopY: summaryBox?.y ?? null,
      summaryBottomY: summaryBox ? summaryBox.y + summaryBox.height : null,
      linkVisible: noChainLink,
      text: summaryText,
    }
    await page.screenshot({ path: `${RUN}/screenshots/delta4-p11-summary-${login.toLowerCase()}-viewport.png` })

    await page.getByRole('button', { name: 'عرض التفاصيل' }).click()
    const targetRow = page.locator(`[data-testid="p11-unapproved-day"][data-entry-date="${TARGET_DATE}"]`)
    await targetRow.waitFor({ state: 'visible' })
    await page.waitForFunction((selector) => {
      const row = document.querySelector(selector)
      if (!row) return false
      const rect = row.getBoundingClientRect()
      return rect.top >= 0 && rect.bottom <= window.innerHeight
    }, `[data-testid="p11-unapproved-day"][data-entry-date="${TARGET_DATE}"]`)
    const rowText = (await targetRow.innerText()).replace(/\s+/g, ' ').trim()
    const detailPosition = await targetRow.boundingBox()
    ensure(rowText.includes(GUIDANCE) && rowText.includes('بلا سلسلة اعتماد سارية'), `Detailed row content mismatch: ${rowText}.`)
    await page.screenshot({ path: `${RUN}/screenshots/delta4-p11-details-${login.toLowerCase()}-viewport.png` })

    process.stdout.write(`${JSON.stringify({ actor: login, verdict: 'PASS', readinessSummaryText: readiness.noChainSummaryText, summaryViewport, detailRowText: rowText, detailRowTopY: detailPosition?.y ?? null, detailRowBottomY: detailPosition ? detailPosition.y + detailPosition.height : null, screenshots: [`screenshots/delta4-p11-summary-${login.toLowerCase()}-viewport.png`, `screenshots/delta4-p11-details-${login.toLowerCase()}-viewport.png`] })}\n`)
  })
}

await testActor('U-104')
await testActor('U-140')

await withActor('U-104', async (page) => {
  await p11.readReadiness(page, { month: '2026-08', scope: TARGET_DEPARTMENT }, { config })
  const picker = page.getByTestId('p11-period')
  const options = await picker.locator('option').evaluateAll((items) => items.map((item) => ({ value: (item as HTMLOptionElement).value, text: (item.textContent ?? '').trim() })))
  const candidates = [...new Map(options
    .filter((item) => item.text.endsWith('2026-08') && !item.text.includes(TARGET_DEPARTMENT))
    .map((item) => {
      const scope = item.text.replace(/\s*[—–-]\s*2026-08$/, '').trim()
      return [scope, { scope, option: item.text }] as const
    })).values()]
  let chosen: { scope: string; summaryText: string | null } | null = null
  for (const candidate of candidates) {
    const result = await p11.readReadiness(page, { month: '2026-08', scope: candidate.scope }, { config })
    if (result.noChainSummaryText === null) {
      chosen = { scope: candidate.scope, summaryText: result.noChainSummaryText }
      break
    }
  }
  ensure(chosen, `No no-chain-free August period found among visible P-11 options: ${JSON.stringify(candidates)}.`)
  await page.locator('main').evaluate((element) => { element.scrollTop = 0 })
  const absent = await page.getByTestId('p11-no-chain-summary').count() === 0
  ensure(absent, `No-chain summary remained visible for supposedly clear period ${chosen.scope}.`)
  await page.screenshot({ path: `${RUN}/screenshots/delta4-p11-summary-absent-viewport.png` })
  process.stdout.write(`${JSON.stringify({ actor: 'U-104', verdict: 'PASS', noChainFreePeriod: { scope: chosen.scope, month: '2026-08', noChainSummaryText: chosen.summaryText, summaryAbsent: absent }, screenshot: 'screenshots/delta4-p11-summary-absent-viewport.png' })}\n`)
})
