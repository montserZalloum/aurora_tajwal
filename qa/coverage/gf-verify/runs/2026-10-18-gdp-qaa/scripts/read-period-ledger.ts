import { config, personFor, scopeFor, sqlReadback, writeData } from './gdp-helpers.js'

const alias = 'D14'
const scope = scopeFor(alias)
const readback = sqlReadback('accounting-period-ledger', `
  SELECT json_build_object('alias','${alias}',
    'periods',COALESCE(json_agg(json_build_object('month',ap.year_month::text,'status',ap.status)
      ORDER BY ap.year_month),'[]'::json))::text
    FROM accounting_period ap WHERE ap.department_id='${scope.departmentId}'
`)
const result = JSON.parse(readback.result) as { alias: string; periods: Array<{ month: string; status: string }> }
const summary = { alias: personFor(alias).alias, periods: result.periods, sql: readback.path }
writeData('accounting-period-ledger', summary)
process.stdout.write(`${JSON.stringify(summary)}\n`)
