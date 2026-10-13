import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p4, p7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('R2 P-7 continuation requires the guarded QB1 R2 clone.')
const runDir = config.runDir
const sourceFile = path.join(runDir, 'data', 'gx-b1-r2-first-p2.json')
const baseline = JSON.parse(readFileSync(sourceFile, 'utf8')) as {
  expectedActualByAlias: Array<{ alias: string; actual: { net: string } }>
}
const e20Baseline = baseline.expectedActualByAlias.find((row) => row.alias === 'E20')?.actual.net
const e25Baseline = baseline.expectedActualByAlias.find((row) => row.alias === 'E25')?.actual.net
assert.ok(e20Baseline && e25Baseline, 'First P-2 readback must include both E20 and E25 baseline nets.')

const actor = {
  maker: 'QA-GX-QB1-PAYROLL',
  approvalCapableMaker: 'QA-GX-QB1-HR',
  checker: 'U-133',
}
const period = '2026-07'
const people = { c16: 'موظف اختبار E20', positive: 'موظف اختبار E25' }
const categories = { deduction: 'استقطاع آخر', earning: 'QA مكافأة مشتقة GX-B1 R2' }

function units(value: string): bigint {
  const normalized = value.replaceAll(',', '').replaceAll('−', '-').replace(/[^\d.-]/g, '')
  const match = normalized.match(/-?\d+(?:\.\d{1,4})?/)
  if (!match) throw new Error(`P-4 returned an unparsable net value for ${period}.`)
  const negative = match[0].startsWith('-')
  const [whole = '0', fraction = ''] = match[0].replace(/^-/, '').split('.')
  const amount = BigInt(whole) * 10_000n + BigInt(`${fraction}0000`.slice(0, 4))
  return negative ? -amount : amount
}

const browser = await launchBrowser(config)
const makerContext = await createContext(browser, { config, userId: actor.maker })
const approvalMakerContext = await createContext(browser, { config, userId: actor.approvalCapableMaker })
const checkerContext = await createContext(browser, { config, userId: actor.checker })
let output: Record<string, unknown> = {}
try {
  const maker = await loginAs(makerContext, actor.maker, config)
  const approvalMaker = await loginAs(approvalMakerContext, actor.approvalCapableMaker, config)
  const checker = await loginAs(checkerContext, actor.checker, config)

  const e25Pending = await p4.readPayslip(checker, { person: people.positive, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E25-before-independent-approval' })
  assert.equal(units(e25Pending.net), units(e25Baseline), 'E25 +35 must remain pending with no effect before independent approval.')
  const e25Approval = await p7.approveAdjustment(checker, {
    personSearch: people.positive, targetPeriod: period, categoryLabel: categories.earning,
    reason: 'G-19 independent authorized U-133 checker approves E25 +35.0000 JOD',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E25-approved-by-U133' })
  assert.ok(e25Approval.status >= 200 && e25Approval.status < 300, 'U-133 UI approval must succeed for the pending +35 earning.')
  const e25Approved = await p4.readPayslip(checker, { person: people.positive, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E25-plus35-approved-by-U133' })
  assert.equal(units(e25Approved.net), units(e25Baseline) + 350_000n, 'Approved E25 earning must increase net by exactly 35.0000 JOD.')

  const e20Approved102 = await p4.readPayslip(maker, { person: people.c16, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E20-approved-minus102-before-edit' })
  assert.equal(units(e20Approved102.net), units(e20Baseline) - 1_020_000n, 'C16/E20 should currently reflect exactly one approved −102 adjustment.')
  const e20Edit = await p7.editComponent(maker, {
    personSearch: people.c16, filterPeriod: period, categoryLabel: categories.deduction,
    sign: -1, amount: '80.0000', targetPeriod: period,
    reason: 'G-19 edit approved C16 deduction to −80.0000 JOD; keep −102 effect until reapproval',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E20-edit-minus80-pending' })
  assert.ok(e20Edit.status >= 200 && e20Edit.status < 300)
  const e20EditPending = await p4.readPayslip(maker, { person: people.c16, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E20-edit-retains-minus102' })
  assert.equal(units(e20EditPending.net), units(e20Approved102.net), 'Editing an approved component must retain the old −102 effect until reapproval.')

  const e20Reapproval = await p7.approveAdjustment(approvalMaker, {
    personSearch: people.c16, targetPeriod: period, categoryLabel: categories.deduction,
    reason: 'G-19 independent HR checker reapproves edited C16 deduction −80.0000 JOD',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E20-reapproved-minus80' })
  assert.ok(e20Reapproval.status >= 200 && e20Reapproval.status < 300)
  const e20Reapproved80 = await p4.readPayslip(approvalMaker, { person: people.c16, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E20-reapproved-minus80' })
  assert.equal(units(e20Reapproved80.net), units(e20Baseline) - 800_000n, 'Reapproved E20 adjustment must apply exactly −80.0000 JOD.')

  const e20Cancel = await p7.cancelAdjustment(approvalMaker, {
    personSearch: people.c16, targetPeriod: period, categoryLabel: categories.deduction,
    reason: 'G-19 cancel edited C16 deduction; retain the approval and cancellation audit history',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E20-cancelled' })
  assert.ok(e20Cancel.status >= 200 && e20Cancel.status < 300)
  const e20Cancelled = await p4.readPayslip(approvalMaker, { person: people.c16, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E20-cancelled-zero-effect' })
  assert.equal(units(e20Cancelled.net), units(e20Baseline), 'Cancelling E20 must remove the adjustment effect and preserve baseline net.')

  const sql = readonlyQuery(`
    SELECT json_build_object(
      'database', current_database(),
      'records', COALESCE(json_agg(json_build_object(
        'alias', CASE WHEN p.name_ar LIKE '%E20%' THEN 'E20' WHEN p.name_ar LIKE '%E25%' THEN 'E25' ELSE 'unknown' END,
        'action', ae.action,
        'actor', CASE ua.login
          WHEN 'QA-GX-QB1-HR' THEN 'QA-GX-QB1-HR'
          WHEN 'QA-GX-QB1-PAYROLL' THEN 'QA-GX-QB1-PAYROLL'
          WHEN 'U-133' THEN 'U-133'
          ELSE 'other-role'
        END,
        'beforePresent', ae.before IS NOT NULL,
        'afterPresent', ae.after IS NOT NULL,
        'reasonPresent', length(trim(ae.reason)) >= 3
      ) ORDER BY p.name_ar, ae.at, ae.id), '[]'::json)
    )::text
      FROM public.audit_event ae
      JOIN public.user_account ua ON ua.id = ae.actor_id
      JOIN public.payslip_line pl ON pl.id = ae.entity_id
      JOIN public.payslip ps ON ps.id = pl.payslip_id
      JOIN public.person p ON p.id = ps.person_id
     WHERE ae.entity_type = 'payslip_line'
       AND pl.line_type = 'settlement_component'
       AND ps.period_ref = '2026-07'
       AND (p.name_ar LIKE '%E20%' OR p.name_ar LIKE '%E25%')
       AND pl.adjustment_id IS NOT NULL
  `, { name: 'gx-b1-r2-p7-complete-lifecycle-audit', config })
  if (!sql.result) throw new Error('P-7 final audit SQL readback returned no result.')
  const audit = JSON.parse(sql.result) as { database: string; records: Array<Record<string, unknown>> }
  assert.equal(audit.database, config.expectedDb)
  assert.equal(audit.records.length, 7, 'E20 create/approve/edit/reapprove/cancel and E25 create/approve must leave seven audit events.')
  assert.ok(audit.records.every((event) => event.afterPresent && event.reasonPresent), 'Every P-7 adjustment lifecycle event must preserve after-state and a reason.')
  assert.ok(audit.records.filter((event) => event.alias === 'E20').every((event) => event.beforePresent || event.action === 'create'))
  assert.deepEqual(
    audit.records.map(({ alias, action, actor }) => ({ alias, action, actor })),
    [
      { alias: 'E20', action: 'create', actor: actor.maker },
      { alias: 'E20', action: 'approve', actor: actor.approvalCapableMaker },
      { alias: 'E20', action: 'update', actor: actor.maker },
      { alias: 'E20', action: 'approve', actor: actor.approvalCapableMaker },
      { alias: 'E20', action: 'void', actor: actor.approvalCapableMaker },
      { alias: 'E25', action: 'create', actor: actor.approvalCapableMaker },
      { alias: 'E25', action: 'approve', actor: actor.checker },
    ],
    'Audit actor/action sequence should show distinct maker and checker identities for both adjustments.',
  )

  output = {
    database: config.expectedDb,
    period,
    checkerScopeReadback: 'gx-b1-r2-checker-scope-readback.json',
    actors: { maker: 'payroll_accountant', approvalCapableMaker: 'hr', independentChecker: 'hr U-133' },
    e25: {
      alias: 'E25', amount: '+35.0000', approvalStatus: e25Approval.status,
      nets: { baseline: e25Baseline, pending: e25Pending.net, approved: e25Approved.net },
    },
    e20: {
      alias: 'E20/C16', createAndInitialApproval: 'saved in the earlier lifecycle checkpoint', editStatus: e20Edit.status,
      reapprovalStatus: e20Reapproval.status, cancelStatus: e20Cancel.status,
      nets: { baseline: e20Baseline, approvedMinus102: e20Approved102.net, editPending: e20EditPending.net, reapprovedMinus80: e20Reapproved80.net, cancelled: e20Cancelled.net },
    },
    audit,
    sqlReadbackArtifact: path.relative(runDir, sql.path),
    actionsUsed: ['p4.readPayslip', 'p7.approveAdjustment', 'p7.editComponent', 'p7.cancelAdjustment'],
    capturedAt: new Date().toISOString(),
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true })
  writeFileSync(path.join(runDir, 'data', 'gx-b1-r2-p7-completion.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
} finally {
  await closeContext(makerContext)
  await closeContext(approvalMakerContext)
  await closeContext(checkerContext)
  await browser.close()
}

process.stdout.write(`${JSON.stringify(output)}\n`)
