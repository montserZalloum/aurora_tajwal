import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { loadConfig, assertGuardedDatabase, type E2EConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import type { ActionPage } from '../../../../../../tools/e2e/actions/types.js'

export type GoldenPerson = { alias: string; jobNumber: string; personId: string; nameAr: string }
export type RuntimeScope = { siteName: string; departmentName: string; siteId: string; departmentId: string; entityId: string }

export const config: E2EConfig = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new Error('GDP lane A scripts require the guarded Golden May clone and assigned ports.')
}
export const runDir = config.runDir
export const actionOptions = { config, evidence: 'none' as const }

const peoplePath = path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
export const people = JSON.parse(readFileSync(peoplePath, 'utf8')) as GoldenPerson[]
if (['D01', 'D02', 'D03', 'D04'].some((alias) => !people.some((person) => person.alias === alias))) {
  throw new Error('The private Golden alias map does not contain the required D01–D04 fixtures.')
}
export const traceIdentifiers = people.flatMap((person) => [person.personId, person.jobNumber, person.nameAr])

for (const directory of ['data', 'screenshots', 'traces', 'sql', 'logs', 'auth']) {
  mkdirSync(path.join(runDir, directory), { recursive: true, mode: 0o700 })
}

export function personFor(alias: string): GoldenPerson {
  const person = people.find((candidate) => candidate.alias === alias)
  if (!person) throw new Error(`Golden alias ${alias} is unavailable.`)
  return person
}

export function scopeFor(alias: string): RuntimeScope {
  const person = personFor(alias)
  if (!/^[A-Za-z0-9_-]+$/.test(person.personId)) throw new Error('The private alias map contains an invalid person key.')
  const result = executePsql(config, `
    SELECT json_build_object(
      'siteName',s.name_ar,'departmentName',d.name_ar,
      'siteId',ec.site_id,'departmentId',ec.department_id,'entityId',ec.legal_entity_id
    )::text
      FROM employment_contract ec
      JOIN site s ON s.id=ec.site_id
      JOIN department d ON d.id=ec.department_id
     WHERE ec.person_id='${person.personId}' AND ec.status='active'
     ORDER BY ec.is_primary DESC,ec.effective_from DESC
     LIMIT 1
  `, { applicationName: 'tajwal-gdpa-runtime-scope' })
  if (!result) throw new Error(`Golden alias ${alias} has no active contract.`)
  return JSON.parse(result) as RuntimeScope
}

export function sqlReadback(name: string, sql: string) {
  return readonlyQuery(sql, { name, config })
}

export function temporaryTimesheet(rows: Array<{ employeeNumber: string; date: string; in: string; out: string; reason: string }>) {
  const directory = mkdtempSync(path.join(tmpdir(), 'gdpa-derived-timesheet-'))
  const filePath = path.join(directory, 'derived-attendance.csv')
  const headers = ['رقم الموظف', 'التاريخ', 'دخول', 'خروج', 'السبب']
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`
  const body = [headers.join(','), ...rows.map((row) => [row.employeeNumber, row.date, row.in, row.out, row.reason].map(quote).join(','))].join('\n')
  writeFileSync(filePath, `${body}\n`, { encoding: 'utf8', mode: 0o600 })
  return {
    filePath,
    mapping: { employee_number: headers[0]!, date: headers[1]!, in: headers[2]!, out: headers[3]!, reason_code: headers[4]! },
    cleanup: () => rmSync(directory, { recursive: true, force: true }),
  }
}

export function writeData(name: string, value: unknown): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error('Run data name is not a safe artifact key.')
  const file = path.join(runDir, 'data', `${name}.json`)
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  return path.relative(runDir, file).split(path.sep).join('/')
}

export async function maskIdentity(page: ActionPage, person: GoldenPerson): Promise<void> {
  await page.addStyleTag({ content: `
    [data-testid*="person"] {
      color: transparent !important; -webkit-text-fill-color: transparent !important;
      background: #111827 !important; text-shadow: none !important; filter: blur(14px) !important;
    }
    [data-testid*="person"] * {
      color: transparent !important; -webkit-text-fill-color: transparent !important;
      text-shadow: none !important; filter: blur(14px) !important;
    }
    [data-col-key="person"], [data-col-key="employee"], [data-col-key="name"] {
      color: transparent !important; background: #111827 !important; text-shadow: none !important;
    }
  ` }).catch(() => undefined)
  for (const value of people.flatMap((candidate) => [candidate.nameAr, candidate.jobNumber])) {
    const matching = page.getByText(value, { exact: false })
    for (let index = 0; index < await matching.count(); index += 1) {
      await matching.nth(index).evaluate((element) => {
        const node = element as HTMLElement
        node.style.color = 'transparent'
        node.style.backgroundColor = '#111827'
        node.style.textShadow = 'none'
      }).catch(() => undefined)
    }
  }
}

export async function saveShot(page: ActionPage, person: GoldenPerson, name: string): Promise<string> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error('Screenshot name is not a safe artifact key.')
  await maskIdentity(page, person)
  const relative = `screenshots/${name}.png`
  await page.screenshot({ path: path.join(runDir, relative), fullPage: true, animations: 'disabled' })
  return relative
}

export async function finishTraces(contexts: Array<{ tracing: { stopChunk(options: { path: string }): Promise<void> } }>, names: string[], extra: string[] = []): Promise<string[]> {
  const paths: string[] = []
  for (let index = 0; index < contexts.length; index++) {
    const relative = `traces/${names[index]}.zip`
    const absolute = path.join(runDir, relative)
    await contexts[index]!.tracing.stopChunk({ path: absolute }).catch(() => undefined)
    if (existsSync(absolute)) sanitizeTraceArchive(absolute, { identifiers: [...traceIdentifiers, ...extra] })
    paths.push(relative)
  }
  return paths
}

function cell(value: unknown): string {
  return String(value ?? '').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ')
}

export function appendJourneyRow(input: {
  startedAt: string; finishedAt: string; actor: string; screen: string; action: string
  expected: string; observed: string; evidence: string[]; verdict: 'PASS' | 'FAIL' | 'BLOCKED'
}): void {
  const file = path.join(runDir, 'journey-log.md')
  if (!existsSync(file)) {
    writeFileSync(file, '# Journey log — GDP QA lane A\n\n| Time (Asia/Amman) | Actor | Screen | Action | Expected | Observed | Evidence | Verdict |\n|---|---|---|---|---|---|---|---|\n', { encoding: 'utf8', mode: 0o600 })
  }
  const evidence = input.evidence.map((item) => `\`${cell(item)}\``).join('<br>') || 'not captured'
  appendFileSync(file, `| ${cell(input.startedAt)} – ${cell(input.finishedAt)} | ${cell(input.actor)} | ${cell(input.screen)} | ${cell(input.action)} | ${cell(input.expected)} | ${cell(input.observed)} | ${evidence} | ${input.verdict} |\n`, { encoding: 'utf8', mode: 0o600 })
}

export function nowInAmman(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(new Date())
}

export function safeError(error: unknown): Record<string, unknown> {
  const value = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const payload = value.payload && typeof value.payload === 'object' ? value.payload as Record<string, unknown> : {}
  return {
    kind: typeof value.kind === 'string' ? value.kind : 'UNKNOWN',
    status: typeof value.status === 'number' ? value.status : null,
    code: typeof payload.code === 'string' ? payload.code : null,
    messageAr: typeof payload.message_ar === 'string' ? payload.message_ar : typeof payload.messageAr === 'string' ? payload.messageAr : null,
  }
}
