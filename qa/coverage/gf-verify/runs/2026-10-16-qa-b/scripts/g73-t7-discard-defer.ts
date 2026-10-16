import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
const database = 'tajwal_qa_gfvb_g74closed'
if (config.expectedDb !== database || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new HarnessError('CONFIGURATION', 'G-73 requires the guarded lane B Phosphate clone on lane B ports.')
}

const actor = 'U-140'
const discardReason = 'سبب تجريبي للاختبار: بطاقة غير معروفة في عينة QA'
const deferNote = 'ملاحظة QA: إحالة التحقق من البطاقة إلى فريق شؤون الموقع.'
const deferUntil = '2026-10-30T12:00'
const outputPath = path.join(config.runDir, 'data/g73-t7-discard-defer.json')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let saved = false

try {
  const page = await loginAs(context, actor, config)
  const queue = await t7.listQueueByKind(page, { kind: 'unknown_badge' }, {
    config,
    evidence: 'shot',
    evidenceKey: 'g73-t7-open-unknown-badge-queue',
  })
  const candidates = queue.rows.filter(row => row.status === 'open' && row.period_closed !== true && typeof row.id === 'string')
  if (candidates.length < 2) {
    throw new HarnessError('DATABASE', `Expected two open July Phosphate unknown-badge rows; found ${candidates.length}.`)
  }
  const discardId = String(candidates[0]!.id)
  const deferId = String(candidates[1]!.id)
  if (discardId === deferId || !/^[A-Za-z0-9-]+$/.test(discardId) || !/^[A-Za-z0-9-]+$/.test(deferId)) {
    throw new HarnessError('DATABASE', 'The selected T-7 queue item identifiers are malformed or duplicated.')
  }

  const discardDetail = await t7.openDeepLinkedItem(page, { id: discardId }, {
    config,
    evidence: 'shot',
    evidenceKey: 'g73-t7-discard-detail',
  })
  const discardControls = await t7.readResolutionControls(page, {}, { config })
  const discardSubject = discardDetail.subject_ref && typeof discardDetail.subject_ref === 'object' ? discardDetail.subject_ref as Record<string, unknown> : {}
  const discardPeriod = String(discardSubject.period ?? '')
  const discardAllowed = Array.isArray(discardDetail.admissible_resolutions)
    && discardDetail.admissible_resolutions.map(String).includes('discarded')
  if (discardDetail.status !== 'open' || discardDetail.kind !== 'unknown_badge' || !discardAllowed
    || !discardControls.some(label => label.includes('استبعاد')) || discardPeriod !== '2026-07' || discardDetail.period_closed === true) {
    throw new HarnessError('DATABASE', `The selected T-7 item did not expose its open discarded decision: ${JSON.stringify({
      status: discardDetail.status,
      kind: discardDetail.kind,
      admissibleResolutions: discardDetail.admissible_resolutions,
      controls: discardControls,
      period: discardPeriod,
      subjectKeys: Object.keys(discardSubject),
      evidenceKeys: Object.keys(discardEvidence),
      date: discardDate,
      periodClosed: discardDetail.period_closed,
    })}.`)
  }

  const discardResult = await t7.resolveItem(page, { resolution: 'discarded', reason: discardReason }, {
    config,
    evidence: 'full',
    evidenceKey: 'g73-t7-discard-with-reason',
  })
  if (discardResult.status < 200 || discardResult.status >= 300) {
    throw new ProductError('API_NON_2XX', `T-7 discard with reason returned HTTP ${discardResult.status}.`, { status: discardResult.status })
  }

  const deferDetail = await t7.openDeepLinkedItem(page, { id: deferId }, {
    config,
    evidence: 'shot',
    evidenceKey: 'g73-t7-defer-detail',
  })
  const deferSubject = deferDetail.subject_ref && typeof deferDetail.subject_ref === 'object' ? deferDetail.subject_ref as Record<string, unknown> : {}
  const deferPeriod = String(deferSubject.period ?? '')
  if (deferDetail.status !== 'open' || deferDetail.kind !== 'unknown_badge' || deferPeriod !== '2026-07' || deferDetail.period_closed === true) {
    throw new HarnessError('DATABASE', 'The selected T-7 defer target is no longer an open unknown-badge item.')
  }
  const deferResult = await t7.deferItem(page, { until: deferUntil, note: deferNote }, {
    config,
    evidence: 'full',
    evidenceKey: 'g73-t7-defer-with-note',
  })
  if (deferResult.status < 200 || deferResult.status >= 300) {
    throw new ProductError('API_NON_2XX', `T-7 defer with note returned HTTP ${deferResult.status}.`, { status: deferResult.status })
  }

  const readback = readonlyQuery(`SELECT json_build_object(
    'database', current_database(),
    'discard', (SELECT json_build_object('id', q.id, 'kind', q.kind, 'period', q.period,
      'status', q.status, 'resolutionKind', q.resolution_kind, 'resolutionNote', q.resolution_note,
      'actor', u.login) FROM review_queue_item q LEFT JOIN user_account u ON u.id=q.resolved_by WHERE q.id='${discardId}'),
    'defer', (SELECT json_build_object('id', q.id, 'kind', q.kind, 'period', q.period,
      'status', q.status, 'deferredUntil', q.deferred_until::text, 'deferNote', q.defer_note)
      FROM review_queue_item q WHERE q.id='${deferId}')
  )::text`, { name: 'g73-t7-discard-defer-readback', config })
  const parsed = JSON.parse(readback.result) as Record<string, any>
  const valid = parsed.database === database
    && parsed.discard?.kind === 'unknown_badge' && parsed.discard?.period === '2026-07'
    && parsed.discard?.status === 'resolved' && parsed.discard?.resolutionKind === 'discarded'
    && parsed.discard?.resolutionNote === discardReason && parsed.discard?.actor === actor
    && parsed.defer?.kind === 'unknown_badge' && parsed.defer?.period === '2026-07'
    && parsed.defer?.status === 'deferred' && parsed.defer?.deferNote === deferNote
    && String(parsed.defer?.deferredUntil ?? '').startsWith('2026-10-30')

  const report = {
    database,
    gap: 'G-73',
    actor,
    reopenedPeriod: '2026-07',
    queueKind: 'unknown_badge',
    discard: { itemId: discardId, reason: discardReason, httpStatus: discardResult.status, trace: 'traces/g73-t7-discard-with-reason.zip' },
    defer: { itemId: deferId, note: deferNote, until: deferUntil, httpStatus: deferResult.status, trace: 'traces/g73-t7-defer-with-note.zip' },
    readback: parsed,
    readbackFile: path.relative(config.runDir, readback.path),
    valid,
  }
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  saved = true
  process.stdout.write(`G-73 T-7 discard/defer ${JSON.stringify({ database, valid, discardStatus: discardResult.status, deferStatus: deferResult.status, readback: parsed })}\n`)
  if (!valid) throw new HarnessError('DATABASE', `G-73 final SQL read-back differed: ${JSON.stringify(parsed)}.`)
} finally {
  await closeContext(context)
  await browser.close()
  if (!saved) process.stderr.write('G-73 ended before its final report was written; inspect the Playwright trace and current database.\n')
}
