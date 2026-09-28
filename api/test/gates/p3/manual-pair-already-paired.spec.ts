import type { ErrorEnvelope, ManualPairInput, ManualPairResult } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedImportBatchFixture, seedPunchEventsFixture, seedPunchPairFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `POST /api/punches/pair` (PD-135) never pairs a punch a pair already uses — as either end,
 * whoever the pair belongs to. `punch_pair_one_per_in_event`/`_out_event` (0300) would refuse
 * the INSERT anyway, but as a 23505 the HTTP layer can only answer with a 500; the route
 * answers a 422 naming the field instead, and writes nothing.
 *
 * The owner-less case is the one T-6 met in the field (960002, 25 Sep 2026): two punches on an
 * unknown badge, paired by the state machine with `person_id` NULL. They are not unpaired, so
 * they must not be paired a second time.
 */

const DAY = '2026-09-25'
const SERIAL = 'MPAP-DEV-01'
const BADGE = '9602'

const PAIRED_IN = ammanInstant(DAY, '06:55')
const PAIRED_OUT = ammanInstant(DAY, '19:04')
const FREE_IN = ammanInstant(DAY, '20:00')
const FREE_OUT = ammanInstant(DAY, '22:00')

type Seeded = { ids: Map<string, string>; reasonCodeId: string }

async function seed(pairPersonId: 'person' | 'none'): Promise<Seeded> {
  const person = await seedPersonFixture({ n: 9602, nameAr: 'اقتران مكرر' })
  if (pairPersonId === 'person') {
    const org = await seedOrgFixture({ n: 9602 })
    await seedContractFixture({
      n: 9602,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
  }
  const batch = await seedImportBatchFixture({ sourceKind: 'biotime_export' })
  const owner =
    pairPersonId === 'person'
      ? { personId: person.id, resolutionStatus: 'resolved' as const, resolutionReason: 'matched_identifier' as const }
      : { personId: null, resolutionStatus: 'quarantined' as const, resolutionReason: 'unknown_badge' as const }
  const instants = [PAIRED_IN, PAIRED_OUT, FREE_IN, FREE_OUT]
  const states = ['check_in', 'check_out', 'check_in', 'check_out'] as const
  const seeded = await seedPunchEventsFixture(
    batch.id,
    instants.map((punchedAt, i) => ({
      deviceSerial: SERIAL,
      rawBadge: BADGE,
      punchedAt,
      punchState: states[i]!,
      entryDateProvisional: DAY,
      cleaningState: 'kept' as const,
      ...owner,
    })),
  )
  expect(seeded.inserted, 'the fixture must write all four punches').toBe(4)
  const ids = new Map<string, string>()
  const punchedAt = new Map<string, string>()
  seeded.events.forEach((event, i) => {
    ids.set(instants[i]!, event.id)
    punchedAt.set(instants[i]!, event.punchedAt)
  })

  await seedPunchPairFixture({
    inEventId: ids.get(PAIRED_IN)!,
    inEventPunchedAt: punchedAt.get(PAIRED_IN)!,
    outEventId: ids.get(PAIRED_OUT)!,
    outEventPunchedAt: punchedAt.get(PAIRED_OUT)!,
    inAt: PAIRED_IN,
    outAt: PAIRED_OUT,
    entryDate: DAY,
    personId: owner.personId,
    importBatchId: batch.id,
  })
  const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MPAP_REPAIR' })
  return { ids, reasonCodeId }
}

function body(seeded: Seeded, inAt: string, outAt: string): ManualPairInput {
  return {
    in_event_id: seeded.ids.get(inAt)!,
    out_event_id: seeded.ids.get(outAt)!,
    reason_code_id: seeded.reasonCodeId,
    note: null,
  }
}

async function pairCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: number }>('SELECT count(*)::int AS n FROM punch_pair')
  return rows[0]!.n
}

function alreadyPairedFields(response: { status: number; text: string; body: unknown }): string[] {
  expect(response.status, response.text).toBe(422)
  const envelope = response.body as ErrorEnvelope
  expect(envelope.code).toBe('ValidationFailed')
  const fields = (envelope.details as { fields?: { path: string; code: string }[] }).fields ?? []
  for (const field of fields) expect(field.code).toBe('already_paired')
  return fields.map((field) => field.path).toSorted()
}

describe('POST /api/punches/pair refuses a punch a pair already uses (PD-135; punch_pair_one_per_in_event/_out_event)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('both ends already paired (the owner-less state-machine pair of an unknown badge) → 422 on both fields, nothing written', async () => {
    const seeded = await seed('none')
    const { agent } = await app.asStaff()
    const before = await pairCount()

    const response = await agent.post('/api/punches/pair').send(body(seeded, PAIRED_IN, PAIRED_OUT))

    expect(alreadyPairedFields(response)).toEqual(['in_event_id', 'out_event_id'])
    expect(await pairCount(), 'a refused repair wrote a pair').toBe(before)
  })

  it('one end already paired (a person\'s pair) → 422 naming only that end; a used out-punch cannot open a pair either', async () => {
    const seeded = await seed('person')
    const { agent } = await app.asStaff()
    const before = await pairCount()

    const usedIn = await agent.post('/api/punches/pair').send(body(seeded, PAIRED_IN, FREE_OUT))
    expect(alreadyPairedFields(usedIn)).toEqual(['in_event_id'])

    const usedOut = await agent.post('/api/punches/pair').send(body(seeded, FREE_IN, PAIRED_OUT))
    expect(alreadyPairedFields(usedOut)).toEqual(['out_event_id'])

    expect(await pairCount(), 'a refused repair wrote a pair').toBe(before)
  })

  it('two punches no pair uses still pair — 200, manual_pair', async () => {
    const seeded = await seed('person')
    const { agent } = await app.asStaff()

    const response = await agent.post('/api/punches/pair').send(body(seeded, FREE_IN, FREE_OUT))

    expect(response.status, response.text).toBe(200)
    const result = response.body as ManualPairResult
    expect(result.pair.pairing_method).toBe('manual_pair')
    expect(result.pair.in_event_id).toBe(seeded.ids.get(FREE_IN))
    expect(result.pair.out_event_id).toBe(seeded.ids.get(FREE_OUT))
  })
})
