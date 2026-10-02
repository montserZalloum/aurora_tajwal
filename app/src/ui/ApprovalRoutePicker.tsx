import { useEffect, useMemo } from 'react'
import type { ApprovalPathStation, ApprovalRouteOption } from '@tajwal/contracts'
import { Field } from './Field'
import { SearchSelect } from './SearchSelect'

type RouteChoice = { stationId: string; canCarry: boolean }

function buildRoute(
  value: readonly string[],
  startStationId: string,
  options: readonly ApprovalRouteOption[],
  stations: readonly ApprovalPathStation[],
): { choices: RouteChoice[]; fields: Array<{ from: string; candidates: RouteChoice[]; selected: string }> } {
  const byFrom = new Map(options.map((option) => [option.from_station_id, option.destinations]))
  const stationById = new Map(stations.map((station) => [station.station_id, station]))
  const fields: Array<{ from: string; candidates: RouteChoice[]; selected: string }> = []
  const choices: RouteChoice[] = []
  let from = startStationId
  for (let index = 0; index < stations.length; index += 1) {
    const candidates = (byFrom.get(from) ?? []).map((candidate) => ({
      stationId: candidate.station_id,
      canCarry: candidate.eligible_for_carry_through,
    }))
    if (candidates.length === 0) break
    const requested = value[index]
    const selected = candidates.find((candidate) => candidate.stationId === requested)?.stationId
      ?? (candidates.length === 1 ? candidates[0]?.stationId ?? '' : '')
    fields.push({ from, candidates, selected })
    if (!selected) break
    const chosen = candidates.find((candidate) => candidate.stationId === selected)!
    choices.push(chosen)
    const station = stationById.get(selected)
    if (!chosen.canCarry || station?.allows_dual || !byFrom.has(selected)) break
    from = selected
  }
  return { choices, fields }
}

export function approvalRouteStatus(
  stations: readonly ApprovalPathStation[],
  routeOptions: readonly ApprovalRouteOption[],
  startStationId: string | null,
  value: readonly string[],
): { complete: boolean; startIsFinal: boolean; route: string[] } {
  if (!startStationId) return { complete: false, startIsFinal: false, route: [] }
  const stationById = new Map(stations.map((station) => [station.station_id, station]))
  const finalSequence = Math.max(0, ...stations.map((station) => station.sequence))
  const startIsFinal = stationById.get(startStationId)?.sequence === finalSequence && finalSequence > 0
  if (startIsFinal) return { complete: true, startIsFinal: true, route: [] }
  const normalized = buildRoute(value, startStationId, routeOptions, stations)
  const last = normalized.choices.at(-1)
  const lastStation = last ? stationById.get(last.stationId) : undefined
  const endsAtFinal = lastStation?.sequence === finalSequence && finalSequence > 0
  const complete = Boolean(last && (!last.canCarry || endsAtFinal) && normalized.fields.at(-1)?.selected)
  return { complete, startIsFinal: false, route: normalized.choices.map((choice) => choice.stationId) }
}

export function ApprovalRoutePicker({
  stations,
  routeOptions,
  startStationId,
  value,
  onChange,
  testId,
  touch = false,
}: {
  stations: readonly ApprovalPathStation[]
  routeOptions: readonly ApprovalRouteOption[]
  startStationId: string | null
  value: readonly string[]
  onChange: (route: string[]) => void
  testId: string
  touch?: boolean
}) {
  const stationById = useMemo(() => new Map(stations.map((station) => [station.station_id, station])), [stations])
  const status = useMemo(
    () => approvalRouteStatus(stations, routeOptions, startStationId, value),
    [routeOptions, startStationId, stations, value],
  )
  const normalized = useMemo(
    () => startStationId ? buildRoute(status.route, startStationId, routeOptions, stations) : { choices: [], fields: [] },
    [routeOptions, startStationId, stations, status.route],
  )
  const route = normalized.choices.map((choice) => choice.stationId)
  const carriedStationCount = normalized.choices.filter((choice) => choice.canCarry).length

  useEffect(() => {
    if (route.length !== value.length || route.some((id, index) => value[index] !== id)) onChange(route)
    // The parent owns the body route; normalization only drops impossible trailing hops or
    // fills a server-unambiguous hop when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.join('|')])

  if (status.startIsFinal) {
    return <p data-testid={testId} className="text-sm font-semibold text-emerald-800">المحطة الحالية هي المحطة النهائية</p>
  }
  if (!startStationId || normalized.fields.length === 0) {
    return <p data-testid={testId} className="text-sm text-slate-500">لا توجد وجهة متاحة لهذا المسار</p>
  }

  return (
    <div data-testid={testId} className="space-y-3">
      {normalized.fields.map((field, index) => {
        const selected = field.candidates.find((candidate) => candidate.stationId === field.selected)
        const selectedStation = selected ? stationById.get(selected.stationId) : undefined
        const finalSequence = Math.max(0, ...stations.map((station) => station.sequence))
        const options = field.candidates.flatMap((candidate) => {
          const station = stationById.get(candidate.stationId)
          if (!station) return []
          const final = station.sequence === finalSequence
          return {
            value: candidate.stationId,
            label: final ? `المحطة النهائية — ${station.role_name_ar}` : station.role_name_ar,
            ...(candidate.canCarry ? { hint: 'أنت مخوّل هنا — يُحتسب اعتمادك لها' } : {}),
          }
        })
        return (
          <Field key={`${field.from}-${index}`} label={index === 0 ? 'أرسِل إلى' : 'ثم أرسِل إلى'} required>
            <SearchSelect
              data-testid={`${testId}-destination-${index + 1}`}
              aria-label={index === 0 ? 'الوجهة التالية' : 'الوجهة التالية بعد الاعتماد'}
              value={field.selected}
              onChange={(destination) => {
                const next = route.slice(0, index)
                if (destination) next.push(destination)
                onChange(next)
              }}
              options={options}
              emptyLabel="اختر الوجهة"
              clearable={false}
              touch={touch}
              className={touch ? 'min-h-[44px] text-sm' : undefined}
            />
            {selected?.canCarry && !selectedStation?.allows_dual && (
              <p className="mt-1 text-xs font-semibold text-emerald-700">أنت مخوّل هنا — يُحتسب اعتمادك لها</p>
            )}
            {selectedStation?.allows_dual && (
              <p className="mt-1 text-xs text-amber-700">تتطلب هذه المحطة موافقتين مستقلتين</p>
            )}
          </Field>
        )
      })}
      {carriedStationCount > 0 && (
        <p className="text-xs font-semibold text-blue-800">
          اعتمادك يغطي {new Intl.NumberFormat('ar-JO').format(carriedStationCount)} محطة في هذا المسار
        </p>
      )}
    </div>
  )
}
