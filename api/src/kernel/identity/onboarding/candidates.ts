import type { OnboardingCandidate, PersonStatus } from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import { createAuditWriter } from '../../audit/index.js'
import { project, scoped, type ScopeContext } from '../../iam/index.js'
import { personInScopeClause, personScopeColumns } from '../person.repository.js'
import { normalizeName } from './mobilization.preview.js'

/** Same normalization as the existing mobilization name comparison; equality is evidence, not identity. */
const NORMALIZED_NAME_SQL = `btrim(regexp_replace(
  regexp_replace(normalize(p.name_ar, NFC), '[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]', '', 'g'),
  '[\\s\u00A0\u200B-\u200F\u2060\uFEFF]+', ' ', 'g'))`

type CandidateDbRow = {
  id: string
  name_ar: string
  master_job_number: string | null
  status: PersonStatus
}

/** E-7 sees only people inside its entity and person scope, with the normal field projection. */
export async function onboardingCandidates(
  name: string,
  ctx: ScopeContext,
): Promise<{ rows: OnboardingCandidate[]; total_row_count: number }> {
  const normalized = normalizeName(name)
  // A name hidden or masked for this role may not be used as an existence oracle.
  if (!normalized || (ctx.fieldVisibility?.['person']?.['name_ar'] ?? 'visible') !== 'visible') {
    return { rows: [], total_row_count: 0 }
  }

  const scopedQuery = scoped({
    text: `SELECT p.id, p.name_ar, p.master_job_number, p.status
             FROM person p
            WHERE p.legal_entity_id = $1
              AND p.status <> 'archived'
              AND ${NORMALIZED_NAME_SQL} = $2`,
    values: [ctx.principal.legalEntityId, normalized],
  }, ctx, personScopeColumns(ctx))
  // Add contract-grant subqueries AFTER scoped(): its WHERE detection only sees the
  // top-level WHERE above, never a WHERE nested inside an EXISTS.
  const values = [...scopedQuery.values]
  const personScope = personInScopeClause(ctx, values)
  const query = `${scopedQuery.text}${personScope ? ` AND ${personScope}` : ''} ORDER BY p.id`
  const { rows } = await appPool().query<CandidateDbRow>(query, values)
  const candidates = rows.map((row) => project('person', row, ctx) as OnboardingCandidate)

  if (!ctx.principal.roles.includes('super_admin')) {
    await createAuditWriter().write({
      actorId: ctx.principal.userAccountId,
      legalEntityId: ctx.principal.legalEntityId,
      actorRole: ctx.principal.roles[0] ?? null,
      realm: ctx.principal.realm,
      entityType: 'person',
      entityId: null,
      action: 'read',
      before: null,
      after: { ids: candidates.map((row) => row.id) },
      reason: null,
      reasonCodeId: null,
      ip: null,
      station: null,
      requestId: null,
    })
  }
  return { rows: candidates, total_row_count: candidates.length }
}
