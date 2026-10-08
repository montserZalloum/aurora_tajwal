import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('Rest-day acceptance refuses a non-R04b database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const cases = ['2026-07-13', '2026-07-14', '2026-07-27', '2026-07-28']

try {
  const page = await loginAs(context, 'U-140', config)
  const decisions = []
  for (const [index, date] of cases.entries()) {
    const existingRaw = readonlyQuery(
      `SELECT json_build_object('recordId',ar.id,'contractId',ar.employment_contract_id,'acceptedAt',ar.out_of_roster_accepted_at)
       FROM attendance_record ar JOIN person p ON p.id=ar.person_id
       WHERE p.name_ar='موظف اختبار QA-E03' AND ar.entry_date=DATE '${date}' AND ar.out_of_roster
       ORDER BY ar.created_at DESC LIMIT 1`,
      { name: `r04-rest-day-acceptance-existing-${date}`, config },
    ).result.trim()
    const existing = existingRaw ? JSON.parse(existingRaw) as { recordId: string; contractId: string; acceptedAt: string | null } : null
    if (existing?.acceptedAt) {
      decisions.push({ alias: 'QA-E03', date, status: 'already-accepted', acceptedVisible: true, contractId: existing.contractId })
      continue
    }
    const result = await t1.acceptOutOfRosterViaDailySheet(page, {
      alias: 'QA-E03', date,
      siteName: 'QA Phosphate R04 Site',
      departmentName: 'QA Phosphate R04 Operations',
    }, { config, evidence: 'shot', evidenceKey: `R04-rest-day-acceptance-${index + 1}` })
    decisions.push({ alias: 'QA-E03', date, status: result.status, acceptedVisible: result.acceptedVisible, contractId: result.contractId, response: result.json })
  }
  const evidence = { database: config.expectedDb, actor: 'U-140/project_manager', reason: 'real BioTime work on assigned roster-rest days', decisions }
  await writeFile(`${config.runDir}/data/rest-day-out-of-roster-decisions.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
