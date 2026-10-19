// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t7 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const outputPath = `${runDir}/data/unauthorised-ot-decisions.json`
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E20 OT decisions refuse a non-E20 QA database.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const aliasByName = new Map(reference.employees.flatMap((item) =>
  item.alias?.value && item.name?.value ? [[item.name.value, item.alias.value] as const] : [],
))
const julyAttendanceDates = new Set(Array.from({ length: 31 }, (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })

function save(results: Array<Record<string, unknown>>) {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify({ build_commit: buildCommit, actor_role: 'project_manager_reviewer', kind: 'unauthorised_overtime', resolution: 'accepted_unauthorised', business_reason: 'Required authorization is absent; review acknowledgement does not grant or pay overtime.', items: results }, null, 2)}\n`, { mode: 0o600 })
}

try {
  const page = await loginAs(context, 'U-140', config)
  const list = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }, { config })
  const targetItems = list.rows.flatMap((row) => {
    const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
    const date = typeof subject.entry_date === 'string' ? subject.entry_date : ''
    const alias = aliasByName.get(String(row.person_name_ar ?? ''))
    if (row.status !== 'open' || !julyAttendanceDates.has(date) || !alias) return []
    const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
    return [{ id: row.id, alias, date, seconds: Number(evidence.unauthorised_seconds ?? 0) }]
  })
  const previous = existsSync(outputPath)
    ? (JSON.parse(readFileSync(outputPath, 'utf8')) as { items?: Array<Record<string, unknown>> }).items ?? []
    : []
  const results = [...previous]
  const decided = new Set(results.map((item) => `${item.alias}|${item.date}|${item.kind}|${item.unauthorizedSeconds}`))
  const sequences = new Map<string, number>()
  for (const target of targetItems) {
    const group = `${target.alias}|${target.date}|unauthorised_overtime`
    const sequence = (sequences.get(group) ?? 0) + 1
    sequences.set(group, sequence)
    const key = `${group}|${target.seconds}`
    if (decided.has(key)) continue
    const detail = await t7.openItem(page, { id: target.id }, { config })
    const evidence = detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}
    if (detail.status !== 'open' || evidence.policy !== 'required' || evidence.policy_note !== 'no_authorisation' ||
        !Array.isArray(detail.admissible_resolutions) || !detail.admissible_resolutions.includes('accepted_unauthorised')) {
      throw new Error(`T-7 ${target.alias} ${target.date} did not offer accepted_unauthorised for a required/no-authorization item; it was left unchanged.`)
    }
    const result = await t7.resolveItem(page, { resolution: 'accepted_unauthorised' }, { config })
    if (result.status < 200 || result.status >= 300) throw new Error(`T-7 ${target.alias} ${target.date} resolution returned HTTP ${result.status}.`)
    const item = {
      alias: target.alias, date: target.date, kind: 'unauthorised_overtime', sequence,
      unauthorizedSeconds: target.seconds, policy: 'required', policyNote: 'no_authorisation',
      decision: 'accepted_unauthorised', httpStatus: result.status,
      businessReason: 'No authorization exists. This records the exception for review; no overtime is granted or paid.',
    }
    results.push(item)
    decided.add(key)
    save(results)
  }
  process.stdout.write(`${JSON.stringify({ build_commit: buildCommit, decisionRecordCount: results.length, e20Items: results.filter((item) => item.alias === 'E20') })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
