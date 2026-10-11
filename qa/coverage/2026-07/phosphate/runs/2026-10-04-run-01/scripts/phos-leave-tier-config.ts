import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { a7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Leave-tier configuration refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })

try {
  const page = await loginAs(context, 'U-133', config)
  const schedules = [
    {
      typeCode: 'ANNUAL',
      tiers: [{ fromDay: 1, toDay: null, percentage: '100.00', conditionKind: 'none' as const, evidenceRequired: false }],
      evidenceKey: 'phosphate-a7-annual-tiers',
    },
    {
      typeCode: 'SICK',
      tiers: [
        { fromDay: 1, toDay: 14, percentage: '100.00', conditionKind: 'none' as const, evidenceRequired: false },
        { fromDay: 15, toDay: 28, percentage: '100.00', conditionKind: 'hospitalised' as const, evidenceRequired: true },
        { fromDay: 15, toDay: 28, percentage: '50.00', conditionKind: 'medical_committee' as const, evidenceRequired: true },
      ],
      evidenceKey: 'phosphate-a7-sick-tiers',
    },
  ]
  const results: Array<Record<string, unknown>> = []
  for (const schedule of schedules) {
    const saved = await a7.saveTypeTiers(page, { typeCode: schedule.typeCode, tiers: schedule.tiers }, { config, evidence: 'shot', evidenceKey: schedule.evidenceKey })
    const visible = await page.getByTestId('a7-tier-row').evaluateAll((rows) => rows.map((row) => ({
      fromDay: (row.querySelector('[data-testid="a7-tier-from"]') as HTMLInputElement | null)?.value ?? '',
      toDay: (row.querySelector('[data-testid="a7-tier-to"]') as HTMLInputElement | null)?.value ?? '',
      percentage: (row.querySelector('[data-testid="a7-tier-percentage"]') as HTMLInputElement | null)?.value ?? '',
      conditionKind: (row.querySelector('[data-testid="a7-tier-condition"]') as HTMLSelectElement | null)?.value ?? '',
      evidenceRequired: (row.querySelector('[data-testid="a7-tier-evidence"]') as HTMLInputElement | null)?.checked ?? false,
    })))
    if (saved.status < 200 || saved.status >= 300 || visible.length !== schedule.tiers.length) throw new Error(`A-7 did not retain the requested ${schedule.typeCode} schedule.`)
    results.push({ typeCode: schedule.typeCode, httpStatus: saved.status, configuredTierCount: visible.length, tiers: visible, evidence: `screenshots/${schedule.evidenceKey}.png` })
  }
  const safe = {
    screen: 'A-7',
    actorRole: 'hr',
    reason: 'Phase C created ANNUAL and SICK with empty tiers; this fixes the leave-pay setup to the written defaults before payroll.',
    source: ['Annual: PRD §5.5.4 BR-10b and PD-393; JOURNEY.md §J-21 explains A-7 entry and the 14-day entitlement inference, not pay percentages.', 'Sick days 1–14 at 100% with no condition: Phase 5 payroll spec §2.7 statutory sick tiers; PRD §5.5.4; PD-393.', 'Sick days 15–28 at 100% for hospitalisation, evidence required: Phase 5 payroll spec §2.7; PRD §5.5.4; PD-393.', 'Sick days 15–28 at 50% for medical committee, evidence required: Phase 5 payroll spec §2.7; PRD §5.5.4; PD-393.', 'JOURNEY.md §J-21 documents the type fields and monthly sick accrual.'],
    results,
    approvedRequests: 'Existing approved requests keep the zero-percent tier_applied snapshot written at decision time; no duplicate request or off-UI rewrite was made.',
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/leave-tier-config.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify(safe) + '\n')
} finally {
  await closeContext(context)
  await browser.close()
}
