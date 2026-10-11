import type { ChainCoverageRow } from '@tajwal/contracts'
import { TESTIDS } from '../../../testids'
import { Button } from '../../../ui/Button'
import { fmtDate } from '../../../lib/format'

function reasonText(row: ChainCoverageRow): string {
  if (row.reason === 'missing') return 'بلا سلسلة سارية'
  if (row.reason === 'invalid') return 'السلسلة المطبّقة غير صالحة'
  return `تنتهي في ${row.valid_to ? fmtDate(row.valid_to) : '—'} ولا توجد سلسلة بعدها`
}

/**
 * Departments whose effective chain today is missing, invalid or ends with nothing after it (PD-720
 * §5), grouped by client. A missing one opens the create action; the others open their chain.
 */
export function CoveragePanel({ rows, canUpdate, onCreate, onOpen }: {
  rows: ChainCoverageRow[]
  canUpdate: boolean
  onCreate: (row: ChainCoverageRow) => void
  onOpen: (row: ChainCoverageRow) => void
}) {
  if (rows.length === 0) {
    return <p data-testid={TESTIDS.a14.coverageEmpty} className="text-sm text-slate-500">كل الأقسام النشطة لها سلسلة سارية.</p>
  }
  const groups = new Map<string, { name: string; rows: ChainCoverageRow[] }>()
  for (const row of rows) {
    const group = groups.get(row.client_id) ?? { name: row.client_name_ar, rows: [] }
    group.rows.push(row)
    groups.set(row.client_id, group)
  }
  return (
    <div className="space-y-3">
      {[...groups.entries()].map(([clientId, group]) => (
        <section key={clientId} data-testid={TESTIDS.a14.coverageGroup} data-row-key={clientId} className="space-y-1.5">
          <h3 className="text-sm font-bold">{group.name}</h3>
          {group.rows.map((row) => (
            <div key={row.department_id} data-testid={TESTIDS.a14.coverageRow} data-row-key={row.department_id} className="flex items-center justify-between gap-2 rounded border border-slate-200 p-2">
              <div>
                <div className="text-sm font-semibold">{row.department_name_ar} — {row.site_name_ar}</div>
                <div className="text-xs text-amber-700">{reasonText(row)}</div>
              </div>
              {row.reason === 'missing'
                ? canUpdate && <Button data-testid={TESTIDS.a14.coverageAction} className="px-2 py-1 text-[11px]" variant="secondary" onClick={() => onCreate(row)}>إنشاء سلسلة</Button>
                : <Button data-testid={TESTIDS.a14.coverageAction} className="px-2 py-1 text-[11px]" variant="secondary" onClick={() => onOpen(row)}>فتح السلسلة</Button>}
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}
