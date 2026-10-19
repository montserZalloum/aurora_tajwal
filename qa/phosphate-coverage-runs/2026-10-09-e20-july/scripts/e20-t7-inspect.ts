// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t7 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E20 T-7 inspection refuses a non-E20 QA database.')

const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const aliasByName = new Map(reference.employees.flatMap((item) =>
  item.alias?.value && item.name?.value ? [[item.name.value, item.alias.value] as const] : [],
))
const e20DisplayName = reference.employees.find((item) => item.alias?.value === 'E20')?.name?.value
if (!e20DisplayName) throw new Error('E20 source reference name unavailable for in-memory T-7 matching.')
const kinds = ['unauthorised_overtime', 'unpaired_punch']
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })

try {
  const page = await loginAs(context, 'U-140', config)
  const output: Array<Record<string, unknown>> = []
  for (const kind of kinds) {
    const list = await t7.listQueueByKind(page, { kind, siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }, { config })
    const e20Rows = list.rows.flatMap((item) => {
      const subject = item.subject_ref && typeof item.subject_ref === 'object' ? item.subject_ref as Record<string, unknown> : {}
      const dateFields = Object.fromEntries(Object.entries(subject).filter(([, value]) =>
        typeof value === 'string' && /^2026-07-/.test(value),
      ))
      const serialized = JSON.stringify(item)
      const alias = aliasByName.get(String(item.person_name_ar ?? '')) ?? (serialized.includes(e20DisplayName) ? 'E20' : undefined)
      return alias === 'E20' ? [{ item, subject, alias, dateFields }] : []
    })
    for (const row of e20Rows) {
      const date = Object.values(row.dateFields).find((value) => typeof value === 'string' && /^2026-07-\d{2}(?:$|T)/.test(value))
      const item = row.item
      if (item.status !== 'open' || typeof date !== 'string') {
        output.push({ alias: row.alias, kind, status: item.status, subjectFieldNames: Object.keys(row.subject).sort(), dateFields: row.dateFields })
        continue
      }
      const detail = await t7.openItem(page, { id: item.id }, { config })
      const evidence = detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}
      output.push({
        alias: row.alias,
        date,
        kind,
        status: detail.status,
        policy: typeof evidence.policy === 'string' ? evidence.policy : null,
        policyNote: typeof evidence.policy_note === 'string' ? evidence.policy_note : null,
        unauthorisedSeconds: typeof evidence.unauthorised_seconds === 'number' ? evidence.unauthorised_seconds : null,
        admissibleResolutions: Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : [],
        evidenceFieldNames: Object.keys(evidence).filter((key) => !/(id|name|employee|person|badge|code)$/i.test(key)).sort(),
      })
    }
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-t7-inspection.json`, `${JSON.stringify({ build_commit: buildCommit, actor_role: 'project_manager_reviewer', items: output }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ build_commit: buildCommit, items: output })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
