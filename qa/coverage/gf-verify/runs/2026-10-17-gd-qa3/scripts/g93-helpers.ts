import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { loadConfig, type E2EConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import type { ActionPage } from '../../../../../../tools/e2e/actions/types.js'

export type AliasPerson = { alias: string; personId: string }
export type RuntimeScope = {
  siteName: string
  departmentName: string
  siteId: string
  departmentId: string
  entityId: string
}

export const config: E2EConfig = loadConfig()
export const runDir = config.runDir
export const actionOptions = { config, evidence: 'none' as const }

export function loadAliasPeople(): AliasPerson[] {
  const aliasPath = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json')
  const people = JSON.parse(readFileSync(aliasPath, 'utf8')) as AliasPerson[]
  if (people.length !== 42 || people.some((person, index) => person.alias !== `N${String(index + 1).padStart(2, '0')}`)) {
    throw new Error('The private alias map must contain N01–N42 in stable order.')
  }
  return people
}

export const aliasPeople = loadAliasPeople()
export const traceIdentifiers = aliasPeople.map((person) => person.personId)

export function personIdFor(alias: string): string {
  if (!/^N\d{2}$/.test(alias)) throw new Error('A pseudonymous alias is required.')
  const person = aliasPeople.find((candidate) => candidate.alias === alias)
  if (!person) throw new Error(`Alias ${alias} is not in the private map.`)
  return person.personId
}

export function scopeFor(alias: string): RuntimeScope {
  if (!/^N\d{2}$/.test(alias)) throw new Error('A pseudonymous alias is required.')
  const row = executePsql(config, `
    SELECT json_build_object(
      'siteName',s.name_ar,'departmentName',d.name_ar,
      'siteId',ec.site_id,'departmentId',ec.department_id,'entityId',ec.legal_entity_id
    )::text
      FROM person p
      JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
      JOIN site s ON s.id=ec.site_id
      JOIN department d ON d.id=ec.department_id
     WHERE p.master_job_number='${alias}'
     ORDER BY ec.is_primary DESC,ec.effective_from DESC
     LIMIT 1
  `, { applicationName: 'tajwal-gdqa3-runtime-scope' })
  if (!row) throw new Error(`Alias ${alias} has no active Maint May contract.`)
  return JSON.parse(row) as RuntimeScope
}

export function captureShot(page: ActionPage, stem: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(stem)) throw new Error('Screenshot name is not a safe run artifact key.')
  const directory = path.join(runDir, 'screenshots')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = path.join(directory, `${stem}.png`)
  return file
}

export async function saveShot(page: ActionPage, stem: string): Promise<string> {
  const file = captureShot(page, stem)
  await page.screenshot({ path: file, fullPage: true, animations: 'disabled' })
  return path.relative(runDir, file).split(path.sep).join('/')
}

export function saveData(stem: string, value: unknown): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(stem)) throw new Error('Data name is not a safe run artifact key.')
  const directory = path.join(runDir, 'data')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = path.join(directory, `${stem}.json`)
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  return path.relative(runDir, file).split(path.sep).join('/')
}

export function sqlReadback(name: string, sql: string): { database: string; result: string; path: string } {
  return readonlyQuery(sql, { name, config })
}

function cell(value: unknown): string {
  return String(value ?? '').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ')
}

export function appendJourneyRow(input: {
  startedAt: string
  finishedAt: string
  actor: string
  screen: string
  action: string
  expected: string
  observed: string
  evidence: string[]
  verdict: 'VERIFIED' | 'FAILED' | 'BLOCKED'
}): void {
  const file = path.join(runDir, 'journey-log.md')
  if (!existsSync(file)) {
    writeFileSync(file, '# Journey log — Tajwal UI QA\n\n| Time (Asia/Amman) | Actor | Screen | Action | Expected | Observed | Evidence | Verdict |\n|---|---|---|---|---|---|---|---|\n', { encoding: 'utf8', mode: 0o600 })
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

export function numericText(value: string): number {
  const ascii = value.normalize('NFKC').replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[٬,]/g, '').replace('٫', '.').replace(/[^0-9.+-]/g, '')
  return Number(ascii)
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
