import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  dayOf,
  postDeviceImport,
  postManualSegments,
  queueItemsForPerson,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
  type InoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { suggestedSegmentsForDate } from '../../../src/operations/attendance/grid/suggested-segments.js'

/**
 * `gates/inout/roster-suggestion-accepted.spec.ts` — WS-E5 (a) and (c): the SEGMENT arm's
 * `roster_suggestion_accepted` origin, and the conflict that arrival opens on top of it.
 *
 * ## Why this file exists at all
 * The «accepted» row of §15's arrival matrix and the D2 origin were both unreachable until WS-D
 * added the segment arm: `manual-entry.service.ts:651-653` compares the submitted SEGMENTS against
 * the server's own `suggestedSegmentsForDate` answer, so an acceptance is a real re-walk and not a
 * flag the client asserts. That makes three things worth pinning, and none of them is covered
 * anywhere in `gates/inout/` today:
 *
 *  1. **(a) The accepted side keeps its origin.** A segment accepted from a roster suggestion is
 *     `roster_suggestion_accepted` with `accepted_by`/`accepted_at` and the suggestion's own clocks
 *     in `suggested_in_at`/`suggested_out_at` — R1's «who vouches for this person's time» answer.
 *     Written the same way with a DIFFERENT segment, the freshness re-walk demotes it to
 *     `supervisor_typed`, and THAT write is refused without a reason
 *     (`manual-write-rules.ts:439-444`). Both halves are asserted here, and in that order, because
 *     the second claim is only meaningful once the first has shown the difference is real.
 *
 *  2. **(c) `adopt_device` over an APPROVED SUGGESTION.** `segment-resolution.spec.ts` proves the
 *     resolution over a `supervisor_typed` side. The approved suggestion is the OTHER side R7 names
 *     as correctable, and PD-673 R7/L-1 makes the resolution supersede it rather than delete it — so
 *     the same resolution has to be witnessed over this origin too, or «the approved side is
 *     superseded» is a claim about one origin only.
 *
 * ## The suggestion is ASKED FOR, never guessed
 * `freshSuggestion()` calls the production loader and re-expresses its answer as the clocks a client
 * would send back, so «accepted» means «still equal to what the server would offer now». A hand-typed
 * 06:00–18:00 would be a coincidence that keeps passing after the roster changes shape, and the whole
 * claim under test is about equality with a FRESH answer.
 */

const PERIOD = '2026-07'
const ENTRY_DATE = dayOf(PERIOD, 8)

/**
 * The server's own suggestion for this contract-day, as `HH:mm` clocks — the wire shape
 * `POST /attendance/manual` takes.
 *
 * The loader composes Amman instants (`composeFromTo`, `suggested-segments.ts:304`), so the strings
 * are already `yyyy-mm-ddTHH:mm:ss+03:00` and the clocks are a slice. A suggestion whose OUT falls on
 * the next calendar date carries `ends_next_day`, because that is the one spelling a client has for
 * «this segment ends tomorrow» (R1) and `composeSegmentInput` will not infer it from `out <= in`.
 */
async function freshSuggestion(
  world: InoutWorld,
  entryDate: string,
): Promise<Array<{ in_at: string; out_at: string; ends_next_day?: boolean }>> {
  const answers = await suggestedSegmentsForDate(
    [{ employment_contract_id: world.contractId, person_id: world.personId }],
    entryDate,
  )
  const offered = answers.get(world.contractId)
  if (!offered || offered.segments === null || offered.segments.length === 0) {
    throw new Error(
      `roster-suggestion-accepted: the roster offered NO segments on ${entryDate} ` +
        `(${offered?.reason ?? 'no answer at all'}) — a fixture the 12 h cover should have answered`,
    )
  }
  return offered.segments.map((segment) => ({
    in_at: segment.in_at.slice(11, 16),
    out_at: segment.out_at.slice(11, 16),
    ...(segment.out_at.slice(0, 10) === segment.in_at.slice(0, 10) ? {} : { ends_next_day: true }),
  }))
}

/** The acceptance columns `readSegments` does not select: the who and the what-was-offered. */
type AcceptanceRow = {
  origin: string
  accepted_by: string | null
  accepted_at: Date | null
  suggested_in_at: Date | null
  suggested_out_at: Date | null
  in_at: Date
  out_at: Date | null
}

async function acceptanceRow(personId: string, contractId: string, entryDate: string): Promise<AcceptanceRow | undefined> {
  const { rows } = await ownerPool().query<AcceptanceRow>(
    `SELECT origin, accepted_by, accepted_at::timestamptz AS accepted_at,
            suggested_in_at::timestamptz AS suggested_in_at,
            suggested_out_at::timestamptz AS suggested_out_at,
            in_at::timestamptz AS in_at, out_at::timestamptz AS out_at
       FROM punch_pair
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
      ORDER BY in_at`,
    [personId, contractId, entryDate],
  )
  return rows[0]
}

/** `POST /api/attendance/manual` with an explicit reason, including «none» — the shape (a) needs. */
function postSegments(
  agent: Agent,
  body: Record<string, unknown>,
): Promise<{ status: number; text: string }> {
  return agent.post('/api/attendance/manual').send(body).then((r) => ({ status: r.status, text: r.text }))
}

describe("WS-E5 (a) · accepting a roster suggestion's SEGMENTS, and what a different set costs", () => {
  let app: TestApp
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSE5A' })
  })

  it('the submitted clocks EQUAL to a fresh suggestion keep `roster_suggestion_accepted`, the accepting user, and the offered clocks', async () => {
    const { agent, userAccountId } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const suggestion = await freshSuggestion(world, ENTRY_DATE)

    const accepted = await postManualSegments({
      world,
      agent,
      entryDate: ENTRY_DATE,
      segments: suggestion,
      reasonCodeId,
      acceptedSuggestion: true,
    })
    expect(
      accepted.status,
      `the acceptance must be admitted — got ${accepted.status} (${accepted.text})`,
    ).toBe(201)

    // R1/D2: the origin is the CLAIM, and it is what every other reader branches on.
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(segments, 'the accepted day is one effective segment').toHaveLength(1)
    expect(
      segments[0]?.origin,
      'R1 — an accepted roster suggestion keeps its OWN origin. It is never relabelled آلي ' +
        '(nothing measured it) and never يدوي (a person did not type those clocks)',
    ).toBe('roster_suggestion_accepted')

    const row = await acceptanceRow(world.personId, world.contractId, ENTRY_DATE)
    expect(row?.accepted_by, 'D2 — the acceptance names WHO accepted it, not «somebody»').toBe(userAccountId)
    expect(
      row?.accepted_at,
      'D2 — and WHEN, so a later question about the approval has an answer',
    ).not.toBeNull()

    // The offered clocks are stored NEXT TO the typed ones, not instead of them: R7 needs to know
    // what the roster proposed at the moment a human agreed with it.
    expect(
      row?.suggested_in_at?.getTime(),
      'the segment records the suggestion it accepted, at the submitted clock',
    ).toBe(Date.parse(`${ENTRY_DATE}T${suggestion[0]!.in_at}:00+03:00`))
    expect(
      row?.suggested_out_at?.getTime(),
      'and the suggestion\'s OUT — an acceptance of a range, not of an instant',
    ).toBe(
      Date.parse(
        `${suggestion[0]!.ends_next_day === true ? dayOf(PERIOD, 9) : ENTRY_DATE}T${suggestion[0]!.out_at}:00+03:00`,
      ),
    )
    expect(
      row?.in_at.getTime(),
      'the EFFECTIVE interval is the submitted one, unchanged by the acceptance',
    ).toBe(Date.parse(`${ENTRY_DATE}T${suggestion[0]!.in_at}:00+03:00`))
  })

  it('the SAME acceptance with a DIFFERENT segment is refused without a reason, and writes nothing', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const suggestion = await freshSuggestion(world, ENTRY_DATE)

    // Not equal to the fresh suggestion — one hour later on both ends, still inside the roster
    // window, so the ONLY thing wrong with this request is that the supervisor did not accept what
    // T-1 offered. That is what makes it the request that must carry a reason.
    const different = [{ in_at: '07:00', out_at: '17:00' }]
    expect(
      different[0]!.in_at === suggestion[0]!.in_at && different[0]!.out_at === suggestion[0]!.out_at,
      'fixture: the refusal case must really differ from the fresh suggestion, or it proves nothing',
    ).toBe(false)

    const refused = await postSegments(agent, {
      contract_id: world.contractId,
      entry_date: ENTRY_DATE,
      segments: different,
      accepted_suggestion: true,
      reason_code_id: null,
      note: null,
    })
    expect(
      refused.status,
      'a stale acceptance is not an acceptance: `manual-write-rules.ts:439-444` makes the reason ' +
        `mandatory the moment the re-walk says the suggestion moved (${refused.text})`,
    ).toBe(422)
    expect(
      refused.text,
      'the refusal must be the contracts\' REASON-REQUIRED code, so a client can point at the ' +
        'reason field instead of showing «invalid»',
    ).toContain('ReasonRequired')

    // Refused means REFUSED: no record, no segment, and above all no accepted origin — a refused
    // write that half-landed would leave the day claiming a supervisor approved a suggestion.
    const record = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(record, 'a refused acceptance must leave no segment on the day').toEqual([])
  })

  it('the same DIFFERENT segment WITH a reason lands `supervisor_typed`, with no suggestion stamped', async () => {
    // This is what makes the refusal above the REASON gate and nothing else. Same body, same
    // freshness walk, same demotion — only the reason differs, and the row changes origin. If the
    // refusal were about the demotion itself, this write could not succeed.
    const { agent, userAccountId } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    const typed = await postManualSegments({
      world,
      agent,
      entryDate: ENTRY_DATE,
      segments: [{ in_at: '07:00', out_at: '17:00' }],
      reasonCodeId,
      acceptedSuggestion: true,
    })
    expect(typed.status, `the reasoned write must be admitted — got ${typed.status} (${typed.text})`).toBe(201)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(segments, 'one effective segment').toHaveLength(1)
    expect(
      segments[0]?.origin,
      'a client that claims an acceptance the server did not re-walk gets the origin its ' +
        'CONTENT earns: someone typed these clocks, so they are supervisor_typed',
    ).toBe('supervisor_typed')

    const row = await acceptanceRow(world.personId, world.contractId, ENTRY_DATE)
    expect(
      row?.suggested_in_at,
      'nothing is stamped as «the suggestion this accepted» when no fresh suggestion was accepted',
    ).toBeNull()
    expect(row?.suggested_out_at, 'and neither is its OUT').toBeNull()
    // Reported, not asserted as a rule: the write statement stamps `accepted_by`/`accepted_at` from
    // the same `$9` for every typed segment, so a `supervisor_typed` row carries them too. The
    // ORIGIN and the `suggested_*` pair are what separate the two claims.
    expect(row?.accepted_by, 'observed: the actor is stamped on the typed row as well').toBe(userAccountId)
  })
})

describe('WS-E5 (c) · adopt_device resolves the conflict device evidence opens on an ACCEPTED suggestion', () => {
  let app: TestApp
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSE5C' })
  })

  /** An ACCEPTED suggestion, then a genuinely overlapping device pair: one open `segment_conflict`. */
  async function conflictedWorld(agent: Agent) {
    const world = await seedInoutWorld({ period: PERIOD })
    const suggestion = await freshSuggestion(world, ENTRY_DATE)
    const accepted = await postManualSegments({
      world,
      agent,
      entryDate: ENTRY_DATE,
      segments: suggestion,
      reasonCodeId,
      acceptedSuggestion: true,
    })
    expect(
      accepted.status,
      `the accepted side must exist before the device contradicts it — got ${accepted.status} (${accepted.text})`,
    ).toBe(201)

    // Overlapping but not identical: two identical windows can be collapsed by the importer's
    // cleaning stage before the arrival path sees them, and the witness would then be measuring
    // cleaning rather than the hold.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must commit — got ${imported.status} (${imported.text})`).toBe(201)

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const conflict = items.find((item) => item.kind === 'segment_conflict')
    expect(
      conflict,
      'R7/L-1 — device evidence landing on an APPROVED suggestion opens the same review item it ' +
        'opens for a typed segment. An accepted suggestion is not a licence to ignore a machine.',
    ).toBeDefined()
    return { world, item: conflict!, accepted }
  }

  it('adopt_device supersedes the ACCEPTED side, keeps it readable, and leaves the device pair effective', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)

    const acceptedSegments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(
      acceptedSegments.filter((segment) => segment.origin === 'roster_suggestion_accepted'),
      'precondition: the approved side of THIS conflict is an accepted suggestion',
    ).toHaveLength(1)

    const response = await agent.post(`/api/punches/conflicts/${item.id}/resolve`).send({
      resolution: 'adopt_device',
      reason_code_id: reasonCodeId,
      note: 'البصمة هي الأدق',
    })
    expect(response.status, `adopt_device must succeed — got ${response.status} (${response.text})`).toBe(200)
    const body = response.body as {
      resolution: string
      segment: { punch_pair_id: string; origin: string }
      record: { source_flag: string }
    }

    // THE RESOLUTION IS RECORDED, by the CONTRACTS' own kind for this queue kind.
    const resolved = await ownerPool().query<{ status: string; resolution_kind: string; resolution_ref: Record<string, unknown> }>(
      'SELECT status, resolution_kind, resolution_ref FROM review_queue_item WHERE id = $1',
      [item.id],
    )
    expect(resolved.rows[0]?.status, 'the conflict is settled').toBe('resolved')
    expect(
      resolved.rows[0]?.resolution_kind,
      '§15.3 — `RESOLUTION_KINDS_BY_QUEUE_KIND.segment_conflict` names `adopt_device`',
    ).toBe('adopt_device')
    expect(
      resolved.rows[0]?.resolution_ref,
      'the ref carries the segment it displaced, so the audit can answer «what did it replace?»',
    ).toHaveProperty('superseded_pair_id')

    // THE SURVIVOR: the device pair is attendance, and it vouches as آلي — adopting it does not
    // relabel it, which would put a machine's hours under a person's name.
    const effective = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(
      effective.map((segment) => segment.origin),
      'the DEVICE pair is the one that stays effective',
    ).toEqual(['device'])
    expect(effective[0]?.held_by_item_id, 'the hold is CLEARED — this pair is now attendance').toBeNull()
    expect(body.segment.origin, 'R1 — the adopted segment still reads آلي').toBe('device')
    expect(
      body.record.source_flag,
      'R3 — source_flag is re-derived from the segments that are left, so the record reads آلي again',
    ).toBe('آلي')

    // THE APPROVED SUGGESTION: SUPERSEDED, not deleted (R2). The whole reason a `keep_approved`
    // review a fortnight later is still answerable is that the row is still there to read.
    const superseded = await ownerPool().query<{ origin: string; superseded_by_pair_id: string | null }>(
      `SELECT origin, superseded_by_pair_id::text AS superseded_by_pair_id
         FROM punch_pair
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_by_pair_id IS NOT NULL`,
      [world.personId, ENTRY_DATE],
    )
    expect(
      superseded.rows.length,
      'R2 — the accepted suggestion is stored with a pointer at its successor, not deleted',
    ).toBe(1)
    expect(
      superseded.rows[0]?.origin,
      'and it is still recognisable AS the accepted suggestion — the supersession is the change, ' +
        'not a re-labelling of what the human agreed to',
    ).toBe('roster_suggestion_accepted')

    // AND the day carries exactly one counted segment. If the superseded row were still effective
    // this day would be paid twice for the same hours.
    expect(
      effective.length,
      'nothing counted twice — the superseded suggestion must be outside the effective set',
    ).toBe(1)
  })
})
