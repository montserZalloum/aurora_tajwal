import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type PersonDocument,
  type UploadDocumentInput,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { DocumentContent, DocumentService, ObjectStore, UploadedFile } from './index.js'
import {
  archiveDocument,
  insertDocument,
  listDocumentRowsPage,
  mapPersonDocument,
  readDocumentContentRowOrThrow,
  readDocumentPersonIdOrThrow,
  readDocumentRowOrThrow,
  verifyDocument,
} from './document.repository.js'
import { auditAs } from './onboarding.audit.js'
import { requireReason } from './onboarding.errors.js'

/**
 * `DocumentService` — the E-2 file's documents and the bytes behind them (P1-T10a,
 * spec §1.3, §4 and §7; FR-EMP-8).
 *
 * The whole of this file is one sentence with two halves: **the bytes go to the
 * ObjectStore and the ROW stores only the key**. A `person_document` carrying a
 * photograph would be the database disk filling on the box the third meeting §5.5 sized,
 * and it would take payroll down with it — which is why `gates/p1/onboarding.spec.ts`
 * asserts the absence of a `bytea` column against `information_schema` rather than
 * trusting anybody to remember.
 *
 * The ceiling and the type check live HERE, before the put, and not only in a multipart
 * interceptor's options: E-7's upload, E-2's upload and any later importer all arrive
 * through this function, and a limit configured on one route is a limit the second route
 * does not have.
 */

/** Spec §7: image and PDF only. A client-declared type is a claim; this is the part's own header. */
const ALLOWED_CONTENT_TYPE = /^(image\/[a-z0-9.+-]+|application\/pdf)$/i

/** Spec §7: 10 MB. A tablet photograph is ~3 MB; a scan of a passport booklet is not 60. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024

/** Everything this module puts on the volume goes in one bucket, named for what it is. */
export const DOCUMENT_BUCKET = 'person-documents'

/**
 * The upload policy, refused BEFORE a single byte reaches the volume or the ledger.
 * Ordering is the point: a size check after the put is a disk that fills anyway and a
 * ledger row nothing points at.
 */
export function assertUploadable(file: UploadedFile): void {
  const fields: Array<{ path: string; code: string; message_ar: string; message_en: string }> = []
  if (file.bytes.byteLength > MAX_DOCUMENT_BYTES) {
    fields.push({
      path: 'file',
      code: 'too_big',
      message_ar: 'الحد الأقصى لحجم الوثيقة ١٠ ميغابايت',
      message_en: `a document is at most ${MAX_DOCUMENT_BYTES} bytes; this one is ${file.bytes.byteLength}`,
    })
  }
  if (!ALLOWED_CONTENT_TYPE.test(file.contentType)) {
    fields.push({
      path: 'file',
      code: 'unsupported_type',
      message_ar: 'يُقبل من الوثائق الصور وملفات PDF فقط',
      message_en: `a document is an image or a PDF; this one is ${file.contentType}`,
    })
  }
  if (fields.length === 0) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'الوثيقة غير مقبولة',
    messageEn: fields.map((field) => field.message_en).join('; '),
    details: { fields },
  })
}

/**
 * The single write path both upload endpoints use — `POST /persons/{id}/documents` and
 * `POST /onboarding/{id}/documents`. E-7's row hangs off the draft's PERSON rather than
 * off the draft, so the documents survive approval without being moved: the same
 * photograph is still on the man's E-2 file two years later.
 *
 * The put happens INSIDE the transaction. `person_document.object_key` REFERENCES
 * `stored_object(key)`, and the ledger row the adapter writes has to be visible to the
 * insert that follows it; a rollback then leaves bytes on the volume that nothing points
 * at, which is the harmless half of the pair.
 */
export async function writePersonDocument(
  deps: { objects: ObjectStore },
  personId: string,
  input: UploadDocumentInput,
  file: UploadedFile,
  by: string,
): Promise<PersonDocument> {
  assertUploadable(file)

  return inTransaction(async (tx: Tx) => {
    const stored = await deps.objects.put({ bucket: DOCUMENT_BUCKET, file, uploadedBy: by })
    const id = ulid()
    await insertDocument(tx, {
      id,
      personId,
      kind: input.kind,
      // What a human called it, or null. Never derived from the file name: inventing a
      // title would be the server claiming somebody said something.
      title: input.title,
      objectKey: stored.key,
      // The STORE's answer, not the caller's: the stored object is the fact.
      contentType: stored.contentType,
      uploadedBy: by,
      expiresOn: input.expires_on,
    })
    const row = await readDocumentRowOrThrow(tx, id)
    const document = mapPersonDocument(row)

    await auditAs(tx, by, {
      entityType: 'person_document',
      entityId: id,
      action: 'create',
      before: null,
      after: document,
    })
    return document
  })
}

/** Path separators, quotes and control characters out; whitespace collapsed. */
function safeFileNamePart(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replaceAll(/[\u0000-\u001f\u007f"\\/]/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * What a saved file should be called: the TITLE somebody typed, else the name the browser
 * sent, else the document's own id.
 *
 * The title wins because it is the only one of the three a person chose on purpose. The
 * extension is carried over from the original name when the title has none of its own —
 * a file called «جواز السفر» with no suffix is one Windows opens with a shrug, and the
 * operator did not mean to strip it by naming the row.
 *
 * Everything a path separator or a control character could do to a `Content-Disposition`
 * header is removed rather than escaped. The value is quoted AND sent again as RFC 5987
 * `filename*`, and a name that cannot survive both spellings is not worth a header
 * injection.
 */
export function documentFileName(
  title: string | null,
  originalName: string | null,
  documentId: string,
): string {
  const cleanOriginal = safeFileNamePart(originalName ?? '')
  const extension = /\.([A-Za-z0-9]{1,8})$/.exec(cleanOriginal)?.[0] ?? ''
  const chosen = safeFileNamePart(title ?? '') || cleanOriginal || documentId
  return chosen.toLowerCase().endsWith(extension.toLowerCase()) ? chosen : `${chosen}${extension}`
}

export class PgDocumentService implements DocumentService {
  constructor(private readonly deps: { objects: ObjectStore }) {}

  /**
   * §7.3: reads of a person's documents are audited like every other person read — the
   * list of what a man's file CONTAINS is itself information about him, whatever the
   * bytes say.
   */
  async listPage(
    personId: string,
    by: string,
    page: { page: number; limit: number; offset: number },
  ): Promise<{
    rows: PersonDocument[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const result = await listDocumentRowsPage(appPool(), personId, page)
    await auditAs(appPool(), by, {
      entityType: 'person',
      entityId: personId,
      action: 'read',
      before: null,
      after: { documents: result.rows.map((row) => row.id) },
    })
    return {
      rows: result.rows.map(mapPersonDocument),
      total_row_count: result.total_row_count,
      totals: {},
    }
  }

  async upload(
    personId: string,
    input: UploadDocumentInput,
    file: UploadedFile,
    by: string,
  ): Promise<PersonDocument> {
    return writePersonDocument(this.deps, personId, input, file, by)
  }

  async owner(documentId: string): Promise<string> {
    return readDocumentPersonIdOrThrow(appPool(), documentId)
  }

  /**
   * The bytes, and the audit event that says who took them.
   *
   * The ORDER is the whole method. The row is read first, so a document that does not
   * exist is a 404 before anything touches the volume; the audit is written BEFORE the
   * bytes are returned, so a read that succeeded cannot be one the trail missed. The
   * file name is decided here from the two candidates the server can see — the title a
   * human typed, then the name the browser sent, then the id, which is never pretty and
   * is never wrong.
   *
   * The content type comes off the `stored_object` ledger through the store's own
   * `get()`, not off `person_document.content_type`: they are written from the same part
   * header in one transaction, and when they ever disagree the ledger is the fact — it is
   * what the bytes on the volume were recorded as.
   */
  async content(documentId: string, by: string): Promise<DocumentContent> {
    const row = await readDocumentContentRowOrThrow(appPool(), documentId)
    const stored = await this.deps.objects.get(row.object_key)

    await auditAs(appPool(), by, {
      entityType: 'person',
      entityId: row.person_id,
      action: 'read',
      before: null,
      after: { document_id: documentId, object_key: row.object_key },
    })

    return {
      bytes: stored.bytes,
      contentType: stored.contentType,
      fileName: documentFileName(row.title, row.original_name, documentId),
    }
  }

  /** A human confirms the scan is what it claims to be. Nothing else sets `verified_at`. */
  async verify(documentId: string, by: string): Promise<PersonDocument> {
    return inTransaction(async (tx) => {
      const before = mapPersonDocument(await readDocumentRowOrThrow(tx, documentId))
      await verifyDocument(tx, documentId, by)
      const after = mapPersonDocument(await readDocumentRowOrThrow(tx, documentId))
      await auditAs(tx, by, {
        entityType: 'person_document',
        entityId: documentId,
        action: 'update',
        before,
        after,
      })
      return after
    })
  }

  /**
   * INV-10: a superseded document is ARCHIVED and never deleted — the app role has no
   * DELETE grant, and the scan that was replaced is still the evidence behind the
   * identity that was accepted at the time. The reason is mandatory for the same reason
   * a rejection's is: «تم» on a struck-through passport tells nobody why.
   */
  async archive(documentId: string, by: string, reason: string): Promise<PersonDocument> {
    const given = requireReason('document.archive', reason, { document_id: documentId })
    return inTransaction(async (tx) => {
      const before = mapPersonDocument(await readDocumentRowOrThrow(tx, documentId))
      await archiveDocument(tx, documentId)
      const after = mapPersonDocument(await readDocumentRowOrThrow(tx, documentId))
      await auditAs(tx, by, {
        entityType: 'person_document',
        entityId: documentId,
        action: 'archive',
        before,
        after,
        reason: given,
      })
      return after
    })
  }
}
