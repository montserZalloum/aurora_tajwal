import {
  Hours,
  gracePolicyParameters,
  roundingParameters,
  type AdjustRecordInput,
  type ApplyPasteInput,
  type ErrorEnvelope,
  type GridResponse,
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
import {
  seedAttendanceAdjustmentFixture,
  seedAttendanceRecordFixture,
  seedDailySheetFixture,
  type AttendanceRecordFixture,
} from '../../fixtures/p3/attendance-records.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P3-FAL-C3b-01 … -06 — the orchestrator's own falsifiers for the paste MONEY path
 * (`tasks.md` row P3-FAL-C3b; ORCHESTRATION §2.5 A/B; PD-191). Every `it()` below is an
 * assertion the C3b review (`review/C3b-synthesis.md` §6, 7 Sep 2026) proved NOTHING in the
 * tree makes: `paste-diff-applies-nothing.spec.ts` (gate.md:60) pins the four-way
 * classification and the zero-write preview on ONE contract, ONE change row, ONE apply, and
 * is green against every one of the twelve defects PD-264…PD-275 ruled on. This file makes
 * six of those rulings falsifiable; `fal-c3b-paste-shape.spec.ts` (W5) owes the other six.
 *
 *   · **-01, PD-264** — position matching reproduces the FILTERED order. `grid.ts:463-467`:
 *     «This is the whole safety of position matching … a paste that lands a man's month on
 *     his neighbour is the failure this endpoint exists to make impossible.» The rendered
 *     order is READ OFF `GET /attendance/grid`'s response, never restated by the test.
 *   · **-02, PD-267** — `expected_change_count` is checked against the WORLD, re-read at
 *     apply, not against the stored diff. `grid.ts:575-580` names both conditions: «another
 *     supervisor edited a cell, the period closed». The `PUT` half is the one PD-260 makes
 *     invisible to `expected_version` (a `to_seconds` adjustment moves no `version`,
 *     `0301:319-326`); the signed-sheet half is PD-143/PD-244's only cell lock.
 *   · **-03, PD-268** — a diff is SPENT on a successful apply: the second apply is a 404 —
 *     the SAME status the foreign-diff probe asserts (`tenancy-probe.spec.ts:653-654`, PD-223)
 *     — and, load-bearing independently of the status, the adjustment count stays 1.
 *   · **-04, PD-266** — a mixed diff (one adjust-path cell, one create-path cell) needs BOTH
 *     `attendance.adjustment.create` AND `attendance.attendance_record.manage`, each checked
 *     on its own; `matrix.ts:1247-1263` is the segregation this defends. Needs an account
 *     holding a SUBSET of the codes — `asStaffWith()` in `support/app.ts`, added for this.
 *   · **-05, PD-270 / PD-275** — the adjustment KIND is derived per cell: a numeric cell
 *     above a device-evidenced record's own `device_seconds` is a `discretion` (BR-16, `record.ts:68-84`)
 *     under the resolved `grace_policy` ceiling, with the note mandatory; at or below it, a
 *     `correction`. The ceiling world is the legal-entity rounding + grace pair
 *     `grace-vs-discretion.spec.ts:205-226` activates (PD-275: no rule → 409, never a default).
 *   · **-06, PD-269 + PD-126/PD-140/PD-207** — the apply CREATE path (never executed by any
 *     landed spec) writes a `times_unknown`/`يدوي` record, and the response's `after` is the
 *     number the payable layer LANDED ON after rounding, never the pasted string.
 *
 * ## Goldens (CONVENTIONS §5)
 *
 * Every seconds figure is a literal this file chose; hours strings are literals too, never
 * `Hours.fromDecimalHours(<the pasted text>)` — that is the parser `apply` itself runs, and
 * routing both sides of an assertion through it would blind the assertion to a parser
 * defect (`paste-diff-applies-nothing.spec.ts`'s own «Golden numbers» reasoning). The one
 * derived-looking number, `CREATE_ROUNDED_SECONDS = 29_700`, is `nearest_quarter`'s answer to
 * 29,520 s by PD-193's symmetric rounding (`rounding.ts:58`: step 900; 29,520 / 900 = 32.8 →
 * 33 × 900) — the shipped default granularity (`rounding.ts:28-30`), pinned as a literal.
 * `'8.3'` is `hoursOf(29_700)`: 8.25 h at ONE decimal place, `ROUND_HALF_UP`
 * (`grid-support.ts:78-95`). The ceiling `'1.0000'` is `grace_policy.ts:43-46`'s shipped
 * default, verbatim.
 *
 * ## Pins
 *
 * 409 `PreviewStale` — `errors.ts:77`, PD-267. 404 for a spent diff — PD-268/PD-223. 403
 * `PermissionDenied` with `details.required` — `paste.controller.ts`'s `requirePermission`
 * (the flip-controller pattern, PD-210). 422 `DiscretionCeilingExceeded` with
 * `DiscretionCeilingExceededDetails` — `record.ts:530-541`, BR-16. 422 `ValidationFailed`
 * for a discretion with a null note — PD-270's own last clause. `times_unknown = true`,
 * `source_flag = 'يدوي'`, no times, no pair — `offline-capture.ts:280, :313-321`, PD-207;
 * `0301:104-106`'s own CHECK shape.
 *
 * ## Tenancy
 *
 * `tenancy-probe.spec.ts:600-665` already probes the apply from a second entity; the
 * preview probe is `fal-c3b-paste-shape.spec.ts`'s (-12). Nothing here re-proves either.
 *
 * `api/test/setup.ts` truncates every business table before EACH test (PD-147); every
 * `it()` rebuilds its own world.
 */

const PERIOD = '2026-04'
const D_A = 10
const D_B = 11
const D_BLANK = 12
const DATE_A = '2026-04-10'
const DATE_B = '2026-04-11'
const DATE_BLANK = '2026-04-12'

/** 8 h — the seeded «before» for the two-record cases. */
const EIGHT_H = 28_800
/** 7.5 h — the below-device correction that makes a preview stale in -02a. */
const SEVEN_AND_HALF_H = 27_000
/** `'9'` — 9 h, above an 8 h device day by exactly the shipped 1.0 h ceiling: a discretion
 *  the default ceiling ADMITS (`excess > ceiling` is the refusal, `manual-entry.service.ts`). */
const NINE_PASTED = '9'

/** -05's device day: 4 h. */
const FOUR_H = 14_400
/** -05a: 6 h pasted → 2 h excess, above the 1.0 h shipped ceiling → 422. */
const ABOVE_CEILING_PASTED = '6'
/** -05b: 4.5 h pasted → 0.5 h excess, within the ceiling → a `discretion` row. */
const WITHIN_CEILING_PASTED = '4.5'
const WITHIN_CEILING_SECONDS = 16_200
/** -05c: 3 h pasted → BELOW device_seconds → a `correction` row. */
const BELOW_DEVICE_PASTED = '3'
const BELOW_DEVICE_SECONDS = 10_800
const SHIPPED_CEILING_HOURS = '1.0000'

/** -06: `'8.2'` on a blank day. 8.2 h = 29,520 s (the guard below pins the parser). */
const CREATE_PASTED = '8.2'
const CREATE_DEVICE_SECONDS = 29_520

const NOTE = 'لصق من كشف المشرف الورقي — مطابقة يدوية'
let pasteReasonCodeId = ''

// ───────────────────────────────────────────────────────────────────── world building

function departmentOf(contract: ContractFixture): string {
  if (contract.departmentId === null) {
    throw new Error('fal-c3b-paste-money: seedContractFixture returned a NULL departmentId')
  }
  return contract.departmentId
}

/** `grace-vs-discretion.spec.ts:205-226`, verbatim in shape: the shipped rounding +
 *  grace_policy pair at legal-entity level, so BR-16's ceiling RESOLVES (PD-275). */
async function activateGraceAndRounding(): Promise<void> {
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
}

type OneContractWorld = {
  contract: ContractFixture
  departmentId: string
  recordA: AttendanceRecordFixture
  recordB: AttendanceRecordFixture | null
  reasonCodeId: string
}

/** One covered contract, a record on day A (and optionally day B), day BLANK left empty. */
async function seedOneContractWorld(options: {
  deviceSeconds: number
  withDayB: boolean
  sourceFlag?: 'يدوي'
}): Promise<OneContractWorld> {
  const contract = await seedContractFixture({ n: 1 })
  const departmentId = departmentOf(contract)
  // PD-137/R-6: cover, or PayableOutOfRosterGate withholds every payable to zero.
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  const recordA = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId,
    entryDate: DATE_A,
    deviceSeconds: options.deviceSeconds,
    payableSeconds: options.deviceSeconds,
    sourceFlag: options.sourceFlag,
    // PD-673 R8: the day carries a REAL segment of the seeded length, so R8's base — the
    // day's EFFECTIVE SEGMENT SECONDS — is the 8 h / 4 h these cases are ABOUT. Without it the
    // row is a legacy `times_unknown` totals record whose segment base is 0, and every pasted
    // number is a raise from zero: a different test, and not the one the case names.
    segmentSeconds: options.deviceSeconds,
  })
  expect(recordA.outOfRoster, 'day A must be IN roster (PD-137)').toBe(false)
  let recordB: AttendanceRecordFixture | null = null
  if (options.withDayB) {
    recordB = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId,
      entryDate: DATE_B,
      deviceSeconds: options.deviceSeconds,
      payableSeconds: options.deviceSeconds,
      sourceFlag: options.sourceFlag,
      segmentSeconds: options.deviceSeconds,
    })
    expect(recordB.outOfRoster, 'day B must be IN roster (PD-137)').toBe(false)
  }
  const reasonCodeId = pasteReasonCodeId
  return { contract, departmentId, recordA, recordB, reasonCodeId }
}

function pasteOf(world: OneContractWorld, block: string[][], anchorDay = D_A, note: string | null = null): PasteInput {
  return {
    department: world.departmentId,
    period: PERIOD,
    anchor: { employment_contract_id: world.contract.id, day: anchorDay },
    block,
    exceptions_only: false,
    reason_code_id: world.reasonCodeId,
    note,
  }
}

// ───────────────────────────────────────────────────────────────────── DB read-backs

async function countAdjustments(recordId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM attendance_adjustment WHERE attendance_record_id = $1',
    [recordId],
  )
  return Number(rows[0]?.count ?? '0')
}

async function countAllAdjustments(): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>('SELECT count(*)::text AS count FROM attendance_adjustment')
  return Number(rows[0]?.count ?? '0')
}

async function payableOf(recordId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ payable_seconds: number }>(
    'SELECT payable_seconds FROM attendance_record WHERE id = $1',
    [recordId],
  )
  const row = rows[0]
  if (!row) throw new Error(`fal-c3b-paste-money: no attendance_record ${recordId}`)
  return row.payable_seconds
}

async function adjustmentsOf(recordId: string): Promise<{ kind: string; note: string | null; to_seconds: number }[]> {
  const { rows } = await ownerPool().query<{ kind: string; note: string | null; to_seconds: number }>(
    'SELECT kind, note, to_seconds FROM attendance_adjustment WHERE attendance_record_id = $1 ORDER BY seq',
    [recordId],
  )
  return rows
}

async function countRecordsOn(contractId: string, date: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
    [contractId, date],
  )
  return Number(rows[0]?.count ?? '0')
}

// ───────────────────────────────────────────────────────────────────────── HTTP

async function previewOk(agent: Agent, body: PasteInput): Promise<PasteDiffPreview> {
  const response = await agent.post('/api/attendance/paste').send({
    ...body,
    reason_code_id: body.reason_code_id ?? pasteReasonCodeId,
    note: body.note ?? null,
  })
  expect(response.status, response.text).toBe(200)
  return response.body as PasteDiffPreview
}

function applyBodyFor(diff: PasteDiffPreview, reasonCodeId: string, note: string | null): ApplyPasteInput {
  return { reason_code_id: reasonCodeId, note, expected_change_count: diff.totals.change }
}

function expect403Naming(response: { status: number; body: unknown; text: string }, code: string): void {
  expect(response.status, response.text).toBe(403)
  const envelope = response.body as ErrorEnvelope
  expect(envelope.code).toBe('PermissionDenied')
  expect(envelope.details?.['required'], `the 403 must name ${code}`).toEqual([code])
}

// ─────────────────────────────────────────────────────────────────────── the file

describe('fal-c3b-paste-money.spec.ts — P3-FAL-C3b-01…06, the paste money path (PD-264, PD-267, PD-268, PD-266, PD-270/PD-275, PD-269)', () => {
  let app: TestApp
  let agent: Agent

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    await activateGraceAndRounding()
    pasteReasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3BM' })
    agent = (await app.asStaff()).agent
  })

  it('the pasted-text goldens are pinned against the real parser, as GUARDS, not used as its source (CONVENTIONS §5)', () => {
    expect(Hours.fromDecimalHours(NINE_PASTED).seconds).toBe(32_400)
    expect(Hours.fromDecimalHours(WITHIN_CEILING_PASTED).seconds).toBe(WITHIN_CEILING_SECONDS)
    expect(Hours.fromDecimalHours(BELOW_DEVICE_PASTED).seconds).toBe(BELOW_DEVICE_SECONDS)
    expect(Hours.fromDecimalHours(CREATE_PASTED).seconds).toBe(CREATE_DEVICE_SECONDS)
    expect(Hours.fromDecimalHours(ABOVE_CEILING_PASTED).seconds).toBe(21_600)
  })

  describe('FAL-C3b-01 (PD-264) — position matching reproduces the FILTERED order the supervisor saw', () => {
    type ThreeContractWorld = { departmentId: string; a: ContractFixture; b: ContractFixture; c: ContractFixture }

    /** Three contracts, one department. A and C each carry an adjustment on day A — the
     *  `adjusted` predicate is `exceptions_only`'s (`grid.service.ts:519`, and the ONLY
     *  legal way to make an excepted row that still carries hours, PD-137 — see
     *  `seedAttendanceAdjustmentFixture`'s header). B carries none, so the filtered grid
     *  renders A and C and drops B — the dropped row sits BETWEEN the anchor and its
     *  filtered neighbour, which is the only shape under which the filtered and unfiltered
     *  orders disagree at the second position (the kill pass found an excepted {B, C} could
     *  not observe `buildGroups(built, exceptionsOnly)` at all). */
    async function seedThreeContracts(): Promise<ThreeContractWorld> {
      const a = await seedContractFixture({ n: 1 })
      const departmentId = departmentOf(a)
      const shared = { siteId: a.siteId, departmentId, jobTitleId: a.jobTitleId }
      const b = await seedContractFixture({ n: 2, ...shared })
      const c = await seedContractFixture({ n: 3, ...shared })
      await seedRosterCoverFixture({ contractIds: [a.id, b.id, c.id], period: PERIOD, hours: 8 })
      for (const contract of [a, b, c]) {
        for (const entryDate of [DATE_A, DATE_B]) {
          const record = await seedAttendanceRecordFixture({
            employmentContractId: contract.id,
            departmentId,
            entryDate,
            deviceSeconds: EIGHT_H,
            payableSeconds: EIGHT_H,
          })
          expect(record.outOfRoster).toBe(false)
          if (contract !== b && entryDate === DATE_A) {
            await seedAttendanceAdjustmentFixture({
              attendanceRecordId: record.id,
              kind: 'correction',
              fromSeconds: EIGHT_H,
              toSeconds: EIGHT_H,
            })
          }
        }
      }
      return { departmentId, a, b, c }
    }

    /** The rendered order, READ off the grid response — group by group, row by row —
     *  never restated from a sort the test believes the server uses. */
    async function renderedOrder(departmentId: string, exceptionsOnly: boolean): Promise<string[]> {
      const response = await agent
        .get('/api/attendance/grid')
        .query({ department: departmentId, period: PERIOD, exceptions_only: String(exceptionsOnly) })
      expect(response.status, response.text).toBe(200)
      const grid = response.body as GridResponse
      return grid.groups.flatMap((group) => group.rows.map((row) => row.employment_contract_id))
    }

    it('exceptions_only: true — a two-row block anchored on the first FILTERED row names the first two FILTERED contracts (A, C), never B', async () => {
      const world = await seedThreeContracts()
      const filtered = await renderedOrder(world.departmentId, true)
      const full = await renderedOrder(world.departmentId, false)

      // Preconditions that make the case non-vacuous: the filter actually drops A, and the
      // filtered order differs from the unfiltered one at the second position.
      expect(filtered, 'the filtered grid must render exactly A and C').toHaveLength(2)
      expect(filtered).not.toContain(world.b.id)
      expect(full).toHaveLength(3)
      expect(full[0], 'A sorts first unfiltered — else the two orders would coincide and prove nothing').toBe(world.a.id)
      expect(filtered[1]).not.toBe(full[1])

      const anchorId = filtered[0]
      if (!anchorId) throw new Error('unreachable: filtered has two entries')
      const diff = await previewOk(agent, {
        department: world.departmentId,
        period: PERIOD,
        anchor: { employment_contract_id: anchorId, day: D_A },
        block: [[NINE_PASTED], [NINE_PASTED]],
        exceptions_only: true,
      })
      expect(diff.rows).toHaveLength(2)
      expect(diff.rows.map((row) => row.employment_contract_id)).toEqual([filtered[0], filtered[1]])
      // The row the defect would have produced — the second row landing on A's or the
      // unfiltered neighbour's month — is named outright so the failure reads as the bug.
      expect(diff.rows[1]?.employment_contract_id).not.toBe(full[1])
    })

    it('exceptions_only: false — the mirror: the same block anchored on the first UNFILTERED row names A and B, so the fix cannot be «always filter»', async () => {
      const world = await seedThreeContracts()
      const full = await renderedOrder(world.departmentId, false)
      expect(full).toHaveLength(3)
      const anchorId = full[0]
      if (!anchorId) throw new Error('unreachable: full has three entries')

      const diff = await previewOk(agent, {
        department: world.departmentId,
        period: PERIOD,
        anchor: { employment_contract_id: anchorId, day: D_A },
        block: [[NINE_PASTED], [NINE_PASTED]],
        exceptions_only: false,
      })
      expect(diff.rows.map((row) => row.employment_contract_id)).toEqual([full[0], full[1]])
      expect(diff.rows[0]?.employment_contract_id).toBe(world.a.id)
    })
  })

  describe('FAL-C3b-02 (PD-267) — expected_change_count is checked against the WORLD, re-read at apply', () => {
    it('(a) a PUT /attendance/{id} between preview and apply moves the day — apply is 409 PreviewStale and writes nothing', async () => {
      const world = await seedOneContractWorld({ deviceSeconds: EIGHT_H, withDayB: true })
      const diff = await previewOk(agent, pasteOf(world, [[NINE_PASTED, NINE_PASTED]], D_A, NOTE))
      expect(diff.totals.change, 'two change rows, honestly previewed').toBe(2)

      // PD-673 R8 retired the payable-target arm, so the drift this case stages between preview
      // and apply is now staged by the from-to arm. PD-260's «moves payable_seconds WITHOUT
      // moving version» no longer describes any write — a re-time moves both — but the
      // property under test is the D4 re-read catching the drift either way, and the assertions
      // below are unchanged: the day moves to 7.5 h, the apply is refused as PreviewStale, and
      // the refusal writes nothing. (The re-time is a CUT, so R8's BR-16 ceiling is not in
      // play at all; this case never needed the governed-discretion half it used to disclaim.)
      const put: AdjustRecordInput = {
        kind: 'repair',
        in_at: '07:00',
        out_at: '14:30',
        reason_code_id: world.reasonCodeId,
        note: null,
        override_id: null,
        expected_version: world.recordA.version,
      }
      const putResponse = await agent.put(`/api/attendance/${world.recordA.id}`).send(put)
      expect(putResponse.status, putResponse.text).toBe(200)
      const adjustmentsBefore = await countAllAdjustments()
      // PINNED PER RECORD, not counted globally, and stronger than the count it replaces: the
      // from-to arm's own row is named by kind AND by its payable target. The `grace` row
      // beside it is the payable layer's own zero-delta lateness forgiveness, which the old
      // payable-target arm could never produce — it left `manual_in_at` NULL, so no lateness
      // was ever computed from the day. Stating times is what brings the gate into play.
      expect(
        (await adjustmentsOf(world.recordA.id)).filter((row) => row.kind !== 'grace'),
        'the PUT wrote exactly one adjustment of its own — the from-to fold row',
      ).toEqual([{ kind: 'repair', note: null, to_seconds: SEVEN_AND_HALF_H }])

      const applyResponse = await agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send({ reason_code_id: world.reasonCodeId, note: NOTE, expected_change_count: 2 } satisfies ApplyPasteInput)
      expect(applyResponse.status, applyResponse.text).toBe(409)
      const envelope = applyResponse.body as ErrorEnvelope
      expect(envelope.code).toBe('PreviewStale')
      expect(await countAllAdjustments(), 'the stale apply must write NOTHING').toBe(adjustmentsBefore)
      expect(await payableOf(world.recordA.id)).toBe(SEVEN_AND_HALF_H)
      expect(await payableOf(world.recordB?.id ?? '')).toBe(EIGHT_H)
    })

    it('(b) a daily_sheet signed over one of the two days between preview and apply (PD-143/PD-244) — apply is 409 PreviewStale and writes nothing into the signed day', async () => {
      const world = await seedOneContractWorld({ deviceSeconds: EIGHT_H, withDayB: true })
      // PD-673 R8: a bare number on the BLANK day B is refused «أدخل الدخول والخروج», so the
      // create-path cell is a SEGMENT cell. Both permission arms are still exercised — day A
      // is an adjustment, day B is a create — which is all FAL-C3b-04 is about.
      const diff = await previewOk(agent, pasteOf(world, [[NINE_PASTED, NINE_PASTED]], D_A, NOTE))
      expect(diff.totals.change).toBe(2)

      await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.contract.siteId,
        sheetDate: DATE_B,
        status: 'supervisor_signed',
      })

      const applyResponse = await agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send({ reason_code_id: world.reasonCodeId, note: NOTE, expected_change_count: 2 } satisfies ApplyPasteInput)
      expect(applyResponse.status, applyResponse.text).toBe(409)
      expect((applyResponse.body as ErrorEnvelope).code).toBe('PreviewStale')
      expect(await countAllAdjustments()).toBe(0)
      expect(await payableOf(world.recordA.id)).toBe(EIGHT_H)
      expect(await payableOf(world.recordB?.id ?? '')).toBe(EIGHT_H)
    })
  })

  describe('FAL-C3b-03 (PD-268) — a diff is SPENT on a successful apply', () => {
    it('the second apply of the same diff_id is 404 (the foreign-diff status, PD-223) AND the adjustment count stays 1', async () => {
      const world = await seedOneContractWorld({ deviceSeconds: EIGHT_H, withDayB: false })
      const diff = await previewOk(agent, pasteOf(world, [[NINE_PASTED]], D_A, NOTE))
      expect(diff.totals.change).toBe(1)
      const body = applyBodyFor(diff, world.reasonCodeId, NOTE)

      const first = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send(body)
      expect(first.status, first.text).toBe(200)
      expect((first.body as PasteApplyResult).rows).toHaveLength(1)
      expect(await countAdjustments(world.recordA.id)).toBe(1)

      const second = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send(body)
      expect(second.status, `a spent diff reads as one that does not exist — got ${second.status} (${second.text})`).toBe(404)
      expect(second.status).not.toBe(409)
      // Load-bearing regardless of the status: no second zero-move adjustment carrying a
      // real reason code into the trail.
      expect(await countAdjustments(world.recordA.id), 'a spent diff must not write a second adjustment').toBe(1)
    })
  })

  it('BD-B13 Delta 1 (SUPERSEDED by PD-673 R8): a pasted raise on a MANUAL record is a discretion, so it needs a note', async () => {
    const world = await seedOneContractWorld({ deviceSeconds: EIGHT_H, withDayB: false, sourceFlag: 'يدوي' })
    // 8.5 h on an 8 h day: a +30 min raise, INSIDE the resolved 1 h ceiling. The old row used
    // 9.5 h, which under PD-615 was an ungoverned `correction` on this origin and is now a
    // +90 min discretion — over the ceiling, and refused for a reason the old row never gave.
    const diff = await previewOk(agent, pasteOf(world, [['8.5']], D_A, null))
    expect(diff.totals.change).toBe(1)
    expect(diff.rows[0]?.note).toBe('يتجاوز ساعات اليوم — يتطلّب تعليلًا ضمن سقف BR-16')

    // THE OLD ROW, KEPT AS ITS OWN ASSERTION. BD-B13 Delta 1 pinned «a pasted raise on a
    // manual record remains a note-free correction», which followed from PD-615/PD-270
    // reading the `آلي/مصلح/مرحّل` set as the device-evidenced ones. PD-673 R8 SUPERSEDES it:
    // a raise is a `discretion` on EVERY origin, so the paste carries BR-16's note with it —
    // and the paste reaches the same arm, so the rule cannot be a property of the screen.
    const withoutNote = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send(
      applyBodyFor(diff, world.reasonCodeId, null),
    )
    expect(
      withoutNote.status,
      'R8 — a pasted raise on a typed origin is governed as a discretion, note required',
    ).toBe(422)
    expect(withoutNote.body.code).toBe('ValidationFailed')

    // A paste binds the reason and note at PREVIEW (`PreviewStale` on a mismatch), so the
    // successful apply needs its own preview carrying the note — which is the point of R8 on
    // this screen: the note is part of the change the operator sees before applying it.
    const noted = await previewOk(agent, pasteOf(world, [['8.5']], D_A, 'ساعة تقديرية من اللصق'))
    expect(noted.totals.change).toBe(1)
    const withNote = await agent.post(`/api/attendance/paste/${noted.diff_id}/apply`).send(
      applyBodyFor(noted, world.reasonCodeId, 'ساعة تقديرية من اللصق'),
    )
    expect(withNote.status, withNote.text).toBe(200)
    const stored = await ownerPool().query<{ kind: string; to_seconds: number; note: string | null }>(
      'SELECT kind, to_seconds, note FROM attendance_adjustment WHERE attendance_record_id = $1',
      [world.recordA.id],
    )
    expect(
      stored.rows,
      'R8 — stored as a `discretion`, never as the `correction` the caller asked for',
    ).toEqual([{ kind: 'discretion', to_seconds: 30_600, note: 'ساعة تقديرية من اللصق' }])
  })

  describe('FAL-C3b-04 (PD-266) — a mixed diff needs BOTH codes, each checked on its own', () => {
    /** Day A has a record (the adjust path); day B is blank (the create path). The diff is
     *  minted by the fully-permitted agent (preview needs `manage`, PD-210) and applied by a
     *  subset account in the same entity — the diff store is keyed by entity, not by actor. */
    async function mintMixedDiff(): Promise<{ world: OneContractWorld; diff: PasteDiffPreview }> {
      const world = await seedOneContractWorld({ deviceSeconds: EIGHT_H, withDayB: false })
      const diff = await previewOk(agent, pasteOf(world, [[NINE_PASTED, '08:00-17:00']], D_A, NOTE))
      expect(diff.totals.change).toBe(2)
      const byDay = new Map(diff.rows.map((row) => [row.day, row]))
      expect(byDay.get(D_A)?.record_id, 'day A is the adjust-path cell').toBe(world.recordA.id)
      expect(byDay.get(D_B)?.record_id, 'day B is the create-path cell').toBeNull()
      return { world, diff }
    }

    it('adjustment.create WITHOUT attendance_record.manage → 403 naming manage; nothing written', async () => {
      const { world, diff } = await mintMixedDiff()
      const subset = await app.asStaffWith(['attendance.attendance_record.read', 'attendance.adjustment.create'])
      const response = await subset.agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBodyFor(diff, world.reasonCodeId, NOTE))
      expect403Naming(response, 'attendance.attendance_record.manage')
      expect(await countAdjustments(world.recordA.id)).toBe(0)
      expect(await countRecordsOn(world.contract.id, DATE_B)).toBe(0)
    })

    it('attendance_record.manage WITHOUT adjustment.create → 403 naming adjustment.create; nothing written', async () => {
      const { world, diff } = await mintMixedDiff()
      const subset = await app.asStaffWith(['attendance.attendance_record.read', 'attendance.attendance_record.manage'])
      const response = await subset.agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBodyFor(diff, world.reasonCodeId, NOTE))
      expect403Naming(response, 'attendance.adjustment.create')
      expect(await countAdjustments(world.recordA.id)).toBe(0)
      expect(await countRecordsOn(world.contract.id, DATE_B)).toBe(0)
    })

    it('CONTROL — the subset helper is real: BOTH codes (and read) on a subset account applies the mixed diff', async () => {
      const { world, diff } = await mintMixedDiff()
      const both = await app.asStaffWith([
        'attendance.attendance_record.read',
        'attendance.attendance_record.manage',
        'attendance.adjustment.create',
      ])
      const response = await both.agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBodyFor(diff, world.reasonCodeId, NOTE))
      expect(response.status, response.text).toBe(200)
      expect((response.body as PasteApplyResult).rows).toHaveLength(2)
    })
  })

  describe('FAL-C3b-05 (PD-270, PD-275) — a pasted cell above device_seconds is a DISCRETION under the resolved ceiling', () => {
    it('(a) above the ceiling, with a note → 422 DiscretionCeilingExceeded naming ceiling_rule_id and the 1.0000 h default; no adjustment, payable untouched', async () => {
      const world = await seedOneContractWorld({ deviceSeconds: FOUR_H, withDayB: false })
      const diff = await previewOk(agent, pasteOf(world, [[ABOVE_CEILING_PASTED]], D_A, NOTE))
      expect(diff.totals.change).toBe(1)

      const response = await agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBodyFor(diff, world.reasonCodeId, NOTE))
      expect(response.status, response.text).toBe(422)
      const envelope = response.body as ErrorEnvelope
      expect(envelope.code).toBe('DiscretionCeilingExceeded')
      expect(typeof envelope.details?.['ceiling_rule_id'], 'the 422 names the rule that produced the ceiling').toBe('string')
      expect(envelope.details?.['discretion_ceiling_hours']).toBe(SHIPPED_CEILING_HOURS)
      expect(envelope.details?.['kind']).toBe('discretion')
      expect(await countAdjustments(world.recordA.id)).toBe(0)
      expect(await payableOf(world.recordA.id)).toBe(FOUR_H)
    })

    it('(b) within the ceiling, with a note → the adjustment lands as kind = discretion carrying the note', async () => {
      const world = await seedOneContractWorld({ deviceSeconds: FOUR_H, withDayB: false })
      const diff = await previewOk(agent, pasteOf(world, [[WITHIN_CEILING_PASTED]], D_A, NOTE))
      expect(diff.totals.change).toBe(1)

      const response = await agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBodyFor(diff, world.reasonCodeId, NOTE))
      expect(response.status, response.text).toBe(200)
      const adjustments = await adjustmentsOf(world.recordA.id)
      expect(adjustments).toHaveLength(1)
      expect(adjustments[0]?.kind).toBe('discretion')
      expect(adjustments[0]?.note).toBe(NOTE)
      expect(adjustments[0]?.to_seconds).toBe(WITHIN_CEILING_SECONDS)
      expect(await payableOf(world.recordA.id)).toBe(WITHIN_CEILING_SECONDS)
    })

    it('(c) BELOW the day\'s effective segment seconds → kind = approved_reduction (R8; PD-615/PD-270 called it a correction)', async () => {
      const world = await seedOneContractWorld({ deviceSeconds: FOUR_H, withDayB: false })
      const diff = await previewOk(agent, pasteOf(world, [[BELOW_DEVICE_PASTED]]))
      expect(diff.totals.change).toBe(1)

      const response = await agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBodyFor(diff, world.reasonCodeId, null))
      expect(response.status, response.text).toBe(200)
      const adjustments = await adjustmentsOf(world.recordA.id)
      expect(adjustments).toHaveLength(1)
      // R8: the base is the day's EFFECTIVE SEGMENT SECONDS and a number below it is a
      // reduction somebody approved — not a `correction`, which PD-615 made of it.
      expect(adjustments[0]?.kind).toBe('approved_reduction')
      expect(await payableOf(world.recordA.id)).toBe(BELOW_DEVICE_SECONDS)
    })

    it('(d) a discretion-producing paste with note: null → 422 ValidationFailed naming the row, BEFORE any write', async () => {
      const world = await seedOneContractWorld({ deviceSeconds: FOUR_H, withDayB: false })
      const diff = await previewOk(agent, pasteOf(world, [[WITHIN_CEILING_PASTED]]))
      expect(diff.totals.change).toBe(1)

      const response = await agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBodyFor(diff, world.reasonCodeId, null))
      expect(response.status, response.text).toBe(422)
      const envelope = response.body as ErrorEnvelope
      expect(envelope.code).toBe('ValidationFailed')
      expect(envelope.details?.['rows']).toEqual([{ employment_contract_id: world.contract.id, date: DATE_A }])
      expect(await countAdjustments(world.recordA.id)).toBe(0)
      expect(await payableOf(world.recordA.id)).toBe(FOUR_H)
    })
  })

  describe('FAL-C3b-06 (PD-269; PD-126/PD-140/PD-207) — the apply CREATE path writes a times_unknown / يدوي record and reports the LANDED number', () => {
    it("a SEGMENT cell on a blank day: created: true, before: null, after = the LANDED number — and the record carries the clocks it was given", async () => {
      const world = await seedOneContractWorld({ deviceSeconds: EIGHT_H, withDayB: false })
      expect(await countRecordsOn(world.contract.id, DATE_BLANK)).toBe(0)
      // PD-673 R8: a bare number no longer creates anything on a blank day (the refusal is
      // its own case below), so the CREATE path is a SEGMENT cell — which is the only form
      // that can say WHEN, and the one §14 gives the grid.
      const diff = await previewOk(agent, pasteOf(world, [['08:00-17:00']], D_BLANK))
      expect(diff.totals.change).toBe(1)
      expect(diff.rows[0]?.record_id, 'a blank day carries no record before the apply').toBeNull()

      const response = await agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBodyFor(diff, world.reasonCodeId, null))
      expect(response.status, response.text).toBe(200)
      const applied = response.body as PasteApplyResult
      expect(applied.rows).toHaveLength(1)
      const row = applied.rows[0]
      if (!row) throw new Error('unreachable')
      expect(row.created).toBe(true)
      expect(row.before).toBeNull()
      // 9 h of clocks, rounded to the nearest quarter by the payable layer — the WRITTEN
      // number, never the pasted string.
      expect(row.after, 'the WRITTEN number, not the pasted cell').toBe('9')

      const { rows } = await ownerPool().query<{
        payable_seconds: number
        device_seconds: number
        times_unknown: boolean
        source_flag: string
        punch_pair_id: string | null
        suggested_seconds: number | null
      }>(
        `SELECT payable_seconds, device_seconds, times_unknown, source_flag,
                punch_pair_id, suggested_seconds
           FROM attendance_record WHERE id = $1`,
        [row.record_id],
      )
      const created = rows[0]
      expect(created, 'the apply must have created the record it reports').toBeDefined()
      if (!created) return
      // THE R8 CONVERGENCE: a day written with clocks is NOT a `times_unknown` totals row.
      // PD-207's `times_unknown = true` is the shape this case used to pin and is exactly
      // what R8 removes — a pasted cell that carries times produces a day that has them.
      expect(created.device_seconds).toBe(32_400)
      expect(created.times_unknown).toBe(false)
      expect(created.source_flag).toBe('يدوي')
      expect(created.suggested_seconds).toBeNull()
      expect(await countRecordsOn(world.contract.id, DATE_BLANK)).toBe(1)

      // The cells the preview offered are the segments it parsed, not a re-read of the raw.
      const { rows: pairs } = await ownerPool().query<{ in_at: Date; out_at: Date; origin: string }>(
        `SELECT in_at, out_at, origin FROM punch_pair
          WHERE employment_contract_id = $1 AND entry_date = $2::date AND superseded_by_pair_id IS NULL`,
        [world.contract.id, DATE_BLANK],
      )
      expect(pairs, 'the pasted day lands as a typed segment, not a totals row').toHaveLength(1)
      expect(pairs[0]?.origin).toBe('supervisor_typed')
    })

    it('PD-673 R8: a BARE NUMBER on a blank day is REFUSED «أدخل الدخول والخروج» and writes nothing', async () => {
      const world = await seedOneContractWorld({ deviceSeconds: EIGHT_H, withDayB: false })
      const diff = await previewOk(agent, pasteOf(world, [[CREATE_PASTED]], D_BLANK))
      // Not `invalid` by accident of a bad string: a number is a well-formed value that is
      // simply not a TIME, and the note says which one the grid wanted.
      expect(diff.totals.change).toBe(0)
      expect(diff.totals.invalid).toBe(1)
      expect(diff.rows[0]?.status).toBe('invalid')
      expect(diff.rows[0]?.note).toBe('أدخل الدخول والخروج — الرقم وحده لا يكفي ليوم بلا سجل')
      expect(diff.rows[0]?.parsed_in_at).toBeNull()
      expect(diff.rows[0]?.parsed_out_at).toBeNull()

      // NOTHING is written: the cell is `invalid`, not `change`, so apply has no row to
      // spend and answers 200 with an empty result set rather than inventing one.
      const response = await agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBodyFor(diff, world.reasonCodeId, null))
      expect(response.status, response.text).toBe(200)
      expect((response.body as PasteApplyResult).rows).toHaveLength(0)
      expect(await countRecordsOn(world.contract.id, DATE_BLANK)).toBe(0)
    })
  })
})
