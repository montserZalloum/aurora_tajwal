import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { e7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('E-7 provisioner refuses a non-R04 database.')
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04'
const employees = ['QA-E01', 'QA-E02', 'QA-E03', 'QA-E04'] as const

type IdentityLink = { alias: string; personId: string; jobNumber: string | null; draftId: string; status: string; documents: number }
function readState(alias: string): IdentityLink | undefined {
  const raw = readonlyQuery(
    `SELECT json_build_object('alias','${alias}','personId',p.id,'jobNumber',p.master_job_number,'draftId',od.id,'status',od.status,'documents',(SELECT count(*) FROM person_document pd WHERE pd.person_id=p.id AND pd.archived_at IS NULL))
       FROM person p JOIN onboarding_draft od ON od.person_id=p.id
       WHERE p.name_ar='موظف اختبار ${alias}' ORDER BY od.created_at DESC LIMIT 1`,
    { name: `r04-e7-progress-${alias}`, config },
  ).result.trim()
  return raw ? JSON.parse(raw) as IdentityLink : undefined
}

const browser = await launchBrowser(config)
const requesterContext = await createContext(browser, { config, userId: 'U-112' })
const approverContext = await createContext(browser, { config, userId: 'U-133' })
try {
  const requester = await loginAs(requesterContext, 'U-112', config)
  const approver = await loginAs(approverContext, 'U-133', config)
  const results: Array<{ alias: string; status: string; documents: number; hireDate: string; displayName: string }> = []
  const identityLinks: IdentityLink[] = []

  for (const alias of employees) {
    let state = readState(alias)
    if (!state) {
      const created = await e7.createDraft(requester, { alias, site: 'QA Phosphate R03 Site', hireDate: '2026-01-01' }, { config })
      if (!created.id) throw new Error(`E-7 did not return a draft id for ${alias}.`)
      state = readState(alias)
    }
    if (!state) throw new Error(`E-7 SQL read-back did not find a draft for ${alias}.`)
    if (!['submitted', 'approved'].includes(state.status)) {
      const submitted = await e7.submit(requester, { draftId: state.draftId, alias }, { config, evidence: 'shot', evidenceKey: `R04-E7-${alias}-submitted` })
      if (submitted.status < 200 || submitted.status >= 300) throw new Error(`E-7 submit returned ${submitted.status} for ${alias}.`)
      state = readState(alias)
    }
    if (!state) throw new Error(`E-7 SQL read-back lost the draft for ${alias}.`)
    if (state.status === 'submitted') {
      const approved = await e7.approve(approver, { draftId: state.draftId }, { config, evidence: 'shot', evidenceKey: `R04-E7-${alias}-approved` })
      if (approved.status < 200 || approved.status >= 300) throw new Error(`E-7 approval returned ${approved.status} for ${alias}.`)
      state = readState(alias)
    }
    if (!state || state.status !== 'approved' || !state.personId || !state.jobNumber) {
      throw new Error(`E-7 final read-back is incomplete for ${alias}: ${state?.status ?? 'missing'}.`)
    }
    identityLinks.push(state)
    results.push({ alias, status: state.status, documents: state.documents, hireDate: '2026-01-01 (DERIVED/QA)', displayName: `موظف اختبار ${alias}` })
    process.stdout.write(`E7 APPROVED ${alias} placeholder_documents=${state.documents}\n`)
  }

  await mkdir(`${config.runDir}/data`, { recursive: true })
  await writeFile(`${config.runDir}/data/e7-onboarding.json`, `${JSON.stringify({
    database: config.expectedDb,
    businessWrites: 'E-7 shared UI actions only',
    requester: { login: 'U-112', role: 'department_head + site_supervisor' },
    approver: { login: 'U-133', role: 'hr' },
    approved: results,
  }, null, 2)}\n`, { mode: 0o600 })
  await mkdir(privateDir, { recursive: true, mode: 0o700 })
  await writeFile(`${privateDir}/e7-identity-links.json`, `${JSON.stringify(identityLinks, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`E7 COMPLETE ${results.length}/${employees.length}\n`)
} finally {
  await closeContext(requesterContext)
  await closeContext(approverContext)
  await browser.close()
}
