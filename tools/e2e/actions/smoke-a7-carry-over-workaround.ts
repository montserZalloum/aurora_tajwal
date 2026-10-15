import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import { a7 } from './index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const typeName = 'إجازة مرضية'
const hrLogin = 'QA-MAINT05-HR'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new Error('A-7 carry-over workaround smoke requires the guarded MAINT05 database and ports 3640/4813.')
}

const typeRaw = readonlyQuery(`
  SELECT json_build_object('id',lt.id,'carriesOver',lt.carries_over,'kind',lt.kind)::text
    FROM leave_type lt JOIN legal_entity le ON le.id=lt.legal_entity_id
   WHERE lt.name_ar='${typeName}' AND lt.archived_at IS NULL
     AND le.code='TAJWAL' AND le.is_default IS TRUE AND le.status='active'
`, { name: 'maint05-a7-carry-over-smoke-type-before', config }).result.trim()
if (!typeRaw) throw new Error(`MAINT05 A-7 smoke could not find the scoped ${typeName} type.`)
const type = JSON.parse(typeRaw) as { id: string; carriesOver: boolean; kind: string }
if (type.kind !== 'sick' || type.carriesOver !== false) {
  throw new Error(`MAINT05 A-7 smoke expects the E-9 refusal's non-carrying sick type; got ${JSON.stringify(type)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: hrLogin })
try {
  const hr = await loginAs(context, hrLogin, config)
  const before = await a7.readTypeTiers(hr, { typeName }, { config })
  const applied = await a7.setCarryOverForOpeningBalance(hr, {
    typeName,
    typeId: type.id,
    carriesOver: true,
    tiers: before.tiers.map((tier) => ({
      fromDay: tier.fromDay,
      toDay: tier.toDay,
      percentage: tier.percentage,
      conditionKind: tier.conditionKind as 'none' | 'hospitalised' | 'medical_committee',
      evidenceRequired: tier.evidenceRequired,
    })),
  }, { config, evidence: 'shot', evidenceKey: 'stage2-a7-maint05-sick-carry-over-workaround' })
  if (applied.status < 200 || applied.status >= 300 || applied.carriesOver !== true) {
    throw new Error(`MAINT05 A-7 carry-over smoke did not save the workaround: ${JSON.stringify(applied)}.`)
  }
  const after = await a7.readTypeTiers(hr, { typeName }, { config })
  const carryReadback = readonlyQuery(`SELECT carries_over FROM leave_type WHERE id='${type.id}' AND legal_entity_id=(SELECT id FROM legal_entity WHERE code='TAJWAL' AND is_default IS TRUE AND status='active')`, {
    name: 'maint05-a7-carry-over-smoke-type-after', config,
  }).result.trim()
  if (carryReadback !== 't' || JSON.stringify(after.tiers) !== JSON.stringify(before.tiers)) {
    throw new Error(`MAINT05 A-7 carry-over smoke changed the schedule or failed DB readback: ${JSON.stringify({ carryReadback, before: before.tiers, after: after.tiers })}.`)
  }

  const result = {
    database,
    actor: `${hrLogin} / scoped HR owning role`,
    action: 'a7.setCarryOverForOpeningBalance',
    reason: 'E-9 opening sick balance refused while the existing A-7 sick type was non-carrying; Golden G-81 workaround applied after that refusal.',
    typeId: type.id,
    beforeCarriesOver: type.carriesOver,
    afterCarriesOver: true,
    tiersPreserved: true,
    tierCount: after.tiers.length,
    A10SickCarriesOverPolicyUnchanged: true,
  }
  const output = path.join(config.runDir, 'data', 'stage2-a7-carry-over-smoke.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS a7.setCarryOverForOpeningBalance ${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
