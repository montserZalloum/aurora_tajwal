import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type ScreenContract = {
  id: string
  source: string
  namespaces: string[]
  readsNamedTotals: boolean
}

/**
 * §8 is a screen contract, not just a hook contract. Keep this matrix beside the
 * page specs so adding a paged screen without a real Pager/count binding fails the
 * app suite even when its endpoint test happens to pass.
 */
const PAGED_SCREENS: ScreenContract[] = [
  { id: 'E01', source: 'pages/employee/E01EmployeeList.tsx', namespaces: [], readsNamedTotals: false },
  { id: 'E02', source: 'pages/employee/E02EmployeeFile.tsx', namespaces: ['contracts', 'identifiers', 'documents'], readsNamedTotals: true },
  { id: 'E03', source: 'pages/employee/E03ContractLinking.tsx', namespaces: [], readsNamedTotals: true },
  { id: 'E04', source: 'pages/employee/E04IdMapping.tsx', namespaces: [], readsNamedTotals: true },
  { id: 'E05', source: 'pages/employee/E05DuplicateMerge.tsx', namespaces: [], readsNamedTotals: true },
  { id: 'P01', source: 'pages/payroll/P01CycleDashboard.tsx', namespaces: [], readsNamedTotals: true },
  { id: 'P02', source: 'pages/payroll/P02PayrollRun.tsx', namespaces: ['runs', 'payslips'], readsNamedTotals: true },
  { id: 'P04', source: 'pages/payroll/P04/Overrides.tsx', namespaces: [], readsNamedTotals: false },
  { id: 'P05', source: 'pages/payroll/P05Leave.tsx', namespaces: ['requests', 'balances'], readsNamedTotals: true },
  { id: 'P06', source: 'pages/payroll/P06Advances.tsx', namespaces: [], readsNamedTotals: true },
  { id: 'P07', source: 'pages/payroll/P07Settlements.tsx', namespaces: [], readsNamedTotals: true },
  { id: 'P08', source: 'pages/payroll/P08SocialSecurity.tsx', namespaces: [], readsNamedTotals: true },
  { id: 'P09', source: 'pages/payroll/P09FreeDateCycle.tsx', namespaces: [], readsNamedTotals: false },
  { id: 'P10', source: 'pages/payroll/P10Disbursement.tsx', namespaces: ['instructions', 'held'], readsNamedTotals: true },
  { id: 'P11', source: 'pages/payroll/P11Close.tsx', namespaces: ['periods', 'audit'], readsNamedTotals: false },
  { id: 'P13', source: 'pages/payroll/P13Transfers.tsx', namespaces: [], readsNamedTotals: true },
  { id: 'N01', source: 'pages/portal/N01Notifications.tsx', namespaces: [], readsNamedTotals: true },
  { id: 'RP4', source: 'pages/portal/RP4AuditExplorer.tsx', namespaces: ['audit'], readsNamedTotals: false },
  { id: 'S01', source: 'pages/portal/S01EmployeePortal.tsx', namespaces: ['advances', 'leave_balances'], readsNamedTotals: false },
]

function sourceOf(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), 'src', relativePath), 'utf8')
}

describe('pagination §8 screen wiring', () => {
  it.each(PAGED_SCREENS)('$id renders a server-count Pager and preserves totals ownership', ({ source, namespaces, readsNamedTotals }) => {
    const code = sourceOf(source)
    expect(code).toContain('<Pager')
    expect(code).toMatch(/totalRowCount=/)
    expect(code).toMatch(/total_row_count/)

    if (namespaces.length === 0) {
      expect(code).toMatch(/usePage\(\)/)
    } else {
      for (const namespace of namespaces) expect(code).toContain(`usePage('${namespace}')`)
    }

    if (readsNamedTotals) expect(code).toMatch(/\.totals/)
  })
})
