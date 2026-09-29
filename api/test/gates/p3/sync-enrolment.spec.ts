import {
  DOMAIN_ERROR_CODES,
  type ErrorEnvelope,
  type SyncOutboxReplayResponse,
  type SyncReferenceSliceResponse,
  type SyncStatusResponse,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, type ContractFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ensureSyncDeviceClientFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T36 — a tablet enrols on first contact (PD-445). The orchestrator's falsifier, written
 * FIRST (ORCHESTRATION §1).
 *
 * ## Why this file exists
 *
 * The P3-T22 gate run's decisive red (§3 item 11): «a fresh PWA id has no server enrollment
 * route (404), and even with a seeded device id the replay 404s because `GET /sync/reference-data`
 * inserts `issued_to = NULL` while `selectSliceGeneratedAt` requires `issued_to = deviceId`. Test
 * fixtures set `issued_to`, which is why the specs are green over a dead production path.»
 *
 * The documents already say what the fix is. `docs/ops/tablet-provisioning.md` §3 provisions a
 * tablet with NO administrator step: log in, pick «موقع هذا الجهاز», refresh — the device's
 * identity is the PWA install id `device.ts` mints (`sync.ts:60-66`). PD-327 records the debt in
 * words: «until the slice route learns a device id, `latest_reference_slice` is null for every
 * real tablet». PD-445 therefore rules: **`GET /sync/reference-data` accepts `device_client_id`
 * (and an optional `label`); when present, the server enrols the tablet on first contact — one
 * `sync_device_client` row in the caller's entity, `site_id`/`department_id` from the query,
 * `last_seen_at = now()` — and the fresh slice is `issued_to` that device.** A later contact
 * updates `site_id`, `department_id`, `last_seen_at` (and `label` when given) on the same row.
 * Without `device_client_id` PD-306's shape stands unchanged (`issued_to NULL`) — CASE 4.
 *
 * ## The checks of ORCHESTRATION §2.5 A
 *
 * RED FOR THE RIGHT REASON: `syncReferenceDataQuerySchema` is `strictObject`, so today
 * `?device_client_id=` is a 422 `ValidationFailed` — CASE 1 asserts 200, red on the schema the
 * task must widen, never on a fixture.
 *
 * REACHES THE WRITER: no `sync_device_client` row and no slice is fixture-written in CASES 1–2.
 * Every column asserted is written by the route. CASE 3's second-entity device is the SUBJECT of a
 * tenancy probe (a fixture may create the subject, never the outcome).
 *
 * GOLDEN INDEPENDENT OF THE SUT: the device id is minted here (`pwa-<ulid>`, the client's own
 * shape); the site and department are the fixture's; `issued_to` is compared to that id and
 * `latest_reference_slice.reference_slice_id` to the slice the FIRST call returned.
 *
 * NEGATIVE CONTROLS: CASE 3 — an id already enrolled in ANOTHER legal entity: 404 in the envelope,
 * no slice written, the foreign row untouched (a 200 here would let one entity's supervisor
 * re-home another entity's tablet). CASE 4 — the query without the id still cuts an unissued slice.
 *
 * CASE 5 — a retired tablet is 409 `DeviceRetired` (the device registry's own code, `errors.ts`), nothing
 * written: retirement is INV-10's «never deleted», and a tablet that could re-enrol itself by refreshing
 * would make `retired_at` decorative.
 *
 * TENANCY: CASE 3 is the probe for the by-id write this task adds to an existing route; the
 * route's site/department probes stay in `reference-slice.spec.ts`.
 */

const AS_OF = dateOf(JULY, 1)
const ENTRY_DATE = dateOf(JULY, 2)

type World = { org: OrgFixture; contract: ContractFixture }

async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const contract = await seedContractFixture({ n: 1, siteId: org.siteId, departmentId: org.openDepartmentId })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: JULY, hours: 8 })
  return { org, contract }
}

function sliceUrl(params: Record<string, string>): string {
  return `/api/sync/reference-data?${new URLSearchParams(params).toString()}`
}

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(response.status, 'a registered route that throws is not this file\'s subject').not.toBe(500)
}

type DeviceRow = {
  id: string
  legal_entity_id: string
  site_id: string | null
  department_id: string | null
  label: string
  enrolled_at: string
  retired_at: string | null
  last_seen_at: string | null
}

async function deviceRow(id: string): Promise<DeviceRow | undefined> {
  const { rows } = await ownerPool().query<DeviceRow>(
    `SELECT id, legal_entity_id, site_id, department_id, label,
            enrolled_at::text AS enrolled_at, retired_at::text AS retired_at, last_seen_at::text AS last_seen_at
       FROM sync_device_client WHERE id = $1`,
    [id],
  )
  return rows[0]
}

async function sliceIssuedTo(sliceId: string): Promise<string | null | undefined> {
  const { rows } = await ownerPool().query<{ issued_to: string | null }>(
    'SELECT issued_to FROM sync_reference_slice WHERE id = $1',
    [sliceId],
  )
  return rows[0]?.issued_to
}

describe('GET /api/sync/reference-data enrols the tablet on first contact — P3-T36 (PD-445; PD-327\'s debt; tablet-provisioning.md §3)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('CASE 1 — a fresh `pwa-…` id: the slice is 200 and ISSUED to it, the sync_device_client row exists in the caller\'s entity with the query\'s site/department and the label, GET /sync/status sees the slice, and the outbox replay against that slice APPLIES', async () => {
    const { org, contract } = await seedWorld()
    const { agent } = await app.asStaff()
    const deviceClientId = `pwa-${ulid()}`
    expect(await deviceRow(deviceClientId), 'precondition: the tablet is unknown to the server').toBeUndefined()

    const first = await agent.get(
      sliceUrl({ site: org.siteId, department: org.openDepartmentId, as_of: AS_OF, covers_days: '7', device_client_id: deviceClientId, label: 'جهاز الشدية' }),
    )
    assertSanity(first, [200])
    const slice = first.body as SyncReferenceSliceResponse
    expect(slice.site_id).toBe(org.siteId)
    expect(await sliceIssuedTo(slice.reference_slice_id), 'the slice names the tablet it was cut for').toBe(deviceClientId)

    const enrolled = await deviceRow(deviceClientId)
    expect(enrolled).toMatchObject({
      id: deviceClientId,
      legal_entity_id: org.legalEntityId,
      site_id: org.siteId,
      department_id: org.openDepartmentId,
      label: 'جهاز الشدية',
      retired_at: null,
    })
    expect(enrolled?.last_seen_at, 'first contact is a sighting').not.toBeNull()

    // PD-327's debt closed: the status read finds the slice through `issued_to`.
    const status = await agent.get(`/api/sync/status?device_client_id=${deviceClientId}`)
    assertSanity(status, [200])
    expect((status.body as SyncStatusResponse).latest_reference_slice?.reference_slice_id).toBe(slice.reference_slice_id)

    // The production path that was dead: a capture against THIS slice, replayed by THIS device.
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'T36MANUAL' })
    const replay = await agent.post('/api/sync/outbox').send({
      device_client_id: deviceClientId,
      commands: [
        {
          idempotency_key: `t36-${ulid()}`,
          kind: 'manual_entry',
          captured_at: `${ENTRY_DATE}T16:30:00+03:00`,
          reference_slice_id: slice.reference_slice_id,
          payload: {
            contract_id: contract.id,
            entry_date: ENTRY_DATE,
            in_at: '07:00',
            out_at: '15:00',
            accepted_suggestion: false,
            suggested_seconds: null,
            reason_code_id: reasonCodeId,
            note: null,
          },
        },
      ],
    })
    assertSanity(replay, [201])
    const receipts = (replay.body as SyncOutboxReplayResponse).rows
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.result, replay.text).toBe('applied')
  })

  it('CASE 2 — a second contact from the same id is the SAME row: no duplicate, site/department/last_seen_at refreshed, the label kept when the query omits it, the new slice issued to it too', async () => {
    const { org } = await seedWorld()
    const { agent } = await app.asStaff()
    const deviceClientId = `pwa-${ulid()}`

    const first = await agent.get(sliceUrl({ site: org.siteId, department: org.openDepartmentId, as_of: AS_OF, device_client_id: deviceClientId, label: 'الجهاز الأول' }))
    assertSanity(first, [200])
    const before = await deviceRow(deviceClientId)
    if (!before) throw new Error('CASE 1\'s enrolment did not happen')

    // The supervisor now covers the whole site (no department) and refreshes again.
    const second = await agent.get(sliceUrl({ site: org.siteId, as_of: AS_OF, device_client_id: deviceClientId }))
    assertSanity(second, [200])
    const secondSlice = second.body as SyncReferenceSliceResponse
    expect(secondSlice.reference_slice_id).not.toBe((first.body as SyncReferenceSliceResponse).reference_slice_id)
    expect(await sliceIssuedTo(secondSlice.reference_slice_id)).toBe(deviceClientId)

    const { rows } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM sync_device_client WHERE id = $1', [deviceClientId])
    expect(rows[0]?.n, 'one row per tablet, ever').toBe('1')
    const after = await deviceRow(deviceClientId)
    expect(after).toMatchObject({ site_id: org.siteId, department_id: null, label: 'الجهاز الأول', enrolled_at: before.enrolled_at })
    expect(Date.parse(after?.last_seen_at ?? ''), 'last_seen_at moves forward').toBeGreaterThanOrEqual(Date.parse(before.last_seen_at ?? ''))
  })

  it('CASE 3 — tenancy: an id already enrolled in ANOTHER legal entity is 404 in the envelope, no slice is written, and the foreign row is untouched', async () => {
    let second: SecondLegalEntity | null = null
    try {
      const { org } = await seedWorld()
      second = await seedSecondLegalEntity()
      // The SUBJECT: a tablet that belongs to entity 2. Never the outcome.
      const foreign = await ensureSyncDeviceClientFixture({ id: `pwa-${ulid()}`, siteId: org.siteId, label: 'جهاز الكيان الثاني' })
      await ownerPool().query('UPDATE sync_device_client SET legal_entity_id = $2, site_id = NULL, department_id = NULL WHERE id = $1', [foreign.id, second.id])
      const foreignBefore = await deviceRow(foreign.id)

      const { rows: slicesBefore } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM sync_reference_slice')
      const { agent } = await app.asStaff()
      const response = await agent.get(sliceUrl({ site: org.siteId, as_of: AS_OF, device_client_id: foreign.id }))
      assertSanity(response, [404])
      expect((response.body as ErrorEnvelope).code, 'the landed 404 envelope code (reference-slice.spec.ts:570)').toBe('NotFoundException')
      expect(response.body).toHaveProperty('trace_id')
      const { rows: slicesAfter } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM sync_reference_slice')
      expect(slicesAfter[0]?.n, 'nothing was written for the foreign tablet').toBe(slicesBefore[0]?.n)
      expect(await deviceRow(foreign.id), 'the foreign row is not re-homed').toEqual(foreignBefore)
    } finally {
      if (second) await second.cleanup()
    }
  })

  it('CASE 5 — a RETIRED tablet (`retired_at` set) is refused 409 `DeviceRetired` in the envelope, no slice written, the row untouched — a retired tablet\'s receipts stay attributable (0305) and it cannot quietly come back', async () => {
    const { org } = await seedWorld()
    const { agent } = await app.asStaff()
    const retired = await ensureSyncDeviceClientFixture({
      id: `pwa-${ulid()}`,
      siteId: org.siteId,
      label: 'جهاز متقاعد',
      enrolledAt: '2026-06-01T08:00:00+03:00',
      retiredAt: '2026-06-30T08:00:00+03:00',
    })
    const before = await deviceRow(retired.id)
    const { rows: slicesBefore } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM sync_reference_slice')
    const response = await agent.get(sliceUrl({ site: org.siteId, as_of: AS_OF, device_client_id: retired.id }))
    assertSanity(response, [409])
    expect((response.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.DeviceRetired)
    const { rows: slicesAfter } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM sync_reference_slice')
    expect(slicesAfter[0]?.n).toBe(slicesBefore[0]?.n)
    expect(await deviceRow(retired.id)).toEqual(before)
  })

  it('CASE 4 — control: without `device_client_id` the route keeps PD-306\'s shape — a fresh slice with `issued_to` NULL and no device row', async () => {
    const { org } = await seedWorld()
    const { agent } = await app.asStaff()
    const { rows: devicesBefore } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM sync_device_client')
    const response = await agent.get(sliceUrl({ site: org.siteId, as_of: AS_OF }))
    assertSanity(response, [200])
    const slice = response.body as SyncReferenceSliceResponse
    expect(await sliceIssuedTo(slice.reference_slice_id)).toBeNull()
    const { rows: devicesAfter } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM sync_device_client')
    expect(devicesAfter[0]?.n).toBe(devicesBefore[0]?.n)
  })
})
