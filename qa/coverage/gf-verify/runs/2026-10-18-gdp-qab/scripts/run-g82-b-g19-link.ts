import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import * as p2 from '../../../../../../tools/e2e/actions/p2.js'
import * as p7 from '../../../../../../tools/e2e/actions/p7.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Person = { alias: string; jobNumber: string; nameAr: string; personId: string; employeeNumber?: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (!['tajwal_qa_gdpb_transmitted', 'tajwal_qa_gdpb_d1_transmitted', 'tajwal_qa_gdpb_d1_transmitted10'].includes(config.expectedDb ?? '')) throw new HarnessError('CONFIGURATION', 'G-19 link requires the isolated transmitted-difference clone.')

const runDir = config.runDir
const sourcePeriod = '2026-05'
const targetPeriod = '2026-06'
const signedDelta = '-51.4600'
const componentAmount = '51.4600'
const categoryLabel = 'خصم يدوي — GOLD05 May 2026'
const marker = 'G82-QAB-B-G19-LINK-NEG'
const people = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json'), 'utf8')) as Person[]
const person = people.find((item) => item.alias === 'D05')
if (!person) throw new HarnessError('CONFIGURATION', 'The transmitted-difference alias is missing from the Golden May person map.')
const redactions = people.flatMap((item) => [item.nameAr, item.jobNumber, item.personId, item.employeeNumber ?? '']).filter(Boolean)
const jobHash = createHash('md5').update(person.jobNumber).digest('hex')
const scope = (JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json'), 'utf8')) as { departmentId: string }).departmentId
const makerLogin = 'QA-GOLD05-PAYROLL'
const checkerLogin = 'QA-GOLD05-HR'
const q = (value: string) => `'${value.replaceAll("'", "''")}'`

async function mask(page: import('playwright-core').Page) {
  await page.addStyleTag({ content: '[data-testid*="person"],[data-testid="p7-row"],main input{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(12px)!important}' }).catch(() => undefined)
  for (const value of redactions.filter((item) => item.length >= 4)) {
    const matches = page.getByText(value, { exact: true })
    for (let index = 0; index < await matches.count(); index++) {
      await matches.nth(index).evaluate((node) => {
        const element = node as HTMLElement
        element.style.color = 'transparent'
        element.style.backgroundColor = '#111827'
        element.style.textShadow = 'none'
      }).catch(() => undefined)
    }
  }
}

function readDifference(name: string) {
  const sql = `WITH target AS (SELECT d.* FROM payroll_transmitted_difference d JOIN person p ON p.id=d.person_id WHERE md5(p.master_job_number)=${q(jobHash)} AND trim(d.period_ref)=${q(sourcePeriod)} ORDER BY d.created_at DESC LIMIT 1) SELECT json_build_object('count',(SELECT count(*) FROM target),'difference',(SELECT json_build_object('signedDelta',signed_delta::numeric(18,4)::text,'status',status,'acknowledged',acknowledged_by IS NOT NULL,'notePresent',length(trim(COALESCE(note,'')))>=3,'linked',EXISTS(SELECT 1 FROM payslip_line pl WHERE pl.payroll_transmitted_difference_id=target.id AND pl.adjustment_status='approved')) FROM target))::text`
  const evidence = readonlyQuery(sql, { name, config })
  return { state: JSON.parse(evidence.result), evidence: path.relative(runDir, evidence.path).split(path.sep).join('/') }
}

function readLinkedState() {
  const sql = `WITH target AS (SELECT d.* FROM payroll_transmitted_difference d JOIN person p ON p.id=d.person_id WHERE md5(p.master_job_number)=${q(jobHash)} AND trim(d.period_ref)=${q(sourcePeriod)} ORDER BY d.created_at DESC LIMIT 1), component AS (SELECT pl.id,pl.amount::numeric(18,4)::text AS amount,pl.adjustment_status,pl.adjustment_reason,pl.payroll_transmitted_difference_id,sc.name_ar AS category,trim(ps.period_ref) AS target_period FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id WHERE pl.adjustment_reason=${q(marker)} ORDER BY pl.sequence DESC LIMIT 1) SELECT json_build_object('difference',(SELECT json_build_object('signedDelta',d.signed_delta::numeric(18,4)::text,'status',d.status,'acknowledged',d.acknowledged_by IS NOT NULL,'notePresent',length(trim(COALESCE(d.note,'')))>=3,'linked',EXISTS(SELECT 1 FROM payslip_line pl WHERE pl.payroll_transmitted_difference_id=d.id AND pl.adjustment_status='approved')) FROM target d),'component',(SELECT json_build_object('amount',c.amount,'status',c.adjustment_status,'category',c.category,'targetPeriod',c.target_period,'reasonPresent',length(trim(COALESCE(c.adjustment_reason,'')))>=3,'linksDifference',c.payroll_transmitted_difference_id=d.id) FROM component c CROSS JOIN target d),'period',(SELECT json_build_object('status',ap.status) FROM accounting_period ap WHERE ap.department_id=${q(scope)} AND ap.year_month=${q(targetPeriod)}),'componentAudit',(SELECT json_build_object('actions',COALESCE(array_agg(ae.action ORDER BY ae.at,ae.id),ARRAY[]::text[]),'actorCount',count(DISTINCT ae.actor_id),'allEventsReasoned',COALESCE(bool_and(length(trim(ae.reason))>=3),false)) FROM audit_event ae JOIN component c ON ae.entity_type='payslip_line' AND ae.entity_id=c.id),'differenceEvents',(SELECT COALESCE(json_agg(json_build_object('action',de.action,'actorPresent',de.actor_id IS NOT NULL,'reasonPresent',de.reason_code_id IS NOT NULL,'notePresent',length(trim(COALESCE(de.note,'')))>=3) ORDER BY de.created_at),'[]'::json) FROM payroll_transmitted_difference_event de JOIN target d ON d.id=de.transmitted_difference_id))::text`
  const evidence = readonlyQuery(sql, { name: 'g82-b-g19-negative-link-readback', config })
  return { state: JSON.parse(evidence.result), evidence: path.relative(runDir, evidence.path).split(path.sep).join('/') }
}

const browser = await launchBrowser(config)
const makerContext = await createContext(browser, { config, userId: makerLogin })
const checkerContext = await createContext(browser, { config, userId: checkerLogin })
let failure: unknown
let juneRunStatus = ''
let differenceId = ''
let componentId = ''
let before: ReturnType<typeof readDifference> | undefined
let after: ReturnType<typeof readLinkedState> | undefined
let componentProposal: Record<string, unknown> = {}
let visibleBefore: unknown[] = []
let visibleAfter: unknown[] = []
try {
  const maker = await loginAs(makerContext, makerLogin, config)
  const checker = await loginAs(checkerContext, checkerLogin, config)
  await mask(maker)
  await mask(checker)
  before = readDifference('g82-b-g19-before-link')
  if (before.state.count !== 1 || before.state.difference?.signedDelta !== signedDelta || before.state.difference?.status !== 'acknowledged' || !before.state.difference?.notePresent) {
    throw new HarnessError('DATABASE_GUARD', 'P-7 link requires one acknowledged -51.4600 May difference with a reason note.')
  }

  const juneRun = await p2.runPayroll(maker, { month: targetPeriod, scope, stage: 'payment' }, { config })
  juneRunStatus = juneRun.status.replace(/\s+/g, ' ').trim()
  const rowsBefore = await p7.readCarriedDifferences(maker, { config })
  visibleBefore = rowsBefore.rows.map((row) => ({ idPresent: Boolean(row.id), sourcePeriodVisible: row.text.includes(sourcePeriod), deltaVisible: row.text.includes('51.46'), statusText: row.text.match(/مُقرّ، بانتظار الربط بفروقات|بانتظار الإقرار|مرتبط ببند فروقات لاحق/)?.[0] ?? null }))
  const matching = rowsBefore.rows.filter((row) => row.text.includes(sourcePeriod) && row.text.includes('51.46') && row.text.includes('مُقرّ، بانتظار الربط بفروقات'))
  if (matching.length !== 1 || !matching[0]?.id) throw new HarnessError('DATABASE_GUARD', `P-7 expected one acknowledged ${signedDelta} May row; found ${matching.length}.`)
  differenceId = matching[0].id
  const created = await p7.linkTransmittedDifference(maker, {
    differenceId,
    personSearch: person.jobNumber,
    categoryLabel,
    sign: -1,
    amount: componentAmount,
    targetPeriod,
    reason: marker,
  }, { config })
  componentId = created.id
  componentProposal = { status: created.status, approvalStatus: created.approvalStatus, targetPeriod: created.targetPeriod, sign: created.sign, category: categoryLabel, magnitude: componentAmount }
  if (created.approvalStatus !== 'pending') throw new HarnessError('AUTOMATION', 'G-19 component did not wait for independent approval.')

  await p7.approveAdjustment(checker, { id: componentId, reason: `${marker} second-user approval` }, { config })
  const rowsAfter = await p7.readCarriedDifferences(maker, { config })
  const linkedRow = rowsAfter.rows.find((row) => row.id === differenceId)
  visibleAfter = rowsAfter.rows.map((row) => ({ idPresent: Boolean(row.id), sourcePeriodVisible: row.text.includes(sourcePeriod), deltaVisible: row.text.includes('51.46'), linked: row.text.includes('مرتبط ببند فروقات لاحق') }))
  if (!linkedRow?.text.includes('مرتبط ببند فروقات لاحق')) throw new HarnessError('AUTOMATION', 'P-7 did not show the difference as linked after checker approval.')
  await mask(maker)
  await mask(checker)
  mkdirSync(path.join(runDir, 'screenshots'), { recursive: true, mode: 0o700 })
  await maker.screenshot({ path: path.join(runDir, 'screenshots', 'g82-b-p7-g19-link-after.png'), fullPage: true, animations: 'disabled' })
  after = readLinkedState()
} catch (error) {
  failure = error
} finally {
  await closeContext(checkerContext)
  await closeContext(makerContext)
  await browser.close()
}

const data = {
  case: 'already-transmitted G-19 carry link',
  database: config.expectedDb,
  alias: 'D05',
  sourcePeriod,
  targetPeriod,
  signedDelta,
  juneRunStatus,
  before: before?.state ?? null,
  differenceVisibleBefore: visibleBefore,
  componentProposal: componentProposal,
  differenceVisibleAfter: visibleAfter,
  after: after?.state ?? null,
  sqlEvidence: [before?.evidence, after?.evidence].filter(Boolean),
  result: failure
    ? { class: failure instanceof ProductError ? 'product' : failure instanceof HarnessError ? 'harness' : 'uncertain', status: failure instanceof ProductError ? failure.status ?? null : null, kind: failure instanceof HarnessError ? failure.kind : undefined, payload: failure instanceof ProductError ? failure.payload : undefined, message: failure instanceof Error ? failure.message.replace(/\s+/g, ' ').slice(0, 240) : 'unknown' }
    : { class: after?.state.difference?.linked && after.state.component?.targetPeriod === targetPeriod ? 'PASS' : 'product', linked: Boolean(after?.state.difference?.linked), targetPeriod },
  evidence: ['screenshots/g82-b-p7-g19-link-after.png'],
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data', 'g82-b-g19-link.json'), JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
process.stdout.write(JSON.stringify(data) + '\n')
if (failure) process.exitCode = 1
