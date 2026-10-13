import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'
import { p10 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

type ExpectedPerson = { alias: string; net: string; payable: string }
type UiRow = Record<string, string>

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2', 'cash mechanics require the guarded R2 clone')
const actor = 'QA-GX-QB1-PAYROLL'
const expectedPath = path.join(config.runDir, 'data/gx-b1-r2-settlement-expected.json')
const expected = JSON.parse(readFileSync(expectedPath, 'utf8')) as { people: ExpectedPerson[]; personTruncatedSettlementTotal: string }
const expectedPositive = expected.people.filter((person) => Number(person.payable) > 0)
assert.equal(expectedPositive.length, 9)
assert.equal(expected.personTruncatedSettlementTotal, '6894.26')
const expectedByAmount = new Map(expectedPositive.map((person) => [person.payable, person]))
const personPatterns = [
  "('E04','%موظف اختبار E04%')", "('E05','%موظف اختبار E05%')", "('E12','%موظف اختبار E12%')",
  "('E16','%موظف اختبار E16%')", "('E18','%موظف اختبار E18%')", "('E20','%موظف اختبار E20%')",
  "('E25','%موظف اختبار E25%')", "('E27','%موظف اختبار E27%')", "('E37','%موظف اختبار E37%')",
  "('E39','%موظف اختبار E39%')", "('E40','%موظف اختبار E40%')",
].join(',\n')

const setupRaw = readonlyQuery(`
  SELECT json_build_object(
    'cashierId', (SELECT id FROM user_account WHERE login='${actor}' AND status='active' LIMIT 1),
    'activeCashierMatches', (SELECT count(*)::int FROM user_account WHERE login='${actor}' AND status='active'),
    'existingLiveJulyCashFiles', (SELECT count(*)::int FROM payment_file WHERE channel='cash' AND scope_ref='2026-07' AND status <> 'voided')
  )::text
`, { name: 'gx-b1-r2-p10-cash-setup-preflight', config }).result.trim()
assert.ok(setupRaw, 'cash mechanics preflight returned no JSON')
const setup = JSON.parse(setupRaw) as { cashierId: string | null; activeCashierMatches: number; existingLiveJulyCashFiles: number }
assert.equal(setup.activeCashierMatches, 1, 'the existing owning QA account must be available as the synthetic cashier')
assert.ok(setup.cashierId && /^[A-Za-z0-9_-]{1,64}$/.test(setup.cashierId), 'cashier must be an existing ID-shaped account')
assert.equal(setup.existingLiveJulyCashFiles, 0, 'refusing to create a second live July cash file')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
const channelUpdates: Array<{ alias: string; status: number }> = []
let visibleSummary: Array<{ alias: string; amount: string; status: string }> = []
let generated: { status: number; json: Record<string, unknown> } | undefined
let screenshot: string | null = null
try {
  const page = await loginAs(context, actor, config)
  const before = await p10.readInstructions(page, { scope: '2026-07', channel: 'cash' }, { config, evidence: 'none' })
  assert.equal(before.rows.length, 9, 'expected nine positive July cash instructions')
  const matchedBefore = before.rows.map((row) => {
    const amount = String(row.amount ?? '').replaceAll(',', '')
    const expectedPerson = expectedByAmount.get(amount)
    assert.ok(expectedPerson, 'every visible cash amount must match one independent positive payable')
    return { row, amount, expectedPerson }
  })
  assert.equal(new Set(matchedBefore.map((entry) => entry.expectedPerson.alias)).size, 9, 'each positive alias must appear exactly once')

  for (const { row, expectedPerson } of matchedBefore) {
    const result = await p10.fillChannelData(page, {
      scope: '2026-07',
      channel: 'cash',
      // Amount is an alias-safe business key and is unique in this nine-row set.
      instruction: row.amount,
      fields: {
        voucher_no: `DERIVED-QA-GX-B1-R2-CASH-${expectedPerson.alias}`,
        cashier_id: setup.cashierId!,
        signature_key: `DERIVED-QA-NOT-A-REAL-SIGNATURE-${expectedPerson.alias}`,
      },
    }, { config, evidence: 'none' })
    channelUpdates.push({ alias: expectedPerson.alias, status: result.status })
  }
  assert.ok(channelUpdates.every((result) => result.status >= 200 && result.status < 300), 'all nine synthetic mechanics-only coordinate writes must pass')

  const readyRows = await p10.readInstructions(page, { scope: '2026-07', channel: 'cash' }, { config, evidence: 'none' })
  visibleSummary = readyRows.rows.map((row) => {
    const amount = String(row.amount ?? '').replaceAll(',', '')
    const expectedPerson = expectedByAmount.get(amount)
    assert.ok(expectedPerson, 'post-fill row amount must still match the unchanged independent payable')
    return { alias: expectedPerson.alias, amount, status: row.status }
  })
  assert.equal(visibleSummary.length, 9)
  assert.ok(visibleSummary.every((row) => row.status === 'طبيعية'), 'all nine cash instructions must be visibly normal before generation')

  generated = await p10.generateFile(page, { scope: '2026-07', channel: 'cash' }, { config, evidence: 'none' })
  assert.ok(generated.status >= 200 && generated.status < 300)
  const response = generated.json as { id?: unknown; instruction_count?: unknown; total?: unknown }
  assert.equal(typeof response.id, 'string')
  assert.match(response.id as string, /^[A-Za-z0-9_-]{1,64}$/)
  assert.equal(response.instruction_count, 9)
  assert.equal(response.total, '6894.26')

  const summaryCard = page.locator('section.card').filter({ hasText: 'ملف الدفع — الإجمالي المُخدَّم' })
  assert.equal(await summaryCard.count(), 1, 'P-10 generated-file aggregate card should be uniquely visible')
  mkdirSync(path.join(config.runDir, 'screenshots'), { recursive: true, mode: 0o700 })
  screenshot = path.join(config.runDir, 'screenshots/gx-b1-r2-p10-cash-file-generated.png')
  await summaryCard.screenshot({ path: screenshot, animations: 'disabled', timeout: config.timeoutMs })
} finally {
  await closeContext(context, { config })
  await browser.close()
}

assert.ok(generated, 'P-10 file generation did not return')
const response = generated.json as { id: string; instruction_count: number; total: string }
const fileId = response.id
const fileReadbackSql = readonlyQuery(`
  WITH aliases(alias, person_pattern) AS (VALUES ${personPatterns}),
  file_row AS (
    SELECT id, channel, scope_ref, status, instruction_count, total::text AS total
      FROM payment_file WHERE id='${fileId}'
  ),
  attached AS (
    SELECT a.alias, pi.status, pi.amount::text AS amount, pi.payment_file_id,
           pi.channel_data->>'voucher_no' AS voucher_no,
           pi.channel_data->>'cashier_id' AS cashier_id,
           pi.channel_data->>'signature_key' AS signature_key
      FROM payment_instruction pi
      JOIN person p ON p.id=pi.person_id
      JOIN aliases a ON p.status <> 'archived' AND p.merged_into_person_id IS NULL
       AND (p.name_ar ILIKE a.person_pattern OR p.name_en ILIKE a.person_pattern OR p.master_job_number ILIKE a.person_pattern)
     WHERE pi.payment_file_id='${fileId}'
  )
  SELECT json_build_object(
    'fileMatches', (SELECT count(*)::int FROM file_row),
    'file', (SELECT json_build_object('id', id, 'channel', channel, 'scope', scope_ref, 'status', status, 'instructionCount', instruction_count, 'total', total) FROM file_row),
    'attachedCount', (SELECT count(*)::int FROM attached),
    'normalCount', (SELECT count(*)::int FROM attached WHERE status='normal'),
    'aliases', COALESCE((SELECT json_agg(json_build_object(
      'alias', alias,
      'amount', amount,
      'status', status,
      'linkedToResponseFile', payment_file_id='${fileId}',
      'voucherMarkedDerivedQa', voucher_no LIKE 'DERIVED-QA-GX-B1-R2-CASH-%',
      'cashierMatchesExistingQaActor', cashier_id='${setup.cashierId}',
      'signatureMarkedNotReal', signature_key LIKE 'DERIVED-QA-NOT-A-REAL-SIGNATURE-%'
    ) ORDER BY alias) FROM attached), '[]'::json)
  )::text
`, { name: 'gx-b1-r2-p10-generated-cash-file-readback', config })
const fileReadbackRaw = fileReadbackSql.result.trim()
assert.ok(fileReadbackRaw, 'P-10 generated file SQL readback returned no JSON')
const fileReadback = JSON.parse(fileReadbackRaw) as {
  fileMatches: number
  file: { id: string; channel: string; scope: string; status: string; instructionCount: number; total: string } | null
  attachedCount: number
  normalCount: number
  aliases: Array<{ alias: string; amount: string; status: string; linkedToResponseFile: boolean; voucherMarkedDerivedQa: boolean; cashierMatchesExistingQaActor: boolean; signatureMarkedNotReal: boolean }>
}
const expectedByAlias = new Map(expectedPositive.map((person) => [person.alias, person]))
const includedChecks = fileReadback.aliases.map((row) => {
  const person = expectedByAlias.get(row.alias)
  return {
    alias: row.alias,
    amountMatchesIndependentPayable: row.amount === person?.payable,
    includedOnceAndNormal: row.status === 'normal' && row.linkedToResponseFile,
    derivedQaVoucher: row.voucherMarkedDerivedQa,
    existingQaCashier: row.cashierMatchesExistingQaActor,
    signatureTokenClearlyNotReal: row.signatureMarkedNotReal,
  }
})
const outcome = {
  database: config.expectedDb,
  case: 'P-10 cash disbursement mechanics after P-12 cohort settlements',
  period: '2026-07',
  actors: { disbursement: actor, syntheticCashier: actor },
  actionUsed: ['p10.readInstructions', 'p10.fillChannelData', 'p10.generateFile'],
  amountBasis: 'Existing product-created payment instructions and independent per-person payable oracle; no amounts were edited. Cash coordinates are DERIVED-QA mechanics only, not evidence of actual client payment or reconciliation.',
  preflight: { oneActiveCashierAccount: setup.activeCashierMatches === 1, noExistingLiveJulyCashFile: setup.existingLiveJulyCashFiles === 0 },
  channelDataUpdates: channelUpdates,
  visibleBeforeGeneration: { rows: visibleSummary, rowCount: visibleSummary.length, allNormal: visibleSummary.every((row) => row.status === 'طبيعية') },
  generatedFile: { httpStatus: generated.status, id: fileId, instructionCount: response.instruction_count, total: response.total },
  sqlReadback: fileReadback,
  checks: {
    generatedFileReadBack: fileReadback.fileMatches === 1 && fileReadback.file?.id === fileId,
    fileIsJulyCashGenerated: fileReadback.file?.channel === 'cash' && fileReadback.file?.scope === '2026-07' && fileReadback.file?.status === 'generated',
    nineRowsIncluded: fileReadback.attachedCount === 9 && fileReadback.normalCount === 9 && fileReadback.file?.instructionCount === 9,
    amountTotalMatches: fileReadback.file?.total === '6894.26' && response.total === '6894.26',
    everyAliasMatchesOnce: fileReadback.aliases.length === 9 && new Set(fileReadback.aliases.map((row) => row.alias)).size === 9,
    perAliasAmountsAndSyntheticMarkersMatch: includedChecks.every((row) => row.amountMatchesIndependentPayable && row.includedOnceAndNormal && row.derivedQaVoucher && row.existingQaCashier && row.signatureTokenClearlyNotReal),
    actualClientPaymentConfirmed: false,
  },
  checksByAlias: includedChecks,
  screenshot: screenshot ? path.relative(config.runDir, screenshot) : null,
  sqlReadbackArtifact: path.relative(config.runDir, fileReadbackSql.path),
  capturedAt: new Date().toISOString(),
}
const output = path.join(config.runDir, 'data/gx-b1-r2-p10-cash-file-generated.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(outcome, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ output, fileId, included: fileReadback.attachedCount, normal: fileReadback.normalCount, total: fileReadback.file?.total, allChecks: Object.values(outcome.checks).filter((value) => typeof value === 'boolean').every(Boolean) }) + '\n')
assert.ok(Object.values(outcome.checks).filter((value) => typeof value === 'boolean').every(Boolean), 'P-10 cash file did not match the guarded nine-instruction mechanics expectations')
