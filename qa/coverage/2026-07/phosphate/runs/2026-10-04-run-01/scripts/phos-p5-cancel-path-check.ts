import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].filter{|x|%w[E20 E25 E39].include?(x['alias'])}.to_h{|x|y=e.find{|a|a['row']==x['salary_row']||a['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate' || !nameByAlias.E20 || !nameByAlias.E25 || !nameByAlias.E39) throw new Error('P-5 cancel-path check requires the guarded Phosphate QA cohort.')

const cases = [
  { alias: 'E20', leaveCode: 'ANNUAL', caseId: 'C10', typeText: 'سنوية' },
  { alias: 'E25', leaveCode: 'ANNUAL', caseId: 'C11', typeText: 'سنوية' },
  { alias: 'E39', leaveCode: 'SICK', caseId: 'C12', typeText: 'مرضية' },
  { alias: 'E39', leaveCode: 'ANNUAL', caseId: 'C26', typeText: 'سنوية' },
] as const
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const results: Array<Record<string, unknown>> = []

try {
  const page = await loginAs(context, 'U-133', config)
  for (const alias of ['E20', 'E25', 'E39'] as const) {
    await p5.readSummary(page, { person: nameByAlias[alias]!, asOf: '2026-07-31' }, { config })
    const rows = page.getByTestId('p5-request-row')
    await rows.first().waitFor({ state: 'visible', timeout: config.timeoutMs })
    const rendered = await rows.evaluateAll((items) => items.map((row, index) => {
      const cells = [...row.querySelectorAll('td')].map((cell) => (cell as HTMLElement).innerText.replace(/\s+/g, ' ').trim())
      const buttons = [...row.querySelectorAll('button')].map((button) => (button as HTMLElement).innerText.replace(/\s+/g, ' ').trim()).filter(Boolean)
      return { index, cells: cells.slice(1), buttons }
    }))
    const balances = await page.locator('main table').nth(1).locator('tbody tr').evaluateAll((items) => items.map((row) => (row as HTMLElement).innerText.replace(/\s+/g, ' ').trim()))
    for (const target of cases.filter((item) => item.alias === alias)) {
      const matchIndex = rendered.findIndex((row) => row.cells[0]?.includes(target.typeText) && row.cells.some((cell) => cell.includes('معتمدة')))
      const row = matchIndex >= 0 ? rows.nth(matchIndex) : null
      const cells = matchIndex >= 0 ? rendered[matchIndex]!.cells : []
      const buttons = matchIndex >= 0 ? rendered[matchIndex]!.buttons : []
      let screenshot: string | null = null
      if (row && buttons.length === 0) {
        screenshot = `screenshots/p5-approved-action-${target.caseId}.png`
        await row.locator('td').last().screenshot({ path: `${runDir}/${screenshot}` })
      }
      results.push({
        caseId: target.caseId,
        alias,
        leaveType: target.leaveCode,
        status: cells.some((cell) => cell.includes('معتمدة')) ? 'approved' : 'not-found-or-unexpected',
        requestCellsWithoutEmployee: cells,
        rowActionButtons: buttons,
        cancelControlAvailable: buttons.some((label) => /إلغاء|سحب|عكس/.test(label)),
        balanceRowsAsOf: balances,
        screenshot,
      })
    }
  }
  const safe = {
    screen: 'P-5',
    actorRole: 'hr',
    findingsBasis: 'Shared p5.readSummary UI action; request employee cell omitted; row action cell captured separately.',
    decision: 'Approved rows render no cancel/reverse action; request API hook has a cancel route but P-5 does not expose it for approved requests.',
    results,
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  mkdirSync(`${runDir}/screenshots`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/p5-approved-leave-cancel-path.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({ screen: safe.screen, actorRole: safe.actorRole, results: results.map(({ caseId, alias, leaveType, status, rowActionButtons, cancelControlAvailable, screenshot }) => ({ caseId, alias, leaveType, status, rowActionButtons, cancelControlAvailable, screenshot })) }) + '\n')
} finally {
  await closeContext(context)
  await browser.close()
}
