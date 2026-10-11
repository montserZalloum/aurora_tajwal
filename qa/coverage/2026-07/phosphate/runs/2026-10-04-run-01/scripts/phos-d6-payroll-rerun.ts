import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-2 rerun refuses a non-Phosphate QA database.')

function safeBlockerSummary(details: unknown) {
  const items = details && typeof details === 'object' && Array.isArray((details as Record<string, unknown>).items)
    ? (details as { items: Array<Record<string, unknown>> }).items
    : []
  return items.map((item) => {
    const days = Array.isArray(item.days) ? item.days.filter((day): day is Record<string, unknown> => Boolean(day && typeof day === 'object')) : []
    const dates = days.flatMap((day) => typeof day.entry_date === 'string' ? [day.entry_date] : [])
    const statuses: Record<string, number> = {}
    for (const day of days) {
      const status = typeof day.status === 'string' ? day.status : 'unknown'
      statuses[status] = (statuses[status] ?? 0) + 1
    }
    return {
      kind: typeof item.kind === 'string' ? item.kind : 'unknown',
      ownerRole: typeof item.owner_role === 'string' ? item.owner_role : null,
      haltReason: typeof item.halt_reason === 'string' ? item.halt_reason : null,
      dayCount: typeof item.day_count === 'number' ? item.day_count : days.length,
      reasonCounts: item.reason_counts && typeof item.reason_counts === 'object' ? item.reason_counts : {},
      sampleDayCount: days.length,
      statuses,
      dateRange: dates.length ? [dates.sort()[0], dates.sort().at(-1)] : [],
    }
  })
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let result: Record<string, unknown>
try {
  const page = await loginAs(context, 'U-140', config)
  const outcome = await p2.startPayment(page, {
    month: '2026-07',
    scope: 'الفوسفات',
    classificationOverride: {
      reasonCode: 'RC-P12',
      note: 'PD-542 exception: three July days remain unassessed because paired OUT events on the second device are quarantined as unknown_badge; T-6 has no selectable repair. Preserve the system result and flag these days for review.',
    },
  }, { config, evidence: 'shot', evidenceKey: 'd6-payroll-rerun' })

  if (outcome.refused) {
    result = {
      period: '2026-07',
      scopeCode: 'PHOSPHATE',
      actorRole: 'project_manager',
      outcome: 'blocked',
      code: outcome.code,
      httpStatus: outcome.status,
      message: outcome.message,
      blockers: safeBlockerSummary(outcome.details),
    }
  } else {
    result = {
      period: '2026-07',
      scopeCode: 'PHOSPHATE',
      actorRole: 'project_manager',
      outcome: 'started',
      runId: outcome.runId,
      sequence: (outcome.response as Record<string, unknown>).sequence ?? null,
      status: outcome.status,
      classificationOverrideApplied: outcome.classificationOverrideApplied,
      ...(outcome.initialRefusal ? {
        initialRefusal: outcome.initialRefusal,
        initialRefusalStatus: outcome.initialRefusalStatus,
        initialGapCount: outcome.initialGapCount,
        initialGapDates: outcome.initialGapDates,
      } : {}),
      response: outcome.response,
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/data/payroll-rerun-attempt.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
