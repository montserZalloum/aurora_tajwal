import type { DocumentKind, OcrSuggestions, PersonDocument } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { pagedList } from '../../../platform/http/pagination.js'
import type { Queryable } from '../person.repository.js'

/**
 * `person_document` reads and writes (P1-T10a, spec §1.3 and §7, migration 0104).
 *
 * The row carries `object_key` and NEVER the bytes. `expires_on` is cast `::text` in the
 * SELECT list for the reason every other date column in this codebase is: pg hands a
 * `DATE` back as a JS `Date` at UTC midnight, and a business date is a `yyyy-MM-dd`
 * string (CONVENTIONS §3) — reading 2031-01-01 as an instant is how a document expires a
 * day early in Amman.
 */

export type PersonDocumentDbRow = {
  id: string
  person_id: string
  kind: DocumentKind
  object_key: string
  content_type: string
  uploaded_by: string
  uploaded_at: Date | string
  verified_by: string | null
  verified_at: Date | string | null
  ocr_fields: OcrSuggestions | null
  expires_on: string | null
  archived_at: Date | string | null
}

const DOCUMENT_COLUMNS = `
  pd.id, pd.person_id, pd.kind, pd.object_key, pd.content_type, pd.uploaded_by,
  pd.uploaded_at, pd.verified_by, pd.verified_at, pd.ocr_fields,
  pd.expires_on::text AS expires_on, pd.archived_at
`

function toIso(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : value
}

export function mapPersonDocument(row: PersonDocumentDbRow): PersonDocument {
  return {
    id: row.id,
    person_id: row.person_id,
    kind: row.kind,
    object_key: row.object_key,
    content_type: row.content_type,
    uploaded_by: row.uploaded_by,
    uploaded_at: toIso(row.uploaded_at) as string,
    verified_by: row.verified_by,
    verified_at: toIso(row.verified_at),
    ocr_fields: row.ocr_fields,
    expires_on: row.expires_on,
    archived_at: toIso(row.archived_at),
  }
}

export type InsertDocumentInput = {
  id: string
  personId: string
  kind: DocumentKind
  objectKey: string
  /** The PART's own header, taken from the stored object — a client's claim is not it. */
  contentType: string
  uploadedBy: string
  expiresOn: string | null
}

export async function insertDocument(tx: Tx, input: InsertDocumentInput): Promise<void> {
  await tx.query(
    `INSERT INTO person_document
       (id, person_id, kind, object_key, content_type, uploaded_by, expires_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7::date)`,
    [
      input.id,
      input.personId,
      input.kind,
      input.objectKey,
      input.contentType,
      input.uploadedBy,
      input.expiresOn,
    ],
  )
}

export async function readDocumentRow(
  queryable: Queryable,
  id: string,
): Promise<PersonDocumentDbRow | undefined> {
  const { rows } = await queryable.query<PersonDocumentDbRow>(
    `SELECT ${DOCUMENT_COLUMNS} FROM person_document pd WHERE pd.id = $1`,
    [id],
  )
  return rows[0]
}

export async function readDocumentRowOrThrow(
  queryable: Queryable,
  id: string,
): Promise<PersonDocumentDbRow> {
  const row = await readDocumentRow(queryable, id)
  if (!row) throw new Error(`person document ${id} does not exist`)
  return row
}

/**
 * Every document on the man's file, newest first — ARCHIVED ONES INCLUDED. INV-10: a
 * passport scan that was replaced is still the evidence the identity was accepted on, and
 * E-2 shows it struck through rather than pretending it never existed.
 */
export async function listDocumentRows(
  queryable: Queryable,
  personId: string,
): Promise<PersonDocumentDbRow[]> {
  const { rows } = await queryable.query<PersonDocumentDbRow>(
    `SELECT ${DOCUMENT_COLUMNS}
       FROM person_document pd
      WHERE pd.person_id = $1
      ORDER BY pd.uploaded_at DESC, pd.id DESC`,
    [personId],
  )
  return rows
}

export async function listDocumentRowsPage(
  queryable: Queryable,
  personId: string,
  page: { page: number; limit: number; offset: number },
): Promise<{ rows: PersonDocumentDbRow[]; total_row_count: number }> {
  const response = await pagedList<PersonDocumentDbRow>(queryable, {
    select: DOCUMENT_COLUMNS,
    from: 'person_document pd',
    where: 'pd.person_id = $1',
    values: [personId],
    orderBy: ['uploaded_at DESC', 'id DESC'],
    page,
  })
  return { rows: response.rows, total_row_count: response.total_row_count }
}

export async function setDocumentOcrFields(
  tx: Tx,
  id: string,
  suggestions: OcrSuggestions,
): Promise<void> {
  await tx.query('UPDATE person_document SET ocr_fields = $2::jsonb WHERE id = $1', [
    id,
    JSON.stringify(suggestions),
  ])
}

export async function verifyDocument(tx: Tx, id: string, by: string): Promise<void> {
  await tx.query(
    'UPDATE person_document SET verified_by = $2, verified_at = now() WHERE id = $1',
    [id, by],
  )
}

/** INV-10: `archived_at`, never a DELETE. Nothing else in this module writes the column. */
export async function archiveDocument(tx: Tx, id: string): Promise<void> {
  await tx.query(
    'UPDATE person_document SET archived_at = now() WHERE id = $1 AND archived_at IS NULL',
    [id],
  )
}
