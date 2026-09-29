import { createHash } from 'node:crypto'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  OCR_SUGGESTION_FIELDS,
  type CreateOnboardingInput,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createOnboardingService,
  createStubOcrAssist,
  type ObjectStore,
  type StoredObjectRef,
  type UploadedFile,
} from '../../../src/kernel/identity/onboarding/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  seedLookupsFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
  type LookupsFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity } from '../../support/app.js'
import { onboardingCandidates } from '../../../src/kernel/identity/onboarding/candidates.js'
import { buildScopeContext } from '../../../src/kernel/iam/index.js'
import { seedSession, seedUser } from '../../fixtures/p0/index.js'
import { allowedPermissions } from '../../authz/matrix.js'

/**
 * Phase-1 exit gate — gate.md §2, row `gates/p1/onboarding.spec.ts`, `FR-EMP-8`:
 *
 * > documents land in the ObjectStore and `person_document`; OCR stub suggestions
 * > populate `ocr_suggestions`; reject requires a reason
 *
 * ## E-7 is a handover between two people who never meet
 *
 * A site engineer stands in the field with a tablet and photographs a man's identity
 * document; HR sits at a desk and decides whether that man becomes an employee. The
 * `onboarding_draft` is the handover, and each of the three clauses above is one thing
 * that must survive it.
 *
 *   **The bytes and the row go to different places.** The photograph goes to the
 *   ObjectStore — a volume on a disk separate from the database's (PD-2, third meeting
 *   §5.5) — and `person_document` keeps only the key. A single VPS has no MinIO, and a
 *   database disk that fills with photographs of identity documents is an outage that
 *   takes payroll with it.
 *
 *   **OCR fills a form; it does not write a person.** Every suggestion carries a
 *   confidence and an `accepted` flag precisely so that the engineer confirms a weak
 *   reading before it becomes somebody's national id. A suggestion is never a verdict,
 *   whatever the number says — and the Civil Status API remains a flag with NO
 *   implementation, because a plausible stub behind a flag is indistinguishable at the
 *   screen from a working integration.
 *
 *   **A rejection has to tell the far end what to do.** The engineer is on a site and
 *   the document he photographed is in his hand for another five minutes. «مرفوض» sends
 *   him nothing; «الصورة غير واضحة» sends him back to the man. §5.8 makes the reason
 *   mandatory, `reasonText` gives it a floor, and `onboarding_draft_rejection_has_reason`
 *   says the same thing again in the schema.
 *
 * ## THE OBJECTSTORE DOES NOT EXIST YET — P1-T10 MUST BUILD IT
 *
 * `api/src/kernel/identity/onboarding/index.ts` declares `ObjectStore` as a PORT and
 * ships no implementation: phase 0 landed the DECISION and the ledger table
 * (`stored_object`, migration 0008) and no TypeScript module behind it. So this spec
 * supplies a recording double that satisfies the port exactly — it writes the ledger row
 * the way the port's own contract says `put()` does, and remembers the bytes it was
 * handed — and the assertions are about what the SERVICE did with it.
 *
 * That is not a substitute for the adapter. P1-T10 owes the real thing: bytes onto the
 * configured volume, then the `stored_object` row, in that order, under a bucket and a
 * key the service never invents twice. When it lands it should satisfy this same
 * interface, and the interface declaration should move to `platform/objects/` — one
 * definition, not two that drift.
 *
 * Red until P1-T10. The first thing to throw is `createStubOcrAssist()` —
 * `P1-T10 has not run: the OCR stub is declared but not implemented` — and that is the
 * correct red: the service takes both dependencies and the OCR stub is the only
 * implementation phase 1 ships. Three assertions in this file are GREEN today and say so
 * where they sit; they cover the halves that migrations 0008 and 0104 already own.
 *
 * Anchors: FR-EMP-8; phase-1 spec §1.3, §2.4, §7; PD-2; §5.8; migrations 0008
 * (`stored_object`) and 0104 (`person_document`, `onboarding_draft`).
 */

const ACTOR = 'p1-t10-site-engineer'
const HR = 'p1-t10-hr-reviewer'

/** The man E-7 is capturing. `hire_date` is required although almost nothing else is. */
const HIRE_DATE = '2026-05-10'

/** The tablet's own JPEG header. A client-declared type is a claim; this is the fact. */
const PART_CONTENT_TYPE = 'image/jpeg'

/** «الصورة غير واضحة» — a reason the engineer can act on, and long enough to mean it. */
const REJECTION_REASON = 'صورة الهوية غير واضحة، أعد التصوير بإضاءة أفضل'

type Fixture = { org: OrgFixture; lookups: LookupsFixture }

type RecordedPut = {
  bucket: string
  bytes: Uint8Array
  contentType: string
  originalName: string | null
  uploadedBy: string
  ref: StoredObjectRef
}

type RecordingStore = ObjectStore & { readonly puts: readonly RecordedPut[] }

/**
 * The ObjectStore port, satisfied by a double that records what it was handed.
 *
 * It writes the `stored_object` ledger row because the port's own contract says `put()`
 * does — "the bytes to the volume and the `stored_object` ledger row, in that order" —
 * and because `person_document.object_key` REFERENCES `stored_object(key)`, so a double
 * that skipped it would turn every upload into a foreign-key error and tell us nothing
 * about the service.
 *
 * The bytes are kept in a Map rather than written anywhere: this file asserts that they
 * reached the port and never reached the database, and a double that wrote them to disk
 * would be testing the double.
 */
function recordingObjectStore(): RecordingStore {
  const puts: RecordedPut[] = []
  const volume = new Map<string, { bytes: Uint8Array; contentType: string }>()

  return {
    puts,
    async put(input: {
      bucket: string
      file: UploadedFile
      uploadedBy: string
    }): Promise<StoredObjectRef> {
      const sha256 = createHash('sha256').update(input.file.bytes).digest('hex')
      const key = `${input.bucket}/${sha256.slice(0, 24)}`
      const ref: StoredObjectRef = {
        key,
        bucket: input.bucket,
        sha256,
        sizeBytes: input.file.bytes.byteLength,
        contentType: input.file.contentType,
      }
      volume.set(key, { bytes: input.file.bytes, contentType: input.file.contentType })
      await ownerPool().query(
        `INSERT INTO stored_object
           (key, bucket, sha256, size_bytes, content_type, original_name, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (key) DO NOTHING`,
        [
          key,
          input.bucket,
          sha256,
          ref.sizeBytes,
          input.file.contentType,
          input.file.originalName,
          input.uploadedBy,
        ],
      )
      puts.push({
        bucket: input.bucket,
        bytes: input.file.bytes,
        contentType: input.file.contentType,
        originalName: input.file.originalName,
        uploadedBy: input.uploadedBy,
        ref,
      })
      return ref
    },
    async get(key: string): Promise<{ bytes: Uint8Array; contentType: string }> {
      const stored = volume.get(key)
      if (!stored) throw new Error(`object store: no object at ${key}`)
      return stored
    },
  }
}

/** The photographed id, as bytes. Small on purpose: the ceiling is 10 MB, not the point. */
function idPhoto(): UploadedFile {
  return {
    bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
    contentType: PART_CONTENT_TYPE,
    originalName: 'id-front.jpg',
  }
}

async function seedWorld(): Promise<Fixture> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  return { org, lookups }
}

function newDraftInput(fixture: Fixture): CreateOnboardingInput {
  return {
    site_id: fixture.org.siteId,
    name_ar: 'أنس محمود الطراونة',
    name_en: null,
    national_id: null,
    passport_no: null,
    nationality_id: fixture.lookups.nationalityIds[0] ?? null,
    birth_date: null,
    // A10's lesson, as a required field: the Tadamon sheets kept hire dates INSIDE the
    // name string, so nobody could compute end of service. A column that is sometimes
    // absent becomes a column that is parsed out of a name.
    hire_date: HIRE_DATE,
    phone: null,
  }
}

async function countOf(sql: string, params: readonly unknown[] = []): Promise<number> {
  // pg hands counts back as STRINGS; cast and parse rather than compare to a number that
  // could never be equal.
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...params])
  return Number(rows[0]?.count ?? '0')
}

/** Runs something that must be refused, and reports a success as the failure it is. */
async function expectRefusal(run: () => Promise<unknown>): Promise<DomainError> {
  let value: unknown
  try {
    value = await run()
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error(
    `the call returned ${JSON.stringify(value)} instead of refusing; a rejection without ` +
      'a reason is a tablet on a site with nothing to act on',
  )
}

describe('E-7 · a document lands in the ObjectStore and in person_document', () => {
  let fixture: Fixture

  beforeEach(async () => {
    // Seeded per TEST: setup.ts truncates in a `beforeEach`, so anything built once per
    // file is gone before the first assertion.
    fixture = await seedWorld()
  })

  it('hands the bytes to the port and stores only the key on the row', async () => {
    const objects = recordingObjectStore()
    const onboarding = createOnboardingService({ objects, ocr: createStubOcrAssist() })

    const draft = await onboarding.create(newDraftInput(fixture), ACTOR)
    expect(draft.person_name_ar).toBe('أنس محمود الطراونة')
    const file = idPhoto()
    const document = await onboarding.uploadDocument(
      draft.id,
      { kind: 'id_passport', title: null, expires_on: '2031-01-01' },
      file,
      ACTOR,
    )

    // ONE put, with the bytes the caller handed in — byte for byte. A service that
    // re-encoded, resized or truncated the photograph would be storing something other
    // than the evidence the identity was accepted on.
    expect(objects.puts).toHaveLength(1)
    expect(objects.puts[0]?.bytes).toEqual(file.bytes)
    expect(objects.puts[0]?.uploadedBy).toBe(ACTOR)
    expect(objects.puts[0]?.bucket.length, 'the store needs a bucket').toBeGreaterThan(0)

    const key = objects.puts[0]?.ref.key
    expect(document.object_key, 'the row carries the store’s key, not the caller’s').toBe(key)

    const { rows } = await ownerPool().query<{
      person_id: string
      kind: string
      object_key: string
      content_type: string
      uploaded_by: string
      expires_on: string | null
      archived_at: string | null
    }>(
      // `expires_on::text` because the column is a DATE and node-pg hands a DATE back as a
      // JS `Date` in the driver's own timezone — `2031-01-01` arrives as
      // `2030-12-31T21:00:00.000Z` in Asia/Amman, a day earlier than the row says. Every
      // other dated read in this suite already casts; this one did not, and it was
      // asserting the driver's timezone rather than the document's expiry.
      `SELECT person_id, kind, object_key, content_type, uploaded_by,
              expires_on::text AS expires_on, archived_at
         FROM person_document WHERE id = $1`,
      [document.id],
    )
    // The row hangs off the draft's PERSON, not off the draft: the documents survive
    // approval without being moved, which is why the same photograph is still on the
    // man's E-2 file two years later.
    expect(rows[0]?.person_id).toBe(draft.person_id)
    expect(rows[0]?.kind).toBe('id_passport')
    expect(rows[0]?.object_key).toBe(key)
    // The PART's own header, not a client-declared type: the stored object is the fact.
    expect(rows[0]?.content_type).toBe(PART_CONTENT_TYPE)
    expect(rows[0]?.uploaded_by).toBe(ACTOR)
    expect(rows[0]?.expires_on).toBe('2031-01-01')
    expect(rows[0]?.archived_at, 'INV-10: nothing here is ever deleted').toBeNull()
  })

  it('writes the stored_object ledger row the key points at', async () => {
    const objects = recordingObjectStore()
    const onboarding = createOnboardingService({ objects, ocr: createStubOcrAssist() })

    const draft = await onboarding.create(newDraftInput(fixture), ACTOR)
    const file = idPhoto()
    const document = await onboarding.uploadDocument(
      draft.id,
      { kind: 'id_passport', title: null, expires_on: null },
      file,
      ACTOR,
    )

    const { rows } = await ownerPool().query<{
      bucket: string
      sha256: string
      size_bytes: string
      content_type: string
      original_name: string | null
    }>(
      `SELECT bucket, sha256, size_bytes, content_type, original_name
         FROM stored_object WHERE key = $1`,
      [document.object_key],
    )
    expect(rows, 'person_document.object_key REFERENCES stored_object(key)').toHaveLength(1)
    // The digest and the length are the ledger's whole purpose: they are what makes a
    // file on a volume checkable against the row that claims it.
    expect(rows[0]?.sha256).toBe(createHash('sha256').update(file.bytes).digest('hex'))
    expect(Number(rows[0]?.size_bytes ?? '0')).toBe(file.bytes.byteLength)
    expect(rows[0]?.content_type).toBe(PART_CONTENT_TYPE)
    expect(rows[0]?.original_name).toBe('id-front.jpg')
  })

  it('never lets the bytes into the database (PD-2)', async () => {
    // GREEN TODAY — a structural property of migrations 0008 and 0104, asserted here
    // because it is the half of "lands in the ObjectStore" that no service call can show.
    //
    // What fails it: a later migration adding a `bytes BYTEA` column to either table, or
    // the base64 version of the same shortcut — a `content TEXT` that holds a photograph.
    // Both are the easy fix on the afternoon the volume mount is misconfigured, and both
    // end with the database disk full of identity documents.
    const { rows } = await ownerPool().query<{
      table_name: string
      column_name: string
      data_type: string
    }>(
      `SELECT table_name, column_name, data_type
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name IN ('person_document', 'stored_object')
        ORDER BY table_name, column_name`,
    )

    // The anti-vacuity guard every static scan needs: a query that matched nothing passes
    // silently, and a passing scan over zero columns proves nothing at all.
    expect(rows.length, 'the scan found no columns — check the query').toBeGreaterThan(12)

    const binary = rows.filter((row) => row.data_type === 'bytea')
    expect(binary, 'a document’s bytes never live in a column').toEqual([])
    const smuggled = rows.filter((row) =>
      ['bytes', 'blob', 'content', 'data', 'file'].includes(row.column_name),
    )
    expect(smuggled, 'nor base64 in a text column').toEqual([])
  })
})

describe('the OCR stub fills the form and decides nothing', () => {
  let fixture: Fixture

  beforeEach(async () => {
    fixture = await seedWorld()
  })

  it('populates onboarding_draft.ocr_suggestions from the uploaded document', async () => {
    const objects = recordingObjectStore()
    const onboarding = createOnboardingService({ objects, ocr: createStubOcrAssist() })

    const draft = await onboarding.create(newDraftInput(fixture), ACTOR)
    const document = await onboarding.uploadDocument(
      draft.id,
      { kind: 'id_passport', title: null, expires_on: null },
      idPhoto(),
      ACTOR,
    )

    const suggestions = await onboarding.ocr(draft.id, document.id, ACTOR)

    expect(suggestions.document_id, 'suggestions belong to a document, not to a draft').toBe(
      document.id,
    )
    // `stub` until a real provider is adapted. The Civil Status API is a FLAG WITH NO
    // IMPLEMENTATION — no method, no adapter, no branch — because a flag with a plausible
    // stub behind it is indistinguishable at the screen from a working integration, and
    // the first person to discover the difference would be an engineer in the field
    // trusting a national id nobody verified.
    expect(suggestions.provider).toBe('stub')
    expect(suggestions.fields.map((field) => field.field).toSorted()).toEqual(
      [...OCR_SUGGESTION_FIELDS].toSorted(),
    )
    for (const field of suggestions.fields) {
      expect(field.value.length, `${field.field} must carry a reading`).toBeGreaterThan(0)
      expect(field.confidence).toBeGreaterThanOrEqual(0)
      expect(field.confidence).toBeLessThanOrEqual(100)
      // `accepted` is what the ENGINEER sets by confirming. A provider that returned
      // `accepted: true` would have decided, and the confirmation step would exist only
      // on the screen.
      expect(field.accepted, `${field.field} is not accepted until a human accepts it`).toBe(
        false,
      )
    }

    const { rows } = await ownerPool().query<{ ocr_suggestions: unknown }>(
      'SELECT ocr_suggestions FROM onboarding_draft WHERE id = $1',
      [draft.id],
    )
    expect(rows[0]?.ocr_suggestions, 'stored on the draft, not only returned').toEqual(
      suggestions,
    )
  })

  it('does not write the person it read', async () => {
    const objects = recordingObjectStore()
    const onboarding = createOnboardingService({ objects, ocr: createStubOcrAssist() })

    const draft = await onboarding.create(newDraftInput(fixture), ACTOR)
    const document = await onboarding.uploadDocument(
      draft.id,
      { kind: 'id_passport', title: null, expires_on: null },
      idPhoto(),
      ACTOR,
    )
    await onboarding.ocr(draft.id, document.id, ACTOR)

    const { rows } = await ownerPool().query<{
      national_id: string | null
      birth_date: string | null
      name_ar: string
      status: string
      master_job_number: string | null
    }>(
      `SELECT national_id, birth_date, name_ar, status, master_job_number
         FROM person WHERE id = $1`,
      [draft.person_id],
    )
    // The draft was created with no national id and no birth date, and OCR read both.
    // Neither may have landed on the person: `ocr()` fills a form, and the engineer's
    // corrections come back through `update()` with a human behind them.
    expect(rows[0]?.national_id).toBeNull()
    expect(rows[0]?.birth_date).toBeNull()
    expect(rows[0]?.name_ar).toBe('أنس محمود الطراونة')
    // Still a draft, and still without a number: only HR approval assigns one, and a job
    // number a machine could assign is a job number two people can hold (FR-EMP-8;
    // `draft-person-guard.spec.ts` owns the contract half of this).
    expect(rows[0]?.status).toBe('draft')
    expect(rows[0]?.master_job_number).toBeNull()
  })
})

describe('reject requires a reason', () => {
  let fixture: Fixture

  beforeEach(async () => {
    fixture = await seedWorld()
  })

  it('refuses an empty reason and leaves the draft submitted', async () => {
    const objects = recordingObjectStore()
    const onboarding = createOnboardingService({ objects, ocr: createStubOcrAssist() })

    const draft = await onboarding.create(newDraftInput(fixture), ACTOR)
    await onboarding.submit(draft.id, ACTOR)

    const refusal = await expectRefusal(() =>
      onboarding.reject(draft.id, { reason: '' }, HR),
    )

    // 422 `ReasonRequired`, the same refusal every other sensitive action gets (§5.8,
    // `DOMAIN_ERROR_CODES`). Not a generic validation failure: the client renders `code`,
    // and the operator's remedy — type a reason — is specific to this one.
    expect(refusal.status).toBe(422)
    expect(refusal.code).toBe(DOMAIN_ERROR_CODES.ReasonRequired)

    const { rows } = await ownerPool().query<{
      status: string
      rejection_reason: string | null
      reviewed_by: string | null
    }>('SELECT status, rejection_reason, reviewed_by FROM onboarding_draft WHERE id = $1', [
      draft.id,
    ])
    expect(rows[0]?.status, 'a refused rejection is not a rejection').toBe('submitted')
    expect(rows[0]?.rejection_reason).toBeNull()
    expect(rows[0]?.reviewed_by).toBeNull()
  })

  it('refuses a reason that is only whitespace', async () => {
    // «mandatory» has to mean more than a non-empty string, or it becomes «تعديل» —
    // `reasonText`'s own argument, in `packages/contracts/src/common.ts`. A space passes
    // `min(1)` and tells the engineer on the far end exactly as much as nothing does.
    const objects = recordingObjectStore()
    const onboarding = createOnboardingService({ objects, ocr: createStubOcrAssist() })

    const draft = await onboarding.create(newDraftInput(fixture), ACTOR)
    await onboarding.submit(draft.id, ACTOR)

    const refusal = await expectRefusal(() =>
      onboarding.reject(draft.id, { reason: '   ' }, HR),
    )

    expect(refusal.status).toBe(422)
    expect(refusal.code).toBe(DOMAIN_ERROR_CODES.ReasonRequired)
    expect(
      await countOf("SELECT count(*)::text FROM onboarding_draft WHERE status = 'rejected'"),
    ).toBe(0)
  })

  it('records the reason, the reviewer and the time when one is given', async () => {
    const objects = recordingObjectStore()
    const onboarding = createOnboardingService({ objects, ocr: createStubOcrAssist() })

    const draft = await onboarding.create(newDraftInput(fixture), ACTOR)
    await onboarding.submit(draft.id, ACTOR)

    const rejected = await onboarding.reject(draft.id, { reason: REJECTION_REASON }, HR)

    expect(rejected.status).toBe('rejected')
    expect(rejected.rejection_reason).toBe(REJECTION_REASON)

    const { rows } = await ownerPool().query<{
      status: string
      rejection_reason: string | null
      reviewed_by: string | null
      reviewed_at: string | null
    }>(
      `SELECT status, rejection_reason, reviewed_by, reviewed_at
         FROM onboarding_draft WHERE id = $1`,
      [draft.id],
    )
    expect(rows[0]?.status).toBe('rejected')
    expect(rows[0]?.rejection_reason).toBe(REJECTION_REASON)
    // Who refused, and when. The engineer re-photographs and resubmits; without a
    // reviewer on the row there is nobody for him to ask what «غير واضحة» meant.
    expect(rows[0]?.reviewed_by).toBe(HR)
    expect(rows[0]?.reviewed_at).not.toBeNull()
  })

  it('cannot be rejected without a reason at the database either', async () => {
    // GREEN TODAY — `onboarding_draft_rejection_has_reason` landed with migration 0104.
    // Two layers on purpose: the service answers 422 with a code the screen can render,
    // and the CHECK means a path that forgets to ask still cannot write the row. A
    // service check alone is a rule that holds until somebody adds a second write path.
    const person = await seedPersonFixture({
      n: 9,
      nameAr: 'مسودة بلا سبب',
      masterJobNumber: null,
      status: 'draft',
    })
    const draftId = fixtureId('DRAFTX', 9)
    await ownerPool().query(
      `INSERT INTO onboarding_draft (id, person_id, site_id, submitted_by, status, submitted_at)
       VALUES ($1, $2, $3, $4, 'submitted', now())`,
      [draftId, person.id, fixture.org.siteId, ACTOR],
    )

    await expect(
      ownerPool().query(
        `UPDATE onboarding_draft SET status = 'rejected', reviewed_by = $2, reviewed_at = now()
          WHERE id = $1`,
        [draftId, HR],
      ),
      // 23514 — the CHECK, asserted by SQLSTATE rather than by message text.
    ).rejects.toMatchObject({ code: '23514' })

    // …and the same UPDATE with a reason is accepted, which is what makes the refusal a
    // deliberate rule rather than a broken constraint.
    await expect(
      ownerPool().query(
        `UPDATE onboarding_draft
            SET status = 'rejected', rejection_reason = $2, reviewed_by = $3, reviewed_at = now()
          WHERE id = $1`,
        [draftId, REJECTION_REASON, HR],
      ),
    ).resolves.toBeDefined()
  })
})

describe('BD-B09 · scoped same-name evidence before field onboarding', () => {
  it('normalizes Arabic marks, stays in the caller entity, and keeps the merge queue permission separate', async () => {
    const home = await seedOrgFixture()
    const first = await seedPersonFixture({ n: 41, nameAr: 'محمود الشوبكي', masterJobNumber: '82402' })
    const second = await seedPersonFixture({ n: 42, nameAr: 'محمود الشوبكي', masterJobNumber: '82403' })
    const otherEntity = await seedSecondLegalEntity()
    await ownerPool().query('UPDATE person SET legal_entity_id = $2 WHERE id = $1', [second.id, otherEntity.id])
    const app = await createTestApp()
    try {
      const { agent } = await app.asStaffWith(['identity.onboarding.create'])
      const response = await agent.get('/api/onboarding/candidates').query({ name_ar: 'مَحمود   الشوبكي' })
      expect(response.status).toBe(200)
      expect(response.body.rows).toEqual([{
        id: first.id,
        name_ar: 'محمود الشوبكي',
        master_job_number: '82402',
        status: 'active',
      }])
      expect(response.body.total_row_count).toBe(1)

      const mergeOnly = await app.asStaffWith(['identity.merge.read'])
      expect((await mergeOnly.agent.get('/api/onboarding/candidates').query({ name_ar: 'محمود الشوبكي' })).status).toBe(403)
    } finally {
      await app.close()
      await ownerPool().query('UPDATE person SET legal_entity_id = $2 WHERE id = $1', [second.id, home.legalEntityId])
      await otherEntity.cleanup()
    }
  })

  it('does not expose even a name-match count when name visibility is hidden', async () => {
    const legalEntityId = (await seedOrgFixture()).legalEntityId
    await seedPersonFixture({ n: 43, nameAr: 'محمود الشوبكي' })
    const user = await seedUser({
      login: 'onboarding-candidate-hidden',
      roles: [{ code: 'site_manager', permissions: [...allowedPermissions('site_manager')] }],
      scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    })
    const ctx = await buildScopeContext(await seedSession(user.id, { realm: 'staff' }), '2026-05-15')
    ctx.fieldVisibility = { ...ctx.fieldVisibility, person: { ...ctx.fieldVisibility?.person, name_ar: 'hidden' } }
    expect(await onboardingCandidates('محمود الشوبكي', ctx)).toEqual({ rows: [], total_row_count: 0 })
  })

  it('limits same-name evidence to contracts in the caller site scope', async () => {
    const site = await seedOrgFixture({ n: 1 })
    const elsewhere = await seedOrgFixture({ n: 2 })
    const lookups = await seedLookupsFixture({ commercialContractId: site.commercialContractId })
    const visible = await seedPersonFixture({ n: 44, nameAr: 'محمود الشوبكي' })
    const hidden = await seedPersonFixture({ n: 45, nameAr: 'محمود الشوبكي' })
    await seedContractFixture({ n: 44, personId: visible.id, siteId: site.siteId, departmentId: site.openDepartmentId, jobTitleId: lookups.jobTitleIds[0] })
    await seedContractFixture({ n: 45, personId: hidden.id, siteId: elsewhere.siteId, departmentId: elsewhere.openDepartmentId, jobTitleId: lookups.jobTitleIds[0] })
    const user = await seedUser({
      login: 'onboarding-candidate-site',
      roles: [{ code: 'site_manager', permissions: [...allowedPermissions('site_manager')] }],
      scopes: [{ kind: 'site', ref: site.siteId }],
    })
    const ctx = await buildScopeContext(await seedSession(user.id, { realm: 'staff' }), '2026-05-15')
    const result = await onboardingCandidates('محمود الشوبكي', ctx)
    expect(result.rows.map((row) => row.id)).toEqual([visible.id])
    expect(result.total_row_count).toBe(1)
  })
})
