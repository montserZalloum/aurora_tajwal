// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// E20 setup through the shared E-2 and A-7 actions; employee keys remain in memory only.
import { appendFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/browser.ts'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/auth.ts'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/config.ts'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/sql.ts'
import { ammanTimestamp } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/evidence.ts'
import { a7, e2 } from '@tajwal/e2e/actions'

const buildCommit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
const config = loadConfig()
const employee = JSON.parse(readonlyQuery(
  `SELECT json_build_object('id', p.id, 'job', p.master_job_number)
   FROM person p WHERE EXISTS (
     SELECT 1 FROM punch_event pe WHERE pe.person_id = p.id AND pe.raw_badge = 'PHO-E20'
   ) ORDER BY p.id LIMIT 1`,
  { name: 'e20-setup-key-private', config },
).result) as { id: string; job: string }
const evidenceDirectory = process.env.E20_EVIDENCE_DIR
if (!evidenceDirectory) throw new Error('Set E20_EVIDENCE_DIR to the E20 run data directory.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const hireDateStarted = ammanTimestamp()
  const hireDateResult = await e2.correctHireDate(page, {
    person: employee.job,
    personId: employee.id,
    hireDate: '2026-06-30',
    reason: 'workbook has no hire date; client input C17 pending',
  }, { config })
  const hireDateStatus = hireDateResult.status
  const hireDateReadback = hireDateStatus === 'unchanged' ? hireDateResult.previousHireDate : hireDateResult.hireDate
  if ((hireDateStatus !== 'unchanged' && (hireDateStatus < 200 || hireDateStatus >= 300)) || hireDateReadback !== '2026-06-30') {
    throw new Error('E-2 hire-date setup did not save and freshly read back the authorized workaround.')
  }
  const hireDateEvidence = {
    build_commit: buildCommit,
    alias: 'E20',
    actor: 'U-133/HR',
    screen: 'E-2',
    status: hireDateStatus,
    previous_hire_date: hireDateResult.previousHireDate,
    hire_date: hireDateReadback,
    reason: 'workbook has no hire date; client input C17 pending',
    readback: 'fresh E-2 UI value',
  }
  writeFileSync(path.join(evidenceDirectory, 'e20-hire-date-setup.json'), `${JSON.stringify(hireDateEvidence, null, 2)}\n`, { mode: 0o600 })
  const hireDateFinished = ammanTimestamp()
  appendFileSync(path.join(evidenceDirectory, '..', 'journey-log.md'),
    `| ${hireDateStarted} – ${hireDateFinished} | U-133/HR | E-2 | correctHireDate | Set 2026-06-30 with the workbook-missing-date reason | Fresh E-2 read-back confirmed 2026-06-30 (${hireDateStatus}) | data/e20-hire-date-setup.json | PASS |\n`,
  { encoding: 'utf8', mode: 0o600 })

  const before = await a7.readTypeTiers(page, { typeCode: 'ANNUAL' }, { config })
  const complete = before.tiers.length === 1
    && before.tiers[0]?.fromDay === 1
    && before.tiers[0]?.toDay === null
    && Number(before.tiers[0]?.percentage) === 100
    && before.tiers[0]?.conditionKind === 'none'
  let tierSave: { status: number | 'unchanged'; tierCount: number }
  if (complete) {
    tierSave = { status: 'unchanged', tierCount: before.tiers.length }
  } else {
    const evidenceConfig = { ...config, runDir: path.dirname(evidenceDirectory) }
    const saved = await a7.saveTypeTiers(page, {
      typeCode: 'ANNUAL',
      tiers: [{ fromDay: 1, toDay: null, percentage: '100.00', conditionKind: 'none', evidenceRequired: false }],
    }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'e20-a7-annual-paid-schedule' })
    tierSave = { status: saved.status, tierCount: saved.tierCount }
  }
  const after = await a7.readTypeTiers(page, { typeCode: 'ANNUAL' }, { config })
  const verified = after.tiers.length === 1
    && after.tiers[0]?.fromDay === 1
    && after.tiers[0]?.toDay === null
    && Number(after.tiers[0]?.percentage) === 100
    && after.tiers[0]?.conditionKind === 'none'
  if (!verified) throw new Error('A-7 annual leave did not read back as one complete 100% open-ended tier.')
  const leaveEvidence = {
    build_commit: buildCommit,
    actor: 'U-133/HR',
    screen: 'A-7',
    leave_type: 'ANNUAL',
    prior_tiers: before.tiers,
    save_status: tierSave.status,
    tier_count: tierSave.tierCount,
    current_tiers: after.tiers,
    verified,
    written_rule: 'PD-698: empty schedule is incomplete; PRD §5.5.4 and annual-tier gate specify the normal paid annual tier at 100.00%.',
  }
  writeFileSync(path.join(evidenceDirectory, 'annual-leave-tier-setup.json'), `${JSON.stringify(leaveEvidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ hireDate: { status: hireDateStatus, previous: hireDateResult.previousHireDate, current: hireDateReadback }, annualTiers: after.tiers, verified })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
