import { publishReadonly } from './AR-lib.mjs'

const query = `SELECT table_name, string_agg(column_name, ', ' ORDER BY ordinal_position) cols
FROM information_schema.columns
WHERE table_schema='public' AND table_name IN ('department','site','client')
GROUP BY table_name ORDER BY table_name`
const result = publishReadonly('AR04-roster-schema', query)
console.log(result.result)
