import { writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('C0 cycle read-back refuses a non-R03 database.')

const cycleRows = JSON.parse(readonlyQuery(
  `SELECT COALESCE(json_agg(json_build_object('code',cd.code,'lengthDays',cd.cycle_length_days,'boundaryDay',cd.boundary_day,'anchorDate',cd.anchor_date::text,'transitionRule',cd.transition_day_rule,'sequence',(SELECT COALESCE(json_agg(json_build_object('days',(seg.value->>'days')::integer,'shiftCode',st.code) ORDER BY seg.ordinality),'[]'::json) FROM jsonb_array_elements(cd.shift_sequence) WITH ORDINALITY seg(value,ordinality) LEFT JOIN shift_type st ON st.id=seg.value->>'shift_type_id')) ORDER BY cd.code),'[]'::json)::text FROM cycle_definition cd WHERE cd.code LIKE 'QA-R03-%' AND cd.retired_at IS NULL`,
  { name: 'c0-cycle-definition-readback', config },
).result.trim())

const assignments = JSON.parse(readonlyQuery(
  `SELECT COALESCE(json_agg(json_build_object('alias',substring(p.name_ar from '(QA-E0[1-4])'),'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,'pattern',rp.code,'periodStart',rp.period_start::text,'periodEnd',rp.period_end::text,'generatedFromCycle',(SELECT c.code FROM cycle_definition c WHERE c.id=rp.generated_from_cycle_id)) ORDER BY p.name_ar),'[]'::json)::text FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE p.name_ar ~ 'QA-E0[1-4]' AND pa.valid_from <= '2026-07-31' AND COALESCE(pa.valid_to,'infinity'::date) >= '2026-07-01'`,
  { name: 'c0-roster-assignment-readback', config },
).result.trim())

const overrides = JSON.parse(readonlyQuery(
  `SELECT COALESCE(json_agg(json_build_object('alias',substring(p.name_ar from '(QA-E0[1-4])'),'date',td.date::text,'hours',td.seconds::numeric/3600,'dayKind',td.day_kind,'rule',td.rule_applied,'outgoingPattern',co.code,'incomingPattern',ci.code) ORDER BY p.name_ar,td.date),'[]'::json)::text FROM transition_day_override td JOIN employment_contract ec ON ec.id=td.employment_contract_id JOIN person p ON p.id=ec.person_id LEFT JOIN roster_pattern co ON co.id=td.outgoing_pattern_id LEFT JOIN roster_pattern ci ON ci.id=td.incoming_pattern_id WHERE p.name_ar ~ 'QA-E0[1-4]' AND td.date BETWEEN '2026-07-01' AND '2026-07-31'`,
  { name: 'c0-transition-day-overrides-readback', config },
).result.trim())

const output = { database: config.expectedDb, period: '2026-07', readOnly: true, cycleRows, assignments, transitionDayOverrides: overrides }
writeFileSync(`${runDir}/data/c0-cycle-readback.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
