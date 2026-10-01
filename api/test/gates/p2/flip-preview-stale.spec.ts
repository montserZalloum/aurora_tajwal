import {
  DOMAIN_ERROR_CODES,
  type ErrorEnvelope,
  type FlipPreviewInput,
  type FlipPreviewReport,
} from '@tajwal/contracts'
import type { Agent, Response } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { today } from '../../../src/platform/time.js'
import { pruneExpiredFlipPreviews } from '../../../src/operations/rostering/flip/preview-cleanup.js'
import {
  applyPublicHolidays,
  dateOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedHolidayFixture,
  seedPatternDays,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { appRolePool, ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate — gate.md §2, row `gates/p2/flip-preview-stale.spec.ts`:
 *
 * > a preview whose inputs hash changed (a new holiday inserted after the preview) is
 * > rejected on confirm with 409 `StalePreview`
 *
 * **The refusal is spelled `PreviewStale`.** `packages/contracts/src/errors.ts` says so
 * where it defines the phase-2 block, and says why: phase 1 already minted that code for
 * exactly this shape of refusal (the mobilization batch, case A6), `DomainError`'s
 * constructor takes a `DomainErrorCode`, and a second spelling can only be thrown by
 * casting — which is how two modules come to spell one refusal two ways. gate.md writes
 * «StalePreview»; one spelling of one refusal is worth more than matching a document's
 * word order, so every assertion below is on `DOMAIN_ERROR_CODES.PreviewStale`.
 *
 * ## Why a flip preview goes stale in THIS corpus
 *
 * Not as an exotic race. The customer had not delivered the annual holiday calendar —
 * «أنا ما حدّدت العطل بالسنة» (third meeting §9) — which is why `seedHolidayFixture`
 * tags its calendar `unconfirmed` by default and why `HOLIDAYS_2026` is short of the
 * block the workbook actually marks. Holidays land on months that were planned weeks
 * earlier, and «قلب الروستر» is decided on R-6, a tablet screen that stays open while
 * people argue about the date. A day becoming `public_holiday` under an open preview is
 * the ordinary Tuesday here, and it moves both numbers the preview showed: المطلوب loses
 * that day's seconds and `roster_hours` keeps them (PRD-INV-22).
 *
 * The rule the hash enforces is phase 1's, restated for a roster: **applying something
 * other than what was previewed is worse than failing.** The operator approved a
 * picture — a cut-over moment, a transition day, a Δ per month — and a confirm that
 * quietly applies a different one produces a number that is stable, plausible and wrong,
 * which nobody investigates.
 *
 * ## What is asserted, and what keeps each assertion honest
 *
 *   1. A holiday inserted after the preview ⇒ confirm is `409 PreviewStale`, and
 *      `details` names BOTH hashes — the one the preview carried and the one the world
 *      has now. A refusal that does not say what moved sends the operator back to a
 *      screen that looks identical.
 *   2. Nothing is written. The footprint is snapshotted BEFORE the preview, so the same
 *      assertion covers the preview («nothing is written», spec §4) and the refusal.
 *   3. The UNCHANGED path confirms. This is the control for 1 and 6: without it, a
 *      confirm that 409s at everything — or one that 409s the moment any holiday exists —
 *      passes this file.
 *   4. An unknown `preview_id` is 404, and another actor's preview cannot be confirmed. A
 *      preview is a promise to the person who took it. Both tests confirm a REAL preview
 *      in the same body, because a 404 is what an absent route answers too.
 *   5. `expires_at` is present and 30 minutes out (spec §4). The retention witness
 *      ages stored rows as the owner, then proves the maintenance sweep preserves
 *      the grace period and a consumed preview tied to a confirmed flip.
 *   6. A SECOND, independent staleness source: the assignment segment under the preview
 *      is shortened. The month's «before» figures were computed over a segment that ran
 *      to the end of the month and now stops on the 24th, so the picture moved even
 *      though no holiday did — a hash covering only the holiday calendar passes this
 *      test wrongly, which is the point of writing it.
 *
 * Every perturbation asserts that it actually perturbed something (the day kinds really
 * flipped; the segment really is shorter) before the confirm is attempted. A "the world
 * moved" test whose world did not move is a test of nothing.
 *
 * The flip is scoped to ONE contract and the transition rule is passed explicitly rather
 * than resolved: `split_at_handover` into the evening shift is the documented
 * edge-handover case (18:00 on the edge of 18:00–06:00 ⇒ whole transfer, spec §2.1), and
 * `transition-rules.spec.ts` owns the rules themselves. Nothing in this file asserts an
 * hours total, so no golden number from the corpus is at stake; the day shapes exist only
 * to give the preview something real to compute over.
 *
 * Red until P2-T10: `POST /flips?preview=true` and `POST /flips` do not exist and the
 * router answers 404 to both.
 *
 * Anchors: gate.md §2; spec §2.3, §2.6, §4; `packages/contracts/src/rostering/flip.ts`;
 * migration 0200 (`flip_event.preview_inputs_hash`), 0201; PD-40.
 */

/** Spec §4: «`preview_id` valid for 30 min». The only duration this file asserts. */
const PREVIEW_TTL_MS = 30 * 60 * 1000

/**
 * Both patterns run the fixture's twelve-hour shifts — `SH-D12` morning 06:00–18:00 @
 * 12:00 outgoing, `SH-N12` evening 18:00–06:00 @ 18:00 incoming.
 */
const SHIFT_HOURS = 12

/** The flip is forward-only from the edit day (spec §2.3), so the month is derived, never typed. */
const PERIOD = periodAfter(today())

/** Any day inside that month; nothing in this row depends on which. */
const EFFECTIVE_FROM = dateOf(PERIOD, 8)

/**
 * The day the calendar gains after the preview is taken. After the effective date, so it
 * lands on the INCOMING pattern's side of the month — and the outgoing pattern is
 * regenerated too, because the month is a walk over both.
 */
const HOLIDAY_DATE = dateOf(PERIOD, 20)

/**
 * Where the segment is cut in the second staleness case. Strictly AFTER the effective
 * date on purpose: the segment still covers the flip, so the flip is still applicable and
 * the only honest refusal left is staleness.
 */
const SEGMENT_CLOSED_AT = dateOf(PERIOD, 24)

const FLIP_REASON = 'قلب روستر — نقل العامل من الوردية الصباحية إلى المسائية'

/** `yyyy-MM-dd` → the month after the one it falls in, as `yyyy-MM`. */
function periodAfter(date: string): string {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`
}

type World = {
  agent: Agent
  contractId: string
  assignmentId: string
  outgoingPatternId: string
  incomingPatternId: string
  outgoingDays: readonly DaySpec[]
  incomingDays: readonly DaySpec[]
}

let app: TestApp

/**
 * One contract, one open-ended segment on the morning pattern, one evening pattern to
 * flip onto. Built in `beforeEach` because truncation is per TEST.
 */
async function buildWorld(): Promise<World> {
  const contract = await seedContractFixture()
  const shifts = await seedShiftTypesFixture()

  const outgoing = await seedPatternFixture({
    n: 1,
    code: 'A1',
    nameAr: 'صباحي',
    siteId: contract.siteId,
    departmentId: contract.departmentId,
    days: weekdayMonth(PERIOD, { hours: SHIFT_HOURS, shiftTypeId: shifts.morningId }),
  })
  const incoming = await seedPatternFixture({
    n: 2,
    code: 'A2',
    nameAr: 'مسائي',
    siteId: contract.siteId,
    departmentId: contract.departmentId,
    days: weekdayMonth(PERIOD, { hours: SHIFT_HOURS, shiftTypeId: shifts.eveningId }),
  })
  const assignment = await seedAssignmentFixture({
    employmentContractId: contract.id,
    rosterPatternId: outgoing.id,
  })

  const { agent } = await app.asStaff()

  return {
    agent,
    contractId: contract.id,
    assignmentId: assignment.id,
    outgoingPatternId: outgoing.id,
    incomingPatternId: incoming.id,
    outgoingDays: outgoing.days,
    incomingDays: incoming.days,
  }
}

function previewBody(world: World): FlipPreviewInput {
  return {
    scope_kind: 'contract',
    scope_ref: world.contractId,
    effective_from: EFFECTIVE_FROM,
    new_pattern_id: world.incomingPatternId,
    transition_day_rule: 'split_at_handover',
    reason: FLIP_REASON,
    compensation_allowance_rule_id: null,
  }
}

/** `POST /flips?preview=true` — writes nothing and returns the report R-6 draws. */
async function takePreview(world: World, agent: Agent = world.agent): Promise<FlipPreviewReport> {
  const response = await agent.post('/api/flips?preview=true').send(previewBody(world))
  expect(response.status, response.text).toBeLessThan(300)
  const report = response.body as FlipPreviewReport
  expect(report.preview_id, 'a preview with no id cannot be confirmed at all').toBeTruthy()
  expect(typeof report.inputs_hash, 'the hash confirm compares against (spec §4)').toBe('string')
  expect(report.scope_name_ar).toBe('عامل 01')
  expect(report.new_pattern_name_ar).toBe('مسائي')
  expect(report.transition_days[0]).toMatchObject({
      outgoing_pattern_name_ar: 'صباحي',
      incoming_pattern_name_ar: 'مسائي',
    })
  return report
}

/** `POST /flips` — the confirm. Its body is the preview's id and the reason, nothing else. */
function confirmFlip(agent: Agent, previewId: string): Promise<Response> {
  return agent.post('/api/flips').send({ preview_id: previewId, reason: FLIP_REASON })
}

function envelopeOf(response: Response): ErrorEnvelope {
  return response.body as ErrorEnvelope
}

async function countOf(sql: string, params: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...params])
  return Number(rows[0]?.count ?? '0')
}

type SegmentRow = {
  id: string
  roster_pattern_id: string
  valid_from: string
  valid_to: string | null
  flip_event_id: string | null
}

/**
 * Everything a confirm writes, for one contract: the event, the transition day, the
 * segments and the projection rows. Compared whole, because "no flip event" on its own
 * would miss a confirm that closed a segment and then failed.
 */
type FlipFootprint = {
  flipEvents: number
  overrides: number
  projections: number
  segments: SegmentRow[]
}

async function flipFootprint(contractId: string): Promise<FlipFootprint> {
  const { rows: segments } = await ownerPool().query<SegmentRow>(
    `SELECT id, roster_pattern_id, valid_from::text AS valid_from, valid_to::text AS valid_to,
            flip_event_id
       FROM pattern_assignment
      WHERE employment_contract_id = $1
      ORDER BY valid_from, id`,
    [contractId],
  )
  return {
    flipEvents: await countOf('SELECT count(*)::text AS count FROM flip_event'),
    overrides: await countOf(
      'SELECT count(*)::text AS count FROM transition_day_override WHERE employment_contract_id = $1',
      [contractId],
    ),
    projections: await countOf(
      'SELECT count(*)::text AS count FROM rostering_projection WHERE employment_contract_id = $1',
      [contractId],
    ),
    segments,
  }
}

/**
 * The floor. A `toEqual(before)` between two snapshots of a world nobody built proves
 * nothing, so the world the refusal is measured against is named here first.
 */
function expectUntouchedWorld(footprint: FlipFootprint, world: World): void {
  expect(footprint.flipEvents, 'no flip has happened yet').toBe(0)
  expect(footprint.overrides, 'and no transition day has been written').toBe(0)
  expect(footprint.projections, 'and no projection row has been materialised').toBe(0)
  expect(footprint.segments, 'exactly one segment').toHaveLength(1)
  expect(footprint.segments[0]?.id).toBe(world.assignmentId)
  expect(footprint.segments[0]?.roster_pattern_id, 'on the outgoing pattern').toBe(
    world.outgoingPatternId,
  )
  expect(footprint.segments[0]?.valid_to, 'open-ended, which is the normal case').toBeNull()
  expect(footprint.segments[0]?.flip_event_id, 'and it came from no flip').toBeNull()
}

/**
 * The world moves the way spec §2.6 says a holiday moves it: the calendar gains a day and
 * the affected patterns' DAY KINDS are regenerated, «never their seconds». Both patterns
 * are regenerated because the month is a walk over both — the outgoing one up to the
 * effective date, the incoming one after it.
 */
async function insertHolidayAfterThePreview(world: World): Promise<void> {
  await seedHolidayFixture({
    dates: [HOLIDAY_DATE],
    nameAr: 'عطلة رسمية أُعلنت بعد أخذ المعاينة',
  })
  await seedPatternDays(
    world.outgoingPatternId,
    applyPublicHolidays(world.outgoingDays, [HOLIDAY_DATE]),
  )
  await seedPatternDays(
    world.incomingPatternId,
    applyPublicHolidays(world.incomingDays, [HOLIDAY_DATE]),
  )

  const converted = await countOf(
    `SELECT count(*)::text AS count
       FROM pattern_day
      WHERE date = $1::date
        AND day_kind = 'public_holiday'
        AND roster_pattern_id = ANY($2::text[])`,
    [HOLIDAY_DATE, [world.outgoingPatternId, world.incomingPatternId]],
  )
  expect(converted, 'the perturbation has to be real: both patterns now call that day a holiday').toBe(2)
}

/**
 * The second, independent move: the segment the preview walked is shortened. Written
 * straight to the row rather than through `POST /assignments/{id}/close`, because this
 * row is about the flip's hash and not about the close endpoint — the segment ends up in
 * the state that endpoint would leave it in either way.
 */
async function closeTheSegmentUnderneath(world: World): Promise<void> {
  await ownerPool().query('UPDATE pattern_assignment SET valid_to = $2::date WHERE id = $1', [
    world.assignmentId,
    SEGMENT_CLOSED_AT,
  ])
  const { rows } = await ownerPool().query<{ valid_to: string | null }>(
    'SELECT valid_to::text AS valid_to FROM pattern_assignment WHERE id = $1',
    [world.assignmentId],
  )
  expect(rows[0]?.valid_to, 'the segment really is shorter than the preview believed').toBe(
    SEGMENT_CLOSED_AT,
  )
}

/** The one refusal this file is named for, asserted the same way wherever it is expected. */
function expectPreviewStale(refusal: Response, preview: FlipPreviewReport): void {
  expect(refusal.status, refusal.text).toBe(409)

  const envelope = envelopeOf(refusal)
  expect(envelope.code, 'the phase-1 spelling, not gate.md’s «StalePreview» (PD-40)').toBe(
    DOMAIN_ERROR_CODES.PreviewStale,
  )

  // What moved, in the refusal itself. R-6 has to tell somebody why the button they were
  // looking at stopped working, and «تعارض في الحالة» over an unchanged screen does not.
  const details = envelope.details ?? {}
  expect(details.preview_id, 'the refusal names the preview it refused').toBe(preview.preview_id)
  expect(details.preview_inputs_hash, 'the hash the operator’s picture was computed from').toBe(
    preview.inputs_hash,
  )
  expect(typeof details.current_inputs_hash, 'and the hash the world has now').toBe('string')
  expect(
    details.current_inputs_hash,
    'a "stale" refusal whose two hashes are equal is refusing for some other reason',
  ).not.toBe(preview.inputs_hash)
  const formattedEffectiveFrom = EFFECTIVE_FROM.split('-').toReversed().join('/')
  expect(envelope.message_ar).toContain(formattedEffectiveFrom)
  expect(envelope.message_ar).not.toContain(EFFECTIVE_FROM)
}

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app.close()
})

describe('gate p2 · expired preview retention', () => {
  it('prunes only unconsumed previews older than expiry plus one day', async () => {
    const world = await buildWorld()
    const old = await takePreview(world)
    const grace = await takePreview(world)
    const confirmed = await takePreview(world)
    const fresh = await takePreview(world)
    expect((await confirmFlip(world.agent, confirmed.preview_id)).status).toBe(201)

    await ownerPool().query(
      `UPDATE flip_preview SET computed_at = now() - interval '5 days', expires_at = now() - interval '4 days'
       WHERE id IN ($1, $2)`,
      [old.preview_id, confirmed.preview_id],
    )
    await ownerPool().query(
      `UPDATE flip_preview SET computed_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'
       WHERE id = $1`,
      [grace.preview_id],
    )

    const pool = appRolePool()
    try {
      await expect(pool.query('DELETE FROM flip_preview WHERE id = $1', [old.preview_id]))
        .rejects.toMatchObject({ code: '42501' })
    } finally {
      await pool.end()
    }
    expect(await pruneExpiredFlipPreviews()).toBe(1)
    const { rows: remaining } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM flip_preview WHERE id = ANY($1) ORDER BY id',
      [[old.preview_id, grace.preview_id, confirmed.preview_id, fresh.preview_id]],
    )
    expect(remaining.map((row) => row.id).toSorted()).toEqual(
      [grace.preview_id, confirmed.preview_id, fresh.preview_id].toSorted(),
    )
  })
})

describe('gate p2 · a holiday inserted after the preview makes the confirm 409 PreviewStale', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('refuses the confirm and names both hashes', async () => {
    const preview = await takePreview(world)
    await insertHolidayAfterThePreview(world)

    expectPreviewStale(await confirmFlip(world.agent, preview.preview_id), preview)
  })

  it('writes nothing — no event, no transition day, no segment moved, no projection row', async () => {
    // Snapshotted BEFORE the preview, so this covers spec §4's «nothing is written» for
    // the preview as well as for the refused confirm.
    const before = await flipFootprint(world.contractId)
    expectUntouchedWorld(before, world)

    const preview = await takePreview(world)
    await insertHolidayAfterThePreview(world)
    const refusal = await confirmFlip(world.agent, preview.preview_id)
    expect(refusal.status, refusal.text).toBe(409)

    // The operator approved a picture. Applying something other than that picture is
    // worse than failing — so a refused confirm leaves the roster exactly as it stood.
    expect(
      await flipFootprint(world.contractId),
      'a refused confirm applies nothing at all, not even the half of it that would have worked',
    ).toEqual(before)
  })

  it('confirms a preview taken AFTER the holiday — the refusal was staleness, not the holiday', async () => {
    // Without this, an implementation that 409s whenever a holiday exists inside the
    // affected month passes the two tests above.
    await insertHolidayAfterThePreview(world)

    const preview = await takePreview(world)
    const confirmed = await confirmFlip(world.agent, preview.preview_id)

    expect(confirmed.status, confirmed.text).toBeLessThan(300)
    expect(
      await countOf('SELECT count(*)::text AS count FROM flip_event WHERE scope_ref = $1', [
        world.contractId,
      ]),
      'the flip goes through once the picture and the world agree',
    ).toBe(1)
  })
})

describe('gate p2 · the assignment under the preview moved — a second, independent staleness source', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('refuses the confirm with the same 409 PreviewStale', async () => {
    const preview = await takePreview(world)

    // The segment still covers the effective date, so the flip is still perfectly
    // applicable — what changed is the month the preview reported on. A hash built from
    // the holiday calendar alone would let this confirm through and apply a flip whose
    // Δالمطلوب for the month nobody ever saw.
    await closeTheSegmentUnderneath(world)

    expectPreviewStale(await confirmFlip(world.agent, preview.preview_id), preview)
  })

  it('writes nothing, and a preview taken after the close confirms', async () => {
    const preview = await takePreview(world)
    await closeTheSegmentUnderneath(world)
    const afterTheMove = await flipFootprint(world.contractId)

    const refusal = await confirmFlip(world.agent, preview.preview_id)
    expect(refusal.status, refusal.text).toBe(409)
    expect(
      await flipFootprint(world.contractId),
      'the refused confirm neither closed a segment nor opened one',
    ).toEqual(afterTheMove)

    const fresh = await takePreview(world)
    expect(
      fresh.inputs_hash,
      'a preview of the moved world hashes differently from one of the world before it',
    ).not.toBe(preview.inputs_hash)
    const confirmed = await confirmFlip(world.agent, fresh.preview_id)
    expect(confirmed.status, confirmed.text).toBeLessThan(300)
  })
})

describe('gate p2 · the unchanged path — a preview of a world that stood still confirms', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('confirms, closes the outgoing segment at the effective date and opens the incoming one', async () => {
    const preview = await takePreview(world)
    const confirmed = await confirmFlip(world.agent, preview.preview_id)

    expect(confirmed.status, confirmed.text).toBeLessThan(300)

    // «Succeeds» has to mean the flip HAPPENED, not that a 2xx came back: the event
    // stores the hash it was confirmed against (migration 0200), and the segments are the
    // flip's whole visible effect (spec §2.3).
    const { rows: events } = await ownerPool().query<{
      id: string
      preview_inputs_hash: string
      effective_from: string
    }>(
      `SELECT id, preview_inputs_hash, effective_from::text AS effective_from
         FROM flip_event WHERE scope_ref = $1`,
      [world.contractId],
    )
    expect(events, 'exactly one flip event').toHaveLength(1)
    expect(
      events[0]?.preview_inputs_hash,
      'the event records the hash of the picture the actor confirmed, not a fresh one',
    ).toBe(preview.inputs_hash)
    expect(events[0]?.effective_from).toBe(EFFECTIVE_FROM)

    const { rows: segments } = await ownerPool().query<SegmentRow>(
      `SELECT id, roster_pattern_id, valid_from::text AS valid_from, valid_to::text AS valid_to,
              flip_event_id
         FROM pattern_assignment
        WHERE employment_contract_id = $1
        ORDER BY valid_from, id`,
      [world.contractId],
    )
    expect(segments, 'the outgoing segment is closed and the incoming one opened').toHaveLength(2)
    expect(segments[0]?.roster_pattern_id).toBe(world.outgoingPatternId)
    expect(
      segments[0]?.valid_to,
      'closed at the effective date EXCLUSIVE — half-open, like every dated row here',
    ).toBe(EFFECTIVE_FROM)
    expect(segments[1]?.roster_pattern_id).toBe(world.incomingPatternId)
    expect(segments[1]?.valid_from).toBe(EFFECTIVE_FROM)
    expect(segments[1]?.valid_to, 'and open-ended, until somebody flips him again').toBeNull()
    expect(segments[1]?.flip_event_id, 'the new segment points back at the flip').toBe(
      events[0]?.id,
    )

    expect(
      await countOf(
        'SELECT count(*)::text AS count FROM transition_day_override WHERE employment_contract_id = $1',
        [world.contractId],
      ),
      'one transition day, written by the confirm and by nothing else',
    ).toBe(1)
  })

  it('carries expires_at, in the future, 30 minutes out (spec §4)', async () => {
    // The app runs in this process, so its clock is this one: the stamp cannot have been
    // taken before the request left or after the response arrived, and the bound needs no
    // fudge factor beyond a second of granularity if the service stamps whole seconds.
    const takenAt = Date.now()
    const preview = await takePreview(world)
    const answeredAt = Date.now()

    const expiresAt = Date.parse(preview.expires_at)
    expect(Number.isFinite(expiresAt), `expires_at is a parseable instant: ${preview.expires_at}`).toBe(
      true,
    )
    expect(expiresAt, 'a preview that has already expired cannot be confirmed by anybody').toBeGreaterThan(
      answeredAt,
    )
    expect(
      expiresAt,
      'stamped no earlier than 30 minutes from when the request left this process',
    ).toBeGreaterThanOrEqual(takenAt + PREVIEW_TTL_MS - 1000)
    expect(
      expiresAt,
      'and no later than 30 minutes from when the response arrived — 30 min, not 30 h',
    ).toBeLessThanOrEqual(answeredAt + PREVIEW_TTL_MS)
  })
})

describe('gate p2 · a preview is a promise to the person who took it', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('answers 404 for a preview id that never existed', async () => {
    const refusal = await confirmFlip(world.agent, 'FPRV00000000000000000000ZZ')

    expect(refusal.status, refusal.text).toBe(404)
    expect(
      await countOf('SELECT count(*)::text AS count FROM flip_event'),
      'a confirm of nothing flips nothing',
    ).toBe(0)

    // A missing route answers 404 too, so on its own the assertion above is green today
    // and worth nothing. This is what makes it mean «that id, specifically».
    const preview = await takePreview(world)
    const confirmed = await confirmFlip(world.agent, preview.preview_id)
    expect(confirmed.status, confirmed.text).toBeLessThan(300)
  })

  it('refuses another actor’s confirm of a preview he did not take', async () => {
    const owner = world.agent
    const { agent: somebodyElse } = await app.asStaff()

    const preview = await takePreview(world, owner)
    const refusal = await confirmFlip(somebodyElse, preview.preview_id)

    // 403 or 404 — either is defensible (naming a preview he may not see is itself a
    // disclosure), and this row does not legislate between them. What it refuses is a
    // 2xx: a preview is a promise to the person who took it, and a second actor
    // confirming it applies a picture that was never on HIS screen.
    expect(
      [403, 404],
      `${refusal.status}: another actor’s confirm must be refused, not applied — ${refusal.text}`,
    ).toContain(refusal.status)
    expect(
      await countOf('SELECT count(*)::text AS count FROM flip_event'),
      'and it writes nothing on its way out',
    ).toBe(0)

    // The refusal is about the actor, not about the preview: the man who took it can
    // still confirm it. A refusal that consumed or poisoned the preview would send him
    // back to R-6 to re-preview a world nothing had changed in.
    const confirmed = await confirmFlip(owner, preview.preview_id)
    expect(confirmed.status, confirmed.text).toBeLessThan(300)
  })
})
