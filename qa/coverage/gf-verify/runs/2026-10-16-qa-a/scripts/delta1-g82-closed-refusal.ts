import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_d1_g82_phosphate_closed') throw new HarnessError('CONFIGURATION', 'G-82 closed refusal requires the migrated Phosphate July closed clone.')
const actor = 'U-133'
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const candidateQuery = readonlyQuery(`
  SELECT json_build_object('jobNumber',p.master_job_number,'contractId',ec.id)::text
  FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id JOIN person p ON p.id=ec.person_id
  WHERE ca.voided_at IS NULL AND ca.valid_from<=DATE '2026-07-31' AND (ca.valid_to IS NULL OR ca.valid_to>=DATE '2026-07-01')
    AND ec.effective_from<=DATE '2026-07-31' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-07-01')
  ORDER BY CASE WHEN ca.scope='personal' THEN 0 ELSE 1 END, ca.valid_from, ca.amount LIMIT 1
`, { name: 'delta1-g82-closed-allowance-target-resolve', config })
const candidate = candidateQuery.result.trim() ? JSON.parse(candidateQuery.result.trim()) as { jobNumber: string; contractId: string } : null
if (!candidate?.jobNumber || !candidate.contractId) throw new HarnessError('CONFIGURATION', 'The closed Phosphate July snapshot has no active allowance candidate.')
writeFileSync(candidateQuery.path, JSON.stringify({ database: config.expectedDb, alias: 'Phosphate July closed allowance witness', activeJulyAllowanceFound: true }) + '\n', { mode: 0o600 })

const beforeQuery = () => readonlyQuery(`
  SELECT json_build_object('periodStatus',(SELECT ap.status FROM accounting_period ap WHERE ap.year_month='2026-07' ORDER BY ap.status LIMIT 1),
    'allowances',COALESCE(json_agg(json_build_object('scope',ca.scope,'amount',ca.amount::text,'validFrom',ca.valid_from::text,
      'validTo',ca.valid_to::text,'voided',ca.voided_at IS NOT NULL,'reasonSaved',ca.void_reason IS NOT NULL) ORDER BY ca.scope,ca.valid_from,ca.amount),'[]'::json))::text
  FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id JOIN person p ON p.id=ec.person_id
  WHERE p.master_job_number=${q(candidate.jobNumber)} AND ec.id=${q(candidate.contractId)}
`, { name: 'delta1-g82-closed-allowance-state', config })
const before = JSON.parse(beforeQuery().result.trim()) as Record<string, any>
if (before.periodStatus !== 'closed') throw new HarnessError('CONFIGURATION', 'The selected July accounting period is not closed.')
const allowanceRows = before.allowances as Array<Record<string, any>>
const active = allowanceRows.filter(row => !row.voided && row.validFrom <= '2026-07-31' && (!row.validTo || row.validTo >= '2026-07-01'))
if (!active.length) throw new HarnessError('CONFIGURATION', 'The selected contract has no active July allowance in the closed clone.')

const browser = await launchBrowser(config)
let refusal: Record<string, unknown> = {}
try {
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    const contracts = (await e3.readContracts(page, { person: candidate.jobNumber, asOf: '2026-07-31' }, { config })).contracts
    const contract = contracts.find(row => row.id === candidate.contractId)
    if (!contract) throw new HarnessError('CONFIGURATION', 'E-3 did not expose the allowance contract at the July as-of date.')
    const uiRows = (await e3.readAllowances(page, { person: candidate.jobNumber, contract: candidate.contractId, asOf: '2026-07-31' }, { config })).allowances
    const wanted = uiRows.find(row => !row.scope.includes('ملغى') && active.some(item => item.amount === row.amount.replaceAll(',', '')))
    if (!wanted?.id) throw new HarnessError('CONFIGURATION', 'E-3 did not expose a matching active July allowance row.')
    refusal = await step(page, { name: 'G-82 Phosphate July closed-month E-3 void refusal', actor, screen: 'E-3',
      action: 'Attempt to void the existing active July allowance with a reason; add no records.',
      expected: 'E-3 refuses with an Arabic closed-month explanation and preserves the allowance.' }, async () => {
      try {
        const response = await e3.voidAllowance(page, { person: candidate.jobNumber, contract: candidate.contractId,
          allowance: wanted.id, reason: 'G-82 closed-month refusal verification.', asOf: '2026-07-31' }, { config })
        return { httpStatus: response.status, unexpectedlyAllowed: true }
      } catch (error) {
        if (!(error instanceof ProductError) || !error.status || error.status < 400) throw error
        const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
        const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
        const field = Array.isArray(details.fields) ? details.fields[0] as Record<string, unknown> | undefined : undefined
        const messageAr = String(payload.message_ar ?? field?.message_ar ?? '')
        const dialogText = await page.getByTestId('dialog-e3-allowance-void').innerText().catch(() => '')
        const arabicClosed = /[\u0600-\u06FF]/.test(messageAr) && /مغلق|مغلقة|إغلاق|إقفال/.test(messageAr)
        await page.getByTestId('dialog-e3-allowance-void').screenshot({ path: path.join(config.runDir, 'screenshots/delta1-g82-closed-refusal-arabic.png'), animations: 'disabled' }).catch(() => undefined)
        return { httpStatus: error.status, code: payload.code ?? null, messageAr, visibleArabic: /[\u0600-\u06FF]/.test(dialogText), arabicClosed }
      }
    }, config, { evidence: 'full', evidenceKey: 'delta1-g82-closed-refusal' }) as Record<string, unknown>
  } finally { await closeContext(context) }
} finally { await browser.close() }

const afterQuery = beforeQuery()
const after = JSON.parse(afterQuery.result.trim()) as Record<string, any>
const noChange = JSON.stringify(before.allowances) === JSON.stringify(after.allowances)
const pass = before.periodStatus === 'closed' && refusal.httpStatus === 409 && refusal.arabicClosed === true && noChange
const output = { gap: 'G-82', case: 'closed July refusal', database: config.expectedDb, alias: 'Phosphate July closed allowance witness', actor,
  addedRecords: 0, refusal, before, after, noChange, verdict: pass ? 'PASS' : 'FAIL', classification: pass ? null : 'product',
  sqlEvidence: path.relative(config.runDir, afterQuery.path).split(path.sep).join('/') }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/delta1-g82-closed-refusal.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: 'G-82', verdict: output.verdict, httpStatus: refusal.httpStatus, arabicClosed: refusal.arabicClosed, noChange })}\n`)
if (!pass) process.exitCode = 1
