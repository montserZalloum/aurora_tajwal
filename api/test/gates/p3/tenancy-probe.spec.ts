import { AUTHORIZATION_DOCUMENT_PART } from '@tajwal/contracts'
import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  ensureSyncDeviceClientFixture,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedReferenceSliceFixture,
  seedReviewQueueItemFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T29 — the tenancy probe (PD-191, ORCHESTRATION.md §2.5 A's «Tenancy probe» row, :127).
 *
 * CONVENTIONS §5's tenancy bullet: every route that addresses an entity-scoped row by id has
 * a probe here — a session in a SECOND legal entity (`app.asStaffOf(second.id)`) reaching for
 * a row that only exists in the FIRST — and the answer is 404, never 403 (a 403 leaks
 * existence) and never a silent cross-tenant write.
 *
 * THE PIN, sourced: a foreign-entity row is a Nest `NotFoundException`, and the envelope's
 * `code` is `exception.constructor.name` — the literal string `"NotFoundException"`
 * (`api/src/platform/http/error-envelope.filter.ts:53`; the brief that named this file cites
 * `:56` for the same line — DRIFT, the tree wins, reported in the task's structured output).
 * There is no `NotFound` member in `DOMAIN_ERROR_CODES` (`packages/contracts/src/errors.ts`)
 * — every one of these is a bare Nest exception, never a domain halt. The five envelope keys
 * are `code, message_ar, message_en, details, trace_id`
 * (`packages/contracts/src/errors.ts:13-19`; the brief cites `:14-20` for the same type —
 * DRIFT, reported likewise). `message_en` on every scoped miss below is the repository's own
 * `"… does not exist"` text (`punches.service.ts:154`, `sync.service.ts:110`,
 * `queue-support.ts:186-189`, `import.service.ts:907`) — checked explicitly (orchestrator
 * review M2) so this cannot be confused with Nest's own router-miss 404, which carries the
 * SAME `NotFoundException` code and the SAME five keys but a "Cannot POST/GET …" message
 * (`error-envelope.filter.ts:49-53`).
 *
 * EVERY 404 PROBE ALSO CARRIES A POSITIVE CONTROL (orchestrator review M2): the identical
 * request, as an entity-1 `asStaff()` session, run FIRST inside the same `it()` and asserted
 * to answer the route's own pinned SUCCESS status. Without it, a probe cannot tell "the route
 * correctly refused a foreign row" from "the route answers 404 to everyone, including its own
 * entity" — the second is not tenancy enforcement, it is the route being broken.
 *
 * CLEANUP IS LOAD-BEARING AND SELF-SUFFICIENT (orchestrator review B1). `seedSecondLegalEntity()`'s
 * row survives `truncateAll()` (`api/test/setup.ts:57`, `legal_entity` is PRESERVED) — a leak
 * would poison every file that runs after this one, including two that assert `legal_entity`
 * holds exactly one row (`api/test/gates/p0/seed-idempotent.spec.ts:145-155`,
 * `api/test/platform/db-platform.spec.ts:66-69`). `afterAll` calls `second.cleanup()` before
 * `app.close()` for exactly that reason, and `cleanup()` itself deletes every dependent row
 * (accounts, and the M4 positive-write probe's own client/site/department/reason_code/
 * overtime_authorization) in FK order FIRST — see its own doc comment in `support/app.ts` for
 * why this cannot rely on which `it()` happened to run last.
 *
 * PD-173: no session is minted in a `beforeAll` — `setup.ts`'s own `beforeEach` truncates
 * `user_account`/`session`/`data_scope` before every TEST, and a `beforeAll` runs before the
 * first `beforeEach`. Every `asStaffOf`/`asStaff` call below is inside its own `it()`.
 *
 * PD-164: every probe session holds the full `[...PERMISSIONS]` role `asStaff()` grants — a
 * 403 must never be able to wear a 404's clothes.
 *
 * PROBE 8 CARRIES A DIFFERENT PIN — an orchestrator ruling (P3-T29's brief, 6 Sep 2026,
 * pending its own PD number): `POST /api/overtime-authorizations` addresses its entity rows
 * by BODY reference, not by a path id, and it already defines what an unresolvable reference
 * answers — `assertCreateReferencesResolve`
 * (`api/src/operations/attendance/authorisation/authorisation-support.ts:160-244`) → 422
 * `ValidationFailed`. A foreign-entity department is an unresolvable reference, so probe 8
 * pins 422/`ValidationFailed` and a zero row count, not 404 — see its own `it()` for the
 * argument in full, and the CONTROL `it()` beside it that proves "foreign" and "nonexistent"
 * answer identically (orchestrator review M3: BOTH assert the exact same `details.fields`
 * path list, `['department_id', 'reason_code_id', 'scope_ref']`, so the control is parallel
 * to the foreign case field-for-field, not merely "also 422").
 *
 * M4 (orchestrator review): a POSITIVE probe proves FIX-06 part (b) — the explicit
 * `legal_entity_id` bind — is actually load-bearing, by seeding a world ENTIRELY inside the
 * second entity (raw `ownerPool()` inserts: client, site, department, reason_code, all with
 * `legal_entity_id = second.id`) and asserting a genuinely successful create lands its row in
 * `second.id`, not in whatever the column DEFAULT would have supplied.
 *
 * ROUTES CONSIDERED AND DELIBERATELY NOT PROBED (not addressed by a path id, or not
 * registered — PD-179): `GET /api/punches/unresolved`, `POST /api/imports`,
 * `GET /api/overtime-authorizations`, `GET /api/overtime-authorizations/policy-report`,
 * `POST /api/overtime-authorizations/{id}/revoke` (unregistered), `GET /api/overtime/unauthorised`
 * (unregistered).
 */
describe('tenancy probes — a session in a SECOND legal entity, against the FIRST entity\'s row id (PD-191)', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    // legal_entity survives truncateAll() (setup.ts:57) — see the file header, and
    // cleanup()'s own doc comment in support/app.ts for why it is self-sufficient.
    await second?.cleanup()
    await app?.close()
  })

  function expectTenancy404(response: { status: number; body: unknown; text: string }, where: string): void {
    expect(response.status, `${where}: never 403 — a permission failure wearing 404's clothes (PD-164) — got ${response.status} (${response.text})`).not.toBe(403)
    expect(response.status, `${where}: a foreign-entity row is a row that does not exist — got ${response.status} (${response.text})`).toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(Object.keys(envelope).toSorted(), `${where}: the one error envelope, five keys`).toEqual([
      'code',
      'details',
      'message_ar',
      'message_en',
      'trace_id',
    ])
    expect(envelope.code, `${where}: Nest exceptions carry their class name — error-envelope.filter.ts:53`).toBe(
      'NotFoundException',
    )
    // M2: distinguishes a genuine scoped miss from Nest's own router-miss 404, which carries
    // the identical code and the identical five keys but a "Cannot POST/GET …" message.
    expect(
      envelope.message_en,
      `${where}: expected the repository's own "… does not exist" text, not a router miss — got ${JSON.stringify(envelope.message_en)}`,
    ).toMatch(/does not exist/)
    expect(envelope.trace_id, `${where}: a failure with no trace id cannot be looked up later`).toBeTruthy()
  }

  it('POST /api/punches/pair — an in_event_id in the first entity is 404 to a caller in the second (findPunchById, punches.service.ts:141-150)', async () => {
    const batch = await seedImportBatchFixture()
    const { events } = await seedPunchEventsFixture(batch.id, [
      {
        deviceSerial: 'T29-PROBE-DEVICE-1',
        rawBadge: 'T29-PROBE-BADGE-1',
        punchedAt: '2026-08-10T05:00:00Z',
        punchState: 'check_in',
      },
    ])
    const inEventId = events[0]?.id
    if (!inEventId) throw new Error('fixture bug: seedPunchEventsFixture returned no event')
    const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'T29PROBE1' })
    const body = {
      in_event_id: inEventId,
      out_event_id: null,
      out_at: '2026-08-10T13:00:00Z',
      reason_code_id: reasonCodeId,
      note: null,
    }

    // POSITIVE CONTROL (M2): the SAME body, as an entity-1 session, must succeed — the route
    // pins 200, never Nest's own POST default of 201 (punches.controller.ts:46-48, c6:613).
    const control = await app.asStaff()
    const controlResponse = await control.agent.post('/api/punches/pair').send(body)
    expect(
      controlResponse.status,
      `control: expected 200 — got ${controlResponse.status} (${controlResponse.text})`,
    ).toBe(200)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post('/api/punches/pair').send(body)
    expectTenancy404(response, 'POST /api/punches/pair')
  })

  it('GET /api/imports/{id}/cleaning-report — already scoped (import.service.ts ~900-907); this is the by-id route the T29 task row forgot to enumerate, and it lands GREEN', async () => {
    const batch = await seedImportBatchFixture()

    // POSITIVE CONTROL (M2): the same batch, as an entity-1 session, must succeed (200).
    const control = await app.asStaff()
    const controlResponse = await control.agent.get(`/api/imports/${batch.id}/cleaning-report`)
    expect(
      controlResponse.status,
      `control: expected 200 — got ${controlResponse.status} (${controlResponse.text})`,
    ).toBe(200)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get(`/api/imports/${batch.id}/cleaning-report`)
    expectTenancy404(response, 'GET /api/imports/{id}/cleaning-report')
  })

  it('POST /api/review-queue/{id}/assign — the locking read is scoped by legal_entity_id (queue.service.ts:370) before the body is ever applied', async () => {
    const item = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'T29-PROBE-ASSIGN-1' },
    })

    // POSITIVE CONTROL (M2): a real account id (M2: "for assign, a real account id from
    // asStaff()'s userAccountId" — assigned_to has no FK, but the review asked for a
    // resolvable value regardless), as an entity-1 session, must succeed (201).
    const control = await app.asStaff()
    const body = { assignee: control.userAccountId }
    const controlResponse = await control.agent.post(`/api/review-queue/${item.id}/assign`).send(body)
    expect(
      controlResponse.status,
      `control: expected 201 — got ${controlResponse.status} (${controlResponse.text})`,
    ).toBe(201)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(`/api/review-queue/${item.id}/assign`).send(body)
    expectTenancy404(response, 'POST /api/review-queue/{id}/assign')
  })

  it('POST /api/review-queue/{id}/defer — same scoped locking read', async () => {
    const item = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'T29-PROBE-DEFER-1' },
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'T29PROBEDEFER' })
    const body = { until: '2026-10-05T00:00:00.000Z', reason_code_id: reasonCodeId }

    // POSITIVE CONTROL (M2): a real reason code (defer_reason_code_id REFERENCES
    // reason_code(id), 0302:98), as an entity-1 session, must succeed (201).
    const control = await app.asStaff()
    const controlResponse = await control.agent.post(`/api/review-queue/${item.id}/defer`).send(body)
    expect(
      controlResponse.status,
      `control: expected 201 — got ${controlResponse.status} (${controlResponse.text})`,
    ).toBe(201)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(`/api/review-queue/${item.id}/defer`).send(body)
    expectTenancy404(response, 'POST /api/review-queue/{id}/defer')
  })

  it('POST /api/review-queue/{id}/escalate — {} is the whole contract (strictObject, queue.ts:545); the empty body cannot be the reason this is not 404', async () => {
    const item = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'T29-PROBE-ESCALATE-1' },
    })

    // POSITIVE CONTROL (M2): the same empty body, as an entity-1 session, must succeed (201).
    const control = await app.asStaff()
    const controlResponse = await control.agent.post(`/api/review-queue/${item.id}/escalate`).send({})
    expect(
      controlResponse.status,
      `control: expected 201 — got ${controlResponse.status} (${controlResponse.text})`,
    ).toBe(201)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(`/api/review-queue/${item.id}/escalate`).send({})
    expectTenancy404(response, 'POST /api/review-queue/{id}/escalate')
  })

  it('POST /api/review-queue/{id}/resolve — resolution_kind: discarded is admissible for unpaired_punch (queue.ts:419, RESOLUTION_KINDS_BY_QUEUE_KIND) and has nothing to point at, so no resolution_ref is needed to reach the scoped read', async () => {
    const item = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'T29-PROBE-RESOLVE-1' },
    })
    const body = { resolution_kind: 'discarded' }

    // POSITIVE CONTROL (M2): the same body, as an entity-1 session, must succeed (201).
    const control = await app.asStaff()
    const controlResponse = await control.agent.post(`/api/review-queue/${item.id}/resolve`).send(body)
    expect(
      controlResponse.status,
      `control: expected 201 — got ${controlResponse.status} (${controlResponse.text})`,
    ).toBe(201)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(`/api/review-queue/${item.id}/resolve`).send(body)
    expectTenancy404(response, 'POST /api/review-queue/{id}/resolve')
  })

  it('POST /api/sync/outbox — a device_client_id in the first entity is 404 to a caller in the second (loadDevice, sync.service.ts:91-117), before any command is inspected', async () => {
    const org = await seedOrgFixture()
    const device = await ensureSyncDeviceClientFixture({ siteId: org.siteId })
    const slice = await seedReferenceSliceFixture({
      siteId: org.siteId,
      issuedTo: device.id,
      coversFrom: '2026-08-01',
      coversTo: '2026-08-31',
    })

    // POSITIVE CONTROL (M2): a REAL employment_contract (manual_entry's applyOfflineManualEntry
    // resolves it — offline-capture.ts:178-191 — unlike the foreign attempt below, this one
    // actually reaches that code, so it needs a real contract_id, not a placeholder). Copies
    // sync-replay-idempotent.spec.ts's own single-command success shape. Pinned 201 per PD-178.
    const contract = await seedContractFixture()
    const controlCommand = {
      idempotency_key: 'p3-t29-tenancy-probe-sync-control-1',
      kind: 'manual_entry',
      captured_at: '2026-08-10T13:00:00Z',
      reference_slice_id: slice.id,
      payload: {
        contract_id: contract.id,
        entry_date: '2026-08-10',
        in_at: '08:00',
        out_at: '16:00',
        accepted_suggestion: false,
        suggested_seconds: null,
        reason_code_id: null,
        note: null,
      },
    }
    const control = await app.asStaff()
    const controlResponse = await control.agent
      .post('/api/sync/outbox')
      .send({ device_client_id: device.id, commands: [controlCommand] })
    expect(
      controlResponse.status,
      `control: expected 201 — got ${controlResponse.status} (${controlResponse.text})`,
    ).toBe(201)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post('/api/sync/outbox').send({
      device_client_id: device.id,
      commands: [
        {
          idempotency_key: 'p3-t29-tenancy-probe-sync-1',
          kind: 'manual_entry',
          captured_at: '2026-08-10T13:00:00Z',
          reference_slice_id: slice.id,
          payload: {
            // Never inspected: `loadDevice` is the FIRST statement of `replayOutbox` and
            // throws before any command's own contents are read (sync.service.ts:829-...).
            contract_id: 'p3-t29-probe-contract',
            entry_date: '2026-08-10',
            in_at: '08:00',
            out_at: '16:00',
            accepted_suggestion: false,
            suggested_seconds: null,
            reason_code_id: null,
            note: null,
          },
        },
      ],
    })
    expectTenancy404(response, 'POST /api/sync/outbox')
  })

  describe('POST /api/overtime-authorizations — the ONE probe with a different pin (orchestrator ruling in P3-T29\'s brief, pending its PD number)', () => {
    /**
     * This route addresses `department_id`/`scope_ref`/`reason_code_id` by BODY reference,
     * never by a path id, and it already defines what an unresolvable reference answers:
     * `assertCreateReferencesResolve` (authorisation-support.ts:160-244) throws 422
     * `ValidationFailed`, per field, before the transaction opens and before the document is
     * stored. A foreign-entity department IS an unresolvable reference to a caller scoped to
     * a different legal entity — so this probe pins 422/`ValidationFailed`, never 404, and
     * asserts the assertion that actually matters: no row lands in `overtime_authorization`.
     *
     * BEFORE P3-FIX-06: `assertCreateReferencesResolve`'s three lookups were unscoped and
     * `create()`'s INSERT let `legal_entity_id` take its column DEFAULT — so this answered
     * 201 and wrote a row into the FIRST entity from a SECOND-entity caller. Now GREEN.
     */
    it('a department_id in the first entity is an unresolvable reference to a caller in the second — was RED until P3-FIX-06', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        const org = await seedOrgFixture()
        const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'T29PROBE8' })
        const { agent } = await app.asStaffOf(second.id)

        const response = await agent
          .post('/api/overtime-authorizations')
          .field('scope_kind', 'department_period')
          .field('scope_ref', org.openDepartmentId)
          .field('department_id', org.openDepartmentId)
          .field('from_date', '2026-08-10')
          .field('to_date', '2026-08-20')
          .field('reason_code_id', reasonCodeId)
          .field('requested_by', 'p3-t29-probe8-requester')
          .attach(AUTHORIZATION_DOCUMENT_PART, Buffer.from('%PDF-1.4 p3-t29 probe 8 — not a real PDF'), {
            filename: 'p3-t29-probe8.pdf',
            contentType: 'application/pdf',
          })

        expect(
          response.status,
          `never 403 — a permission failure wearing this outcome's clothes (PD-164) — got ${response.status} (${response.text})`,
        ).not.toBe(403)
        expect(
          response.status,
          `a foreign-entity department is an unresolvable reference, never a legal write — got ${response.status} (${response.text})`,
        ).not.toBe(201)
        expect(response.status, `expected 422 ValidationFailed — got ${response.status} (${response.text})`).toBe(
          422,
        )
        const envelope = response.body as ErrorEnvelope
        expect(Object.keys(envelope).toSorted()).toEqual([
          'code',
          'details',
          'message_ar',
          'message_en',
          'trace_id',
        ])
        expect(envelope.code).toBe('ValidationFailed')
        // M3: entity 2's caller cannot resolve ANY of the three (all three scoped lookups —
        // authorisation-support.ts:167-178 — are entity-1 rows), not merely the department.
        const details = envelope.details as { fields: Array<{ path: string }> }
        expect(details.fields.map((f) => f.path).toSorted()).toEqual([
          'department_id',
          'reason_code_id',
          'scope_ref',
        ])

        const { rows } = await ownerPool().query<{ count: string }>(
          'SELECT count(*) FROM overtime_authorization',
        )
        expect(rows[0]?.count, 'no row was written into entity 1 by a caller from entity 2').toBe('0')
      })
    })

    it('CONTROL — the same request as an entity-1 session naming a NONEXISTENT department AND a NONEXISTENT reason code answers the SAME 422 envelope shape, proving "foreign" and "nonexistent" answer identically', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        const { agent } = await app.asStaff()
        const nonExistentDepartmentId = 'T29-PROBE8-NO-SUCH-DEPARTMENT'
        // M3: parallel to the foreign case field-for-field — a REAL reason code here would
        // leave the control with only two `not_found` fields (department_id, scope_ref)
        // against the foreign case's three, proving nothing about "foreign = nonexistent".
        const nonExistentReasonCodeId = 'T29-PROBE8-NO-SUCH-REASON-CODE'

        const response = await agent
          .post('/api/overtime-authorizations')
          .field('scope_kind', 'department_period')
          .field('scope_ref', nonExistentDepartmentId)
          .field('department_id', nonExistentDepartmentId)
          .field('from_date', '2026-08-10')
          .field('to_date', '2026-08-20')
          .field('reason_code_id', nonExistentReasonCodeId)
          .field('requested_by', 'p3-t29-probe8-control-requester')
          .attach(AUTHORIZATION_DOCUMENT_PART, Buffer.from('%PDF-1.4 p3-t29 probe 8 control — not a real PDF'), {
            filename: 'p3-t29-probe8-control.pdf',
            contentType: 'application/pdf',
          })

        expect(response.status, `never 403 — got ${response.status} (${response.text})`).not.toBe(403)
        expect(response.status, `never 201 — got ${response.status} (${response.text})`).not.toBe(201)
        expect(response.status, `expected 422 ValidationFailed — got ${response.status} (${response.text})`).toBe(
          422,
        )
        const envelope = response.body as ErrorEnvelope
        expect(Object.keys(envelope).toSorted()).toEqual([
          'code',
          'details',
          'message_ar',
          'message_en',
          'trace_id',
        ])
        expect(envelope.code).toBe('ValidationFailed')
        const details = envelope.details as { fields: Array<{ path: string }> }
        expect(
          details.fields.map((f) => f.path).toSorted(),
          'the SAME three fields the foreign case above names — "foreign" and "nonexistent" answer identically',
        ).toEqual(['department_id', 'reason_code_id', 'scope_ref'])

        const { rows } = await ownerPool().query<{ count: string }>(
          'SELECT count(*) FROM overtime_authorization',
        )
        expect(rows[0]?.count, 'no row was written for a department that does not exist').toBe('0')
      })
    })

    it('POSITIVE — a create ENTIRELY inside the second entity lands its row there, never in entity 1\'s DEFAULT (P3-FIX-06 part (b), orchestrator review M4)', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        // A world seeded raw, entirely inside the SECOND entity — every successful create
        // elsewhere in this suite lands in entity 1, where the column DEFAULT and the bound
        // value coincide and so cannot tell them apart. This is the one probe that can.
        const clientId = 'T29-E2-CLIENT-1'
        const siteId = 'T29-E2-SITE-1'
        const departmentId = 'T29-E2-DEPT-1'
        const reasonCodeId = 'T29-E2-REASON-1'
        await ownerPool().query(
          `INSERT INTO client (id, legal_entity_id, code, name_ar, name_en, status, created_by)
           VALUES ($1, $2, 'T29-E2-CLIENT', 'عميل الكيان الثاني', 'Second Entity Client', 'active', 'p3-t29-fixture')`,
          [clientId, second.id],
        )
        await ownerPool().query(
          `INSERT INTO site (id, legal_entity_id, client_id, code, name_ar, name_en, created_by)
           VALUES ($1, $2, $3, 'T29-E2-SITE', 'موقع الكيان الثاني', 'Second Entity Site', 'p3-t29-fixture')`,
          [siteId, second.id, clientId],
        )
        await ownerPool().query(
          `INSERT INTO department (id, legal_entity_id, site_id, code, name_ar, opened_on, created_by)
           VALUES ($1, $2, $3, 'T29-E2-DEPT', 'قسم الكيان الثاني', DATE '2020-01-01', 'p3-t29-fixture')`,
          [departmentId, second.id, siteId],
        )
        await ownerPool().query(
          `INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar, requires_note)
           VALUES ($1, $2, 'attendance', 'T29E2REASON', 'سبب الكيان الثاني', false)`,
          [reasonCodeId, second.id],
        )

        const { agent } = await app.asStaffOf(second.id)
        const response = await agent
          .post('/api/overtime-authorizations')
          .field('scope_kind', 'department_period')
          .field('scope_ref', departmentId)
          .field('department_id', departmentId)
          .field('from_date', '2026-08-10')
          .field('to_date', '2026-08-20')
          .field('reason_code_id', reasonCodeId)
          .field('requested_by', 'p3-t29-probe8-positive-requester')
          .attach(AUTHORIZATION_DOCUMENT_PART, Buffer.from('%PDF-1.4 p3-t29 positive-write probe — not a real PDF'), {
            filename: 'p3-t29-positive.pdf',
            contentType: 'application/pdf',
          })

        expect(response.status, `expected 201 — got ${response.status} (${response.text})`).toBe(201)
        const body = response.body as { id?: string }
        expect(body.id, `no id on the response — got ${response.status} (${response.text})`).toBeTruthy()
        if (!body.id) return

        const { rows } = await ownerPool().query<{ legal_entity_id: string }>(
          'SELECT legal_entity_id FROM overtime_authorization WHERE id = $1',
          [body.id],
        )
        expect(
          rows[0]?.legal_entity_id,
          'bound EXPLICITLY to the resolved department\'s own entity — never the column DEFAULT (which is entity 1)',
        ).toBe(second.id)
      })
    })
  })
})
