import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17, a21 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_d1_g64_gas05') throw new HarnessError('G-64 overtime authorization requires the fresh GAS imported clone.')
const source = path.resolve(config.worktree, 'qa/coverage/2026-05/gas/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(source, 'system/world.json'), 'utf8')) as {
  scope: { site: { name: string }; department: { name: string } }
  persons: Array<{ id: string; alias: string; name: string; jobNumber: string }>
  contracts: Array<{ id: string; alias: string; attendanceType: string }>
}
const sidecar = JSON.parse(readFileSync(path.resolve(source, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  overtime_authorisations: { entries: Array<{ alias: string; date: string; authorisation_hours: string }>; total_hours: string }
}
const entries = sidecar.overtime_authorisations.entries
if (entries.length !== 13 || sidecar.overtime_authorisations.total_hours !== '50.12') throw new HarnessError('CONFIGURATION', 'GAS05 OT authorization sidecar changed from 13 rows / 50.12h.')
const people = new Map(world.persons.map(person => [person.alias, person]))
const contracts = new Map(world.contracts.map(contract => [contract.alias, contract]))
const plan = entries.map(row => {
  const person = people.get(row.alias)
  const contract = contracts.get(row.alias)
  if (!person || !contract || contract.attendanceType !== 'يوميات') throw new HarnessError('CONFIGURATION', `GAS05 OT target ${row.alias} does not resolve to a daily-wage contract.`)
  return { ...row, person, contract, hours: Number(row.authorisation_hours).toFixed(2) }
})
const reasonName = 'تفويض OT-AUTH — GAS05 May 2026 QA'
const reasonEn = 'GAS05 May 2026 synthetic OT authorization'
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const reasonRaw = readonlyQuery(`SELECT id FROM reason_code WHERE domain='overtime_authorization' AND name_ar=${q(reasonName)} AND retired_at IS NULL LIMIT 1`,
  { name: 'delta1-g64-authority-reason-resolve', config })
let reasonId = reasonRaw.result.trim()
const browser = await launchBrowser(config)
try {
  if (!reasonId) {
    const context = await createContext(browser, { config, userId: 'U-152' })
    try {
      const page = await loginAs(context, 'U-152', config)
      const reason = await a21.addReasonCode(page, { domain: 'overtime_authorization', nameAr: reasonName, nameEn: reasonEn, requiresNote: true },
        { config, evidence: 'shot', evidenceKey: 'delta1-g64-a21-overtime-reason' })
      const body = reason.json as any
      const row = body?.reason_code ?? body?.reasonCode ?? body?.item ?? body
      reasonId = String(row?.id ?? '')
      if (reason.status < 200 || reason.status >= 300 || !reasonId) throw new HarnessError('DATABASE', 'A-21 did not return the new overtime authorization reason id.')
    } finally { await closeContext(context) }
  }
  const requesterRead = readonlyQuery("SELECT id FROM user_account WHERE login='QA-GAS05-SUPERVISOR' AND status='active' LIMIT 1",
    { name: 'delta1-g64-ot-requester-resolve', config })
  const requesterId = requesterRead.result.trim()
  if (!requesterId) throw new HarnessError('CONFIGURATION', 'The scoped GAS05 supervisor is unavailable as OT requester.')
  writeFileSync(reasonRaw.path, JSON.stringify({ database: config.expectedDb, reasonName, resolved: true }) + '\n', { mode: 0o600 })
  writeFileSync(requesterRead.path, JSON.stringify({ database: config.expectedDb, requester: 'QA-GAS05-SUPERVISOR', resolved: true }) + '\n', { mode: 0o600 })
  const context = await createContext(browser, { config, userId: 'U-140' })
  try {
    const page = await loginAs(context, 'U-140', config)
    const attachmentPath = path.join(source, 'data/stage2-gas05-overtime-authorization-qa.pdf')
    for (const [index, row] of plan.entries()) {
      const result = await a17.createPersonDayAuthorization(page, {
        siteName: world.scope.site.name, departmentName: world.scope.department.name, personAlias: row.person.name,
        date: row.date, hoursCeiling: row.hours, reasonText: reasonName, requesterId,
        note: `CONVENTION OT-AUTH; ${row.alias} ${row.date}; ${row.hours}h source-sidecar excess; isolated QA fixture.`,
        attachmentPath,
      }, index === 0 ? { config, evidence: 'shot', evidenceKey: 'delta1-g64-first-a17-authorization' } : { config })
      if (result.status < 200 || result.status >= 300 || result.scopeKind !== 'person_day' || Number(result.hoursCeiling) !== Number(row.hours)) {
        throw new HarnessError('DATABASE', `A-17 authorization readback mismatched for ${row.alias}/${row.date}.`)
      }
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }

const result = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'count',count(*)::int,
    'authorised',count(*) FILTER (WHERE oa.status='authorised')::int,
    'withDocument',count(*) FILTER (WHERE oa.document_key IS NOT NULL)::int,
    'totalHours',COALESCE(sum(oa.hours_ceiling),0)::text,
    'requester',min(requester.login),'authoriser',min(authoriser.login))::text
  FROM overtime_authorization oa JOIN reason_code rc ON rc.id=oa.reason_code_id
  LEFT JOIN user_account requester ON requester.id=oa.requested_by LEFT JOIN user_account authoriser ON authoriser.id=oa.authorised_by
  WHERE rc.domain='overtime_authorization' AND rc.name_ar=${q(reasonName)} AND oa.scope_kind='person_day'
    AND oa.from_date>=DATE '2026-05-01' AND oa.from_date<DATE '2026-06-01'
`, { name: 'delta1-g64-a17-authorization-readback', config })
const readback = JSON.parse(result.result.trim()) as Record<string, any>
const pass = readback.count === 13 && readback.authorised === 13 && readback.withDocument === 13 && Number(readback.totalHours) === 50.12
  && readback.requester === 'QA-GAS05-SUPERVISOR' && readback.authoriser === 'U-140'
const output = { gap: 'G-64', database: config.expectedDb, actor: { requester: 'QA-GAS05-SUPERVISOR', authoriser: 'U-140' },
  authorizationRows: 13, totalHours: '50.12', readback, verdict: pass ? 'PASS' : 'FAIL', classification: pass ? null : 'product',
  sqlEvidence: path.relative(config.runDir, result.path).split(path.sep).join('/') }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/delta1-g64-authorizations.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: output.gap, verdict: output.verdict, readback })}\n`)
if (!pass) process.exitCode = 1
