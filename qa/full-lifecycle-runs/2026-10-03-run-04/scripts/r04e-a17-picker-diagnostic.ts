import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { a17 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('A-17 picker diagnostic refuses a non-R04e database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
try {
  const page = await loginAs(context, 'U-112', config)
  const responses: Array<Record<string, unknown>> = []
  page.on('response', async (response) => {
    const url = response.url()
    if (!/\/api\/(persons|users|sites|departments|overtime-authorizations|overtime\/unauthorised)/.test(url)) return
    const request = response.request()
    const body = await response.text().catch(() => '')
    let parsed: Record<string, any> = {}
    try { parsed = JSON.parse(body) as Record<string, any> } catch { /* keep only response metadata below */ }
    if (url.includes('/api/persons?')) {
      const rows = Array.isArray(parsed.rows) ? parsed.rows : []
      const cohortRows = rows.filter((row: any) => /^QA-E0[1-4]$/.test(String(row.name_ar ?? '')) || /^8816[1-4]$/.test(String(row.master_job_number ?? '')))
      responses.push({ status: response.status(), method: request.method(), url, rowCount: rows.length, totalRowCount: parsed.total_row_count ?? parsed.total ?? null,
        truncated: parsed.truncated ?? null, cohortRows: cohortRows.map((row: any) => ({ alias: row.name_ar === 'موظف اختبار QA-E01' ? 'QA-E01' : row.name_ar === 'موظف اختبار QA-E02' ? 'QA-E02' : row.name_ar === 'موظف اختبار QA-E03' ? 'QA-E03' : row.name_ar === 'موظف اختبار QA-E04' ? 'QA-E04' : null, masterJobNumber: row.master_job_number, siteCount: Array.isArray(row.sites) ? row.sites.length : null })) })
    } else {
      responses.push({ status: response.status(), method: request.method(), url, code: parsed.code ?? null,
        message: parsed.message_en ?? parsed.message_ar ?? null, required: parsed.details?.required ?? null })
    }
  })
  let failure: string | null = null
  try {
    await a17.createPersonDayAuthorization(page, {
      siteName: 'QA Phosphate R04 Site', departmentName: 'QA Phosphate R04 Operations',
      personAlias: 'QA-E03', date: '2026-07-25', hoursCeiling: '6.25',
      reasonText: 'اختبار QA R03 للعمل الإضافي', requesterId: '8818d448799e42f594562a6219',
      note: 'Picker diagnostic only; no submission.',
      attachmentPath: '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/attachments/QA-E03-OT-auth-2026-07-25.pdf',
    }, { config })
  } catch (error) {
    failure = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  }
  const options = await page.getByTestId('a17-target-person').locator('option').allTextContents().catch(() => [])
  const visibleText = await page.getByTestId('dialog-create-authorization').innerText().catch(() => '')
  const screenshot = `${config.runDir}/screenshots/r04e-a17-picker-diagnostic.png`
  await page.getByTestId('dialog-create-authorization').screenshot({ path: screenshot })
  const result = { database: config.expectedDb, actor: 'U-112/department_head', requester: 'U-140/project_manager', failure, optionCount: options.length, options, visibleText, responses, screenshot }
  await writeFile(`${config.runDir}/data/r04e-a17-picker-diagnostic.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
