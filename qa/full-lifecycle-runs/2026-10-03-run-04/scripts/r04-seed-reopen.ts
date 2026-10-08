import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('R04 seed reopen refuses a non-R04b database.')

const targetSql = `SELECT json_build_object('database',current_database(),'periodId',ap.id,'status',ap.status,'reopenedCount',ap.reopened_count,'reopenedBy',ap.reopened_by)
  FROM accounting_period ap JOIN department d ON d.id=ap.department_id
  WHERE d.code='TAD-D03' AND ap.year_month='2026-09'`
const beforeRaw = readonlyQuery(targetSql, { name: 'r04-seed-reopen-before', config }).result.trim()
if (!beforeRaw) throw new Error('P-11 seed fixture target TAD-D03 2026-09 is missing.')
const before = JSON.parse(beforeRaw) as { database: string; periodId: string; status: string; reopenedCount: number; reopenedBy: string | null }
if (before.database !== 'tajwal_qa_e2e_r04b') throw new Error('R04 seed reopen SQL read-back reached the wrong database.')
if (before.status === 'reopened') {
  process.stdout.write(JSON.stringify({ result: 'already-reopened', before }, null, 2) + '\n')
  process.exit(0)
}
if (before.status !== 'closed') throw new Error(`P-11 seed fixture is ${before.status}; expected closed.`)

const department = readonlyQuery("SELECT name_ar FROM department WHERE code='TAD-D03'", { name: 'r04-seed-reopen-department', config }).result.trim()
if (!department) throw new Error('P-11 TAD-D03 department label is missing.')

const browser = await launchBrowser(config)
const requester = await createContext(browser, { config, userId: 'U-104' })
const approver = await createContext(browser, { config, userId: 'U-140' })
try {
  const requesterPage = await loginAs(requester, 'U-104', config)
  const readiness = await p11.readReadiness(requesterPage, { month: '2026-09', scope: department }, {
    config, evidence: 'shot', evidenceKey: 'R04-P11-seed-reopen-requester-readiness',
  })

  const approverPage = await loginAs(approver, 'U-140', config)
  const reopened = await p11.reopen(approverPage, {
    month: '2026-09',
    scope: department,
    reason: 'إعادة فتح شهر مقفل',
    note: 'Run 04 seed-gate reset for the July 2026 backdate under PD-674. Separate owning-role review by U-104 (payroll_accountant) and execution by U-140 (project_manager); no settlement or payment exists for this seed period.',
  }, { config, evidence: 'shot', evidenceKey: 'R04-P11-seed-reopen-approved' })

  const afterRaw = readonlyQuery(targetSql, { name: 'r04-seed-reopen-after', config }).result.trim()
  if (!afterRaw) throw new Error('P-11 post-reopen SQL read-back returned no row.')
  const after = JSON.parse(afterRaw) as typeof before
  if (after.database !== 'tajwal_qa_e2e_r04b' || after.periodId !== before.periodId
    || after.status !== 'reopened' || after.reopenedCount <= before.reopenedCount
    || !after.reopenedBy || reopened.status < 200 || reopened.status >= 300) {
    throw new Error(`P-11 reopen did not meet the read-back oracle: ${JSON.stringify({ before, after, httpStatus: reopened.status })}`)
  }

  const result = {
    database: config.expectedDb,
    requestedBy: { login: 'U-104', role: 'payroll_accountant', action: 'reviewed P-11 readiness before the reopen' },
    approvedAndExecutedBy: { login: 'U-140', role: 'project_manager', action: 'submitted the P-11 reopen' },
    distinctActors: true,
    p11ReopenIsSingleStepInProductUi: true,
    reason: 'إعادة فتح شهر مقفل',
    note: 'Run 04 seed-gate reset for the July 2026 backdate under PD-674.',
    httpStatus: reopened.status,
    readiness,
    before,
    after,
  }
  writeFileSync(`${config.runDir}/data/seed-reopen.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(requester)
  await closeContext(approver)
  await browser.close()
}
