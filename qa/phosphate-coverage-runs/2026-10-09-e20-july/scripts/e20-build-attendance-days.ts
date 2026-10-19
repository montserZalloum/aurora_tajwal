// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Join read-only T-2/T-4/SQL evidence into an alias-only 31-day system readback.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
function read<T>(path: string): T { return JSON.parse(readFileSync(`${runDir}/${path}`, 'utf8')) as T }

type Day = {
  date: string
  pairs: Array<Record<string, unknown>>
  raw_punches: Array<Record<string, unknown>>
  review_items: Array<Record<string, unknown>>
  classification: null | Record<string, unknown>
  device_seconds: number
  attendance_record_payable_seconds: number
  attendance_records: Array<Record<string, unknown>>
  attendance_record_count: number
  approved_leave_requests: Array<Record<string, unknown>>
}
type Readiness = { date: string; verdict: string; blockers: Array<{ alias: string; kind: string; has_resolution_link: boolean }> }
type Unpaired = { alias: string; date: string; queue_alias: string; kind: string; status: string; admissible_resolutions: string[]; visible_controls: string[]; decision_reason: string }
type Unauthorized = { alias: string; date: string; kind: string; sequence: number; unauthorizedSeconds: number; decision: string; businessReason: string; httpStatus: number }

const sql = read<{ build_commit: string; database: string; current_classifier_version: number; days: Day[] }>('system/e20-attendance-sql-readback.json')
const t2 = read<{ build_commit: string; days: Array<{ date: string; record_present: boolean; displayed_hours: string | null; locked: boolean; segments: unknown[] }> }>('data/e20-t2-grid-hours.json')
const t4 = read<{ build_commit: string; total_fields: Record<string, unknown>; days: Array<{ date: string; day_class: string; displayed_hours: string | null; payable_seconds: number | null }> }>('system/e20-t4-month.json')
const readiness = read<{ build_commit: string; dates: Readiness[] }>('system/e20-p2-blocker-readiness.json')
const unpaired = read<{ build_commit: string; items: Unpaired[] }>('data/e20-unpaired-t7-details.json')
const ot = read<{ build_commit: string; items: Unauthorized[] }>('data/unauthorised-ot-decisions.json')
const sheetChains = read<{ build_commit: string; dates: Array<{ date: string; final_locked: boolean }> }>('data/e20-p2-blocker-sheet-decisions.json')
const july14Client = read<{ build_commit: string; date: string; t2_status: string }>('system/e20-july14-client-approval.json')
const dailySheets = read<{ build_commit: string; sheets: Array<{ date: string; final_readback?: { locked?: boolean } }> }>('data/daily-sheets-july.json')
for (const evidence of [sql, t2, t4, readiness, unpaired, ot, sheetChains, july14Client, dailySheets]) {
  if (evidence.build_commit !== buildCommit) throw new Error('Attendance evidence mixes build commits.')
}
if (sql.database !== 'tajwal_qa_e20jul' || sql.days.length !== 31 || t2.days.length !== 31 || t4.days.length !== 31) {
  throw new Error('Attendance evidence is incomplete or targets another clone.')
}

const t2ByDate = new Map(t2.days.map((day) => [day.date, day]))
const t4ByDate = new Map(t4.days.map((day) => [day.date, day]))
const readinessByDate = new Map(readiness.dates.map((day) => [day.date, day]))
const unpairedByDate = new Map(unpaired.items.map((item) => [item.date, item]))
const otByDate = new Map(ot.items.filter((item) => item.alias === 'E20').map((item) => [item.date, item]))
const laterConfirmedLockedDates = new Set([
  ...sheetChains.dates.filter((item) => item.final_locked).map((item) => item.date),
  ...dailySheets.sheets.filter((item) => item.final_readback?.locked).map((item) => item.date),
  ...(july14Client.t2_status === 'مقفل' ? [july14Client.date] : []),
])
const deviceAlias = new Map<string, string>()
function aliasDevice(value: unknown): string {
  const key = typeof value === 'string' && value ? value : 'unknown-device'
  if (!deviceAlias.has(key)) deviceAlias.set(key, `device-${deviceAlias.size + 1}`)
  return deviceAlias.get(key)!
}
function normalizedDayClass(label: string): 'work' | 'rest' | 'holiday' | 'unknown' {
  if (label === 'عمل') return 'work'
  if (label === 'راحة' || label === 'جمعة') return 'rest'
  if (/عطلة|holiday/i.test(label)) return 'holiday'
  return 'unknown'
}

const days = sql.days.map((day) => {
  const cell = t2ByDate.get(day.date)!
  const t4Day = t4ByDate.get(day.date)!
  const currentReadiness = readinessByDate.get(day.date)
  const classification = day.classification
  const otDecision = otByDate.get(day.date)
  const queueItems = day.review_items.map((item) => {
    if (item.kind !== 'unauthorised_overtime') return { ...item, queue_alias: `E20-${String(item.kind).toUpperCase()}-${day.date.slice(-2)}` }
    const queuedSeconds = typeof item.unauthorised_seconds === 'number' ? item.unauthorised_seconds : null
    const currentSeconds = typeof classification?.unauthorised_overtime_seconds === 'number' ? classification.unauthorised_overtime_seconds : null
    return {
      ...item,
      queue_alias: `E20-UNAUTH-OT-${day.date.slice(-2)}`,
      reviewer_decision: otDecision?.decision ?? item.resolution_kind ?? null,
      business_reason: otDecision?.businessReason ?? 'No overtime authorisation was granted; item remains unauthorised.',
      current_classifier_unauthorised_seconds: currentSeconds,
      queue_seconds_match_current_classifier: queuedSeconds === null || currentSeconds === null ? null : queuedSeconds === currentSeconds,
    }
  })
  const openUnpaired = unpairedByDate.get(day.date)
  if (openUnpaired) {
    const existing = queueItems.find((item) => item.kind === 'unpaired_punch')
    const detail = {
      queue_alias: openUnpaired.queue_alias,
      status: openUnpaired.status,
      resolution_kind: null,
      admissible_resolutions: openUnpaired.admissible_resolutions,
      visible_controls: openUnpaired.visible_controls,
      business_reason: openUnpaired.decision_reason,
    }
    if (existing) Object.assign(existing, detail)
    else queueItems.push({ kind: 'unpaired_punch', ...detail })
  }
  const leaveRequests = day.approved_leave_requests.map((request) => {
    const tiers = Array.isArray(request.tier_applied) ? request.tier_applied as Array<Record<string, unknown>> : []
    return {
      type_code: request.type_code ?? null,
      status: request.status ?? null,
      request_from: request.request_from ?? null,
      request_to: request.request_to ?? null,
      requested_days: request.requested_days ?? null,
      tier_applied: tiers.map((tier) => ({ sequence: tier.sequence ?? null, day_index: tier.day_index ?? null, pay_percentage: tier.pay_percentage ?? tier.pct ?? null })),
    }
  })
  return {
    date: day.date,
    day_class: normalizedDayClass(t4Day.day_class),
    day_class_display: t4Day.day_class,
    raw_punches: day.raw_punches.map((punch) => ({
      local_at: punch.local_at ?? null,
      direction: punch.direction ?? null,
      device: aliasDevice(punch.device),
      paired: punch.paired ?? null,
      resolution_status: punch.resolution_status ?? null,
    })),
    pairs: day.pairs.map((pair) => ({
      in_local_at: pair.in_local_at ?? null,
      out_local_at: pair.out_local_at ?? null,
      duration_seconds: pair.duration_seconds ?? null,
      pairing_method: pair.pairing_method ?? null,
      confidence: pair.confidence ?? null,
      origin: pair.origin ?? null,
      held: pair.held ?? null,
      effective: pair.effective ?? null,
    })),
    device_seconds: day.device_seconds,
    attendance_payable_seconds: day.attendance_record_payable_seconds,
    basic_seconds: classification?.basic_seconds ?? null,
    overtime_seconds: classification?.overtime_seconds ?? null,
    authorised_overtime_seconds: classification?.authorised_overtime_seconds ?? null,
    unauthorised_overtime_seconds: classification?.unauthorised_overtime_seconds ?? null,
    rest_day_seconds: classification?.rest_day_seconds ?? null,
    holiday_seconds: classification?.holiday_seconds ?? null,
    classifier_version: classification?.max_classifier_version ?? null,
    classification_last_computed_at: classification?.last_computed_at ?? null,
    attendance_record_count: day.attendance_record_count,
    attendance_records: day.attendance_records,
    leave_seconds: leaveRequests.length ? null : 0,
    approved_leave_requests: leaveRequests,
    t2: {
      record_present: cell.record_present,
      displayed_hours: cell.displayed_hours,
      cell_locked: cell.locked || laterConfirmedLockedDates.has(day.date),
      lock_source: laterConfirmedLockedDates.has(day.date) ? 'later confirmed T-2/sheet-chain readback' : 'T-2 month-grid readback',
      segments: cell.segments,
      readiness: currentReadiness ? {
        verdict: currentReadiness.verdict,
        blockers: currentReadiness.blockers.map((blocker) => ({ alias: blocker.alias, kind: blocker.kind, has_resolution_link: blocker.has_resolution_link })),
      } : null,
    },
    t4: { displayed_hours: t4Day.displayed_hours, payable_seconds: t4Day.payable_seconds },
    queue_items: queueItems,
  }
}).sort((left, right) => left.date.localeCompare(right.date))

const mismatches = days.flatMap((day) => day.queue_items.flatMap((item) =>
  item.kind === 'unauthorised_overtime' && item.queue_seconds_match_current_classifier === false
    ? [{ date: day.date, queue_seconds: item.unauthorised_seconds, current_classifier_seconds: item.current_classifier_unauthorised_seconds, status: item.status }]
    : [],
))
const output = {
  build_commit: buildCommit,
  database: sql.database,
  subject_alias: 'E20',
  month: '2026-07',
  source: 'read-only SQL plus T-2/T-4 UI month reads and direct T-7 item details',
  current_classifier_version: sql.current_classifier_version,
  totals: t4.total_fields,
  queue_classification_mismatches: mismatches,
  days,
}
mkdirSync(`${runDir}/system`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/system/e20-attendance-days.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ build_commit: buildCommit, day_count: days.length, attendance_days: days.filter((day) => day.attendance_record_count > 0).length, total_attendance_payable_seconds: days.reduce((sum, day) => sum + day.attendance_payable_seconds, 0), queue_classification_mismatches: mismatches })}\n`)
