import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/errors.js'
import { e3, p2, p4, t1, t5, t7, a17 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Post-close probes refuse a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

type Result = Record<string, unknown>
const results: Result[] = []
const browser = await launchBrowser(config)
const outputPath = path.join(runDir, 'data', 'c-postclose-probes.json')

function persist() {
  const output = { database: config.expectedDb, closedPeriod: '2026-07', snapshot: 'payment#1 frozen', probes: results }
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
}

async function screenshot(page: any, key: string) {
  await page.screenshot({ path: path.join(runDir, 'screenshots', `${key}.png`), fullPage: true }).catch(() => undefined)
}

function errorResult(error: unknown): Result {
  if (error instanceof ProductError) return { outcome: 'refused', classification: 'product response', kind: error.kind, status: error.status ?? null }
  if (error instanceof HarnessError) return { outcome: 'no successful action', classification: 'harness or UI control', kind: error.kind }
  return { outcome: 'no successful action', classification: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

async function probe(page: any, stage: string, expected: string, key: string, run: () => Promise<unknown>): Promise<Result> {
  try {
    const value = await run() as Record<string, any>
    await screenshot(page, key)
    return { stage, expected, outcome: 'action returned', classification: 'observe response/read-back', status: value?.status ?? value?.httpStatus ?? value?.preview?.httpStatus ?? null }
  } catch (error) {
    await screenshot(page, key)
    return { stage, expected, ...errorResult(error) }
  }
}

async function withActor<T>(actor: string, fn: (page: any) => Promise<T>): Promise<T> {
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    return await fn(page)
  } finally {
    await closeContext(context)
  }
}

try {
  const p2Control = JSON.parse(readFileSync(path.join(runDir, 'data', 'c-p2-postclose-control.json'), 'utf8'))
  results.push({
    stage: 'P-2 new audit run for closed July', expected: 'block new payroll run after close',
    outcome: p2Control.buttonEnabled ? 'enabled control; shared action timed out waiting for a response' : 'disabled control; shared action had timed out waiting for a response',
    classification: p2Control.buttonEnabled ? 'harness / unverified server outcome' : 'product UI guard; harness timeout in action',
    buttonVisible: p2Control.buttonVisible, buttonEnabled: p2Control.buttonEnabled, serverResponse: 'none matched', statusText: p2Control.statusText,
    verdict: p2Control.buttonEnabled ? 'UNVERIFIED' : 'PASS — closed-period control disabled',
  })
  persist()

  try { results.push(await withActor('QA-R03-OT-AUTH', async (page) => probe(
    page, 'T-1 correction in closed July', 'server or closed-period control refuses attendance edit', 'C-POSTCLOSE-T1-edit',
    () => t1.correctManualEntry(page, {
      alias: 'QA-E02', date: '2026-07-04', siteName: 'QA Phosphate R03 Site', departmentName: 'QA Phosphate R03 Operations',
      clockIn: '06:41', clockOut: '18:11', reasonCode: 'خطأ إدخال — تصحيح',
      note: 'DERIVED post-close refusal probe; request one minute change on the already corrected July 4 record.',
    }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-T1-edit' }),
  ))) } catch (error) { results.push({ stage: 'T-1 correction in closed July', expected: 'closed-period refusal', ...errorResult(error) }) }
  persist()

  try { results.push(await withActor('QA-R03-OT-AUTH', async (page) => {
    const listed = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-T7-open-items' })
    let target: any = null
    for (const row of listed.rows.filter((item: any) => item.status === 'open')) {
      const detail = await t7.openItem(page, { id: row.id }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-T7-open-item' })
      const text = JSON.stringify([detail.person_name_ar, detail.subject, detail.subject_ref, detail.evidence])
      if (text.includes('QA-E04') && text.includes('2026-07-22')) { target = { row, detail }; break }
    }
    if (!target) return { stage: 'T-7 decision in closed July', expected: 'refuse July decision; preserve R03-002 queue evidence', outcome: 'target queue item absent', classification: 'uncertain' }
    const controls = await page.getByTestId('t7-resolve').evaluateAll((items: Element[]) => items.map((item) => ({ text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(), enabled: !(item as HTMLButtonElement).disabled })))
    const item = await probe(page, 'T-7 discard decision for QA-E04 July 22', 'closed July queue decision is blocked; leave source-unsupported time unpaid', 'C-POSTCLOSE-T7-decision',
      () => t7.resolveItem(page, { resolution: 'discarded' }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-T7-decision' }))
    return { ...item, periodClosed: target.detail.period_closed === true, controls, queueKind: 'unpaired_punch', alias: 'QA-E04', date: '2026-07-22' }
  })) } catch (error) { results.push({ stage: 'T-7 decision in closed July', expected: 'closed-period refusal', ...errorResult(error) }) }
  persist()

  try { results.push(await withActor('QA-R03-ONBOARD-APP', async (page) => {
    const contracts = await e3.readContracts(page, { person: 'QA-E01', asOf: '2026-07-31' }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-E3-contract-before' })
    const contract = contracts.contracts[0]
    if (!contract?.id) return { stage: 'E-3 amend effective in closed July', expected: 'refuse retroactive contract change after close', outcome: 'no contract row available', classification: 'harness' }
    return probe(page, 'E-3 amendment effective 2026-07-31', 'server or closed-period control refuses retroactive change; rate held constant at 763.00', 'C-POSTCLOSE-E3-amend',
      () => e3.amendContract(page, {
        person: 'QA-E01', contract: contract.id, newRate: '763.00', effectiveFrom: '2026-07-31', asOf: '2026-07-31',
        reason: 'DERIVED post-close refusal probe; keep QA monthly rate unchanged if the form is accepted.',
      }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-E3-amend' }))
  })) } catch (error) { results.push({ stage: 'E-3 amendment effective in closed July', expected: 'closed-period refusal', ...errorResult(error) }) }
  persist()

  try { results.push(await withActor('QA-R03-SOD', async (page) => {
    const slip = await p4.readPayslip(page, { person: 'QA-E01', month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-P4-frozen-read' })
    const basic = slip.lines.find((line: any) => String(line.text).startsWith('الأجر الأساسي'))
    if (!basic?.quantity) return { stage: 'P-4 override on frozen payment snapshot', expected: 'refuse a new override on the closed frozen snapshot', outcome: 'basic quantity line unavailable', classification: 'harness' }
    return probe(page, 'P-4 proposal on frozen payment snapshot', 'server refuses an override on frozen July payment run; requested quantity equals displayed quantity', 'C-POSTCLOSE-P4-override',
      () => p4.proposeOverride(page, {
        person: 'QA-E01', month: '2026-07', line: 'الأجر الأساسي', appliedValue: String(basic.quantity),
        reason: 'تعليق صرف — موقف', note: 'DERIVED post-close freeze probe; keep the displayed basic quantity unchanged.',
      }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-P4-override' }))
  })) } catch (error) { results.push({ stage: 'P-4 proposal on frozen payment snapshot', expected: 'frozen-period refusal', ...errorResult(error) }) }
  persist()

  try { results.push(await withActor('QA-R03-OT-AUTH', async (page) => probe(
    page, 'T-5 rerun July import', 'duplicate workbook must reuse original batch; closed period must not gain a new batch', 'C-POSTCLOSE-T5-rerun',
    () => t5.probeDuplicateRefusal(page, {
      filePath: path.join(runDir, 'data', 'imports', 'QA-PHX-R03-2026-07-transactions.xlsx'),
      deviceSerial: 'QA-PHX-R03-D1', templateName: 'BioTime export — نظامي · XLSX',
    }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-T5-rerun' }),
  ))) } catch (error) { results.push({ stage: 'T-5 rerun July import', expected: 'duplicate / closed-period refusal', ...errorResult(error) }) }
  persist()

  try { results.push(await withActor('QA-R03-OT-AUTH', async (page) => {
    const requester = readonlyQuery("SELECT id FROM user_account WHERE login='QA-R03-OT-REQ'", { name: 'c-postclose-a17-requester', config }).result.trim()
    if (!requester) return { stage: 'A-17 authorization for closed July', expected: 'server refuses authorization dated into closed month', outcome: 'QA requester lookup empty', classification: 'harness' }
    return probe(page, 'A-17 authorization dated 2026-07-05', 'server refuses a new July authorization after close', 'C-POSTCLOSE-A17-auth',
      () => a17.createPersonDayAuthorization(page, {
        siteName: 'QA Phosphate R03 Site', departmentName: 'QA Phosphate R03 Operations', personAlias: 'QA-E01',
        date: '2026-07-05', hoursCeiling: '1.00', reasonText: 'تفويض إضافي تجريبي', requesterId: requester,
        note: 'DERIVED post-close refusal probe; source OT remains unauthorized and this synthetic authorization must not change the frozen run.',
        attachmentPath: '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/attachments/QA-E03-OT-auth-2026-07-25.pdf',
      }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-A17-auth' }))
  })) } catch (error) { results.push({ stage: 'A-17 authorization for closed July', expected: 'closed-period refusal', ...errorResult(error) }) }
  persist()

  const output = { database: config.expectedDb, closedPeriod: '2026-07', snapshot: 'payment#1 frozen', probes: results }
  persist()
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await browser.close()
}
