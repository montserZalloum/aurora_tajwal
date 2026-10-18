import { executePsql } from '../../../../../../tools/e2e/db.js'
import { config, people, writeData } from './gdp-helpers.js'

const rows = people.map((person) => {
  const raw = executePsql(config, `
    SELECT json_build_object('badgeRows',count(*),'mappedRows',count(*) FILTER (WHERE scope_device_serial IS NOT NULL),
      'deviceCount',count(DISTINCT scope_device_serial))::text
      FROM person_identifier WHERE person_id='${person.personId}' AND kind='client_badge'
        AND valid_from<=DATE '2026-05-31' AND (valid_to IS NULL OR valid_to>=DATE '2026-05-01')
  `, { applicationName: 'tajwal-gdpa-badge-map-inspection' })
  return { alias: person.alias, ...JSON.parse(raw ?? '{"badgeRows":0,"mappedRows":0,"deviceCount":0}') }
})
writeData('golden-badge-map-availability', rows)
process.stdout.write(`${JSON.stringify(rows)}\n`)
