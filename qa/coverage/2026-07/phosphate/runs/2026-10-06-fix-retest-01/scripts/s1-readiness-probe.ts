// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// One-off live probe for the T-2 July readiness gate; all UI work uses shared actions.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S1 readiness probe requires guarded DB A.')
const runDir = config.runDir
const cohortPath = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json'; require 'yaml'; c=JSON.parse(File.read(ARGV[0])); e=YAML.load_file(ARGV[1])['employees']; puts JSON.generate(c['employees'].map{|x| y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']}; [y['name'],x['alias']]}.to_h)`
const aliasByName = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string>
const scope = { site: 'الفوسفات — الشيدية', department: 'الفوسفات' }
const dates = ['2026-07-02', '2026-07-12', '2026-07-29', '2026-07-30', '2026-07-31']

function aliasFor(displayName: string): string {
  const normalize = (value: string) => value.normalize('NFKC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[^\p{L}\p{N}]/gu, '')
  const candidate = normalize(displayName)
  const matches = Object.entries(aliasByName).filter(([name]) => {
    const key = normalize(name)
    return key.length >= 5 && (candidate === key || candidate.startsWith(key) || candidate.includes(key))
  })
  return matches.length === 1 ? matches[0]![1] : 'outside_cohort'
}

function scrub(value: string): string {
  let safe = value
  for (const [name, alias] of Object.entries(aliasByName)) safe = safe.replaceAll(name, alias)
  return safe.replace(/[0-9]{5,}/g, '[masked]').replace(/\s+/g, ' ').trim()
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
try {
  const page = await loginAs(context, 'U-121', config)
  const days: Array<Record<string, unknown>> = []
  for (const date of dates) {
    const input = { ...scope, date }
    const readiness = await t2.readDailySheetReadiness(page, input, { config })
    const safeBlockers = readiness.blockers.map((blocker) => ({
      kind: blocker.kind,
      alias: aliasFor(blocker.employee.display_name),
      hasEmployeeNumber: blocker.employee.employee_number !== null,
      day: blocker.day,
      problem: scrub(blocker.description),
      resolveLabel: blocker.resolution?.label ?? null,
      resolverLinkPresent: blocker.resolution !== null,
    }))
    let resolverProbe: Awaited<ReturnType<typeof t2.probeReadinessResolutionLinks>> | null = null
    if (readiness.blockers.length) resolverProbe = await t2.probeReadinessResolutionLinks(page, input, { config })
    let signRefusal: Awaited<ReturnType<typeof t2.assertDailySheetSignRefused>> | null = null
    if (date === '2026-07-02') {
      signRefusal = await t2.assertDailySheetSignRefused(page, { ...input, expectedKind: 'unpaired_punch' }, { config })
      writeFileSync(path.join(runDir, 'data', 's1-direct-sign-refusal.json'), `${JSON.stringify({ buildCommit, database: config.expectedDb, actorRole: 'preparer', date, ...signRefusal }, null, 2)}\n`, { mode: 0o600 })
    }
    const dayEvidence = {
      date,
      httpStatus: 200,
      ready: readiness.ready,
      signDisabled: readiness.signDisabled,
      signReason: scrub(readiness.signReason),
      panelBlockerCount: readiness.panelBlockerCount,
      blockerCount: safeBlockers.length,
      blockers: safeBlockers,
      resolverProbe,
      ...(signRefusal ? { signRefusal: { status: signRefusal.status, code: signRefusal.code, blockerKinds: signRefusal.blockerKinds } } : {}),
    }
    days.push(dayEvidence)
    if (safeBlockers.length > 0 && (date === '2026-07-02' || date === '2026-07-30')) {
      await page.evaluate(({ knownAliases, redactions }) => {
        const blockerRows = Array.from(document.querySelectorAll('li[data-testid="t2-readiness-blocker"]'))
        for (const redaction of redactions) {
          for (const row of blockerRows) {
            if (!(row.textContent ?? '').includes(redaction.name)) continue
            const heading = row.querySelector('.font-bold')
            if (heading) heading.textContent = `${redaction.alias} — ${redaction.day.split('-').reverse().join('/')}`
          }
        }
        const values = Object.entries(knownAliases)
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        let node = walk.nextNode()
        while (node) {
          let value = node.nodeValue ?? ''
          for (const [name, alias] of values) value = value.replaceAll(name, alias)
          for (const redaction of redactions) value = value.replaceAll(redaction.name, redaction.alias)
          node.nodeValue = value.replace(/[0-9]{5,}/g, '[masked]')
          node = walk.nextNode()
        }
        const style = document.createElement('style')
        style.textContent = 'aside, header { display:none !important } input, textarea { color:transparent !important; text-shadow:none !important } main table tbody { display:none !important }'
        document.head.appendChild(style)
      }, { knownAliases: aliasByName, redactions: readiness.blockers.map((blocker) => ({ name: blocker.employee.display_name, alias: aliasFor(blocker.employee.display_name), day: blocker.day })) })
      mkdirSync(path.join(runDir, 'screenshots'), { recursive: true, mode: 0o700 })
      const stem = `s1-readiness-${date.slice(-2)}`
      await page.screenshot({ path: path.join(runDir, 'screenshots', `${stem}.png`), fullPage: true, animations: 'disabled' })
      writeFileSync(path.join(runDir, 'screenshots', `${stem}.json`), `${JSON.stringify({ buildCommit, database: config.expectedDb, actorRole: 'preparer', date, masked: true }, null, 2)}\n`, { mode: 0o600 })
      dayEvidence['screenshotCaptured'] = true
    }
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  const evidence = { buildCommit, database: config.expectedDb, actorRole: 'preparer', scope: { site: 'PHOSPHATE-S1', department: 'PHOSPHATE' }, days }
  writeFileSync(path.join(runDir, 'data', 's1-readiness-ui-api.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, actorRole: 'preparer', dayCount: days.length, blockerCounts: days.map((day) => ({ date: day['date'], count: day['blockerCount'] })), result: 'captured' })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
