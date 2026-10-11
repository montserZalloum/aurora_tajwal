// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// S7 mutations use A-7/P-5 UI business actions; only aliases and rule outcomes are persisted.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/errors.js'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/db.js'
import * as a7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/a7.js'
import * as p5 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p5.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S7 mutations require guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const names = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]})", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const personName = names.E40
if (!personName) throw new Error('E40 in-memory selector mapping missing.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
function errorEvidence(error: unknown, scrubName: string) {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const rawMessage = [payload.messageAr, payload.message_ar, payload.message, error.message].find(value => typeof value === 'string') as string | undefined
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
    return { class: 'product', kind: error.kind, status: error.status ?? null, code: String(payload.code ?? ''), fixLink: typeof details.fix_link === 'string' ? details.fix_link : null, message: (rawMessage ?? '').replaceAll(scrubName, 'E40').replace(/[0-9]{6,}/g, '[masked]') }
  }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const types = await a7.readTypes(page, {}, { config })
  const annual = types.types.find(row => row.code === 'ANNUAL')
  if (!annual) throw new HarnessError('CONFIGURATION', 'A-7 ANNUAL fixture is absent.')

  let emptyScheduleRefusal: Record<string, unknown>
  try {
    const response = await a7.saveTypeTiers(page, { typeCode: 'ANNUAL', tiers: [], replaceExisting: true }, { config })
    emptyScheduleRefusal = { verdict: 'unexpectedly_saved', status: response.status, tierCount: response.tierCount }
  } catch (error) {
    emptyScheduleRefusal = { verdict: 'refused', ...errorEvidence(error, personName) }
  }

  const unpaidCode = annual.code
  const unpaidName = annual.name
  let createWithTier: Record<string, unknown>
  try {
    const created = await a7.createType(page, {
      code: 'PFQA0',
      name: 'اختبار إجازة غير مدفوعة صفرية',
      annualEntitlement: '14',
      accrualRule: 'annual_grant',
      windowKind: 'per_request',
      carriesOver: false,
      expiresWithContractYear: false,
      balanceCap: null,
      requiresDocument: false,
      directGrant: false,
      countsTowardRest: false,
      tiers: [{ fromDay: 1, toDay: null, percentage: '0.00', conditionKind: 'none', evidenceRequired: false }],
    }, { config })
    createWithTier = { verdict: 'created', status: created.status, code: created.typeCode }
  } catch (error) {
    createWithTier = { verdict: 'refused', ...errorEvidence(error, personName) }
  }

  let incompleteRequest: Record<string, unknown>
  try {
    const request = await p5.createRequest(page, { person: personName, leaveType: annual.name, from: '2026-10-09' }, { config })
    let approval: Record<string, unknown>
    try {
      const result = await p5.approveRequest(page, { person: personName, requestId: request.requestId }, { config })
      approval = { verdict: 'unexpectedly_approved', status: result.status }
    } catch (error) {
      approval = { verdict: 'refused', ...errorEvidence(error, personName) }
    }
    incompleteRequest = { createStatus: request.status, leaveType: 'ANNUAL', approval }
  } catch (error) {
    incompleteRequest = { verdict: 'request_creation_failed_before_approval', ...errorEvidence(error, personName) }
  }

  let tierSetup: Record<string, unknown>
  try {
    const saved = await a7.saveTypeTiers(page, {
      typeCode: unpaidCode,
      replaceExisting: true,
      tiers: [{ fromDay: 1, toDay: null, percentage: '0.00', conditionKind: 'none', evidenceRequired: false }],
    }, { config })
    const schedule = await a7.readTypeTiers(page, { typeCode: unpaidCode }, { config })
    tierSetup = { status: saved.status, code: unpaidCode, tierCount: schedule.tiers.length, tiers: schedule.tiers }
  } catch (error) {
    tierSetup = { verdict: 'failed', ...errorEvidence(error, personName) }
  }

  let unpaidApproval: Record<string, unknown>
  try {
    const request = await p5.createRequest(page, { person: personName, leaveType: unpaidName, from: '2026-10-08' }, { config })
    const result = await p5.approveRequest(page, { person: personName, requestId: request.requestId }, { config })
    const controls = await p5.inspectRequestActions(page, { person: personName, requestId: request.requestId }, { config })
    unpaidApproval = { requestCreateStatus: request.status, approvalStatus: result.status, tierAppliedCount: result.tierApplied.length, tierAppliedPercentages: result.tierApplied.map((tier: any) => tier.pay_percentage ?? tier.pct ?? null), status: controls.status, cancelControlCount: controls.cancelControlCount }
  } catch (error) {
    unpaidApproval = { verdict: 'failed', ...errorEvidence(error, personName) }
  }

  const aliasCase = Object.entries(names).map(([alias, name]) => `WHEN p.name_ar=${quote(name)} THEN ${quote(alias)}`).join(' ')
  const personNames = Object.values(names).map(quote).join(',')
  const sql = `SELECT COALESCE(json_agg(json_build_object('alias',CASE p.name_ar ${aliasCase} ELSE 'outside_cohort' END,'typeCode',lt.code,'from',lr.from_date::text,'to',lr.to_date::text,'status',lr.status,'payPercentages',COALESCE((SELECT json_agg(value->>'pay_percentage' ORDER BY ordinality) FROM jsonb_array_elements(COALESCE(lr.tier_applied,'[]'::jsonb)) WITH ORDINALITY AS tiers(value,ordinality)),'[]'::json),'cappedAtBalance',lr.capped_at_balance) ORDER BY lr.from_date,lt.code),'[]'::json)::text FROM leave_request lr JOIN person p ON p.id=lr.person_id JOIN leave_type lt ON lt.id=lr.leave_type_id WHERE p.name_ar IN (${personNames}) AND lt.code=${quote(unpaidCode)} AND lr.from_date >= DATE '2026-10-08'`
  const raw = executePsql(config, `BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`, { applicationName: 'tajwal-e2e-s7-leave-readback' }).split(/\r?\n/).filter(Boolean)
  if (raw[0] !== config.expectedDb) throw new Error('S7 readback connected to an unexpected database.')
  const readback = JSON.parse(raw[1] ?? '[]') as Array<Record<string, unknown>>
  const evidence = { buildCommit, database: config.expectedDb, actorRole: 'HR', alias: 'E40', emptyScheduleRefusal, incompleteRequest, createWithTier, unpaidType: { configuredExistingType: unpaidCode, ...tierSetup as object }, unpaidApproval, readback }
  writeFileSync(`${config.runDir}/data/s7-leave-guards.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, actorRole: 'HR', emptyScheduleRefusal: (emptyScheduleRefusal as any).verdict, incompleteRequest: (incompleteRequest as any).approval?.verdict ?? (incompleteRequest as any).verdict, createWithTier: (createWithTier as any).verdict, unpaidApproval: (unpaidApproval as any).approvalStatus ? 'approved' : (unpaidApproval as any).verdict, readbackCount: readback.length })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
