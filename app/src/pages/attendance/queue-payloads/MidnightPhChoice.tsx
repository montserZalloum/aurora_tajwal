import { useMemo, useState } from 'react'
import { TESTIDS } from '../../../testids'
import { AlertTriangle, CheckCircle2, Lock, Scale } from 'lucide-react'
import {
  Hours,
  bucketDistributionSchema,
  midnightSplitSource,
  weightedHoursDeltaSchema,
  type BucketDistribution,
  type MidnightSplitSource,
  type ReviewQueueItemRow,
} from '@tajwal/contracts'
import { Card, Callout } from '../../../ui/Card'
import { Badge } from '../../../ui/Badge'
import { Button } from '../../../ui/Button'
import { Field, Select } from '../../../ui/Field'
import { Num, Code } from '../../../ui/Num'
import { cn } from '../../../lib/utils'
import { useReasonCodes } from '../../../api/identity'
import { useDecideMidnightPh } from '../../../api/classification'

/**
 * T-7's `midnight_ph_choice` payload (phase-4 spec §2.3, §5; BR-5a, PD-349).
 *
 * Two candidate columns — `overtime_first` / `basic_first` — each drawing the five
 * buckets the second pass computed, the weighted-hours delta between them, the source
 * the rule would have applied (the DEFAULT, marked), a mandatory reason code and the
 * decide action. The decision is per-occurrence and mandatory even when it equals the
 * default (PRD §5.4.3); the write lands on
 * `POST /classification/midnight-ph/{queue_item_id}/decide` through
 * `useDecideMidnightPh`, which closes the item and invalidates T-7's queue prefix.
 *
 * HOURS ARE SECONDS ON THE WIRE. Each bucket is an integer second count; it renders
 * through the contracts' exact-decimal walk (`Hours.fromSeconds(...).toDecimalHours()`)
 * and `<Num kind="hours">`, never a JOD amount. The JOD `priced_delta` is phase 5's;
 * until then the panel says so and shows the weighted hours.
 *
 * A LOCKED period (spec §2.9, DS-59) renders the disabled treatment and a «مقفل» badge
 * — the payload is still shown, but no decision may be posted.
 */

const REASON_DOMAIN = 'attendance_correction'

const BUCKETS = ['basic', 'overtime', 'restDay', 'holiday', 'phAllowance'] as const
type BucketKey = (typeof BUCKETS)[number]

const BUCKET_LABEL_AR: Record<BucketKey, string> = {
  basic: 'أساسي',
  overtime: 'إضافي',
  restDay: 'راحة',
  holiday: 'عطلة رسمية',
  phAllowance: 'بدل عطلة',
}

const SOURCE_LABEL_AR: Record<MidnightSplitSource, string> = {
  overtime_first: 'الأولوية للعمل الإضافي',
  basic_first: 'الأولوية للأساسي',
}

/** Seconds → the one-decimal hours string the exact-decimal walk produces. */
function hoursText(seconds: number): string {
  return Hours.fromSeconds(seconds).toDecimalHours().toDecimalPlaces(1).toString()
}

type ChoiceSnapshot = {
  overtimeFirst: BucketDistribution
  basicFirst: BucketDistribution
  weightedDelta: { overtime_first: string; basic_first: string } | null
  defaultSource: MidnightSplitSource
  locked: boolean
}

/**
 * The queue item's `evidence` is deliberately open (`queue.ts:241`), but a
 * `midnight_ph_choice` item owns a fixed payload. Both snake_case keys the runner
 * writes (spec §2.3) are validated against the contracts' own bucket schema; a `{}`
 * evidence — legal per the DDL — draws absence rather than an empty panel.
 */
function readSnapshot(evidence: ReviewQueueItemRow['evidence']): ChoiceSnapshot | null {
  const overtimeFirst = bucketDistributionSchema.safeParse(evidence.computed_overtime_first)
  const basicFirst = bucketDistributionSchema.safeParse(evidence.computed_basic_first)
  if (!overtimeFirst.success || !basicFirst.success) return null
  const weighted = weightedHoursDeltaSchema.safeParse(evidence.weighted_hours_delta)
  const source = midnightSplitSource.safeParse(evidence.default_source)
  return {
    overtimeFirst: overtimeFirst.data,
    basicFirst: basicFirst.data,
    weightedDelta: weighted.success ? weighted.data : null,
    defaultSource: source.success ? source.data : 'overtime_first',
    locked: evidence.locked === true || evidence.period_locked === true,
  }
}

export default function MidnightPhChoice({
  item,
  onDecided,
}: {
  item: ReviewQueueItemRow
  onDecided?: (chosen: MidnightSplitSource) => void
}) {
  const snapshot = useMemo(() => readSnapshot(item.evidence), [item.evidence])
  const [chosen, setChosen] = useState<MidnightSplitSource | null>(
    snapshot?.defaultSource ?? null,
  )
  const [reasonCodeId, setReasonCodeId] = useState('')

  const reasonCodesQuery = useReasonCodes(REASON_DOMAIN)
  const reasonCodes = reasonCodesQuery.data?.rows ?? []
  const decide = useDecideMidnightPh()

  // E2E-014: the server's closed-month flag locks the decision as the evidence's own does.
  const locked = (snapshot?.locked ?? false) || item.period_closed === true
  const effectiveReason = reasonCodeId || reasonCodes[0]?.id || ''
  const canDecide =
    snapshot !== null && !locked && chosen !== null && effectiveReason !== '' && !decide.isPending

  const candidateLabels = useMemo(() => {
    const labels = new Map<string, string>()
    for (const candidate of item.candidates ?? []) labels.set(candidate.key, candidate.label_ar)
    return labels
  }, [item.candidates])

  const columns: { key: MidnightSplitSource; buckets: BucketDistribution }[] = snapshot
    ? [
        { key: 'overtime_first', buckets: snapshot.overtimeFirst },
        { key: 'basic_first', buckets: snapshot.basicFirst },
      ]
    : []

  function submit() {
    if (!snapshot || chosen === null || effectiveReason === '' || locked || decide.isPending) return
    decide.mutate(
      { id: item.id, body: { chosen_source: chosen, reason_code_id: effectiveReason, note: null } },
      { onSuccess: () => onDecided?.(chosen) },
    )
  }

  return (
    <Card title="اختيار منتصف الليل / العطلة" icon={<Scale className="w-3.5 h-3.5" />} refId="BR-5a · PD-349">
      <div data-testid={TESTIDS.t7.midnightPhChoice} className="space-y-2">
        {locked && (
          <div
            data-testid={TESTIDS.t7.locked}
            className="flex items-center gap-1.5 text-[10px] text-slate-500"
          >
            <Badge tone="slate" dot><Lock className="w-3 h-3" /> مقفل</Badge>
            <span>الفترة مقفلة — لا يمكن اعتماد الاختيار الآن (DS-59).</span>
          </div>
        )}

        {snapshot === null ? (
          <Callout tone="amber" title="لا يتوفر حساب اختيار الاحتساب" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            لم يحمل البند توزيعَي الساعات للمراجعة.
          </Callout>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              {columns.map((col) => {
                const picked = chosen === col.key
                return (
                  <button
                    key={col.key}
                    type="button"
                    data-testid={TESTIDS.t7.candidate(col.key)}
                    disabled={locked}
                    onClick={() => setChosen(col.key)}
                    className={cn(
                      'text-right border rounded transition',
                      locked
                        ? 'bg-slate-50 border-slate-200 opacity-70 cursor-not-allowed'
                        : picked
                          ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-300'
                          : 'border-slate-200 bg-white hover:border-slate-300',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-700">
                        {candidateLabels.get(col.key) ?? SOURCE_LABEL_AR[col.key]}
                      </span>
                      {picked && !locked && <Badge tone="blue">مختار</Badge>}
                    </div>
                    <dl className="mt-1.5 space-y-0.5">
                      {BUCKETS.map((bucket) => (
                        <div key={bucket} className="flex items-center justify-between gap-2 text-[10px]">
                          <dt className="text-slate-500">{BUCKET_LABEL_AR[bucket]}</dt>
                          <dd>
                            <Num
                              kind="hours"
                              value={hoursText(col.buckets[bucket])}
                              bold={bucket !== 'restDay' && bucket !== 'phAllowance'}
                            />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </button>
                )
              })}
            </div>

            <div
              data-testid={TESTIDS.t7.weightedDelta}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-600 border-t border-slate-100 pt-2"
            >
              <span className="font-bold text-slate-500">فرق الساعات الموزون</span>
              <span className="flex items-center gap-1">
                overtime_first
                <Num kind="hours" value={snapshot.weightedDelta?.overtime_first ?? '0'} tone="total" bold />
              </span>
              <span className="flex items-center gap-1">
                basic_first
                <Num kind="hours" value={snapshot.weightedDelta?.basic_first ?? '0'} bold />
              </span>
            </div>

            <div data-testid={TESTIDS.t7.defaultMarker} className="text-[10px] text-slate-500">
              الافتراضي المطبَّق: <Code>{snapshot.defaultSource}</Code>
            </div>

            <Field
              label="رمز السبب"
              required
              hint={reasonCodesQuery.isPending ? 'جارٍ تحميل رموز السبب…' : undefined}
            >
              <Select
                data-testid={TESTIDS.t7.payloadReason}
                value={effectiveReason}
                disabled={locked}
                onChange={(e) => setReasonCodeId(e.target.value)}
              >
                {reasonCodes.map((reason) => (
                  <option key={reason.id} value={reason.id}>
                    {reason.name_ar} — {reason.code}
                  </option>
                ))}
              </Select>
            </Field>

            <div className="flex items-center gap-2">
              <Button
                data-testid={TESTIDS.t7.decide}
                variant="primary"
                disabled={!canDecide}
                icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                onClick={submit}
              >
                اعتماد الاختيار
              </Button>
              <span className="text-[10px] text-slate-400">
                الاختيار إلزامي في كل عبور، حتى إن طابق الافتراضي.
              </span>
            </div>

            <p className="text-[10px] text-slate-400">
              تسعير الجدول (JOD) يصل مع الرواتب؛ الفرق أعلاه بالساعات الموزونة حتى ذلك الحين.
            </p>
          </>
        )}

        {decide.isError && (
          <Callout tone="red" title="تعذّر اعتماد الاختيار" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {decide.error.messageAr || decide.error.messageEn || 'تعذّر الاتصال بالخادم'}
            {decide.error.traceId && (
              <span className="block num text-[10px] mt-1 opacity-70">trace: {decide.error.traceId}</span>
            )}
          </Callout>
        )}
      </div>
    </Card>
  )
}
