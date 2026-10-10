import { AUTHORIZATION_DOCUMENT_PART } from '@tajwal/contracts'
import type { ApplyPasteInput, ErrorEnvelope, PasteDiffPreview, PasteInput } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedSiteGeoFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  ensureDeviceFixture,
  ensureSyncDeviceClientFixture,
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedImportBatchFixture,
  seedOvertimeAuthorizationFixture,
  seedPunchEventsFixture,
  seedReferenceSliceFixture,
  seedReviewQueueItemFixture,
  withAttendanceSettings,
  buildCsvUploadFixture,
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
 * `GET /api/overtime/unauthorised` (not by id). P3-T28 adds the revoke probe below when it
 * registers `POST /api/overtime-authorizations/{id}/revoke` (PD-343).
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

  it('GET /api/persons?include_drafts=true — an unfiltered list contains only the caller legal entity (P3-FIX-10, PD-310)', async () => {
    const own = await seedPersonFixture({
      n: 310,
      nameAr: 'عامل الكيان الأول',
      masterJobNumber: 'P3-FIX-10-OWN',
      nationalId: '9931000000',
    })
    const foreignId = 'P3-FIX-10-FOREIGN-PERSON'
    await ownerPool().query(
      `INSERT INTO person
         (id, legal_entity_id, master_job_number, name_ar, hire_date, status)
       VALUES ($1, $2, 'P3-FIX-10-FOREIGN', 'عامل الكيان الثاني', '2026-01-01'::date, 'active')`,
      [foreignId, second.id],
    )

    try {
      // POSITIVE CONTROL: the same unfiltered shape must return entity 1's own row.
      const control = await app.asStaff()
      const controlResponse = await control.agent.get('/api/persons').query({ include_drafts: 'true' })
      expect(controlResponse.status, controlResponse.text).toBe(200)
      expect(controlResponse.body).toMatchObject({
        rows: [{ id: own.id }],
        total_row_count: 1,
      })

      // PD-310: `FILTER (WHERE ...)` must not trick `scoped()` into attaching this
      // entity predicate to the final LEFT JOIN. The second caller sees only its row.
      const { agent } = await app.asStaffOf(second.id)
      const response = await agent.get('/api/persons').query({ include_drafts: 'true' })
      expect(response.status, response.text).toBe(200)
      expect(response.body).toMatchObject({
        rows: [{ id: foreignId }],
        total_row_count: 1,
      })
    } finally {
      // `legal_entity` survives the per-test truncation; do not leave a person that
      // would block `second.cleanup()` if this happens to be the file's last test.
      await ownerPool().query('DELETE FROM person WHERE id = $1', [foreignId])
    }
  })

  it('POST /api/punches/pair — an in_event_id in the first entity is 404 to a caller in the second (findPunchById, punches.service.ts:141-150)', async () => {
    // MA-4: a repair needs a punch resolved to a person with a contract effective on the day
    // and a live `attendance_correction` reason — the probe's control must pass those checks
    // so the second entity's 404 is the tenancy refusal, not a validation one.
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = DATE '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
    const org = await seedOrgFixture({ n: 2901 })
    const person = await seedPersonFixture({ n: 2901, nameAr: 'مجس الإصلاح' })
    await seedContractFixture({ n: 2901, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId })
    const batch = await seedImportBatchFixture({ siteId: org.siteId })
    const { events } = await seedPunchEventsFixture(
      batch.id,
      [
        {
          deviceSerial: 'T29-PROBE-DEVICE-1',
          rawBadge: 'T29-PROBE-BADGE-1',
          punchedAt: '2026-08-10T05:00:00Z',
          punchState: 'check_in',
          entryDateProvisional: '2026-08-10',
          cleaningState: 'kept' as const,
          personId: person.id,
          resolutionStatus: 'resolved' as const,
          resolutionReason: 'matched_identifier' as const,
        },
      ],
      { deviceSiteId: org.siteId },
    )
    const inEventId = events[0]?.id
    if (!inEventId) throw new Error('fixture bug: seedPunchEventsFixture returned no event')
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'T29PROBE1' })
    const body = {
      in_event_id: inEventId,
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

  it('POST /api/imports — `device_id` is a by-id read: an entity-2 session naming entity 1\'s device answers 404, never a 201 that drives the pipeline in the wrong entity (P3-T24 review, PD-231/PD-232)', async () => {
    // Before the P3-T24 delta, `getDeviceById` (import.service.ts) carried no entity predicate,
    // and once upload() ran the whole pipeline (PD-284/PD-285) an entity-1 session naming an
    // entity-2 device resolved an entity-2 person and raised a queue item in entity 1 naming
    // it. The device is the SUBJECT the route addresses by id — probed like every other one.
    const org = await seedOrgFixture()
    const device = await ensureDeviceFixture('T29-PROBE-IMPORT-DEV', { siteId: org.siteId })
    const file = buildCsvUploadFixture([
      { biotime_id: '424242', date: '2026-08-10', time: '07:00:00', punch_state: 'Check In', serial: 'T29-PROBE-IMPORT-DEV' },
      { biotime_id: '424242', date: '2026-08-10', time: '15:00:00', punch_state: 'Check Out', serial: 'T29-PROBE-IMPORT-DEV' },
    ])

    // POSITIVE CONTROL (M2): the same upload as an entity-1 session is accepted (201).
    const control = await app.asStaff()
    const controlResponse = await control.agent
      .post('/api/imports')
      .field('source_kind', 'csv_upload')
      .field('device_id', device.id)
      .attach('file', file.buffer, file.filename)
    expect(
      controlResponse.status,
      `control: expected 201 — got ${controlResponse.status} (${controlResponse.text})`,
    ).toBe(201)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent
      .post('/api/imports')
      .field('source_kind', 'csv_upload')
      .field('device_id', device.id)
      .attach('file', file.buffer, file.filename)
    expectTenancy404(response, 'POST /api/imports (device_id)')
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
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'T29SYNC' })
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
        reason_code_id: reasonCodeId,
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
        const reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'T29PROBE8' })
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
        // M3: entity 2's caller cannot resolve ANY of the four (all four scoped lookups —
        // authorisation-support.ts:167-178 — are entity-1 rows, or in requested_by's case
        // simply never seeded), not merely the department. R2-006 added the fourth: `requested_by`
        // is now checked for existence too (a real staff user_account), the same reason the
        // other three already were — a person id (A-17's own former bug) used to sail through
        // this exact probe silently.
        const details = envelope.details as { fields: Array<{ path: string }> }
        expect(details.fields.map((f) => f.path).toSorted()).toEqual([
          'department_id',
          'reason_code_id',
          'requested_by',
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
        // against the foreign case's four, proving nothing about "foreign = nonexistent".
        const nonExistentReasonCodeId = 'T29-PROBE8-NO-SUCH-REASON-CODE'
        // R2-006: requested_by is checked for existence too now — a fourth `not_found`
        // field, parallel to the foreign case above.
        const nonExistentRequestedBy = 'T29-PROBE8-NO-SUCH-REQUESTER'

        const response = await agent
          .post('/api/overtime-authorizations')
          .field('scope_kind', 'department_period')
          .field('scope_ref', nonExistentDepartmentId)
          .field('department_id', nonExistentDepartmentId)
          .field('from_date', '2026-08-10')
          .field('to_date', '2026-08-20')
          .field('reason_code_id', nonExistentReasonCodeId)
          .field('requested_by', nonExistentRequestedBy)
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
          'the SAME four fields the foreign case above names — "foreign" and "nonexistent" answer identically',
        ).toEqual(['department_id', 'reason_code_id', 'requested_by', 'scope_ref'])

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
          `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
           VALUES ($1, $2, $3, 'T29-E2-DEPT', 'قسم الكيان الثاني', DATE '2020-01-01', 'p3-t29-fixture')`,
          [departmentId, second.id, siteId],
        )
        await ownerPool().query(
          `INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar, requires_note)
           VALUES ($1, $2, 'overtime_authorization', 'T29E2REASON', 'سبب الكيان الثاني', false)`,
          [reasonCodeId, second.id],
        )
        // R2-006: requested_by now names a real staff user_account, and (S1) it must
        // resolve in the SAME legal entity as department_id — seeded raw here, entirely
        // inside the second entity, the same reason the four rows above are.
        const requestedById = 'T29-E2-REQUESTER-1'
        await ownerPool().query(
          `INSERT INTO user_account (id, legal_entity_id, realm, login, display_name, status, created_by)
           VALUES ($1, $2, 'staff', 'p3-t29-e2-requester', 'طالب الكيان الثاني', 'active', 'p3-t29-fixture')`,
          [requestedById, second.id],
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
          .field('requested_by', requestedById)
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

  it('POST /api/overtime-authorizations/{id}/revoke — CONTROL then a second-entity caller gets the same 404 as a missing id (P3-T28, PD-343)', async () => {
    const org = await seedOrgFixture()
    const authorisation = await seedOvertimeAuthorizationFixture({
      departmentId: org.openDepartmentId,
      fromDate: '2026-08-01',
      toDate: '2026-08-31',
      requestedBy: 'p3-t29-revoke-requester',
      authorisedBy: 'p3-t29-revoke-authoriser',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'T29PROBEREVOKE' })
    const body = { reason_code_id: reasonCodeId, note: 'entity-one control' }

    // POSITIVE CONTROL FIRST (PD-191): the route exists and its own entity can mutate the row.
    const control = await app.asStaff()
    const controlResponse = await control.agent
      .post(`/api/overtime-authorizations/${authorisation.id}/revoke`)
      .send(body)
    expect(
      controlResponse.status,
      `control: expected 200 — got ${controlResponse.status} (${controlResponse.text})`,
    ).toBe(200)

    // The same id remains a real entity-1 row after revocation (INV-10). An unscoped reader
    // can therefore still see it; only the legal-entity predicate makes this a 404.
    const { agent } = await app.asStaffOf(second.id)
    const response = await agent
      .post(`/api/overtime-authorizations/${authorisation.id}/revoke`)
      .send(body)
    expectTenancy404(response, 'POST /api/overtime-authorizations/{id}/revoke')
  })

  /**
   * B4 (PD-191, ORCHESTRATION §2.5 A) — the probes for every by-id route sub-wave C
   * registers, added RED before any of P3-T11a/T11b/T11c/T12a/T12b dispatches, exactly as
   * P3-T29 did for wave 1A and sub-wave B's routes above. This describe registers NO route
   * itself (the task's own "Tenancy" line).
   *
   * EVERY PROBE HERE CARRIES A CONTROL FIRST, but of a different shape than the nine landed
   * probes above: those routes are already registered, so their control proves a SUCCESS
   * status; these routes are not registered yet, so the control instead asserts the FUTURE
   * fact — `!== 404` — which today's real answer (404, unregistered) fails. That failure IS
   * this section's sanctioned red (ORCHESTRATION §2.5 A: "a 404 on an unregistered route"),
   * and it is why the foreign-entity assertion below each control never runs today — same
   * shape as every other T08/T11/T12 falsifier in this wave, documenting tomorrow rather
   * than describing today.
   */
  describe('sub-wave C — routes that land in this wave (red until they do)', () => {
    it('PUT /api/attendance/{id} — CONTROL then the foreign call (red until P3-T11b lands)', async () => {
      const contract = await seedContractFixture()
      if (contract.departmentId === null) {
        throw new Error('fixture bug: seedContractFixture returned a NULL departmentId')
      }
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId: contract.departmentId,
        entryDate: '2026-08-19',
        deviceSeconds: 8 * 3_600,
      })
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'T29PROBE9' })
      // PD-673 R8: `adjustRecordSchema` is the re-time body now — no `to_seconds`, and `kind`
      // excludes 'grace' AND 'correction'. `repair` is the kind the from-to arm persists
      // (PD-619's neutral fold row) and needs no BR-16 note, so the probe stays a probe: the
      // only thing under test is that the FOREIGN call is a tenancy 404, not that the body is
      // a legal one. 08:00 → 08:15 states the same quarter-hour the old `8 h + 900 s` asked for.
      const body = {
        kind: 'repair',
        in_at: '08:00',
        out_at: '08:15',
        reason_code_id: reasonCodeId,
        expected_version: record.version,
      }

      const control = await app.asStaff()
      const controlResponse = await control.agent.put(`/api/attendance/${record.id}`).send(body)
      expect(
        controlResponse.status,
        'route not registered yet — red for the right reason until P3-T11b/T11c/T12a/T12b lands',
      ).not.toBe(404)

      const { agent } = await app.asStaffOf(second.id)
      const response = await agent.put(`/api/attendance/${record.id}`).send(body)
      expectTenancy404(response, 'PUT /api/attendance/{id}')
    })

    it('POST /api/attendance/{id}/accept-out-of-roster — CONTROL then the foreign call (red until P3-T11b lands)', async () => {
      const contract = await seedContractFixture()
      if (contract.departmentId === null) {
        throw new Error('fixture bug: seedContractFixture returned a NULL departmentId')
      }
      // No seedRosterCoverFixture call: with no roster at all for this contract/date, 0301's
      // statement trigger lands out_of_roster = true — the precondition this route exists
      // for (record.ts:549-552, acceptOutOfRosterSchema).
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId: contract.departmentId,
        entryDate: '2026-08-20',
        deviceSeconds: 8 * 3_600,
      })
      expect(
        record.outOfRoster,
        'accept-out-of-roster only means something on an out-of-roster record',
      ).toBe(true)
      const body = { reason_code_id: null, note: null }

      const control = await app.asStaff()
      const controlResponse = await control.agent
        .post(`/api/attendance/${record.id}/accept-out-of-roster`)
        .send(body)
      expect(
        controlResponse.status,
        'route not registered yet — red for the right reason until P3-T11b/T11c/T12a/T12b lands',
      ).not.toBe(404)

      const { agent } = await app.asStaffOf(second.id)
      const response = await agent.post(`/api/attendance/${record.id}/accept-out-of-roster`).send(body)
      expectTenancy404(response, 'POST /api/attendance/{id}/accept-out-of-roster')
    })

    it('POST /api/attendance/paste/{diff_id}/apply — a REAL, minted diff id: CONTROL (preview), the foreign apply, then the same-entity apply proving the diff was real (red until P3-T11c lands)', async () => {
      // B2 (review): there is no `paste_diff` table — the diff is server-HELD state, not a
      // row — so an unminted id could only ever 404 for "no such diff", proving nothing about
      // tenancy. The id is therefore minted for real: entity-1 seeds a covered record and
      // PREVIEWS a paste over it (the same shape paste-diff-applies-nothing.spec.ts:280-330,
      // grid.ts:436-469 use), and `diff.diff_id` from that 200 is what both the foreign and
      // the same-entity apply below spend.
      const PERIOD = '2026-08'
      const D_ANCHOR = 22
      const ENTRY_DATE = '2026-08-22'
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'T29PROBEPASTE' })

      const contract = await seedContractFixture()
      if (contract.departmentId === null) {
        throw new Error('fixture bug: seedContractFixture returned a NULL departmentId')
      }
      await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
      await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId: contract.departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: 8 * 3_600,
        payableSeconds: 8 * 3_600,
      })

      const pasteBody: PasteInput = {
        department: contract.departmentId,
        period: PERIOD,
        anchor: { employment_contract_id: contract.id, day: D_ANCHOR },
        // A numeric cell over the seeded 8 h record's own day — a `change` row.
        block: [['9']],
        exceptions_only: false,
        reason_code_id: reasonCodeId,
        note: null,
      }

      // CONTROL (preview): entity-1, must not 404 — and, once the route exists, previewing
      // never writes (CONVENTIONS §4), so this is safe to assert as a real 200.
      const control = await app.asStaff()
      const previewResponse = await control.agent.post('/api/attendance/paste').send(pasteBody)
      expect(
        previewResponse.status,
        'route not registered yet — red for the right reason until P3-T11b/T11c/T12a/T12b lands',
      ).not.toBe(404)
      expect(previewResponse.status, `preview: got ${previewResponse.status}`).toBe(200)
      const diff = previewResponse.body as PasteDiffPreview

      const applyBody: ApplyPasteInput = {
        reason_code_id: reasonCodeId,
        note: null,
        expected_change_count: diff.totals.change,
      }

      // The foreign apply, against the REAL minted diff.
      const { agent } = await app.asStaffOf(second.id)
      const response = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send(applyBody)
      expectTenancy404(response, 'POST /api/attendance/paste/{diff_id}/apply')

      // Proves the diff was real, not an artefact of a bad id: the SAME entity-1 session
      // applying the SAME diff must not 404 either. Its own status (200? 409 on a second
      // apply of an already-spent diff?) is T11c's territory, not this probe's — only "not
      // 404" is asserted.
      const sameEntityResponse = await control.agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBody)
      expect(
        sameEntityResponse.status,
        'the diff was real — its own status is P3-T11c\'s, only NOT 404 is asserted here',
      ).not.toBe(404)
    })

    it('POST /api/attendance/paste — P3-FAL-C3b-12: the PREVIEW is entity-scoped — CONTROL, then entity 2 naming entity 1\'s department and anchoring on entity 1\'s contract (404, never 403, never 200)', async () => {
      // The apply probe above spends a minted diff; nothing probed the PREVIEW itself. Today
      // the 404 arrives because the scoped `orderedGridContracts` read (PD-264,
      // grid.service.ts) cannot find the anchor for a foreign caller and `paste.service.ts`'s
      // preview throws "does not exist" — which `notFoundOn404` renders. This probe pins that
      // the load-bearing predicate is the scoped READ, not the permission layer, and that a
      // foreign preview never answers 200 with rows.
      //
      // DIVERGENCE NOTE (C3b review, recorded not repaired): `suggest.service.ts:35` scopes
      // through `scopedByLegalEntity` (reading `ctx.scopes`), while the paste's own
      // `StoredDiff.legalEntityId` is `ctx.legalEntityId` (`paste.service.ts:407`) — a
      // principal whose `scopes` differ from `principal.legalEntityId` gets two different
      // answers from one request, and nothing in the suite constructs one (PD-248 is the
      // parked platform question).
      const PERIOD = '2026-08'
      const D_ANCHOR = 23
      const ENTRY_DATE = '2026-08-23'

      const contract = await seedContractFixture()
      if (contract.departmentId === null) {
        throw new Error('fixture bug: seedContractFixture returned a NULL departmentId')
      }
      await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
      await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId: contract.departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: 8 * 3_600,
        payableSeconds: 8 * 3_600,
      })
      const pasteBody: PasteInput = {
        department: contract.departmentId,
        period: PERIOD,
        anchor: { employment_contract_id: contract.id, day: D_ANCHOR },
        block: [['9']],
        exceptions_only: false,
      }

      // CONTROL: entity 1 previews its own department — 200 with one classified row.
      const control = await app.asStaff()
      const controlResponse = await control.agent.post('/api/attendance/paste').send(pasteBody)
      expect(controlResponse.status, `preview control: got ${controlResponse.status} (${controlResponse.text})`).toBe(200)
      expect((controlResponse.body as PasteDiffPreview).rows).toHaveLength(1)

      // The foreign preview: entity 1's department AND entity 1's contract, from entity 2.
      const { agent } = await app.asStaffOf(second.id)
      const response = await agent.post('/api/attendance/paste').send(pasteBody)
      expectTenancy404(response, 'POST /api/attendance/paste (preview)')
    })

    it('POST /api/devices/{id}/pull — CONTROL then the foreign call (red until P3-T12b lands)', async () => {
      const org = await seedOrgFixture()
      const device = await ensureDeviceFixture('T29-PROBE-PULL-DEVICE', { siteId: org.siteId })
      // triggerDevicePullSchema (device.ts:240-244): strictObject({ period }), nullable,
      // default null — an empty body is the whole legal request.
      const body = {}

      const control = await app.asStaff()
      const controlResponse = await control.agent.post(`/api/devices/${device.id}/pull`).send(body)
      expect(
        controlResponse.status,
        'route not registered yet — red for the right reason until P3-T11b/T11c/T12a/T12b lands',
      ).not.toBe(404)

      const { agent } = await app.asStaffOf(second.id)
      const response = await agent.post(`/api/devices/${device.id}/pull`).send(body)
      expectTenancy404(response, 'POST /api/devices/{id}/pull')
    })

    it('PUT /api/travel-matrix — FAL-7 (PD-223): CONTROL, then both directions of a cross-entity pair (red until P3-T12a lands)', async () => {
      const siteA = await seedSiteGeoFixture({ code: 'T29-PROBE-TM-A' })
      const siteB = await seedSiteGeoFixture({ code: 'T29-PROBE-TM-B' })
      const body = { pairs: [{ site_a: siteA.id, site_b: siteB.id, minimum_minutes: 60 }] }

      const countRows = async (): Promise<string> => {
        const { rows } = await ownerPool().query<{ n: string }>(
          'SELECT count(*)::text AS n FROM travel_time_matrix',
        )
        return rows[0]?.n ?? '0'
      }

      // CONTROL: the same entity-1 pair, as an entity-1 session, must not 404.
      const control = await app.asStaff()
      const controlResponse = await control.agent.put('/api/travel-matrix').send(body)
      expect(
        controlResponse.status,
        'route not registered yet — red for the right reason until P3-T11b/T11c/T12a/T12b lands',
      ).not.toBe(404)

      // B1 (review): the CONTROL itself writes a real row once P3-T12a lands — a bare
      // `count(*) = '0'` asserted after it can never be green. The baseline for the two
      // cross-entity assertions below is therefore taken AFTER the control, not before it.
      const baseline = await countRows()

      // Direction 1 (PD-223): two entity-1 sites, requested by a SECOND-entity session.
      const { agent: secondAgent } = await app.asStaffOf(second.id)
      const foreignCaller = await secondAgent.put('/api/travel-matrix').send(body)
      expectTenancy404(foreignCaller, 'PUT /api/travel-matrix (foreign caller, two entity-1 sites)')
      expect(await countRows(), 'the foreign-caller attempt wrote no row').toBe(baseline)

      // Direction 2 (PD-223, A6): an entity-1 caller pairing an entity-1 site with a site
      // that lives in the SECOND entity (seedSiteGeoFixture's own legalEntityId option).
      const foreignSite = await seedSiteGeoFixture({ code: 'T29-PROBE-TM-C', legalEntityId: second.id })
      const crossBody = { pairs: [{ site_a: siteA.id, site_b: foreignSite.id, minimum_minutes: 45 }] }
      const foreignSiteResponse = await control.agent.put('/api/travel-matrix').send(crossBody)
      expectTenancy404(foreignSiteResponse, 'PUT /api/travel-matrix (entity-1 caller, one foreign site)')
      expect(await countRows(), 'the foreign-site attempt wrote no row either').toBe(baseline)
    })
  })
})
