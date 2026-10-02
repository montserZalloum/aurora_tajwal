import fs from 'node:fs'
import path from 'node:path'
import {
  ammanTimestamp,
  assertGuardedDatabase,
  closeContext,
  createContext,
  HarnessError,
  launchBrowser,
  loadConfig,
  loginAs,
  ProductError,
  readonlyQuery,
} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/index.js'

export const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01'

export async function openActor(actor: string, stack: 'main' | 'baseline' = 'main') {
  const config = loadConfig()
  assertGuardedDatabase(config)
  const expected = stack === 'baseline'
    ? { db: 'tajwal_qa_att_r01_b_baseline', api: 3701, app: 4874 }
    : { db: 'tajwal_qa_att_r01', api: 3700, app: 4873 }
  if (config.expectedDb !== expected.db || config.apiPort !== expected.api || config.appPort !== expected.app ||
      config.worktree !== '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1') {
    throw new HarnessError('CONFIGURATION', 'Lane B must use a guarded QP1 stack and the pinned product build.')
  }
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  await context.addInitScript(() => {
    const mask = () => {
      for (const aside of document.querySelectorAll('aside')) {
        const identity = aside.lastElementChild?.querySelector('.font-bold.text-white.truncate')
        if (identity && identity.textContent !== 'QP1 QA operator') identity.textContent = 'QP1 QA operator'
      }
      for (const row of document.querySelectorAll('main table tbody tr')) {
        if (row instanceof HTMLElement && !row.dataset.qbMasked &&
            !/QP1-E0[1-6]|QP1-batch-[12]|QP1-PHX-DEV-01/.test(row.textContent ?? '')) {
          row.dataset.qbMasked = '1'
          for (const cell of row.children) cell.textContent = '•••'
        }
      }
    }
    mask()
    new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
  })
  try {
    const page = await loginAs(context, actor, config)
    return {
      config, browser, context, page,
      async close() { try { await closeContext(context) } finally { await browser.close() } },
    }
  } catch (cause) {
    try { await closeContext(context) } finally { await browser.close() }
    throw cause
  }
}

export function writeJson(name: string, value: unknown): string {
  const file = path.join(RUN, 'data', name)
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  fs.chmodSync(file, 0o600)
  return file
}

export function readSql(stage: string, sql: string, config: ReturnType<typeof loadConfig>): unknown {
  const query = sql.trim().replace(/;\s*$/, '')
  if (!/^(SELECT|WITH)\b/i.test(query) || query.includes(';')) {
    throw new HarnessError('CONFIGURATION', 'QB read-back must be a single read-only SELECT.')
  }
  const script = path.join(RUN, 'scripts', `${stage}-readonly-verification.sql`)
  fs.writeFileSync(script, `${query};\n`, { mode: 0o600 })
  const read = readonlyQuery(query, { name: stage, config })
  const output = path.join(RUN, 'data', `${stage}-readonly-verification.txt`)
  fs.writeFileSync(output, `${read.result}\n`, { mode: 0o600 })
  return JSON.parse(read.result)
}

export function classifyFailure(cause: unknown): 'product' | 'harness' | 'environment' | 'uncertain' {
  if (cause instanceof ProductError) return 'product'
  if (cause instanceof HarnessError) {
    return ['CONFIGURATION', 'BROWSER', 'DATABASE', 'IO'].includes(cause.kind) ? 'environment' : 'harness'
  }
  return 'uncertain'
}

export function updateCase(input: {
  caseId: string
  alias: string
  sourceType: 'REAL' | 'DERIVED' | 'MIXED'
  sourceRows: string
  expected: unknown
  observed: unknown
  difference: unknown
  verdict: 'PASS' | 'FAIL' | 'BLOCKED' | 'UNVERIFIED'
  failureClass?: 'product' | 'harness' | 'environment' | 'uncertain'
  actor: string
  route: string
  action: string
  evidence: string[]
}): void {
  const file = path.join(RUN, 'data', 'QB-results.json')
  const result = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  const observations = result.observations as Record<string, unknown>
  observations[input.caseId] = input
  result.product_observations_started = true
  result.state = 'lane_b_running'
  writeJson('QB-results.json', result)

  const coverage = path.join(RUN, 'coverage-inputs.md')
  if (!fs.existsSync(coverage)) {
    fs.writeFileSync(coverage,
      '# QP-1 Lane B coverage inputs\n\n| Case | Alias | Source | Rows | Expected | Observed | Difference | Verdict |\n|---|---|---|---|---|---|---|---|\n',
      { mode: 0o600 })
  }
  const display = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value)).replaceAll('|', '\\|').replaceAll('\n', ' ')
  fs.appendFileSync(coverage,
    `| ${display(input.caseId)} | ${display(input.alias)} | ${input.sourceType} | ${display(input.sourceRows)} | ${display(input.expected)} | ${display(input.observed)} | ${display(input.difference)} | ${input.verdict} |\n`,
    { mode: 0o600 })
  const details = `actor ${input.actor}; route ${input.route}; action ${input.action}; expected ${display(input.expected)}; observed ${display(input.observed)}; evidence ${input.evidence.join(', ') || 'none'}; verdict ${input.verdict}${input.failureClass ? ` (${input.failureClass})` : ''}`
  fs.appendFileSync(path.join(RUN, 'journey-log.md'),
    `\n- ${ammanTimestamp()} — ${input.caseId} — ${details}.\n`, { mode: 0o600 })
}
