import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/index.ts'
import { a1, a2, a13, e3, e7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/actions/index.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8'
const QA = `${RUN}/scripts/qa-run.sh`
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: `${WORKTREE}/.e2e-artifacts` }

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    cwd: WORKTREE, encoding: 'utf8',
  }).trim()
}

function required(sql: string, description: string): string {
  const value = query(sql)
  if (!value) throw new Error(`U4 setup could not resolve ${description}.`)
  return value
}

const shot = (evidenceKey: string) => ({ config, evidence: 'shot' as const, evidenceKey })

async function main(): Promise<void> {
  if (config.expectedDb !== 'tajwal_qa_e2e_qp8') throw new Error('Guarded QP8 database required.')
  const clientCode = 'QP8-C2-NC'
  const clientName = 'عميل QP8 C2 بلا سلسلة'
  const commercialCode = 'QP8C2-NC-2026'
  const siteCode = 'QP8-C2-NC-SITE'
  const siteName = 'موقع QP8 C2 بلا سلسلة'
  const departmentCode = 'QP8-C2-NC-DEPT'
  const departmentName = 'قسم QP8 C2 بلا سلسلة'
  const workerName = 'موظف اختبار QP8-C2-U4'
  const hireDate = '2026-08-03'

  const browser = await launchBrowser(config)
  const contexts: Awaited<ReturnType<typeof createContext>>[] = []
  const pageFor = async (id: string) => {
    const context = await createContext(browser, { config: authConfig, userId: id })
    contexts.push(context)
    return loginAs(context, id, authConfig)
  }

  try {
    const admin = await pageFor('U-152')
    const clientExists = query(`SELECT count(*) FROM client WHERE code='${clientCode}'`)
    if (clientExists === '0') {
      const created = await a1.createClient(admin, { code: clientCode, nameAr: clientName, nameEn: 'QP8 C2 no-chain derived client' }, shot('c2-u4-a1-client'))
      if (created.status < 200 || created.status >= 300) throw new Error('A-1 did not create the DERIVED U4 client.')
    }
    if (query(`SELECT count(*) FROM commercial_contract WHERE code='${commercialCode}'`) === '0') {
      const contract = await a1.createCommercialContract(admin, { clientCode, code: commercialCode, validFrom: '2026-01-01' }, shot('c2-u4-a1-contract'))
      if (contract.status < 200 || contract.status >= 300) throw new Error('A-1 did not create the DERIVED U4 commercial contract.')
    }

    const a2ClientName = required(`SELECT name_ar FROM client WHERE code='${clientCode}'`, 'DERIVED client label')
    if (query(`SELECT count(*) FROM site WHERE code='${siteCode}'`) === '0') {
      const created = await a2.createSite(admin, { client: a2ClientName, code: siteCode, nameAr: siteName }, shot('c2-u4-a2-site'))
      if (created.status < 200 || created.status >= 300) throw new Error('A-2 did not create the DERIVED U4 site.')
    }
    const a2SiteName = required(`SELECT name_ar FROM site WHERE code='${siteCode}'`, 'DERIVED site label')
    if (query(`SELECT count(*) FROM department WHERE code='${departmentCode}'`) === '0') {
      const created = await a2.createDepartment(admin, { site: a2SiteName, code: departmentCode, nameAr: departmentName, openedOn: '2026-01-01' }, shot('c2-u4-a2-department'))
      if (created.status < 200 || created.status >= 300) throw new Error('A-2 did not create the DERIVED U4 department.')
    }

    const grantReason = 'QP-8 C2 DERIVED U4 — نطاق عميل بلا سلسلة'
    if (query(`SELECT count(*) FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id
        JOIN client c ON c.id=ds.scope_ref WHERE ua.login='U-121' AND ds.scope_kind='client'
        AND c.code='${clientCode}' AND ds.valid_from=DATE '2026-08-01' AND ds.withdrawn_at IS NULL`) === '0') {
      const scope = await a13.grantScope(admin, { login: 'U-121', scopeKind: 'client', scopeRef: clientCode, validFrom: '2026-08-01', reason: grantReason }, shot('c2-u4-a13-preparer-scope'))
      if (scope.status < 200 || scope.status >= 300) throw new Error('A-13 did not grant U-121 the DERIVED U4 client scope.')
    }
    if (query(`SELECT count(*) FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id
        JOIN client c ON c.id=ds.scope_ref WHERE ua.login='U-133' AND ds.scope_kind='client'
        AND c.code='${clientCode}' AND ds.valid_from=DATE '2026-08-01' AND ds.withdrawn_at IS NULL`) === '0') {
      const scope = await a13.grantScope(admin, { login: 'U-133', scopeKind: 'client', scopeRef: clientCode, validFrom: '2026-08-01', reason: 'QP-8 C2 DERIVED U4 — نطاق موارد بشرية' }, shot('c2-u4-a13-hr-scope'))
      if (scope.status < 200 || scope.status >= 300) throw new Error('A-13 did not grant U-133 the DERIVED U4 client scope needed for onboarding and E-3.')
    }
    const grants = await a13.readUserGrants(admin, { login: 'U-121' }, shot('c2-u4-a13-readback'))
    if (!grants.text.includes(clientCode) && !grants.text.includes(clientName)) throw new Error('A-13 does not show U-121 the DERIVED U4 client scope.')

    const hr = await pageFor('U-133')
    const personIdByAlias = query(`SELECT id FROM person WHERE name_ar='${workerName}' ORDER BY created_at DESC LIMIT 1`)
    const recentUncontractedPerson = () => query(`SELECT p.id FROM person p
      WHERE p.created_at >= now() - interval '2 hours'
        AND NOT EXISTS (SELECT 1 FROM employment_contract ec WHERE ec.person_id=p.id)
      ORDER BY p.created_at DESC LIMIT 1`)
    if (!personIdByAlias && !recentUncontractedPerson()) {
      const draft = await e7.createDraft(hr, { alias: 'QP8-C2-U4', site: a2SiteName, hireDate }, shot('c2-u4-e7-create'))
      const draftId = draft.id
      const submitted = await e7.submit(hr, { draftId }, shot('c2-u4-e7-submit'))
      if (submitted.status < 200 || submitted.status >= 300) throw new Error('E-7 did not submit the DERIVED U4 onboarding record.')
      const approved = await e7.approve(hr, { draftId }, shot('c2-u4-e7-approve'))
      if (approved.status < 200 || approved.status >= 300) throw new Error('E-7 did not approve the DERIVED U4 onboarding record.')
    }

    const resolvedPersonId = personIdByAlias || recentUncontractedPerson()
    if (!resolvedPersonId) throw new Error('U4 setup could not resolve employee person id after the approved onboarding.')
    const contractCount = query(`SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id
      JOIN department d ON d.id=ec.department_id WHERE p.id='${resolvedPersonId}' AND d.code='${departmentCode}'
        AND ec.effective_from=DATE '${hireDate}'`)
    if (contractCount === '0') {
      const employment = await e3.createContract(hr, {
        person: workerName, personId: resolvedPersonId, site: a2SiteName, department: departmentName,
        jobTitle: 'عامل عام', attendanceType: 'شفتات', payRate: '325', effectiveFrom: hireDate,
      }, shot('c2-u4-e3-employment-contract'))
      if (employment.status < 200 || employment.status >= 300) throw new Error('E-3 did not create the U4 employment contract.')
    }

    const result = query(`SELECT c.code || E'\t' || s.code || E'\t' || d.code || E'\t' || count(ec.id)::text
      FROM client c JOIN site s ON s.client_id=c.id JOIN department d ON d.site_id=s.id
      JOIN person p ON p.id='${resolvedPersonId}' LEFT JOIN employment_contract ec ON ec.person_id=p.id AND ec.department_id=d.id
      WHERE c.code='${clientCode}' AND s.code='${siteCode}' AND d.code='${departmentCode}'
      GROUP BY c.code,s.code,d.code`)
    console.log(JSON.stringify({ case: 'U4 setup', fixture: 'DERIVED via A-1/A-2/A-13/E-7/E-3 UI actions', result }))
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  if (error instanceof Error && error.cause) console.error('CAUSE', error.cause)
  process.exitCode = 1
})
