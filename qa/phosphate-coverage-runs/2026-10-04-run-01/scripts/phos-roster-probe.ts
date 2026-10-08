import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
import { r1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/nav.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Roster probe refuses a non-phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const shiftResponses: Array<{ status: number; keys: string[]; rows: number; nestedRows: number; codes: string[]; message?: string }> = []
  page.on('response', async (response) => {
    if (!new URL(response.url()).pathname.endsWith('/shift-types')) return
    try {
      const body = await response.json() as { rows?: Array<{ code?: string }>; data?: { rows?: Array<{ code?: string }> }; message?: string }
      const rows = body.rows ?? []
      const nestedRows = body.data?.rows ?? []
      shiftResponses.push({ status: response.status(), keys: Object.keys(body).sort(), rows: body.rows?.length ?? -1, nestedRows: body.data?.rows?.length ?? -1, codes: [...rows, ...nestedRows].map((row) => row.code ?? '').filter(Boolean).sort(), ...(body.message ? { message: body.message.slice(0, 120) } : {}) })
    } catch { shiftResponses.push({ status: response.status(), keys: [], rows: -1, nestedRows: -1, codes: [] }) }
  })
  const dbReadback = JSON.parse(readonlyQuery("SELECT json_build_object('count', count(*), 'codes', COALESCE(json_agg(code ORDER BY code), '[]'::json), 'legalEntityMatch', COALESCE(bool_and(legal_entity_id=default_legal_entity_id()), false))::text FROM shift_type WHERE code IN ('DY','NG','HM','HP','D8') AND retired_at IS NULL", { name: 'phos-roster-probe-db', config }).result.trim())
  let r1Rows: Array<Record<string, string>> = []
  let r1Error = ''
  try { r1Rows = await r1.listShiftTypes(page, { config }) }
  catch (error) { r1Error = error instanceof Error ? error.message : 'R-1 action failed' }
  const renderedCodes = r1Rows.flatMap((row) => Object.values(row)).filter((value) => /^(DY|NG|HM|HP|D8)$/.test(value))
  await gotoScreen(page, 'R-2', {}, { config })
  await page.getByTestId('r2-add-cycle').click()
  const dialog = page.getByTestId('dialog-create-cycle')
  await dialog.waitFor({ state: 'visible' })
  const shift = dialog.getByTestId('r2-segment-shift-input').first()
  await shift.fill('HP')
  const options = dialog.getByTestId('r2-segment-shift-option')
  const optionTexts = await options.allTextContents()
  process.stdout.write(`${JSON.stringify({ dbReadback, r1Error, r1RenderedCodes: [...new Set(renderedCodes)].sort(), shiftResponses, r2HpOptionCount: optionTexts.length, r2OptionTexts: optionTexts.map((text) => text.trim()).filter(Boolean) })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
