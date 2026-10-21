// Configuration-only G-28 / TAX-JO2026 fixture. Exact-name QA clone only.
// node --env-file=.env tools/e2e/walks/2026-07/phosphate/prepare-base.mjs [--rebuild] [--drop-old-cases]
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const { Client } = createRequire(new URL('../../../../../api/package.json', import.meta.url))('pg')
const tax = JSON.parse(readFileSync(new URL('./tax-workaround.json', import.meta.url), 'utf8'))
const source = 'tajwal_qa_walk_cases_base'
const target = 'tajwal_qa_walk_phosphate_base'
const cases = ['c02_night_crew', 'c09_shortfall', 'c13_personal_allowance', 'c14_advance_recovery'].map(name => `tajwal_qa_walk_2026_07_phosphate_${name}`)
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL required from the worktree .env')
for (const name of [source, target, ...cases]) if (!/^tajwal_qa_walk_[a-z0-9_]+$/.test(name) || name.length > 63) throw new Error('Unsafe QA name')
const url = new URL(process.env.DATABASE_URL)
url.pathname = '/postgres'
const admin = new Client({ connectionString: url.href })
await admin.connect()
let created = false
try {
  if (process.argv.includes('--drop-old-cases')) for (const name of cases) {
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`)
    console.log(`Dropped exact old case DB: ${name}`)
  }
  if (process.argv.includes('--rebuild')) {
    await admin.query(`DROP DATABASE IF EXISTS "${target}"`)
    console.log(`Dropped exact Phosphate base: ${target}`)
  }
  const exists = (await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [target])).rowCount
  if (!exists) {
    await admin.query(`CREATE DATABASE "${target}" TEMPLATE "${source}"`)
    created = true
  }
} finally { await admin.end() }
url.pathname = `/${target}`
const db = new Client({ connectionString: url.href })
await db.connect()
try {
  if ((await db.query('SELECT current_database() AS db')).rows[0].db !== target) throw new Error('Wrong QA database')
  const entities = (await db.query("SELECT id FROM legal_entity WHERE code='TAJWAL' AND is_default IS TRUE AND status='active'")).rows
  if (entities.length !== 1) throw new Error('Expected exactly one active default TAJWAL legal entity')
  const entity = entities[0].id
  if (created) {
    await db.query('BEGIN')
    await db.query('DELETE FROM income_tax_bracket')
    for (const band of tax.brackets) await db.query(`INSERT INTO income_tax_bracket
      (id,legal_entity_id,valid_from,valid_to,sequence,lower,upper,rate,annual_exemption,source,confirmed)
      VALUES ($1,$2,$3::date,NULL,$4,$5::numeric,$6::numeric,$7::numeric,$8::numeric,$9,false)`,
      [tax.bracket_ids[band.sequence-1],entity,tax.valid_from,band.sequence,band.lower,band.upper,band.rate,tax.annual_exemption,tax.label])
    await db.query('COMMIT')
  }
  const bands = (await db.query(`SELECT sequence,lower::text,upper::text,rate::text,annual_exemption::text,
    valid_from::text,valid_to::text,source,confirmed,legal_entity_id FROM income_tax_bracket ORDER BY sequence`)).rows
  if (bands.length !== 6 || bands.some((band,i) => {
    const expected = tax.brackets[i]
    return band.sequence !== expected.sequence || Number(band.lower) !== Number(expected.lower)
      || (band.upper === null) !== (expected.upper === null) || Number(band.upper) !== Number(expected.upper)
      || Number(band.rate) !== Number(expected.rate) || Number(band.annual_exemption) !== Number(tax.annual_exemption)
      || band.valid_from !== tax.valid_from || band.valid_to !== null || band.confirmed !== false
      || band.source !== tax.label || band.legal_entity_id !== entity
  })) throw new Error('Phosphate base differs from labelled TAX-JO2026; stop stack and rebuild with --rebuild')
  const definitions = (await db.query(`SELECT line_types_included FROM taxable_base_definition WHERE legal_entity_id=$1
    AND valid_from <= DATE '2026-07-31' AND (valid_to IS NULL OR valid_to > DATE '2026-07-01')`,[entity])).rows
  if (definitions.length !== 1 || JSON.stringify([...definitions[0].line_types_included].sort()) !== JSON.stringify([...tax.taxable_line_types].sort())) throw new Error('Inherited taxable base differs from Golden TAX-JO2026 inputs; no other configuration was changed')
  console.log(JSON.stringify({database:target,created,label:tax.label,brackets:bands,taxable_base:definitions[0]},null,2))
} finally { await db.end() }
