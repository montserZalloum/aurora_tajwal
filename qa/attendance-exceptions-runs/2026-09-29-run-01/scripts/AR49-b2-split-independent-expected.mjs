import { privateReadonly, writeData } from './AR-lib.mjs'

const query = `WITH alias_src AS (
  SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix, s.person_id
  FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
  JOIN department d ON d.id=ap.department_id
  WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (
  SELECT prefix||row_number() OVER (PARTITION BY prefix ORDER BY person_id) alias, person_id FROM alias_src
), daily AS (
  SELECT p.alias, (item->>'date')::date entry_date, item->>'day_kind' day_kind,
         (item->>'roster_seconds')::bigint roster_seconds,
         coalesce(dc.basic_seconds,0)::bigint basic_seconds,
         coalesce(dc.qualifies_as_worked_day,false) qualifies_as_worked_day
  FROM people p JOIN employment_contract ec ON ec.person_id=p.person_id
  JOIN rostering_projection rp ON rp.employment_contract_id=ec.id AND rp.period='2026-08' AND rp.face='payroll'
  CROSS JOIN LATERAL jsonb_array_elements(rp.breakdown::jsonb) item
  LEFT JOIN LATERAL (
    SELECT sum(basic_seconds)::bigint basic_seconds, bool_or(qualifies_as_worked_day) qualifies_as_worked_day
    FROM day_classification WHERE employment_contract_id=ec.id AND entry_date=(item->>'date')::date
  ) dc ON true
  WHERE p.alias='B2' AND ec.department_id=(SELECT id FROM department WHERE code='CEM-D03')
)
SELECT alias||'|'||entry_date::text||'|'||day_kind||'|'||roster_seconds||'|'||basic_seconds||'|'||qualifies_as_worked_day
FROM daily ORDER BY entry_date`

const lines = privateReadonly(query).trim().split(/\r?\n/).filter(Boolean)
const days = lines.map((line) => {
  const [alias, date, dayKind, rosterSeconds, basicSeconds, qualifies] = line.split('|')
  return { alias, date, dayKind, rosterSeconds: Number(rosterSeconds), basicSeconds: Number(basicSeconds), qualifies: qualifies === 'true' || qualifies === 't' }
})
const weekStart = (date) => {
  const d = new Date(`${date}T12:00:00Z`)
  const dow = d.getUTCDay() // Sunday=0; Saturday-start weeks
  d.setUTCDate(d.getUTCDate() - ((dow + 1) % 7))
  return d.toISOString().slice(0, 10)
}
const trunc4 = (rate, basicSeconds, phSeconds, gapSeconds, worked, available) => {
  const rateUnits = BigInt(Math.round(Number(rate) * 10000))
  const numerator = rateUnits * (BigInt(basicSeconds + phSeconds) * BigInt(Math.max(available, 1)) + BigInt(available ? gapSeconds * worked : 0))
  const denominator = BigInt(3600 * 248 * Math.max(available, 1))
  const moneyUnits = numerator / denominator
  return `${moneyUnits / 10000n}.${String(moneyUnits % 10000n).padStart(4, '0')}`
}
const part = (start, end, rate) => {
  const selected = days.filter((day) => day.date >= start && day.date <= end)
  const rosterSeconds = selected.reduce((sum, day) => sum + day.rosterSeconds, 0)
  const basicSeconds = selected.reduce((sum, day) => sum + day.basicSeconds, 0)
  const publicHolidaySeconds = selected.filter((day) => day.dayKind === 'public_holiday').reduce((sum, day) => sum + day.rosterSeconds, 0)
  const weeks = new Map()
  for (const day of selected) {
    const key = weekStart(day.date)
    const week = weeks.get(key) ?? { worked: 0, available: 0 }
    if (day.dayKind === 'work' && day.rosterSeconds > 0) {
      week.available += 1
      if (day.qualifies) week.worked += 1
    }
    weeks.set(key, week)
  }
  const worked = [...weeks.values()].reduce((sum, week) => sum + week.worked, 0)
  const available = [...weeks.values()].reduce((sum, week) => sum + week.available, 0)
  const employedDays = (new Date(`${end}T12:00:00Z`) - new Date(`${start}T12:00:00Z`)) / 86400000 + 1
  const exclusiveEnd = new Date(`${end}T12:00:00Z`)
  exclusiveEnd.setUTCDate(exclusiveEnd.getUTCDate() + 1)
  const gapSeconds = Math.max(0, 8 * 3600 * employedDays - rosterSeconds)
  return {
    liveDates: `[${start}, ${exclusiveEnd.toISOString().slice(0,10)})`,
    rate,
    employedDays,
    rosterHours: (rosterSeconds / 3600).toFixed(4),
    basicHours: (basicSeconds / 3600).toFixed(4),
    phHours: (publicHolidaySeconds / 3600).toFixed(4),
    gapHours: (gapSeconds / 3600).toFixed(4),
    weekFragments: [...weeks.entries()].map(([weekStartDate, week]) => ({ weekStart: weekStartDate, ...week })),
    ratio: available ? `${worked}/${available}` : '0/0',
    expectedBasic: trunc4(rate, basicSeconds, publicHolidaySeconds, gapSeconds, worked, available),
  }
}

const previousBaseline = part('2026-08-01', '2026-08-31', '390.0000')
const predecessor = part('2026-08-01', '2026-08-15', '390.0000')
const successor = part('2026-08-16', '2026-08-31', '450.0000')
const result = {
  case: 'B2 fresh amendment, 2026-08-16',
  formula: 'basic = trunc4(rate ÷ (8×31) × (classified basic hours + exact BR-6a paid-rest hours + public-holiday allowance hours)); BR-6a = (8×live calendar days − PH-inclusive roster hours) × worked/available scheduled days, weighted by Saturday-start week fragments.',
  sources: ['phase-5-payroll/spec.md §2.3', 'phase-5-payroll/spec.md §2.5', 'PD-593'],
  priorSeq3Reproduction: { expected: previousBaseline.expectedBasic, observed: '374.3044', matches: previousBaseline.expectedBasic === '374.3044', inputs: previousBaseline },
  predecessor,
  successor,
  status: 'EXPECTED-COMPUTED-BEFORE-FRESH-AMENDMENT-AND-NEW-BUILD-PAYMENT-RUN',
}
writeData('AR49-B2-independent-expected.json', result)
console.log(JSON.stringify(result, null, 2))
