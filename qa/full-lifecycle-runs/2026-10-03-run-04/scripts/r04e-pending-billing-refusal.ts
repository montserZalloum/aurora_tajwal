import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/errors.js'
import { b1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('B-1 pending-day refusal refuses a non-R04c database.')
const pending = JSON.parse(readonlyQuery(
  `SELECT json_build_object('database',current_database(),
    'records',(SELECT count(*) FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.master_job_number='88162' AND ar.entry_date=DATE '2026-07-29'),
    'openOrphans',(SELECT count(*) FROM review_queue_item q WHERE q.person_id=(SELECT id FROM person WHERE master_job_number='88162') AND q.kind='orphan_out' AND q.status='open' AND q.period='2026-07'))::text`,
  { name: 'r04e-pending-billing-preflight', config },
).result.trim()) as { database: string; records: number; openOrphans: number }
if (pending.database !== config.expectedDb || pending.records !== 0 || pending.openOrphans !== 1) {
  throw new Error(`B-1 pending-day preflight is not the required no-record/open-orphan state: ${JSON.stringify(pending)}`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  let responseBody: unknown = null
  let message = ''
  let status: number | null = null
  let kind = ''
  try {
    await b1.runBilling(page, { contract: 'CNT-2025-204', period: '2026-07' }, {
      config, evidence: 'shot', evidenceKey: 'R04E-pending-billing-refusal',
    })
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    status = error.status ?? null
    kind = error.kind
    message = error.message
    responseBody = error.payload ?? null
  }
  const bodyText = JSON.stringify(responseBody)
  const expectedArabic = 'موظف اختبار QA-E02 بتاريخ 2026-07-29: يوم دوام لم يُحسم بعد: سجّل الحضور أو احسم اليوم من سياسة الغياب'
  if (status !== 409 || !`${kind} ${message} ${bodyText}`.includes('unassessed_day') || !bodyText.includes(expectedArabic)) {
    throw new Error(`B-1 did not refuse this no-record day with the expected unassessed_day Arabic detail: ${JSON.stringify({ status, kind, message, responseBody })}`)
  }
  const evidence = {
    database: config.expectedDb,
    actor: 'U-140/project_manager',
    contract: 'CNT-2025-204',
    period: '2026-07',
    pendingDay: { employee: 'QA-E02', date: '2026-07-29', ...pending },
    response: { status, kind, message, body: responseBody },
    screenshot: 'screenshots/R04E-pending-billing-refusal.png',
    result: 'PASS expected refusal; no run created',
  }
  await writeFile(`${config.runDir}/data/r04e-pending-billing-refusal.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
