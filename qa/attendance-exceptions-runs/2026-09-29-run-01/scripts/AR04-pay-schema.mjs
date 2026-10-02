import { publishReadonly } from './AR-lib.mjs'

const query = `SELECT table_name, string_agg(column_name, ', ' ORDER BY ordinal_position) cols
FROM information_schema.columns
WHERE table_schema='public'
  AND (table_name ILIKE '%rest%' OR table_name ILIKE '%rule%' OR table_name ILIKE '%holiday%' OR table_name ILIKE '%roster%' OR table_name ILIKE '%allowance%')
GROUP BY table_name ORDER BY table_name`
const result = publishReadonly('AR04-pay-schema', query)
console.log(result.result)
