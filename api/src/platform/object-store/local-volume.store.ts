import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { ulid } from 'ulid'
import type {
  ObjectStore,
  StoredObjectRef,
  UploadedFile,
} from '../../kernel/identity/onboarding/index.js'
import { appPool } from '../db/pool.js'
import { inTransaction } from '../db/tx.js'
import { loadEnv } from '../env.js'
import { today } from '../time.js'

/**
 * The local-volume `ObjectStore` adapter (PD-2, third meeting §5.5).
 *
 * Phase 0 landed the DECISION and the ledger table (`stored_object`, migration 0008) and
 * no TypeScript module behind either, so `kernel/identity/onboarding/index.ts` declared
 * the PORT and `gates/p1/onboarding.spec.ts` said out loud that P1-T10 owes the adapter.
 * This is it: bytes onto a volume on a disk separate from the database's, then the
 * ledger row that says what those bytes are.
 *
 * Three properties, each of which is the reason for one line below.
 *
 * **The bytes never enter the database.** A single VPS has no MinIO, and a database disk
 * that fills with photographs of identity documents is an outage that takes payroll with
 * it. `person_document` stores `object_key` and nothing else; the digest and the length
 * are what make a file on a volume checkable against the row that claims it.
 *
 * **The ledger insert JOINS the caller's transaction** (`inTransaction`). It has to:
 * `person_document.object_key` REFERENCES `stored_object(key)`, so a ledger row written
 * on a different connection and not yet committed is a foreign-key violation on the
 * document row that follows it. The file is written FIRST and stays on the volume if the
 * caller then rolls back — an orphaned blob nothing points at, which is the harmless half
 * of the pair. The other order loses the bytes and keeps the row.
 *
 * **A key is minted here and never twice.** Content addressing was the other option and
 * was rejected: two uploads of the same photograph are two events, with two uploaders and
 * two timestamps, and collapsing them onto one ledger row would make the second one's
 * provenance the first one's.
 */

/**
 * Where the volume is mounted. A deployment MUST set `TAJWAL_OBJECT_ROOT` to the mount
 * point — the whole point of PD-2 is that this path is on a different disk from the
 * database's — and the default exists so that `pnpm dev` works without ceremony, not
 * because a deployment may skip the variable.
 *
 * The name is phase 0's, not a new one: `.env.example` has carried `TAJWAL_OBJECT_ROOT`
 * since P0-T01, and this adapter was written against a second spelling. Two names for one
 * volume is how a deployment ends up with the attachments on the database's disk while
 * both the configuration and the code look right (P1-FIX-13).
 */
export function objectStoreRoot(): string {
  loadEnv()
  return resolve(process.env['TAJWAL_OBJECT_ROOT'] ?? resolve(process.cwd(), 'var/object-store'))
}

/** `<bucket>/<yyyy>/<MM>/<ulid>` — sorted by arrival, and one directory per month. */
function mintKey(bucket: string): string {
  const [year, month] = today().split('-')
  return `${bucket}/${year}/${month}/${ulid()}`
}

/**
 * The key resolved against the volume root, with the traversal check that makes `get()`
 * safe to hand a key that came from a row somebody else wrote. Keys are server-minted
 * today; a guard that only holds while that stays true is not a guard.
 */
function pathFor(key: string): string {
  const root = objectStoreRoot()
  const path = resolve(root, key)
  if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) {
    throw new Error(`object store: key escapes the volume root: ${key}`)
  }
  return path
}

export function createLocalVolumeObjectStore(): ObjectStore {
  return {
    async put(input: {
      bucket: string
      file: UploadedFile
      uploadedBy: string
    }): Promise<StoredObjectRef> {
      const { bucket, file, uploadedBy } = input
      const sha256 = createHash('sha256').update(file.bytes).digest('hex')
      const key = mintKey(bucket)
      const path = pathFor(key)

      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, file.bytes)

      await inTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO stored_object
             (key, bucket, sha256, size_bytes, content_type, original_name, uploaded_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [key, bucket, sha256, file.bytes.byteLength, file.contentType, file.originalName, uploadedBy],
        )
      })

      return {
        key,
        bucket,
        sha256,
        sizeBytes: file.bytes.byteLength,
        contentType: file.contentType,
      }
    },

    async get(key: string): Promise<{ bytes: Uint8Array; contentType: string }> {
      // The LEDGER is what says the object exists and what it is; the volume only holds
      // the bytes. Reading the type off the row rather than guessing it from the
      // extension is the same rule the upload path follows — the stored object is the
      // fact, a filename is a claim.
      const { rows } = await appPool().query<{ content_type: string }>(
        'SELECT content_type FROM stored_object WHERE key = $1',
        [key],
      )
      const row = rows[0]
      if (!row) throw new Error(`object store: no stored_object row for key ${key}`)
      const bytes = await readFile(pathFor(key))
      return {
        bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        contentType: row.content_type,
      }
    },
  }
}
