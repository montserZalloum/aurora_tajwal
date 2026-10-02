import path from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/index.ts'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/actions/index.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke'
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s'
const DATE = '2026-08-03'
const DEPARTMENT = 'قسم QP8 C2 بلا سلسلة'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: path.join(WORKTREE, '.e2e-artifacts') }

async function captureActor(login: 'U-104' | 'U-140', actor: 'payroll' | 'chain-reader') {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config: authConfig, userId: login })
  try {
    const page = await loginAs(context, login, authConfig, 'staff')
    await page.setViewportSize({ width: 1440, height: 900 })
    const readiness = await p11.readReadiness(page, { month: '2026-08', scope: DEPARTMENT }, { config })
    const row = page.locator(`[data-testid="p11-unapproved-day"][data-entry-date="${DATE}"]`)
    await row.waitFor({ state: 'visible' })
    const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim()
    const linkVisible = await row.getByRole('link', { name: 'إعداد سلسلة الاعتماد' }).isVisible().catch(() => false)
    const target = await row.boundingBox()
    const section = page.getByTestId('p11-unapproved-days')
    const sectionBox = await section.boundingBox()
    const scrollY = await page.evaluate(() => window.scrollY)
    const periodCardRows = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('section.card'))
      const periodCard = cards.find((card) => (card.textContent ?? '').includes('فترات الإقفال'))
      return periodCard ? periodCard.querySelectorAll('[data-testid="p11-row"]').length : null
    })
    const scrollContainers = await page.evaluate(() => Array.from(document.querySelectorAll('*'))
      .filter((element) => element.scrollHeight > element.clientHeight + 100 && element.clientHeight > 100)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        className: typeof element.className === 'string' ? element.className : '',
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        top: element.getBoundingClientRect().top,
      }))
      .sort((a, b) => b.scrollHeight - a.scrollHeight)
      .slice(0, 6))
    const position = {
      viewport: await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })),
      scrollY,
      blockerSectionTopViewportPx: sectionBox?.y ?? null,
      blockerSectionTopDocumentPx: sectionBox ? sectionBox.y + scrollY : null,
      targetRowTopViewportPx: target?.y ?? null,
      targetRowTopDocumentPx: target ? target.y + scrollY : null,
      periodListRowsAbove: periodCardRows,
      targetRowVisibleWithoutScrolling: Boolean(target && target.y >= 0 && target.y < 900),
      scrollContainers,
    }

    await page.evaluate(() => {
      const main = document.querySelector('main') as HTMLElement | null
      if (main) {
        const contentHeight = main.scrollHeight
        main.style.height = `${contentHeight}px`
        main.style.flex = 'none'
        main.style.overflow = 'visible'
      }
      for (const root of [document.documentElement, document.body]) {
        root.style.height = 'auto'
        root.style.minHeight = '0'
        root.style.overflow = 'visible'
      }
    })
    await page.locator('main').screenshot({ path: `${RUN}/screenshots/delta3-b-p11-no-chain-${actor}-full.png` })
    await row.screenshot({ path: `${RUN}/screenshots/delta3-b-p11-no-chain-${actor}-row.png` })

    const result = readiness.approvalBlockers.find((item) => item.entryDate === DATE)
    process.stdout.write(`${JSON.stringify({ actor: login, role: actor, rowText, client: result?.clientNameAr, department: result?.departmentNameAr, structuralReason: result?.structuralReason, guidance: 'على مسؤول سلاسل الاعتماد إعداد المسار قبل اعتماد الكشف أو بدء الرواتب.', a14LinkVisible: linkVisible, position, screenshots: [`screenshots/delta3-b-p11-no-chain-${actor}-row.png`, `screenshots/delta3-b-p11-no-chain-${actor}-full.png`] })}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

for (const [login, actor] of [['U-104', 'payroll'], ['U-140', 'chain-reader']] as const) {
  await captureActor(login, actor)
}
