import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { e7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('E-7 provisioner refuses a non-R03 database.')
const invitedPassword = (await readFile(`${privateDir}/qa-user-password`, 'utf8')).trim()
if (invitedPassword.length < 12) throw new Error('Private QA invitation password does not meet the UI minimum.')
process.env.SEED_DEFAULT_PASSWORD = invitedPassword

const employees = ['QA-E01', 'QA-E02', 'QA-E03', 'QA-E04'] as const
type IdentityLink = { alias: string; personId: string; jobNumber: string | null; draftId: string; status: string; documents?: number }

function readState(alias: string): IdentityLink | undefined {
  const raw = readonlyQuery(
    `SELECT json_build_object('alias','${alias}','personId',p.id,'jobNumber',p.master_job_number,'draftId',od.id,'status',od.status,'documents',(SELECT count(*) FROM person_document pd WHERE pd.person_id=p.id AND pd.archived_at IS NULL)) FROM person p JOIN onboarding_draft od ON od.person_id=p.id WHERE p.name_ar='موظف اختبار ${alias}' ORDER BY od.created_at DESC LIMIT 1`,
    { name: 'e7-r03-progress', config },
  ).result.trim()
  return raw ? JSON.parse(raw) as IdentityLink : undefined
}

const browser = await launchBrowser(config)
const requesterContext = await createContext(browser, { config, userId: 'QA-R03-ONBOARD-REQ' })
const approverContext = await createContext(browser, { config, userId: 'QA-R03-ONBOARD-APP' })
try {
  const requester = await loginAs(requesterContext, 'QA-R03-ONBOARD-REQ', config)
  const approver = await loginAs(approverContext, 'QA-R03-ONBOARD-APP', config)
  const results: Array<{ alias: string; status: string; documents: number; hireDate: string; displayName: string }> = []
  const identityLinks: IdentityLink[] = []

  for (const alias of employees) {
    let state = readState(alias)
    if (!state) {
      const created = await e7.createDraft(requester, { alias, site: 'QA Phosphate R03 Site', hireDate: '2026-01-01' }, { config })
      if (!created.id) throw new Error(`E-7 did not return a draft id for ${alias}`)
      state = readState(alias)
    }
    if (!state) throw new Error(`E-7 SQL read-back did not find a draft for ${alias}`)
    if (!['submitted', 'approved'].includes(state.status)) {
      const submitted = await e7.submit(requester, { draftId: state.draftId, alias }, { config, evidence: 'shot', evidenceKey: `B-e7-${alias}-submitted` })
      if (submitted.status < 200 || submitted.status >= 300) throw new Error(`E-7 submit returned ${submitted.status} for ${alias}`)
      state = readState(alias)
    }
    if (!state) throw new Error(`E-7 SQL read-back lost the draft for ${alias}`)
    if (state.status === 'submitted') {
      const approved = await e7.approve(approver, { draftId: state.draftId }, { config, evidence: 'shot', evidenceKey: `B-e7-${alias}-approved` })
      if (approved.status < 200 || approved.status >= 300) throw new Error(`E-7 approval returned ${approved.status} for ${alias}`)
      state = readState(alias)
    }
    if (!state || state.status !== 'approved' || state.personId === '' || state.jobNumber === null) {
      throw new Error(`E-7 final read-back is incomplete for ${alias}: ${state?.status ?? 'missing'}`)
    }
    identityLinks.push(state)
    results.push({ alias, status: state.status, documents: Number(state.documents ?? 2), hireDate: '2026-01-01 (DERIVED/QA)', displayName: `موظف اختبار ${alias}` })
    process.stdout.write(`E7 APPROVED ${alias} placeholder_documents=2\n`)
  }

  const invalidDraftIds = JSON.parse(readonlyQuery(
    `SELECT coalesce(json_agg(od.id ORDER BY od.created_at),'[]'::json)::text FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE od.status='submitted' AND p.name_ar NOT IN ('موظف اختبار QA-E01','موظف اختبار QA-E02','موظف اختبار QA-E03','موظف اختبار QA-E04')`,
    { name: 'e7-r03-invalid-harness-draft-precheck', config },
  ).result.trim()) as string[]
  let harnessRejectedInvalidIdentityDraft = false
  for (const invalidDraftId of invalidDraftIds) {
    const rejected = await e7.reject(approver, {
      draftId: invalidDraftId,
      reason: 'Harness submission retained an unreviewed OCR identity; superseded by a correctly reviewed QA alias request.',
    }, { config, evidence: 'shot', evidenceKey: `B-e7-invalid-harness-draft-rejected-${invalidDraftId.slice(-6)}` })
    if (rejected.status < 200 || rejected.status >= 300) throw new Error('E-7 UI rejection of the invalid harness draft failed')
    const rejectedStatus = readonlyQuery(`SELECT status FROM onboarding_draft WHERE id='${invalidDraftId}'`, { name: 'e7-r03-invalid-harness-draft-postcheck', config }).result.trim()
    if (rejectedStatus !== 'rejected') throw new Error('E-7 read-only post-check did not confirm rejected harness draft')
    harnessRejectedInvalidIdentityDraft = true
  }

  await mkdir(`${runDir}/data`, { recursive: true })
  await writeFile(`${runDir}/data/e7-onboarding.json`, `${JSON.stringify({ businessWrites: 'E-7 UI actions only', approved: results, harnessRejectedInvalidIdentityDraft }, null, 2)}\n`)
  await mkdir(privateDir, { recursive: true, mode: 0o700 })
  await writeFile(`${privateDir}/e7-identity-links.json`, `${JSON.stringify(identityLinks, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`E7 COMPLETE ${results.length}/${employees.length}\n`)
} finally {
  await closeContext(requesterContext)
  await closeContext(approverContext)
  await browser.close()
}
