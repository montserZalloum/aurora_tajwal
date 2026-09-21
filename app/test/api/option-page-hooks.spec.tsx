import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAdvances } from '../../src/api/advances'
import { useMismatch } from '../../src/api/attendance'
import { useAudit } from '../../src/api/audit'
import { useOvertimeAuthorizations } from '../../src/api/authorisations'
import { useClosePolicies } from '../../src/api/close'
import { usePayCycles } from '../../src/api/cycles'
import { useDelegations } from '../../src/api/delegations'
import { useDevices } from '../../src/api/devices'
import { usePaymentInstructions } from '../../src/api/disbursement'
import { useMyAdvances } from '../../src/api/employee'
import { usePersons } from '../../src/api/identity'
import { useImports } from '../../src/api/imports'
import { useLeaveTypes } from '../../src/api/leave'
import { useLookup } from '../../src/api/lookups'
import { useNotifications } from '../../src/api/notifications'
import { useOnboardingDrafts } from '../../src/api/onboarding'
import { useClients } from '../../src/api/org'
import { useLineOverrides } from '../../src/api/overrides'
import { usePayrollPeriods } from '../../src/api/payroll'
import { useAccountingPeriodAudit } from '../../src/api/periods'
import { useClientDepartments } from '../../src/api/portal'
import { useUnresolvedPunches } from '../../src/api/punches'
import { useReviewQueue } from '../../src/api/queues'
import { useShiftTypes } from '../../src/api/rostering'
import { useRuleSets } from '../../src/api/rules'
import { useSettlementComponents } from '../../src/api/settlements'
import { useDailySheets } from '../../src/api/sheets'
import { useSiteProfiles } from '../../src/api/site-profiles'
import { useSsAssessments } from '../../src/api/ss'
import { useSyncStatus } from '../../src/api/sync'
import { useTags } from '../../src/api/tags'
import { useInternalTransfers } from '../../src/api/transfers'
import { useUsers } from '../../src/api/users'
import { useChains } from '../../src/api/workflow'

type OptionHookCase = {
  module: string
  hook: () => unknown
}

function useOptionAdvances() { return useAdvances() }
function useOptionMismatch() { return useMismatch({ period: '2026-09' }) }
function useOptionAudit() { return useAudit() }
function useOptionOvertimeAuthorizations() { return useOvertimeAuthorizations() }
function useOptionClosePolicies() { return useClosePolicies() }
function useOptionPayCycles() { return usePayCycles() }
function useOptionDelegations() { return useDelegations() }
function useOptionDevices() { return useDevices() }
function useOptionPaymentInstructions() { return usePaymentInstructions() }
function useOptionMyAdvances() { return useMyAdvances() }
function useOptionPersons() { return usePersons() }
function useOptionImports() { return useImports() }
function useOptionLeaveTypes() { return useLeaveTypes() }
function useOptionLookup() { return useLookup('banks') }
function useOptionNotifications() { return useNotifications() }
function useOptionOnboardingDrafts() { return useOnboardingDrafts() }
function useOptionClients() { return useClients() }
function useOptionLineOverrides() { return useLineOverrides('LINE-OPTION') }
function useOptionPayrollPeriods() { return usePayrollPeriods() }
function useOptionAccountingPeriodAudit() { return useAccountingPeriodAudit(undefined) }
function useOptionClientDepartments() { return useClientDepartments() }
function useOptionUnresolvedPunches() { return useUnresolvedPunches({ period: '2026-09' }) }
function useOptionReviewQueue() { return useReviewQueue() }
function useOptionShiftTypes() { return useShiftTypes() }
function useOptionRuleSets() { return useRuleSets() }
function useOptionSettlementComponents() { return useSettlementComponents() }
function useOptionDailySheets() { return useDailySheets({ date: '2026-09-01' }) }
function useOptionSiteProfiles() { return useSiteProfiles() }
function useOptionSsAssessments() { return useSsAssessments({ period: '2026-09' }) }
function useOptionSyncStatus() { return useSyncStatus({ deviceClientId: 'DEVICE-OPTION' }) }
function useOptionTags() { return useTags() }
function useOptionInternalTransfers() { return useInternalTransfers() }
function useOptionUsers() { return useUsers() }
function useOptionChains() { return useChains() }

const optionHookCases: OptionHookCase[] = [
  { module: 'advances', hook: useOptionAdvances },
  { module: 'attendance', hook: useOptionMismatch },
  { module: 'audit', hook: useOptionAudit },
  { module: 'authorisations', hook: useOptionOvertimeAuthorizations },
  { module: 'close', hook: useOptionClosePolicies },
  { module: 'cycles', hook: useOptionPayCycles },
  { module: 'delegations', hook: useOptionDelegations },
  { module: 'devices', hook: useOptionDevices },
  { module: 'disbursement', hook: useOptionPaymentInstructions },
  { module: 'employee', hook: useOptionMyAdvances },
  { module: 'identity', hook: useOptionPersons },
  { module: 'imports', hook: useOptionImports },
  { module: 'leave', hook: useOptionLeaveTypes },
  { module: 'lookups', hook: useOptionLookup },
  { module: 'notifications', hook: useOptionNotifications },
  { module: 'onboarding', hook: useOptionOnboardingDrafts },
  { module: 'org', hook: useOptionClients },
  { module: 'overrides', hook: useOptionLineOverrides },
  { module: 'payroll', hook: useOptionPayrollPeriods },
  { module: 'periods', hook: useOptionAccountingPeriodAudit },
  { module: 'portal', hook: useOptionClientDepartments },
  { module: 'punches', hook: useOptionUnresolvedPunches },
  { module: 'queues', hook: useOptionReviewQueue },
  { module: 'rostering', hook: useOptionShiftTypes },
  { module: 'rules', hook: useOptionRuleSets },
  { module: 'settlements', hook: useOptionSettlementComponents },
  { module: 'sheets', hook: useOptionDailySheets },
  { module: 'site-profiles', hook: useOptionSiteProfiles },
  { module: 'ss', hook: useOptionSsAssessments },
  { module: 'sync', hook: useOptionSyncStatus },
  { module: 'tags', hook: useOptionTags },
  { module: 'transfers', hook: useOptionInternalTransfers },
  { module: 'users', hook: useOptionUsers },
  { module: 'workflow', hook: useOptionChains },
]

function HookProbe({ hook }: { hook: () => unknown }) {
  hook()
  return null
}

describe('option-source pagination', () => {
  const fetchMock = vi.fn((_input: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify({ rows: [], total_row_count: 0, totals: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  )

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each(optionHookCases)('$module sends OPTION_PAGE when called without a page', async ({ hook }) => {
    vi.stubGlobal('fetch', fetchMock)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <HookProbe hook={hook} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const url = String(fetchMock.mock.calls.at(-1)?.[0] ?? '')
    expect(url).toContain('page=1&limit=500')
  })
})
