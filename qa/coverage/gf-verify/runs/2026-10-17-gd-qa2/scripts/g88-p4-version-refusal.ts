import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { p4 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_shut_g88_r3'
const actor = 'QA-SHUT0405-PAYROLL'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) throw new HarnessError('CONFIGURATION', 'P-4 diagnostics require the guarded QA2 stack.')
const save = (value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', 'g88-p4-version-refusal.json'), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const sql = JSON.parse(readonlyQuery(`SELECT json_build_object('runId',ai.allocation_payroll_run_id)::text FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id WHERE a.voucher_no='QA-GFVC-G88-CYCLE-S002' AND ai.due_period='2026-05'`, { name: 'g88-p4-version-target', config }).result.trim()) as { runId: string }
  const slip = await p4.readPayslip(page, { person: '90001', month: '2026-05', version: sql.runId }, { config, evidence: 'full', evidenceKey: 'g88-p4-advance-deduction' })
  const cycleOriginal = slip.versionOptions.find(option => /مكتمل/.test(option.label) && /الصرف/.test(option.label))
  const editableProbe = cycleOriginal ? await p4.readPayslip(page, { person: '90001', month: '2026-05', version: cycleOriginal.value }, { config, evidence: 'full', evidenceKey: 'g88-p4-partial-override-refusal' }) : null
  const rowStates = await page.getByTestId('p4-row').evaluateAll(rows => rows.map(row => ({
    id: row.getAttribute('data-row-key'),
    text: (row.textContent ?? '').replace(/\s+/g, ' ').trim(),
    overrideButtons: [...row.querySelectorAll<HTMLButtonElement>('[data-testid="p4-override"]')].map(button => ({ disabled: button.disabled, title: button.title })),
  })))
  const out = { database, actor, requestedRun: sql.runId, displayedRun: slip.version, options: slip.versionOptions, net: slip.net, lines: slip.lines, cycleOriginalProbe: editableProbe, rowStates, partialOverride: { result: rowStates.some(row => row.overrideButtons.some(button => button.title.includes('قسط السلفة يُسترد كاملاً'))) ? 'PASS' : 'BLOCKED', classification: 'product rule surfaced in P-4', reason: rowStates.flatMap(row => row.overrideButtons).map(button => button.title).find(title => title.includes('قسط السلفة')) ?? 'No editable cycle payment version was available.' } }
  save(out)
  process.stdout.write(`READ P-4 ${JSON.stringify({ requestedRun: out.requestedRun, displayedRun: out.displayedRun, advanceRows: rowStates.filter(r => /سلفة|سلف|قسط/.test(r.text)), partialOverride: out.partialOverride })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
