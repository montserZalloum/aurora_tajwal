import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { c1 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') {
  throw new HarnessError('CONFIGURATION', 'GX-B2-N01 read-only check refuses a non-b2 database.')
}

const clientRep = 'gx-a-u171a3'
const department = 'قسم QA مشتق GX-B2'
const date = '2026-07-02'
const month = '2026-07'
const dateLabel = '02/07/2026'
const outputFile = path.join(config.runDir, 'data/gx-b2-n01-client-terminal-label.json')
const screenshotFile = path.join(config.runDir, 'screenshots/gx-b2-n01-c1-terminal-label-after.png')
const traceFile = path.join(config.runDir, 'traces/gx-b2-n01-c1-terminal-label.zip')
const authFile = authStatePath(clientRep, config)
const hadAuthState = existsSync(authFile)
if (hadAuthState) throw new HarnessError('CONFIGURATION', 'Refusing to overwrite an existing client-representative auth state.')

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function summarize(read: Awaited<ReturnType<typeof c1.readClientSheets>>, label: string) {
  const matches = read.rows.filter((row) => row.text.includes(dateLabel))
  if (matches.length !== 1) {
    throw new HarnessError('SELECTOR_NOT_FOUND', `Expected one ${label} sheet for ${dateLabel}; found ${matches.length}.`)
  }
  const row = matches[0]!
  const status = row.text.includes('مكتمل') ? 'completed'
    : row.text.includes('بانتظار') ? 'pending'
      : 'unknown'
  return {
    count: read.count,
    date,
    periodKind: read.kind,
    period: read.period,
    sheetKeyHash: `sha256:${digest(row.key)}`,
    status,
    waitingAtAnotherStation: row.text.includes('بانتظار محطة أخرى'),
    hasApprove: row.hasApprove,
    hasReject: row.hasReject,
  }
}

async function main(): Promise<void> {
  const invitedPassword = process.env.INVITED_USER_PASSWORD ?? ''
  if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'The private client-representative credential is unavailable.')
  const priorPassword = process.env.SEED_DEFAULT_PASSWORD
  const browser = await launchBrowser(config)
  let context: Awaited<ReturnType<typeof createContext>> | undefined
  try {
    context = await createContext(browser, { config, userId: clientRep })
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    const page = await loginAs(context, clientRep, config, 'external')
    const c1StartedAt = new Date().toISOString()
    const c1Read = await c1.readClientSheets(page, { date, department }, {
      config,
      evidence: 'full',
      evidenceKey: 'gx-b2-n01-c1-terminal-label',
    })
    const c1CapturedAt = new Date().toISOString()
    const c1Sheet = summarize(c1Read, 'C-1')

    const c2StartedAt = new Date().toISOString()
    const c2Read = await c1.readClientSheets(page, { month, department }, { config })
    const c2CapturedAt = new Date().toISOString()
    const c2Sheet = summarize(c2Read, 'C-2')

    if (!existsSync(screenshotFile) || !existsSync(traceFile)) {
      throw new HarnessError('EVIDENCE', 'C-1 terminal-label screenshot or sanitized trace is missing.')
    }

    const result = {
      caseId: 'GX-B2-N01',
      actorRole: 'linked external client representative',
      sourceFixture: 'existing B2 derived July department; read-only',
      c1: { startedAt: c1StartedAt, capturedAt: c1CapturedAt, ...c1Sheet },
      c2: { startedAt: c2StartedAt, capturedAt: c2CapturedAt, ...c2Sheet },
      sameSheetKey: c1Sheet.sheetKeyHash === c2Sheet.sheetKeyHash,
      screenshot: path.relative(config.runDir, screenshotFile).split(path.sep).join('/'),
      trace: path.relative(config.runDir, traceFile).split(path.sep).join('/'),
    }
    mkdirSync(path.dirname(outputFile), { recursive: true, mode: 0o700 })
    writeFileSync(outputFile, `${JSON.stringify(result, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } finally {
    try {
      if (context) await closeContext(context)
    } finally {
      try {
        await browser.close()
      } finally {
        if (priorPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD
        else process.env.SEED_DEFAULT_PASSWORD = priorPassword
        if (!hadAuthState) unlinkSync(authFile)
      }
    }
  }
}

await main()
