import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import pg from '../../../../../../api/node_modules/pg/lib/index.js'
import type { Page } from 'playwright-core'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import type { E2EConfig } from '../../../../../../tools/e2e/config.js'

export const BASELINE_ADVANCE_VOUCHER = 'QA-SHUT0405-ADV-S002'
export const TARGET_ADVANCE_VOUCHER = 'QA-GDPC-G88-S002-ZERO-MAY-400'
export const ALIAS = 'S002'

export interface PrivateTarget {
  personId: string
  employeeNumber: string
  nameAr: string | null
  nameEn: string | null
  contractId: string
  contractStart: string
  contractEnd: string | null
  attendanceType: string
  payRateKind: string
  payRate: string
  site: string
  department: string
  jobTitle: string
  workPackage: string | null
  grade: string | null
}

export async function privateRead<T>(config: E2EConfig, sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query('BEGIN READ ONLY')
    const result = await client.query<T>(sql, params)
    await client.query('ROLLBACK')
    return result.rows
  } finally {
    await client.end()
  }
}

export async function loadPrivateTarget(config: E2EConfig): Promise<PrivateTarget> {
  const rows = await privateRead<PrivateTarget>(config, `
    SELECT p.id AS "personId",p.master_job_number AS "employeeNumber",p.name_ar AS "nameAr",p.name_en AS "nameEn",
      ec.id AS "contractId",ec.effective_from::text AS "contractStart",ec.effective_to::text AS "contractEnd",
      ec.attendance_type AS "attendanceType",ec.pay_rate_kind AS "payRateKind",ec.pay_rate::text AS "payRate",
      s.name_ar AS site,d.name_ar AS department,jt.name_ar AS "jobTitle",wp.name AS "workPackage",gr.name_ar AS grade
    FROM advance a JOIN person p ON p.id=a.person_id JOIN employment_contract ec ON ec.id=p.primary_contract_id
    LEFT JOIN site s ON s.id=ec.site_id LEFT JOIN department d ON d.id=ec.department_id
    LEFT JOIN job_title jt ON jt.id=ec.job_title_id LEFT JOIN work_package wp ON wp.id=ec.work_package_id
    LEFT JOIN grade gr ON gr.id=ec.grade_id
    WHERE a.voucher_no=$1`, [BASELINE_ADVANCE_VOUCHER])
  if (rows.length !== 1) throw new Error('The S002 alias did not resolve to exactly one primary contract.')
  return rows[0]!
}

export async function loadSensitiveIdentifiers(config: E2EConfig, target: PrivateTarget): Promise<string[]> {
  const rows = await privateRead<{ value: string | null }>(config, `
    SELECT value FROM (
      SELECT id AS value FROM person
      UNION ALL SELECT master_job_number FROM person
      UNION ALL SELECT name_ar FROM person
      UNION ALL SELECT name_en FROM person
      UNION ALL SELECT national_id FROM person
      UNION ALL SELECT passport_no FROM person
      UNION ALL SELECT id FROM employment_contract
      UNION ALL SELECT id FROM pay_cycle
      UNION ALL SELECT id FROM advance
      UNION ALL SELECT id FROM payroll_run
      UNION ALL SELECT id FROM payslip
      UNION ALL SELECT id FROM payslip_line
    ) sensitive_values WHERE value IS NOT NULL`)
  return [...new Set([...rows.map((row) => row.value!).filter(Boolean), target.employeeNumber, target.personId, target.contractId])]
}

export function readback(config: E2EConfig, sql: string, name: string): Record<string, unknown> {
  return JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as Record<string, unknown>
}

export async function redactPage(page: Page, identifiers: readonly string[]): Promise<void> {
  await page.evaluate((values) => {
    const sorted = [...new Set(values.filter((value) => value.length >= 4))].sort((a, b) => b.length - a.length)
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const textNodes: Text[] = []
    while (walker.nextNode()) textNodes.push(walker.currentNode as Text)
    for (const node of textNodes) {
      let output = node.nodeValue ?? ''
      for (const value of sorted) output = output.replaceAll(value, '[REDACTED]')
      node.nodeValue = output
        .replace(/\b[0-9]{5,20}\b/g, '[REDACTED_NUMBER]')
        .replace(/\b[0-7][0-9A-HJKMNP-TV-Z]{25}\b/g, '[REDACTED_ID]')
    }
    for (const element of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input,textarea,select')) {
      if ('value' in element && element.value) {
        let output = element.value
        for (const value of sorted) output = output.replaceAll(value, '[REDACTED]')
        element.value = output
          .replace(/\b[0-9]{5,20}\b/g, '[REDACTED_NUMBER]')
          .replace(/\b[0-7][0-9A-HJKMNP-TV-Z]{25}\b/g, '[REDACTED_ID]')
      }
      for (const attribute of ['placeholder', 'title', 'aria-label']) {
        const value = element.getAttribute(attribute)
        if (value) {
          let output = value
          for (const sensitiveValue of sorted) output = output.replaceAll(sensitiveValue, '[REDACTED]')
          output = output
            .replace(/\b[0-9]{5,20}\b/g, '[REDACTED_NUMBER]')
            .replace(/\b[0-7][0-9A-HJKMNP-TV-Z]{25}\b/g, '[REDACTED_ID]')
          element.setAttribute(attribute, output)
        }
      }
    }
  }, [...identifiers])
}

export async function evidenceStep<T>(input: {
  page: Page
  config: E2EConfig
  actor: string
  screen: string
  action: string
  expected: string
  evidenceKey: string
  identifiers: readonly string[]
  fullTrace?: boolean
  fn: () => Promise<T>
}): Promise<T> {
  await redactPage(input.page, input.identifiers)
  const tracePath = path.join(input.config.runDir, 'traces', `${input.evidenceKey}.zip`)
  try {
    const result = await step(input.page, {
      name: input.evidenceKey,
      actor: input.actor,
      screen: input.screen,
      action: input.action,
      expected: input.expected,
      observed: `${ALIAS} business action completed through the visible screen.`,
    }, async () => {
      const value = await input.fn()
      await redactPage(input.page, input.identifiers)
      return value
    }, input.config, { evidence: input.fullTrace === false ? 'shot' : 'full', evidenceKey: input.evidenceKey })
    return result
  } finally {
    if (input.fullTrace !== false && existsSync(tracePath)) {
      sanitizeTraceArchive(tracePath, { identifiers: input.identifiers })
    }
  }
}

export function saveJson(config: E2EConfig, name: string, value: unknown): void {
  const dir = path.join(config.runDir, 'data')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(path.join(dir, name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

export function assert2xx(status: number, label: string): void {
  if (status < 200 || status >= 300) throw new Error(`${label} returned HTTP ${status}.`)
}

export function safeCycleCount(value: unknown): number {
  const count = Number(value)
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Readback returned an invalid cycle count.')
  return count
}
