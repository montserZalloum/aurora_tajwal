import { createHash } from 'node:crypto'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type MergeCandidateRow,
  type MergeExecuteInput,
  type MergeMoverPreview,
  type MergePreviewInput,
  type MergePreviewResult,
  type PersonRow,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../../platform/db/pool.js'
import { withTransaction } from '../../../platform/db/tx.js'
import { createAuditWriter } from '../../audit/index.js'
import { project, type ScopeContext } from '../../iam/index.js'
import {
  MERGE_CANDIDATE_THRESHOLD,
  MERGE_SIGNAL_WEIGHTS,
  type ListResult,
  type MergeCandidateQuery,
  type MergeResult,
  type MergeScanReport,
  type MergeService,
} from '../index.js'
import {
  mapPersonRow,
  readPersonRowOrThrow,
  readScopedPersonRowOrThrow,
} from '../person.repository.js'
import {
  archiveIntoSurvivor,
  closeCandidatesForPair,
  closeIdentifiersAt,
  countPopulation,
  dismissCandidate,
  findCandidateForPair,
  insertCandidate,
  insertPersonMerge,
  listCandidates,
  lockPair,
  mapCandidateRow,
  readCandidateOrThrow,
  rescoreCandidate,
  scanPairs,
} from './merge.repository.js'
import { identifierCollisions, registry } from './movers.js'

/**
 * `MergeService` — E-5, `FR-EMP-5`, spec §2.3 (P1-T08).
 *
 * ```
 * candidates(): score = Σ weights over matched_on; pending (≥ 0.70) | weak (< 0.70)
 * preview(a, b, survivor): per registered Mover → {entity, count, sample} + conflicts
 * execute(a, b, survivor, reason_code, note): ONE transaction — every Mover.move(),
 *     merged row archived with merged_into_person_id = survivor, person_merge with
 *     `moved`, audit_event(action = merge)
 * ```
 *
 * A merge is the most dangerous write in this module: it is irreversible, it moves a man's
 * whole history, and it makes a job number start redirecting forever. Four properties hold
 * it together, and each one is a real defect from the corpus turned into code.
 *
 *   **A name never enters the score.** A6's eleven pairs were merged by somebody reading
 *   names off a screen, and A5 is two men behind one identical `name_ar`. The scanner joins
 *   on ids only (`merge.repository.ts`), and `merge_candidate_matched_on_is_evidence`
 *   refuses `name` at the schema behind it.
 *
 *   **The preview is mandatory and its hash is part of the execute.** The hash is not
 *   stored anywhere: it is RECOMPUTED at execute time and compared, which is the same test
 *   for all three failures — no hash, a hash the server never issued, and a hash whose
 *   population has moved underneath it. Nobody merges two files having seen a picture of a
 *   third.
 *
 *   **A preview writes nothing.** A preview that wrote would be a merge.
 *
 *   **Execute is one transaction.** The movers, the archival, the redirect, the
 *   `person_merge` row and the audit event commit together or not at all — `moved` is
 *   written by the same transaction that moves the rows, so the record cannot disagree
 *   with them.
 */

/** How the hash is derived. Bumping it invalidates every outstanding preview, deliberately. */
const PREVIEW_HASH_VERSION = 'merge-preview-v1'

/** SQLSTATE class 23 covers exclusion, unique, FK and check conflicts during a mover. */
const INTEGRITY_CONSTRAINT_CLASS = '23'

/**
 * The refusal an unmergeable pair deserves (P1-FIX-15).
 *
 * Repointing every row at the survivor can collide with an integrity constraint written
 * about one person: an exclusion constraint on overlapping posts, a unique active primary
 * contract, two open disbursement profiles, or a keyed FK/check on related history.
 * The database refuses, correctly — the collision is a real question a merge
 * cannot answer. Without this the operator got the raw failure as a 500 on the most
 * dangerous write in the module; with it he gets a 409 naming the constraint that stopped
 * it, which is what E-5's `conflicts` list was already telling him before he pressed the
 * button. The transaction is rolled back either way: nothing is half-merged.
 */
function mergeConflict(error: { constraint?: string; detail?: string }, pair: Pair): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.MergeConflict,
    status: 409,
    messageAr: 'لا يمكن دمج الملفّين بسبب تعارض في السجلات المرتبطة — راجع القيد ثم أعد الدمج',
    messageEn:
      `these two files cannot be merged: related records conflict with ` +
      `${error.constraint ?? 'an integrity constraint'}. Review the conflict before retrying`,
    details: {
      survivor: pair.survivor,
      merged: pair.merged,
      constraint: error.constraint ?? null,
      conflict: error.detail ?? null,
    },
  })
}

function isMergeConstraintViolation(error: unknown): error is { constraint?: string; detail?: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string' &&
    (error as { code: string }).code.startsWith(INTEGRITY_CONSTRAINT_CLASS)
  )
}

type Pair = { survivor: string; merged: string }

function previewStale(messageEn: string, details: Record<string, unknown>): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.PreviewStale,
    status: 409,
    messageAr: 'المعاينة غير مطابقة — أعد المعاينة قبل تنفيذ الدمج',
    messageEn,
    details,
  })
}

/**
 * The pair, checked HERE and not only in the schema.
 *
 * `mergeExecuteSchema` refuses a self-merge and a survivor outside the pair, and a caller
 * that never went through the schema — the one this service has to answer — does not. The
 * code is `ValidationFailed` because no member of the closed `DOMAIN_ERROR_CODES` union
 * names this refusal and PD-40 forbids inventing one locally.
 */
function assertPair(input: { a: string; b: string; survivor: string }): Pair {
  const invalid = (messageAr: string, messageEn: string): DomainError =>
    new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr,
      messageEn,
      details: { a: input.a, b: input.b, survivor: input.survivor },
    })

  if (input.a === input.b) {
    throw invalid('لا يمكن دمج شخص مع نفسه', 'a and b are the same person')
  }
  if (input.survivor !== input.a && input.survivor !== input.b) {
    throw invalid(
      'الملف الباقي يجب أن يكون أحد الملفين',
      'the survivor must be one of the two persons merged',
    )
  }
  return { survivor: input.survivor, merged: input.survivor === input.a ? input.b : input.a }
}

/**
 * One `audit_event(action = read)` per REQUEST — §2.7, and `search.ts`'s own rule. A merge
 * queue and a merge preview are reads of person-identifying data however few rows they
 * happen to return; `super_admin` is exempt, or the role that already sees the whole estate
 * would drown the reads anybody would investigate.
 */
async function auditPersonRead(
  ctx: ScopeContext,
  entityId: string | null,
  after: Record<string, unknown>,
): Promise<void> {
  if (ctx.principal.roles.includes('super_admin')) return
  await createAuditWriter().write({
    actorId: ctx.principal.userAccountId,
    legalEntityId: ctx.principal.legalEntityId,
    actorRole: ctx.principal.roles[0] ?? null,
    realm: ctx.principal.realm,
    entityType: 'person',
    entityId,
    action: 'read',
    before: null,
    after,
    reason: null,
    reasonCodeId: null,
    ip: null,
    station: null,
    requestId: null,
  })
}

export class PgMergeService implements MergeService {
  async candidates(
    query: MergeCandidateQuery,
    ctx: ScopeContext,
  ): Promise<ListResult<MergeCandidateRow>> {
    const result = await listCandidates(query, ctx)
    const rows = result.rows.map(mapCandidateRow)
    await auditPersonRead(ctx, null, {
      merge_candidates: rows.map((row) => row.id),
      ids: rows.flatMap((row) => [row.person_a_id, row.person_b_id]),
    })
    return { rows, total_row_count: result.total_row_count }
  }

  /**
   * Rescores the live population and upserts one candidate per unordered pair.
   *
   * `scanned` is reported so an empty result reads as «لا يوجد تطابق» rather than as a job
   * that never ran — A6's 456 rows against 452 real men is the case where the difference
   * matters. A candidate a human has already settled (`dismissed`, `confirmed`, `merged`)
   * is left exactly as it is: a machine may present evidence and may not overwrite a
   * verdict.
   */
  async scan(ctx: ScopeContext): Promise<MergeScanReport> {
    // Read INSIDE the same transaction as the writes, so a candidate cannot be written for
    // a pair the scan no longer sees.
    return withTransaction(async (tx) => {
      const scanned = await countPopulation(ctx, tx)
      const pairs = await scanPairs(ctx, tx)

      const signalNames = Object.keys(MERGE_SIGNAL_WEIGHTS)
      const signalWeights = Object.values(MERGE_SIGNAL_WEIGHTS)
      const threshold = MERGE_CANDIDATE_THRESHOLD

      let created = 0
      let updated = 0
      const rows: MergeCandidateRow[] = []

      for (const pair of pairs) {
        const scoring = {
          matchedOn: pair.matched_on,
          signalNames,
          signalWeights,
          threshold,
        }
        const existing = await findCandidateForPair(tx, pair.a_id, pair.b_id)
        if (!existing) {
          const inserted = await insertCandidate(tx, {
            id: ulid(),
            a: pair.a_id,
            b: pair.b_id,
            ...scoring,
          })
          if (inserted) {
            created += 1
            rows.push(mapCandidateRow(inserted))
          }
          continue
        }
        const rescored = await rescoreCandidate(tx, { id: existing.id, ...scoring })
        if (rescored) {
          updated += 1
          rows.push(mapCandidateRow(rescored))
        }
      }

      await auditPersonRead(ctx, null, { scanned, created, updated })
      return { scanned, created, updated, rows }
    })
  }

  /**
   * Mandatory before an execute, and the reason E-5 exists. It READS: nothing in this path
   * writes anything but the audit event the read itself owes (§2.7).
   */
  async preview(input: MergePreviewInput, ctx: ScopeContext): Promise<MergePreviewResult> {
    const pair = assertPair(input)
    // Both files, through the scope predicate: a merge is a write against two people, and
    // an account that may not see a man may not merge him into anybody.
    await readScopedPersonRowOrThrow(appPool(), pair.survivor, ctx)
    await readScopedPersonRowOrThrow(appPool(), pair.merged, ctx)

    const result = await computePreview(input, pair)
    await auditPersonRead(ctx, pair.merged, { ids: [pair.survivor, pair.merged] })
    return result
  }

  async execute(input: MergeExecuteInput, ctx: ScopeContext): Promise<MergeResult> {
    // The payload arrives over HTTP from a client that was never compiled, so the two
    // required fields are checked HERE and not only by `mergeExecuteSchema`. A refusal that
    // only TypeScript enforces is no refusal at all.
    const previewHash = typeof input.preview_hash === 'string' ? input.preview_hash.trim() : ''
    if (previewHash === '') {
      throw previewStale(
        'a merge must carry the hash of the preview the operator looked at; ' +
          'nothing was moved',
        { a: input.a, b: input.b, survivor: input.survivor },
      )
    }
    // PD-44: a sensitive action refused for want of a reason is `ReasonRequired` (422).
    // §5.8 lists a merge among them, and `person_merge.reason_code_id` is NOT NULL.
    if (!input.reason_code_id || input.reason_code_id.trim() === '') {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ReasonRequired,
        status: 422,
        messageAr: 'سبب الدمج مطلوب — الدمج إجراء حساس',
        messageEn: 'a merge is a sensitive operation and requires a reason code',
        details: { permission: 'identity.merge.execute' },
      })
    }
    const pair = assertPair(input)

    return withTransaction(async (tx) => {
      // Both files locked, in a fixed order, before anything is read for the comparison:
      // two operators merging the same pair from opposite ends is the race this exists for.
      await lockPair(tx, pair.survivor, pair.merged)
      const survivorBefore = await readScopedPersonRowOrThrow(tx, pair.survivor, ctx)
      const mergedBefore = await readScopedPersonRowOrThrow(tx, pair.merged, ctx)

      // THE RECEIPT. Recomputed rather than looked up: a hash the server never issued and a
      // hash whose population has moved fail the same comparison, and neither can be
      // satisfied by a store somebody forgot to invalidate.
      const preview = await computePreview(input, pair)
      if (preview.preview_hash !== previewHash) {
        throw previewStale(
          'the preview no longer describes these two files — re-preview and look again ' +
            'before merging; nothing was moved',
          { a: input.a, b: input.b, survivor: input.survivor, preview_hash: preview.preview_hash },
        )
      }

      // The one conflict §2.3 resolves rather than reports: two live identifiers on the
      // same (kind, value, scope). Closed at the merge date BEFORE the move, never
      // dropped — see `movers.ts` for why the schema makes this pair hard to reach today.
      const collisions = await identifierCollisions(pair.merged, pair.survivor)
      await closeIdentifiersAt(tx, {
        identifierIds: collisions.filter((row) => row.same_scope).map((row) => row.merged_identifier_id),
        on: ctx.asOf,
      })

      // W3-14: the redirect is written BEFORE the movers run. A target table's trigger may
      // need to tell a merge repoint from a silent rewrite (roster_coverage_exception's
      // 0851 trigger allows `person_id`/`absent_person_id` to change only onto the survivor
      // named by `person.merged_into_person_id`). The redirect and every move share this one
      // transaction, so no observer ever sees the archive without the rows that followed it.
      await archiveIntoSurvivor(tx, {
        mergedPersonId: pair.merged,
        survivorPersonId: pair.survivor,
      })

      const moved: Record<string, number> = {}
      for (const mover of registry().all()) {
        try {
          moved[mover.entity] = await mover.move(pair.merged, pair.survivor, tx)
        } catch (error) {
          if (!isMergeConstraintViolation(error)) throw error
          throw mergeConflict(error, pair)
        }
      }

      const mergeId = ulid()
      await insertPersonMerge(tx, {
        id: mergeId,
        survivorPersonId: pair.survivor,
        mergedPersonId: pair.merged,
        actorId: ctx.principal.userAccountId,
        reasonCodeId: input.reason_code_id,
        note: input.note ?? null,
        moved,
      })
      await closeCandidatesForPair(tx, {
        a: pair.survivor,
        b: pair.merged,
        mergeId,
        by: ctx.principal.userAccountId,
      })

      // ONE event, not one per moved row: the act is the merge. Recording it as an `update`
      // — which is what a system without 0107's vocabulary would have to do — would make
      // the one event nobody may lose indistinguishable from a corrected spelling.
      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        legalEntityId: ctx.principal.legalEntityId,
        actorRole: ctx.principal.roles[0] ?? null,
        realm: ctx.principal.realm,
        entityType: 'person',
        entityId: pair.merged,
        action: 'merge',
        before: { status: mergedBefore.status, merged_into_person_id: null },
        after: {
          status: 'archived',
          merged_into_person_id: pair.survivor,
          merge_id: mergeId,
          survivor_master_job_number: survivorBefore.master_job_number,
          moved,
        },
        reason: input.note ?? null,
        reasonCodeId: input.reason_code_id,
        ip: null,
        station: null,
        requestId: null,
      })

      const survivorAfter = await readPersonRowOrThrow(tx, pair.survivor)
      const mergedAfter = await readPersonRowOrThrow(tx, pair.merged)
      return {
        id: mergeId,
        // `merged: false` on both rows: the flag means «you reached this file through the
        // redirect», which is `byJobNumber`'s answer and not this one's.
        survivor: project('person', mapPersonRow(survivorAfter, false), ctx) as PersonRow,
        merged: project('person', mapPersonRow(mergedAfter, false), ctx) as PersonRow,
        moved,
      }
    })
  }

  async dismiss(candidateId: string, reason: string, ctx: ScopeContext): Promise<MergeCandidateRow> {
    if (!reason || reason.trim() === '') {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ReasonRequired,
        status: 422,
        messageAr: 'سبب الاستبعاد مطلوب',
        messageEn: 'dismissing a merge candidate requires a reason',
        details: { candidate_id: candidateId },
      })
    }

    return withTransaction(async (tx) => {
      const before = await readCandidateOrThrow(tx, candidateId)
      // Scoped for the reason a write is scoped everywhere else: an account that cannot see
      // the two men may not decide about them either.
      await readScopedPersonRowOrThrow(tx, before.person_a_id, ctx)
      await readScopedPersonRowOrThrow(tx, before.person_b_id, ctx)

      const after = await dismissCandidate(tx, {
        id: candidateId,
        by: ctx.principal.userAccountId,
      })

      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        legalEntityId: ctx.principal.legalEntityId,
        actorRole: ctx.principal.roles[0] ?? null,
        realm: ctx.principal.realm,
        entityType: 'merge_candidate',
        entityId: candidateId,
        action: 'reject',
        before: { status: before.status },
        after: { status: after.status },
        reason,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })

      return mapCandidateRow(after)
    })
  }
}

/**
 * What every registered `Mover` would move, and the receipt for it.
 *
 * The hash covers the pair, the survivor, and — per mover — the entity, the count and the
 * sample. Nothing in this system is ever hard-deleted (INV-10), so a count that has not
 * changed is a population that has not grown, and the sample pins the identity of the rows
 * at the head of it. The movers are sorted by entity so two runs over one population
 * produce one hash.
 */
async function computePreview(
  input: { a: string; b: string; survivor: string },
  pair: Pair,
): Promise<MergePreviewResult> {
  const movers = registry().all()
  const previews = await Promise.all(
    movers.map(async (mover) => mover.preview(pair.merged, pair.survivor)),
  )
  const ordered = previews.toSorted((left, right) => (left.entity < right.entity ? -1 : 1))

  const moverRows: MergeMoverPreview[] = ordered.map((preview) => ({
    entity: preview.entity,
    count: preview.count,
    sample: preview.sample,
  }))
  const conflicts = ordered.flatMap((preview) =>
    preview.conflicts.map((conflict) => ({
      entity: preview.entity,
      reason: conflict.reason,
      sample: conflict.sample,
    })),
  )

  const fingerprint = JSON.stringify({
    version: PREVIEW_HASH_VERSION,
    // The pair, order-insensitively: an operator who previewed {a, b} and executed {b, a}
    // looked at the same two files.
    pair: [input.a, input.b].toSorted(),
    survivor: pair.survivor,
    movers: moverRows,
    conflicts,
  })

  return {
    a: input.a,
    b: input.b,
    survivor: pair.survivor,
    movers: moverRows,
    conflicts,
    preview_hash: createHash('sha256').update(fingerprint).digest('hex'),
  }
}
