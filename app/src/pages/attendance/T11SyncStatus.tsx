import { useContext, useEffect, useMemo, useState } from 'react'
import { QueryClientContext } from '@tanstack/react-query'
import { RefreshCcwDot, Inbox, Clock, AlertTriangle, CheckCircle2, Wifi, CloudOff, GitCompareArrows, Database, ShieldAlert, HardDriveDownload, KeyRound } from 'lucide-react'
import type { SyncCommandInput, SyncCommandKind, SyncReferenceSliceResponse } from '@tajwal/contracts'
import { Page, Control, ControlSelect, Timeline } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Tabs'
import type { ScreenDef } from '../../nav/screens'
import { TESTIDS } from '../../testids'
import { fmtDate, fmtDateTime } from '../../lib/format'
import {
  useDevice, setDeviceSite, effectiveSiteId, useOnline, useNow,
  useOutbox, useOutboxDepth, useSyncAttempts,
  useCachedSlice, storeSlice, sliceVerdict, statusVerdict,
  replayOutbox, type ReplayOutcome, type OutboxCommandRow, type StalenessVerdict,
} from '../../pwa'
import { useSyncStatus, useReferenceSlice } from '../../api/sync'
import { useReviewQueue, useResolveQueueItem, type ReviewQueueItemRow, type ResolutionKind } from '../../api/queues'
import { useClients, useSites } from '../../api/org'
import { FALLBACK_QUERY_CLIENT, usePage } from '../../api/query-plumbing'

/**
 * T-11 — حالة المزامنة والبيانات المرجعية (spec.md §2.15, §5; screens.md:109). WIRED (P3-T19, lane B).
 *
 * Every seed constant this screen used to read (`REF_DATASETS_SEED`, `OUTBOX_SEED`,
 * `SYNC_HISTORY`, `buildConflicts()`, `STALE_WINDOW_DAYS = 7`) is deleted, not commented out
 * (CONVENTIONS §6). Where each number now comes from (sync.ts:661-671 names them):
 *
 *   LOCAL (the device's by definition): outbox depth and the pending table (`useOutboxDepth` /
 *   `useOutbox` over the Dexie outbox), the attempt log (`useSyncAttempts`), and the cached
 *   slice (`useCachedSlice`). Rejected receipts are read from the server's result-filtered
 *   status list; the local attempt log is not the complete server receipt history.
 *
 *   SERVER (`GET /api/sync/status`, sync.ts:672-709): `last_synced_at`, the slice's `age_days`,
 *   the staleness window (`sync.ts:71-77 — the response carries the effective value so the
 *   tablet READS it rather than knows it; the hardcoded 7 is gone), and «تعارضات بانتظار
 *   المراجعة» = `totals.open_conflicts` (R-24 / PD-159: the contract wins over spec prose —
 *   a count of UNRESOLVED QUEUE ITEMS, sync.ts:679-686, never the queue's `rows.length`).
 *
 *   The verdict: `statusVerdict(status, dataUpdatedAt)` when the status answered (the server's
 *   window), else `sliceVerdict(cached.slice, stored_at)` — the server's age at the response
 *   plus what elapsed on this device since (`staleness.ts`): the tablet's clock supplies a
 *   duration, never an instant, because «the tablet's clock is not evidence» (sync.ts:299-304,
 *   695-696). That is the ONE local derivation the design permits (sync.ts:309-311).
 *
 * Rulings this wiring lives under:
 *   sync.ts:567-572 — «اعتماد المحلي» / «اعتماد الخادم» render the evidence pair READ-ONLY
 *     and route the decision to `POST /review-queue/{id}/resolve` (never a UI-level
 *     last-writer-wins on money-bearing data). RESOLUTION_REF_FIELD is null for both kinds
 *     (queue.ts:429-430).
 *   PD-291's principle (disabled-until-known, never a queued intent — the ruling itself is
 *     about T-2's sign button): the site picker is disabled until `useSites()` answers (501
 *     in the spec → only the current id shows); «مزامنة الآن» and the refresh are disabled
 *     while «دون اتصال» for the same reason, no intent queued.
 *   PD-292 — polling, not SSE: nothing here opens an EventSource; refetch is TanStack's.
 *   §7.2 — degrade, never refuse: the stale callout keeps «الالتقاط لا يتوقف» verbatim.
 *
 * `GET /api/sync/reference-data` and `GET /api/review-queue` landed under P3-T26; `GET
 * /api/sync/status` landed under P3-T27 (9 Sep 2026, PD-327). The screen renders its LOCAL
 * numbers regardless of the server call's own outcome — an unknown or foreign
 * `device_client_id` is a real 404 now (PD-327), not a route that is merely owed.
 */

/** One badge per outbox command kind — SYNC_COMMAND_KINDS has exactly these three
 *  (enums.ts:410; the prototype's «بصمة يدوية» exists on no endpoint, sync.ts:420-426). */
const KIND_BADGE: Record<SyncCommandKind, { label: string; tone: Tone }> = {
  manual_entry: { label: 'إدخال دوام', tone: 'blue' },
  adjustment: { label: 'تعديل دوام', tone: 'purple' },
  sheet_sign: { label: 'كشف يومي', tone: 'emerald' },
}

/** The freshness card's tiles — one per collection of the slice's `counts` (sync.ts:374-380). */
const REF_COLLECTIONS = [
  { key: 'employees', label: 'الموظفون' },
  { key: 'contracts', label: 'العقود' },
  { key: 'roster_days', label: 'أيام الروستر' },
  { key: 'reason_codes', label: 'الأسباب' },
  { key: 'leave_days', label: 'أيام الإجازات' },
] as const

/** «العنصر» — what the command is addressed to (sync.ts:447-449: the target fields are the
 *  URL an online call would have used). */
function contractSubject(slice: SyncReferenceSliceResponse | null, contractId: string): string | null {
  const contract = slice?.contracts.find((row) => row.employment_contract_id === contractId)
  if (!contract) return null
  const employee = slice?.employees.find((row) => row.person_id === contract.person_id)
  const parts = [employee?.name_ar, employee?.job_title_ar, contract.department_name_ar].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}

function recordSubject(slice: SyncReferenceSliceResponse | null, recordId: string): string | null {
  const rosterDay = slice?.roster_days.find((row) => row.record_id === recordId)
  if (!rosterDay) return null
  const subject = contractSubject(slice, rosterDay.employment_contract_id)
  return subject ? `${subject} · ${fmtDate(rosterDay.date)}` : fmtDate(rosterDay.date)
}

function departmentSubject(slice: SyncReferenceSliceResponse | null, departmentId: string): string | null {
  return slice?.contracts.find((row) => row.department_id === departmentId)?.department_name_ar ?? null
}

function commandSubject(command: SyncCommandInput, slice: SyncReferenceSliceResponse | null): string {
  switch (command.kind) {
    case 'manual_entry':
      return `${contractSubject(slice, command.payload.contract_id) ?? 'عقد دوام'} · ${fmtDate(command.payload.entry_date)}`
    case 'adjustment':
      return recordSubject(slice, command.attendance_record_id) ?? 'تعديل دوام'
    case 'sheet_sign':
      return `${departmentSubject(slice, command.department_id) ?? 'قسم'} · ${fmtDate(command.sheet_date)}`
  }
}

/** `evidence` is detector-written and deliberately open (queue.ts:231-241) — it is never
 *  summed or filtered on; known reference keys become names, and unknown technical values
 *  stay labelled without leaking an opaque identifier into the operator surface. */
function looksOpaqueIdentifier(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    || /^[0-9A-HJKMNP-TV-Z]{26}$/.test(value)
}

function evidenceText(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return looksOpaqueIdentifier(value) ? 'معرّف فني' : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return 'بيانات فنية'
}

/** One side of a sync_conflict's evidence: whatever keys the detector wrote, as text pairs —
 *  no `value`/`actor` shape is assumed (queue.ts:231-241). */
function evidenceValue(key: string, value: unknown, slice: SyncReferenceSliceResponse | null): string {
  if (key === 'contract_id' || key === 'employment_contract_id') {
    return contractSubject(slice, typeof value === 'string' ? value : '') ?? '—'
  }
  if (key === 'attendance_record_id') {
    return recordSubject(slice, typeof value === 'string' ? value : '') ?? '—'
  }
  if (key === 'department_id') {
    return departmentSubject(slice, typeof value === 'string' ? value : '') ?? '—'
  }
  if (key === 'entry_date' || key === 'sheet_date') {
    return typeof value === 'string' ? fmtDate(value) : evidenceText(value)
  }
  if (key === 'reference_slice_id') return 'الشريحة المرجعية المخزَّنة'
  if (key === 'device_client_id') return 'جهاز'
  return evidenceText(value)
}

function evidenceEntries(value: unknown, slice: SyncReferenceSliceResponse | null): [string, string][] {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return Object.entries(value).map(([key, entry]) => [key, evidenceValue(key, entry, slice)])
  }
  return [['value', evidenceValue('value', value, slice)]]
}

/** A sync_conflict card's subject is the person's name when available; the technical key is rendered separately. */
function conflictSubject(item: ReviewQueueItemRow): string {
  return item.subject ?? item.person_name_ar ?? 'تعارض مزامنة'
}

function conflictTechnicalKey(item: ReviewQueueItemRow): string {
  const ref = item.subject_ref
  return 'idempotency_key' in ref ? ref.idempotency_key : item.subject_key
}

/** The freshness answer the screen renders: the server's while the status answered (its
 *  window, its age_days), the cached slice's when the route 404s or the server has issued
 *  this device no slice, «لا شريحة» with neither. */
type Freshness =
  | { source: 'server' | 'cache'; age_days: number; window_days: number; verdict: StalenessVerdict }
  | { source: 'none' }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const ambientClient = useContext(QueryClientContext)
  const queryClient = ambientClient ?? FALLBACK_QUERY_CLIENT

  // ── this tablet: identity, provisioned site, connection ──────────────────────────
  const device = useDevice()
  const site = effectiveSiteId(device)
  const sitesQuery = useSites({ page: 1, limit: 500 })
  const siteRows = sitesQuery.data?.rows ?? []
  const clientsQuery = useClients({ page: 1, limit: 500 })
  const clientNameById = useMemo(
    () => new Map((clientsQuery.data?.rows ?? []).map((client) => [client.id, client.name_ar] as const)),
    [clientsQuery.data],
  )

  const browserOnline = useOnline()
  /** «الاتصال»: initialised from the browser's hint and FOLLOWING it on online/offline
   *  events; a tap is a manual override until the next event — navigator.onLine is a hint,
   *  not evidence (online.ts), so «متصل» means «حاول الآن». */
  // A manual override holds until the browser's hint next CHANGES — then the hint wins again.
  // Cleared in an effect on purpose (an external event resetting a manual choice), because a
  // value-keyed override re-armed itself when the hint came back to the value it was tapped
  // under: «دون اتصال» tapped in town survived a real offline→online round trip and the sync
  // button never re-enabled (found in review).
  const [override, setOverride] = useState<boolean | null>(null)
  useEffect(() => { setOverride(null) }, [browserOnline])
  const onlineSel = override ?? browserOnline
  const setOnlineSel = (value: boolean) => setOverride(value)
  const { page, limit, setPage } = usePage()

  // ── the local half (the numbers that are the device's by definition, sync.ts:665) ──
  // `undefined` = the store is still being read (or the read failed) — NEVER shown as a
  // confident zero: «الصادر فارغ» on first paint while three captures sit unsent is the one
  // lie this screen must not tell (found in review).
  const outboxRowsKnown = useOutbox()
  const outboxRows = outboxRowsKnown ?? []
  const depthKnown = useOutboxDepth()
  const attempts = useSyncAttempts(10)
  const cached = useCachedSlice(site, null)
  const cachedSlice = cached?.slice ?? null

  // ── the server half (sync.ts:646-651) ──
  const statusQuery = useSyncStatus({ deviceClientId: device?.device_client_id, page: 1, limit: 500 })
  const status = statusQuery.data ?? null
  /** The one-tap refresh: never fires on its own (`enabled: false`) — `refetch()` on tap,
   *  only while «متصل», then `storeSlice()` rebuilds the disposable cache (§2.15).
   *  PD-445: `deviceClientId` names this tablet so the fresh slice is ISSUED TO it — a
   *  refresh that omits it gets PD-306's unissued slice and every capture 404s on replay.
   *  `refreshReference()` below also refuses to fire before the device row is read. */
  const sliceQuery = useReferenceSlice(
    { site, coversDays: 7, deviceClientId: device?.device_client_id },
    { enabled: false },
  )
  // Scoped to this tablet's SITE — the queue has no per-device filter (queueQuerySchema) and
  // an unscoped list would offer another site's conflicts under this device's KPI (found in
  // review). The KPI above counts THIS DEVICE's (sync.ts:679-686); the card says «هذا الموقع».
  const conflictsQuery = useReviewQueue(
    { kind: 'sync_conflict', site, page: 1, limit: 50 },
    { enabled: Boolean(site) },
  )
  const resolve = useResolveQueueItem()

  // ── «مزامنة الآن» — the replay. NEVER a fake progress timer; NEVER a local clear:
  //  the KPI is useOutboxDepth() and the table is useOutbox(), both live. ──
  const [replaying, setReplaying] = useState(false)
  const [replayResult, setReplayResult] = useState<ReplayOutcome | null>(null)
  const [replayError, setReplayError] = useState<string | null>(null)

  async function startSync() {
    if (!onlineSel || replaying) return // PD-291: disabled-until-known, never a queued intent
    setReplaying(true)
    setReplayResult(null)
    setReplayError(null)
    try {
      const outcome = await replayOutbox()
      setReplayResult(outcome)
      // SYNC_KEYS.all() and queues.ts's KEYS.all() — status, slice and queue re-answer.
      void queryClient.invalidateQueries({ queryKey: ['sync'] })
      void queryClient.invalidateQueries({ queryKey: ['review-queue'] })
    } catch (error) {
      // The lane-A stub today, a real network failure tomorrow: everything else stays as
      // it was — the outbox is only ever cleared by receipts, inside replay.ts.
      setReplayError(error instanceof Error ? error.message : String(error))
    } finally {
      setReplaying(false)
    }
  }

  async function refreshReference() {
    // PD-291: disabled-until-known — the device row must be read before the id can travel.
    if (!site || !onlineSel || sliceQuery.isFetching || device === undefined) return
    const result = await sliceQuery.refetch()
    if (result.data !== undefined) {
      await storeSlice(result.data)
      void queryClient.invalidateQueries({ queryKey: ['sync'] })
    }
  }

  function resolveConflict(item: ReviewQueueItemRow, kind: ResolutionKind) {
    // RESOLUTION_REF_FIELD is null for both sync_conflict resolutions (queue.ts:429-430).
    resolve.mutate({ id: item.id, body: { resolution_kind: kind, resolution_ref: null } })
  }

  // ── the freshness verdict — statusVerdict when the status answered (the server's
  //  window), else sliceVerdict over the cached slice (file header for the anchor) ──
  // The server's age at the response plus what elapsed on this device since it received it
  // (staleness.ts): `dataUpdatedAt` for the status, `stored_at` for the cached slice.
  const now = useNow()
  let freshness: Freshness = { source: 'none' }
  if (status?.latest_reference_slice) {
    const verdict = statusVerdict(status, statusQuery.dataUpdatedAt, now)
    if (verdict) {
      freshness = {
        source: 'server',
        age_days: verdict.age_days,
        window_days: status.staleness_window_days,
        verdict,
      }
    }
  }
  const cachedVerdict = cached ? sliceVerdict(cached.slice, cached.stored_at, now) : null
  if (freshness.source === 'none' && cachedVerdict) {
    freshness = { source: 'cache', age_days: cachedVerdict.age_days, window_days: cachedVerdict.staleness_window_days, verdict: cachedVerdict }
  }

  const conflictRows = conflictsQuery.data?.rows ?? []
  const rejectedReceipts = statusQuery.data?.rows.filter((receipt) => receipt.result === 'rejected') ?? []
  const outboxPageRows = outboxRows.slice((page - 1) * limit, page * limit)
  const lastOkAttempt = attempts?.find((attempt) => attempt.outcome === 'ok')

  const outboxCols: Col<OutboxCommandRow>[] = [
    { key: 'kind', header: 'النوع', render: (row) => <Badge tone={KIND_BADGE[row.kind].tone}>{KIND_BADGE[row.kind].label}</Badge> },
    {
      key: 'subject', header: 'العنصر', render: (row) => (
        <div>
          <div className="text-[11px] font-semibold text-slate-700">{commandSubject(row.command, cachedSlice)}</div>
          <div className="text-[9px] text-slate-400">مفتاح تقني: <Code>{row.command.idempotency_key}</Code></div>
        </div>
      ),
    },
    { key: 'captured', header: 'وقت الالتقاط', render: (row) => <Code className="text-slate-500">{fmtDateTime(row.command.captured_at)}</Code> },
    {
      key: 'attempts', header: 'المحاولات', numeric: true,
      render: (row) => (
        <span title={row.last_error ?? undefined}>
          <Num kind="int" value={row.attempts} tone={row.attempts > 0 ? 'bad' : 'muted'} />
        </span>
      ),
    },
  ]

  const attemptItems = (attempts ?? []).map((attempt) => ({
    time: fmtDateTime(attempt.finished_at),
    title: attempt.outcome === 'ok' ? 'مزامنة ناجحة' : 'محاولة فاشلة',
    tone: (attempt.outcome === 'ok' ? 'emerald' : 'red') as 'emerald' | 'red',
    body: attempt.outcome === 'ok' ? (
      <>
        أُرسل <Num kind="int" value={attempt.sent} /> · مُسح <Num kind="int" value={attempt.cleared} />
        {attempt.totals && (
          <>
            {' — '}مُطبَّق <Num kind="int" value={attempt.totals.applied} /> · مكرر <Num kind="int" value={attempt.totals.duplicate} />
            {' · '}تعارض <Num kind="int" value={attempt.totals.conflict_queued} /> · مرفوض <Num kind="int" value={attempt.totals.rejected} />
          </>
        )}
      </>
    ) : (
      attempt.error ?? '—'
    ),
  }))

  return (
    <Page
      screen={screen}
      icon={<RefreshCcwDot className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="موقع هذا الجهاز">
            {/* The provisioning step (docs/ops/tablet-provisioning.md). PD-291: disabled
                until the catalogue answers — while it fails, only the current id shows. */}
            <ControlSelect
              data-testid={TESTIDS.t11.sitePicker}
              value={site}
              disabled={sitesQuery.data === undefined}
              onChange={(event) => void setDeviceSite(event.target.value)}
            >
              {siteRows.length === 0 ? (
                <option value={site}>{site ? 'الموقع الحالي غير متاح' : '— اختر موقع هذا الجهاز —'}</option>
              ) : (
                <>
                  {!siteRows.some((s) => s.id === site) && <option value={site}>{site ? 'الموقع الحالي غير متاح' : '— اختر موقع هذا الجهاز —'}</option>}
                  {siteRows.map((s) => <option key={s.id} value={s.id}>{s.name_ar} · {clientNameById.get(s.client_id) ?? 'عميل غير معروف'}</option>)}
                </>
              )}
            </ControlSelect>
          </Control>
          <Control label="الاتصال">
            <Segmented touch value={onlineSel ? 'on' : 'off'} onChange={(v) => setOnlineSel(v === 'on')}
              options={[{ value: 'off', label: 'دون اتصال', icon: <CloudOff className="w-3.5 h-3.5" /> }, { value: 'on', label: 'متصل', icon: <Wifi className="w-3.5 h-3.5" /> }]} />
          </Control>
        </>
      }
      actions={
        <Button variant="primary" touch icon={<RefreshCcwDot className={replaying ? 'w-4 h-4 animate-spin' : 'w-4 h-4'} />}
          disabled={!onlineSel || replaying} onClick={() => void startSync()}>
          {replaying ? 'جارٍ المزامنة…' : 'مزامنة الآن'}
        </Button>
      }
    >
      {replaying && (
        // Indeterminate — the replay reports no percentage, and a fake one is a lie.
        <div className="h-1.5 w-full bg-slate-200 rounded overflow-hidden shrink-0" role="progressbar" aria-label="جارٍ المزامنة">
          <div className="h-full w-1/3 bg-blue-600 rounded animate-pulse" />
        </div>
      )}

      {replayResult && (
        // A failed replay reads as a FAILURE (red, «الصادر بقي كما هو»), never as a sync that
        // sent N and applied none — replay.ts returns failures, it does not throw them.
        <Callout tone={replayResult.failed ? 'red' : 'emerald'} title={replayResult.failed ? 'تعذّرت المزامنة — الصادر بقي كما هو، أعد المحاولة حال توفر الاتصال' : undefined} icon={replayResult.failed ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />} className="shrink-0">
          أُرسل <Num kind="int" value={replayResult.sent} /> — مُطبَّق <Num kind="int" value={replayResult.totals.applied} /> · مكرر <Num kind="int" value={replayResult.totals.duplicate} /> · تعارض <Num kind="int" value={replayResult.totals.conflict_queued} /> · مرفوض <Num kind="int" value={replayResult.totals.rejected} />
          {replayResult.error && <span className="block mt-1">{replayResult.error}</span>}
        </Callout>
      )}

      {replayError && (
        <Callout tone="red" title="تعذّرت المزامنة" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {replayError} — الصادر بقي كما هو، أعد المحاولة حال توفر الاتصال.
        </Callout>
      )}

      {!onlineSel && (
        <Callout tone="blue" icon={<CloudOff className="w-4 h-4" />} title="لا يوجد اتصال الآن" className="shrink-0">
          الحالة أدناه محفوظة من آخر اتصال — «مزامنة الآن» ستُفعَّل تلقائياً حال توفر الشبكة. الالتقاط على T-10 يستمر بلا تعطيل.
        </Callout>
      )}

      {/* A 404 here is a tablet the server has never met — the ORDINARY first minute of a
          new device (PD-445), not a fault; never a crash. The LOCAL numbers below render
          regardless. */}
      {statusQuery.isError && (
        <Callout tone="red" title="تعذّر تحميل حالة المزامنة من الخادم" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {statusQuery.error.messageAr || statusQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
          {statusQuery.error.status === 404 && (
            <span className="block mt-1">لم يُسجَّل هذا الجهاز بعد — يُسجَّل تلقائياً عند الضغط على «تحديث البيانات المرجعية» أثناء الاتصال.</span>
          )}
          {statusQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {statusQuery.error.traceId}</span>}
        </Callout>
      )}

      {freshness.source !== 'none' && freshness.verdict.stale && (
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title={`شريحة الروستر المخزّنة قديمة — منذ ${freshness.age_days} يوماً`} className="shrink-0">
          التعبئة المقترحة على شاشة الالتقاط (T-10) ستظهر باهتة بعمرها بدل تطبيقها تلقائياً. الالتقاط لا يتوقف: السجلات الجديدة تُحفظ بعلم «يدوي» بدل «مقترح» وتُعاد مطابقتها مع الخادم عند المزامنة — أي تعارض ينتقل لقائمة المراجعة أدناه بدل تجاهله (<RefTag>§7.2</RefTag>). زامن قبل التوجه إلى الموقع، فهذه هي اللحظة الوحيدة التي يكون فيها التحذير قابلاً للتنفيذ.
        </Callout>
      )}

      {freshness.source !== 'none' && !freshness.verdict.stale && freshness.verdict.warning && (
        <Callout
          tone="amber"
          icon={<AlertTriangle className="w-4 h-4" />}
          title="تقترب شريحة الروستر من سقف التقادم — زامن قبل التوجه إلى الموقع"
          className="shrink-0"
          right={
            <Button touch variant="secondary" disabled={!onlineSel || !site || sliceQuery.isFetching || device === undefined} onClick={() => void refreshReference()}>
              تحديث البيانات المرجعية
            </Button>
          }
        >
          التحذير يظهر الآن لأن الاتصال متاح الآن — تنبيه يُكتشف في الموقع بعد انقطاع التغطية لا ينفع أحداً (<RefTag>§7.2</RefTag>).
        </Callout>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
        <KpiCard label="عمق الصادر" value={depthKnown === undefined ? <span className="text-slate-400">…</span> : <Num value={depthKnown} kind="int" tone={depthKnown > 0 ? 'bad' : 'good'} />} icon={<Inbox className="w-4 h-4" />} tone="red" context={depthKnown === undefined ? 'يقرأ الجهاز صادره…' : 'عناصر بانتظار الإرسال'} />
        <KpiCard
          label="آخر مزامنة ناجحة"
          value={status
            ? (status.last_synced_at !== null
              ? <span className="num text-lg">{fmtDateTime(status.last_synced_at)}</span>
              : <span className="text-base text-slate-500">لم تتم مزامنة</span>)
            : <span className="text-slate-400">—</span>}
          icon={<Clock className="w-4 h-4" />}
          tone="blue"
          context={attempts === undefined ? '…' : lastOkAttempt ? <>آخر محاولة محلية: <Code>{fmtDateTime(lastOkAttempt.finished_at)}</Code></> : 'لا محاولات'}
        />
        <KpiCard
          label="عمر شريحة الروستر"
          value={freshness.source === 'none'
            ? <span className="text-slate-400">—</span>
            : <Num value={freshness.age_days} kind="int" suffix=" يوم" tone={freshness.verdict.stale ? 'bad' : 'good'} />}
          icon={<ShieldAlert className="w-4 h-4" />}
          tone={freshness.source === 'none' ? 'slate' : freshness.verdict.stale ? 'amber' : 'emerald'}
          context={freshness.source === 'none'
            ? 'لا شريحة'
            : <>سقف التقادم <Num kind="int" value={freshness.window_days} /> أيام{freshness.source === 'server' ? ' — §7.2' : ' — من الشريحة المخزَّنة'}</>}
        />
        {/* R-24: totals.open_conflicts — unresolved queue items (sync.ts:679-686), never
            the queue's rows.length; «—» while the status has not answered. */}
        <KpiCard
          label="تعارضات بانتظار المراجعة"
          value={status
            ? <Num value={status.totals.open_conflicts} kind="int" tone={status.totals.open_conflicts > 0 ? 'bad' : 'good'} />
            : <span className="text-slate-400">—</span>}
          icon={<GitCompareArrows className="w-4 h-4" />}
          tone="purple"
          context="من هذا الجهاز — محلي ↔ خادم"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 shrink-0">
        <Card
          title="حداثة البيانات المرجعية المخزَّنة"
          icon={<Database className="w-3.5 h-3.5" />}
          refId="§7.2"
          actions={
            <Button touch variant="secondary" icon={<RefreshCcwDot className={sliceQuery.isFetching ? 'w-3.5 h-3.5 animate-spin' : 'w-3.5 h-3.5'} />}
              disabled={!onlineSel || !site || sliceQuery.isFetching || device === undefined} onClick={() => void refreshReference()}>
              {sliceQuery.isFetching ? 'جارٍ التحديث…' : 'تحديث البيانات المرجعية'}
            </Button>
          }
        >
          {cachedSlice && cachedVerdict ? (
            <div className="grid grid-cols-2 gap-2">
              {REF_COLLECTIONS.map(({ key, label }) => {
                const verdict = cachedVerdict
                return (
                  <div key={key} className={`border rounded p-2 flex items-start justify-between gap-2 ${verdict.stale ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-slate-700 truncate">{label}</div>
                      <div className="text-[10px] text-slate-500">
                        <Num kind="int" value={cachedSlice.counts[key]} /> — <span className="num">{fmtDateTime(cachedSlice.generated_at)}</span>
                      </div>
                    </div>
                    <Badge tone={verdict.stale ? 'amber' : verdict.warning ? 'amber' : 'emerald'}>
                      {verdict.stale ? `قديم — ${verdict.age_days}ي` : verdict.warning ? 'يقترب من السقف' : 'حديث'}
                    </Badge>
                  </div>
                )
              })}
            </div>
          ) : cached === undefined ? (
            <p className="text-[11px] text-slate-400">يقرأ الجهاز شريحته المخزَّنة…</p>
          ) : (
            <p className="text-[11px] text-slate-400">لا شريحة مخزَّنة على هذا الجهاز — اضغط «تحديث البيانات المرجعية» وأنت متصل قبل التوجه إلى الموقع.</p>
          )}
          {sliceQuery.isError && (
            <Callout tone="red" title="تعذّر تحديث البيانات المرجعية" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="mt-2">
              {sliceQuery.error.messageAr || sliceQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
              {sliceQuery.error.status === 404 && (
                <span className="block mt-1">الخادم لا يعرف هذا الموقع (<Code>404</Code>) — تحقّق من «موقع هذا الجهاز» أعلاه.</span>
              )}
              {sliceQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {sliceQuery.error.traceId}</span>}
            </Callout>
          )}
        </Card>

        <Card
          title="عمق الصادر — العناصر المعلَّقة" icon={<Inbox className="w-3.5 h-3.5" />} bodyClass="p-0"
          footer={outboxRowsKnown !== undefined && (
            <div className="flex items-center justify-between gap-3">
              <RowCount n={outboxRows.length} label="عنصر" />
              <Pager page={page} limit={limit} totalRowCount={outboxRows.length} onPage={setPage} />
            </div>
          )}
        >
          {outboxRowsKnown === undefined ? (
            <p className="text-[11px] text-slate-400 p-3">يقرأ الجهاز صادره…</p>
          ) : (
            <DataTable touch cols={outboxCols} rows={outboxPageRows} rowKey={(row) => row.idempotency_key} totalRowCount={outboxRows.length} footer countLabel="عنصر"
              empty={<span className="flex items-center gap-1.5 justify-center text-emerald-600"><CheckCircle2 className="w-4 h-4" />لا عناصر معلَّقة — الصادر فارغ</span>} />
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 shrink-0">
        <Card title="سجل عمليات المزامنة الأخيرة" icon={<Clock className="w-3.5 h-3.5" />} bodyClass="p-3">
          {attempts === undefined ? (
            <p className="text-[11px] text-slate-400">…</p>
          ) : attemptItems.length === 0 ? (
            <p className="text-[11px] text-slate-400">لا محاولات مزامنة بعد على هذا الجهاز.</p>
          ) : (
            <Timeline items={attemptItems} />
          )}
          {/* A rejection the supervisor cannot read is a rejection he answers by sending it
              again (sync.ts:608-612) — the reason stays beside the command. */}
          {rejectedReceipts.length > 0 && (
            <div className="mt-3 border-t border-slate-100 pt-2">
              <div className="micro mb-1.5">إيصالات مرفوضة — تُقرأ ولا تُعاد</div>
              <ul className="space-y-1.5">
                {rejectedReceipts.map((receipt) => (
                  <li key={receipt.idempotency_key} className="flex items-start gap-2 text-[11px]">
                    <Badge tone={KIND_BADGE[receipt.command_kind].tone}>{KIND_BADGE[receipt.command_kind].label}</Badge>
                    <span className="min-w-0">
                      <span className="block text-red-700">{receipt.rejection_reason ?? '—'}</span>
                      <Code className="text-[10px] text-slate-400">{fmtDateTime(receipt.received_at)}</Code>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
        <Card title="لماذا الصادر مقدَّس والمخزن المؤقت قابل للإتلاف" icon={<HardDriveDownload className="w-3.5 h-3.5" />} refId="§7.2" bodyClass="p-2.5">
          <ul className="space-y-1.5 text-[11px] text-slate-600">
            <li className="flex items-start gap-1.5"><HardDriveDownload className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />التقاط تابلت المشرف لا يغطيه RPO — الصادر (outbox) يُكتب أولاً ويُزامَن أولاً في مخزن منفصل عن ذاكرة العرض المؤقتة.</li>
            <li className="flex items-start gap-1.5"><Database className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />تخزين iPadOS للـ PWA قد يُفرغه النظام تحت ضغط المساحة — لذلك تُعامَل نسخة البيانات المرجعية كقابلة للإتلاف ويُعاد بناؤها من الخادم، بعكس الصادر.</li>
            <li className="flex items-start gap-1.5"><KeyRound className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />كل أمر يحمل مفتاح تكرار (idempotency key) — إعادة المحاولة بعد انقطاع لا تُنتج ازدواجية عند إعادة التشغيل.</li>
          </ul>
        </Card>
      </div>

      <Card title="تعارضات بانتظار المراجعة — هذا الموقع" icon={<GitCompareArrows className="w-3.5 h-3.5" />} refId="§7.2 — لا last-writer-wins" className="flex-1 min-h-0" bodyClass="overflow-y-auto"
        actions={conflictsQuery.data && <RowCount n={conflictsQuery.data.total_row_count} label="بند" />}>
        {!site ? (
          <div className="text-center text-xs text-slate-500 py-6">اختر موقع هذا الجهاز أولاً لعرض تعارضات المزامنة.</div>
        ) : conflictsQuery.isError ? (
          <Callout tone="red" title="تعذّر تحميل تعارضات المزامنة" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {conflictsQuery.error.messageAr || conflictsQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
            {conflictsQuery.error.status === 404 && (
              <span className="block mt-1">الخادم أجاب <Code>404</Code> على <Code>GET /api/review-queue</Code>.</span>
            )}
            {conflictsQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {conflictsQuery.error.traceId}</span>}
          </Callout>
        ) : conflictRows.length === 0 ? (
          <div className="text-center text-xs text-slate-400 py-6">لا تعارضات حالياً</div>
        ) : (
          <div className="space-y-2">
            {conflictRows.map((item) => (
              <div key={item.id} className="border border-slate-200 rounded overflow-hidden">
                <div className="flex items-center justify-between gap-2 bg-slate-50 px-2.5 py-1.5 border-b border-slate-200">
                  <span className="text-xs font-bold text-slate-800 min-w-0 truncate">
                    <span>{conflictSubject(item)}</span>
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    <Code className="text-[11px] text-slate-500">{fmtDateTime(item.detected_at)}</Code>
                    <Badge tone="red" dot>بانتظار القرار</Badge>
                  </span>
                </div>
                <div className="px-2.5 pt-1 text-[9px] text-slate-400">مفتاح تقني: <Code>{conflictTechnicalKey(item)}</Code></div>
                {/* Both versions side by side, READ-ONLY — the pair is the evidence the
                    decision is taken over, never a toggle (sync.ts:560-572). */}
                <div className="grid grid-cols-2 divide-x divide-x-reverse divide-slate-200">
                  {([['offline', 'القيمة المحلية — من الجهاز'], ['server', 'قيمة الخادم — مركزي']] as const).map(([side, sideLabel]) => (
                    <div key={side} className="p-2.5">
                      <div className="text-[10px] text-slate-500 font-semibold mb-1">{sideLabel}</div>
                      <dl className="space-y-1">
                        {evidenceEntries(item.evidence[side], cachedSlice).map(([key, text]) => (
                          <div key={key} className="flex items-baseline gap-2 text-[11px]">
                            <dt className="shrink-0 text-[9px] text-slate-400">مفتاح تقني: <Code>{key}</Code></dt>
                            <dd className="text-slate-500 break-all min-w-0">{text}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  ))}
                </div>
                {/* The static pair is sanctioned for THIS kind by sync.ts:566-573 (the two
                    resolution kinds are the rule's own) — the PD-116 exception to queues.ts's
                    «admissible_resolutions is the only source of resolve buttons»; a server that
                    narrows one item answers 422 and the callout below shows it. */}
                <div className="flex items-center gap-2 px-2.5 py-2 border-t border-slate-100 bg-slate-50/60">
                  <Button touch variant="primary" disabled={resolve.isPending}
                    onClick={() => resolveConflict(item, 'offline_version_applied')}>
                    اعتماد المحلي
                  </Button>
                  <Button touch variant="secondary" disabled={resolve.isPending}
                    onClick={() => resolveConflict(item, 'server_version_kept')}>
                    اعتماد الخادم
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        {resolve.isError && (
          <Callout tone="red" title="تعذّر تنفيذ القرار" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="mt-2">
            {resolve.error.messageAr || resolve.error.messageEn || 'تعذّر الاتصال بالخادم'}
            {resolve.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {resolve.error.traceId}</span>}
          </Callout>
        )}
      </Card>
    </Page>
  )
}
