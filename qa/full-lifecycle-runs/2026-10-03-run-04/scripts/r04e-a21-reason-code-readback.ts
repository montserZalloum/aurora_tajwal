import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { a21 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('A-21 reason-code readback refuses a non-R04E database.')
const code = 'QA-R03-SMOKE-OT'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  const rows = await a21.listReasonCodes(page, { domain: 'overtime_authorization' }, {
    config, evidence: 'shot', evidenceKey: 'R04E-A21-overtime-reason-code',
  })
  if (!rows.some((row) => Object.values(row).some((value) => value.includes(code)))) {
    throw new Error('A-21 UI list did not show the action-smoke overtime reason code.')
  }
  const raw = readonlyQuery(`SELECT json_build_object('database',current_database(),'id',id,'domain',domain,'code',code,'nameAr',name_ar,'nameEn',name_en,'requiresNote',requires_note,'requiresApproval',requires_approval,'retiredAt',retired_at)::text FROM reason_code WHERE domain='overtime_authorization' AND code='${code}' AND retired_at IS NULL`, { name: 'r04e-a21-overtime-reason-readback', config }).result.trim()
  if (!raw) throw new Error('Guarded SQL readback did not find the active overtime reason code.')
  const readback = JSON.parse(raw)
  if (readback.database !== config.expectedDb) throw new Error('Reason-code readback belongs to the wrong database.')
  const output = { database: config.expectedDb, actor: 'U-152/admin', screen: 'A-21 reason-code catalogue (A-6 does not own the overtime_authorization domain in this build)', code, rows, readback, screenshot: 'screenshots/R04E-A21-overtime-reason-code.png' }
  await writeFile(`${config.runDir}/data/r04e-a21-overtime-reason-code.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
