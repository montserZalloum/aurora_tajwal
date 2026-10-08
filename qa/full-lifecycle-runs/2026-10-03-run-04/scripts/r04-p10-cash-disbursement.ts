import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/errors.js'
import { p10 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('R04 P-10 disbursement refuses a non-R04 database.')
const input = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04/cash-disbursement-r04.json', 'utf8')) as {
  purpose: string
  period: string
  channel: 'cash'
  cashierLogin: string
  cashierId: string
  records: Array<{ alias: string; voucherNo: string; signatureKey: string }>
}
if (input.period !== '2026-07' || input.channel !== 'cash' || input.cashierLogin !== 'U-104' || input.records.length !== 4) {
  throw new Error('R04 private cash-channel fixture does not match the July cohort.')
}
const scope = input.period
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
function failure(error: unknown) {
  if (error instanceof ProductError) return { type: 'ProductError', kind: error.kind, status: error.status ?? null, message: error.message, payload: error.payload ?? null }
  if (error instanceof HarnessError) return { type: 'HarnessError', kind: error.kind, message: error.message }
  return { type: error instanceof Error ? error.name : 'unknown', message: error instanceof Error ? error.message : String(error) }
}
const updates: Array<{ alias: string; status?: number; outcome: string }> = []
let beforeCount: number | null = null
let afterCount: number | null = null
let generated: unknown = null
let downloaded: { savedPath: string; rowCount: number; headerKeys: string[] } | null = null
let transmitted: unknown = null
let stoppedAt: ReturnType<typeof failure> | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  try {
    const before = await p10.readInstructions(page, { scope, channel: 'cash' }, { config, evidence: 'shot', evidenceKey: 'R04-p10-cash-instructions-before' })
    beforeCount = before.rows.length
    for (const [index, record] of input.records.entries()) {
      const response = await p10.fillChannelData(page, {
        scope,
        channel: 'cash',
        instruction: record.alias,
        fields: { voucher_no: record.voucherNo, cashier_id: input.cashierId, signature_key: record.signatureKey },
      }, { config, evidence: index === 0 ? 'shot' : 'none', evidenceKey: index === 0 ? 'R04-p10-first-cash-channel-data' : undefined })
      if (response.status < 200 || response.status >= 300) throw new Error(`P-10 channel data update returned HTTP ${response.status} for ${record.alias}.`)
      updates.push({ alias: record.alias, status: response.status, outcome: 'saved-via-P10' })
    }
    const after = await p10.readInstructions(page, { scope, channel: 'cash' }, { config })
    afterCount = after.rows.length
    generated = await p10.generateFile(page, { scope, channel: 'cash' }, { config, evidence: 'shot', evidenceKey: 'R04-p10-cash-file-generated' })
    const generatedStatus = Number((generated as { status?: number }).status ?? 0)
    if (generatedStatus < 200 || generatedStatus >= 300) throw new Error(`P-10 file generation returned HTTP ${generatedStatus}.`)
    const file = await p10.downloadFile(page, { scope, channel: 'cash' }, { config })
    downloaded = { savedPath: file.savedPath, rowCount: file.rows.length, headerKeys: file.rows[0] ? Object.keys(file.rows[0]).sort() : [] }
    if (file.rows.length !== 4) throw new Error(`P-10 cash CSV contains ${file.rows.length} rows; expected 4 cohort rows.`)
    transmitted = await p10.transmit(page, { scope, channel: 'cash' }, { config, evidence: 'shot', evidenceKey: 'R04-p10-cash-file-transmitted' })
    const transmittedStatus = Number((transmitted as { status?: number }).status ?? 0)
    if (transmittedStatus < 200 || transmittedStatus >= 300) throw new Error(`P-10 transmission returned HTTP ${transmittedStatus}.`)
  } catch (error) {
    stoppedAt = failure(error)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const result = { database: config.expectedDb, actor: 'U-104/payroll_accountant', period: scope, channel: 'cash',
  fixture: 'private-r04/cash-disbursement-r04.json (synthetic voucher and signature fields only)',
  beforeCount, updates, afterCount, generated, downloaded, transmitted, stoppedAt }
writeFileSync(`${config.runDir}/data/p10-cash-disbursement.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
if (stoppedAt || updates.length !== input.records.length || beforeCount !== 4 || afterCount !== 4 || downloaded?.rowCount !== 4 || !transmitted) process.exitCode = 2
