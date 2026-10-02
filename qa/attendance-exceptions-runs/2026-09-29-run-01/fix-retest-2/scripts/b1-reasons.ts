import { read } from './lib.ts'
console.log(JSON.stringify(read('RT2-b1-reasons',`SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.code),'[]'::json) FROM (SELECT code,domain,name_ar,retired_at FROM reason_code WHERE code LIKE 'RC-%') x`)))
