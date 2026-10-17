import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p4, e3, classification } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Variant = 'control' | 'same-day2' | 'same-mid' | 'rate-change'
type PersonSource = { personId: string; jobNumber: string; contractId: string; departmentId: string }

const config = loadConfig()
assertGuardedDatabase(config)
const variant = process.env.GDV1_G92_VARIANT as Variant | undefined
const expectedDb: Record<Variant, string> = {
  control: 'tajwal_qa_gdv1_phos_g92_control',
  'same-day2': 'tajwal_qa_gdv1_phos_g92_same',
  'same-mid': 'tajwal_qa_gdv1_phos_g92_mid',
  'rate-change': 'tajwal_qa_gdv1_phos_g92_rate',
}
if (!variant || !(variant in expectedDb) || config.expectedDb !== expectedDb[variant]) {
  throw new HarnessError('CONFIGURATION', 'G-92 requires the matching guarded Phosphate July variant clone.')
}

const runDir = config.runDir
const month = '2026-07'
const hrActor = 'U-133'
const payrollActor = 'U-104'
const oracle = variant === 'rate-change'
  ? { total: '573.5483', segments: ['16.1290', '557.4193'], versions: 2 }
  : { total: '952.1153', segments: variant === 'control' ? ['952.1153'] : null, versions: variant === 'control' ? 1 : 2 }

mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
mkdirSync(path.join(runDir, 'screenshots'), { recursive: true, mode: 0o700 })

function sql(value: string) { return `'${value.replaceAll("'", "''")}'` }
function moneyUnits4(values: readonly string[]): bigint {
  return values.reduce((sum, value) => {
    const raw = value.replaceAll(',', '').trim()
    const negative = raw.startsWith('-')
    const [whole = '0', fraction = ''] = raw.replace(/^-/, '').split('.')
    const units = BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0').slice(0, 4))
    return sum + (negative ? -units : units)
  }, 0n)
}
function format4(value: bigint) {
  const sign = value < 0n ? '-' : ''
  const magnitude = value < 0n ? -value : value
  return `${sign}${magnitude / 10_000n}.${String(magnitude % 10_000n).padStart(4, '0')}`
}
function errorSummary(error: unknown) {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
    const code = typeof payload.code === 'string' ? payload.code : typeof nested.code === 'string' ? nested.code : null
    const messageAr = typeof payload.messageAr === 'string' ? payload.messageAr : typeof nested.messageAr === 'string' ? nested.messageAr : null
    const rawDetails = payload.details && typeof payload.details === 'object'
      ? payload.details as Record<string, unknown>
      : nested.details && typeof nested.details === 'object' ? nested.details as Record<string, unknown> : {}
    const coverageCounts = Object.fromEntries(
      ['missing', 'stale', 'halted', 'unassessed_days', 'total_gaps']
        .filter((key) => Number.isSafeInteger(rawDetails[key]))
        .map((key) => [key, rawDetails[key]]),
    )
    return { class: 'product', kind: error.kind, status: error.status ?? null, code, messageAr, ...(Object.keys(coverageCounts).length ? { coverageCounts } : {}) }
  }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

const source = executePsql(config, `BEGIN READ ONLY;
SELECT p.id::text, p.master_job_number, ec.id::text, ec.department_id::text
  FROM employment_contract ec
  JOIN person p ON p.id=ec.person_id
  JOIN department d ON d.id=ec.department_id
 WHERE ec.pay_rate=990.2 AND ec.attendance_type='شهري'
   AND ec.effective_from<=DATE '2026-07-01'
   AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-07-01')
   AND d.name_ar='الفوسفات'
 ORDER BY ec.created_at, ec.id;
ROLLBACK;`)
const sourceRows = source.split(/\r?\n/).filter(Boolean).map((row) => row.split('\t'))
if (sourceRows.length !== 1 || sourceRows[0]?.length !== 4) {
  throw new HarnessError('CONFIGURATION', 'G-92 source did not resolve exactly one Phosphate monthly 990.2000 July contract and period.')
}
const [personId, jobNumber, baseContractId, departmentId] = sourceRows[0] as [string, string, string, string]
const person: PersonSource = { personId, jobNumber, contractId: baseContractId, departmentId }

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: hrActor })
const payrollContext = await createContext(browser, { config, userId: payrollActor })
const privateIds = new Set([personId, jobNumber, baseContractId, departmentId])
let runId: string | null = null
let sequence: number | null = null
let runStatus = 'not started'
let actionError: ReturnType<typeof errorSummary> | null = null
let amendmentResponse: Record<string, unknown> | null = null
let secondAmendmentResponse: Record<string, unknown> | null = null
let classificationRun: Awaited<ReturnType<typeof classification.runClassificationScope>> | null = null
let browserSlips: Array<{ version: string; status: string; basic: string[]; lineTypes: string[] }> = []
let p4Tabs: string[] = []

try {
  const hrPage = await loginAs(hrContext, hrActor, config)
  const payrollPage = await loginAs(payrollContext, payrollActor, config)

  if (variant !== 'control') {
    if (variant === 'rate-change') {
      amendmentResponse = await step(hrPage, {
        name: 'G-92 correct July first-day rate to 500.0000',
        actor: 'Phosphate HR owner',
        screen: 'E-3',
        action: 'Correct the source contract rate from its original 1 July start to 500.0000, then create a separate dated 2 July rate change to 600.0000.',
        expected: 'The 1 July contract version is 500.0000 before the separate 2 July change to 600.0000.',
        observed: 'E-3 accepted the July 1 first-day rate correction.',
      }, async () => e3.amendContract(hrPage, {
        person: person.jobNumber,
        contract: person.contractId,
        newRate: '500.0000',
        effectiveFrom: '2026-07-01',
        asOf: '2026-07-01',
        reason: 'GD QA G-92 rate case setup.',
        correctionFromStart: true,
      }, { config, evidence: 'none' }), config, { evidence: 'full', evidenceKey: 'g92-rate-setup-e3' }) as Record<string, unknown>
      secondAmendmentResponse = await step(hrPage, {
        name: 'G-92 dated 2 July salary increase',
        actor: 'Phosphate HR owner',
        screen: 'E-3',
        action: 'Amend the new 500.0000 July contract to 600.0000 effective 2 July.',
        expected: 'The successor rate changes on 2 July, with the 1 July line retained at 500.0000.',
        observed: 'E-3 accepted the 2 July rate change.',
      }, async () => e3.amendContract(hrPage, {
        person: person.jobNumber,
        contract: person.contractId,
        newRate: '600.0000',
        effectiveFrom: '2026-07-02',
        asOf: '2026-07-01',
        reason: 'GD QA G-92 actual rate-change control.',
      }, { config, evidence: 'none' }), config, { evidence: 'full', evidenceKey: 'g92-rate-change-e3' }) as Record<string, unknown>
      const finalSuccessors = executePsql(config, `BEGIN READ ONLY;
SELECT ec.id::text FROM employment_contract ec
 JOIN person p ON p.id=ec.person_id
 WHERE p.master_job_number=${sql(person.jobNumber)} AND ec.pay_rate=600
   AND ec.effective_from=DATE '2026-07-02'
 ORDER BY ec.created_at DESC LIMIT 2;
ROLLBACK;`).split(/\r?\n/).filter(Boolean)
      if (finalSuccessors.length !== 1) throw new HarnessError('AUTOMATION', 'E-3 did not produce exactly one 600.0000 July 2 successor contract.')
      privateIds.add(finalSuccessors[0]!)
    } else {
      const effectiveFrom = variant === 'same-day2' ? '2026-07-02' : '2026-07-16'
      if (variant === 'same-day2' && process.env.GDV1_G92_REUSE_AMENDMENT === '1') {
        const successorCount = executePsql(config, `BEGIN READ ONLY;
SELECT count(*)::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id
 WHERE p.master_job_number=${sql(person.jobNumber)}
   AND ec.pay_rate=990.2 AND ec.effective_from=DATE '${effectiveFrom}'
   AND ec.supersedes_contract_id=${sql(person.contractId)};
ROLLBACK;`).trim()
        if (successorCount !== '1') {
          throw new HarnessError('CONFIGURATION', 'G-92 could not confirm the previously accepted 2 July same-rate amendment.')
        }
        amendmentResponse = { reusedEarlierE3Amendment: true }
      } else {
        amendmentResponse = await step(hrPage, {
          name: variant === 'same-day2' ? 'G-92 same-rate amendment effective 2 July' : 'G-92 same-rate amendment effective 16 July',
          actor: 'Phosphate HR owner',
          screen: 'E-3',
          action: variant === 'same-day2'
            ? 'Create a dated successor with the same 990.2000 monthly rate effective 2 July.'
            : 'Create a mid-month dated successor with the same 990.2000 monthly rate effective 16 July.',
          expected: 'The same monthly rate and pricing basis are retained on both contract versions.',
          observed: 'E-3 accepted the same-rate successor amendment.',
        }, async () => e3.amendContract(hrPage, {
          person: person.jobNumber,
          contract: person.contractId,
          newRate: '990.2000',
          effectiveFrom,
          asOf: '2026-07-01',
          reason: 'GD QA G-92 same-rate monthly comparison.',
        }, { config, evidence: 'none' }), config, { evidence: 'full', evidenceKey: `g92-${variant}-e3-amendment` }) as Record<string, unknown>
      }
      const successor = executePsql(config, `BEGIN READ ONLY;
SELECT ec.id::text FROM employment_contract ec
 JOIN person p ON p.id=ec.person_id
 WHERE p.master_job_number=${sql(person.jobNumber)} AND ec.pay_rate=990.2
   AND ec.effective_from=DATE '${variant === 'same-day2' ? '2026-07-02' : '2026-07-16'}'
   AND ec.supersedes_contract_id=${sql(person.contractId)}
 ORDER BY ec.created_at DESC LIMIT 2;
ROLLBACK;`).split(/\r?\n/).filter(Boolean)
      if (successor.length !== 1) throw new HarnessError('AUTOMATION', 'E-3 same-rate change did not produce one July successor contract.')
      privateIds.add(successor[0]!)
    }
  }

  if (process.env.GDV1_G92_PREP_CLASSIFICATION === '1') {
    classificationRun = await classification.runClassificationScope(payrollPage, {
      departmentName: 'الفوسفات',
      departmentId: person.departmentId,
      period: month,
    }, { config })
  }

  const run = await step(payrollPage, {
    name: `G-92 ${variant} monthly July audit recompute and payslip inspection`,
    actor: 'Phosphate payroll owner',
    screen: 'P-2 → P-4',
    action: 'Compute the July audit run and inspect the target person’s basic lines on each visible contract version.',
    expected: variant === 'rate-change'
      ? 'The July 1 and July 2 lines are 16.1290 and 557.4193, summing to 573.5483.'
      : 'Monthly basic sums to the unamended 952.1153 control at four decimals; same-rate versions remain visible.',
    observed: (result) => result ? `Run sequence ${result.sequence}; ${result.slips.length} contract tab(s) read.` : 'No browser result.',
  }, async () => {
    let payrollRun
    try {
      payrollRun = await p2.runPayroll(payrollPage, { month, scope: person.departmentId, stage: 'audit' }, { config })
    } catch (error) {
      await payrollPage.locator('main').screenshot({
        path: path.join(runDir, 'screenshots', `g92-${variant}-p2-refused.png`),
        animations: 'disabled',
        mask: [payrollPage.locator('main table')],
        maskColor: '#111827',
      }).catch(() => undefined)
      throw error
    }
    runId = payrollRun.id
    sequence = payrollRun.sequence
    runStatus = payrollRun.status.replace(/\s+/g, ' ').trim()
    if (!/مكتمل/.test(payrollRun.status) || payrollRun.halts.length) {
      throw new ProductError('VISIBLE_ERROR', 'The Phosphate July payment run did not complete without blockers.')
    }
    await payrollPage.locator('main').screenshot({
      path: path.join(runDir, 'screenshots', `g92-${variant}-p2.png`),
      animations: 'disabled',
      mask: [payrollPage.locator('main table')],
      maskColor: '#111827',
    })

    const opened = await p4.openPayslip(payrollPage, { person: person.jobNumber, month }, { config })
    p4Tabs = opened.tabs
    const selected = p4Tabs.some((label) => /السلب المجمّع للشخص/.test(label))
    const versions = p4Tabs.filter((label) => !/السلب المجمّع للشخص/.test(label))
    const slips: Array<{ version: string; status: string; basic: string[]; lineTypes: string[] }> = []
    const readAndCapture = async (version: 'primary' | 'sibling') => {
      const slip = await p4.readPayslip(payrollPage, { person: person.jobNumber, month, slip: version }, { config })
      const basic = slip.lines.filter((line) => /الأجر الأساسي/.test(line.type)).map((line) => line.amount).sort()
      slips.push({ version, status: slip.status, basic, lineTypes: slip.lines.map((line) => line.type) })
      await payrollPage.locator('main').screenshot({
        path: path.join(runDir, 'screenshots', `g92-${variant}-p4-${version}.png`),
        animations: 'disabled',
        mask: [payrollPage.getByTestId('p4-person-search'), payrollPage.getByTestId('p4-status').locator('xpath=../../..'), payrollPage.getByTestId('p4-tabs'), payrollPage.locator('main input'), payrollPage.locator('main select')],
        maskColor: '#111827',
      })
    }
    if (versions.length >= 2) {
      await readAndCapture('primary')
      await readAndCapture('sibling')
    } else {
      const slip = await p4.readPayslip(payrollPage, { person: person.jobNumber, month }, { config })
      const basic = slip.lines.filter((line) => /الأجر الأساسي/.test(line.type)).map((line) => line.amount).sort()
      slips.push({ version: 'primary', status: slip.status, basic, lineTypes: slip.lines.map((line) => line.type) })
      await payrollPage.locator('main').screenshot({
        path: path.join(runDir, 'screenshots', `g92-${variant}-p4-primary.png`),
        animations: 'disabled',
        mask: [payrollPage.getByTestId('p4-person-search'), payrollPage.getByTestId('p4-status').locator('xpath=../../..'), payrollPage.getByTestId('p4-tabs'), payrollPage.locator('main input'), payrollPage.locator('main select')],
        maskColor: '#111827',
      })
    }
    browserSlips = slips
    return { sequence: payrollRun.sequence, slips, tabs: p4Tabs, assembledTabPresent: selected }
  }, config, { evidence: 'full', evidenceKey: `g92-${variant}-p2-p4-money-path` })

  const readbackSql = `WITH selected_run AS (
    SELECT r.id, r.sequence, r.status
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id=${sql(person.departmentId)} AND ap.year_month=${sql(month)} AND r.version_kind='audit'
     ORDER BY r.sequence DESC LIMIT 1
  ), target_slips AS (
    SELECT ps.id, ps.employment_contract_id
      FROM selected_run sr JOIN payslip ps ON ps.payroll_run_id=sr.id
      WHERE ps.person_id=${sql(person.personId)}
  ), contract_rows AS (
    SELECT ec.id, ec.pay_rate::numeric(18,4)::text AS rate, ec.effective_from::text AS effective_from,
           ec.effective_to::text AS effective_to
      FROM target_slips ts JOIN employment_contract ec ON ec.id=ts.employment_contract_id
  ), line_rows AS (
    SELECT pl.line_type::text AS line_type, pl.amount::numeric(18,4)::text AS amount,
           pl.payable, pl.quantity::numeric(18,4)::text AS quantity, cr.rate, cr.effective_from
      FROM target_slips ts JOIN payslip_line pl ON pl.payslip_id=ts.id
      JOIN contract_rows cr ON cr.id=ts.employment_contract_id
  )
  SELECT json_build_object(
    'database', current_database(),
  'run', (SELECT json_build_object('sequence', sequence, 'status', status) FROM selected_run),
    'contracts', COALESCE((SELECT json_agg(json_build_object('rate', rate, 'effectiveFrom', effective_from, 'effectiveTo', effective_to) ORDER BY effective_from) FROM contract_rows), '[]'::json),
    'lines', COALESCE((SELECT json_agg(json_build_object('lineType', line_type, 'amount', amount, 'payable', payable, 'quantity', quantity, 'rate', rate, 'effectiveFrom', effective_from) ORDER BY effective_from, line_type, amount) FROM line_rows), '[]'::json)
  )::text`
  const readback = readonlyQuery(readbackSql, { name: `g92-${variant}-payslip-readback`, config })
  const persisted = JSON.parse(readback.result.trim()) as {
    database: string
    run: { sequence: number; status: string } | null
    contracts: Array<{ rate: string; effectiveFrom: string; effectiveTo: string | null }>
    lines: Array<{ lineType: string; amount: string; payable: boolean; quantity: string | null; rate: string; effectiveFrom: string }>
  }
  const basicAmounts = persisted.lines.filter((line) => line.lineType === 'basic').map((line) => line.amount)
  const basicTotal = format4(moneyUnits4(basicAmounts))
  const visibleVersions = new Set(persisted.contracts.map((contract) => `${contract.rate}@${contract.effectiveFrom}`)).size
  const expectedTotal = oracle.total
  const matches = persisted.run?.status === 'completed'
    && basicTotal === expectedTotal
    && visibleVersions === oracle.versions
    && (variant !== 'rate-change' || JSON.stringify(basicAmounts.sort()) === JSON.stringify(oracle.segments))
    && browserSlips.length === oracle.versions
    && (variant === 'control' || p4Tabs.some((tab) => /السلب المجمّع للشخص/.test(tab)))
  const data = {
    gap: 'G-92',
    case: variant,
    database: config.expectedDb,
    aliases: { person: 'P990', department: 'Phosphate' },
    month,
    actors: { hr: 'Phosphate HR owner', payroll: 'Phosphate payroll owner' },
    independentOracle: variant === 'rate-change'
      ? { formula: '500×8/248 + 600×(192 + 40×24/25)/248', segmentBasic: ['16.1290', '557.4193'], monthlyBasic: '573.5483', source: 'Money report Fix round 1 hand calculation; PRD-INV-5/6, BR-10b, PD-747' }
      : { formula: '990.2000×(200 + 40×25/26)/248', monthlyBasic: '952.1153', paidBasicHours: '25×8=200', restGapHours: 40, completionRatio: '25/26', source: 'Money report G-92 independent hand calculation; PRD-INV-5/6, BR-10b, PD-747' },
    amendments: [amendmentResponse, secondAmendmentResponse].filter(Boolean).length,
    run: { attempted: runId !== null, sequence, status: runStatus, versionKind: 'audit', persisted: persisted.run },
    p4TabCount: p4Tabs.length,
    browserSlips: browserSlips.map((slip) => ({ version: slip.version, status: slip.status, basic: slip.basic, lineTypes: [...new Set(slip.lineTypes)] })),
    sqlActual: { contracts: persisted.contracts, lines: persisted.lines, basicAmounts, basicTotal, visibleVersions },
    expected: { basicTotal: expectedTotal, basicSegments: oracle.segments, visibleVersions: oracle.versions },
    sqlEvidence: path.relative(runDir, readback.path).split(path.sep).join('/'),
    classificationRun,
    actionError,
    verdict: actionError ? 'BLOCKED' : matches ? 'VERIFIED' : 'FAILED',
    classification: actionError
      ? (classificationRun && actionError.code && ['BlockingItems', 'ClassificationIncomplete'].includes(actionError.code) ? 'environment' : actionError.class)
      : matches ? null : 'product',
  }
  writeFileSync(path.join(runDir, 'data', `g92-${variant}.json`), `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  process.stdout.write(JSON.stringify({ gap: 'G-92', variant, sequence, runStatus, basicTotal, actualSegments: basicAmounts, visibleVersions, verdict: data.verdict }) + '\n')
} catch (error) {
  actionError = errorSummary(error)
  const failure = {
    gap: 'G-92', case: variant, database: config.expectedDb, month,
    actionError,
    classificationRun,
    classification: classificationRun && actionError.code && ['BlockingItems', 'ClassificationIncomplete'].includes(actionError.code)
      ? 'environment'
      : actionError.class,
    verdict: classificationRun && actionError.code && ['BlockingItems', 'ClassificationIncomplete'].includes(actionError.code)
      ? 'BLOCKED'
      : actionError.class === 'product' ? 'FAILED' : 'BLOCKED',
  }
  writeFileSync(path.join(runDir, 'data', `g92-${variant}-failure.json`), `${JSON.stringify(failure, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  process.stdout.write(JSON.stringify(failure) + '\n')
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
  const traceDir = path.join(runDir, 'traces')
  const { readdirSync } = await import('node:fs')
  for (const file of readdirSync(traceDir)) {
    if (file.startsWith(`g92-${variant}-`) && file.endsWith('.zip')) {
      sanitizeTraceArchive(path.join(traceDir, file), { identifiers: [...privateIds] })
    }
  }
}
