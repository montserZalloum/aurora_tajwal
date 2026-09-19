import type { ErrorEnvelope, RejectResponse, StationKind } from '@tajwal/contracts'
import { rejectResponseSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedChainWorld, seedSubjectAtStation, type ChainFixture, type ChainFixtureStation } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * P6-FIX-04 — PD-344's rule ("a reason code resolves in the caller's legal entity
 * before anything moves"), landed for `overtime-authorization.service.ts`'s
 * `revoke()` (`api/test/gates/p3/overtime-routes.spec.ts`'s "revoke refuses a
 * foreign reason code" case) but never carried to `ApprovalService.reject()` —
 * `approval.service.ts`'s `reject()` relied on the bare FK (0601) only.
 *
 * PINS: PD-344 (docs/phases/DECISIONS.md:632) — a foreign or missing reason is the
 * SAME 422 `ValidationFailed` on `reason_code_id`, before any UPDATE or audit
 * write. FR-WFL-3 — rejection is reasoned. `m1-rejection-one-station.spec.ts`'s
 * case 3/10b — the M1 behaviour (a reject with a resolving reason code still
 * lands) must survive this fix unchanged.
 *
 * RED FOR THE RIGHT REASON. Before this fix, `reject()` never queries
 * `reason_code` at all — a foreign or retired id sails through the FK (0601 has no
 * tenancy predicate) and the reject LANDS (200), so the assertion this file pins
 * (`expect(res.status).toBe(422)`) is red against a 200, never against a fixture
 * error or a 404 route gap (P6-T03 already registered this route).
 *
 * REACHES THE WRITER. The foreign/retired `reason_code` rows are the SUBJECT this
 * file places (a fixture may create the subject, never the outcome —
 * ORCHESTRATION §2.5 A); the 422 and the "nothing moved" assertions below are read
 * back from what `reject()` itself did.
 *
 * NEGATIVE CONTROL. Case 3 (a valid `domain = 'workflow'` reason code) proves the
 * 422 in cases 1/2 is about tenancy/retirement specifically, not about `reject()`
 * refusing every reason code.
 */

function stationOf(chain: ChainFixture, kind: StationKind): ChainFixtureStation {
  const station = chain.stations.find((s) => s.stationKind === kind)
  if (!station) throw new Error(`stationOf: chain ${chain.chainId} has no ${kind} station`)
  return station
}

async function recordPosition(
  recordId: string,
): Promise<{ status: string; current_station_id: string | null }> {
  const { rows } = await ownerPool().query<{ status: string; current_station_id: string | null }>(
    'SELECT status, current_station_id FROM attendance_record WHERE id = $1',
    [recordId],
  )
  const row = rows[0]
  if (!row) throw new Error(`recordPosition: attendance_record ${recordId} does not exist`)
  return row
}

async function rejectActionCount(recordId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM approval_action WHERE subject_ref = $1 AND decision = 'reject'`,
    [recordId],
  )
  return Number(rows[0]?.n ?? 0)
}

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
  // WORKAROUND for the same landed fixture defect M1 documents
  // (`m1-rejection-one-station.spec.ts:106-119`): the first `seedUser`-driven call
  // in a fresh worker can collide on `user_role`'s id with `seedExternalRepFixture`'s
  // fixed id. One throwaway `asStaff()` bumps the counter past it.
  await app.asStaff()
})

afterAll(async () => {
  await app?.close()
})

describe('P6-FIX-04 — reject() resolves reason_code_id in the caller\'s legal entity (PD-344)', () => {
  it('case 1 — a reason code belonging to ANOTHER legal entity is 422 ValidationFailed on reason_code_id, and nothing moves', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const hrStation = stationOf(world.chain, 'hr')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })

    const second: SecondLegalEntity = await seedSecondLegalEntity()
    const foreignReasonCodeId = 'P6-FIX-04-FOREIGN-REASON'
    try {
      await ownerPool().query(
        `INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar, requires_note)
         VALUES ($1, $2, 'workflow', 'P6FIX04FOREIGN', 'سبب من الكيان الثاني', false)`,
        [foreignReasonCodeId, second.id],
      )

      const res = await world.actors.hr.agent
        .post(`/api/approvals/attendance_record/${R.id}/reject`)
        .set('Idempotency-Key', `p6fix04-1-${R.id}`)
        .send({ station_id: hrStation.id, reason_code_id: foreignReasonCodeId, note: null })

      expect(res.status, `a foreign reason code must be refused — got ${res.status} (${res.text})`).toBe(422)
      const envelope = res.body as ErrorEnvelope
      expect(envelope.code).toBe('ValidationFailed')
      const details = envelope.details as { fields: Array<{ path: string; code: string }> }
      expect(details.fields[0]?.path, JSON.stringify(details)).toBe('reason_code_id')

      const position = await recordPosition(R.id)
      expect(position.status, 'a refused reject must not touch the record').toBe('in_chain')
      expect(position.current_station_id).toBe(hrStation.id)
      expect(await rejectActionCount(R.id), 'no approval_action row for a refused reject').toBe(0)
    } finally {
      await ownerPool().query('DELETE FROM reason_code WHERE id = $1', [foreignReasonCodeId])
      await second.cleanup()
    }
  })

  it('case 2 — a RETIRED reason code (same legal entity) is 422 ValidationFailed on reason_code_id, and nothing moves', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const hrStation = stationOf(world.chain, 'hr')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })

    const retiredReasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'P6FIX04RETIRED' })
    await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retiredReasonCodeId])

    const res = await world.actors.hr.agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `p6fix04-2-${R.id}`)
      .send({ station_id: hrStation.id, reason_code_id: retiredReasonCodeId, note: null })

    expect(res.status, `a retired reason code must be refused — got ${res.status} (${res.text})`).toBe(422)
    const envelope = res.body as ErrorEnvelope
    expect(envelope.code).toBe('ValidationFailed')
    const details = envelope.details as { fields: Array<{ path: string; code: string }> }
    expect(details.fields[0]?.path, JSON.stringify(details)).toBe('reason_code_id')

    const position = await recordPosition(R.id)
    expect(position.status, 'a refused reject must not touch the record').toBe('in_chain')
    expect(position.current_station_id).toBe(hrStation.id)
    expect(await rejectActionCount(R.id), 'no approval_action row for a refused reject').toBe(0)
  })

  it('case 3 — negative control: a valid, active domain=workflow reason code still lands (the M1 behaviour)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: supervisorStation.id })
    // `requiresNote: false` — this case is a pure tenancy negative control; the note
    // requirement is case 4's own.
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'P6FIX04VALID', requiresNote: false })

    const res = await world.actors.supervisor.agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `p6fix04-3-${R.id}`)
      .send({ station_id: supervisorStation.id, reason_code_id: reasonCodeId, note: null })

    expect(res.status, `a resolving reason code must still land — got ${res.status} (${res.text})`).toBe(200)
    const body: RejectResponse = rejectResponseSchema.parse(res.body)
    expect(body.client_approval_state).toBeNull()

    const position = await recordPosition(R.id)
    // supervisor is this chain's FIRST station — a reject there returns R to
    // `captured` with no current station at all, exactly as M1's own case 5 pins.
    expect(position.status).toBe('captured')
    expect(position.current_station_id).toBeNull()
    expect(await rejectActionCount(R.id)).toBe(1)
  })

  it('case 4 — a reason code with requires_note = true (RC-W4\'s shape) refuses a blank note on `note`, and lands once a real note is given', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: supervisorStation.id })
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'P6FIX04NOTEREQ', requiresNote: true })

    const blank = await world.actors.supervisor.agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `p6fix04-4a-${R.id}`)
      .send({ station_id: supervisorStation.id, reason_code_id: reasonCodeId, note: null })
    expect(
      blank.status,
      `a blank note on a requires_note code must be refused — got ${blank.status} (${blank.text})`,
    ).toBe(422)
    const envelope = blank.body as ErrorEnvelope
    expect(envelope.code).toBe('ValidationFailed')
    const blankDetails = envelope.details as { fields: Array<{ path: string; code: string }> }
    expect(blankDetails.fields[0]?.path, JSON.stringify(blankDetails)).toBe('note')

    const midway = await recordPosition(R.id)
    expect(midway.status, 'a refused reject must not touch the record').toBe('in_chain')
    expect(midway.current_station_id).toBe(supervisorStation.id)
    expect(await rejectActionCount(R.id), 'no approval_action row for a refused reject').toBe(0)

    const withNote = await world.actors.supervisor.agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `p6fix04-4b-${R.id}`)
      .send({ station_id: supervisorStation.id, reason_code_id: reasonCodeId, note: 'وصف كافٍ لسبب الرفض' })
    expect(withNote.status, `a real note must land — got ${withNote.status} (${withNote.text})`).toBe(200)
    rejectResponseSchema.parse(withNote.body)

    const after = await recordPosition(R.id)
    expect(after.status).toBe('captured')
    expect(after.current_station_id).toBeNull()
    expect(await rejectActionCount(R.id)).toBe(1)
  })
})
