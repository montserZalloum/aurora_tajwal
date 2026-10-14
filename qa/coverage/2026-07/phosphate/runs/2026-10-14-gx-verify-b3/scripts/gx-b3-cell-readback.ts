import { existsSync, unlinkSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b3c') throw new HarnessError('CONFIGURATION', 'Readback restricted to tajwal_qa_gx_b3c.')
const browser = await launchBrowser(config)
let context: Awaited<ReturnType<typeof createContext>> | undefined
try {
  context = await createContext(browser, { config, userId: 'QA-B2-HR-SUPERVISOR' })
  const page = await loginAs(context, 'QA-B2-HR-SUPERVISOR', config)
  const value = await t2.readDailySheetGridCell(page, {
    date: '2026-07-07', site: 'الفوسفات — الشيدية', department: 'قسم QA مشتق GX-B2', worker: 'موظف اختبار QA-D02',
  }, { config })
  process.stdout.write(JSON.stringify({ recordPresent: value.recordPresent, locked: value.locked, segments: value.segments.map(({ in_at, out_at, ends_next_day, starts_next_day }) => ({ in_at, out_at, ends_next_day, starts_next_day })) }) + '\n')
} finally {
  if (context) await closeContext(context).catch(() => undefined)
  await browser.close()
  const file = authStatePath('QA-B2-HR-SUPERVISOR', config)
  if (existsSync(file)) unlinkSync(file)
}
