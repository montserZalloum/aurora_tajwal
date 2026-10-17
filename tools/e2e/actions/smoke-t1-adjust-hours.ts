import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t1 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import { executePsql } from '../db.js'

type AliasPerson = { alias: string; personId: string }
export async function runT1AdjustHoursSmoke(): Promise<void> {
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdv3_t1_smoke' || config.apiPort !== 3753 || config.appPort !== 4953) {
  throw new HarnessError('CONFIGURATION', 'T-1 hours adjustment smoke requires the guarded gdv3 smoke clone on ports 3753/4953.')
}
if (!process.env.SEED_DEFAULT_PASSWORD) throw new HarnessError('CONFIGURATION', 'SEED_DEFAULT_PASSWORD is required; its value is never logged.')

const aliasFile = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json')
if (!existsSync(aliasFile)) throw new HarnessError('CONFIGURATION', 'The Maint May registered-person alias map is unavailable.')
const aliases = JSON.parse(readFileSync(aliasFile, 'utf8')) as AliasPerson[]
const target = aliases.find((row) => row.alias === 'N25')
if (!target) throw new HarnessError('CONFIGURATION', 'Maint May alias N25 is unavailable.')
const scopeResult = executePsql(config, `
  SELECT json_build_object('site',s.name_ar,'department',d.name_ar,'date',g.date::text)::text
    FROM person p
    JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
    JOIN site s ON s.id=ec.site_id
    JOIN department d ON d.id=ec.department_id
    CROSS JOIN LATERAL rostering_day(ARRAY[ec.id]::text[],DATE '2026-05-01',DATE '2026-05-31','payroll') AS g
   WHERE p.id='${target.personId}'
     AND g.required_seconds>0
     AND NOT EXISTS (
       SELECT 1 FROM attendance_record ar
        WHERE ar.person_id=p.id AND ar.entry_date=g.date
     )
   ORDER BY g.date, ec.effective_from DESC
   LIMIT 1
`, { applicationName: 'tajwal-e2e-t1-adjust-hours-smoke-scope' }).trim()
const scope = scopeResult ? JSON.parse(scopeResult) as { site: string; department: string; date: string } : null
if (!scope) throw new HarnessError('CONFIGURATION', 'The selected Maint May alias has no active T-1 scope.')

const browser = await launchBrowser(config)
const supervisorContext = await createContext(browser, { config, userId: 'QA-GD3-SUPERVISOR' })
const managerContext = await createContext(browser, { config, userId: 'QA-GD3-ATTENDANCE-MANAGER' })
try {
  const supervisorPage = await loginAs(supervisorContext, 'QA-GD3-SUPERVISOR', config)
  const managerPage = await loginAs(managerContext, 'QA-GD3-ATTENDANCE-MANAGER', config)
  const common = {
    alias: target.alias,
    date: scope.date,
    siteName: scope.site,
    departmentName: scope.department,
  }
  const created = await t1.createManualEntry(supervisorPage, {
    ...common,
    clockIn: '08:00',
    clockOut: '16:00',
    reasonCode: 'خطأ إدخال — تصحيح',
    note: 'T-1 adjust-hours reusable action smoke setup',
  }, { config })
  if (created.status < 200 || created.status >= 300) throw new HarnessError('AUTOMATION', 'T-1 smoke could not create its isolated manual day.')
  const adjusted = await t1.adjustHours(managerPage, {
    ...common,
    hours: '0',
    kind: 'approved_reduction',
    reasonText: 'تصحيح إداري',
    note: 'T-1 adjust-hours reusable action smoke',
  }, { config })
  if (adjusted.status < 200 || adjusted.status >= 300) throw new HarnessError('AUTOMATION', 'T-1 hours adjustment returned a non-success status.')
  const readback = JSON.parse(readonlyQuery(`
    SELECT json_build_object(
      'payable_seconds',ar.payable_seconds,
      'adjustment_kind',aa.kind,
      'adjustment_to_seconds',aa.to_seconds
    )::text
      FROM attendance_record ar
      JOIN person p ON p.id=ar.person_id
      JOIN attendance_adjustment aa ON aa.attendance_record_id=ar.id AND aa.kind='approved_reduction'
     WHERE p.id='${target.personId}' AND ar.entry_date=DATE '${common.date}'
     ORDER BY aa.seq DESC
     LIMIT 1
  `, { name: 't1-adjust-hours-smoke-readback', config }).result.trim()) as {
    payable_seconds: number; adjustment_kind: string; adjustment_to_seconds: number
  } | null
  if (!readback || readback.payable_seconds !== 0 || readback.adjustment_kind !== 'approved_reduction' || readback.adjustment_to_seconds !== 0) {
    throw new HarnessError('AUTOMATION', 'T-1 hours adjustment SQL readback did not show a zero-payable audited reduction.')
  }
  const output = {
    database: config.expectedDb,
    actor: 'QA-GD3-ATTENDANCE-MANAGER',
    setupActor: 'QA-GD3-SUPERVISOR',
    action: 't1.adjustHours',
    alias: target.alias,
    date: common.date,
    status: adjusted.status,
    payableSeconds: readback.payable_seconds,
    adjustmentKind: readback.adjustment_kind,
    adjustmentToSeconds: readback.adjustment_to_seconds,
    smoke: 'PASS',
  }
  const outputPath = path.join(config.runDir, 'data', 'action-smoke-t1-adjust-hours.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(supervisorContext)
  await closeContext(managerContext)
  await browser.close()
}
}
