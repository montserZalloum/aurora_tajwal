import {
  gracePolicyParameters,
  roundingParameters,
  type ApplyPasteInput,
  type PasteApplyResult,
  type PasteDiffPreview,
  type PasteInput,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { activateSeededRuleSet, seedDraftRuleSet, seedReasonCode, target } from '../../fixtures/p0/index.js'
import { seedContractFixture, type ContractFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/attendance-records.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/p3/paste-segment-cells.spec.ts` — PD-673 WS-D2, study §14's Paste row and R8.
 *
 * ONE CELL IS A DAY'S WORTH OF SEGMENTS. The cell syntax is `HH:mm-HH:mm`, several joined by
 * `;` (`08:00-12:00;14:00-18:00`), and a 24 h coverage day is the ONE case that needs an
 * explicit marker: `06:00-06:00+`. The two questions this spec answers are the ones the
 * syntax exists to settle:
 *
 *   · WHICH cells are segments at all — an overnight span needs no marker, equal clocks need
 *     one, and a malformed cell must refuse ITSELF rather than fall through and be re-read as
 *     a number of hours (`08:00-12:00;` must not become «4»).
 *   · WHAT a numeric cell does — R8 supersedes INV-7's recorded zero: a bare number is never
 *     a time, so on a day with NO record it is refused «أدخل الدخول والخروج» and writes
 *     nothing, and on a day that HAS one it is an adjustment (`discretion` above the day's
 *     effective segment seconds, `approved_reduction` below it) — never a `to_seconds`
 *     `correction` the way PD-615/PD-270 had it.
 *
 * The apply assertions read the `punch_pair` rows back rather than the response body: what
 * matters is that the day carries the SEGMENTS the cell named, in one record.
 */
const PERIOD = '2026-04'
const ANCHOR_DAY = 10
const DATE_D1 = '2026-04-10'
const DATE_D2 = '2026-04-11'

let app: TestApp
let agent: Agent
let reasonCodeId: string

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app.close()
})

beforeEach(async () => {
  // The paste path re-derives the payable through rounding and resolves BR-16's ceiling
  // through `grace_policy`, so BOTH rules have to be live before a write can land.
  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    rules: [
      {
        kind: 'rounding',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('rounding'),
        parameters: roundingParameters.parse({}),
      },
      {
        kind: 'grace_policy',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('grace_policy'),
        parameters: gracePolicyParameters.parse({}),
      },
    ],
  })
  await activateSeededRuleSet(id)
  reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'PASTESEG' })
  agent = (await app.asStaff()).agent
})

async function seedWorld(options?: { withRecordOnD1?: boolean }): Promise<ContractFixture & { departmentId: string }> {
  const contract = await seedContractFixture({ n: 1 })
  if (contract.departmentId === null) {
    throw new Error('paste-segment-cells: seedContractFixture returned a NULL departmentId')
  }
  const departmentId = contract.departmentId
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  if (options?.withRecordOnD1) {
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId,
      entryDate: DATE_D1,
      deviceSeconds: 28_800,
      payableSeconds: 28_800,
      // R8's base is the day's EFFECTIVE SEGMENT SECONDS, so the day needs a real segment.
      segmentSeconds: 28_800,
    })
  }
  return { ...contract, departmentId }
}

function pasteOf(world: { id: string; departmentId: string }, block: string[][]): PasteInput {
  return {
    department: world.departmentId,
    period: PERIOD,
    anchor: { employment_contract_id: world.id, day: ANCHOR_DAY },
    block,
    exceptions_only: false,
    reason_code_id: reasonCodeId,
    note: null,
  }
}

async function previewOk(world: { id: string; departmentId: string }, block: string[][]): Promise<PasteDiffPreview> {
  const response = await agent.post('/api/attendance/paste').send(pasteOf(world, block))
  expect(response.status, response.text).toBe(200)
  return response.body as PasteDiffPreview
}

async function segmentsOn(contractId: string, date: string): Promise<{
  in_at: Date
  out_at: Date
  duration_seconds: number
  origin: string
}[]> {
  const { rows } = await ownerPool().query<{
    in_at: Date
    out_at: Date
    duration_seconds: number
    origin: string
  }>(
    `SELECT in_at, out_at, duration_seconds, origin FROM punch_pair
      WHERE employment_contract_id = $1 AND entry_date = $2::date
        AND superseded_by_pair_id IS NULL
      ORDER BY in_at`,
    [contractId, date],
  )
  return rows
}

async function recordOn(contractId: string, date: string): Promise<{ id: string; device_seconds: number; times_unknown: boolean } | null> {
  const { rows } = await ownerPool().query<{ id: string; device_seconds: number; times_unknown: boolean }>(
    'SELECT id, device_seconds, times_unknown FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
    [contractId, date],
  )
  return rows[0] ?? null
}

function ammanDateOf(value: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(value)
}

function clockOf(value: Date): string {
  // Amman wall clock, read off the instant rather than re-parsed from a string.
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(value)
}

async function applyOk(diff: PasteDiffPreview): Promise<PasteApplyResult> {
  const body: ApplyPasteInput = {
    reason_code_id: reasonCodeId,
    note: null,
    expected_change_count: diff.totals.change,
  }
  const response = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send(body)
  expect(response.status, response.text).toBe(200)
  return response.body as PasteApplyResult
}

describe('PD-673 §14 · a paste cell carries the day\'s segments', () => {
  it('an overnight span needs no marker: `22:00-02:00` is one segment of 4 h on ONE entry_date', async () => {
    const world = await seedWorld()
    const diff = await previewOk(world, [['22:00-02:00']])
    const row = diff.rows[0]
    expect(row?.status).toBe('change')
    expect(row?.parsed_in_at).toBe('22:00')
    expect(row?.parsed_out_at).toBe('02:00')

    await applyOk(diff)
    const segments = await segmentsOn(world.id, DATE_D1)
    expect(segments, 'the overnight half lands as ONE segment on the 22:00 date').toHaveLength(1)
    expect(segments[0]?.duration_seconds).toBe(4 * 3600)
    // The OUT clock is on the NEXT calendar day — the ordering rule, not a marker.
    expect(clockOf(segments[0]!.in_at)).toBe('22:00')
    expect(clockOf(segments[0]!.out_at)).toBe('02:00')
    // The OUT instant is on the NEXT calendar day in Amman. `toISOString()` would say
    // otherwise — 22:00+03:00 is 19:00 UTC on the SAME date — so the date is read in the
    // wall clock the record is filed in, not in UTC.
    expect(ammanDateOf(segments[0]!.out_at)).toBe(DATE_D2)
    expect(ammanDateOf(segments[0]!.in_at)).toBe(DATE_D1)
  })

  it('a 24 h coverage day is `06:00-06:00+` — the marker is what makes it 86 400 s rather than a refused equal pair', async () => {
    const world = await seedWorld()
    const diff = await previewOk(world, [['06:00-06:00+']])
    expect(diff.rows[0]?.status, 'the + marker is accepted, and 24 h is ON the bound').toBe('change')
    expect(diff.rows[0]?.after, '24 h on one entry_date, not refused as over the bound').toBe('24')

    // THE 24 h DAY IS NOW WRITTEN, NOT REFUSED. It used to answer 422 («يوم 24 ساعة يُسجَّل عبر
    // مدخل الدوام اليدوي بالأوقات») because the seam could only offer a from-to pair, and equal
    // clocks are not one. The refusal described the WRITER, not the model: `segments[]` with
    // `ends_next_day` is R1's own spelling of 24 h, so a blank day with a `06:00-06:00+` cell is
    // an ordinary create through WS-D1's segment API. The endpoint itself was already proved by
    // `gates/inout/twenty-four-hour.spec.ts`; what was missing was the paste path reaching it,
    // and that is what this test now pins.
    const applied = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send({
      reason_code_id: reasonCodeId,
      note: null,
      expected_change_count: diff.totals.change,
    } satisfies ApplyPasteInput)
    expect(applied.status, applied.text).toBe(200)
    expect(applied.body.rows).toEqual([
      expect.objectContaining({ day: diff.rows[0]?.day, after: '24', created: true }),
    ])

    // It is a real 24 h SEGMENT on the day, not a totals row that merely reads 24.
    const record = await recordOn(world.id, DATE_D1)
    expect(record, 'the 24 h day exists').not.toBeNull()
    const segments = await segmentsOn(world.id, DATE_D1)
    expect(segments, 'exactly one segment, and it is the whole day').toHaveLength(1)
    expect(segments[0]?.duration_seconds).toBe(24 * 3600)
    expect(clockOf(segments[0]!.in_at)).toBe('06:00')
    expect(clockOf(segments[0]!.out_at)).toBe('06:00')
    expect(ammanDateOf(segments[0]!.in_at)).toBe(DATE_D1)
    // The OUT is the NEXT day — the flag is what puts it there.
    expect(ammanDateOf(segments[0]!.out_at)).toBe(DATE_D2)
    const stored = await ownerPool().query<{ times_unknown: boolean; payable_seconds: number }>(
      'SELECT times_unknown, payable_seconds FROM attendance_record WHERE id = $1',
      [record!.id],
    )
    expect(stored.rows[0], 'a day with a real segment is not `times_unknown`').toMatchObject({
      times_unknown: false,
      payable_seconds: 24 * 3600,
    })
  })

  it('equal clocks WITHOUT `+` are refused, and a `+` on different clocks is refused too', async () => {
    const world = await seedWorld()
    const diff = await previewOk(world, [['06:00-06:00', '22:00-06:00+']])
    expect(diff.totals.change, 'neither spelling is a change').toBe(0)
    expect(diff.totals.invalid).toBe(2)
    for (const row of diff.rows) {
      expect(row.status).toBe('invalid')
      expect(row.note).toContain('HH:mm-HH:mm')
    }
    // Nothing was written, and the malformed cells were not re-read as hours.
    expect(await recordOn(world.id, DATE_D1)).toBeNull()
  })

  it('a split shift is TWO segments on ONE record: `08:00-12:00;14:00-18:00` totals 8 h', async () => {
    const world = await seedWorld()
    const diff = await previewOk(world, [['08:00-12:00;14:00-18:00']])
    const row = diff.rows[0]
    expect(row?.status).toBe('change')
    expect(row?.after, 'the day is 8 h whatever shape it took').toBe('8')
    // The dialog shows the FIRST segment's ends; the write gets the whole list.
    expect(row?.parsed_in_at).toBe('08:00')
    expect(row?.parsed_out_at).toBe('12:00')

    const applied = await applyOk(diff)
    expect(applied.rows[0]?.created).toBe(true)

    const segments = await segmentsOn(world.id, DATE_D1)
    expect(segments, 'both halves land, on ONE record').toHaveLength(2)
    expect(segments.map((segment) => segment.duration_seconds)).toEqual([4 * 3600, 4 * 3600])
    expect(segments.every((segment) => segment.origin === 'supervisor_typed')).toBe(true)
    // The record's own total is the Σ of the segments, not the pasted string.
    const record = await recordOn(world.id, DATE_D1)
    expect(record?.device_seconds).toBe(8 * 3600)
  })

  it('a malformed segment cell refuses ITSELF — `08:00-12:00;` is not re-read as «4»', async () => {
    const world = await seedWorld()
    const diff = await previewOk(world, [['08:00-12:00;', '08:00-25:00', '08:00-12:00']])
    expect(diff.totals.invalid, 'the two broken cells are invalid').toBe(2)
    const statuses = diff.rows.map((row) => row.status)
    expect(statuses).toEqual(['invalid', 'invalid', 'change'])
    // The trailing `;` cell did not become a 4-hour create.
    expect(diff.rows[0]?.after).toBeNull()
  })

  it('re-pasting the cell a day already holds is `same`, not a no-op `change`', async () => {
    const world = await seedWorld()
    const first = await previewOk(world, [['08:00-17:00']])
    expect(first.rows[0]?.status).toBe('change')
    await applyOk(first)

    // The record now carries the CLOCKS the cell named, so pasting the identical cell back
    // is `same` on both halves of the test — the duration and the ends. Without the ends
    // check a `08:00-16:00` on an 8 h day would read as `same`, which is a day the worker
    // did not work.
    const again = await previewOk(world, [['08:00-17:00']])
    expect(again.rows[0]?.status, 'the identical cell is `same`').toBe('same')
    expect(again.totals.change).toBe(0)

    const different = await previewOk(world, [['08:00-16:00']])
    expect(different.rows[0]?.status, 'same hours, different clocks — a real correction').toBe('change')

    // A SPLIT that totals the same hours is ALSO `same`: comparing only the first pair's ends
    // would call it a change on every paste and train the supervisor to ignore the dialog.
    const split = await previewOk(world, [['08:00-12:00;13:00-18:00']])
    expect(split.rows[0]?.status, '9 h as two segments over a 9 h day').toBe('same')
  })
})

describe('PD-673 R8 · a bare number is never a time', () => {
  it('on a day with NO record it is refused «أدخل الدخول والخروج» and nothing is written', async () => {
    const world = await seedWorld()
    const diff = await previewOk(world, [['8']])
    expect(diff.rows[0]?.status).toBe('invalid')
    expect(diff.rows[0]?.note).toBe('أدخل الدخول والخروج — الرقم وحده لا يكفي ليوم بلا سجل')
    expect(diff.rows[0]?.parsed_in_at).toBeNull()
    expect(diff.totals.change).toBe(0)

    const applied = await applyOk(diff)
    expect(applied.rows, 'the refused cell is not applied').toHaveLength(0)
    expect(await recordOn(world.id, DATE_D1), 'INV-7\'s `times_unknown` create is gone').toBeNull()
  })

  it('on a day that HAS one it is an `approved_reduction` below the base, never a `correction`', async () => {
    const world = await seedWorld({ withRecordOnD1: true })
    const diff = await previewOk(world, [['6']])
    const row = diff.rows[0]
    expect(row?.status).toBe('change')
    expect(row?.note, 'a lower number is the other R8 kind').toBe('تخفيض معتمد على ساعات اليوم — يتطلّب تعليلًا')

    await applyOk(diff)
    const { rows } = await ownerPool().query<{ kind: string }>(
      'SELECT kind FROM attendance_adjustment WHERE attendance_record_id = $1',
      [(await recordOn(world.id, DATE_D1))!.id],
    )
    expect(rows[0]?.kind, 'R8 superseded PD-615/PD-270\'s `correction` here').toBe('approved_reduction')
  })

  it('a raise above the day\'s effective segment seconds is a `discretion` and needs a note', async () => {
    const world = await seedWorld({ withRecordOnD1: true })
    const diff = await previewOk(world, [['8.5']])
    expect(diff.rows[0]?.status).toBe('change')
    expect(diff.rows[0]?.note).toBe('يتجاوز ساعات اليوم — يتطلّب تعليلًا ضمن سقف BR-16')

    // WITHOUT a note the paste is refused BEFORE any write — BR-16's requirement, on a
    // `supervisor_typed` day as well as a device one.
    const refused = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send({
      reason_code_id: reasonCodeId,
      note: null,
      expected_change_count: diff.totals.change,
    } satisfies ApplyPasteInput)
    expect(refused.status, 'a raise with no note is a 422, not a 500').toBe(422)
    expect(refused.body.code).toBe('ValidationFailed')
  })
})
