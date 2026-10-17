import { readFileSync } from 'node:fs'
import path from 'node:path'
import { e3, p2, p4, p12 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

type Person = { alias: string; jobNumber: string; personId: string; nameAr: string }

const config = loadConfig()
assertGuardedDatabase(config)
const mode = process.env.GDV1_SAFE_CAPTURE ?? ''
const runDir = config.runDir
const screenshotDir = path.join(runDir, 'screenshots')
const goldenDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const people = JSON.parse(readFileSync(path.join(goldenDir, 'data/registered-people.json'), 'utf8')) as Person[]
const scope = (JSON.parse(readFileSync(path.join(goldenDir, 'data/stage2-gold05-p2-seq2-run.json'), 'utf8')) as { departmentId?: string }).departmentId
if (!scope) throw new HarnessError('CONFIGURATION', 'Safe capture could not resolve the Golden May P-2 scope.')

function personByAlias(alias: string): Person {
  const person = people.find((candidate) => candidate.alias === alias)
  if (!person) throw new HarnessError('CONFIGURATION', `Safe capture could not resolve alias ${alias}.`)
  return person
}

function sql(value: string) { return `'${value.replaceAll("'", "''")}'` }

async function screenshot(page: import('playwright-core').Page, file: string, person: Pick<Person, 'nameAr' | 'jobNumber'>): Promise<void> {
  await page.evaluate(({ nameAr, jobNumber }) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      let text = node.textContent ?? ''
      if (nameAr) text = text.replaceAll(nameAr, '████████')
      if (jobNumber) text = text.replaceAll(jobNumber, '████████')
      text = text.replace(/#[A-Z0-9]{20,}/g, '#[record]').replace(/\b[0-9A-HJKMNP-TV-Z]{26}\b/gi, '[record]')
      node.textContent = text
    }
  }, person)
  const main = page.locator('main')
  await main.screenshot({
    path: path.join(screenshotDir, file),
    animations: 'disabled',
    mask: [
      main.locator('input'),
      main.locator('select'),
      main.locator('[data-testid*="person"]'),
      main.locator('[data-testid="p12-slip-row"] > td:first-child'),
    ],
    maskColor: '#111827',
  })
}

async function targetForG92(): Promise<Person> {
  const contractFilter = mode === 'g92-rate'
    ? "ec.pay_rate=600 AND ec.effective_from=DATE '2026-07-02'"
    : "ec.pay_rate=990.2 AND ec.effective_from<=DATE '2026-07-01' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-07-01')"
  const rows = executePsql(config, `BEGIN READ ONLY;
SELECT p.id::text, p.master_job_number, p.name_ar
  FROM employment_contract ec
  JOIN person p ON p.id=ec.person_id
  JOIN department d ON d.id=ec.department_id
 WHERE ${contractFilter} AND ec.attendance_type='شهري'
   AND d.name_ar='الفوسفات'
 ORDER BY ec.created_at, ec.id;
ROLLBACK;`).split(/\r?\n/).filter(Boolean).map((row) => row.split('\t'))
  if (rows.length !== 1 || rows[0]?.length !== 3) throw new HarnessError('CONFIGURATION', 'Safe capture did not resolve the unique July Phosphate control person.')
  const [personId, jobNumber, nameAr] = rows[0] as [string, string, string]
  return { alias: 'G92', personId, jobNumber, nameAr }
}

async function capture(): Promise<void> {
  let expectedDb: string
  let actor: string
  switch (mode) {
    case 'g91': expectedDb = 'tajwal_qa_gdv1_gold05_202605_retest'; actor = 'QA-GOLD05-PAYROLL'; break
    case 'g82': expectedDb = 'tajwal_qa_gdv1_gold05_202605_g82j'; actor = 'QA-GOLD05-PAYROLL'; break
    case 'g92-control': expectedDb = 'tajwal_qa_gdv1_phos_g92_control_world'; actor = 'U-104'; break
    case 'g92-same-day2': expectedDb = 'tajwal_qa_gdv1_phos_g92_same'; actor = 'U-104'; break
    case 'g92-same-mid': expectedDb = 'tajwal_qa_gdv1_phos_g92_mid'; actor = 'U-104'; break
    case 'g92-rate': expectedDb = 'tajwal_qa_gdv1_phos_g92_rate'; actor = 'U-104'; break
    default: throw new HarnessError('CONFIGURATION', 'Set GDV1_SAFE_CAPTURE to a supported evidence case.')
  }
  if (config.expectedDb !== expectedDb) throw new HarnessError('CONFIGURATION', 'Safe capture refused an unexpected database.')

  const isG92 = mode.startsWith('g92-')
  const person = isG92 ? await targetForG92() : personByAlias(mode === 'g82' ? 'D04' : 'D01')
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    if (mode === 'g91') {
      for (const alias of ['D01', 'D02', 'D03', 'D04']) {
        const target = personByAlias(alias)
        await p4.readPayslip(page, { person: target.jobNumber, month: '2026-05' }, { config })
        await screenshot(page, `g91-p4-${alias.toLowerCase()}.png`, target)
        await p12.readRunReadiness(page, { person: target.jobNumber, month: '2026-05' }, { config })
        await screenshot(page, `g91-p12-${alias.toLowerCase()}.png`, target)
      }
      return
    }

    if (mode === 'g82') {
      await p4.readPayslip(page, { person: person.jobNumber, month: '2026-05' }, { config })
      await screenshot(page, 'g82-p4-final-safe.png', person)
      await p12.readRunReadiness(page, { person: person.jobNumber, month: '2026-05' }, { config })
      await screenshot(page, 'g82-p12-settlement-final-safe.png', person)

      const runRows = executePsql(config, `BEGIN READ ONLY;
SELECT pr.sequence::text || E'\\t' || pr.id::text
  FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
 WHERE ap.department_id=${sql(scope)} AND ap.year_month='2026-05' AND pr.version_kind='payment'
   AND pr.sequence IN (6,7)
 ORDER BY pr.sequence;
ROLLBACK;`).split(/\r?\n/).filter(Boolean).map((row) => row.split('\t'))
      const prior = runRows.find((row) => row[0] === '6')
      const current = runRows.find((row) => row[0] === '7')
      if (!prior?.[1] || !current?.[1]) throw new HarnessError('CONFIGURATION', 'Safe capture could not resolve G-82 stale/frozen payment sequences.')
      await p2.readAllowanceStaleState(page, { month: '2026-05', scope, runId: prior[1], sequence: 6, expectStale: true }, { config })
      await screenshot(page, 'g82-p2-stale-final-safe.png', person)
      await p2.readAllowanceStaleState(page, { month: '2026-05', scope, runId: current[1], sequence: 7, expectStale: false }, { config })
      await screenshot(page, 'g82-p2-final-safe.png', person)
      return
    }

    if (mode === 'g92-control') {
      await p4.readPayslip(page, { person: person.jobNumber, month: '2026-07' }, { config })
      await screenshot(page, 'g92-control-p4-primary.png', person)
      return
    }

    if (mode === 'g92-rate') {
      await e3.readContracts(page, { person: person.jobNumber, asOf: '2026-07-01' }, { config })
      await screenshot(page, 'g92-rate-change-e3-first-rate.png', person)
    }
    const effective = mode === 'g92-same-mid' ? '2026-07-16' : '2026-07-02'
    await e3.readContracts(page, { person: person.jobNumber, asOf: effective }, { config })
    const output = mode === 'g92-same-day2'
      ? 'g92-same-day2-e3-amendment-after.png'
      : mode === 'g92-same-mid'
        ? 'g92-same-mid-e3-amendment-after.png'
        : 'g92-rate-change-e3-amendment-after.png'
    await screenshot(page, output, person)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

await capture()
console.log(`SAFE_CAPTURE_PASS ${mode}`)
