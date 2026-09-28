import { useEffect, useMemo, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { ClassificationCoverage } from '@tajwal/contracts'
import { useEnqueueClassification, type EnqueueClassificationRequestQuery } from '../../api/classification'
import { ApiError } from '../../api/client'
import { useMe } from '../../api/auth'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Callout } from '../../ui/Card'

/**
 * T-4/T-1's operator-facing explanation for the server's 0408 coverage (PD-542).
 * The attendance response owns coverage; a 403 on any classification read is an
 * additional permission message, never a replacement for that coverage answer.
 */

type ClassificationRequestTarget = Pick<EnqueueClassificationRequestQuery, 'scope' | 'ref'>

export function classificationBucketCaveat(
  coverage: Pick<ClassificationCoverage, 'status'> | null | undefined,
): { label: string; tone: 'amber' } | null {
  if (coverage?.status === 'partial') return { label: 'ناقص', tone: 'amber' }
  if (coverage?.status === 'stale') return { label: 'قد لا يكون محدَّثاً', tone: 'amber' }
  return null
}

export function ClassificationCoverageCallout({
  coverage,
  period,
  targets,
  forbidden = false,
  onRefresh,
  testIds,
}: {
  coverage: ClassificationCoverage
  period: string
  targets: readonly ClassificationRequestTarget[]
  forbidden?: boolean
  onRefresh?: () => unknown
  testIds: { rerun: string; coverage: string; action: string }
}) {
  const me = useMe()
  const enqueue = useEnqueueClassification()
  const [submitting, setSubmitting] = useState(false)
  const canRun = me.data?.permissions.includes('classification.run.execute') ?? false
  const isPolling = coverage.in_flight === 'pending' || coverage.in_flight === 'running'
  const isForbidden = forbidden || enqueue.error?.status === 403

  const uniqueTargets = useMemo(() => {
    const unique = new Map<string, ClassificationRequestTarget>()
    for (const target of targets) unique.set(`${target.scope}:${target.ref}`, target)
    return [...unique.values()]
  }, [targets])

  useEffect(() => {
    if (!isPolling || !onRefresh) return
    const timer = window.setInterval(() => {
      void onRefresh()
    }, 5_000)
    return () => window.clearInterval(timer)
  }, [isPolling, onRefresh])

  let tone: 'amber' | 'blue' | 'red' = 'amber'
  let message: string | null = null
  let stateIcon: React.ReactNode = null
  if (coverage.in_flight === 'pending' || coverage.in_flight === 'running') {
    tone = 'blue'
    message = 'التصنيف قيد التنفيذ…'
    stateIcon = <LoaderCircle className="w-3.5 h-3.5 animate-spin" aria-label="قيد التنفيذ" />
  } else if (coverage.in_flight === 'failed') {
    tone = 'red'
    message = coverage.in_flight_error
      ? `تعذّر التصنيف: ${coverage.in_flight_error}`
      : 'تعذّر التصنيف. أعد المحاولة أو أبلغ محاسب الرواتب.'
  } else if (coverage.status === 'none') {
    message = 'لم يُصنَّف هذا الشهر بعد — الأساسي والإضافي والراحة والعطلة تظهر بعد التصنيف.'
  } else if (coverage.status === 'partial') {
    message = `التصنيف ناقص: صُنِّف ${coverage.classified} من ${coverage.records} يوم.`
    if (coverage.halted > 0) message += ` ${coverage.halted} يوم متوقف بسبب تعارض في القواعد.`
  } else if (coverage.status === 'stale') {
    message = 'تغيّرت بيانات دوام بعد آخر تصنيف — الإجماليات قد لا تكون محدَّثة.'
  }

  const actionable = message !== null && !isPolling && coverage.in_flight !== 'failed'
    ? coverage.status !== 'complete' && coverage.status !== 'empty'
    : coverage.in_flight === 'failed'
  const showAction = actionable && canRun && !isForbidden && uniqueTargets.length > 0
  const showOwner = actionable && !canRun
  // E2E-012 — a complete month can still hold buckets from an older classifier (a fix
  // deployed after the run). Re-classifying is idempotent (unchanged inputs are no-ops), so
  // offer it quietly — only where the reader says the month is open (`period_closed`, T-1/T-4):
  // the runner skips a closed month, and a reader that does not say (P-11) gets no button.
  const showRerun =
    message === null &&
    coverage.status === 'complete' &&
    coverage.in_flight === null &&
    coverage.period_closed === false &&
    canRun &&
    !isForbidden &&
    uniqueTargets.length > 0

  async function classifyNow() {
    if (uniqueTargets.length === 0 || submitting) return
    setSubmitting(true)
    enqueue.reset()
    try {
      await Promise.all(
        uniqueTargets.map((target) =>
          enqueue.mutateAsync({ scope: target.scope, ref: target.ref, period }),
        ),
      )
    } catch {
      // The mutation's ApiError drives the short message below, including a 403.
    } finally {
      setSubmitting(false)
    }
  }

  const mutationError = enqueue.error instanceof ApiError
    ? enqueue.error.messageAr || enqueue.error.messageEn
    : null

  if (showRerun) {
    return (
      <div
        className="flex items-center justify-between gap-2 px-1 text-[10px] text-slate-500"
        data-testid={testIds.rerun}
      >
        <span>
          التصنيف مكتمل لهذا الشهر. إن تغيّرت قواعد الاحتساب بعد آخر تصنيف، أعد التصنيف لتحديث الإجماليات.
          {mutationError && <span className="block mt-0.5 text-red-600">{mutationError}</span>}
        </span>
        <Button
          data-testid={testIds.action}
          type="button"
          variant="secondary"
          disabled={submitting}
          onClick={() => void classifyNow()}
          icon={submitting ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : undefined}
        >
          أعد التصنيف
        </Button>
      </div>
    )
  }

  if (!isForbidden && message === null) return null

  return (
    <div className="space-y-1.5" data-testid={testIds.coverage}>
      {isForbidden && (
        <Callout tone="slate" title="تفاصيل التصنيف">
          لا تملك صلاحية عرض تفاصيل التصنيف.
        </Callout>
      )}
      {message !== null && (
        <Callout
          tone={tone}
          title="حالة التصنيف"
          icon={stateIcon}
          right={showAction ? (
            <Button
              data-testid={testIds.action}
              type="button"
              variant="primary"
              disabled={submitting}
              onClick={() => void classifyNow()}
              icon={submitting ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : undefined}
            >
              صنِّف الآن
            </Button>
          ) : undefined}
        >
          {message}
          {showOwner && (
            <span className="block mt-1 text-[10px]">المسؤول عن التصنيف: محاسب الرواتب.</span>
          )}
          {mutationError && <span className="block mt-1 text-[10px]">{mutationError}</span>}
        </Callout>
      )}
    </div>
  )
}

/** Small badge used beside bucket totals whose attendance-side coverage is unfinished. */
export function ClassificationBucketCaveatBadge({
  coverage,
}: {
  coverage: Pick<ClassificationCoverage, 'status'> | null | undefined
}) {
  const caveat = classificationBucketCaveat(coverage)
  return caveat ? <Badge tone={caveat.tone}>{caveat.label}</Badge> : null
}
