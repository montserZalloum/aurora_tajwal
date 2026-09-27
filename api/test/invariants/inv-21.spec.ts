import { AUTHORIZATION_DOCUMENT_PART } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createOvertimeAuthorizationService } from '../../src/operations/attendance/index.js'
import { fixtureId, seedReasonCode, seedStoredObjectFixture } from '../fixtures/p0/index.js'
import { seedOrgFixture } from '../fixtures/p1/index.js'
import { seedOvertimeAuthorizationFixture, withAttendanceSettings } from '../fixtures/p3/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * INV-21 — «no overtime authorisation without its document» (PRD-INV-21, PRD.md:946;
 * FR-ATT-6; migration `0303`). `gate.md` §2's row, verbatim: *"INSERT overtime_authorization
 * without document_key raises; the API returns 422 without a file; the object exists before
 * the row within one transaction (a failed store leaves no row)."*
 *
 * (This task's own brief cites `spec.md` §2.13 for this control; `gate.md` §2's inv-21 row
 * itself names no spec section at all — `grep -n "2\.13\|2\.14" gate.md` is empty. The stale
 * pointer is the BRIEF's, not `gate.md`'s. §2.13 is «Review queues»; the overtime-authorisation
 * section is §2.14, `spec.md:387-393`. Reported, not corrected — CONVENTIONS §7 / this task's
 * brief.)
 *
 * ## What this file is really guarding, and what it deliberately is not (PD-152, R-40)
 *
 * `seed-idempotent.spec.ts` already runs against the fully seeded phase-3 estate and already
 * asserts, per CASE:
 *
 *   - `:389-409` — the overtime gate is ON at or before the first seeded `entry_date` (PD-125);
 *   - `:411-421` — every SEEDED authorisation has a document, `count(*) FILTER (WHERE …) = 0`.
 *
 * Both are row-counts over data that file already owns. Re-asserting either here would be the
 * same claim proved twice by two lanes that cannot see each other's diff — the exact hazard
 * PD-152 rules against. So this file's territory is EXACTLY three things, and nothing that
 * reads `legal_entity.ot_authorization_gate_from` or counts seeded rows:
 *
 *   1. THE SCHEMA REFUSAL — an INSERT with no `document_key` raises `23502`; a `document_key`
 *      naming no `stored_object` raises `23503`. The SQLSTATE is asserted, not a bare
 *      `toThrow()` (PD-151: a bare `toThrow` also passes on a fixture error — a bad
 *      `department_id`, an unmet CHECK — which proves nothing about `document_key` at all).
 *   2. THE 422 — `POST /overtime-authorizations` with every field but the document. The
 *      assertion is written as the INVARIANT itself demands it (`gate.md`: "the API returns
 *      422 without a file") and is RED TODAY: no `AttendanceAuthorisationModule` controller
 *      exists yet (T03a registered the module EMPTY on purpose —
 *      `attendance-authorisation.module.ts`'s own header), so the request 404s before any
 *      handler runs, and `expect(…).toBe(422)` fails against that 404. The 404 itself is
 *      verified first, in the real envelope, so the failure below it is legibly "this route
 *      does not exist yet" and not some other breakage — `authorisation.ts:129-136`'s own doc
 *      comment names this file as the one that "asserts both halves: the API's 422 and the
 *      database's refusal of the same INSERT." It turns green the day P3-T10 registers the
 *      controller — `createAuthorizationSchema` validates every field this test sends, so only
 *      the missing document can fail it then.
 *   3. THE WRITE ORDER — "the object exists before the row, within one transaction." 0303's own
 *      comment (`:120-123`) states the guarantee; nothing in the tree can attempt it today
 *      because no service writes either half. The barrel symbol spec §2.14 and §4 name for it,
 *      `OvertimeAuthorizationService`, is asked for and NOT caught:
 *      `createOvertimeAuthorizationService()` throws `owedBy('OvertimeAuthorizationService',
 *      'P3-T10')` the moment it is called, and that uncaught throw is this file's PRINCIPAL
 *      red — not a `toThrow()` assertion that would quietly turn "the write order is unproven"
 *      into a passing test, which is exactly the "present, green and dead" shape B.2's own
 *      comment on `not-implemented.ts` warns a swallowed throw produces.
 *
 * ## Why every `it()` below runs inside `withAttendanceSettings` (PD-148 / R-16)
 *
 * PD-148 (`DECISIONS.md:346`) names `inv-21` among the files where `withAttendanceSettings` /
 * `setAttendanceSettings` is "mandatory," and R-16's evidence is real: `legal_entity` survives
 * truncation (`setup.ts:52`) and `seed-idempotent.spec.ts` leaves
 * `ot_authorization_gate_from = 2026-08-01` for every file that runs after it in the same
 * vitest process. None of the three items this file owns actually READS that column — the
 * schema refusal is a bare INSERT with no policy check behind it, the 422 is a route that does
 * not exist, and the barrel throws before any argument is even examined — but PD-152
 * (`DECISIONS.md:350`) narrows this file's ROW-COUNTING territory only; it says nothing about
 * the helper, and a lane may not read one binding PD as repealing another. So the gate is
 * pinned to a known, stated value (`{ otAuthorizationGateFrom: null }`) for every case below,
 * regardless of what ran before this file in the process. This is verified to be behaviourally
 * a no-op for all three items today — set the column to `2026-08-01` first and every assertion
 * below is unchanged — but PD-148 is complied with rather than argued around, because whether
 * it stays a no-op is not this file's call to make as P3-T10/T11 land. The gate-DATE behaviour
 * itself remains `gate-from-date.spec.ts` and `per-department-policy.spec.ts`'s territory
 * (wave 6) — see PD-158 for the corrected fact (one `legal_entity` row; TAJWAL's OWN gate is
 * what the seed switches on for August, not a second "corpus" entity).
 *
 * ## The migration lines this file's SQLSTATE assertions are pinned to (`0303`, verified)
 *
 *   `:61`  `document_key TEXT NOT NULL REFERENCES stored_object(key)` — both halves of item 1.
 *   `:52`  `department_id TEXT NOT NULL REFERENCES department(id)` — why every row below needs one.
 *   `:63`  `reason_code_id TEXT NOT NULL REFERENCES reason_code(id)`.
 *   `:80`  `overtime_authorization_segregation CHECK (requested_by <> authorised_by)`.
 *   `:95-96` `overtime_authorization_department_scope_agrees` — `scope_ref = department_id`
 *            for `department_period`, which every row below uses.
 *
 * None of these is the invariant under test; they are the OTHER constraints a fixture row
 * must satisfy so that the one refusal under test is the only thing that can fire.
 */

const NOT_NULL_VIOLATION = '23502'
const FOREIGN_KEY_VIOLATION = '23503'

/** The error a statement raised, typed loosely enough to read `pg`'s own fields off it —
 *  `inv-02-no-write-path.spec.ts:236` and `template-version-snapshot.spec.ts:126`'s shape. */
type PgRefusal = { code?: string; column?: string; constraint?: string; message?: string }

/** Runs a statement expected to be REFUSED and hands back what refused it. Throws — failing
 *  the case loudly — if the statement was accepted, so a fixed bug cannot leave this file
 *  silently green for the wrong reason. */
async function refusalOf(run: () => Promise<unknown>): Promise<PgRefusal> {
  try {
    await run()
  } catch (error) {
    return error as PgRefusal
  }
  throw new Error('the statement was accepted — the refusal this case tests for did not happen')
}

/** A department-scoped authorisation over the whole of August, satisfying `0303`'s CHECKs
 *  other than the one column each test below varies. Every field is a plain literal: none of
 *  `requested_by`/`authorised_by` carries an FK (0303 leaves them bare TEXT). */
const FROM_DATE = '2026-08-01'
const TO_DATE = '2026-08-31'
const REQUESTED_BY = 'inv-21-requester'
const AUTHORISED_BY = 'inv-21-authoriser'

describe('INV-21 · the schema refusal (0303) — an authorisation cannot exist without its document', () => {
  let departmentId: string
  let reasonCodeId: string

  beforeEach(async () => {
    const org = await seedOrgFixture()
    departmentId = org.openDepartmentId
    reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'OTAUTH' })
  })

  it('raises 23502 not_null_violation naming document_key when the column is omitted', async () => {
    // PD-148/R-16: pinned rather than left to whatever a prior file in this process leaked
    // (see the file header) — this test does not read the column, but the ruling is not
    // conditional on that.
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const refusal = await refusalOf(() =>
        ownerPool().query(
          `INSERT INTO overtime_authorization
             (id, scope_kind, scope_ref, department_id, from_date, to_date,
              reason_code_id, requested_by, authorised_by)
           VALUES ($1, 'department_period', $2, $2, $3::date, $4::date, $5, $6, $7)`,
          [fixtureId('I21NODOC', 1), departmentId, FROM_DATE, TO_DATE, reasonCodeId, REQUESTED_BY, AUTHORISED_BY],
        ),
      )
      // The column is the assertion; the message is not (a10-structured-hire-dates.spec.ts's
      // own rule for the same shape of case).
      expect(refusal).toMatchObject({ code: NOT_NULL_VIOLATION, column: 'document_key' })
    })
  })

  it('raises 23503 foreign_key_violation when document_key names no stored_object', async () => {
    // PD-148/R-16 — see the header and the note on the previous case.
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const refusal = await refusalOf(() =>
        ownerPool().query(
          `INSERT INTO overtime_authorization
             (id, scope_kind, scope_ref, department_id, from_date, to_date,
              reason_code_id, requested_by, authorised_by, document_key)
           VALUES ($1, 'department_period', $2, $2, $3::date, $4::date, $5, $6, $7, $8)`,
          [
            fixtureId('I21BADDOC', 1),
            departmentId,
            FROM_DATE,
            TO_DATE,
            reasonCodeId,
            REQUESTED_BY,
            AUTHORISED_BY,
            // A key shaped like a real one but never written to `stored_object` — the FK is
            // what turns "somebody typed a string" into "the object actually exists" (0303's
            // own comment on `document_key`, `:59-61`).
            'fixture-objects/inv-21-never-stored.pdf',
          ],
        ),
      )
      // Postgres names an unnamed inline FK `<table>_<column>_fkey` — the same convention
      // `template-version-snapshot.spec.ts:459` cites for `rule_template_id_fkey`.
      expect(refusal).toMatchObject({
        code: FOREIGN_KEY_VIOLATION,
        constraint: 'overtime_authorization_document_key_fkey',
      })
    })
  })

  it('a valid row succeeds: the helper-health control for the two refusals above', async () => {
    // Without this, "refused" above is equally consistent with `overtime_authorization`
    // refusing every insert for some unrelated reason (a bad department, an unmet CHECK on
    // segregation) — which would prove nothing about `document_key` specifically. This is NOT
    // the identical row with only `document_key` changed — it is routed through
    // `seedOvertimeAuthorizationFixture`, whose INSERT differs from the raw ones above in id,
    // status, consumed_seconds and note. The discrimination comes from the SQLSTATE+column
    // pairs asserted above, not from this control; what this control isolates is that the
    // SHARED helper every OTHER phase-3 file trusts still produces a row `0303` accepts.
    // PD-148/R-16 — see the header.
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const stored = await seedStoredObjectFixture()
      const authorisation = await seedOvertimeAuthorizationFixture({
        departmentId,
        fromDate: FROM_DATE,
        toDate: TO_DATE,
        reasonCodeId,
        documentKey: stored.key,
        requestedBy: REQUESTED_BY,
        authorisedBy: AUTHORISED_BY,
      })
      expect(authorisation.documentKey).toBe(stored.key)
    })
  })
})

describe('INV-21 · the 422 without a document (spec §4, `spec.md:447`)', () => {
  let app: TestApp
  let agent: Agent
  let departmentId: string
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    agent = (await app.asStaff()).agent
    const org = await seedOrgFixture()
    departmentId = org.openDepartmentId
    reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'OTAUTH' })
  })

  it(`POST /overtime-authorizations answers 422 for every field but ${AUTHORIZATION_DOCUMENT_PART} — RED until P3-T10 registers the controller`, async () => {
    // PD-148/R-16 — see the header. This route does not exist yet either, so the gate cannot
    // affect this case today, but the ruling is not conditional on that.
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      // Every FIELD `createAuthorizationSchema` (authorisation.ts:159-209) would accept, so
      // that the one thing missing from this request is the document itself — never a field
      // that would ALSO 422 once the controller exists, which would make the assertion prove
      // the wrong half.
      const fields: Record<string, string> = {
        scope_kind: 'department_period',
        scope_ref: departmentId,
        department_id: departmentId,
        from_date: FROM_DATE,
        to_date: TO_DATE,
        reason_code_id: reasonCodeId,
        requested_by: REQUESTED_BY,
      }
      // Self-checking: if the multipart part name ever collided with one of our own field
      // names, sending both would no longer describe "every field but the document."
      expect(Object.keys(fields)).not.toContain(AUTHORIZATION_DOCUMENT_PART)

      let request = agent.post('/api/overtime-authorizations')
      for (const [name, value] of Object.entries(fields)) request = request.field(name, value)
      // Deliberately no `.attach(AUTHORIZATION_DOCUMENT_PART, …)` — this IS "no multipart file
      // part", gate.md's own wording for the row.
      const response = await request

      // SANITY: the outcome is either the router's OWN absence-of-route answer (T03a
      // registered `AttendanceAuthorisationModule` EMPTY on purpose) or the invariant's 422 —
      // never a 500 (a controller that existed but threw, B.4's governing principle) and never
      // 403 (PD-164's warning: `asStaff()` already grants every code in `matrix.ts`,
      // `attendance.ot_authorisation.manage` included, so under-permissioning cannot masquerade
      // as either of this test's outcomes). Written as a set, not a pinned number: pinning 404
      // here would make THIS line — not the invariant assertion below — the one that goes red
      // the day P3-T10 registers the controller and the route starts answering 422, which is
      // the wrong-reason-red PD-164 and handoff B.4:796 exist to prevent.
      expect([404, 422], response.text).toContain(response.status)
      expect(
        response.status,
        'not a permission failure wearing either outcome\'s clothes (PD-164)',
      ).not.toBe(403)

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

      // THE INVARIANT ITSELF, and it FAILS today — `gate.md` §2's row: "the API returns 422
      // without a file." The sanity checks above are what make this failure legible as "the
      // route does not exist yet" rather than a fixture accident: today this is a 404 in the
      // real envelope, not yet the 422 spec §4's row promises once P3-T10 assembles
      // `CreateAuthorizationRequest` and rejects a request with no `document` part before the
      // transaction opens (authorisation.ts:129-136). This is the ONLY assertion in this test
      // that pins the exact status, so it is the only one this file expects to flip from red to
      // green — never to a different red — the day the controller lands.
      expect(
        response.status,
        `INV-21 (gate.md §2): "422 without a file" — got ${response.status} (${response.text}), ` +
          'red until P3-T10 registers AttendanceAuthorisationModule\'s controller',
      ).toBe(422)
    })
  })
})

describe('INV-21 · the write order (§2.14): the object before the row, in one transaction', () => {
  it('asks the barrel for OvertimeAuthorizationService — RED until P3-T10 writes the transaction', async () => {
    // PD-148/R-16 — see the header. `withAttendanceSettings` restores even when `fn()` throws
    // (`sync.ts`'s own contract) and rethrows the ORIGINAL error unchanged, so wrapping this
    // case does not alter what fails it or the message it fails with.
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      // The barrel exports the symbol today — this much is true and passes. What it does NOT
      // yet export is a working implementation of it.
      expect(typeof createOvertimeAuthorizationService, 'the barrel is missing the symbol itself').toBe(
        'function',
      )

      // "The object exists before the row within one transaction (a failed store leaves no
      // row)" cannot be attempted through HTTP (item 2, above, is a 404) and no fixture may
      // hand-roll the object-then-row ordering a service owns (handoff §A.0 item 4) — the
      // barrel symbol spec §2.14 and §4 name for it is the only thing this claim can be asked
      // of. So it is asked, and NOT caught: `owedBy('OvertimeAuthorizationService', 'P3-T10')`
      // throws the instant this line runs, before a single argument is examined, and that
      // uncaught throw failing THIS test is the file's principal red — deliberately not a
      // `toThrow()` assertion, which would catch the same throw and report it as a PASS,
      // turning "the write order is unproven" into a control that is present, green and dead
      // (B.2's own words for exactly this shape).
      createOvertimeAuthorizationService()
    })
  })
})
