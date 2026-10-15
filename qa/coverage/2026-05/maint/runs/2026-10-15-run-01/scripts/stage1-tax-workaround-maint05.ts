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
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new Error('MAINT05 tax workaround requires the guarded working database on ports 3640/4813.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `maint05-tax-${name}`, config }).result.trim()
const pool = appPool()
const live = await pool.query<{ database: string }>('SELECT current_database() AS database')
if (live.rows[0]?.database !== config.expectedDb) {
  throw new Error(`Tax seed pool is connected to ${live.rows[0]?.database ?? 'unknown'}, expected ${config.expectedDb}.`)
}

const entityRows = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'code',code,'name',name_ar,'isDefault',is_default,'status',status)),'[]'::json)::text
  FROM legal_entity WHERE code='TAJWAL' AND is_default IS TRUE AND status='active'`, 'entity')) as Array<{ id: string; code: string; name: string; isDefault: boolean; status: string }>
if (entityRows.length !== 1 || entityRows[0]!.code !== 'TAJWAL' || !entityRows[0]!.isDefault) {
  throw new Error(`G-28 MAINT05 workaround requires the active p0 default TAJWAL employing entity: ${JSON.stringify(entityRows)}.`)
}
const entityId = entityRows[0]!.id
const before = Number(query(`SELECT count(*) FROM income_tax_bracket WHERE legal_entity_id=${quote(entityId)}
  AND valid_from <= DATE '2026-05-31' AND (valid_to IS NULL OR valid_to > DATE '2026-05-01')`, 'brackets-before'))
const beforeDefinitions = Number(query(`SELECT count(*) FROM taxable_base_definition WHERE legal_entity_id=${quote(entityId)}
  AND valid_from <= DATE '2026-05-31' AND (valid_to IS NULL OR valid_to > DATE '2026-05-01')`, 'base-before'))
if (before !== 0 || beforeDefinitions !== 0) {
  throw new Error(`Refusing to overwrite existing MAINT05 tax inputs (brackets=${before}, taxable base definitions=${beforeDefinitions}).`)
}

// Keep the tax data explicitly scoped to p0's default employing entity and label it as a
// customer-data workaround; these repository constants remain unconfirmed for Maint.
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
  throw new Error(`G-28 MAINT05 readback count mismatch: brackets=${brackets.length}; taxable_base_definitions=${definitions.length}.`)
}
if (JSON.stringify(definitions[0]?.line_types_included) !== JSON.stringify(TAXABLE_BASE_LINE_TYPES)) {
  throw new Error('G-28 taxable-base line types differ from the repository seed constant.')
}
await pool.end()

const output = {
  label: 'G-28 WORKAROUND — repository Jordan-2026 income-tax values applied to the p0 default employing entity for Maint May; values remain unconfirmed customer statutory data.',
  database: config.expectedDb,
  legal_entity_id: entityId,
  applied_by: 'MAINT05 run-scoped copy of repository constants with explicit TAJWAL legal_entity_id',
  before_effective_may_brackets: before,
  before_effective_may_taxable_base_definitions: beforeDefinitions,
  after_effective_may_brackets: brackets.length,
  seed_source: { valid_from: INCOME_TAX_VALID_FROM, annual_exemption: INCOME_TAX_ANNUAL_EXEMPTION, source: INCOME_TAX_SOURCE, brackets: JORDAN_2026_INCOME_TAX_BRACKETS },
  inserted_brackets_readback: brackets,
  taxable_base_definition_readback: definitions[0],
  taxable_base_line_types_from_seed: TAXABLE_BASE_LINE_TYPES,
  hand_typed_values: false,
  loader_limitation: 'The UI has no Jordan-2026 entry path; this run applies the repository constants directly to the explicit p0 default legal entity and leaves them unconfirmed.',
}
const outputPath = path.join(config.runDir, 'data/stage1-maint05-tax-workaround.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS MAINT05 G-28 WORKAROUND tax brackets ${JSON.stringify({ database: config.expectedDb, entityId, before, brackets: brackets.length, taxableBaseDefinitions: definitions.length, output: 'data/stage1-maint05-tax-workaround.json' })}\n`)
