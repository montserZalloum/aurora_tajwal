import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Agent } from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * The E-2 file's documents, end to end: what the operator gets to SAY when a scan goes in,
 * and whether anybody can ever get the scan back out (FR-EMP-8, spec §4 and §7).
 *
 * Two defects on one screen, and they are the same defect twice.
 *
 *   **Nothing served the bytes.** `person_document` has carried `object_key` since
 *   P1-T10a and `ObjectStore.get()` has existed since the adapter landed, and no route
 *   ever called it. The documents tab could therefore state that a passport scan was on
 *   file — kind, upload date, expiry, verification — and could not show it to the HR clerk
 *   reading the row. A record of evidence that cannot produce the evidence is a list of
 *   claims.
 *
 *   **Nothing collected the metadata.** The upload endpoint has taken `kind` and
 *   `expires_on` since the same task; the screen sent `kind: 'other'` for every file and
 *   no expiry at all. So the column that exists to tell a passport from a safety card said
 *   «أخرى» for everything filed from a man's file, and the expiry warning the table is
 *   built around had nothing to warn about.
 *
 * `title` (migration 0612) is the third thing and the new one: six kinds are six drawers,
 * not six labels, and «شهادة السلامة» and «رخصة القيادة» are both `certificate`.
 *
 * Authorisation is asserted here and not left to `authz/matrix.spec.ts`, which proves
 * `can()` in isolation and cannot see a route: the download is guarded by
 * `identity.document.read` — the SAME code the list requires, so a row that is visible is
 * a row that opens and nothing wider — and it is scoped through the document's own person,
 * so a scan belonging to somebody outside the caller's scope is a 404 and not a 403 that
 * confirms the man exists.
 */

const PDF_BYTES = Buffer.from('%PDF-1.4\nthe scan itself\n%%EOF\n')
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9])

/** Everything the two endpoints need, and nothing the rest of the module would drag in. */
const READ = 'identity.document.read'
const UPLOAD = 'identity.document.upload'

type DocumentRow = {
  id: string
  kind: string
  title: string | null
  expires_on: string | null
  content_type: string
  object_key: string
}

async function documentRow(id: string): Promise<DocumentRow | undefined> {
  const { rows } = await ownerPool().query<DocumentRow>(
    `SELECT id, kind, title, expires_on::text AS expires_on, content_type, object_key
       FROM person_document WHERE id = $1`,
    [id],
  )
  return rows[0]
}

/** Every `read` of this person, newest last — the list writes one too, so they are counted. */
async function personReads(personId: string): Promise<Array<Record<string, unknown>>> {
  const { rows } = await ownerPool().query<{ after: Record<string, unknown> | null }>(
    `SELECT after FROM audit_event
      WHERE action = 'read' AND entity_type = 'person' AND entity_id = $1
      ORDER BY at, id`,
    [personId],
  )
  return rows.map((row) => row.after ?? {})
}

describe('E-2 · the documents on a man’s file', () => {
  let app: TestApp
  let objectRoot: string
  let previousRoot: string | undefined
  let personId: string
  let hr: Agent

  beforeAll(async () => {
    // The bytes go to a volume, and these tests put real bytes on a real one. A temp
    // directory rather than `TAJWAL_OBJECT_ROOT`'s default, so a suite run never writes
    // uploads into the working tree; `loadEnv()` leaves a value already in the
    // environment alone, which is what makes this override hold.
    previousRoot = process.env['TAJWAL_OBJECT_ROOT']
    objectRoot = await mkdtemp(join(tmpdir(), 'tajwal-objects-'))
    process.env['TAJWAL_OBJECT_ROOT'] = objectRoot
  })

  afterAll(async () => {
    if (previousRoot === undefined) delete process.env['TAJWAL_OBJECT_ROOT']
    else process.env['TAJWAL_OBJECT_ROOT'] = previousRoot
    await rm(objectRoot, { recursive: true, force: true })
  })

  beforeEach(async () => {
    personId = (await seedPersonFixture({ n: 1 })).id
    app = await createTestApp()
    hr = (await app.asStaffWith([READ, UPLOAD])).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  /** One upload through the real multipart route, with whatever metadata the caller names. */
  async function upload(
    agent: Agent,
    part: { bytes: Buffer; name: string; type: string },
    meta: Record<string, string>,
  ) {
    let request = agent
      .post(`/api/persons/${personId}/documents`)
      .attach('file', part.bytes, { filename: part.name, contentType: part.type })
    for (const [field, value] of Object.entries(meta)) request = request.field(field, value)
    return request
  }

  // ── what the upload is allowed to say ─────────────────────────────────────

  it('files the document under the kind, the title and the expiry the caller chose', async () => {
    const response = await upload(
      hr,
      { bytes: JPEG_BYTES, name: 'IMG_20260921_113044.jpg', type: 'image/jpeg' },
      { kind: 'id_passport', title: 'جواز السفر ٢٠٣١', expires_on: '2031-05-01' },
    )
    expect(response.status, response.text).toBe(201)

    // The response is the row, so the screen that uploaded does not have to re-read to
    // know what it just filed.
    expect(response.body.kind).toBe('id_passport')
    expect(response.body.title).toBe('جواز السفر ٢٠٣١')
    expect(response.body.expires_on).toBe('2031-05-01')
    // The STORE's answer and not the caller's claim: `content_type` is the part's own
    // header as the stored object recorded it.
    expect(response.body.content_type).toBe('image/jpeg')

    const row = await documentRow(response.body.id)
    expect(row?.kind, 'the kind never reached the table').toBe('id_passport')
    expect(row?.title).toBe('جواز السفر ٢٠٣١')
    expect(row?.expires_on, 'the expiry the operator typed was dropped').toBe('2031-05-01')
  })

  it('stores a blank title as null rather than as an empty string', async () => {
    // Every part of a multipart body is a STRING: an untouched input arrives as `''`, not
    // as an absent key. `person_document_title_not_blank` refuses `''`, so a schema that
    // passed it through would turn an unfilled optional field into a 500.
    const response = await upload(
      hr,
      { bytes: PDF_BYTES, name: 'contract.pdf', type: 'application/pdf' },
      { kind: 'contract_scan', title: '   ' },
    )
    expect(response.status, response.text).toBe(201)
    expect(response.body.title).toBeNull()
    expect((await documentRow(response.body.id))?.title).toBeNull()
  })

  it('still accepts an upload that names only its kind', async () => {
    const response = await upload(
      hr,
      { bytes: PDF_BYTES, name: 'birth.pdf', type: 'application/pdf' },
      { kind: 'birth_cert' },
    )
    expect(response.status, response.text).toBe(201)
    expect(response.body.title).toBeNull()
    expect(response.body.expires_on).toBeNull()
  })

  // ── getting the bytes back out ────────────────────────────────────────────

  it('serves the bytes that were uploaded, under the title, as an attachment', async () => {
    const uploaded = await upload(
      hr,
      { bytes: JPEG_BYTES, name: 'IMG_20260921_113044.jpg', type: 'image/jpeg' },
      { kind: 'id_passport', title: 'جواز السفر ٢٠٣١' },
    )
    expect(uploaded.status, uploaded.text).toBe(201)

    const response = await hr
      .get(`/api/documents/${uploaded.body.id}/content`)
      .responseType('blob')
    expect(response.status, response.text).toBe(200)

    // The same bytes, byte for byte. The row stores a key and the volume stores the file
    // (PD-2), and this is the only assertion that proves the two still refer to each other.
    expect(Buffer.compare(response.body as Buffer, JPEG_BYTES)).toBe(0)
    expect(response.headers['content-type']).toContain('image/jpeg')

    // Named after the TITLE — twice, because `filename=` is ASCII and this one is Arabic
    // (RFC 6266 §4.1). The extension comes from the file that was uploaded: an operator
    // who names a row «جواز السفر» has not asked for a file his machine cannot open.
    const disposition = response.headers['content-disposition'] as string
    expect(disposition).toContain('attachment;')
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent('جواز السفر ٢٠٣١.jpg')}`)

    // `assertUploadable` admits any `image/*`, `image/svg+xml` included. An SVG rendered
    // INLINE from this origin is script running with the reader's session, so nothing
    // this route serves is ever offered for rendering.
    expect(response.headers['x-content-type-options']).toBe('nosniff')
  })

  it('falls back to the uploaded file name when nobody titled the document', async () => {
    const uploaded = await upload(
      hr,
      { bytes: PDF_BYTES, name: 'scan0007.pdf', type: 'application/pdf' },
      { kind: 'other' },
    )
    const response = await hr
      .get(`/api/documents/${uploaded.body.id}/content`)
      .responseType('blob')

    expect(response.status, response.text).toBe(200)
    expect(response.headers['content-disposition']).toContain('filename="scan0007.pdf"')
  })

  it('records the download as a read of the PERSON, not only of the row', async () => {
    const uploaded = await upload(
      hr,
      { bytes: PDF_BYTES, name: 'passport.pdf', type: 'application/pdf' },
      { kind: 'id_passport', title: 'جواز' },
    )
    const before = await personReads(personId)

    const response = await hr
      .get(`/api/documents/${uploaded.body.id}/content`)
      .responseType('blob')
    expect(response.status, response.text).toBe(200)

    // §7.3 audits the LIST because knowing which documents a man's file holds is
    // information about him. Holding his passport scan is more of it, not less — the
    // heavier of the two reads must not be the unrecorded one.
    const after = await personReads(personId)
    expect(after.length, 'the download left no trail').toBe(before.length + 1)
    expect(after.at(-1)?.['document_id']).toBe(uploaded.body.id)
  })

  it('answers 404 for a document that does not exist', async () => {
    const response = await hr.get('/api/documents/01DOCUMENT0000000NOTHING/content')
    expect(response.status).toBe(404)
  })

  // ── who may do it ─────────────────────────────────────────────────────────

  it('refuses the download to an account that may upload but not read', async () => {
    const uploaded = await upload(
      hr,
      { bytes: PDF_BYTES, name: 'x.pdf', type: 'application/pdf' },
      { kind: 'other' },
    )
    const { agent } = await app.asStaffWith([UPLOAD])

    const response = await agent.get(`/api/documents/${uploaded.body.id}/content`)
    // 403 and not 404: the permission layer refuses before anything is looked up, and the
    // refusal is about the ACTION. The 404 below is the scope answering a different question.
    expect(response.status, response.text).toBe(403)
    expect(response.body.code).toBe('PermissionDenied')
  })

  it('refuses the upload to an account that may read but not upload', async () => {
    const { agent } = await app.asStaffWith([READ])
    const response = await upload(
      agent,
      { bytes: PDF_BYTES, name: 'x.pdf', type: 'application/pdf' },
      { kind: 'other' },
    )
    expect(response.status, response.text).toBe(403)
  })

  describe('and a reader in another legal entity', () => {
    let second: SecondLegalEntity

    beforeEach(async () => {
      second = await seedSecondLegalEntity()
    })

    afterEach(async () => {
      await second?.cleanup()
    })

    it('answers 404 — the scope is applied to the bytes, not only to the list', async () => {
      const uploaded = await upload(
        hr,
        { bytes: PDF_BYTES, name: 'passport.pdf', type: 'application/pdf' },
        { kind: 'id_passport', title: 'جواز' },
      )
      expect(uploaded.status, uploaded.text).toBe(201)

      const outsider = await app.asStaffOf(second.id)
      const response = await outsider.agent.get(`/api/documents/${uploaded.body.id}/content`)

      // A man outside the caller's scope is NO ROW AT ALL. A 403 here would confirm that
      // somebody else's employee exists and that this document is his — which is the leak
      // the scoped person reader exists to close, and a document route that skipped it
      // would be the same leak with the bytes attached.
      expect(response.status, response.text).toBe(404)
    })
  })
})
