// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Read the linked client representative's July 14 sheet state without storing row identity.
import { writeFileSync } from 'node:fs'
import { c1 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('C-1 read refuses a non-E20 QA clone.')
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'qa-e20-july-client2' })
try {
  const page = await loginAs(context, 'qa-e20-july-client2', config, 'external')
  const result = await c1.readClientSheets(page, { date: '2026-07-14', department: 'الفوسفات' }, { config, evidence: 'none' })
  const history = await c1.readHistory(page, { date: '2026-07-14', department: 'الفوسفات' }, { config, evidence: 'none' })
  const safeRows = result.rows.map((row) => ({
    approval_available: row.hasApprove,
    rejection_available: row.hasReject,
    pending_label_visible: /بانتظار|قيد الانتظار|معلّق/i.test(row.text),
    completion_label_visible: /مكتمل|مقفل|اعتمد|approved/i.test(row.text),
  }))
  const safeHistory = history.entries.map((entry) => ({
    department_head_visible: entry.includes('رئيس القسم'),
    hr_visible: entry.includes('الموارد البشرية'),
    client_rep_visible: entry.includes('ممثل العميل'),
    approval_word_visible: /اعتمد|موافقة|approved/i.test(entry),
    rejection_word_visible: /رفض|returned|مرفوض/i.test(entry),
  }))
  const safe = {
    build_commit: '5faacc3e6f0d9153f991ae3331cb99560105f2ea',
    database: config.expectedDb,
    actor: 'CR-E20-1',
    screen: 'C-1 readClientSheets',
    date: '2026-07-14',
    row_count: result.count,
    rows: safeRows,
    history_entry_count: history.entries.length,
    history: safeHistory,
  }
  writeFileSync(`${runDir}/system/e20-july14-client-read.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
