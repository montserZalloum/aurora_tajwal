import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadTaxBrackets, INCOME_TAX_ANNUAL_EXEMPTION, INCOME_TAX_SOURCE, INCOME_TAX_VALID_FROM, JORDAN_2026_INCOME_TAX_BRACKETS, TAXABLE_BASE_LINE_TYPES } from '../../../../../../../api/db/seed/p5/index.js'
import { appPool } from '../../../../../../../api/src/platform/db/pool.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b') throw new Error('Tax-bracket workaround is allowed only on the guarded r2b database.')
const pool = appPool()
const live = await pool.query<{ database: string }>('SELECT current_database() AS database')
if (live.rows[0]?.database !== config.expectedDb) throw new Error(`Tax seed pool is connected to ${live.rows[0]?.database ?? 'unknown'}, expected ${config.expectedDb}.`)
const before = Number(readonlyQuery("SELECT count(*) FROM income_tax_bracket WHERE valid_from <= DATE '2026-07-31' AND (valid_to IS NULL OR valid_to > DATE '2026-07-01')", { name: 'amco-r2b-tax-brackets-before-seed', config }).result.trim())
if (before !== 0) throw new Error(`Refusing to apply the labelled tax workaround over existing effective brackets (${before}).`)

await loadTaxBrackets()

const brackets = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'id',id,'legal_entity_id',legal_entity_id,'valid_from',valid_from::text,'valid_to',valid_to::text,
    'sequence',sequence,'lower',lower::text,'upper',upper::text,'rate',rate::text,
    'annual_exemption',annual_exemption::text,'source',source,'confirmed',confirmed
  ) ORDER BY sequence),'[]'::json)::text
    FROM income_tax_bracket
   WHERE valid_from='${INCOME_TAX_VALID_FROM}'::date AND source='${INCOME_TAX_SOURCE.replaceAll("'", "''")}'
`, { name: 'amco-r2b-tax-brackets-after-seed', config }).result.trim()) as Array<Record<string, unknown>>
const definitions = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'id',id,'legal_entity_id',legal_entity_id,'line_types_included',line_types_included,
    'valid_from',valid_from::text,'valid_to',valid_to::text
  ) ORDER BY valid_from),'[]'::json)::text
    FROM taxable_base_definition WHERE valid_from='${INCOME_TAX_VALID_FROM}'::date
`, { name: 'amco-r2b-tax-base-after-seed', config }).result.trim()) as Array<Record<string, unknown>>
if (brackets.length !== JORDAN_2026_INCOME_TAX_BRACKETS.length || definitions.length !== 1) {
  throw new Error(`Seed readback count mismatch: brackets=${brackets.length}; taxable_base_definitions=${definitions.length}.`)
}
const baseTypes = definitions[0]?.line_types_included as string[]
if (JSON.stringify(baseTypes) !== JSON.stringify(TAXABLE_BASE_LINE_TYPES)) throw new Error('Seeded taxable-base line types differ from the repository seed constant.')

const output = {
  label: 'WORKAROUND — r2b only; tax values are the repository Jordan-2026 seed and remain unconfirmed customer statutory data.',
  database: config.expectedDb,
  applied_by: 'api/db/seed/p5/tax-brackets.ts::loadTaxBrackets() via api/db/seed/p5/index.ts',
  before_effective_july_brackets: before,
  after_effective_july_brackets: brackets.length,
  seed_source: { valid_from: INCOME_TAX_VALID_FROM, annual_exemption: INCOME_TAX_ANNUAL_EXEMPTION, source: INCOME_TAX_SOURCE, brackets: JORDAN_2026_INCOME_TAX_BRACKETS },
  inserted_brackets_readback: brackets,
  taxable_base_definition_readback: definitions[0],
  taxable_base_line_types_from_seed: TAXABLE_BASE_LINE_TYPES,
  hand_typed_values: false,
}
const outputPath = path.join(config.runDir, 'data', 'workaround-tax-brackets.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, before_effective_july_brackets: before, after_effective_july_brackets: brackets.length, taxable_base_definitions: definitions.length, seed_source: output.seed_source, file: 'data/workaround-tax-brackets.json' }, null, 2)}\n`)
