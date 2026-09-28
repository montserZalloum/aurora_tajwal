import type { CycleRow, GenerateSummary } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { withTransaction } from '../../src/platform/db/tx.js'
import { cacheHorizon, ensureCycleCoverage } from '../../src/operations/rostering/index.js'
import { seedOrgFixture, type OrgFixture } from '../fixtures/p1/index.js'
import {
  seedContractFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  type ShiftTypesFixture,
} from '../fixtures/p2/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * Migration 0735 — the cycle, not a finite generated snapshot, is a cycle-backed
 * assignment's roster.
 *
 * The defect this pins: a monthly slice generated for `[2026-07-05, 2026-07-31]` from a
 * cycle anchored on 2026-07-05, assigned from 2026-07-01 with no end, left 1–4 July and
 * every day from 1 August with NO roster, although the cycle walks both directions.
 *
 * Every read here is the readers' own join — `pattern_assignment → pattern_day` by date
 * (`shift-window.ts`, `roster-window.ts`, the classification runner) — or the projection
 * function `rostering_day`, so a pass means the production readers see the day.
 */

const H = 3600

type Day = { kind: string; seconds: number; shift: string | null }

let app: TestApp
let agent: Agent
let org: OrgFixture
let shifts: ShiftTypesFixture
let contractSeq = 0

async function newContract(): Promise<string> {
  contractSeq += 1
  return (await seedContractFixture({ n: contractSeq, siteId: org.siteId, departmentId: org.openDepartmentId })).id
}

async function createCycle(body: {
  code: string
  anchor: string
  sequence: { shift_type_id: string | null; days: number }[]
}): Promise<string> {
  const response = await agent.post('/api/cycles').send({
    scope_site_id: org.siteId,
    scope_department_id: null,
    code: body.code,
    name_ar: `دورة ${body.code}`,
    name_en: null,
    cycle_length_days: body.sequence.reduce((sum, segment) => sum + segment.days, 0),
    boundary_day: null,
    anchor_date: body.anchor,
    shift_sequence: body.sequence,
    transition_day_rule: 'split_at_handover',
  })
  expect(response.status, response.text).toBe(201)
  return (response.body as CycleRow).id
}

/** A generated snapshot exactly as R-2 makes one — the range the user typed. */
async function generate(cycleId: string, from: string, to: string, offsets = [0], codes = ['A']): Promise<string[]> {
  const response = await agent.post(`/api/cycles/${cycleId}/generate`).send({
    from,
    to,
    period_kind: 'monthly_slice',
    crew_offsets: offsets,
    pattern_codes: codes,
  })
  expect(response.status, response.text).toBeLessThan(300)
  return (response.body as GenerateSummary).patterns.map((pattern) => pattern.roster_pattern_id)
}

async function assign(contractId: string, patternId: string, validFrom: string, validTo: string | null = null) {
  const response = await agent.put('/api/assignments').send({
    employment_contract_id: contractId,
    department_id: org.openDepartmentId,
    roster_pattern_id: patternId,
    valid_from: validFrom,
    valid_to: validTo,
    reason: 'إسناد',
  })
  expect(response.status, response.text).toBeLessThan(300)
  return response.body as { segments: { roster_pattern_id: string }[] }
}

/** The readers' join, one row per date in `[from, to]`; a date with no roster is absent. */
async function roster(contractId: string, from: string, to: string): Promise<Map<string, Day>> {
  const { rows } = await ownerPool().query<{ date: string; day_kind: string; seconds: number; shift_type_id: string | null }>(
    `SELECT to_char(pd.date, 'YYYY-MM-DD') AS date, pd.day_kind, pd.seconds, pd.shift_type_id
       FROM pattern_assignment pa
       JOIN pattern_day pd ON pd.roster_pattern_id = pa.roster_pattern_id
      WHERE pa.employment_contract_id = $1
        AND pd.date BETWEEN $2::date AND $3::date
        AND pa.valid_from <= pd.date AND (pa.valid_to IS NULL OR pd.date < pa.valid_to)
      ORDER BY pd.date`,
    [contractId, from, to],
  )
  return new Map(rows.map((row) => [row.date, { kind: row.day_kind, seconds: row.seconds, shift: row.shift_type_id }]))
}

function dates(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10))
  }
  return out
}

/** «W»ork / «R»est per date — a compact picture of a stretch of roster. */
async function picture(contractId: string, from: string, to: string): Promise<string> {
  const days = await roster(contractId, from, to)
  return dates(from, to)
    .map((date) => {
      const day = days.get(date)
      return day === undefined ? '·' : day.kind === 'rest' ? 'R' : 'W'
    })
    .join('')
}

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app.close()
})

beforeEach(async () => {
  org = await seedOrgFixture()
  shifts = await seedShiftTypesFixture()
  agent = (await app.asStaff()).agent
  contractSeq = 0
})

describe('0735 · a cycle-backed assignment resolves every date of its window', () => {
  it('July: an anchor on the 5th and an assignment from the 1st resolve 1–4 July from the previous rest block', async () => {
    // 7 on / 7 off, 12 h days, position 0 on Sunday 5 July (the demo's shape, not its data).
    const cycle = await createCycle({
      code: 'C77',
      anchor: '2026-07-05',
      sequence: [{ shift_type_id: shifts.dailyId, days: 7 }, { shift_type_id: null, days: 7 }],
    })
    const [julySlice] = await generate(cycle, '2026-07-05', '2026-07-31')
    const worker = await newContract()
    const put = await assign(worker, julySlice!, '2026-07-01')

    // Stored against the cycle's continuous pattern, not the finite slice.
    const stored = put.segments.at(-1)!.roster_pattern_id
    expect(stored).not.toBe(julySlice)
    const { rows } = await ownerPool().query<{ period_kind: string; generated_from_cycle_id: string }>(
      'SELECT period_kind, generated_from_cycle_id FROM roster_pattern WHERE id = $1',
      [stored],
    )
    expect(rows[0]).toEqual({ period_kind: 'cycle', generated_from_cycle_id: cycle })

    // 1–4 July: the tail of the block before the anchor (28 Jun–4 Jul is rest).
    expect(await picture(worker, '2026-07-01', '2026-07-18')).toBe('RRRR' + 'WWWWWWW' + 'RRRRRRR')
    // The projection function sees them too — «rostered for nothing», not «not rostered».
    const projection = await ownerPool().query<{ date: string; source: string; day_kind: string }>(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date, source, day_kind
         FROM rostering_day(ARRAY[$1]::text[], '2026-07-01'::date, '2026-07-04'::date, 'payroll')`,
      [worker],
    )
    expect(projection.rows.map((row) => [row.date, row.source, row.day_kind])).toEqual(
      dates('2026-07-01', '2026-07-04').map((date) => [date, 'segment', 'rest']),
    )
  })

  it('an open-ended July assignment resolves August and later without an August snapshot', async () => {
    const cycle = await createCycle({
      code: 'C77B',
      anchor: '2026-07-05',
      sequence: [{ shift_type_id: shifts.dailyId, days: 7 }, { shift_type_id: null, days: 7 }],
    })
    const [julySlice] = await generate(cycle, '2026-07-05', '2026-07-31')
    const worker = await newContract()
    await assign(worker, julySlice!, '2026-07-01')

    // 2 Aug is anchor + 28 (position 0 again): work 2–8, rest 9–15.
    expect(await picture(worker, '2026-08-01', '2026-08-16')).toBe('R' + 'WWWWWWW' + 'RRRRRRR' + 'W')
    const august = await roster(worker, '2026-08-01', '2026-08-31')
    expect(august.size).toBe(31)
    expect(august.get('2026-08-02')).toEqual({ kind: 'work', seconds: 12 * H, shift: shifts.dailyId })
  })

  it('an August assignment resolves from an anchor in the previous month', async () => {
    const cycle = await createCycle({
      code: 'PREV',
      anchor: '2026-07-10',
      sequence: [{ shift_type_id: shifts.officeId, days: 4 }, { shift_type_id: null, days: 3 }],
    })
    const [slice] = await generate(cycle, '2026-07-10', '2026-07-31')
    const worker = await newContract()
    await assign(worker, slice!, '2026-08-01')
    // 10 Jul + 21 = 31 Jul is position 0, so 31 Jul–3 Aug work, 4–6 rest, 7–10 work.
    expect(await picture(worker, '2026-08-01', '2026-08-10')).toBe('WWW' + 'RRR' + 'WWWW')
    // Nothing before the assignment's own start.
    expect((await roster(worker, '2026-07-01', '2026-07-31')).size).toBe(0)
  })

  it('4 on / 3 off: exactly three rest days precede every four-day work block, backward and forward', async () => {
    // Anchored on a Wednesday — nothing here assumes a weekday.
    const cycle = await createCycle({
      code: 'F4T3',
      anchor: '2026-07-15',
      sequence: [{ shift_type_id: shifts.officeId, days: 4 }, { shift_type_id: null, days: 3 }],
    })
    const [slice] = await generate(cycle, '2026-07-15', '2026-07-31')
    const worker = await newContract()
    await assign(worker, slice!, '2026-06-01', '2026-09-01')
    const june = await picture(worker, '2026-06-01', '2026-08-31')
    // Every work block is exactly four long, every rest block exactly three.
    const blocks = june.match(/W+|R+/g)!.slice(1, -1)
    for (const block of blocks) expect(block.length).toBe(block[0] === 'W' ? 4 : 3)
    // And the anchor date is the first day of a work block, after three rest days.
    expect(await picture(worker, '2026-07-12', '2026-07-18')).toBe('RRR' + 'WWWW')
  })

  it('crosses the year end without a reset', async () => {
    const cycle = await createCycle({
      code: 'YEAR',
      anchor: '2026-12-28',
      sequence: [{ shift_type_id: shifts.dailyId, days: 3 }, { shift_type_id: null, days: 2 }],
    })
    const [slice] = await generate(cycle, '2026-12-28', '2026-12-31')
    const worker = await newContract()
    await assign(worker, slice!, '2026-12-01')
    // …RR WWW(28–30) RR(31, 1 Jan) WWW(2–4) RR(5–6) W(7)
    expect(await picture(worker, '2026-12-26', '2027-01-07')).toBe('RR' + 'WWW' + 'RR' + 'WWW' + 'RR' + 'W')
  })

  it('rotating shift types: day → night → rest resolve to the right shift before and after the anchor', async () => {
    const cycle = await createCycle({
      code: 'ROT',
      anchor: '2026-07-09',
      sequence: [
        { shift_type_id: shifts.dailyId, days: 3 },
        { shift_type_id: shifts.eveningId, days: 3 },
        { shift_type_id: null, days: 3 },
      ],
    })
    const [slice] = await generate(cycle, '2026-07-09', '2026-07-31')
    const worker = await newContract()
    await assign(worker, slice!, '2026-06-01')
    const days = await roster(worker, '2026-06-30', '2026-08-06')
    const shiftOf = (date: string) => days.get(date)?.shift ?? 'rest'
    // Before the anchor: 30 Jun is anchor − 9 → position 0 (day); 3 Jul day+3 → night; 6 Jul → rest.
    expect([shiftOf('2026-06-30'), shiftOf('2026-07-03'), shiftOf('2026-07-06')]).toEqual([
      shifts.dailyId,
      shifts.eveningId,
      'rest',
    ])
    // After the snapshot's end: 5 Aug is anchor + 27 → position 0 again.
    expect([shiftOf('2026-08-05'), shiftOf('2026-08-02'), shiftOf('2026-07-30')]).toEqual([
      shifts.dailyId,
      'rest',
      shifts.eveningId,
    ])
  })

  it('crews: the A and B crews of one cycle stay seven days apart, each on its own continuous pattern', async () => {
    const cycle = await createCycle({
      code: 'CREW',
      anchor: '2026-07-05',
      sequence: [{ shift_type_id: shifts.dailyId, days: 7 }, { shift_type_id: null, days: 7 }],
    })
    const [crewA, crewB] = await generate(cycle, '2026-07-01', '2026-07-31', [0, 7], ['A', 'B'])
    const a = await newContract()
    const b = await newContract()
    const storedA = (await assign(a, crewA!, '2026-07-01')).segments.at(-1)!.roster_pattern_id
    const storedB = (await assign(b, crewB!, '2026-07-01')).segments.at(-1)!.roster_pattern_id
    expect(storedA).not.toBe(storedB)
    const pa = await picture(a, '2026-08-01', '2026-09-30')
    const pb = await picture(b, '2026-08-01', '2026-09-30')
    // Exactly one crew works every day, and B is A shifted by seven days.
    for (let i = 0; i < pa.length; i += 1) expect(pa[i] === 'W').not.toBe(pb[i] === 'W')
    expect(pb.slice(7)).toBe(pa.slice(0, pa.length - 7))
  })

  it('weekly 7-day cycle: the same weekday rests every week, into later months', async () => {
    // 5 work + 2 rest anchored on a Sunday → Friday and Saturday rest; the anchor, not a weekday rule.
    const cycle = await createCycle({
      code: 'WEEK',
      anchor: '2026-07-05',
      sequence: [{ shift_type_id: shifts.officeId, days: 5 }, { shift_type_id: null, days: 2 }],
    })
    const [slice] = await generate(cycle, '2026-07-01', '2026-07-31')
    const worker = await newContract()
    await assign(worker, slice!, '2026-07-01')
    const days = await roster(worker, '2026-07-01', '2026-10-31')
    for (const date of dates('2026-07-01', '2026-10-31')) {
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() // 5 = Friday, 6 = Saturday
      expect(days.get(date)?.kind, date).toBe(weekday === 5 || weekday === 6 ? 'rest' : 'work')
    }
  })

  it('an authored override wins on its date; the cycle continues on either side of it', async () => {
    const cycle = await createCycle({
      code: 'OVR',
      anchor: '2026-07-05',
      sequence: [{ shift_type_id: shifts.dailyId, days: 7 }, { shift_type_id: null, days: 7 }],
    })
    const [slice] = await generate(cycle, '2026-07-05', '2026-07-31')
    const override = await seedPatternFixture({
      n: 91, code: 'ONE-DAY', siteId: org.siteId, departmentId: null, nameAr: 'يوم يدوي',
      periodKind: 'date_range', periodStart: '2026-07-14', periodEnd: '2026-07-14',
      days: [{ date: '2026-07-14', day_kind: 'work', seconds: 8 * H }],
    })
    const worker = await newContract()
    await assign(worker, slice!, '2026-07-01')
    await assign(worker, override.id, '2026-07-14', '2026-07-15') // splits the cycle segment
    await assign(worker, slice!, '2026-07-15') // and the cycle resumes

    const days = await roster(worker, '2026-07-12', '2026-07-20')
    expect(days.get('2026-07-14')).toEqual({ kind: 'work', seconds: 8 * H, shift: null }) // override (a rest day in the cycle)
    expect(await picture(worker, '2026-07-12', '2026-07-20')).toBe('RR' + 'W' + 'RRRR' + 'WW')
    // The cycle's own day behind the override is untouched: its pattern still says rest.
    const { rows } = await ownerPool().query<{ day_kind: string }>(
      `SELECT pd.day_kind FROM pattern_day pd
         JOIN roster_pattern rp ON rp.id = pd.roster_pattern_id
        WHERE rp.generated_from_cycle_id = $1 AND rp.period_kind = 'cycle' AND pd.date = '2026-07-14'`,
      [cycle],
    )
    expect(rows.map((row) => row.day_kind)).toEqual(['rest'])
  })

  it('never fills a closed month, and fills an open one', async () => {
    const cycle = await createCycle({
      code: 'CLOSED',
      anchor: '2026-07-05',
      sequence: [{ shift_type_id: shifts.dailyId, days: 7 }, { shift_type_id: null, days: 7 }],
    })
    const [slice] = await generate(cycle, '2026-07-05', '2026-07-31')
    await ownerPool().query(
      `INSERT INTO accounting_period (id, legal_entity_id, department_id, year_month, status, approved_by, closed_at)
       SELECT 'AP0735JUNECLOSED0000000001', legal_entity_id, id, '2026-06', 'closed', (SELECT id FROM user_account ORDER BY created_at LIMIT 1), now()
         FROM department WHERE id = $1`,
      [org.openDepartmentId],
    )
    const worker = await newContract()
    await assign(worker, slice!, '2026-06-01')
    expect((await roster(worker, '2026-06-01', '2026-06-30')).size).toBe(0)
    expect((await roster(worker, '2026-07-01', '2026-07-31')).size).toBe(31)
  })

  it('editing the cycle re-derives its open cached days', async () => {
    const cycle = await createCycle({
      code: 'EDIT',
      anchor: '2026-07-05',
      sequence: [{ shift_type_id: shifts.dailyId, days: 7 }, { shift_type_id: null, days: 7 }],
    })
    const [slice] = await generate(cycle, '2026-07-05', '2026-07-31')
    const worker = await newContract()
    await assign(worker, slice!, '2026-07-01')
    expect(await picture(worker, '2026-07-01', '2026-07-07')).toBe('RRRRWWW')

    const response = await agent.put(`/api/cycles/${cycle}`).send({
      scope_site_id: org.siteId, scope_department_id: null, code: 'EDIT', name_ar: 'دورة EDIT', name_en: null,
      cycle_length_days: 14, boundary_day: null, anchor_date: '2026-07-01',
      shift_sequence: [{ shift_type_id: shifts.dailyId, days: 7 }, { shift_type_id: null, days: 7 }],
      transition_day_rule: 'split_at_handover',
    })
    expect(response.status, response.text).toBe(200)
    expect(await picture(worker, '2026-07-01', '2026-07-15')).toBe('WWWWWWW' + 'RRRRRRR' + 'W')
  })

  it('the horizon sweep extends an open-ended assignment as the clock moves on', async () => {
    const cycle = await createCycle({
      code: 'HRZN',
      anchor: '2026-07-05',
      sequence: [{ shift_type_id: shifts.dailyId, days: 7 }, { shift_type_id: null, days: 7 }],
    })
    const [slice] = await generate(cycle, '2026-07-05', '2026-07-31')
    const worker = await newContract()
    await assign(worker, slice!, '2026-07-01')

    const later = '2030-03-15'
    const beyond = cacheHorizon(later)
    expect((await roster(worker, beyond, beyond)).size).toBe(0)
    await withTransaction((tx) => ensureCycleCoverage(tx, { asOf: later }))
    expect((await roster(worker, beyond, beyond)).size).toBe(1)
  })
})
