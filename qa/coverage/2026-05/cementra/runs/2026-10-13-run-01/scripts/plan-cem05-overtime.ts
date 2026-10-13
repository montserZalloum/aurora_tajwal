import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

type Day = { date: string; workbook: { overtime: string | null }; is_public_holiday_date: boolean }
type Employee = { alias: string; salary_row: number; pattern_code: 'M' | 'K'; expected_classification_by_day: Day[] }
type WorldPerson = { alias: string; personId: string; jobNumber: string; contract: { contractId: string; attendanceType: string } }
type QueueItem = { id: string; kind: string; period: string; alias: string | null; personId: string | null; contractId: string | null; entryDate: string; evidence: Record<string, unknown> | null }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 OT-AUTH plan requires the guarded main DB and ports 3600/4773.')
}
const runDir = config.runDir
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as { employees: Employee[] }
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as { persons: WorldPerson[] }
const queues = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-cem05-queue-details.json'), 'utf8')) as { items: QueueItem[] }
const byAlias = new Map(world.persons.map(person => [person.alias, person]))
const excluded = expected.employees.filter(employee => !byAlias.has(employee.alias)).map(employee => ({ alias: employee.alias, reason: 'OR-01: no created person/contract; outside workbook totals.' }))
if (excluded.map(row => row.alias).join(',') !== 'M61' || world.persons.length !== 60) {
  throw new HarnessError('CONFIGURATION', `OT-AUTH person universe must be M01–M60 with only M61 omitted; got ${JSON.stringify({ people: world.persons.length, excluded })}.`)
}
const plan = expected.employees.flatMap(employee => {
  const person = byAlias.get(employee.alias)
  if (!person) return []
  return employee.expected_classification_by_day.flatMap(day => {
    const hours = Number(day.workbook.overtime ?? 0)
    if (!(hours > 0)) return []
    return [{ alias: employee.alias, personId: person.personId, jobNumber: person.jobNumber,
      contractId: person.contract.contractId, attendanceType: person.contract.attendanceType,
      patternCode: employee.pattern_code, date: day.date, hours, isPublicHolidayDate: day.is_public_holiday_date,
      salaryRow: employee.salary_row, sourceCellFamily: `expected.json ${employee.alias} ${day.date} workbook.overtime` }]
  })
})
if (plan.length !== 530 || plan.reduce((sum, row) => sum + row.hours, 0) !== 4335
  || new Set(plan.map(row => `${row.personId}:${row.date}`)).size !== plan.length) {
  throw new HarnessError('CONFIGURATION', `CEM05 OT-AUTH must be exactly 530 unique M01–M60 person-days / 4335h; got ${plan.length} / ${plan.reduce((sum, row) => sum + row.hours, 0)}.`)
}
const planByKey = new Map(plan.map(row => [`${row.alias}:${row.date}`, row]))
const queue = queues.items.filter(item => item.kind === 'unauthorised_overtime' && item.period === '2026-05')
const queueByKey = new Map(queue.map(item => [`${item.alias}:${item.entryDate}`, item]))
const queueMismatches = queue.flatMap(item => {
  const expectedRow = planByKey.get(`${item.alias}:${item.entryDate}`)
  const actualSeconds = Number(item.evidence?.unauthorised_seconds ?? -1)
  if (!expectedRow || expectedRow.personId !== item.personId || expectedRow.contractId !== item.contractId
    || actualSeconds !== expectedRow.hours * 3600) {
    return [{ queueId: item.id, alias: item.alias, date: item.entryDate, expectedRow: expectedRow ?? null, actualSeconds }]
  }
  return []
})
const notQueued = plan.filter(row => !queueByKey.has(`${row.alias}:${row.date}`))
const holidayNotQueued = notQueued.filter(row => row.patternCode === 'K' && row.isPublicHolidayDate && ['2026-05-25','2026-05-26','2026-05-30'].includes(row.date))
if (queue.length !== 515 || queueByKey.size !== 515 || queueMismatches.length || notQueued.length !== 15
  || holidayNotQueued.length !== 15 || notQueued.reduce((sum, row) => sum + row.hours, 0) !== 152) {
  throw new HarnessError('DATABASE', `CEM05 OT-AUTH source-to-queue reconciliation failed: ${JSON.stringify({ planCount: plan.length, planHours: plan.reduce((sum,row)=>sum+row.hours,0), queueCount: queue.length, queueDistinct: queueByKey.size, queueMismatches: queueMismatches.slice(0,8), notQueued: notQueued.slice(0,8), holidayNotQueued: holidayNotQueued.length })}.`)
}
const report = {
  database: config.expectedDb,
  convention: 'OT-AUTH exact positive expected.json workbook.overtime per person-day, one contract/person; M61 excluded by OR-01.',
  expectedCount: plan.length,
  expectedHours: plan.reduce((sum, row) => sum + row.hours, 0),
  excluded,
  queueRows: queue.length,
  queueMatchedRows: queue.length - queueMismatches.length,
  queueMatchedHours: queue.filter(item => planByKey.has(`${item.alias}:${item.entryDate}`)).reduce((sum, item) => sum + Number(item.evidence?.unauthorised_seconds ?? 0) / 3600, 0),
  workbookExcessDaysNotInUnauthorizedQueue: notQueued,
  notQueuedConvention: '15 K-pattern PH work cells on 25/26/30 May; these remain holiday work for comparison and must not be dismissed as overtime queue items.',
  queueMismatches,
  plan,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-cem05-overtime-plan.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, expectedCount: report.expectedCount, expectedHours: report.expectedHours, queueRows: report.queueRows, queueMatchedRows: report.queueMatchedRows, queueMatchedHours: report.queueMatchedHours, notQueuedCount: notQueued.length, notQueuedHours: notQueued.reduce((sum,row)=>sum+row.hours,0), excluded })}\n`)
