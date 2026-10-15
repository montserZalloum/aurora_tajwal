import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  INCOME_TAX_ANNUAL_EXEMPTION,
  INCOME_TAX_SOURCE,
  INCOME_TAX_VALID_FROM,
  JORDAN_2026_INCOME_TAX_BRACKETS,
  TAXABLE_BASE_LINE_TYPES,
  taxBracketId,
  taxableBaseDefinitionId,
} from '../../../../../../../api/db/seed/p5/index.js'
import { appPool } from '../../../../../../../api/src/platform/db/pool.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new Error('SHUT0405 tax workaround requires the guarded working database on ports 3650/4823.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `shut0405-tax-${name}`, config }).result.trim()
const pool = appPool()
const live = await pool.query<{ database: string }>('SELECT current_database() AS database')
if (live.rows[0]?.database !== config.expectedDb) {
  throw new Error(`Tax workaround pool is connected to ${live.rows[0]?.database ?? 'unknown'}, expected ${config.expectedDb}.`)
}

const entityRows = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'code',code,'name',name_ar,'isDefault',is_default,'status',status)),'[]'::json)::text
  FROM legal_entity WHERE code='TAJWAL' AND is_default IS TRUE AND status='active'`, 'entity')) as Array<{ id: string; code: string; name: string; isDefault: boolean; status: string }>
if (entityRows.length !== 1 || entityRows[0]!.code !== 'TAJWAL' || !entityRows[0]!.isDefault) {
  throw new Error(`TAX-JO2026 requires p0's active default TAJWAL employing entity: ${JSON.stringify(entityRows)}.`)
}
const entityId = entityRows[0]!.id
const before = Number(query(`SELECT count(*) FROM income_tax_bracket WHERE legal_entity_id=${quote(entityId)}
  AND valid_from <= DATE '2026-05-31' AND (valid_to IS NULL OR valid_to > DATE '2026-04-13')`, 'brackets-before'))
const beforeDefinitions = Number(query(`SELECT count(*) FROM taxable_base_definition WHERE legal_entity_id=${quote(entityId)}
  AND valid_from <= DATE '2026-05-31' AND (valid_to IS NULL OR valid_to > DATE '2026-04-13')`, 'base-before'))
if (before !== 0 || beforeDefinitions !== 0) {
  throw new Error(`Refusing to overwrite existing SHUT0405 tax inputs (brackets=${before}, taxable base definitions=${beforeDefinitions}).`)
}

for (const bracket of JORDAN_2026_INCOME_TAX_BRACKETS) {
  await pool.query(
    `INSERT INTO income_tax_bracket
       (id, legal_entity_id, valid_from, valid_to, sequence, lower, upper, rate,
        annual_exemption, source, confirmed)
     VALUES ($1,$2,$3::date,NULL,$4,$5::numeric,$6::numeric,$7::numeric,$8::numeric,$9,false)`,
    [taxBracketId(INCOME_TAX_VALID_FROM, bracket.sequence), entityId, INCOME_TAX_VALID_FROM, bracket.sequence,
      bracket.lower, bracket.upper, bracket.rate, INCOME_TAX_ANNUAL_EXEMPTION, INCOME_TAX_SOURCE],
  )
}
await pool.query(
  `INSERT INTO taxable_base_definition
     (id, legal_entity_id, line_types_included, valid_from, valid_to)
   VALUES ($1,$2,$3::text[],$4::date,NULL)`,
  [taxableBaseDefinitionId(INCOME_TAX_VALID_FROM), entityId, TAXABLE_BASE_LINE_TYPES, INCOME_TAX_VALID_FROM],
)

const brackets = JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object(
    'id',id,'legal_entity_id',legal_entity_id,'valid_from',valid_from::text,'valid_to',valid_to::text,
    'sequence',sequence,'lower',lower::text,'upper',upper::text,'rate',rate::text,
    'annual_exemption',annual_exemption::text,'source',source,'confirmed',confirmed
  ) ORDER BY sequence),'[]'::json)::text
  FROM income_tax_bracket WHERE legal_entity_id=${quote(entityId)}
    AND valid_from='${INCOME_TAX_VALID_FROM}'::date AND source=${quote(INCOME_TAX_SOURCE)}
`, 'brackets-after')) as Array<Record<string, unknown>>
const definitions = JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object(
    'id',id,'legal_entity_id',legal_entity_id,'line_types_included',line_types_included,
    'valid_from',valid_from::text,'valid_to',valid_to::text
  ) ORDER BY valid_from),'[]'::json)::text
  FROM taxable_base_definition WHERE legal_entity_id=${quote(entityId)} AND valid_from='${INCOME_TAX_VALID_FROM}'::date
`, 'base-after')) as Array<Record<string, unknown>>
if (brackets.length !== JORDAN_2026_INCOME_TAX_BRACKETS.length || definitions.length !== 1) {
  throw new Error(`TAX-JO2026 readback count mismatch: brackets=${brackets.length}; taxable-base definitions=${definitions.length}.`)
}
if (JSON.stringify(definitions[0]?.line_types_included) !== JSON.stringify(TAXABLE_BASE_LINE_TYPES)) {
  throw new Error('TAX-JO2026 taxable-base line types differ from the repository seed constant.')
}
await pool.end()

const output = {
  convention: 'CONVENTION TAX-JO2026 — WORKAROUND',
  label: 'Jordan-2026 repository tax values are temporarily applied to the p0 default employing entity for SHUT0405; statutory values remain unconfirmed customer input.',
  database: config.expectedDb,
  legalEntity: entityRows[0],
  appliedBy: 'SHUT0405 run-scoped copy of repository seed constants with explicit TAJWAL legal_entity_id',
  beforeEffectiveCycleBrackets: before,
  beforeEffectiveCycleTaxableBaseDefinitions: beforeDefinitions,
  insertedBracketCount: brackets.length,
  seedSource: { validFrom: INCOME_TAX_VALID_FROM, annualExemption: INCOME_TAX_ANNUAL_EXEMPTION, source: INCOME_TAX_SOURCE, brackets: JORDAN_2026_INCOME_TAX_BRACKETS },
  insertedBracketsReadback: brackets,
  taxableBaseDefinitionReadback: definitions[0],
  taxableBaseLineTypesFromSeed: TAXABLE_BASE_LINE_TYPES,
  handTypedValues: false,
  taxRule: 'Site rule remains enabled and applies; no rule was disabled to install these brackets.',
  loaderLimitation: 'The UI has no Jordan-2026 bracket-entry path; this run applies repository constants directly to the explicit p0 default legal entity and leaves them unconfirmed.',
}
const outputPath = path.join(config.runDir, 'data/stage1a-tax-workaround.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS SHUT0405 TAX-JO2026 WORKAROUND ${JSON.stringify({ database: config.expectedDb, entityId, priorBrackets: before, insertedBrackets: brackets.length, taxableBaseDefinitions: definitions.length, confirmed: false, output: 'data/stage1a-tax-workaround.json' })}\n`)
