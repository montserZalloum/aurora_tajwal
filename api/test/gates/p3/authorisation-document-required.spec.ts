import { AUTHORIZATION_DOCUMENT_PART, Hours } from '@tajwal/contracts'
import type { OvertimeAuthorizationListResponse, OvertimeAuthorizationRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode, seedStoredObjectFixture, seedUser } from '../../fixtures/p0/index.js'
import { seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedOvertimeAuthorizationFixture, withAttendanceSettings } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md`:65 — the row this file shares with `per-department-policy.spec.ts` and
 * `gate-from-date.spec.ts`: *"(see INV-21); department A `required`, B
 * `required_above_threshold(2 h)`, C `not_required` resolve as configured … with
 * `ot_authorization_gate_from = 2026-08-01` [§2's own `2026-09-01` is corrected by `gate.md`
 * §2a's own row, `:108` — no PD number attached; PD-158 (`DECISIONS.md:361`) corrects a
 * different pair of citations, `authorisation.ts:619` and `spec.md:351`, and says nothing
 * about this date], a July record resolves `not_required` … a September one `required`."* This
 * file owns the FIRST clause only — the document requirement itself (third meeting §1.2,
 * `docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md:23-32`; `spec.md:391`, §2.14;
 * FR-ATT-6). The per-department policy split and the gate-from date are the other two
 * files' territory and are not touched here.
 *
 * ## What this file is really guarding, and the boundary that defines it (PD-152, R-40)
 *
 * `inv-21.spec.ts` landed in wave 1 and — per its own header, quoting PD-152
 * (`DECISIONS.md:350`) and R-40 (`docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:1210`)
 * — owns EXACTLY three things: the schema refusal (`23502` on a missing `document_key` at
 * `inv-21.spec.ts:132-150`; `23503` on a key naming no `stored_object` at `:152-183`), the
 * 422 without a multipart part (`:211-306`), and the write order asked of the barrel symbol
 * (`:308-333`, an uncaught `owedBy` throw — never a `toThrow()`, which would report the
 * unproven ordering as a pass). `seed-idempotent.spec.ts:389-408` and `:411-421` already
 * row-count the gate date and the seeded estate's documents; PD-152 forbids re-proving those.
 *
 * So this file's honest territory is what is LEFT: the END-TO-END path over real HTTP — a
 * genuine multipart request carrying a genuine document, the object provably landing in
 * `stored_object` before the row references it, the created authorisation becoming readable
 * through `GET /overtime-authorizations`, and `requested_by ≠ authorised_by` — «a man cannot
 * authorise his own overtime» (third meeting §1.2 line 28: «مستند مرفق … شرط للتفويض»;
 * `authorisation.ts:149-157` names this «the one control that stops a supervisor approving
 * his own overtime», and `0303:80`'s `overtime_authorization_segregation` CHECK is its
 * second line, not its only one — see the note on scope below).
 *
 * ## A scope note the brief invites explicitly: the reverse ordering case is NOT attempted here
 *
 * `0303:119-123`'s own comment on `document_key` states BOTH directions: "a failed store
 * leaves no row, and a rolled-back row leaves an unreferenced object, which is the
 * recoverable half of the two." Case B below proves the FIRST direction end-to-end (nothing
 * is stored when the create is refused before the transaction opens). The SECOND direction —
 * an object that DOES get stored and then the row insert fails on a DOWNSTREAM constraint
 * only the database can catch (`department_id` FK `0303:52`, `reason_code_id` FK `0303:63`,
 * or `overtime_authorization_department_scope_agrees` `0303:95-96`, none of which
 * `createAuthorizationSchema`'s `superRefine` at `authorisation.ts:190-208` pre-validates) —
 * is NOT attempted, because no HTTP status for it is written down anywhere this file can
 * cite: not `spec.md`, not `gate.md`, not `DECISIONS.md`, not the handoff, and not
 * `packages/contracts/src/errors.ts` (`grep -n "Segregation\|DepartmentScope" errors.ts`
 * exits 1 — no such `DomainError` code exists yet for P3-T10 to throw). CONVENTIONS §5's rule
 * against inventing a golden NUMBER applies just as much to inventing a golden STATUS CODE: a
 * test that pinned one would either invent the very design decision P3-T10 is meant to make,
 * or — if it guessed wrong — stay red forever after the feature ships, which is worse than
 * writing nothing. Reported as a gap rather than papered over.
 *
 * ## Why every `it()` runs inside `withAttendanceSettings` (PD-148, R-16)
 *
 * `DECISIONS.md:346` names this file by its own filename among the mandatory callers, and
 * `sync.ts:184-215`'s `withAttendanceSettings` is the set-run-restore helper PD-148 requires.
 * None of the three cases below reads `legal_entity.ot_authorization_gate_from` — CREATE and
 * the segregation refusal do not consult the gate at all, and the direct-seed read-back in
 * case C asserts fields the gate does not touch — but PD-148 is complied with regardless, the
 * same way `inv-21.spec.ts:64-80`'s header explains: a narrowing PD (here, PD-152, about
 * row-counting) does not repeal a different one (PD-148, about a leaking column), and which
 * `legal_entity` value survives from `seed-idempotent.spec.ts` having run earlier in the same
 * vitest process is not this file's call to make. **`packages/contracts/src/attendance/
 * authorisation.ts`'s own `OtAuthorizationGateConfig` doc block was corrected under PD-158 —
 * migration `0003` creates the ONE `legal_entity` row and a second is structurally
 * impossible, and the seed sets THAT row's own gate to `2026-08-01`, switching it ON for
 * August. CITATION DRIFT FOUND WHILE VERIFYING: `DECISIONS.md:361` (PD-158) still points at
 * `authorisation.ts:619` for this text; in the current tree line 619 reads only "migration or
 * seed." — the corrected paragraph itself now runs `authorisation.ts:621-636`. Reported, not
 * fixed (CONVENTIONS §7 / this task's brief forbids editing `DECISIONS.md` here).**
 *
 * ## The contract, never the prose (R-24, PD-159) — and every path starts `/api`
 *
 * Every request shape below is `createAuthorizationSchema` (`authorisation.ts:159-209`, a
 * `strictObject`), never `spec.md` §4's row for `POST /overtime-authorizations` — which is,
 * in this one case, prose that already agrees with the schema field-for-field (unlike T-13's
 * `mismatchQuery` or the travel-matrix body, PD-159's two verified slips). `listAuthorizationsQuerySchema`
 * (`:281-305`) is a plain `z.object`, and its filter is `department`, not `department_id` —
 * a name this file gets from the schema and would have gotten wrong from the table's
 * `?scope=&period=` shorthand. CONVENTIONS §4 and `support/app.ts:125`/`bootstrap.ts:26`:
 * every path below is under `/api`.
 *
 * ## Fixtures used, and one deliberately NOT used for the create path
 *
 * `seedOvertimeAuthorizationFixture` (`attendance-records.ts:1300`) and `seedStoredObjectFixture`
 * (`p0/index.ts:584`) both name this file among their callers in their own doc comments — but
 * only case C below calls them. Cases A and B create their row and their document through the
 * REAL multipart request instead, deliberately: per the brief this file was written against,
 * "the only way to prove the HTTP layer really writes the object before the row is to ask the
 * HTTP layer to do it" — a fixture calling `seedOvertimeAuthorizationFixture` would hand-roll
 * the very ordering this file exists to observe, proving nothing about the route. (CITATION
 * CHECKED AND WITHDRAWN: an earlier draft of this header attributed that rule to `A.0` item 4
 * of the shared-surface doc; item 4, at `shared-surface.md:65`, is actually "a helper that can
 * raise a CHECK must own the CHECK" — about fixtures owning constraint failures, not about
 * ordering. No section of that document states the rule this paragraph needs, so it is argued
 * here on the brief's own terms instead of mis-cited.)
 *
 * ## Where the red comes from
 *
 * `AttendanceAuthorisationModule` (`attendance-authorisation.module.ts`) is registered with
 * `controllers: []` — on purpose, per T03a — so every request below 404s in the real error
 * envelope today. `asStaff()` already grants `attendance.ot_authorisation.manage`
 * (`api/test/authz/matrix.ts:288`, with real allow/deny rows from `:1290`), so a 403 cannot
 * masquerade as either outcome (PD-164). Each case's sanity check is `import-biotime-idempotent
 * .spec.ts:162-168`'s own pattern, copied rather than imported (the house self-contained-spec
 * rule `A.4` states for `formBody`). Each case has exactly one PINNED assertion — the line this
 * file expects to flip red → green the day P3-T10 lands, with no edit to this file — but it does
 * NOT always sit last: in A and C it is checked immediately after `assertSanity`, behind an
 * early `return`, because every assertion after it reads a field (`body.id`, `found.*`) that a
 * 404 body simply does not carry — pinning the status LAST there would fail on that unrelated
 * shape mismatch today and only start exercising the real pin once the route existed. Case B's
 * assertions were written to hold under EITHER sanctioned status (404 or 409 both carry the one
 * error envelope, and no document is stored under either), so its pin stays the final line and
 * needs no guard.
 */

const FROM_DATE = '2026-08-10'
const TO_DATE = '2026-08-20'

/**
 * The sanity check every HTTP case below runs BEFORE its one pinned, future-correct
 * assertion — `inv-21.spec.ts:259-272`'s own pattern, copied per-file by house convention
 * (`A.4`: a helper this shape is written fresh in every spec, never extracted).
 */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    "a controller that exists but throws is not this file's subject (handoff B.4)",
  ).not.toBe(500)
}

describe('authorisation-document-required · the end-to-end path INV-21 leaves to this file (gate.md:65, PD-152)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe('A · the object lands in the store before the row, and the row becomes readable', () => {
    let agent: Agent
    let userAccountId: string
    let departmentId: string
    let reasonCodeId: string

    beforeEach(async () => {
      const staff = await app.asStaff()
      agent = staff.agent
      userAccountId = staff.userAccountId
      const org = await seedOrgFixture()
      departmentId = org.openDepartmentId
      reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'OTAUTH' })
    })

    it('PD-619 refuses an overlapping active department grant with a named 409', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        const requestedBy = (await seedUser({ id: 'p3-ot-overlap-requester' })).id
        const existing = await seedOvertimeAuthorizationFixture({
          departmentId,
          fromDate: FROM_DATE,
          toDate: TO_DATE,
          requestedBy,
          authorisedBy: userAccountId,
        })
        const response = await agent.post('/api/overtime-authorizations')
          .set('Idempotency-Key', 'p3-ot-overlap-create')
          .field('scope_kind', 'department_period')
          .field('scope_ref', departmentId)
          .field('department_id', departmentId)
          .field('from_date', '2026-08-20')
          .field('to_date', '2026-08-21')
          .field('hours_ceiling', '2.00')
          .field('reason_code_id', reasonCodeId)
          .field('requested_by', requestedBy)
          .attach(AUTHORIZATION_DOCUMENT_PART, Buffer.from('%PDF-1.4 overlap witness'), {
            filename: 'overlap.pdf', contentType: 'application/pdf',
          })
        expect(response.status, response.text).toBe(409)
        expect(response.body.code).toBe('OvertimeGrantOverlap')
        const { rows } = await ownerPool().query<{ id: string }>(
          'SELECT id FROM overtime_authorization WHERE scope_kind = $1 AND scope_ref = $2',
          ['department_period', departmentId],
        )
        expect(rows.map((row) => row.id)).toEqual([existing.id])
      })
    })

    it('PD-619 groups person-day and person-period grants for the same person', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        const person = await seedPersonFixture()
        const requestedBy = (await seedUser({ id: 'p3-ot-person-overlap-requester' })).id
        await seedOvertimeAuthorizationFixture({
          scopeKind: 'person_period', scopeRef: person.id, departmentId,
          fromDate: FROM_DATE, toDate: TO_DATE, requestedBy, authorisedBy: userAccountId,
        })
        const response = await agent.post('/api/overtime-authorizations')
          .set('Idempotency-Key', 'p3-ot-person-overlap-create')
          .field('scope_kind', 'person_day')
          .field('scope_ref', person.id)
          .field('department_id', departmentId)
          .field('from_date', '2026-08-15')
          .field('to_date', '2026-08-15')
          .field('reason_code_id', reasonCodeId)
          .field('requested_by', requestedBy)
          .attach(AUTHORIZATION_DOCUMENT_PART, Buffer.from('%PDF-1.4 person overlap'), {
            filename: 'person-overlap.pdf', contentType: 'application/pdf',
          })
        expect(response.status, response.text).toBe(409)
        expect(response.body.code).toBe('OvertimeGrantOverlap')
      })
    })

    it('PD-619 database rail refuses a concurrent-style direct overlapping insert', async () => {
      const existing = await seedOvertimeAuthorizationFixture({
        departmentId, fromDate: FROM_DATE, toDate: TO_DATE,
      })
      await expect(ownerPool().query(
        `INSERT INTO overtime_authorization
           (id, legal_entity_id, scope_kind, scope_ref, department_id, from_date, to_date,
            document_key, reason_code_id, requested_by, authorised_by)
         SELECT 'p3-ot-db-overlap', legal_entity_id, scope_kind, scope_ref, department_id,
                DATE '2026-08-20', DATE '2026-08-21', document_key, reason_code_id,
                requested_by, authorised_by
           FROM overtime_authorization WHERE id = $1`,
        [existing.id],
      )).rejects.toMatchObject({ code: '23P01', constraint: 'overtime_authorization_active_no_overlap' })
    })

    it('PD-619 revoked and expired grants leave the same dates available', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        await seedOvertimeAuthorizationFixture({
          departmentId, fromDate: FROM_DATE, toDate: TO_DATE, status: 'revoked',
        })
        await seedOvertimeAuthorizationFixture({
          departmentId, fromDate: FROM_DATE, toDate: TO_DATE, status: 'expired',
        })
        const requestedBy = (await seedUser({ id: 'p3-ot-past-overlap-requester' })).id
        const response = await agent.post('/api/overtime-authorizations')
          .set('Idempotency-Key', 'p3-ot-past-overlap-create')
          .field('scope_kind', 'department_period')
          .field('scope_ref', departmentId)
          .field('department_id', departmentId)
          .field('from_date', FROM_DATE)
          .field('to_date', TO_DATE)
          .field('reason_code_id', reasonCodeId)
          .field('requested_by', requestedBy)
          .attach(AUTHORIZATION_DOCUMENT_PART, Buffer.from('%PDF-1.4 past grant'), {
            filename: 'past-grant.pdf', contentType: 'application/pdf',
          })
        expect(response.status, response.text).toBe(201)
      })
    })

    it('POST /api/overtime-authorizations with a real document answers 201, and the document is already a real stored_object row — RED until P3-T10 registers the controller', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        // R2-006: `requested_by` now names a real staff `user_account` (the server
        // validates it exists, `assertCreateReferencesResolve`) — never a bare string.
        const REQUESTED_BY = (await seedUser({ id: 'p3-adr-success-requester' })).id
        const HOURS_CEILING = '20.00'
        const originalName = 'p3-adr-success.pdf'
        const documentBytes = Buffer.from(
          '%PDF-1.4 authorisation-document-required success fixture — not a real PDF, just bytes',
        )

        let request = agent
          .post('/api/overtime-authorizations')
          .set('Idempotency-Key', 'p3-adr-success-create')
          .field('scope_kind', 'department_period')
          .field('scope_ref', departmentId)
          .field('department_id', departmentId)
          .field('from_date', FROM_DATE)
          .field('to_date', TO_DATE)
          .field('hours_ceiling', HOURS_CEILING)
          .field('reason_code_id', reasonCodeId)
          .field('requested_by', REQUESTED_BY)
        request = request.attach(AUTHORIZATION_DOCUMENT_PART, documentBytes, {
          filename: originalName,
          contentType: 'application/pdf',
        })
        const response = await request

        // Today this is the router's own absence-of-route answer (empty module, per B.4);
        // once P3-T10 lands it is the row. Never 403, never 500 — see `assertSanity`.
        assertSanity(response, [404, 201])

        // THE PRINCIPAL ASSERTION, checked FIRST — the one line this test expects to flip
        // red → green the day P3-T10 lands, with no edit to this file. It runs before the
        // field checks below on purpose: those depend on a body shape a 404 never carries,
        // so putting the status pin after them would fail on an unrelated line today and
        // silently start passing them, never itself, the day the route exists but a field
        // is wrong — the exact miscategorisation this guard exists to prevent.
        if (response.status !== 201) {
          expect(
            response.status,
            `gate.md §2 / spec.md §2.14: POST /api/overtime-authorizations with a real document — ` +
              `got ${response.status} (${response.text}), red until P3-T10 registers ` +
              "AttendanceAuthorisationModule's controller",
          ).toBe(201)
          return
        }

        const body = response.body as Partial<OvertimeAuthorizationRow>
        expect(body.id, `no id on the response — got ${response.status} ${response.text}`).toBeTruthy()
        expect(
          body.document_key,
          `no document_key on the response — got ${response.status} ${response.text}`,
        ).toBeTruthy()
        if (!body.id || !body.document_key) return

        // The FIELDS `createAuthorizationSchema` accepted, echoed back on the row.
        expect(body.department_id).toBe(departmentId)
        expect(body.scope_kind).toBe('department_period')
        expect(body.scope_ref).toBe(departmentId)
        expect(body.hours_ceiling).toBe(HOURS_CEILING)
        expect(body.requested_by).toBe(REQUESTED_BY)
        // `authorised_by` comes from the SESSION, never from the body (authorisation.ts:149-153)
        // — the field is absent from the request above on purpose.
        expect(body.authorised_by).toBe(userAccountId)
        expect(body.status).toBe('authorised')
        // A brand-new authorisation has consumed nothing, so `remaining` is the whole ceiling
        // in seconds — computed with `Hours`, never `20 * 3600` (no bare arithmetic on hours).
        expect(body.consumed).toEqual({ seconds: 0 })
        expect(body.remaining).toEqual({ seconds: Hours.fromDecimalHours(HOURS_CEILING).seconds })
        // Never deleted (INV-10) and never revoked at creation — all three revocation columns
        // travel together or are all NULL (`0303:81-90`); a fresh row is the NULL branch.
        expect(body.revoked_by).toBeNull()
        expect(body.revoked_at).toBeNull()

        // THE OBJECT LANDED IN THE STORE — read back through `stored_object` directly, never
        // through the response's own say-so, which is the whole point of this assertion.
        const { rows: objectRows } = await ownerPool().query<{
          original_name: string | null
          content_type: string
          size_bytes: string
        }>('SELECT original_name, content_type, size_bytes FROM stored_object WHERE key = $1', [
          body.document_key,
        ])
        expect(
          objectRows,
          `the response named document_key ${body.document_key} with no stored_object row behind it`,
        ).toHaveLength(1)
        expect(objectRows[0]?.original_name).toBe(originalName)
        expect(objectRows[0]?.content_type).toBe('application/pdf')
        // `size_bytes` is BIGINT and arrives as a string (`platform/db/pool.ts`'s INT8 parser);
        // it is a plain byte count, not a duration or money, so a JS number is the right carrier
        // here (`authorisation.ts:364-367`'s own note on `document_size_bytes`).
        expect(Number(objectRows[0]?.size_bytes)).toBe(documentBytes.length)

        // THE ROW REFERENCES IT — the FK the migration's comment calls "what makes 'the object
        // exists' checkable rather than a string somebody typed" (`0303:59-61`).
        const { rows: authRows } = await ownerPool().query<{ document_key: string }>(
          'SELECT document_key FROM overtime_authorization WHERE id = $1',
          [body.id],
        )
        expect(authRows[0]?.document_key).toBe(body.document_key)

        // THE AUTHORISATION BECOMES READABLE — `GET /overtime-authorizations?department=`
        // (`listAuthorizationsQuerySchema`'s real field name, not §4's `?scope=&period=`).
        const list = await agent.get('/api/overtime-authorizations').query({ department: departmentId })
        expect(list.status, `GET /api/overtime-authorizations?department= — got ${list.status} ${list.text}`).toBe(
          200,
        )
        const listBody = list.body as OvertimeAuthorizationListResponse
        expect(listBody.rows.some((row) => row.id === body.id)).toBe(true)
      })
    })
  })

  describe('B · segregation of duties: a man cannot authorise his own overtime (authorisation.ts:149-157)', () => {
    let agent: Agent
    let userAccountId: string
    let departmentId: string
    let reasonCodeId: string

    beforeEach(async () => {
      const staff = await app.asStaff()
      agent = staff.agent
      userAccountId = staff.userAccountId
      const org = await seedOrgFixture()
      departmentId = org.openDepartmentId
      reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'OTAUTH' })
    })

    it('POST with requested_by = the caller\'s own account is refused 409 BEFORE any document is stored — RED until P3-T10 registers the controller', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        // `authorised_by` is never in the body — it comes from the session (the same
        // `userAccountId` `asStaff()` just minted). Naming that SAME account as `requested_by`
        // is exactly "a payload that carried both [could] let a caller nominate himself as the
        // other party" (`authorisation.ts:150-151`) — the control §7.3 and `0303:80`'s
        // `overtime_authorization_segregation` CHECK exist for, from the API side rather than
        // the raw-SQL side `inv-21.spec.ts` does not exercise for this constraint either.
        const originalName = 'p3-adr-segregation.pdf'
        const documentBytes = Buffer.from('%PDF-1.4 authorisation-document-required segregation fixture bytes')

        let request = agent
          .post('/api/overtime-authorizations')
          .set('Idempotency-Key', 'p3-adr-segregation-refusal')
          .field('scope_kind', 'department_period')
          .field('scope_ref', departmentId)
          .field('department_id', departmentId)
          .field('from_date', FROM_DATE)
          .field('to_date', TO_DATE)
          .field('reason_code_id', reasonCodeId)
          .field('requested_by', userAccountId)
        request = request.attach(AUTHORIZATION_DOCUMENT_PART, documentBytes, {
          filename: originalName,
          contentType: 'application/pdf',
        })
        const response = await request

        // Today: the router's own 404 (empty module). Once P3-T10 lands: the documented 409
        // ("refuses with 409 before any object is stored", authorisation.ts:153-154).
        assertSanity(response, [404, 409])

        // The one envelope, whatever raised it (CONVENTIONS §4) — asserted the same way
        // `inv-21.spec.ts:274-289` asserts it for its own 404-or-422 pair.
        const envelope = response.body as {
          code: string
          message_ar: string
          message_en: string
          details: Record<string, unknown>
          trace_id: string
        }
        expect(Object.keys(envelope).toSorted()).toEqual([
          'code',
          'details',
          'message_ar',
          'message_en',
          'trace_id',
        ])
        expect(typeof envelope.code, 'the code is a string, never a bare HTTP number').toBe('string')
        expect(envelope.trace_id, 'a failure with no trace id cannot be looked up later').toBeTruthy()

        // THE FAILURE PATH FOR THE WRITE ORDER: "the object is stored FIRST" — so a request
        // refused BEFORE storage begins must leave no `stored_object` row at all. This is the
        // half of `0303:119-123`'s ordering guarantee this file can prove end-to-end; the
        // OTHER half (a stored object surviving a rolled-back row) is the scope this file's
        // header explicitly declines, for lack of any documented status to pin.
        const { rows: orphanCheck } = await ownerPool().query('SELECT 1 FROM stored_object WHERE original_name = $1', [
          originalName,
        ])
        expect(
          orphanCheck,
          'a document was written to the store for a request the segregation control must refuse before storage',
        ).toHaveLength(0)

        // THE PRINCIPAL ASSERTION.
        expect(
          response.status,
          `authorisation.ts:149-157 / third meeting §1.2: requested_by = authorised_by must be ` +
            `refused — got ${response.status} (${response.text}), red until P3-T10 registers ` +
            "AttendanceAuthorisationModule's controller",
        ).toBe(409)
      })
    })
  })

  describe('C · GET surfaces a row this test never created through HTTP — the joined fields (document_name, document_size_bytes, reason_code_name_ar)', () => {
    let agent: Agent
    let departmentId: string

    beforeEach(async () => {
      agent = (await app.asStaff()).agent
      const org = await seedOrgFixture()
      departmentId = org.openDepartmentId
    })

    it('GET /api/overtime-authorizations?department= answers 200 with the stored_object and reason_code joins correct — RED until P3-T10 registers the controller', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        // Seeded directly (`seedOvertimeAuthorizationFixture` — see the file header on why
        // this is legitimate HERE and not in cases A/B: this test is about the READ path's
        // joins, not about who writes the object, so no ordering claim is being hand-rolled).
        const reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'OTAUTH' })
        const originalName = 'p3-adr-readback.pdf'
        const stored = await seedStoredObjectFixture({
          originalName,
          contentType: 'application/pdf',
          sizeBytes: 4096,
        })
        const HOURS_CEILING = '20.00'
        // A NON-ZERO consumption, so `remaining` is genuinely a subtraction and not merely the
        // ceiling echoed back (case A already covers the zero-consumed shape).
        const consumedSeconds = Hours.fromDecimalHours('8').seconds
        await seedUser({ id: 'p3-adr-readback-requester', login: 'طالب التفويض' })
        await seedUser({ id: 'p3-adr-readback-authoriser', login: 'معتمد التفويض' })
        const authorisation = await seedOvertimeAuthorizationFixture({
          departmentId,
          fromDate: FROM_DATE,
          toDate: TO_DATE,
          reasonCodeId,
          documentKey: stored.key,
          hoursCeiling: HOURS_CEILING,
          consumedSeconds,
          requestedBy: 'p3-adr-readback-requester',
          authorisedBy: 'p3-adr-readback-authoriser',
        })

        const response = await agent.get('/api/overtime-authorizations').query({ department: departmentId })
        assertSanity(response, [404, 200])

        // THE PRINCIPAL ASSERTION, checked FIRST — see case A's identical guard for why: the
        // field checks below depend on a body shape a 404 never carries, so this line, not
        // one of them, must be the one that flips red → green.
        if (response.status !== 200) {
          expect(
            response.status,
            `GET /api/overtime-authorizations?department= — got ${response.status} (${response.text}), ` +
              "red until P3-T10 registers AttendanceAuthorisationModule's controller",
          ).toBe(200)
          return
        }

        const body = response.body as Partial<OvertimeAuthorizationListResponse>
        const found = body.rows?.find((row) => row.id === authorisation.id)
        expect(
          found,
          `authorisation ${authorisation.id} missing from the list — got ${response.status} ${response.text}`,
        ).toBeDefined()
        if (!found) return

        expect(found.document_key).toBe(stored.key)
        // `OvertimeAuthorizationRow.document_name`/`document_size_bytes` are NOT columns —
        // the row's own doc block (`authorisation.ts:333-335`) says they are JOINED from
        // `stored_object`. Asserting the seeded object's own values here, not the
        // authorisation row's, is what makes "joined" checkable rather than assumed.
        expect(found.document_name).toBe(originalName)
        expect(found.document_size_bytes).toBe(4096)
        // Likewise `reason_code_name_ar` is joined from `reason_code`; `seedReasonCode` sets
        // `name_ar` to the code string itself (`p0/index.ts:391-393`), so the code IS the
        // expected Arabic name here.
        expect(found.reason_code_name_ar).toBe('OTAUTH')
        expect(found.hours_ceiling).toBe(HOURS_CEILING)
        expect(found.consumed).toEqual({ seconds: consumedSeconds })
        // `remaining = ceiling − consumed`, via `Hours.sub`, never bare subtraction.
        expect(found.remaining).toEqual({
          seconds: Hours.fromDecimalHours(HOURS_CEILING).sub(Hours.fromSeconds(consumedSeconds)).seconds,
        })
        expect(found.requested_by).toBe('p3-adr-readback-requester')
        expect(found.authorised_by).toBe('p3-adr-readback-authoriser')
        expect(found.requested_by_display_name).toBe('طالب التفويض')
        expect(found.authorised_by_display_name).toBe('معتمد التفويض')
        expect(found.status).toBe('authorised')
      })
    })
  })
})
