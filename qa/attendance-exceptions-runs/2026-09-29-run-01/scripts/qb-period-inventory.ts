import { openActor, readSql, writeJson } from './qb-lib.ts'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/index.js'
const s=await openActor('U-104')
try {
  await gotoScreen(s.page,'P-2',{}, {config:s.config})
  const monthOptions=await s.page.getByTestId('p2-month').locator('option').allTextContents()
  await s.page.getByTestId('p2-month').selectOption('2026-06')
  await s.page.waitForTimeout(800)
  const periodOptions=await s.page.getByTestId('p2-period').locator('option').allTextContents()
  writeJson('QB07-period-inventory.json',{monthOptions,periodOptions})
  console.log(JSON.stringify({monthOptions,periodOptions}))
} finally { await s.close() }
