import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { loadConfig, assertGuardedDatabase, type E2EConfig } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

export type GoldenPerson = { alias: string; personId: string; jobNumber: string; nameAr: string }
export type GoldenScope = {
  siteName: string; departmentName: string; siteId: string; departmentId: string; entityId: string
  contractId: string; salary: string; payRateKind: string; attendanceType: string
}

export const config: E2EConfig = loadConfig()
assertGuardedDatabase(config)
if (!['tajwal_qa_gdpa_gold05_imp', 'tajwal_qa_gdpa_gold05_imp_after_controls'].includes(config.expectedDb ?? '')
  || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new Error('GDP lane A requires the guarded imported-stage or control clone and API/app ports 3761/4961.')
}
export const runDir = config.runDir
const fixturePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
export const people = JSON.parse(readFileSync(fixturePath, 'utf8')) as GoldenPerson[]
if (people.length !== 14 || people.some(person => !/^D\d{2}$/.test(person.alias))) throw new Error('Golden May alias fixture must contain D01–D14.')
export const personFor = (alias: string): GoldenPerson => {
  const person = people.find(candidate => candidate.alias === alias)
  if (!person) throw new Error(`Golden alias ${alias} is unavailable.`)
  return person
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`

export function scopeFor(alias: string): GoldenScope {
  const person = personFor(alias)
  const raw = executePsql(config, `BEGIN READ ONLY;
    SELECT json_build_object('siteName',s.name_ar,'departmentName',d.name_ar,'siteId',ec.site_id,
      'departmentId',ec.department_id,'entityId',ec.legal_entity_id,'contractId',ec.id,
      'salary',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,'attendanceType',ec.attendance_type)::text
      FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
      JOIN site s ON s.id=ec.site_id JOIN department d ON d.id=ec.department_id
     WHERE p.id=${q(person.personId)} AND ec.effective_from<=DATE '2026-05-31'
       AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-05-01')
     ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1;
    ROLLBACK;`, { applicationName: 'gdpa-runtime-scope' }).trim()
  if (!raw) throw new Error(`Golden alias ${alias} has no active May contract.`)
  return JSON.parse(raw) as GoldenScope
}

export const traceIdentifiers: string[] = (() => {
  const literals = people.map(person => `(${q(person.alias)},${q(person.personId)},${q(person.jobNumber)},${q(person.nameAr)})`).join(',')
  const raw = executePsql(config, `BEGIN READ ONLY;
    WITH target(alias,person_id,job_number,name_ar) AS (VALUES ${literals}), values_to_scrub(value) AS (
      SELECT person_id FROM target UNION ALL SELECT job_number FROM target UNION ALL SELECT name_ar FROM target
      UNION ALL SELECT ec.id FROM target t JOIN employment_contract ec ON ec.person_id=t.person_id
      UNION ALL SELECT ec.site_id FROM target t JOIN employment_contract ec ON ec.person_id=t.person_id
      UNION ALL SELECT ec.department_id FROM target t JOIN employment_contract ec ON ec.person_id=t.person_id
      UNION ALL SELECT ec.legal_entity_id FROM target t JOIN employment_contract ec ON ec.person_id=t.person_id
    ) SELECT COALESCE(json_agg(DISTINCT value),'[]'::json)::text FROM values_to_scrub;
    ROLLBACK;`, { applicationName: 'gdpa-trace-scrub-inputs' }).trim()
  return JSON.parse(raw || '[]') as string[]
})()

export async function openActor(browser: Browser, login: string, password?: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await createContext(browser, { config, userId: login })
  const previous = process.env.SEED_DEFAULT_PASSWORD
  try {
    if (password) process.env.SEED_DEFAULT_PASSWORD = password
    const page = await loginAs(context, login, config)
    return { context, page }
  } catch (error) {
    await closeContext(context)
    throw error
  } finally {
    if (previous === undefined) delete process.env.SEED_DEFAULT_PASSWORD
    else process.env.SEED_DEFAULT_PASSWORD = previous
    rmAuth(login)
  }
}

export function rmAuth(login: string): void {
  rmSync(authStatePath(login, config), { force: true })
}

export function maskPerson(page: Page, alias: string): Promise<void> {
  personFor(alias)
  return (async () => {
    await page.addStyleTag({ content: `
      [data-testid*="person"], [data-testid*="employee"] { color: transparent !important; -webkit-text-fill-color: transparent !important; background: #111827 !important; text-shadow: none !important; filter: blur(14px) !important; }
      [data-testid*="person"] *, [data-testid*="employee"] * { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; filter: blur(14px) !important; }
    ` }).catch(() => undefined)
    // Payroll, attendance, and leave screens often render the whole Golden roster.
    // Mask every identity in the fixture, not only the selected employee.
    for (const value of [...people.flatMap(person => [person.nameAr, person.jobNumber]), ...traceIdentifiers]) {
      if (!value || value.length < 4) continue
      // Person text is commonly nested inside a row that also contains dates/status,
      // so exact matching misses the actual name cell. Mask every containing text node.
      const matches = page.getByText(value, { exact: false })
      for (let index = 0; index < await matches.count(); index += 1) {
        await matches.nth(index).evaluate(node => {
          const element = node as HTMLElement
          element.style.color = 'transparent'
          element.style.backgroundColor = '#111827'
          element.style.textShadow = 'none'
          element.style.filter = 'blur(14px)'
        }).catch(() => undefined)
      }
    }
    // Detail panels sometimes render request, attendance, and contract keys in
    // evidence JSON. Blur technical tokens in place while leaving dates and money readable.
    await page.evaluate(() => {
      const token = /\b[A-Za-z0-9_-]{12,}\b/g
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      const nodes: Text[] = []
      while (walker.nextNode()) nodes.push(walker.currentNode as Text)
      for (const text of nodes) {
        if (!token.test(text.data)) { token.lastIndex = 0; continue }
        token.lastIndex = 0
        const parent = text.parentElement
        if (!parent) continue
        parent.style.color = 'transparent'
        parent.style.backgroundColor = '#111827'
        parent.style.textShadow = 'none'
        parent.style.filter = 'blur(14px)'
      }
    }).catch(() => undefined)
  })()
}

export async function saveShot(page: Page, alias: string, stem: string): Promise<string> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(stem)) throw new Error('Screenshot key is invalid.')
  await maskPerson(page, alias)
  const filename = path.join(runDir, 'screenshots', `${stem}.png`)
  mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 })
  await page.screenshot({ path: filename, fullPage: true, animations: 'disabled' })
  return path.relative(runDir, filename).split(path.sep).join('/')
}

export function saveData(stem: string, data: unknown): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(stem)) throw new Error('Data key is invalid.')
  const filename = path.join(runDir, 'data', `${stem}.json`)
  mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 })
  writeFileSync(filename, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  return path.relative(runDir, filename).split(path.sep).join('/')
}

export async function startTrace(context: BrowserContext, title: string): Promise<void> {
  await context.tracing.startChunk({ title })
}

export async function stopSanitizedTrace(context: BrowserContext, filename: string): Promise<string | null> {
  const fullPath = path.join(runDir, 'traces', filename)
  mkdirSync(path.dirname(fullPath), { recursive: true, mode: 0o700 })
  try {
    await context.tracing.stopChunk({ path: fullPath })
    sanitizeTraceArchive(fullPath, { identifiers: traceIdentifiers })
    return path.relative(runDir, fullPath).split(path.sep).join('/')
  } catch {
    return null
  }
}

export function readSql(name: string, sql: string) {
  return readonlyQuery(sql, { name, config })
}

export function timestamp(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date())
}

export function appendJourneyRow(row: {
  started: string; finished: string; actor: string; screen: string; action: string; expected: string; observed: string; evidence: string[]; verdict: string
}): void {
  const file = path.join(runDir, 'journey-log.md')
  if (!existsSync(file)) writeFileSync(file, '# Journey log — GDP QA lane A\n\n| Time (Asia/Amman) | Case / actor | Screen | Action | Expected | Observed | Evidence | Verdict |\n|---|---|---|---|---|---|---|---|\n', { encoding: 'utf8', mode: 0o600 })
  const cell = (value: string) => value.replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ')
  appendFileSync(file, `| ${cell(row.started)}–${cell(row.finished)} | ${cell(row.actor)} | ${cell(row.screen)} | ${cell(row.action)} | ${cell(row.expected)} | ${cell(row.observed)} | ${row.evidence.map(item => `\`${cell(item)}\``).join('<br>')} | ${cell(row.verdict)} |\n`, { encoding: 'utf8', mode: 0o600 })
}

export { assertGuardedDatabase, closeContext, createContext, launchBrowser }
