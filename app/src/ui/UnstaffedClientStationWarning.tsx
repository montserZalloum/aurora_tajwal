import { AlertTriangle } from 'lucide-react'
import type { ApprovalPathStation } from '@tajwal/contracts'
import { Callout } from './Card'

type Props = {
  stations: readonly ApprovalPathStation[]
  unstaffedStationIds?: readonly string[]
  testId: string
  afterSequence?: number
}

export function UnstaffedClientStationWarning({ stations, unstaffedStationIds, testId, afterSequence }: Props) {
  const unstaffedIds = new Set(unstaffedStationIds ?? [])
  const affectedStations = stations.filter((station) =>
    station.station_kind === 'client_rep' &&
    unstaffedIds.has(station.station_id) &&
    (afterSequence === undefined || station.sequence > afterSequence),
  )
  if (affectedStations.length === 0) return null

  return (
    <Callout
      data-testid={testId}
      tone="amber"
      title="قد يتوقف مسار الاعتماد عند محطة ممثل العميل"
      icon={<AlertTriangle className="h-3.5 w-3.5" />}
      className="shrink-0"
    >
      <ul className="list-disc space-y-1 ps-4">
        {affectedStations.map((station) => (
          <li key={station.station_id}>
            لا يوجد ممثل عميل مرتبط يستطيع اعتماد هذا الكشف عند محطة «{station.role_name_ar}». سيبقى الكشف عند هذه المحطة حتى يُربط حساب ممثل العميل.
          </li>
        ))}
      </ul>
    </Callout>
  )
}
