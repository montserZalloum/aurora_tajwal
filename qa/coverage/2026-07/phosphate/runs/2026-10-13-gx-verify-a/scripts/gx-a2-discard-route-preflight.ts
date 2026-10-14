import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { t2, t7 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new HarnessError('CONFIGURATION', 'gx-a2 route preflight refuses a non-main gx-qa-a database.')
const runDir = resolve(config.runDir)
const worktree = resolve(process.env.TAJWAL_E2E_WORKTREE ?? process.cwd())
const audit = JSON.parse(readFileSync(resolve(runDir, 'data/source-event-audit.json'), 'utf8')) as {
  dates?: Array<{ date: string; blockers?: Array<{ event?: { alias?: string; date?: string; direction?: string; eventKeyHash?: string; pairOwners?: unknown[]; queue?: Array<{ keyHash?: string; kind?: string; status?: string }> } }> }>
}
const first = (audit.dates ?? []).flatMap((day) => (day.blockers ?? []).map((blocker) => ({ date: day.date, event: blocker.event })))
  .find(({ event }) => event?.date && event.eventKeyHash && ['IN', 'OUT'].includes(event.direction ?? '')
    && (event.pairOwners ?? []).length === 0
    && (event.queue ?? []).some((queue) => queue.status === 'open' && ['orphan_out', 'unpaired_punch'].includes(queue.kind ?? '')))
if (!first?.event) throw new HarnessError('CONFIGURATION', 'Source audit did not contain an open unmatched T-7 target.')
const event = first.event
const targetQueue = (event.queue ?? []).find((queue) => queue.status === 'open' && ['orphan_out', 'unpaired_punch'].includes(queue.kind ?? ''))!
const kind = targetQueue.kind!
const md5 = (value: string) => createHash('md5').update(value).digest('hex')
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
const workDate = (row: Record<string, unknown>) => {
  const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
  const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
  const value = subject.entry_date ?? subject.date ?? evidence.entry_date ?? evidence.date
  return typeof value === 'string' ? value.slice(0, 10) : null
}
const safePath = resolve(runDir, 'data/gx-a2-discard-route-preflight.json')
const outPath = resolve(worktree, 'lanes-gx/qa-a2/gx-a2-discard-route-preflight.json')

const browser = await launchBrowser(config)
const t7Context = await createContext(browser, { config, userId: 'U-140' })
const t2Context = await createContext(browser, { config, userId: 'U-121' })
const out: Record<string, unknown> = {
  case: 'gx-a2 T-7 discarded route capability preflight',
  database: config.expectedDb,
  readOnly: true,
  t7ActorAlias: 'U-140',
  target: { date: first.date, alias: event.alias, direction: event.direction, kind, eventKeyHash: event.eventKeyHash, queueKeyHash: targetQueue.keyHash },
  mutationSubmitted: false,
}
let stage = 'U140 login and queue list'
let candidateCount: number | null = null
try {
  const t7Page = await loginAs(t7Context, 'U-140', config)
  const listed = await t7.listQueueByKind(t7Page, { kind }, { config })
  const candidates = listed.rows.filter((row) => {
    const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
    const eventId = typeof subject.punch_event_id === 'string' ? subject.punch_event_id : ''
    return row.status === 'open' && row.kind === kind && workDate(row as Record<string, unknown>) === first.date
      && aliasOf(row.person_name_ar) === event.alias && Boolean(row.id)
      && md5(`gx-a-source-audit:${row.id}`) === targetQueue.keyHash
      && eventId.length > 0 && md5(`gx-a-source-audit:${eventId}`) === event.eventKeyHash
  })
  candidateCount = candidates.length
  stage = 'open exact audited U140 queue item'
  if (candidates.length !== 1) throw new HarnessError('CONFIGURATION', 'First audited T-7 target did not match exactly one open row by alias, date, and source-audit hashes.')
  const item = await t7.openDeepLinkedItem(t7Page, { id: candidates[0]!.id }, { config })
  stage = 'read discarded control and detail'
  const controls = await t7.readResolutionControls(t7Page, {}, { config })
  const admissible = Array.isArray(item.admissible_resolutions) && item.admissible_resolutions.map(String).includes('discarded')
  const resolutionRefField = (item.resolution_ref_field as Record<string, unknown> | undefined)?.discarded
  if (!admissible || resolutionRefField !== null || !controls.some((label) => label.includes('استبعاد'))) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The first audited item did not expose the expected discarded resolution in T-7.')
  }
  out.t7 = {
    status: 'PASS',
    targetMatchedExactly: true,
    discardedAdmissible: admissible,
    discardedControlVisible: true,
    resolutionRefField: resolutionRefField === null ? null : 'unexpected-non-null',
    resolutionRefFieldSource: 'Owning T-7 detail action response item.resolution_ref_field.discarded',
    reasonControlAvailableByCurrentUiContract: false,
    reasonControlEvidence: 'The detail response names no resolution reference for discarded; current T-7 branch renders its form only when the reference field is truthy (T07ReviewQueues.tsx).',
    reason: 'The owning T-7 UI supports discarded but offers no reference/reason input for that choice; the exact fixture wording cannot be persisted through the existing action.',
  }

  stage = 'U121 readiness action'
  const t2Page = await loginAs(t2Context, 'U-121', config)
  const readiness = await t2.readDailySheetReadiness(t2Page, { date: first.date, site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config })
  out.t2 = {
    actorAlias: 'U-121',
    date: first.date,
    status: 'PASS',
    ready: readiness.ready,
    signControlPresent: readiness.signControlPresent,
    signDisabled: readiness.signDisabled,
    blockerCount: readiness.blockers.length,
    blockerKinds: Object.fromEntries([...new Set(readiness.blockers.map((row) => row.kind))].sort().map((blockerKind) => [blockerKind, readiness.blockers.filter((row) => row.kind === blockerKind).length])),
    blockerAliases: [...new Set(readiness.blockers.map((row) => aliasOf(row.employee.display_name)).filter((value): value is string => Boolean(value)))],
  }
} catch (error) {
  out.status = 'NON_PASS'
  out.failureStage = stage
  if (candidateCount !== null) out.candidateCount = candidateCount
  out.failure = {
    class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
    kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : error instanceof Error ? error.name : 'UnknownError',
    ...(error instanceof ProductError && error.status ? { httpStatus: error.status } : {}),
  }
} finally {
  mkdirSync(resolve(runDir, 'data'), { recursive: true, mode: 0o700 })
  mkdirSync(resolve(worktree, 'lanes-gx/qa-a2'), { recursive: true, mode: 0o700 })
  writeFileSync(safePath, `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  await closeContext(t7Context)
  await closeContext(t2Context)
  await browser.close()
}
process.stdout.write(`${JSON.stringify(out)}\n`)
