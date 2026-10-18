import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { sanitizeTraceArchive, step } from '../evidence.js'
import { readonlyQuery } from '../sql.js'
import * as p2 from './p2.js'
import * as p7 from './p7.js'

const runMarker = 'G82-QAB-B-G19-LINK'
const periodRef = '2026-05'
const targetPeriod = '2026-06'
let signedDelta = ''
let categoryLabel = ''
const makerLogin = 'QA-GOLD05-PAYROLL'
const checkerLogin = 'QA-GOLD05-HR'

function quote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

async function maskIdentity(page: import('playwright-core').Page, values: string[]): Promise<void> {
  await page.addStyleTag({ content: '[data-testid*="person"]{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(14px)!important}[data-testid*="person"] *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;filter:blur(14px)!important}' }).catch(() => undefined)
  for (const value of values.filter((item) => item.length >= 4)) {
    const matches = page.getByText(value, { exact: true })
    for (let index = 0; index < await matches.count(); index += 1) {
      await matches.nth(index).evaluate((element) => {
        const node = element as HTMLElement
        node.style.color = 'transparent'
        node.style.backgroundColor = '#111827'
        node.style.textShadow = 'none'
      }).catch(() => undefined)
    }
  }
}

type LinkReadback = {
  alias: string
  difference: { signedDelta: string; status: string; linked: boolean; acknowledgementActorPresent: boolean; acknowledgementNotePresent: boolean }
  component: { amount: string; status: string; category: string; targetPeriod: string; reasonPresent: boolean; linksDifference: boolean }
  componentAudit: { actions: string[]; actorCount: number; allEventsReasoned: boolean }
  differenceEvents: Array<{ action: string; actorPresent: boolean; reasonPresent: boolean; notePresent: boolean }>
}

function readAndAssertLinkedState(config: ReturnType<typeof loadConfig>, person: { jobNumber: string }): { readback: LinkReadback; evidence: string } {
  const jobHash = createHash('md5').update(person.jobNumber).digest('hex')
  const sql = `WITH target_difference AS (
  SELECT d.* FROM payroll_transmitted_difference d
  JOIN person p ON p.id = d.person_id
  WHERE md5(p.master_job_number) = ${quote(jobHash)} AND trim(d.period_ref) = ${quote(periodRef)}
  ORDER BY d.created_at DESC LIMIT 1
), linked_component AS (
  SELECT pl.id, pl.amount::numeric(18,4)::text AS amount,
         pl.adjustment_status, pl.adjustment_reason, pl.payroll_transmitted_difference_id,
         sc.name_ar AS category, trim(ps.period_ref) AS target_period
  FROM payslip_line pl
  JOIN payslip ps ON ps.id = pl.payslip_id
  LEFT JOIN settlement_category sc ON sc.id = pl.settlement_category_id
  WHERE pl.adjustment_reason = ${quote(runMarker)}
  LIMIT 1
)
SELECT json_build_object(
  'alias', 'B',
  'difference', (SELECT json_build_object(
    'period', trim(d.period_ref), 'signedDelta', d.signed_delta::numeric(18,4)::text,
    'status', d.status, 'acknowledgementActorPresent', d.acknowledged_by IS NOT NULL,
    'acknowledgementNotePresent', length(trim(COALESCE(d.note, ''))) >= 3,
    'linked', EXISTS (SELECT 1 FROM payslip_line pl WHERE pl.payroll_transmitted_difference_id = d.id AND pl.adjustment_status = 'approved')
  ) FROM target_difference d),
  'component', (SELECT json_build_object(
    'amount', c.amount, 'status', c.adjustment_status, 'category', c.category,
    'targetPeriod', c.target_period, 'reasonPresent', length(trim(c.adjustment_reason)) >= 3,
    'linksDifference', c.payroll_transmitted_difference_id = d.id
  ) FROM linked_component c CROSS JOIN target_difference d),
  'componentAudit', (SELECT json_build_object(
    'actions', COALESCE(array_agg(ae.action ORDER BY ae.at, ae.id), ARRAY[]::text[]),
    'actorCount', count(DISTINCT ae.actor_id),
    'allEventsReasoned', COALESCE(bool_and(length(trim(ae.reason)) >= 3), false)
  ) FROM audit_event ae JOIN linked_component c ON ae.entity_type = 'payslip_line' AND ae.entity_id = c.id),
  'differenceEvents', (SELECT COALESCE(json_agg(json_build_object(
    'action', de.action, 'actorPresent', de.actor_id IS NOT NULL,
    'reasonPresent', de.reason_code_id IS NOT NULL, 'notePresent', length(trim(COALESCE(de.note, ''))) >= 3
  ) ORDER BY de.created_at), '[]'::json) FROM payroll_transmitted_difference_event de
       JOIN target_difference d ON d.id = de.transmitted_difference_id)
)::text`
  const evidence = readonlyQuery(sql, { name: 'g82-b-g19-link-readback', config })
  const readback = JSON.parse(evidence.result) as LinkReadback
  if (readback.difference?.status !== 'acknowledged' || !readback.difference.linked
    || readback.difference.signedDelta !== signedDelta || readback.component?.amount !== signedDelta
    || readback.component.status !== 'approved' || readback.component.targetPeriod !== targetPeriod
    || readback.component.category !== categoryLabel || !readback.component.linksDifference
    || readback.componentAudit.actorCount < 2 || !readback.componentAudit.allEventsReasoned) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'G-19 SQL read-back differs from the acknowledged signed-difference component oracle.', { payload: readback })
  }
  return { readback, evidence: path.relative(config.runDir, evidence.path).split(path.sep).join('/') }
}

export async function runG82TransmittedDifferenceLinkSmoke() {
  const config = loadConfig()
  assertGuardedDatabase(config)
  if (!['tajwal_qa_gdpb_transmitted', 'tajwal_qa_gdpb_transmitted_trace'].includes(config.expectedDb ?? '')) {
    throw new HarnessError('CONFIGURATION', 'G-82 P-7 link smoke requires the isolated transmitted-difference clone.')
  }
  const root = config.worktree
  const peoplePath = path.join(root, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
  const people = JSON.parse(readFileSync(peoplePath, 'utf8')) as Array<{ alias: string; jobNumber: string; nameAr: string; personId: string; employeeNumber: string }>
  const person = people.find((row) => row.alias === 'D05')
  if (!person) throw new HarnessError('CONFIGURATION', 'The G-82 B alias is missing from the Golden May person map.')
  const scopePath = path.join(root, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json')
  const scope = (JSON.parse(readFileSync(scopePath, 'utf8')) as { departmentId?: string }).departmentId
  if (!scope) throw new HarnessError('CONFIGURATION', 'The Golden May P-2 department scope is missing.')
  const redactions = [person.nameAr, person.jobNumber, person.personId, person.employeeNumber]
  let readback: LinkReadback | null = null
  let sqlEvidence = ''

  const browser = await launchBrowser(config)
  const makerContext = await createContext(browser, { config, userId: makerLogin })
  const checkerContext = await createContext(browser, { config, userId: checkerLogin })
  try {
    const maker = await loginAs(makerContext, makerLogin, config)
    const checker = await loginAs(checkerContext, checkerLogin, config)
    await maskIdentity(maker, redactions)
    await maskIdentity(checker, redactions)
    let differenceId = ''
    let componentId = ''
    let checkerTraceStarted = false

    const result = await step(maker, {
      name: 'G-82 transmitted difference links through a later P-7 component',
      actor: `${makerLogin} creates; ${checkerLogin} approves`,
      screen: 'P-2 → P-7',
      action: 'Compute the later open month, select the acknowledged May difference, propose its signed G-19 component, and approve with the second user.',
      expected: 'The signed May difference links to a human-classified later-period component after independent approval.',
      observed: (value) => value
        ? `P-7 linked ${value.delta} to ${value.targetPeriod}; approval ${value.approval}.`
        : 'No completed link result.',
    }, async () => {
      const laterRun = await p2.runPayroll(maker, { month: targetPeriod, scope, stage: 'payment' }, { config })
      if (!laterRun.id) throw new HarnessError('DATABASE_GUARD', 'P-2 did not return the later-period run identity.')
      const beforeRows = await p7.readCarriedDifferences(maker, { config })
      const matches = beforeRows.rows.filter((row) => row.text.includes(periodRef)
        && row.text.includes('مُقرّ، بانتظار الربط بفروقات'))
      if (matches.length !== 1 || !matches[0]?.id) {
        throw new HarnessError('DATABASE_GUARD', `P-7 expected one acknowledged row for ${periodRef}; found ${matches.length}.`)
      }
      differenceId = matches[0].id
      const signedToken = matches[0].text.match(/[+\-−]?\d+\.\d{4}/)?.[0]?.replace('−', '-')
      if (!signedToken) throw new HarnessError('AUTOMATION', 'P-7 did not display a signed four-decimal difference.')
      const negative = signedToken.startsWith('-')
      const magnitude = signedToken.replace(/^[+\-]/, '')
      signedDelta = `${negative ? '-' : ''}${magnitude}`
      categoryLabel = negative ? 'خصم يدوي — GOLD05 May 2026' : 'فروقات راتب — GOLD05 May 2026'

      const created = await p7.linkTransmittedDifference(maker, {
        differenceId,
        personSearch: person.jobNumber,
        categoryLabel,
        sign: negative ? -1 : 1,
        amount: magnitude,
        targetPeriod,
        reason: runMarker,
      }, { config })
      componentId = created.id
      if (created.approvalStatus !== 'pending') throw new HarnessError('AUTOMATION', 'The G-19 link was not held for independent approval.')

      await checkerContext.tracing.startChunk({ title: 'G-82 independent P-7 component approval' })
      checkerTraceStarted = true
      await p7.approveAdjustment(checker, { id: componentId, reason: `${runMarker} second-user approval` }, { config })
      const afterRows = await p7.readCarriedDifferences(maker, { config })
      const linked = afterRows.rows.find((row) => row.id === differenceId)
      if (!linked?.text.includes('مرتبط ببند فروقات لاحق')) {
        throw new HarnessError('AUTOMATION', 'P-7 did not show the acknowledged difference as linked after approval.')
      }
      await maskIdentity(maker, redactions)
      const checkerShot = path.join(config.runDir, 'screenshots', 'g82-b-p7-g19-checker-approved.png')
      mkdirSync(path.dirname(checkerShot), { recursive: true, mode: 0o700 })
      await maskIdentity(checker, redactions)
      await checker.screenshot({ path: checkerShot, animations: 'disabled', fullPage: true })
      const readbackResult = readAndAssertLinkedState(config, person)
      readback = readbackResult.readback
      sqlEvidence = readbackResult.evidence
      return { delta: signedDelta, targetPeriod, categoryLabel, approval: 'approved by a different user' }
    }, config, { evidence: 'full', evidenceKey: 'g82-b-p7-g19-link' })

    if (checkerTraceStarted) {
      const checkerTracePath = path.join(config.runDir, 'traces', 'g82-b-p7-g19-checker-approval.zip')
      await checkerContext.tracing.stopChunk({ path: checkerTracePath })
      sanitizeTraceArchive(checkerTracePath, { identifiers: redactions })
      checkerTraceStarted = false
    }

    if (!readback) throw new HarnessError('AUTOMATION', 'The G-19 SQL read-back was not captured.')

    const data = {
      case: 'already-transmitted G-19 carry link',
      alias: 'B',
      sourcePeriod: periodRef,
      signedDelta,
      component: { category: categoryLabel, targetPeriod, amount: signedDelta, status: readback.component.status },
      approval: { maker: makerLogin, checker: checkerLogin, actorCount: readback.componentAudit.actorCount },
      sqlReadback: readback,
      sqlEvidence,
      journeyEvidence: { screenshot: 'screenshots/g82-b-p7-g19-link-after.png', trace: 'traces/g82-b-p7-g19-link.zip', checkerTrace: 'traces/g82-b-p7-g19-checker-approval.zip' },
      result: { delta: result.delta, linked: true },
    }
    const dataPath = path.join(config.runDir, 'data', 'g82-b-g19-link.json')
    mkdirSync(path.dirname(dataPath), { recursive: true, mode: 0o700 })
    writeFileSync(dataPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    sanitizeTraceArchive(path.join(config.runDir, 'traces', 'g82-b-p7-g19-link.zip'), { identifiers: redactions })
    process.stdout.write(`PASS g82-transmitted-difference-link ${JSON.stringify({ alias: 'B', signedDelta, targetPeriod, category: categoryLabel, status: readback.component.status })}\n`)
  } finally {
    await closeContext(checkerContext)
    await closeContext(makerContext)
    await browser.close()
  }
}
