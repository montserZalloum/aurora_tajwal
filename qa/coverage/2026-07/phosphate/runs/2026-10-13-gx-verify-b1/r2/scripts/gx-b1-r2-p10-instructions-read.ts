import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { p10 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('P-10 read requires guarded R2 clone.')
const actor = 'QA-GX-QB1-PAYROLL'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const channels = [] as Array<Record<string, unknown>>
  for (const channel of ['cash', 'bank'] as const) {
    const result = await p10.readInstructions(page, { scope: '2026-07', channel }, { config, evidence: 'none' })
    channels.push({
      channel,
      rowCount: result.rows.length,
      rows: result.rows.map((row) => {
        const values = Object.values(row)
        const alias = values.map((value) => String(value).match(/\bE\d{2}\b/)?.[0]).find(Boolean) ?? null
        const statusEntry = Object.entries(row).find(([key]) => /status|الحالة|وضع/i.test(key))
        const amountEntry = Object.entries(row).find(([key]) => /amount|المبلغ|الصافي/i.test(key))
        const completenessEntry = Object.entries(row).find(([key]) => /اكتمال|البيانات|incomplete/i.test(key))
        return {
          alias,
          statusLabel: statusEntry?.[0] ?? null,
          statusValue: statusEntry?.[1] ?? null,
          amountLabel: amountEntry?.[0] ?? null,
          amountValue: amountEntry?.[1] ?? null,
          completenessLabel: completenessEntry?.[0] ?? null,
          completenessValue: completenessEntry?.[1] ?? null,
          rowFieldLabels: Object.keys(row),
        }
      }),
    })
  }
  const artifact = { database: config.expectedDb, month: '2026-07', actor, channels, actionUsed: 'p10.readInstructions', capturedAt: new Date().toISOString() }
  const output = path.join(config.runDir, 'data/gx-b1-r2-p10-instructions-read.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({ output, channels: channels.map(({ channel, rowCount }) => ({ channel, rowCount })) }) + '\n')
} finally {
  await closeContext(context, { config })
  await browser.close()
}
