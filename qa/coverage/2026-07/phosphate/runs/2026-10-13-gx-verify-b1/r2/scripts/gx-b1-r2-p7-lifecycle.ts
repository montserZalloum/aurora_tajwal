import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a6, p4, p7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

// Historical interrupted runner: initial assertions passed, then the assumed U-140
// checker UI was unavailable. gx-b1-r2-p7-continue.ts completed with scoped U-133.
// Retain this source as provenance; replay would repeat already-recorded money writes.
throw new Error('Historical interrupted P-7 runner: do not execute. See p7-initial-checkpoints/completion evidence and use a fresh isolated scenario.')

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('GX-B1 R2 P-7 lifecycle requires the guarded QB1 R2 clone.')
const runDir = config.runDir
const sourceRunDir = path.resolve(runDir, '..')
const actors = {
  maker: 'QA-GX-QB1-PAYROLL',
  checker: 'QA-GX-QB1-HR',
  projectManager: 'U-140',
}
const people = {
  c16: { alias: 'E20', search: 'موظف اختبار E20' },
  positive: { alias: 'E25', search: 'موظف اختبار E25' },
}
const period = '2026-07'

function units(value: string): bigint {
  const normalized = value.replaceAll(',', '').replaceAll('−', '-').replace(/[^\d.-]/g, '')
  const match = normalized.match(/-?\d+(?:\.\d{1,4})?/)
  if (!match) throw new Error(`P-4 returned an unparsable net value for ${period}.`)
  const negative = match[0].startsWith('-')
  const [whole = '0', fraction = ''] = match[0].replace(/^-/, '').split('.')
  const amount = BigInt(whole) * 10_000n + BigInt(`${fraction}0000`.slice(0, 4))
  return negative ? -amount : amount
}

function textForCategory(row: Record<string, string>): string {
  const value = row.name ?? row['الفئة'] ?? ''
  return value.trim()
}

function signedLookup(row: Record<string, string>, sign: 1 | -1): boolean {
  const value = row.sign ?? row['اتجاه السطر'] ?? ''
  return sign === -1 ? value.includes('يُخصم') : value.includes('يُضاف')
}

const browser = await launchBrowser(config)
const makerContext = await createContext(browser, { config, userId: actors.maker })
const checkerContext = await createContext(browser, { config, userId: actors.checker })
const pmContext = await createContext(browser, { config, userId: actors.projectManager })
let result: Record<string, unknown> = {}
try {
  const maker = await loginAs(makerContext, actors.maker, config)
  const checker = await loginAs(checkerContext, actors.checker, config)
  const pm = await loginAs(pmContext, actors.projectManager, config)

  let lookupRows = await a6.readLookup(checker, { domain: 'settlement-categories', label: 'فئات التسويات' }, { config, evidence: 'none' })
  const negativeCategory = lookupRows.find((row) => textForCategory(row) && signedLookup(row, -1))
  assert.ok(negativeCategory, `A-6 must show at least one active deduction category with sign −1. Visible category rows: ${JSON.stringify(lookupRows)}`)
  const derivedEarningLabel = 'QA مكافأة مشتقة GX-B1 R2'
  let positiveCategory = lookupRows.find((row) => textForCategory(row) === derivedEarningLabel && signedLookup(row, 1))
  let earningCategorySetup: Record<string, unknown> = { existedBefore: !!positiveCategory, category: derivedEarningLabel, sign: 1 }
  if (!positiveCategory) {
    const created = await a6.createLookup(checker, {
      domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة',
      nameAr: derivedEarningLabel, sign: 1,
    }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-A6-derived-earning-category' })
    assert.ok(created.status >= 200 && created.status < 300, 'HR must create the derived +1 A-6 category through the product action.')
    lookupRows = await a6.readLookup(checker, { domain: 'settlement-categories', label: 'فئات التسويات' }, { config, evidence: 'none' })
    positiveCategory = lookupRows.find((row) => textForCategory(row) === derivedEarningLabel && signedLookup(row, 1))
    assert.ok(positiveCategory, 'A-6 readback must show the new active +1 earning category.')
    earningCategorySetup = { existedBefore: false, createStatus: created.status, category: derivedEarningLabel, sign: 1 }
  }
  const negativeLabel = textForCategory(negativeCategory)
  const positiveLabel = textForCategory(positiveCategory)

  const categoryNameSql = derivedEarningLabel.replaceAll("'", "''")
  const categoryReadbackSql = `
    SELECT json_build_object(
      'database', current_database(),
      'category', (SELECT json_build_object('name', sc.name_ar, 'sign', sc.sign, 'active', sc.archived_at IS NULL)
                    FROM settlement_category sc WHERE sc.name_ar='${categoryNameSql}'),
      'createActor', (SELECT ua.login FROM audit_event ae JOIN user_account ua ON ua.id=ae.actor_id
                       JOIN settlement_category sc ON sc.id=ae.entity_id
                      WHERE ae.entity_type='settlement_category' AND ae.action='create' AND sc.name_ar='${categoryNameSql}'
                      ORDER BY ae.at DESC, ae.id DESC LIMIT 1)
    )::text`
  const categoryReadback = readonlyQuery(categoryReadbackSql, { name: 'gx-b1-r2-a6-derived-category-readback', config })
  if (!categoryReadback.result) throw new Error('A-6 derived-category SQL readback returned no result.')
  const categoryEvidence = JSON.parse(categoryReadback.result) as { database: string; category: { name: string; sign: number; active: boolean }; createActor: string | null }
  assert.equal(categoryEvidence.database, config.expectedDb)
  assert.deepEqual(categoryEvidence.category, { name: derivedEarningLabel, sign: 1, active: true })
  assert.equal(categoryEvidence.createActor, actors.checker)
  writeFileSync(path.join(runDir, 'data', 'gx-b1-r2-a6-derived-earning-category.json'), `${JSON.stringify({ ...earningCategorySetup, readback: categoryEvidence, sqlReadbackArtifact: path.relative(runDir, categoryReadback.path) }, null, 2)}\n`, { mode: 0o600 })

  const c16Before = await p4.readPayslip(maker, { person: people.c16.search, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E20-before-adjustment' })
  const c16Create = await p7.addComponent(maker, {
    personSearch: people.c16.search, categoryLabel: negativeLabel, sign: -1, amount: '102.0000', targetPeriod: period,
    reason: 'C16 one-off July deduction −102.0000 JOD per G-19',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E20-minus102-pending' })
  const c16Pending = await p4.readPayslip(maker, { person: people.c16.search, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E20-pending-no-effect' })
  assert.equal(units(c16Pending.net), units(c16Before.net), 'Pending C16 adjustment must have no P-4 net effect.')
  const c16MakerAttempt = await p7.probeDirectApprovalRefusal(maker, {
    id: c16Create.id, personSearch: people.c16.search, categoryLabel: negativeLabel, targetPeriod: period,
    reason: 'G-19 maker approval refusal probe',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E20-maker-approval-refusal' })
  assert.equal(c16MakerAttempt.status, 403, 'Payroll maker approval should be refused by the current owning-role permission set.')
  await p7.approveAdjustment(checker, { id: c16Create.id, reason: 'G-19 independent HR checker approval' }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E20-approved-minus102' })
  const c16Approved = await p4.readPayslip(checker, { person: people.c16.search, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E20-approved-minus102' })
  assert.equal(units(c16Approved.net), units(c16Before.net) - 1_020_000n, 'Approved C16 deduction should reduce net by exactly 102.0000 JOD.')

  const positiveBefore = await p4.readPayslip(checker, { person: people.positive.search, month: period }, { config, evidence: 'none' })
  const positiveCreate = await p7.addComponent(checker, {
    personSearch: people.positive.search, categoryLabel: positiveLabel, sign: 1, amount: '35.0000', targetPeriod: period,
    reason: 'DERIVED QA one-off earning +35.0000 JOD for G-19 maker/checker separation',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E25-plus35-pending' })
  const positivePending = await p4.readPayslip(checker, { person: people.positive.search, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E25-plus35-pending-no-effect' })
  assert.equal(units(positivePending.net), units(positiveBefore.net), 'Pending positive earning must have no P-4 net effect.')
  const selfApproval = await p7.probeDirectApprovalRefusal(checker, {
    id: positiveCreate.id, personSearch: people.positive.search, categoryLabel: positiveLabel, targetPeriod: period,
    reason: 'G-19 same-actor approval refusal probe',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E25-self-approval-refusal' })
  assert.equal(selfApproval.status, 409, 'Approval-capable adjustment maker must be refused by the same-actor rule.')
  assert.equal(selfApproval.code, 'SameActor')
  const positiveApprove = await p7.approveAdjustment(pm, { id: positiveCreate.id, reason: 'G-19 independent project-manager checker approval' }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E25-plus35-approved' })
  const positiveApproved = await p4.readPayslip(pm, { person: people.positive.search, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E25-plus35-approved' })
  assert.equal(units(positiveApproved.net), units(positiveBefore.net) + 350_000n, 'Approved positive adjustment should raise net by exactly 35.0000 JOD.')

  const c16Edit = await p7.editComponent(maker, {
    id: c16Create.id, personSearch: people.c16.search, filterPeriod: period, categoryLabel: negativeLabel,
    sign: -1, amount: '80.0000', targetPeriod: period,
    reason: 'G-19 edit approved deduction to −80.0000 JOD; prior effect stays pending reapproval',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E20-edit-minus80-pending' })
  const c16EditPending = await p4.readPayslip(maker, { person: people.c16.search, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E20-edit-keeps-minus102' })
  assert.equal(units(c16EditPending.net), units(c16Approved.net), 'Editing approved C16 must preserve the prior effect until reapproval.')
  await p7.approveAdjustment(checker, { id: c16Create.id, reason: 'G-19 checker reapproval of edited −80.0000 JOD deduction' }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E20-reapproved-minus80' })
  const c16Reapproved = await p4.readPayslip(checker, { person: people.c16.search, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E20-reapproved-minus80' })
  assert.equal(units(c16Reapproved.net), units(c16Before.net) - 800_000n, 'Reapproved edit should apply the new −80.0000 JOD amount.')

  const c16Cancel = await p7.cancelAdjustment(checker, { id: c16Create.id, reason: 'G-19 cancel edited C16 one-off deduction; preserve audit history' }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E20-cancelled' })
  const c16Cancelled = await p4.readPayslip(checker, { person: people.c16.search, month: period }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E20-cancelled-zero-effect' })
  assert.equal(units(c16Cancelled.net), units(c16Before.net), 'Cancelling C16 should remove its net effect while retaining history.')

  const ids = [c16Create.id, positiveCreate.id]
  const idSql = `ARRAY[${ids.map((id) => `'${id.replaceAll("'", "''")}'`).join(',')}]::text[]`
  const audit = readonlyQuery(`
    SELECT json_build_object(
      'database', current_database(),
      'records', COALESCE(json_agg(json_build_object(
        'alias', CASE WHEN p.name_ar LIKE '%E20%' THEN 'E20' WHEN p.name_ar LIKE '%E25%' THEN 'E25' ELSE 'unknown' END,
        'action', ae.action,
        'actorLogin', ua.login,
        'hasBefore', ae.before IS NOT NULL,
        'hasAfter', ae.after IS NOT NULL,
        'reasonPresent', length(trim(ae.reason)) >= 3,
        'reason', ae.reason
      ) ORDER BY ae.at, ae.id), '[]'::json)
    )::text
    FROM audit_event ae
    JOIN user_account ua ON ua.id=ae.actor_id
    LEFT JOIN payslip_line pl ON pl.id=ae.entity_id
    LEFT JOIN payslip ps ON ps.id=pl.payslip_id
    LEFT JOIN person p ON p.id=ps.person_id
    WHERE ae.entity_type='payslip_line' AND ae.entity_id = ANY(${idSql})`,
  { name: 'gx-b1-r2-p7-lifecycle-audit-readback', config })
  if (!audit.result) throw new Error('P-7 lifecycle audit SQL readback returned no result.')
  const auditReadback = JSON.parse(audit.result) as { database: string; records: Array<Record<string, unknown>> }
  assert.equal(auditReadback.database, config.expectedDb)
  assert.equal(auditReadback.records.length, 7, 'C16 create/approve/edit/reapprove/cancel and E25 create/approve should leave seven lifecycle audit events.')
  assert.ok(auditReadback.records.every((row) => row.actorLogin && row.hasAfter && row.reasonPresent))
  const output = {
    database: config.expectedDb,
    actors: { maker: 'payroll_accountant', checker: 'hr', positiveApproval: 'project_manager' },
    period,
    categories: { deduction: negativeLabel, earning: positiveLabel },
    c16: {
      alias: people.c16.alias, createStatus: c16Create.status, makerApprovalRefusal: c16MakerAttempt,
      nets: { before: c16Before.net, pending: c16Pending.net, approvedMinus102: c16Approved.net, editPending: c16EditPending.net,
        reapprovedMinus80: c16Reapproved.net, cancelled: c16Cancelled.net },
      editStatus: c16Edit.status, cancelStatus: c16Cancel.status,
    },
    positive: {
      alias: people.positive.alias, amount: '+35.0000', createStatus: positiveCreate.status,
      sameActorRefusal: selfApproval, approvalStatus: positiveApprove.status,
      nets: { before: positiveBefore.net, pending: positivePending.net, approved: positiveApproved.net },
    },
    audit: auditReadback,
    sqlReadbackArtifact: path.relative(runDir, audit.path),
    actionsUsed: [
      'a6.readLookup', 'p4.readPayslip', 'p7.addComponent', 'p7.probeDirectApprovalRefusal',
      'p7.approveAdjustment', 'p7.editComponent', 'p7.cancelAdjustment',
    ],
    capturedAt: new Date().toISOString(),
  }
  if (auditReadback.records.length === 7) {
    mkdirSync(path.join(runDir, 'data'), { recursive: true })
    writeFileSync(path.join(runDir, 'data', 'gx-b1-r2-p7-lifecycle.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
    result = output
  }
} finally {
  await closeContext(makerContext)
  await closeContext(checkerContext)
  await closeContext(pmContext)
  await browser.close()
}

process.stdout.write(`${JSON.stringify({ database: result.database, c16: result.c16, positive: result.positive, auditEvents: (result.audit as { records?: unknown[] } | undefined)?.records?.length })}\n`)
