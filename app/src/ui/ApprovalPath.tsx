import { useMemo, type ReactNode } from 'react'
import { Badge } from './Badge'
import { cn } from '../lib/utils'
import type { ApprovalActionHistoryRow, ApprovalPathStation, ApprovalPathStep } from '@tajwal/contracts'

type PathItem =
  | { kind: 'station'; station: ApprovalPathStation; steps: ApprovalPathStep[] }
  | { kind: 'skipped'; station: ApprovalPathStation }

function waitingLabel(since: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / 60_000))
  if (minutes < 60) return `بانتظار منذ ${new Intl.NumberFormat('ar-JO').format(minutes)} دقيقة`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `بانتظار منذ ${new Intl.NumberFormat('ar-JO').format(hours)} ساعة`
  const days = Math.floor(hours / 24)
  return `بانتظار منذ ${new Intl.NumberFormat('ar-JO').format(days)} يوم`
}

function stationLabel(station: ApprovalPathStation): string {
  return station.role_name_ar
}

export function ApprovalPath({
  path,
  stations,
  currentStationId,
  currentStationSince,
  history = [],
  completed = false,
  readOnly = true,
  actions,
  changes,
  testId = 'approval-path',
}: {
  path: readonly ApprovalPathStep[]
  stations: readonly ApprovalPathStation[]
  currentStationId: string | null
  currentStationSince: string | null
  history?: readonly ApprovalActionHistoryRow[]
  /** Completed treatment is opt-in so existing embeddings keep their current appearance. */
  completed?: boolean
  /** Read-only is the intended embedding mode; the component never mutates approval state. */
  readOnly?: boolean
  /** Optional controls for an interactive embedding. Read-only embeds never show them. */
  actions?: ReactNode
  /** Reserved for the phase-4 event projection; no change data is inferred here. */
  changes?: unknown
  testId?: string
}) {
  const items = useMemo(() => {
    const orderedStations = [...stations].sort((a, b) => a.sequence - b.sequence)
    const stationById = new Map(orderedStations.map((station) => [station.station_id, station]))
    const sortedPath = [...path].sort((a, b) => a.ordinal - b.ordinal)
    const output: PathItem[] = []
    let previousSequence = 0
    for (let index = 0; index < sortedPath.length;) {
      const step = sortedPath[index]!
      const station = stationById.get(step.station_id)
      if (!station) { index += 1; continue }
      if (station.sequence > previousSequence) {
        for (const skipped of orderedStations) {
          if (skipped.sequence <= previousSequence || skipped.sequence >= station.sequence) continue
          if (!sortedPath.some((candidate) => candidate.station_id === skipped.station_id)) {
            output.push({ kind: 'skipped', station: skipped })
          }
        }
        previousSequence = station.sequence
      }
      const group = [step]
      let next = index + 1
      while (next < sortedPath.length && sortedPath[next]?.group_id === step.group_id) {
        const candidate = sortedPath[next]
        if (candidate) group.push(candidate)
        next += 1
      }
      const visibleGroup = group[0]?.station_kind === 'preparer' && group.length > 1
        ? group.slice(1)
        : group
      for (const member of visibleGroup) {
        const memberStation = stationById.get(member.station_id)
        if (memberStation) output.push({ kind: 'station', station: memberStation, steps: visibleGroup.length > 1 ? visibleGroup : [member] })
        if (visibleGroup.length > 1) break
      }
      index = next
    }
    return output
  }, [path, stations])

  const activeSla = currentStationId ? stations.find((station) => station.station_id === currentStationId)?.turnaround_sla_hours ?? null : null
  const isLate = activeSla !== null && currentStationSince !== null && Date.now() - new Date(currentStationSince).getTime() > activeSla * 3_600_000
  const isCompleted = completed && currentStationId === null
  const lastStationIndex = items.reduce((last, item, index) => item.kind === 'station' ? index : last, -1)
  void changes

  return (
    <section data-testid={testId} aria-label="مسار الاعتماد" className="rounded border border-slate-200 bg-white p-3">
      <ol className="flex flex-wrap items-center gap-1.5" aria-label="تسلسل محطات الاعتماد">
        {items.map((item, index) => {
          if (item.kind === 'skipped') {
            return <li key={`skip-${item.station.station_id}`} className="inline-flex items-center gap-1 text-xs text-slate-400">
              {index > 0 && <span aria-hidden="true">←</span>}
              <span className="line-through">{stationLabel(item.station)}</span>
              <Badge tone="slate">تُخطّيت</Badge>
            </li>
          }
          const step = item.steps.at(-1)!
          const isCurrent = item.steps.some((entry) => entry.station_id === currentStationId && entry.popped_at === null)
          const isPopped = item.steps.every((entry) => entry.popped_at !== null)
          const isCompletedLastStation = isCompleted && index === lastStationIndex
          const action = history.find((entry) => item.steps.some((member) => member.action_ids.includes(entry.id)))
          const carried = item.steps.length > 1
          const labels = item.steps.map((member) => {
            const found = stations.find((candidate) => candidate.station_id === member.station_id)
            return found ? stationLabel(found) : ''
          }).filter(Boolean)
          const carriedLabel = labels.length === 2
            ? `اعتماد واحد لمحطتَي: ${labels.join(' + ')}`
            : `اعتماد واحد لـ ${new Intl.NumberFormat('ar-JO').format(labels.length)} محطات: ${labels.join(' + ')}`
          const title = carried
            ? carriedLabel
            : stationLabel(item.station)
          const delegated = action?.acting_for_display_name ? `نيابةً عن ${action.acting_for_display_name}` : null
          return (
            <li key={`${step.group_id}-${step.ordinal}`} className="inline-flex items-center gap-1.5">
              {index > 0 && <span className="text-slate-300" aria-hidden="true">←</span>}
              <span className={cn(
                'inline-flex flex-wrap items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold',
                isCurrent && 'border-blue-300 bg-blue-50 text-blue-900',
                isCompletedLastStation && 'border-emerald-300 bg-emerald-50 text-emerald-900',
                isPopped && !isCompletedLastStation && 'border-slate-200 bg-slate-100 text-slate-500',
                !isCurrent && !isPopped && !isCompletedLastStation && 'border-emerald-200 bg-emerald-50 text-emerald-800',
              )}>
                <span>{title}</span>
                {isCompletedLastStation && <Badge tone="emerald">مكتمل</Badge>}
                {isPopped && !isCompletedLastStation && <Badge tone="slate">سابق</Badge>}
                {isCurrent && <Badge tone={isLate ? 'red' : 'amber'}>{currentStationSince ? waitingLabel(currentStationSince) : 'بانتظار'}</Badge>}
                {action?.actor_display_name && <span className="font-normal text-slate-500">— {action.actor_display_name}</span>}
                {delegated && <span className="w-full text-[11px] font-normal">{delegated}</span>}
              </span>
            </li>
          )
        })}
      </ol>
      {!readOnly && actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
      {isLate && <p className="mt-2 text-xs font-semibold text-red-700">تجاوزت المحطة مدتها المحددة</p>}
      {items.length === 0 && <p className="text-sm text-slate-500">{isCompleted ? 'اكتمل مسار الاعتماد' : 'لم يبدأ مسار الاعتماد'}</p>}
    </section>
  )
}
