import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ApprovalActionHistoryRow, ApprovalPathStation, ApprovalPathStep } from '@tajwal/contracts'
import { ApprovalPath } from '../../src/ui/ApprovalPath'

const at = new Date(Date.now() - 3 * 60 * 60_000).toISOString()
const ids = {
  prep: 'station-preparer', supervisor: 'station-supervisor', engineer: 'station-engineer', skipped: 'station-area-manager',
  client: 'station-client', final: 'station-final', prepGroup: 'group-preparer', carriedGroup: 'group-carried',
  clientGroup: 'group-client', finalGroup: 'group-final',
}

const stations: ApprovalPathStation[] = [
  { station_id: ids.prep, role_id: 'role-prep', role_name_ar: 'المُعِدّ', station_kind: 'preparer', required: true, allows_dual: false, sequence: 1, turnaround_sla_hours: null },
  { station_id: ids.supervisor, role_id: 'role-supervisor', role_name_ar: 'المشرف', station_kind: 'supervisor', required: true, allows_dual: false, sequence: 2, turnaround_sla_hours: 24 },
  { station_id: ids.engineer, role_id: 'role-engineer', role_name_ar: 'مهندس الموقع', station_kind: 'hr', required: true, allows_dual: false, sequence: 3, turnaround_sla_hours: 12 },
  { station_id: ids.skipped, role_id: 'role-area-manager', role_name_ar: 'مدير المنطقة', station_kind: 'custom', required: false, allows_dual: false, sequence: 4, turnaround_sla_hours: 24 },
  { station_id: ids.client, role_id: 'role-client', role_name_ar: 'مهندس العميل', station_kind: 'client_rep', required: true, allows_dual: false, sequence: 5, turnaround_sla_hours: 2 },
  { station_id: ids.final, role_id: 'role-final', role_name_ar: 'الاعتماد النهائي', station_kind: 'custom', required: true, allows_dual: false, sequence: 6, turnaround_sla_hours: 24 },
]

function step(stationId: string, ordinal: number, groupId: string, poppedAt: string | null = null): ApprovalPathStep {
  const station = stations.find((row) => row.station_id === stationId)!
  return {
    ordinal,
    station_id: stationId,
    station_kind: station.station_kind,
    role_id: station.role_id,
    group_id: groupId,
    required: station.required,
    entered_at: at,
    popped_at: poppedAt,
    carried: groupId === ids.carriedGroup,
    action_ids: groupId === ids.carriedGroup ? ['action-history'] : [],
  }
}

const path: ApprovalPathStep[] = [
  step(ids.prep, 0, ids.prepGroup),
  step(ids.supervisor, 1, ids.carriedGroup),
  step(ids.engineer, 2, ids.carriedGroup),
  step(ids.client, 3, ids.clientGroup),
  step(ids.final, 4, ids.finalGroup, at),
]

const history: ApprovalActionHistoryRow[] = [{
  id: 'action-history',
  legal_entity_id: 'entity',
  subject_kind: 'daily_sheet',
  subject_ref: 'daily-sheet',
  station_id: ids.supervisor,
  actor_id: 'actor',
  acting_for_user_id: 'delegate',
  delegation_id: 'delegation',
  decision: 'approve',
  reason_code_id: null,
  note: null,
  at,
  batch_id: null,
  instance_id: 'instance',
  group_id: ids.carriedGroup,
  carried: true,
  from_station_id: ids.prep,
  to_station_id: ids.client,
  subject_hours_snapshot: 28_800,
  actor_display_name: 'فلان العجارمة',
  acting_for_display_name: 'م. رامي الحياري',
  reason_ar: null,
}]

afterEach(cleanup)

describe('ApprovalPath', () => {
  it('shows one carried approval, a skipped station, a popped step, the active wait, and delegated attribution', () => {
    const wrongGroupMatch = { ...history[0]!, id: 'wrong-action', actor_display_name: 'مستخدم آخر', acting_for_display_name: 'نيابة غير صحيحة' }
    render(<ApprovalPath path={path} stations={stations} currentStationId={ids.client} currentStationSince={at} history={[wrongGroupMatch, ...history]} readOnly actions={<button>اعتماد</button>} testId="approval-path-test" />)
    const component = screen.getByTestId('approval-path-test')

    expect(within(component).getByText('اعتماد واحد لمحطتَي: المشرف + مهندس الموقع')).toBeTruthy()
    expect(within(component).getByText(/فلان العجارمة/)).toBeTruthy()
    expect(within(component).getByText('نيابةً عن م. رامي الحياري')).toBeTruthy()
    expect(within(component).queryByText(/نيابة غير صحيحة/)).toBeNull()
    expect(within(component).getByText('تُخطّيت')).toBeTruthy()
    expect(within(component).getByText('مدير المنطقة')).toBeTruthy()
    expect(within(component).getByText('سابق')).toBeTruthy()
    expect(within(component).getByText(/بانتظار منذ/)).toBeTruthy()
    expect(within(component).getByText('تجاوزت المحطة مدتها المحددة')).toBeTruthy()
    expect(within(component).queryByRole('button')).toBeNull()
  })

  it('marks the final station complete when the completed instance has no current station', () => {
    render(<ApprovalPath path={path} stations={stations} currentStationId={null} currentStationSince={null} completed testId="approval-path-completed" />)
    const component = screen.getByTestId('approval-path-completed')
    const finalStation = within(component).getByText('الاعتماد النهائي').closest('li')!

    expect(within(finalStation).getByText('مكتمل')).toBeTruthy()
    expect(within(finalStation).queryByText('سابق')).toBeNull()
  })

  it('uses the plural carried-station label for three stations and omits actions in read-only mode', () => {
    const triplePath = [
      step(ids.prep, 0, ids.prepGroup),
      step(ids.supervisor, 1, ids.carriedGroup),
      step(ids.engineer, 2, ids.carriedGroup),
      step(ids.client, 3, ids.carriedGroup),
      step(ids.final, 4, ids.finalGroup),
    ]
    render(<ApprovalPath path={triplePath} stations={stations} currentStationId={ids.final} currentStationSince={at} readOnly actions={<button>اعتماد</button>} testId="approval-path-triple" />)
    const component = screen.getByTestId('approval-path-triple')
    expect(within(component).getByText('اعتماد واحد لـ ٣ محطات: المشرف + مهندس الموقع + مهندس العميل')).toBeTruthy()
    expect(within(component).queryByRole('button', { name: 'اعتماد' })).toBeNull()
  })
})
