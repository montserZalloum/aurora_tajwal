// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// E-9 post/replay retest for the existing E40 advance plan on isolated DB B.
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/db.js'
import { ProductError, HarnessError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/errors.js'
import * as e9 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/e9.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_b') throw new Error('S5 mutations require guarded DB B.')
const batch = 'PHOS-JUL26-OPENING-01'
const sourceRef = 'PHOS-JUL26-E40-ADV-OPEN'
const reason = 'July opening advance posting verified against the reconciled source schedule.'

function readback() {
  const sql = `SELECT json_build_object(
    'batchCount',(SELECT count(*)::int FROM opening_balance_batch WHERE label_ar='${batch}'),
    'batchStatus',(SELECT status FROM opening_balance_batch WHERE label_ar='${batch}' ORDER BY id LIMIT 1),
    'asOfDate',(SELECT as_of_date::text FROM opening_balance_batch WHERE label_ar='${batch}' ORDER BY id LIMIT 1),
    'planCount',(SELECT count(*)::int FROM opening_balance_plan WHERE source_ref='${sourceRef}'),
    'planStatus',(SELECT status FROM opening_balance_plan WHERE source_ref='${sourceRef}' ORDER BY id LIMIT 1),
    'advanceCount',(SELECT count(*)::int FROM advance a JOIN opening_balance_plan p ON p.id=a.opening_balance_plan_id WHERE p.source_ref='${sourceRef}'),
    'advanceInstallmentCount',(SELECT count(*)::int FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id JOIN opening_balance_plan p ON p.id=a.opening_balance_plan_id WHERE p.source_ref='${sourceRef}'),
    'advanceInstallments',(SELECT COALESCE(json_agg(json_build_object('sequence',ai.sequence,'duePeriod',ai.due_period::text,'amount',ai.amount::text,'migrationPosted',ai.migration_posted) ORDER BY ai.sequence),'[]'::json) FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id JOIN opening_balance_plan p ON p.id=a.opening_balance_plan_id WHERE p.source_ref='${sourceRef}'),
    'planAuditApplyCount',(SELECT count(*)::int FROM audit_event ae JOIN opening_balance_plan p ON p.id=ae.entity_id WHERE p.source_ref='${sourceRef}' AND ae.entity_type='opening_balance_plan' AND ae.action='apply'),
    'batchAuditApplyCount',(SELECT count(*)::int FROM audit_event ae JOIN opening_balance_batch b ON b.id=ae.entity_id WHERE b.label_ar='${batch}' AND ae.entity_type='opening_balance_batch' AND ae.action='apply')
  )::text`
  const raw = executePsql(config, `BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`, { applicationName: 'tajwal-e2e-s5-opening-readback' }).split(/\r?\n/).filter(Boolean)
  if (raw[0] !== config.expectedDb) throw new Error('S5 readback connected to an unexpected database.')
  return JSON.parse(raw[1] ?? '{}') as Record<string, unknown>
}

function failure(error: unknown): Record<string, unknown> {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
    const raw = [payload.message_ar, payload.messageAr, payload.message, error.message].find(value => typeof value === 'string') as string | undefined
    return { class: 'product', kind: error.kind, status: error.status ?? null, code: String(payload.code ?? ''), message: (raw ?? '').replace(/[0-9a-f-]{24,}/gi, '[masked]').replace(/[0-9]{6,}/g, '[masked]'), detailKeys: Object.keys(details).sort() }
  }
  if (error instanceof HarnessError) {
    const cause = error.cause instanceof Error ? error.cause.message : ''
    return { class: 'harness', kind: error.kind, safeCause: cause.replace(/[0-9a-f-]{24,}/gi, '[masked]').replace(/[0-9]{6,}/g, '[masked]').slice(0, 1200) }
  }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

const before = readback()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const uiBefore = await e9.readWorkbench(page, { batch }, { config })
  let firstPost: Record<string, unknown>
  let replay: Record<string, unknown> | null = null
  try {
    const posted = await e9.postBatch(page, { batch, reason }, { config })
    firstPost = { status: posted.status, verdict: 'posted' }
    replay = await e9.probePostBatchIdempotency(page, { batch, reason }, { config })
  } catch (error) {
    firstPost = { verdict: 'refused_or_harness_error', ...failure(error) }
  }
  const uiAfter = await e9.readWorkbench(page, { batch }, { config })
  const after = readback()
  const evidence = { buildCommit, database: config.expectedDb, actorRole: 'Payroll', alias: 'E40', batch, sourceRef, uiBefore, firstPost, replay, uiAfter, before, after }
  writeFileSync(`${config.runDir}/data/s5-opening-balance.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, actorRole: 'Payroll', alias: 'E40', firstPost, replay, asOfDateShown: uiAfter.asOfDateShown, asOfDateText: uiAfter.asOfDateText, after })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
