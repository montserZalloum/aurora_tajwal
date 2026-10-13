import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import { HarnessError, ProductError } from '../errors.js'
import { t7 } from './index.js'
import type { E2EConfig } from '../config.js'

export async function runT7AttributionAssignmentSmoke(config: E2EConfig): Promise<void> {
  const itemId = process.env.TAJWAL_E2E_T7_ATTRIBUTION_ITEM_ID?.trim()
  const contractId = process.env.TAJWAL_E2E_T7_ATTRIBUTION_CONTRACT_ID?.trim()
  if (!itemId || !contractId) {
    throw new HarnessError('CONFIGURATION', 'Set TAJWAL_E2E_T7_ATTRIBUTION_ITEM_ID and TAJWAL_E2E_T7_ATTRIBUTION_CONTRACT_ID to the guarded open smoke fixture.')
  }
  if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
    throw new HarnessError('CONFIGURATION', 'T-7 attribution-assignment smoke requires the CEMO stage2 DB and ports 3590/4763.')
  }
  const escapedItem = itemId.replaceAll("'", "''")
  const escapedContract = contractId.replaceAll("'", "''")
  const fixtureRaw = readonlyQuery(`
    SELECT json_build_object(
      'database', current_database(), 'id', rq.id, 'kind', rq.kind, 'status', rq.status,
      'period', rq.period, 'personId', rq.person_id, 'jobNumber', p.master_job_number,
      'entryDate', rq.subject_ref->>'entry_date',
      'candidateIds', rq.evidence->'candidate_contract_ids',
      'candidate', (SELECT json_build_object('id', ec.id, 'title', jt.name_ar, 'department', d.name_ar, 'site', s.name_ar)
        FROM employment_contract ec LEFT JOIN job_title jt ON jt.id=ec.job_title_id
        LEFT JOIN department d ON d.id=ec.department_id LEFT JOIN site s ON s.id=ec.site_id
        WHERE ec.id='${escapedContract}')
    )::text
    FROM review_queue_item rq JOIN person p ON p.id=rq.person_id WHERE rq.id='${escapedItem}'
  `, { name: 'stage2-smoke-t7-attribution-fixture', config }).result.trim()
  const fixture = fixtureRaw ? JSON.parse(fixtureRaw) as {
    database: string; id: string; kind: string; status: string; period: string; personId: string; jobNumber: string;
    entryDate: string; candidateIds: string[]; candidate: { id: string; title: string; department: string; site: string }
  } : null
  if (!fixture || fixture.database !== config.expectedDb || fixture.kind !== 'attribution_ambiguous'
    || fixture.status !== 'open' || fixture.period !== '2026-07' || !fixture.candidateIds.includes(contractId)
    || !fixture.candidate || fixture.candidate.id !== contractId) {
    throw new HarnessError('CONFIGURATION', `T-7 attribution-assignment smoke fixture is not the expected open candidate: ${fixtureRaw || 'missing'}.`)
  }
  const contractLabel = `${fixture.candidate.title} — ${fixture.candidate.department} — ${fixture.candidate.site} — من 01/07/2026`

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-140' })
  let action: Awaited<ReturnType<typeof t7.assignAttributionCandidate>>
  try {
    const page = await loginAs(context, 'U-140', config)
    const detail = await t7.openDeepLinkedItem(page, { id: itemId }, { config, evidence: 'shot', evidenceKey: 'stage2-smoke-t7-attribution-detail' })
    const candidates = Array.isArray(detail.contract_candidates)
      ? detail.contract_candidates as Array<{ employment_contract_id: string; label_ar: string }>
      : []
    if (!candidates.some((candidate) => candidate.employment_contract_id === contractId && candidate.label_ar === contractLabel)) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-7 did not render the exact candidate label expected by the smoke: ${JSON.stringify(candidates)}.`)
    }
    action = await t7.assignAttributionCandidate(page, { itemId, contractLabel }, {
      config, evidence: 'shot', evidenceKey: 'stage2-smoke-t7-attribution-assigned',
    })
  } finally {
    await closeContext(context)
    await browser.close()
  }

  const readbackRaw = readonlyQuery(`
    SELECT json_build_object(
      'database', current_database(),
      'item', (SELECT json_build_object('status',status,'resolutionKind',resolution_kind,
        'contractId',resolution_ref->>'employment_contract_id','resolvedBy',resolved_by)
        FROM review_queue_item WHERE id='${escapedItem}'),
      'pairs', COALESCE((SELECT json_agg(json_build_object('id',pp.id,'entryDate',pp.entry_date::text,
        'inAt',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),
        'outAt',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),
        'contractId',pp.employment_contract_id) ORDER BY pp.in_at)
        FROM punch_pair pp WHERE pp.person_id='${fixture.personId}' AND pp.entry_date=DATE '${fixture.entryDate}'
          AND pp.superseded_by_pair_id IS NULL), '[]'::json)
    )::text
  `, { name: 'stage2-smoke-t7-attribution-assignment-readback', config }).result.trim()
  const readback = JSON.parse(readbackRaw) as {
    database: string; item: { status: string; resolutionKind: string; contractId: string; resolvedBy: string } | null;
    pairs: Array<{ id: string; entryDate: string; inAt: string; outAt: string; contractId: string | null }>
  }
  if (action.status < 200 || action.status >= 300 || action.contractId !== contractId
    || readback.database !== config.expectedDb || readback.item?.status !== 'resolved'
    || readback.item.resolutionKind !== 'assigned_contract' || readback.item.contractId !== contractId
    || readback.pairs.length !== 2 || readback.pairs.some((pair) => pair.contractId !== contractId)) {
    throw new Error(`T-7 assigned-contract smoke readback mismatch: ${JSON.stringify({ action, readback })}`)
  }
  const output = {
    database: config.expectedDb, actor: 'U-140/project_manager', fixture, contractLabel, action, readback,
    note: 'The UI assignment is person-day scoped; the smoke reads back every same-day pair before continuing.',
  }
  const outputPath = path.join(config.runDir, 'data', 'stage2-action-smoke-t7-attribution-assignment.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS T-7 attribution assignment ${JSON.stringify({ database: config.expectedDb, itemId, contractId, pairCount: readback.pairs.length })}\n`)
}
