import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO queue inspection requires the guarded working DB and 3590/4763 stack.')
}
const queueReadback = JSON.parse(await import('node:fs').then(({ readFileSync }) => readFileSync(path.join(config.runDir, 'data/stage2-cemo-queue-details.json'), 'utf8'))) as {
  items: Array<{ id: string; kind: string; alias: string | null; entryDate: string; contractKey: string | null }>
}
const wanted = [
  queueReadback.items.find(item => item.kind === 'attribution_ambiguous' && item.alias === 'C07' && item.entryDate === '2026-07-10'),
].filter((item): item is NonNullable<typeof item> => Boolean(item))
if (wanted.length !== 1) throw new HarnessError('CONFIGURATION', `CEMO T-7 inspection needs the C07 July 10 attribution item, got ${wanted.length}.`)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const details: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const [index, item] of wanted.entries()) {
    const detail = await t7.openItem(page, { id: item.id }, index === 0
      ? { config, evidence: 'shot', evidenceKey: 'stage2-t7-cemo-attribution-detail' }
      : { config })
    details.push({ listed: item, detail })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-t7-cemo-item-details.json'), `${JSON.stringify({ database: config.expectedDb, actor: 'U-140/project_manager; T-7 item inspector', details }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(details.map(row => {
  const item = row.detail as Record<string, unknown>
  return { kind: item.kind, id: item.id, subject: item.subject, renderedText: item.renderedText }
}))}\n`)
