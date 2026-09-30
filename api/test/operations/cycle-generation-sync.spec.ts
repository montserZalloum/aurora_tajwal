import type { CycleRow, GeneratedCyclePattern, GenerateSummary, PatternDayRow, PatternRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { withTransaction } from '../../src/platform/db/tx.js'
import { ensureCycleCoverage } from '../../src/operations/rostering/index.js'
import { seedOrgFixture, type OrgFixture } from '../fixtures/p1/index.js'
import { seedContractFixture, seedShiftTypesFixture, type ShiftTypesFixture } from '../fixtures/p2/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * R-2 generation ⇄ R-3 patterns ⇄ R-5 assignments (PD-628).
 *
 *   - Generate writes a SNAPSHOT pattern (`monthly_slice`/`date_range`/`yearly_plan`) over the
 *     typed range; R-5 stores an assignment to it against the cycle's continuous pattern
 *     (`period_kind = 'cycle'`, migration 0735).
 *   - A saved cycle edit re-derives BOTH: the continuous pattern (the employee's roster) and
 *     every live snapshot (what R-3 shows) — no manual regeneration to make R-3 true again.
 *   - LOCKED HISTORY NEVER MOVES: a date in a `closed` or close-`proposed` accounting month is
 *     not rewritten by a cycle edit, a cache refresh, a snapshot sync or a regeneration.
 *   - Every generate / regenerate / sync that changes days is audited per pattern.
 */

type Seg = { shift_type_id: string | null; days: number }

let app: TestApp
let agent: Agent
let actorId: string
let org: OrgFixture
let shifts: ShiftTypesFixture
let contractSeq = 0
let periodSeq = 0

const OLD_ANCHOR = '2026-07-05'
const NEW_ANCHOR = '2026-07-01'
/** 7 on / 7 off from 5 July: 1–4 R · 5–11 W · 12–18 R · 19–25 W · 26–31 R. */
const JULY_OLD = 'RRRR' + 'WWWWWWW' + 'RRRRRRR' + 'WWWWWWW' + 'RRRRRR'
/** The same cycle from 1 July: 1–7 W · 8–14 R · 15–21 W · 22–28 R · 29–31 W. */
const JULY_NEW = 'WWWWWWW' + 'RRRRRRR' + 'WWWWWWW' + 'RRRRRRR' + 'WWW'
/** August, old anchor: 1 R · 2–8 W · 9–15 R · 16–22 W · 23–29 R · 30–31 W. */
const AUG_OLD = 'R' + 'WWWWWWW' + 'RRRRRRR' + 'WWWWWWW' + 'RRRRRRR' + 'WW'
/** August, new anchor: 1–4 W · 5–11 R · 12–18 W · 19–25 R · 26–31 W. */
const AUG_NEW = 'WWWW' + 'RRRRRRR' + 'WWWWWWW' + 'RRRRRRR' + 'WWWWWW'

function sequence(): Seg[] {
  return [{ shift_type_id: shifts.dailyId, days: 7 }, { shift_type_id: null, days: 7 }]
}

function cycleBody(code: string, anchor: string) {
  return {
    scope_site_id: org.siteId,
    scope_department_id: null,
    code,
    name_ar: `دورة ${code}`,
    name_en: null,
    cycle_length_days: 14,
    boundary_day: null,
    anchor_date: anchor,
    shift_sequence: sequence(),
    transition_day_rule: 'split_at_handover',
  }
}

async function createCycle(code: string): Promise<string> {
  const response = await agent.post('/api/cycles').send(cycleBody(code, OLD_ANCHOR))
  expect(response.status, response.text).toBe(201)
  return (response.body as CycleRow).id
}

async function editAnchor(cycleId: string, code: string, anchor = NEW_ANCHOR): Promise<void> {
  const response = await agent.put(`/api/cycles/${cycleId}`).send(cycleBody(code, anchor))
  expect(response.status, response.text).toBe(200)
}

async function generate(
  cycleId: string,
  from: string,
  to: string,
  periodKind: 'monthly_slice' | 'date_range' | 'yearly_plan' = 'monthly_slice',
  code = 'A',
): Promise<{ status: number; summary: GenerateSummary }> {
  const response = await agent
    .post(`/api/cycles/${cycleId}/generate`)
    .send({ from, to, period_kind: periodKind, crew_offsets: [0], pattern_codes: [code] })
  expect(response.status, response.text).toBeLessThan(300)
  return { status: response.status, summary: response.body as GenerateSummary }
}

async function newContract(): Promise<string> {
  contractSeq += 1
  return (await seedContractFixture({ n: contractSeq, siteId: org.siteId, departmentId: org.openDepartmentId })).id
}

async function assign(contractId: string, patternId: string, validFrom: string): Promise<string> {
  const response = await agent.put('/api/assignments').send({
    employment_contract_id: contractId,
    department_id: org.openDepartmentId,
    roster_pattern_id: patternId,
    valid_from: validFrom,
    valid_to: null,
    reason: 'إسناد',
  })
  expect(response.status, response.text).toBeLessThan(300)
  return (response.body as { segments: { roster_pattern_id: string }[] }).segments.at(-1)!.roster_pattern_id
}

async function lockMonth(yearMonth: string, status: 'closed' | 'proposed'): Promise<void> {
  periodSeq += 1
  await ownerPool().query(
    `INSERT INTO accounting_period
       (id, legal_entity_id, department_id, year_month, status, proposed_by, proposed_at, approved_by, closed_at)
     SELECT $2, d.legal_entity_id, d.id, $3, $4,
            CASE WHEN $4 = 'proposed' THEN u.id END, CASE WHEN $4 = 'proposed' THEN now() END,
            CASE WHEN $4 = 'closed' THEN u.id END, CASE WHEN $4 = 'closed' THEN now() END
       FROM department d, (SELECT id FROM user_account ORDER BY created_at LIMIT 1) u
      WHERE d.id = $1`,
    [org.openDepartmentId, `AP623LOCK${String(periodSeq).padStart(17, '0')}`, yearMonth, status],
  )
}

function dates(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10))
  }
  return out
}

/** «W»/«R» per date of a pattern as R-3 reads it (`GET /patterns/{id}/days`); «·» = no day. */
async function patternPicture(patternId: string, from: string, to: string): Promise<string> {
  const response = await agent.get(`/api/patterns/${patternId}/days`).query({ from, to: nextDay(to) })
  expect(response.status, response.text).toBe(200)
  const byDate = new Map((response.body as { rows: PatternDayRow[] }).rows.map((day) => [day.date, day.day_kind]))
  return dates(from, to)
    .map((date) => (byDate.get(date) === undefined ? '·' : byDate.get(date) === 'rest' ? 'R' : 'W'))
    .join('')
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** «W»/«R» per date of a contract's effective roster (the readers' own join). */
async function rosterPicture(contractId: string, from: string, to: string): Promise<string> {
  const { rows } = await ownerPool().query<{ date: string; day_kind: string }>(
    `SELECT to_char(pd.date, 'YYYY-MM-DD') AS date, pd.day_kind
       FROM pattern_assignment pa
       JOIN pattern_day pd ON pd.roster_pattern_id = pa.roster_pattern_id
      WHERE pa.employment_contract_id = $1
        AND pd.date BETWEEN $2::date AND $3::date
        AND pa.valid_from <= pd.date AND (pa.valid_to IS NULL OR pd.date < pa.valid_to)`,
    [contractId, from, to],
  )
  const byDate = new Map(rows.map((row) => [row.date, row.day_kind]))
  return dates(from, to)
    .map((date) => (byDate.get(date) === undefined ? '·' : byDate.get(date) === 'rest' ? 'R' : 'W'))
    .join('')
}

async function patternEvents(cycleId: string) {
  const { rows } = await ownerPool().query<{
    entity_id: string
    action: string
    actor_id: string | null
    before: Record<string, unknown> | null
    after: Record<string, unknown>
  }>(
    `SELECT entity_id, action, actor_id, before, after FROM audit_event
      WHERE entity_type = 'roster_pattern' AND after->>'cycle_id' = $1
      ORDER BY at, id`,
    [cycleId],
  )
  return rows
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
  const staff = await app.asStaff()
  agent = staff.agent
  actorId = staff.userAccountId
  contractSeq = 0
  periodSeq = 0
})

describe('first generation', () => {
  it('a new cycle has no pattern R-5 could pick until Generate writes a snapshot; R-5 stores the continuous pattern', async () => {
    const cycle = await createCycle('FIRST')
    const none = await ownerPool().query('SELECT 1 FROM roster_pattern WHERE generated_from_cycle_id = $1', [cycle])
    expect(none.rowCount).toBe(0)

    const { status, summary } = await generate(cycle, '2026-07-01', '2026-07-31')
    expect(status).toBe(201)
    const snapshotId = summary.patterns[0]!.roster_pattern_id
    const made = await ownerPool().query<{ period_kind: string; period_start: string; period_end: string }>(
      `SELECT period_kind, period_start::text AS period_start, period_end::text AS period_end
         FROM roster_pattern WHERE generated_from_cycle_id = $1`,
      [cycle],
    )
    expect(made.rows).toEqual([{ period_kind: 'monthly_slice', period_start: '2026-07-01', period_end: '2026-07-31' }])
    expect(await patternPicture(snapshotId, '2026-07-01', '2026-07-31')).toBe(JULY_OLD)

    const worker = await newContract()
    const stored = await assign(worker, snapshotId, '2026-07-01')
    expect(stored).not.toBe(snapshotId)
    const kind = await ownerPool().query<{ period_kind: string }>('SELECT period_kind FROM roster_pattern WHERE id = $1', [stored])
    expect(kind.rows[0]!.period_kind).toBe('cycle')
  })

  it('R-2 reads «not generated» before and the snapshot, its range and its generation time after', async () => {
    const cycle = await createCycle('STATE')
    const before = await agent.get(`/api/cycles/${cycle}`)
    expect(before.body).toMatchObject({ generated_pattern_count: 0, last_generated_at: null })
    expect((await agent.get(`/api/cycles/${cycle}/generated-patterns`)).body).toEqual([])

    const { summary } = await generate(cycle, '2026-07-01', '2026-07-31')
    // The continuous pattern an assignment creates is the roster's cache, not a generation.
    await assign(await newContract(), summary.patterns[0]!.roster_pattern_id, '2026-07-01')

    const after = await agent.get(`/api/cycles/${cycle}`)
    expect(after.body.generated_pattern_count).toBe(1)
    expect(after.body.last_generated_at).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/)
    const listed = (await agent.get('/api/cycles').query({ site: org.siteId })).body.rows as CycleRow[]
    expect(listed.find((row) => row.id === cycle)?.generated_pattern_count).toBe(1)

    const generated = (await agent.get(`/api/cycles/${cycle}/generated-patterns`)).body as GeneratedCyclePattern[]
    expect(generated).toEqual([
      {
        roster_pattern_id: summary.patterns[0]!.roster_pattern_id,
        code: 'A',
        crew_offset: 0,
        period_kind: 'monthly_slice',
        period_start: '2026-07-01',
        period_end: '2026-07-31',
        created_at: expect.stringMatching(/Z$/),
        last_generated_at: after.body.last_generated_at,
      },
    ])
  })
})

describe('regeneration semantics', () => {
  it('the identical request is idempotent: same pattern, 200, no audit row', async () => {
    const cycle = await createCycle('IDEM')
    const first = await generate(cycle, '2026-07-01', '2026-07-31')
    const events = (await patternEvents(cycle)).length
    const second = await generate(cycle, '2026-07-01', '2026-07-31')
    expect(second.status).toBe(200)
    expect(second.summary.unchanged).toBe(true)
    expect(second.summary.patterns[0]!.roster_pattern_id).toBe(first.summary.patterns[0]!.roster_pattern_id)
    expect((await patternEvents(cycle)).length).toBe(events)
  })

  it('a changed end date updates the same pattern AND its recorded range', async () => {
    const cycle = await createCycle('END')
    const first = await generate(cycle, '2026-07-01', '2026-07-31')
    const id = first.summary.patterns[0]!.roster_pattern_id
    const longer = await generate(cycle, '2026-07-01', '2026-08-15')
    expect(longer.summary.patterns[0]!.roster_pattern_id).toBe(id)
    const row = (await agent.get(`/api/patterns/${id}`)).body as PatternRow
    expect([row.period_start, row.period_end]).toEqual(['2026-07-01', '2026-08-15'])
    expect(await patternPicture(id, '2026-08-01', '2026-08-15')).toBe(AUG_OLD.slice(0, 15))
  })

  it('a changed start date or period type is another snapshot (the identity is code + type + start)', async () => {
    const cycle = await createCycle('IDENT')
    const base = (await generate(cycle, '2026-07-01', '2026-07-31')).summary.patterns[0]!.roster_pattern_id
    const moved = (await generate(cycle, '2026-07-02', '2026-07-31')).summary.patterns[0]!.roster_pattern_id
    const retyped = (await generate(cycle, '2026-07-01', '2026-07-31', 'date_range')).summary.patterns[0]!.roster_pattern_id
    expect(new Set([base, moved, retyped]).size).toBe(3)
  })
})

describe('a saved cycle edit keeps R-3 and the roster in step', () => {
  it('the employee roster AND the generated snapshot follow the edit, without regenerating', async () => {
    const cycle = await createCycle('SYNC')
    const snapshot = (await generate(cycle, '2026-07-01', '2026-08-31')).summary.patterns[0]!.roster_pattern_id
    const worker = await newContract()
    await assign(worker, snapshot, '2026-07-01')
    expect(await rosterPicture(worker, '2026-07-01', '2026-07-31')).toBe(JULY_OLD)

    await editAnchor(cycle, 'SYNC')

    expect(await rosterPicture(worker, '2026-07-01', '2026-07-31')).toBe(JULY_NEW)
    expect(await rosterPicture(worker, '2026-08-01', '2026-08-31')).toBe(AUG_NEW)
    expect(await patternPicture(snapshot, '2026-07-01', '2026-07-31')).toBe(JULY_NEW)
    expect(await patternPicture(snapshot, '2026-08-01', '2026-08-31')).toBe(AUG_NEW)
    // …and a regeneration afterwards finds nothing left to do.
    expect((await generate(cycle, '2026-07-01', '2026-08-31')).summary.unchanged).toBe(true)
  })
})

describe('locked history is immutable', () => {
  it.each(['closed', 'proposed'] as const)(
    'a %s July keeps its roster and its snapshot days through a cycle edit and a regeneration',
    async (status) => {
      const code = `LK${status.slice(0, 3).toUpperCase()}`
      const cycle = await createCycle(code)
      const snapshot = (await generate(cycle, '2026-07-01', '2026-08-31')).summary.patterns[0]!.roster_pattern_id
      const worker = await newContract()
      await assign(worker, snapshot, '2026-07-01')
      await lockMonth('2026-07', status)

      await editAnchor(cycle, code)
      expect(await rosterPicture(worker, '2026-07-01', '2026-07-31')).toBe(JULY_OLD)
      expect(await rosterPicture(worker, '2026-08-01', '2026-08-31')).toBe(AUG_NEW)
      expect(await patternPicture(snapshot, '2026-07-01', '2026-07-31')).toBe(JULY_OLD)
      expect(await patternPicture(snapshot, '2026-08-01', '2026-08-31')).toBe(AUG_NEW)

      const regenerated = await generate(cycle, '2026-07-01', '2026-08-31')
      expect(regenerated.summary.unchanged).toBe(true)
      expect(await patternPicture(snapshot, '2026-07-01', '2026-07-31')).toBe(JULY_OLD)
    },
  )

  it.each(['closed', 'proposed'] as const)(
    'assignment gap filling never adds roster days to a %s month — on assign, on the sweep, or for a classification month',
    async (status) => {
      const code = `GF${status.slice(0, 3).toUpperCase()}`
      const cycle = await createCycle(code)
      const snapshot = (await generate(cycle, '2026-07-01', '2026-07-31')).summary.patterns[0]!.roster_pattern_id
      await lockMonth('2026-06', status)
      await lockMonth('2026-08', status)
      const worker = await newContract()
      // Backdated into locked June, open-ended across locked August.
      await assign(worker, snapshot, '2026-06-01')

      const empty = (days: number) => '·'.repeat(days)
      expect(await rosterPicture(worker, '2026-06-01', '2026-06-30')).toBe(empty(30))
      expect(await rosterPicture(worker, '2026-07-01', '2026-07-31')).toBe(JULY_OLD)
      expect(await rosterPicture(worker, '2026-08-01', '2026-08-31')).toBe(empty(31))
      expect(await rosterPicture(worker, '2026-09-01', '2026-09-03')).not.toContain('·')

      // The horizon sweep and the classification runner's month fill take the same gate.
      await withTransaction((tx) => ensureCycleCoverage(tx))
      await withTransaction((tx) => ensureCycleCoverage(tx, { contractIds: [worker], from: '2026-06-01', to: '2026-06-30' }))
      await withTransaction((tx) => ensureCycleCoverage(tx, { contractIds: [worker], from: '2026-08-01', to: '2026-08-31' }))
      expect(await rosterPicture(worker, '2026-06-01', '2026-06-30')).toBe(empty(30))
      expect(await rosterPicture(worker, '2026-08-01', '2026-08-31')).toBe(empty(31))
    },
  )

  it("a snapshot nobody is assigned to still keeps a closed month of its scope's departments", async () => {
    const cycle = await createCycle('LKSCOPE')
    const snapshot = (await generate(cycle, '2026-07-01', '2026-08-31')).summary.patterns[0]!.roster_pattern_id
    await lockMonth('2026-07', 'closed')

    await editAnchor(cycle, 'LKSCOPE')
    expect(await patternPicture(snapshot, '2026-07-01', '2026-07-31')).toBe(JULY_OLD)
    expect(await patternPicture(snapshot, '2026-08-01', '2026-08-31')).toBe(AUG_NEW)
    expect(await patternPicture(snapshot, '2026-08-01', '2026-08-31')).not.toBe(AUG_OLD)
  })
})

describe('audit trail', () => {
  it('generate, regenerate, cycle edit and the automatic sync each leave an attributable event', async () => {
    const cycle = await createCycle('AUD')
    const snapshot = (await generate(cycle, '2026-07-01', '2026-07-31')).summary.patterns[0]!.roster_pattern_id
    await generate(cycle, '2026-07-01', '2026-08-15')
    const worker = await newContract()
    const continuous = await assign(worker, snapshot, '2026-07-01')
    await editAnchor(cycle, 'AUD')

    const events = await patternEvents(cycle)
    const [created, regenerated, ...synced] = events
    expect(created).toMatchObject({
      entity_id: snapshot,
      action: 'create',
      actor_id: actorId,
      after: {
        cycle_id: cycle, code: 'A', crew_offset: 0, period_kind: 'monthly_slice',
        from: '2026-07-01', to: '2026-07-31', mode: 'create', days_written: 31,
      },
    })
    expect(regenerated).toMatchObject({
      entity_id: snapshot,
      action: 'update',
      actor_id: actorId,
      before: { period_start: '2026-07-01', period_end: '2026-07-31' },
      after: { cycle_id: cycle, from: '2026-07-01', to: '2026-08-15', mode: 'regenerate', days_written: 15 },
    })
    // One sync event per pattern the edit changed: the continuous roster cache and the snapshot.
    expect(synced.map((event) => event.entity_id).toSorted()).toEqual([continuous, snapshot].toSorted())
    for (const event of synced) {
      expect(event).toMatchObject({ action: 'update', actor_id: actorId, after: { cycle_id: cycle, mode: 'sync', trigger: 'cycle_edit' } })
      expect(event.after['days_changed']).toBeGreaterThan(0)
    }

    const edit = await ownerPool().query<{ action: string; actor_id: string }>(
      `SELECT action, actor_id FROM audit_event WHERE entity_type = 'cycle_definition' AND entity_id = $1 ORDER BY at`,
      [cycle],
    )
    expect(edit.rows.map((row) => row.action)).toEqual(['create', 'update'])
    expect(edit.rows[1]!.actor_id).toBe(actorId)
  })
})
