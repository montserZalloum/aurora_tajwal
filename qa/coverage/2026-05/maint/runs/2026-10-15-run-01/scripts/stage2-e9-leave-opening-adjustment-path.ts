import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const actor = 'QA-MAINT05-HR'
const alias = 'N01'
const asOf = '2026-05-01'
const openingDays = '14.00'
const contractYearAnchor = '2026-01-01'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 leave-opening path requires the guarded 3640/4813 stack.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; personId: string }>
const person = registered.find((row) => row.alias === alias)
if (!person) throw new HarnessError('CONFIGURATION', `Could not find registered ${alias}.`)

const readJson = (name: string, sql: string) => {
  const result = readonlyQuery(sql, { name: `maint05-stage2-e9-${name}`, config }).result.trim()
  if (!result) throw new HarnessError('DATABASE', `Empty read-back for ${name}.`)
  return JSON.parse(result) as Record<string, unknown>
}
const setup = readJson('adjustment-path-setup', `
  SELECT json_build_object(
    'currentDatabase', current_database(),
    'entity', (SELECT json_build_object('id',id,'code',code)
      FROM legal_entity WHERE code='TAJWAL' AND is_default IS TRUE AND status='active'),
    'sickType', (SELECT json_build_object('id',id,'kind',kind,'carriesOver',carries_over)
      FROM leave_type WHERE legal_entity_id=(SELECT id FROM legal_entity WHERE code='TAJWAL' AND is_default IS TRUE AND status='active')
        AND name_ar='إجازة مرضية' AND archived_at IS NULL),
    'personExists', EXISTS(SELECT 1 FROM person WHERE id=${quote(person.personId)})
  )::text
`)
if (setup.currentDatabase !== database) throw new HarnessError('DATABASE', `Connected to ${String(setup.currentDatabase)}.`)
const entity = setup.entity as { id: string; code: string } | null
const sickType = setup.sickType as { id: string; kind: string; carriesOver: boolean } | null
if (!entity || !sickType || sickType.kind !== 'sick' || setup.personExists !== true) {
  throw new HarnessError('DATABASE', `Missing default entity, ${alias}, or scoped sick type: ${JSON.stringify(setup)}.`)
}
const batches = readJson('adjustment-path-posted-batches', `
  SELECT json_build_object('currentDatabase',current_database(),'rows',coalesce((
    SELECT json_agg(json_build_object('id',id,'label',label_ar,'status',status,'asOf',as_of_date::text) ORDER BY opened_at)
    FROM opening_balance_batch WHERE legal_entity_id=${quote(entity.id)} AND status='posted'
  ),'[]'::json))::text
`) as { currentDatabase: string; rows: Array<{ id: string; label: string; status: string; asOf: string }> }
if (batches.currentDatabase !== database || batches.rows.length < 1) {
  throw new HarnessError('DATABASE', `Expected the posted opening batch before adjustment-path check: ${JSON.stringify(batches)}.`)
}

const readBalances = (name: string) => readJson(name, `
  SELECT coalesce(json_agg(json_build_object(
    'id',id,'asOf',as_of::text,'openingDays',opening_days::text,'accrued',accrued::text,
    'taken',taken::text,'adjusted',adjusted::text,'available',available::text,
    'anchor',contract_year_anchor::text,'source',source
  ) ORDER BY as_of,id),'[]'::json)::text
  FROM leave_balance WHERE legal_entity_id=${quote(entity.id)} AND person_id=${quote(person.personId)}
    AND leave_type_id=${quote(sickType.id)}
`)
const before = readBalances('adjustment-path-balances-before')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let response: { status: number; body: unknown; idempotencyKey: string }
try {
  const page = await loginAs(context, actor, config)
  const idempotencyKey = `maint05-leave-opening-adjustment-${randomUUID()}`
  const result = await page.evaluate(async ({ personId, leaveTypeId, asOf, openingDays, contractYearAnchor, idempotencyKey }) => {
    const res = await fetch('/api/leave-balances/opening', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({
        person_id: personId,
        leave_type_id: leaveTypeId,
        as_of: asOf,
        opening_days: openingDays,
        contract_year_anchor: contractYearAnchor,
        reason_code_id: null,
      }),
    })
    const text = await res.text()
    let body: unknown = text
    try { body = text ? JSON.parse(text) : null } catch { /* retain refusal text */ }
    return { status: res.status, body }
  }, {
    personId: person.personId,
    leaveTypeId: sickType.id,
    asOf,
    openingDays,
    contractYearAnchor,
    idempotencyKey,
  })
  response = { ...result, idempotencyKey }
} finally {
  await closeContext(context)
  await browser.close()
}

const after = readBalances('adjustment-path-balances-after')
const result = {
  database,
  actor: `${actor} / scoped HR owning role`,
  endpoint: 'POST /api/leave-balances/opening (legacy leave-balance opening route named by OpeningBatchPosted)',
  ruling: 'CONVENTION SICK-OPENING: 14 paid sick days for 2026, used 0',
  payload: { alias, personId: person.personId, leaveTypeId: sickType.id, as_of: asOf, opening_days: openingDays, contract_year_anchor: contractYearAnchor, reason_code_id: null },
  idempotencyKey: response.idempotencyKey,
  postedBatchesBefore: batches.rows,
  balancesBefore: before,
  response: { status: response.status, body: response.body },
  balancesAfter: after,
  unchanged: JSON.stringify(before) === JSON.stringify(after),
  codeEvidence: 'api/src/money/payroll/payroll-leave.controller.ts LeaveBalanceController.opening checks for a posted entity batch and throws OpeningBatchPosted before createLeaveBalanceService().opening; api/test/gates/p8/leave-opening-route-locked.spec.ts expects 409 after posting.',
}
const output = path.join(config.runDir, 'data/stage2-e9-leave-opening-adjustment-path.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`MAINT05 leave-opening adjustment path ${JSON.stringify({ database, actor, status: response.status, unchanged: result.unchanged })}\n`)
if (response.status >= 200 && response.status < 300 && result.unchanged) {
  throw new HarnessError('DATABASE', `Adjustment route accepted but balance read-back did not change; review ${output}.`)
}
if (response.status >= 400 && !result.unchanged) {
  throw new HarnessError('DATABASE', `Adjustment route refused but changed the balance ledger; review ${output}.`)
}
