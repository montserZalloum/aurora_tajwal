import { useEffect, useMemo, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { ClassificationCoverage } from '@tajwal/contracts'
import { useEnqueueClassification, type EnqueueClassificationRequestQuery } from '../../api/classification'
import { ApiError } from '../../api/client'
import { useMe } from '../../api/auth'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Callout } from '../../ui/Card'
import { Num } from '../../ui/Num'

/**
 * T-4/T-1's operator-facing explanation for the server's 0408 coverage (PD-542).
 * The attendance response owns coverage; a 403 on any classification read is an
 * additional permission message, never a replacement for that coverage answer.
 */

type ClassificationRequestTarget = Pick<EnqueueClassificationRequestQuery, 'scope' | 'ref'>

export function classificationBucketCaveat(
  coverage: Pick<ClassificationCoverage, 'status'> & Partial<Pick<ClassificationCoverage, 'period_closed' | 'period_frozen' | 'refresh_state'>> | null | undefined,
): { label: string; tone: 'amber' } | null {
  if (coverage?.status === 'partial') return { label: 'ناقص', tone: 'amber' }
  if (
    coverage?.status === 'stale' &&
    (coverage.period_closed || coverage.period_frozen || coverage.refresh_state === 'frozen')
  ) return null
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
  const isFrozen = coverage.refresh_state === 'frozen' || coverage.period_frozen === true || coverage.period_closed === true
  const isPolling = !isFrozen && (coverage.refresh_state !== undefined
    ? coverage.refresh_state === 'refreshing'
    : coverage.in_flight === 'pending' || coverage.in_flight === 'running')
  const needsAttention = !isFrozen && (coverage.refresh_state !== undefined
    ? coverage.refresh_state === 'attention'
    : coverage.in_flight === 'failed')
  const isForbidden = forbidden || enqueue.error?.status === 403
  const preserved = coverage.client_final_preserved ?? 0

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
  if (isFrozen) {
    message = null
  } else if (isPolling) {
    tone = 'blue'
    message = 'جارٍ تحديث التصنيف تلقائياً…'
    stateIcon = <LoaderCircle className="w-3.5 h-3.5 animate-spin" aria-label="جارٍ التحديث" />
  } else if (needsAttention) {
    tone = 'red'
    message = coverage.refresh_reason ?? coverage.in_flight_error ?? 'يرجى التواصل مع محاسب الرواتب.'
  } else if (coverage.status !== 'complete' && coverage.status !== 'empty') {
    // A live gap without a request is eligible for the next coverage sweep.
    tone = 'blue'
    message = 'جارٍ تحديث التصنيف تلقائياً…'
    stateIcon = <LoaderCircle className="w-3.5 h-3.5 animate-spin" aria-label="جارٍ التحديث" />
  }

  const retryable = coverage.refresh_reason_code === 'retry_budget_exhausted' || coverage.refresh_reason_code === 'request_failed'
  const rulesOwnerMustFix = coverage.refresh_reason_code === 'halted' || coverage.refresh_reason_code === 'no_active_rule_set'
  const showAction = needsAttention && retryable && canRun && !isForbidden && uniqueTargets.length > 0
  const showOwner = needsAttention && (rulesOwnerMustFix || !canRun)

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

  if (!isForbidden && message === null && preserved === 0) return null

  return (
    <div className="space-y-1.5" data-testid={testIds.coverage}>
      {isForbidden && (
        <Callout tone="slate" title="تفاصيل التصنيف">
          لا تملك صلاحية عرض تفاصيل التصنيف.
        </Callout>
      )}
      {preserved > 0 && (
        <Callout tone="blue" title="أيام معتمدة من العميل">
          <Num value={preserved} kind="int" /> يوماً معتمداً من العميل تبقى على تصنيفها المعتمد؛ لا تُعاد حسبة هذه الأيام عند تحديث التصنيف.
        </Callout>
      )}
      {message !== null && (
        <Callout
          tone={tone}
          title={needsAttention ? 'تعذّر تحديث التصنيف تلقائياً' : 'حالة التصنيف'}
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
              إعادة المحاولة يدوياً
            </Button>
          ) : undefined}
        >
          {message}
          {coverage.refresh_reason_code === 'halted' && (
            <span className="block mt-1 text-[10px]">عدد الأيام المتوقفة: {coverage.halted}</span>
          )}
          {showOwner && (
            <span className="block mt-1 text-[10px]">
              {rulesOwnerMustFix ? 'المسؤول عن تفعيل القواعد أو مراجعتها: مالك القواعد.' : 'المسؤول عن التصنيف: محاسب الرواتب.'}
            </span>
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
  coverage: Pick<ClassificationCoverage, 'status'> & Partial<Pick<ClassificationCoverage, 'period_closed' | 'period_frozen' | 'refresh_state'>> | null | undefined
}) {
  const caveat = classificationBucketCaveat(coverage)
  return caveat ? <Badge tone={caveat.tone}>{caveat.label}</Badge> : null
}
