import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { a17 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('A-17 source authorization runner refuses any database but R04E.')
const actor = 'U-112'
const requesterAccountId = '8818d448799e42f594562a6219'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const authorization = await a17.createPersonDayAuthorization(page, {
    siteName: 'QA Phosphate R04 Site',
    departmentName: 'QA Phosphate R04 Operations',
    personAlias: 'QA-E03',
    date: '2026-07-25',
    hoursCeiling: '6.25',
    reasonText: 'اختبار QA R03 للعمل الإضافي',
    requesterId: requesterAccountId,
    note: 'QA-only derived authorization for QA-E03 on 2026-07-25. The retained synthetic Run 03 source document caps this documented interval at 6.25 hours; requester U-140 is distinct from the U-112 authoriser.',
    attachmentPath: '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/attachments/QA-E03-OT-auth-2026-07-25.pdf',
  }, { config, evidence: 'shot', evidenceKey: 'r04e-a17-e03-jul25-authorization' })
  if (authorization.status < 200 || authorization.status >= 300 || !authorization.id) {
    throw new Error(`A-17 UI action did not return a saved authorization: ${JSON.stringify({ status: authorization.status, id: authorization.id })}`)
  }
  const readbackRaw = readonlyQuery(`SELECT json_build_object(
    'database', current_database(), 'id', oa.id, 'scopeKind', oa.scope_kind,
    'scopeRef', oa.scope_ref, 'fromDate', oa.from_date, 'toDate', oa.to_date,
    'hoursCeiling', oa.hours_ceiling::text, 'requestedBy', oa.requested_by,
    'authorisedBy', oa.authorised_by, 'reasonCode', rc.code,
    'documentName', so.original_name
  )::text
  FROM overtime_authorization oa
  JOIN reason_code rc ON rc.id=oa.reason_code_id
  LEFT JOIN stored_object so ON so.key=oa.document_key
  WHERE oa.id='${authorization.id}'`, { name: 'r04e-a17-source-authorization-readback', config }).result.trim()
  if (!readbackRaw) throw new Error('A-17 authorization SQL read-back returned no row.')
  const readback = JSON.parse(readbackRaw)
  const result = {
    database: config.expectedDb,
    actor: 'U-112/department_head',
    requester: 'U-140/project_manager',
    requesterAccountId,
    requesterDifferentFromAuthoriser: authorization.requestedBy !== authorization.authorisedBy,
    source: 'private-r03/attachments/QA-E03-OT-auth-2026-07-25.pdf; synthetic QA-only, 2026-07-25, 6.25-hour cap',
    authorization,
    readback,
    screenshot: 'screenshots/r04e-a17-e03-jul25-authorization.png',
  }
  await writeFile(`${config.runDir}/data/r04e-a17-e03-jul25-authorization.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
