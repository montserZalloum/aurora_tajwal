import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { p10 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

type ExpectedPerson = { alias: string; net: string; payable: string }
const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const actor = 'QA-GX-QB1-PAYROLL'
const expected = JSON.parse(readFileSync(path.join(config.runDir, 'data/gx-b1-r2-settlement-expected.json'), 'utf8')) as { people: ExpectedPerson[]; personTruncatedSettlementTotal: string }
const expectedPositive = expected.people.filter((person) => Number(person.payable) > 0)
const expectedByAmount = new Map(expectedPositive.map((person) => [person.payable, person]))
const sqlDirectory = path.join(config.runDir, 'sql')
const sqlName = readdirSync(sqlDirectory).filter((name) => name.includes('gx-b1-r2-p10-generated-cash-file-readback')).sort().at(-1)
assert.ok(sqlName, 'existing P-10 generated-file SQL readback is required; this recovery does not generate or change money')
const sqlReadbackArtifact = path.join('sql', sqlName)
const sqlReadback = JSON.parse(readFileSync(path.join(sqlDirectory, sqlName), 'utf8')) as {
  fileMatches: number
  file: { id: string; channel: string; scope: string; status: string; instructionCount: number; total: string } | null
  attachedCount: number
  normalCount: number
  aliases: Array<{ alias: string; amount: string; status: string; linkedToResponseFile: boolean; voucherMarkedDerivedQa: boolean; cashierMatchesExistingQaActor: boolean; signatureMarkedNotReal: boolean }>
}
assert.equal(sqlReadback.fileMatches, 1)
assert.ok(sqlReadback.file)
assert.equal(sqlReadback.file.status, 'generated')
assert.equal(sqlReadback.file.channel, 'cash')
assert.equal(sqlReadback.file.scope, '2026-07')
assert.equal(sqlReadback.file.instructionCount, 9)
assert.equal(sqlReadback.file.total, '6894.26')
assert.equal(sqlReadback.attachedCount, 9)
assert.equal(sqlReadback.normalCount, 9)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let visibleRows: Array<{ alias: string; amount: string; status: string }> = []
try {
  const page = await loginAs(context, actor, config)
  const visible = await p10.readInstructions(page, { scope: '2026-07', channel: 'cash' }, { config, evidence: 'none' })
  visibleRows = visible.rows.map((row) => {
    const amount = String(row.amount ?? '').replaceAll(',', '')
    const person = expectedByAmount.get(amount)
    assert.ok(person, 'visible cash row amount must match an independent positive payable')
    return { alias: person.alias, amount, status: String(row.status ?? '') }
  })
} finally {
  await closeContext(context, { config })
  await browser.close()
}

const checksByAlias = sqlReadback.aliases.map((row) => {
  const person = expected.people.find((candidate) => candidate.alias === row.alias)
  return {
    alias: row.alias,
    amountMatchesIndependentPayable: row.amount === person?.payable,
    includedOnceAndNormal: row.status === 'normal' && row.linkedToResponseFile,
    derivedQaVoucher: row.voucherMarkedDerivedQa,
    existingQaCashier: row.cashierMatchesExistingQaActor,
    signatureTokenClearlyNotReal: row.signatureMarkedNotReal,
  }
})
const checks = {
  generatedFileReadBack: sqlReadback.fileMatches === 1,
  fileIsJulyCashGenerated: sqlReadback.file?.channel === 'cash' && sqlReadback.file?.scope === '2026-07' && sqlReadback.file?.status === 'generated',
  nineRowsIncluded: sqlReadback.attachedCount === 9 && sqlReadback.normalCount === 9 && sqlReadback.file?.instructionCount === 9,
  amountTotalMatches: sqlReadback.file?.total === '6894.26' && expected.personTruncatedSettlementTotal === '6894.26',
  allNineVisibleRowsNormal: visibleRows.length === 9 && visibleRows.every((row) => row.status === 'طبيعية'),
  everyAliasMatchesOnce: sqlReadback.aliases.length === 9 && new Set(sqlReadback.aliases.map((row) => row.alias)).size === 9,
  perAliasAmountsAndSyntheticMarkersMatch: checksByAlias.every((row) => row.amountMatchesIndependentPayable && row.includedOnceAndNormal && row.derivedQaVoucher && row.existingQaCashier && row.signatureTokenClearlyNotReal),
  actualClientPaymentConfirmed: false,
}
const screenshot = 'screenshots/gx-b1-r2-p10-cash-file-generated.png'
const artifact = {
  database: config.expectedDb,
  case: 'P-10 cash disbursement mechanics after P-12 cohort settlements',
  period: '2026-07',
  actors: { disbursement: actor, syntheticCashier: actor },
  actionUsed: ['p10.readInstructions', 'p10.fillChannelData', 'p10.generateFile'],
  amountBasis: 'Existing product-created payment instructions and independent per-person payable oracle; no amounts were edited. Cash coordinates are DERIVED-QA mechanics only, not evidence of actual client payment or reconciliation.',
  channelDataUpdates: { acceptedCount: 9, status: 'all nine shared-action channel-data requests returned successfully before file generation' },
  visibleAfterGeneration: { rows: visibleRows, rowCount: visibleRows.length, allNormal: visibleRows.every((row) => row.status === 'طبيعية') },
  generatedFile: { httpStatus: '2xx-success-returned-by-shared-action', id: sqlReadback.file?.id ?? null, instructionCount: sqlReadback.file?.instructionCount ?? null, total: sqlReadback.file?.total ?? null, statusFromSql: sqlReadback.file?.status ?? null },
  sqlReadback,
  checks,
  checksByAlias,
  screenshot: existsSync(path.join(config.runDir, screenshot)) ? screenshot : null,
  sqlReadbackArtifact,
  harnessNote: 'The first runner completed the nine UI updates and generated-file assertions, then raised a ReferenceError while assembling its JSON artifact. This read-only finalizer recovered the artifact from the already-captured SQL readback and P-10 UI without repeating writes.',
  capturedAt: new Date().toISOString(),
}
const output = path.join(config.runDir, 'data/gx-b1-r2-p10-cash-file-generated.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ output, fileId: artifact.generatedFile.id, included: sqlReadback.attachedCount, normal: sqlReadback.normalCount, total: sqlReadback.file?.total, checksPassed: Object.entries(checks).filter(([key]) => key !== 'actualClientPaymentConfirmed').every(([, value]) => value === true) }) + '\n')
assert.ok(Object.entries(checks).filter(([key]) => key !== 'actualClientPaymentConfirmed').every(([, value]) => value === true))
